import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AddToCartDto, UpdateCartItemDto } from './dto/cart.dto';
import { Prisma } from '@prisma/client';
import { MarketingService } from '../marketing/marketing.service';
import { verifyCartRecoveryToken } from './cart-recovery-token.util';

@Injectable()
export class CartService {
  constructor(
    private prisma: PrismaService,
    private marketingService: MarketingService,
  ) { }

  // Get or Create active cart for customer
  private async getOrCreateCart(customerId: string | number) {
    if (!customerId || customerId === 'undefined' || customerId === 'null' || customerId === '') {
      return { id: Number(0), items: [] as any[], subtotal: Number(0), discountTotal: Number(0), grandTotal: Number(0) };
    }

    const customerIdStr = customerId.toString();
    const isNumeric = !isNaN(Number(customerIdStr)) && !customerIdStr.includes('usr_') && !customerIdStr.includes('gst_');

    let customerExists = false;
    if (isNumeric) {
      const cust = await this.prisma.customer.findUnique({ where: { id: Number(customerIdStr) } }).catch(() => null);
      customerExists = !!cust;
    }

    let cart = await this.prisma.cart.findFirst({
      where: {
        OR: [
          ...(customerExists ? [{ customerId: Number(customerIdStr) }] : []),
          { sessionId: customerIdStr }
        ],
        status: 'active'
      },
      include: {
        items: {
          include: {
            productVariant: {
              include: {
                product: true,
                variantAttributes: {
                  include: {
                    attributeValue: {
                      include: {
                        attribute: true
                      }
                    }
                  }
                },
                variantImages: {
                  include: {
                    media: true
                  }
                }
              }
            },
            belt: { include: { image: true } }
          },
          orderBy: [
            { createdAt: 'asc' },
            { id: 'asc' }
          ]
        }
      },
    });

    if (!cart) {
      if (customerExists) {
        cart = await this.prisma.cart.create({
          data: {
            customer: { connect: { id: Number(customerIdStr) } },
            status: 'active',
          },
          include: {
            items: {
              include: {
                productVariant: { include: { product: true } },
                belt: { include: { image: true } }
              }
            }
          },
        });
      } else {
        cart = await this.prisma.cart.create({
          data: {
            sessionId: customerIdStr,
            status: 'active',
          },
          include: {
            items: {
              include: {
                productVariant: { include: { product: true } },
                belt: { include: { image: true } }
              }
            }
          },
        });
      }
    }
    if (cart && cart.items && cart.items.length > 0) {
      let totalsStale = false;
      for (const item of cart.items) {
        let liveUnitPrice = Number(item.unitPrice || 0);
        if (item.productVariant) {
          liveUnitPrice = Number(item.productVariant.price ?? item.unitPrice ?? 0);
        } else if (item.belt) {
          liveUnitPrice = Number(item.belt.price ?? item.unitPrice ?? 0);
        }
        if (Number(item.unitPrice) !== liveUnitPrice) {
          await this.prisma.cartItem.update({
            where: { id: item.id },
            data: {
              unitPrice: liveUnitPrice,
              total: liveUnitPrice * Number(item.quantity || 1),
            },
          }).catch(() => { });
          item.unitPrice = liveUnitPrice as any;
          item.total = (liveUnitPrice * Number(item.quantity || 1)) as any;
          totalsStale = true;
        }
      }
      if (totalsStale) {
        await this.updateCartTotals(cart.id);
        const refreshed = await this.prisma.cart.findUnique({
          where: { id: cart.id },
          include: {
            items: {
              include: {
                productVariant: { include: { product: true } },
                belt: { include: { image: true } },
              },
            },
          },
        });
        if (refreshed) {
          cart.subtotal = refreshed.subtotal;
          cart.grandTotal = refreshed.grandTotal;
        }
      }
    }

    return cart;
  }

  // Get current cart
  async getCart(customerId: string) {
    return this.getOrCreateCart(customerId);
  }

  // Apply a coupon code
  async applyCoupon(customerId: string, code: string) {
    const cart = await this.getOrCreateCart(customerId);

    // 1. Validate the coupon
    const offer = await this.marketingService.validateCoupon(customerId, code, Number(cart.subtotal), cart.items);

    // 2. Associate the offer with the cart
    await this.prisma.cart.update({
      where: { id: cart.id },
      data: { offerId: offer.id },
    });

    // 3. Recalculate totals
    await this.updateCartTotals(cart.id);

    return { success: true, message: 'Coupon applied successfully' };
  }

  // Add item to cart
  async addItem(customerId: string, dto: AddToCartDto) {
    try {
      if (!dto.variantId) throw new BadRequestException('variantId is mandatory for all cart operations');
      const cart: any = await this.getOrCreateCart(customerId);
      const isBelt = String(dto.variantId).startsWith('belt-');

      if (isBelt) {
        const beltId = Number(String(dto.variantId).replace('belt-', ''));
        const belt = await this.prisma.belt.findUnique({ where: { id: beltId } });
        if (!belt) throw new NotFoundException('Belt not found');

        const existingItem = (cart.items as any[]).find((item) => item.beltId === beltId);
        const unitPrice = Number(belt.price || 0);
        const addedValue = Number((unitPrice * Number(dto.quantity || 1)).toFixed(2));

        this.logAddToCartEvent({
          cartId: cart.id,
          customerId: cart.customerId || null,
          sessionId: cart.sessionId || String(customerId),
          entityType: 'belt',
          entityId: beltId,
          productId: null,
          variantId: `belt-${beltId}`,
          beltId,
          productName: belt.name || 'Watch Strap',
          variantLabel: 'Strap',
          sku: `BELT-${beltId}`,
          quantity: Number(dto.quantity || 1),
          unitPrice,
          value: addedValue,
        });

        if (existingItem) {
          return this.updateItem(customerId, existingItem.id.toString(), {
            userId: customerId,
            quantity: existingItem.quantity + dto.quantity,
          });
        }

        await this.prisma.cartItem.create({
          data: {
            cart: { connect: { id: cart.id } },
            belt: { connect: { id: beltId } },
            quantity: dto.quantity,
            unitPrice: belt.price || Number(0),
            total: Number((belt.price || 0) * dto.quantity),
          },
        });
        await this.updateCartTotals(cart.id);
        return this.getCart(customerId);
      }

      const variantId = Number(dto.variantId);

      // Validate variant exists (include product & attributes for marketing analytics)
      const variant = await this.prisma.productVariant.findUnique({
        where: { id: variantId },
        include: {
          product: { select: { id: true, name: true, sku: true } },
          variantAttributes: {
            include: { attributeValue: { select: { label: true, value: true } } },
          },
        },
      });
      if (!variant) {
        throw new NotFoundException('Product variant not found');
      }

      // Check if item already in cart
      const existingItem = (cart.items as any[]).find((item) => item.productVariantId === variantId);

      // Validate stock before logging or updating
      const targetQty = existingItem ? existingItem.quantity + dto.quantity : dto.quantity;
      if (variant.manageStock) {
        if (!variant.inStock || variant.qty < targetQty) {
          throw new BadRequestException(`Not enough stock available for this item.`);
        }
      }

      const variantLabel = (variant.variantAttributes || [])
        .map((va: any) => va.attributeValue?.label || va.attributeValue?.value)
        .filter(Boolean)
        .join(' • ');
      const unitPrice = Number(variant.sellingPrice || variant.price || 0) > 0
        ? Number(variant.price || variant.sellingPrice || 0)
        : Number(variant.price || 0);
      const addedValue = Number(((Number(variant.price || 0)) * Number(dto.quantity || 1)).toFixed(2));

      this.logAddToCartEvent({
        cartId: cart.id,
        customerId: cart.customerId || null,
        sessionId: cart.sessionId || String(customerId),
        entityType: 'product',
        entityId: variant.productId,
        productId: variant.productId,
        variantId: variant.id,
        beltId: null,
        productName: variant.product?.name || 'FYLEX Timepiece',
        variantLabel,
        sku: variant.sku,
        quantity: Number(dto.quantity || 1),
        unitPrice: Number(variant.price || 0),
        value: addedValue,
      });

      if (existingItem) {
        return this.updateItem(customerId, existingItem.id.toString(), {
          userId: customerId,
          quantity: existingItem.quantity + dto.quantity,
        });
      }

      // Create new item
      const newItem = await this.prisma.cartItem.create({
        data: {
          cart: { connect: { id: cart.id } },
          Product: variant.productId ? { connect: { id: variant.productId } } : undefined,
          productVariant: { connect: { id: variantId } },
          quantity: dto.quantity,
          unitPrice: variant.price || Number(0),
          total: Number((variant.price || 0) * dto.quantity),
        },
      });

      await this.updateCartTotals(cart.id);
      return this.getCart(customerId);
    } catch (err) {
      console.error('CRITICAL ERROR in addItem:', err);
      throw err;
    }
  }

  // Update item quantity
  async updateItem(customerId: string, itemId: string, dto: UpdateCartItemDto) {
    const iId = Number(itemId);

    const item = await this.prisma.cartItem.findUnique({
      where: { id: iId },
      include: { cart: true },
    });

    const customerIdStr = customerId.toString();
    const isNumeric = !isNaN(Number(customerIdStr)) && !customerIdStr.includes('usr_') && customerIdStr !== '';

    const ownerMatch = isNumeric
      ? (item && item.cart.customerId === Number(customerIdStr))
      : (item && item.cart.sessionId === customerIdStr);

    if (!item || !ownerMatch) {
      throw new NotFoundException('Cart item not found');
    }

    if (item.productVariantId) {
      const variant = await this.prisma.productVariant.findUnique({
        where: { id: item.productVariantId }
      });

      if (variant && variant.manageStock) {
        if (!variant.inStock || variant.qty < dto.quantity) {
          throw new BadRequestException(`Not enough stock available. Maximum available is ${variant.qty}.`);
        }
      }
    } else if (item.beltId) {
      const belt = await this.prisma.belt.findUnique({
        where: { id: item.beltId }
      });

      if (belt && belt.stock < dto.quantity) {
        throw new BadRequestException(`Not enough stock available. Maximum available is ${belt.stock}.`);
      }
    }

    const updatedItem = await this.prisma.cartItem.update({
      where: { id: iId },
      data: {
        quantity: dto.quantity,
        total: Number((item.unitPrice || 0) * dto.quantity),
      },
    });

    await this.updateCartTotals(item.cartId);
    return this.getCart(customerId);
  }

  // Remove item
  async removeItem(customerId: string, itemId: string) {
    const iId = Number(itemId);
    if (!iId || isNaN(iId)) {
      return this.getCart(customerId);
    }
    const item = await this.prisma.cartItem.findUnique({
      where: { id: iId },
      include: { cart: true },
    });

    if (!item) {
      // Idempotent: already removed or nonexistent
      return this.getCart(customerId);
    }

    const customerIdStr = (customerId || '').toString();
    const isNumeric = !isNaN(Number(customerIdStr)) && !customerIdStr.includes('usr_') && !customerIdStr.includes('gst_') && customerIdStr !== '';

    const ownerMatch = !customerIdStr
      ? true
      : isNumeric
        ? (item.cart.customerId === Number(customerIdStr))
        : (item.cart.sessionId === customerIdStr);

    if (ownerMatch || !item.cart.customerId) {
      const cartId = item.cartId;
      await this.prisma.cartItem.delete({ where: { id: iId } }).catch(() => { });
      await this.updateCartTotals(cartId);
    }
    return this.getCart(customerId);
  }

  // Clear cart
  async clearCart(customerId: string) {
    const cart = await this.prisma.cart.findFirst({
      where: { customerId: Number(customerId), status: 'active' },
    });
    if (cart) {
      await this.prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await this.prisma.cart.update({
        where: { id: cart.id },
        data: { offerId: null },
      });
      await this.updateCartTotals(cart.id);
    }
    return this.getCart(customerId);
  }

  // Merge guest cart items into user cart
  async mergeCart(guestSessionId: string, customerId: string | number) {
    if (!guestSessionId || !customerId) return this.getCart(customerId ? customerId.toString() : '');

    const guestCart = await this.prisma.cart.findFirst({
      where: { sessionId: guestSessionId, status: 'active' },
      include: { items: true },
    });

    if (!guestCart || !guestCart.items || guestCart.items.length === 0) {
      return this.getCart(customerId.toString());
    }

    const userCart = await this.getOrCreateCart(customerId.toString());

    for (const item of guestCart.items) {
      if (item.productVariantId) {
        const existing = (userCart.items as any[]).find((i) => i.productVariantId === item.productVariantId);
        if (existing) {
          await this.prisma.cartItem.update({
            where: { id: existing.id },
            data: {
              quantity: existing.quantity + item.quantity,
              total: Number((item.unitPrice || 0) * (existing.quantity + item.quantity)),
            },
          });
        } else {
          await this.prisma.cartItem.update({
            where: { id: item.id },
            data: { cartId: userCart.id },
          });
        }
      } else if (item.beltId) {
        const existing = (userCart.items as any[]).find((i) => i.beltId === item.beltId);
        if (existing) {
          await this.prisma.cartItem.update({
            where: { id: existing.id },
            data: {
              quantity: existing.quantity + item.quantity,
              total: Number((item.unitPrice || 0) * (existing.quantity + item.quantity)),
            },
          });
        } else {
          await this.prisma.cartItem.update({
            where: { id: item.id },
            data: { cartId: userCart.id },
          });
        }
      }
    }

    // Clean up empty guest cart
    await this.prisma.cart.delete({ where: { id: guestCart.id } }).catch(() => { });
    await this.updateCartTotals(userCart.id);
    return this.getCart(customerId.toString());
  }

  // Recalculate totals
  private async updateCartTotals(cartId: number) {
    const cart = await this.prisma.cart.findUnique({
      where: { id: cartId },
      include: {
        items: {
          include: {
            productVariant: {
              include: {
                product: {
                  include: {
                    categories: true
                  }
                }
              }
            },
            Product: {
              include: {
                categories: true
              }
            },
            belt: true
          }
        },
        offer: {
          include: {
            categories: true
          }
        }
      },
    });

    if (!cart) return;

    const subtotal = cart.items.reduce((sum, item) => sum + (item.total || 0), 0);
    let discount = 0;

    if (cart.offerId && cart.offer && cart.offer.code) {
      try {
        const validatedOffer = await this.marketingService.validateCoupon(
          cart.customerId ? cart.customerId.toString() : (cart.sessionId || ''),
          cart.offer.code,
          subtotal,
          cart.items
        );
        discount = await this.marketingService.calculateDiscount(validatedOffer, subtotal, cart.items);
      } catch (e) {
        // Offer is no longer valid for this cart (e.g. category item removed) -> clear offerId
        discount = 0;
        await this.prisma.cart.update({
          where: { id: cartId },
          data: { offerId: null },
        }).catch(() => { });
      }
    }

    await this.prisma.cart.update({
      where: { id: cartId },
      data: {
        subtotal: Number(subtotal),
        discountTotal: Number(discount),
        grandTotal: Number(subtotal - discount),
      },
    });
  }

  private logAddToCartEvent(payload: {
    cartId: number;
    customerId: number | null;
    sessionId: string;
    entityType: string;
    entityId: number;
    productId: number | null;
    variantId: number | string;
    beltId: number | null;
    productName: string;
    variantLabel: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    value: number;
  }) {
    const now = new Date();
    this.prisma.activityLog
      .create({
        data: {
          customerId: payload.customerId,
          action: 'ADD_TO_CART',
          entityType: payload.entityType,
          entityId: payload.entityId,
          oldData: payload.sessionId || null,
          newData: JSON.stringify({
            ...payload,
            currency: 'INR',
            timestamp: now.toISOString(),
          }),
          createdAt: now,
          updatedAt: now,
        },
      })
      .catch((err) => {
        console.warn('Non-blocking ADD_TO_CART log failed:', err?.message || err);
      });
  }

  /**
   * Restores an abandoned cart into the caller's session/user without locking pre-applied coupons
   * so customers can apply coupon codes directly inside Razorpay Magic Checkout.
   */
  async recoverCart(recoverToken: string, targetUserId?: string) {
    let decoded: ReturnType<typeof verifyCartRecoveryToken>;
    try {
      decoded = verifyCartRecoveryToken((recoverToken || '').trim());
    } catch {
      throw new BadRequestException('Recovery link has expired or is invalid.');
    }

    const sourceCart = await this.prisma.cart.findFirst({
      where: { id: decoded.cartId },
      include: {
        items: true,
        customer: {
          select: {
            id: true,
            name: true,
            mobile: true,
          },
        },
      },
    });

    if (!sourceCart) {
      return {
        recovered: false,
        empty: true,
        message: 'Your saved cart could not be found.',
      };
    }

    if (sourceCart.status !== 'active') {
      return {
        recovered: false,
        alreadyCompleted: sourceCart.status === 'completed',
        message:
          sourceCart.status === 'completed'
            ? 'This order has already been completed.'
            : 'Your saved cart is no longer active.',
      };
    }

    if (!sourceCart.items || sourceCart.items.length === 0) {
      return {
        recovered: false,
        empty: true,
        message: 'Your saved cart is currently empty.',
      };
    }

    const rawContact = String(sourceCart.customer?.mobile || decoded.mobile || '').replace(/\D/g, '');
    const cleanContact = rawContact.length >= 10 ? rawContact.slice(-10) : '';
    const prefill = {
      name: sourceCart.customer?.name || '',
      contact: cleanContact,
    };

    const trimmedTarget = (targetUserId || '').trim();
    const isNumericTarget = /^\d+$/.test(trimmedTarget);

    // Clear pre-applied offerId so coupon entry remains unlocked inside Razorpay checkout.
    const clearOfferAndRefresh = async (cartId: number, lookupId: string, returnSessionId: string | null) => {
      await this.prisma.cart.update({
        where: { id: cartId },
        data: { offerId: null },
      });
      await this.updateCartTotals(cartId);
      const cart = await this.getCart(lookupId);
      return {
        recovered: true,
        sessionId: returnSessionId,
        cart,
        prefill,
      };
    };

    // Case 1: Logged-in caller matches the abandoned cart owner.
    if (isNumericTarget && sourceCart.customerId && Number(trimmedTarget) === sourceCart.customerId) {
      return clearOfferAndRefresh(sourceCart.id, String(sourceCart.customerId), null);
    }

    // Case 2: Source cart is a guest session cart and caller is unauthenticated.
    if (!isNumericTarget && !sourceCart.customerId && sourceCart.sessionId) {
      let hasSeparateTargetItems = false;
      if (trimmedTarget && trimmedTarget !== sourceCart.sessionId) {
        const existingTarget = await this.prisma.cart.findFirst({
          where: { sessionId: trimmedTarget, status: 'active' },
          include: { items: true },
        });
        hasSeparateTargetItems = Boolean(existingTarget?.items?.length);
      }

      if (!hasSeparateTargetItems) {
        return clearOfferAndRefresh(sourceCart.id, sourceCart.sessionId, sourceCart.sessionId);
      }
    }

    // Case 3: Cross-browser / cross-session restore (idempotent item copy without duplicating variants).
    const effectiveTargetId =
      trimmedTarget || `gst_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const targetCart = await this.getOrCreateCart(effectiveTargetId);
    const targetItems: any[] = Array.isArray(targetCart?.items) ? targetCart.items : [];

    for (const srcItem of sourceCart.items) {
      const alreadyPresent = srcItem.productVariantId
        ? targetItems.some((ti) => Number(ti.productVariantId) === Number(srcItem.productVariantId))
        : srcItem.beltId
          ? targetItems.some((ti) => Number(ti.beltId) === Number(srcItem.beltId))
          : false;

      if (alreadyPresent) continue;

      const quantity = Math.max(1, Number(srcItem.quantity || 1));
      const unitPrice = Number(srcItem.unitPrice || 0);
      await this.prisma.cartItem.create({
        data: {
          cartId: targetCart.id,
          productVariantId: srcItem.productVariantId || null,
          beltId: srcItem.beltId || null,
          productId: srcItem.productId || null,
          quantity,
          unitPrice,
          total: unitPrice * quantity,
          attributes: srcItem.attributes || null,
        },
      });
    }

    const sessionIdToAdopt = isNumericTarget
      ? null
      : (targetCart as any)?.sessionId || effectiveTargetId;
    return clearOfferAndRefresh(targetCart.id, effectiveTargetId, sessionIdToAdopt);
  }
}


