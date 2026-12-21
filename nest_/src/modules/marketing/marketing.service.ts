import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { Prisma } from '@prisma/client';

@Injectable()
export class MarketingService {
  constructor(private prisma: PrismaService) {}

  // Helper to detect if an item in the cart is a belt
  public isBeltItem(item: any): boolean {
    if (!item) return false;
    if (item.beltId != null) return true;
    if (item.belt != null) return true;
    if (typeof item.productId === 'string' && item.productId.startsWith('belt-')) return true;
    if (typeof item.variantId === 'string' && item.variantId.startsWith('belt-')) return true;
    if (typeof item.productVariantId === 'string' && item.productVariantId.startsWith('belt-')) return true;
    if (item.subtitle && item.subtitle.toLowerCase().includes('belt')) return true;
    if (item.title && item.title.toLowerCase().includes('belt')) return true;
    if (item.name && item.name.toLowerCase().includes('belt')) return true;
    if (item.product?.name && item.product.name.toLowerCase().includes('belt')) return true;
    if (item.Product?.name && item.Product.name.toLowerCase().includes('belt')) return true;
    return false;
  }

  // Helper to detect if an offer is specifically a Belt offer
  public isBeltOffer(offer: any): boolean {
    if (!offer) return false;
    const type = (offer.offerType || offer.type || '').toLowerCase();
    if (type === 'belt_discount' || type === 'belt_fixed' || type === 'belt') return true;
    if ((offer.couponType || '').toLowerCase() === 'belt') return true;
    const code = (offer.code || '').toUpperCase();
    if (code.includes('BELT')) return true;
    const name = (offer.name || '').toLowerCase();
    if (name.includes('belt')) return true;
    if (Array.isArray(offer.categories) && offer.categories.some((oc: any) => {
      const catName = (oc.category?.name || oc.name || '').toLowerCase();
      return catName.includes('belt');
    })) {
      return true;
    }
    return false;
  }

  // Helper to extract category IDs from cart items (including DB lookup fallback)
  private async getItemCategoryIds(items: any[]): Promise<number[]> {
    const categoryIds = new Set<number>();
    if (!Array.isArray(items) || items.length === 0) return [];

    const productIds = new Set<number>();
    const variantIds = new Set<number>();

    for (const item of items) {
      const product = item.product || item.productVariant?.product || item.Product;
      if (product?.mainCategoryId) {
        categoryIds.add(Number(product.mainCategoryId));
      }
      if (product?.categories && Array.isArray(product.categories)) {
        for (const cat of product.categories) {
          const catId = cat.categoryId || cat.id || cat.category?.id;
          if (catId) categoryIds.add(Number(catId));
        }
      }

      if (item.productId) productIds.add(Number(item.productId));
      if (product?.id) productIds.add(Number(product.id));
      if (item.productVariantId) variantIds.add(Number(item.productVariantId));
    }

    if (categoryIds.size === 0 && (variantIds.size > 0 || productIds.size > 0)) {
      try {
        const variants = await this.prisma.productVariant.findMany({
          where: {
            OR: [
              ...(variantIds.size > 0 ? [{ id: { in: Array.from(variantIds) } }] : []),
              ...(productIds.size > 0 ? [{ productId: { in: Array.from(productIds) } }] : []),
            ]
          },
          select: {
            product: {
              select: {
                mainCategoryId: true,
                categories: { select: { categoryId: true } }
              }
            }
          }
        });

        for (const v of variants) {
          if (v.product?.mainCategoryId) {
            categoryIds.add(Number(v.product.mainCategoryId));
          }
          if (v.product?.categories) {
            for (const c of v.product.categories) {
              if (c.categoryId) categoryIds.add(Number(c.categoryId));
            }
          }
        }
      } catch (e) {
        console.error('Error fetching item category IDs:', e);
      }
    }

    if (categoryIds.size > 0) {
      try {
        const cats = await this.prisma.category.findMany({
          where: { id: { in: Array.from(categoryIds) } },
          select: { id: true, parentId: true }
        });
        for (const c of cats) {
          if (c.parentId) categoryIds.add(Number(c.parentId));
        }
      } catch (e) {
        console.error('Error fetching parent category IDs:', e);
      }
    }

    return Array.from(categoryIds);
  }

  // Validate a coupon based on code, customer, cart amount, and cart items
  async validateCoupon(customerId: string, code: string, cartAmount: number, items: any[] = [], customerMobile?: string) {
    const now = new Date();
    const rawIdStr = customerId !== undefined && customerId !== null ? String(customerId).trim() : '';
    const isNumericCustomerId = rawIdStr !== '' && !isNaN(Number(rawIdStr)) && !rawIdStr.includes('gst_') && !rawIdStr.includes('usr_');
    let cId: number | null = isNumericCustomerId ? Number(rawIdStr) : null;

    // If guest session but mobile number is known (e.g. from Razorpay Magic Checkout), resolve customerId for accurate usage checks
    if (!cId && customerMobile) {
      const cleanMob = String(customerMobile).replace(/\D/g, '').slice(-10);
      if (cleanMob.length === 10) {
        const existingCust = await this.prisma.customer.findUnique({ where: { mobile: cleanMob }, select: { id: true } }).catch(() => null);
        if (existingCust) cId = existingCust.id;
      }
    }

    // Add 14-hour buffer to now for startsAt check to handle timezone offsets (e.g. local timezone is ahead of UTC)
    const startsAtLimit = new Date(now.getTime() + 14 * 60 * 60 * 1000);

    const cleanCode = code ? code.trim() : '';

    // 1. Fetch active coupon (Offer) including categories
    const offer = await this.prisma.offer.findFirst({
      where: {
        code: { equals: cleanCode, mode: 'insensitive' },
        status: 1, // Active
        AND: [
          {
            OR: [{ startsAt: null }, { startsAt: { lte: startsAtLimit } }],
          },
          {
            OR: [{ endsAt: null }, { endsAt: { gte: now } }],
          },
        ],
      },
      include: {
        categories: {
          include: { category: true }
        }
      }
    });

    if (!offer) {
      throw new NotFoundException('Invalid or expired coupon code');
    }

    // 1b. Check Belt-Specific Restrictions
    if (this.isBeltOffer(offer)) {
      const beltItems = (items || []).filter(item => this.isBeltItem(item));
      if (beltItems.length === 0) {
        throw new BadRequestException(
          'This offer is only applicable when a Belt is in your cart.'
        );
      }
    }

    // 1c. Check Category Restrictions if specified on offer
    if (offer.categories && offer.categories.length > 0) {
      const allowedCategoryIds = offer.categories.map((oc: any) => Number(oc.categoryId));
      const allowedCategoryNames = offer.categories
        .map((oc: any) => oc.category?.name)
        .filter(Boolean);

      const cartCategoryIds = await this.getItemCategoryIds(items);
      const hasMatchingCategory = allowedCategoryIds.some((id) => cartCategoryIds.includes(id));

      if (!hasMatchingCategory) {
        const categoryLabel = allowedCategoryNames.length > 0
          ? allowedCategoryNames.join(', ')
          : 'the required category';
        throw new BadRequestException(
          `This offer is only applicable to products in: ${categoryLabel}`
        );
      }
    }

    // 2. Minimum/Maximum Cart Amount check
    if (offer.minCartAmount && Number(cartAmount) < Number(offer.minCartAmount)) {
      throw new BadRequestException(`Minimum cart amount not met: ${offer.minCartAmount}`);
    }
    if (offer.maxCartAmount && Number(cartAmount) > Number(offer.maxCartAmount)) {
      throw new BadRequestException(`Maximum cart amount exceeded: ${offer.maxCartAmount}`);
    }

    // 3. Overall Usage Limit check
    if (offer.maxUses && offer.usedCount >= offer.maxUses) {
      throw new BadRequestException('Coupon usage limit reached');
    }

    // 4. Per Customer Usage Limit check (enforced when customerId is resolved)
    if (offer.usesPerCustomer && cId) {
      const usageCount = await this.prisma.offerUsage.count({
        where: { offerId: offer.id, customerId: cId },
      });
      if (usageCount >= offer.usesPerCustomer) {
        throw new BadRequestException('You have already used this coupon maximum times');
      }
    }

    // 5. Target Audience & One-Time Coupon check
    if (offer.couponType === 'one_time' && offer.usedCount >= 1) {
      throw new BadRequestException('This one-time coupon has already been used');
    }

    if (offer.couponType === 'new_user' && cId) {
      const orderCount = await this.prisma.order.count({
        where: { customerId: cId },
      });
      if (orderCount > 0) {
        throw new BadRequestException('This coupon code is valid for new customers on their first purchase only');
      }
    }

    const discountAmount = await this.calculateDiscount(offer, cartAmount, items);

    return {
      ...offer,
      discountAmount,
      isActive: offer.status === 1
    };
  }

  /**
   * Lists eligible public promotions in Razorpay Magic Checkout's expected JSON schema.
   */
  async getPublicMagicPromotions(customerId: string, cartAmount: number, items: any[] = [], customerMobile?: string) {
    const now = new Date();
    const startsAtLimit = new Date(now.getTime() + 14 * 60 * 60 * 1000);

    const offers = await this.prisma.offer.findMany({
      where: {
        status: 1,
        code: { not: null },
        couponType: { in: ['public', 'new_user'] },
        AND: [
          {
            OR: [{ startsAt: null }, { startsAt: { lte: startsAtLimit } }],
          },
          {
            OR: [{ endsAt: null }, { endsAt: { gte: now } }],
          },
        ],
      },
      include: {
        categories: { include: { category: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const promotions: any[] = [];

    for (const offer of offers) {
      if (!offer.code || !offer.code.trim()) continue;
      try {
        const validated = await this.validateCoupon(customerId, offer.code, cartAmount, items, customerMobile);
        const discountRupees = Number(validated.discountAmount || 0);
        if (discountRupees <= 0) continue;

        // Avoid 100% free coupons inside Razorpay modal since Razorpay requires payable >= ₹1
        if (discountRupees >= cartAmount) continue;

        promotions.push({
          reference_id: `offer_${offer.id}`,
          code: offer.code.trim().toUpperCase(),
          type: 'coupon',
          summary: offer.name || `${offer.code.toUpperCase()} — Save ₹${Math.round(discountRupees)}`,
          description: offer.description || `Save ₹${Math.round(discountRupees)} on your FYLEX order`,
          value: Math.round(discountRupees * 100),
          value_type: 'fixed_amount',
        });
      } catch {
        // Skip offers that don't qualify for the current cart/customer
      }
    }

    return promotions;
  }

  // CRUD Operations for Admin
  async getAllOffers() {
    const offers = await this.prisma.offer.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        categories: { include: { category: true } },
        usages: {
          include: { order: true }
        }
      }
    });

    const mapped = offers.map(offer => {
      // Calculate per-coupon analytics
      const totalDiscountGiven = offer.usages.reduce((sum, u) => sum + (Number(u.discountAmount) || 0), 0);
      const totalRevenue = offer.usages.reduce((sum, u) => sum + (u.order ? Number(u.order.grandTotal) : 0), 0);
      
      const { usages, ...rest } = offer; // remove usages from response to keep payload light, maybe? Or keep it if frontend needs it. Wait, frontend needs usages for the drawer.
      
      return {
        ...offer, // keep usages for the modal
        isActive: offer.status === 1,
        analytics: {
          totalUses: offer.usages.length,
          discountSum: totalDiscountGiven,
          revenueSum: totalRevenue
        }
      };
    });

    return { success: true, data: mapped };
  }

  async getAnalyticsDashboard() {
    const offers = await this.prisma.offer.findMany({
      include: {
        usages: {
          include: { order: true }
        }
      }
    });

    let totalCoupons = offers.length;
    let activeCoupons = offers.filter(o => o.status === 1).length;
    let totalUses = 0;
    let totalDiscountGiven = 0;
    let totalRevenueGenerated = 0;

    for (const offer of offers) {
      totalUses += offer.usages.length;
      totalDiscountGiven += offer.usages.reduce((sum, u) => sum + (Number(u.discountAmount) || 0), 0);
      totalRevenueGenerated += offer.usages.reduce((sum, u) => sum + (u.order ? Number(u.order.grandTotal) : 0), 0);
    }

    return {
      success: true,
      data: {
        totalCoupons,
        activeCoupons,
        totalUses,
        totalDiscountGiven,
        totalRevenueGenerated
      }
    };
  }

  async getOfferById(id: string | number) {
    const offer = await this.prisma.offer.findUnique({
      where: { id: Number(id) },
      include: {
        categories: { include: { category: true } },
      }
    });
    if (!offer) {
      throw new NotFoundException(`Offer with ID ${id} not found.`);
    }
    return {
      ...offer,
      isActive: offer.status === 1
    };
  }

  async createOffer(data: any) {
    const { categoryIds, ...rest } = data;
    
    // Map status from isActive boolean if provided
    const status = data.isActive !== undefined ? (data.isActive ? 1 : 0) : (Number(data.status) || 1);

    // Filter payload to only include valid Prisma fields for Offer
    const prismaData: any = {
      name: data.name,
      code: data.code,
      description: data.description,
      status: status,
      offerType: data.offerType || data.type || 'percentage',
      couponType: data.couponType || 'public',
      discountValue: Number(data.discountValue ?? data.value ?? 0),
      minCartAmount: data.minCartAmount ? Number(data.minCartAmount) : null,
      maxCartAmount: data.maxCartAmount ? Number(data.maxCartAmount) : null,
      maxDiscount: data.maxDiscount ? Number(data.maxDiscount) : null,
      maxUses: data.maxUses ? Number(data.maxUses) : null,
      usesPerCustomer: data.usesPerCustomer ? Number(data.usesPerCustomer) : null,
      startsAt: data.startsAt || data.starts_at ? new Date(data.startsAt || data.starts_at) : new Date(),
      endsAt: data.endsAt || data.ends_at ? new Date(data.endsAt || data.ends_at) : null,
      banner: data.banner,
      bannerButtonText: data.bannerButtonText,
      bannerButtonLink: data.bannerButtonLink,
      showAtStart: data.showAtStart ?? false,
      isAutoApply: data.isAutoApply ?? true,
      isStackable: data.isStackable ?? false,
      isExclusive: data.isExclusive ?? false,
    };

    try {
      const offer = await this.prisma.offer.create({
        data: {
          ...prismaData,
          categories: categoryIds ? {
            create: categoryIds.map((id: string) => ({
              category: { connect: { id: Number(id) } }
            }))
          } : undefined
        },
      });

      return { success: true, data: { ...offer, isActive: offer.status === 1 } };
    } catch (error) {
      console.error('Error creating offer:', error);
      return { success: false, error: error.message || 'Failed to create offer' };
    }
  }

  async updateOffer(id: string | number, data: any) {
    const { categoryIds, ...rest } = data;
    const offerId = Number(id);

    // Map status from isActive boolean if provided
    const status = data.isActive !== undefined ? (data.isActive ? 1 : 0) : (data.status !== undefined ? Number(data.status) : undefined);

    const payload: any = {};
    if (data.name !== undefined) payload.name = data.name;
    if (data.code !== undefined) payload.code = data.code;
    if (data.description !== undefined) payload.description = data.description;
    if (status !== undefined) payload.status = status;
    if (data.offerType !== undefined || data.type !== undefined) payload.offerType = data.offerType || data.type;
    if (data.couponType !== undefined) payload.couponType = data.couponType;
    if (data.discountValue !== undefined || data.value !== undefined) {
      payload.discountValue = Number(data.discountValue ?? data.value);
    }
    if (data.minCartAmount !== undefined) payload.minCartAmount = data.minCartAmount ? Number(data.minCartAmount) : null;
    if (data.maxCartAmount !== undefined) payload.maxCartAmount = data.maxCartAmount ? Number(data.maxCartAmount) : null;
    if (data.maxDiscount !== undefined) payload.maxDiscount = data.maxDiscount ? Number(data.maxDiscount) : null;
    if (data.maxUses !== undefined) payload.maxUses = data.maxUses ? Number(data.maxUses) : null;
    if (data.usesPerCustomer !== undefined) payload.usesPerCustomer = data.usesPerCustomer ? Number(data.usesPerCustomer) : null;
    if (data.startsAt !== undefined || data.starts_at !== undefined) {
      const sVal = data.startsAt ?? data.starts_at;
      payload.startsAt = sVal ? new Date(sVal) : null;
    }
    if (data.endsAt !== undefined || data.ends_at !== undefined) {
      const eVal = data.endsAt ?? data.ends_at;
      payload.endsAt = eVal ? new Date(eVal) : null;
    }
    if (data.banner !== undefined) payload.banner = data.banner;
    if (data.bannerButtonText !== undefined) payload.bannerButtonText = data.bannerButtonText;
    if (data.bannerButtonLink !== undefined) payload.bannerButtonLink = data.bannerButtonLink;
    if (data.showAtStart !== undefined) payload.showAtStart = data.showAtStart;
    if (data.isAutoApply !== undefined) payload.isAutoApply = data.isAutoApply;
    if (data.isStackable !== undefined) payload.isStackable = data.isStackable;
    if (data.isExclusive !== undefined) payload.isExclusive = data.isExclusive;

    // Handle nested categories update
    if (categoryIds) {
      await this.prisma.offerCategory.deleteMany({ where: { offerId } });
    }

    try {
      const offer = await this.prisma.offer.update({
        where: { id: offerId },
        data: {
          ...payload,
          categories: categoryIds ? {
            create: categoryIds.map((id: string) => ({
              category: { connect: { id: Number(id) } }
            }))
          } : undefined
        },
      });

      return { success: true, data: { ...offer, isActive: offer.status === 1 } };
    } catch (error) {
      console.error('Error updating offer:', error);
      return { success: false, error: error.message || 'Failed to update offer' };
    }
  }

  async deleteOffer(id: string | number) {
    await this.prisma.offer.delete({
      where: { id: Number(id) }
    });
    return { success: true };
  }

  // Calculate discount for an offer
  async calculateDiscount(offer: any, cartAmount: number, items: any[] = []): Promise<number> {
    let discount = 0;
    const amount = Number(cartAmount || 0);
    const discountVal = Number(offer.discountValue || 0);
    const offerType = offer.offerType || offer.type || 'percentage';
    const couponType = offer.couponType || 'public';

    // Belt-Specific Offer: strictly apply discount only to Belt items in cart
    if (this.isBeltOffer(offer)) {
      const beltItems = (items || []).filter(item => this.isBeltItem(item));
      if (beltItems.length === 0) {
        return 0; // Strictly ₹0 discount if no belt in cart
      }
      const beltSubtotal = beltItems.reduce((sum, item) => {
        const itemTotal = Number(
          item.total ??
          ((item.unitPrice || item.price || 0) * (item.quantity || 1))
        );
        return sum + itemTotal;
      }, 0);

      if (beltSubtotal <= 0) return 0;

      let beltDiscount = 0;
      if (offerType === 'percentage') {
        beltDiscount = (beltSubtotal * discountVal) / 100;
        if (offer.maxDiscount) {
          beltDiscount = Math.min(beltDiscount, Number(offer.maxDiscount));
        }
      } else {
        // Fixed amount discount on belts (default 1100 off, capped at belt subtotal)
        const targetDiscount = discountVal > 0 ? discountVal : 1100;
        beltDiscount = Math.min(targetDiscount, beltSubtotal);
      }

      return Math.max(0, Math.min(beltDiscount, beltSubtotal));
    }

    // Filter eligible items if offer has category restrictions
    let eligibleItems = items;
    let eligibleAmount = amount;

    if (offer.categories && offer.categories.length > 0 && Array.isArray(items) && items.length > 0) {
      const allowedCategoryIds = offer.categories.map((oc: any) => Number(oc.categoryId || oc.id));
      eligibleItems = [];
      eligibleAmount = 0;

      for (const item of items) {
        const itemCatIds = await this.getItemCategoryIds([item]);
        const isEligible = allowedCategoryIds.some(id => itemCatIds.includes(id));
        if (isEligible) {
          eligibleItems.push(item);
          const itemTotal = Number(
            item.total ??
            ((item.unitPrice || item.price || 0) * (item.quantity || 1))
          );
          eligibleAmount += itemTotal;
        }
      }
    }

    if (offer.categories && offer.categories.length > 0 && eligibleAmount === 0) {
      return 0;
    }

    // Option 1: Single Highest-Priced Watch / Item Free (₹0 for highest item)
    if (offerType === 'single_item_100' || offerType === 'single_watch_free' || couponType === 'single_item_free') {
      const watchItems = eligibleItems.filter(item => !this.isBeltItem(item));
      const targetItems = watchItems.length > 0 ? watchItems : eligibleItems;
      if (Array.isArray(targetItems) && targetItems.length > 0) {
        const unitPrices: number[] = [];
        for (const item of targetItems) {
          const price = Number(
            item.unitPrice ??
            item.price ??
            item.sellingPrice ??
            item.productVariant?.price ??
            (item.total && item.quantity ? item.total / item.quantity : 0)
          );
          const qty = Math.max(1, Number(item.quantity || 1));
          for (let i = 0; i < qty; i++) {
            unitPrices.push(price);
          }
        }
        const highestPrice = unitPrices.length > 0 ? Math.max(...unitPrices, 0) : 0;
        discount = highestPrice > 0 ? highestPrice : eligibleAmount;
      } else {
        discount = eligibleAmount;
      }
    }
    // Option 2: Entire Cart 100% Free (Cart Total becomes ₹0 for all watches)
    else if (offerType === 'entire_cart_100' || offerType === 'all_items_free' || (offerType === 'percentage' && discountVal === 100)) {
      discount = eligibleAmount;
    }
    // Option 3: Standard Percentage Discount (e.g. 10%, 20%, 50%)
    else if (offerType === 'percentage') {
      discount = (eligibleAmount * discountVal) / 100;
      if (offer.maxDiscount) {
        discount = Math.min(discount, Number(offer.maxDiscount));
      }
    }
    // Option 4: Fixed Amount Discount (e.g. ₹500 off, capped at eligible subtotal)
    else if (offerType === 'fixed') {
      discount = Math.min(discountVal, eligibleAmount);
    }

    return Math.max(0, Math.min(discount, amount));
  }

  // Track coupon usage
  async trackUsage(offerId: number, customerId: number, orderId: number) {
    await this.prisma.$transaction([
      this.prisma.offerUsage.create({
        data: {
          offerId: offerId,
          customerId: customerId,
          orderId: orderId,
        },
      }),
      this.prisma.offer.update({
        where: { id: offerId },
        data: { usedCount: { increment: 1 } },
      }),
    ]);
  }
}


