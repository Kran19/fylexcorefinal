import { BadRequestException } from '@nestjs/common';
import { OrderService } from './order.service';
import { MarketingService } from '../marketing/marketing.service';

describe('Razorpay Magic Checkout Promotions & Receipt Resolution', () => {
  const buildEnv = () => {
    const offers: any[] = [
      {
        id: 19,
        name: 'Welcome to FYLEX',
        code: 'WLCOFF10',
        description: '10% off your custom timepiece',
        status: 1,
        offerType: 'percentage',
        couponType: 'public',
        discountValue: 10,
        minCartAmount: null,
        maxCartAmount: null,
        maxDiscount: null,
        maxUses: null,
        usesPerCustomer: null,
        usedCount: 0,
        startsAt: new Date('2026-12-04T00:00:00Z'),
        endsAt: new Date('2027-02-28T00:00:00Z'),
        categories: [],
      },
    ];

    const cartRecord: any = {
      id: 42,
      customerId: null,
      sessionId: 'gst_test_session_1',
      status: 'active',
      offerId: null,
      customer: null,
      offer: null,
      items: [
        {
          id: 101,
          productId: 10,
          productVariantId: 501,
          quantity: 1,
          unitPrice: 6999,
          total: 6999,
          productVariant: {
            id: 501,
            price: 6999,
            sku: 'FYLEX-ORIGIN-BLK',
            product: { id: 10, name: 'Origin', mainCategoryId: 1, categories: [] },
            variantImages: [],
            variantAttributes: [],
          },
          Product: { id: 10, name: 'Origin', categories: [] },
          belt: null,
        },
      ],
    };

    const activityLogs: any[] = [];
    const rzpOrders = new Map<string, any>();

    const prismaMock: any = {
      offer: {
        findFirst: jest.fn(async (args: any) => {
          const code = args?.where?.code?.equals?.toLowerCase?.();
          return (
            offers.find(
              (o) =>
                o.status === 1 &&
                (!code || String(o.code || '').toLowerCase() === code),
            ) || null
          );
        }),
        findMany: jest.fn(async () => offers.filter((o) => o.status === 1)),
        create: jest.fn(async (args: any) => ({ id: 20, ...args.data })),
      },
      offerUsage: { count: jest.fn(async () => 0) },
      order: { count: jest.fn(async () => 0) },
      customer: { findUnique: jest.fn(async () => null) },
      cart: {
        findUnique: jest.fn(async (args: any) =>
          args?.where?.id === cartRecord.id ? cartRecord : null,
        ),
        findFirst: jest.fn(async () => cartRecord),
        update: jest.fn(async (args: any) => {
          if (args?.where?.id === cartRecord.id && args?.data) {
            Object.assign(cartRecord, args.data);
          }
          return cartRecord;
        }),
      },
      activityLog: {
        findMany: jest.fn(async (args: any) => {
          const needle =
            args?.where?.OR?.find((c: any) => c.newData?.contains)?.newData?.contains || '';
          const oldEq = args?.where?.OR?.find((c: any) => typeof c.oldData === 'string')?.oldData;
          return activityLogs.filter(
            (l) =>
              (!needle || String(l.newData || '').includes(needle)) ||
              (oldEq && l.oldData === oldEq),
          );
        }),
        findFirst: jest.fn(async (args: any) => {
          const oldData = args?.where?.oldData;
          return activityLogs.find((l) => l.oldData === oldData) || null;
        }),
        create: jest.fn(async (args: any) => {
          const created = { id: activityLogs.length + 1, ...args.data };
          activityLogs.push(created);
          return created;
        }),
        update: jest.fn(async (args: any) => {
          const row = activityLogs.find((l) => l.id === args?.where?.id);
          if (row && args?.data) Object.assign(row, args.data);
          return row;
        }),
      },
    };

    const paymentServiceMock: any = {
      fetchOrder: jest.fn(async (id: string) => {
        if (!id.startsWith('order_')) {
          throw new BadRequestException(`Razorpay Order Fetch Error: The id provided does not exist`);
        }
        return rzpOrders.get(id) || null;
      }),
      listRecentOrders: jest.fn(async () => Array.from(rzpOrders.values())),
    };

    const shiprocketMock: any = {
      checkServiceability: jest.fn(async () => ({
        serviceable: true,
        codAvailable: true,
        etd: '3-5 days',
      })),
    };

    const marketingService = new MarketingService(prismaMock);
    const orderService = new OrderService(
      prismaMock,
      marketingService,
      {} as any,
      {} as any,
      shiprocketMock,
      paymentServiceMock,
      {} as any,
      {} as any,
      { markCartRecovered: jest.fn(async () => {}) } as any,
    );

    return {
      orderService,
      marketingService,
      prismaMock,
      paymentServiceMock,
      cartRecord,
      activityLogs,
      rzpOrders,
    };
  };

  it('resolves merchant receipt order_id via ActivityLog without calling fetchOrder on fyl_* receipt', async () => {
    const { orderService, paymentServiceMock, activityLogs, rzpOrders, cartRecord } = buildEnv();

    rzpOrders.set('order_UEfbsPXym2I0q5', {
      id: 'order_UEfbsPXym2I0q5',
      receipt: 'fyl_1797850295000',
      notes: {
        cartId: String(cartRecord.id),
        userId: cartRecord.sessionId,
        preAppliedCoupon: '',
        paymentMode: 'prepaid',
      },
    });
    activityLogs.push({
      id: 1,
      action: 'CHECKOUT_INITIATED',
      oldData: 'order_UEfbsPXym2I0q5',
      newData: JSON.stringify({
        razorpayOrderId: 'order_UEfbsPXym2I0q5',
        receipt: 'fyl_1797850295000',
        cartId: cartRecord.id,
        userId: cartRecord.sessionId,
        couponCode: '',
        mode: 'magic_checkout',
      }),
    });

    const promoList = await orderService.handleMagicGetPromotions({
      order_id: 'fyl_1797850295000',
      contact: '+917383198428',
    });

    expect(promoList.promotions).toHaveLength(1);
    expect(promoList.promotions[0]).toMatchObject({
      code: 'WLCOFF10',
      value: 69990,
      value_type: 'fixed_amount',
    });
    expect(paymentServiceMock.fetchOrder).not.toHaveBeenCalledWith('fyl_1797850295000');

    const applied = await orderService.handleMagicApplyPromotion({
      order_id: 'fyl_1797850295000',
      code: 'wlcoff10',
      contact: '+917383198428',
    });

    expect(applied).toEqual({
      promotion: {
        reference_id: 'offer_19',
        code: 'WLCOFF10',
        type: 'coupon',
        value: 69990,
        value_type: 'fixed_amount',
        description: '10% off your custom timepiece',
      },
    });
    expect(cartRecord.offerId).toBe(19);
  });

  it('falls back to Razorpay recent orders by receipt when ActivityLog has no receipt snapshot', async () => {
    const { orderService, paymentServiceMock, rzpOrders, cartRecord } = buildEnv();

    rzpOrders.set('order_LegacyMagic123', {
      id: 'order_LegacyMagic123',
      receipt: 'fyl_legacy_999',
      notes: {
        cartId: String(cartRecord.id),
        userId: cartRecord.sessionId,
        preAppliedCoupon: '',
        paymentMode: 'prepaid',
      },
    });

    const applied = await orderService.handleMagicApplyPromotion({
      order_id: 'fyl_legacy_999',
      code: 'WLCOFF10',
    });

    expect(applied.promotion.code).toBe('WLCOFF10');
    expect(applied.promotion.value).toBe(69990);
    expect(paymentServiceMock.listRecentOrders).toHaveBeenCalled();
    expect(paymentServiceMock.fetchOrder).not.toHaveBeenCalledWith('fyl_legacy_999');
  });

  it('returns Razorpay-documented failure codes on unknown or already-applied coupons', async () => {
    const { orderService, rzpOrders, cartRecord } = buildEnv();

    rzpOrders.set('order_PreApplied99', {
      id: 'order_PreApplied99',
      receipt: 'fyl_preapplied_99',
      notes: {
        cartId: String(cartRecord.id),
        userId: cartRecord.sessionId,
        preAppliedCoupon: 'WLCOFF10',
        paymentMode: 'prepaid',
      },
    });

    let errPreApplied: any = null;
    try {
      await orderService.handleMagicApplyPromotion({
        order_id: 'fyl_preapplied_99',
        code: 'WLCOFF10',
      });
    } catch (e) {
      errPreApplied = e;
    }
    expect(errPreApplied).toBeInstanceOf(BadRequestException);
    expect(errPreApplied.getResponse()).toMatchObject({
      failure_code: 'REQUIREMENT_NOT_MET',
    });

    rzpOrders.set('order_Fresh12', {
      id: 'order_Fresh12',
      receipt: 'fyl_fresh_12',
      notes: {
        cartId: String(cartRecord.id),
        userId: cartRecord.sessionId,
        preAppliedCoupon: '',
        paymentMode: 'prepaid',
      },
    });

    let errMissing: any = null;
    try {
      await orderService.handleMagicApplyPromotion({
        order_id: 'fyl_fresh_12',
        code: 'NOPE99',
      });
    } catch (e) {
      errMissing = e;
    }
    expect(errMissing).toBeInstanceOf(BadRequestException);
    expect(errMissing.getResponse()).toMatchObject({
      failure_code: 'INVALID_COUPON',
    });
  });

  it('handles createOffer payloads from /admin/offers/create (value + starts_at)', async () => {
    const { marketingService, prismaMock } = buildEnv();

    const res = await marketingService.createOffer({
      name: 'Launch 10',
      code: 'LAUNCH10',
      type: 'percentage',
      couponType: 'public',
      value: 10,
      starts_at: '2026-12-20',
      ends_at: '2027-01-31',
    });

    expect(res.success).toBe(true);
    expect(prismaMock.offer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          discountValue: 10,
          offerType: 'percentage',
        }),
      }),
    );
  });
});
