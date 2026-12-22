import { AbandonedCartRecoveryService } from './abandoned-cart-recovery.service';
import { verifyCartRecoveryToken } from '../cart/cart-recovery-token.util';

describe('AbandonedCartRecoveryService', () => {
  const ORIGINAL_ENV = process.env;

  const createMockEnv = () => {
    const carts = new Map<number, any>();
    const activityLogs: any[] = [];
    const notificationLogs: any[] = [];
    const reminders = new Map<number, any>();
    const orders: any[] = [];
    const paymentAttempts: any[] = [];
    const rzpOrders = new Map<string, any>();
    const rzpPayments = new Map<string, any[]>();
    let nextReminderId = 1;
    let nextLogId = 100;

    const prismaMock: any = {
      abandonedCartReminder: {
        findMany: jest.fn(async (args: any = {}) => {
          let rows = Array.from(reminders.values());
          if (args.where?.status) rows = rows.filter((r) => r.status === args.where.status);
          if (args.where?.cartId?.in) {
            rows = rows.filter((r) => args.where.cartId.in.includes(r.cartId));
          }
          if (args.where?.nextSendAt?.lte) {
            rows = rows.filter((r) => r.nextSendAt <= args.where.nextSendAt.lte);
          }
          if (args.where?.sentCount?.lt !== undefined) {
            rows = rows.filter((r) => r.sentCount < args.where.sentCount.lt);
          }
          return rows.map((r) => {
            const c = r.cartId ? carts.get(r.cartId) : null;
            return {
              ...r,
              cart: c
                ? {
                    id: c.id,
                    status: c.status,
                    customerId: c.customerId,
                    _count: { items: c.itemCount },
                    customer: c.customer || null,
                    items: c.items || [],
                  }
                : null,
            };
          });
        }),
        findFirst: jest.fn(async (args: any = {}) => {
          const rows = Array.from(reminders.values()).filter((r) => {
            if (args.where?.mobile && r.mobile !== args.where.mobile) return false;
            if (args.where?.lastSentAt?.gte) {
              if (!r.lastSentAt || r.lastSentAt < args.where.lastSentAt.gte) return false;
            }
            return true;
          });
          rows.sort(
            (a, b) =>
              new Date(b.lastSentAt || 0).getTime() - new Date(a.lastSentAt || 0).getTime(),
          );
          return rows[0] || null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const row = {
            id: nextReminderId++,
            failureCount: 0,
            lastSentAt: null,
            lastTemplateId: null,
            lastError: null,
            lastApiResponse: null,
            stoppedReason: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
          };
          reminders.set(row.id, row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = reminders.get(where.id);
          const updated = { ...existing, ...data, updatedAt: new Date() };
          reminders.set(where.id, updated);
          return updated;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          let count = 0;
          for (const [id, r] of reminders.entries()) {
            if (where?.status && r.status !== where.status) continue;
            const orList = where?.OR || [];
            const matched =
              orList.length === 0 ||
              orList.some(
                (cond: any) =>
                  (cond.cartId && r.cartId === cond.cartId) ||
                  (cond.razorpayOrderId && r.razorpayOrderId === cond.razorpayOrderId),
              );
            if (matched) {
              reminders.set(id, { ...r, ...data, updatedAt: new Date() });
              count++;
            }
          }
          return { count };
        }),
      },
      activityLog: {
        findMany: jest.fn(async (args: any = {}) => {
          return activityLogs
            .filter((l) => {
              if (args.where?.action && l.action !== args.where.action) return false;
              if (args.where?.additionalData === null && l.additionalData !== null) return false;
              if (args.where?.createdAt?.gte && l.createdAt < args.where.createdAt.gte) return false;
              return true;
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const idx = activityLogs.findIndex((l) => l.id === where.id);
          if (idx >= 0) activityLogs[idx] = { ...activityLogs[idx], ...data };
          return activityLogs[idx];
        }),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: nextLogId++, additionalData: null, ...data };
          activityLogs.push(row);
          return row;
        }),
      },
      notificationLog: {
        create: jest.fn(async ({ data }: any) => {
          const row = { id: notificationLogs.length + 1, ...data };
          notificationLogs.push(row);
          return row;
        }),
      },
      cart: {
        findMany: jest.fn(async (args: any = {}) => {
          const orList = args.where?.OR || [];
          return Array.from(carts.values()).filter((c) => {
            if (c.status !== 'active' || c.itemCount <= 0) return false;
            return orList.some((cond: any) => {
              if (cond.id?.in) return cond.id.in.includes(c.id);
              if (cond.customerId?.not === null && cond.abandonedAt?.gte) {
                return c.customerId !== null && c.abandonedAt && c.abandonedAt >= cond.abandonedAt.gte;
              }
              if (cond.customerId?.not === null && cond.updatedAt?.gte) {
                return c.customerId !== null && c.updatedAt && c.updatedAt >= cond.updatedAt.gte;
              }
              return false;
            });
          });
        }),
      },
      paymentAttempt: {
        findFirst: jest.fn(async ({ where }: any) => {
          return paymentAttempts.find((pa) => pa.attemptId === where.attemptId) || null;
        }),
      },
      order: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            orders.find((o) => {
              if (where.createdAt?.gte && o.createdAt < where.createdAt.gte) return false;
              if (where.status?.notIn && where.status.notIn.includes(o.status)) return false;
              const matchPayment =
                ['paid', 'partially_paid'].includes(o.paymentStatus) ||
                ['cod', 'partial_cod'].includes(o.paymentMethod);
              if (!matchPayment) return false;

              const matchOwner = (where.AND?.[1]?.OR || []).some((cond: any) => {
                if (cond.customerId && o.customerId === cond.customerId) return true;
                if (cond.customerMobile?.in && cond.customerMobile.in.includes(o.customerMobile)) {
                  return true;
                }
                if (
                  cond.customerMobile?.endsWith &&
                  String(o.customerMobile || '').endsWith(cond.customerMobile.endsWith)
                ) {
                  return true;
                }
                return false;
              });
              return matchOwner;
            }) || null
          );
        }),
      },
    };

    const paymentServiceMock: any = {
      listRecentOrders: jest.fn(async () => Array.from(rzpOrders.values())),
      fetchOrder: jest.fn(async (id: string) => rzpOrders.get(id) || null),
      fetchOrderPayments: jest.fn(async (id: string) => ({ items: rzpPayments.get(id) || [] })),
    };

    const whatsappServiceMock: any = {
      getAbandonedCartTemplateConfig: jest.fn(() => ({
        templateId: process.env.ZAPLE_ABANDONED_CART_TEMPLATE_ID || '2703195179784584480657',
        shopNowUrl: process.env.ZAPLE_ABANDONED_CART_URL || 'https://fylexwatches.com/cart',
        copyCode: process.env.ZAPLE_ABANDONED_CART_COPY_CODE || '',
      })),
      sendAbandonedCartReminder: jest.fn(async () => ({
        success: true,
        templateId: '2703195179784584480657',
        message: 'Sent',
        apiResult: { status: true },
      })),
    };

    const service = new AbandonedCartRecoveryService(
      prismaMock,
      paymentServiceMock,
      whatsappServiceMock,
    );

    return {
      service,
      carts,
      activityLogs,
      reminders,
      orders,
      rzpOrders,
      rzpPayments,
      whatsappServiceMock,
    };
  };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.ABANDONED_CART_INITIAL_DELAY_MS;
    delete process.env.ABANDONED_CART_REPEAT_INTERVAL_MS;
    delete process.env.ABANDONED_CART_MAX_REMINDERS;
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('uses 2-hour Day 1 delay, 24-hour repeat, 4-day max, and template 2703195179784584480657', () => {
    const { service } = createMockEnv();
    const cfg = service.getConfig();
    expect(cfg.initialDelayMs).toBe(2 * 60 * 60 * 1000);
    expect(cfg.repeatIntervalMs).toBe(24 * 60 * 60 * 1000);
    expect(cfg.maxReminders).toBe(4);
    expect(cfg.templateId).toBe('2703195179784584480657');
    expect(cfg.shopNowUrl).toBe('https://fylexwatches.com/cart');
  });

  it('captures Razorpay-registered guest contact and sends 1 message/day for 4 days with cart watch image', async () => {
    const { service, carts, activityLogs, reminders, rzpOrders, whatsappServiceMock } =
      createMockEnv();

    const t0 = new Date('2026-12-21T06:00:00.000Z');
    carts.set(501, {
      id: 501,
      status: 'active',
      customerId: null,
      itemCount: 1,
      abandonedAt: t0,
      updatedAt: t0,
      customer: null,
      items: [
        {
          productVariant: {
            variantImages: [
              { type: 'MAIN', isPrimary: 1, media: { filePath: 'uploads/watch-501.webp' } },
            ],
          },
        },
      ],
    });
    activityLogs.push({
      id: 1,
      action: 'CHECKOUT_INITIATED',
      entityType: 'cart',
      entityId: 501,
      customerId: null,
      oldData: 'order_rzp_501',
      additionalData: null,
      createdAt: t0,
      updatedAt: t0,
      newData: JSON.stringify({
        cartId: 501,
        razorpayOrderId: 'order_rzp_501',
        customerMobile: '',
        initiatedAt: t0.toISOString(),
      }),
    });
    rzpOrders.set('order_rzp_501', {
      id: 'order_rzp_501',
      status: 'attempted',
      amount_paid: 0,
      created_at: Math.floor(t0.getTime() / 1000),
      notes: { cartId: '501' },
      customer_details: { contact: '+91 98765 43210' },
    });

    // At T0 + 1h59m: discovered and scheduled, but must NOT send yet
    const resEarly = await service.runSweep(new Date(t0.getTime() + 119 * 60 * 1000));
    expect(resEarly.discovered).toBe(1);
    expect(resEarly.sent).toBe(0);
    expect(whatsappServiceMock.sendAbandonedCartReminder).not.toHaveBeenCalled();

    // Verify phone discovered from Razorpay was persisted onto CHECKOUT_INITIATED log
    expect(JSON.parse(activityLogs[0].newData).customerMobile).toBe('9876543210');

    // Day 1 at T0 + 2h
    const d1 = new Date(t0.getTime() + 2 * 60 * 60 * 1000);
    const resDay1 = await service.runSweep(d1);
    expect(resDay1.sent).toBe(1);
    expect(whatsappServiceMock.sendAbandonedCartReminder).toHaveBeenLastCalledWith('9876543210', {
      templateId: '2703195179784584480657',
      shopNowUrl: expect.stringMatching(
        /^https:\/\/fylexwatches\.com\/cart\?recover=[^&]+&autocheckout=1$/,
      ),
      copyCode: '',
      imagePath: 'uploads/watch-501.webp',
    });

    // At Day 1 + 23h: must NOT send Day 2 early
    const tooEarlyD2 = await service.runSweep(new Date(d1.getTime() + 23 * 60 * 60 * 1000));
    expect(tooEarlyD2.sent).toBe(0);

    // Day 2, Day 3, Day 4
    const d2 = new Date(d1.getTime() + 24 * 60 * 60 * 1000);
    const d3 = new Date(d2.getTime() + 24 * 60 * 60 * 1000);
    const d4 = new Date(d3.getTime() + 24 * 60 * 60 * 1000);
    const d5 = new Date(d4.getTime() + 24 * 60 * 60 * 1000);

    expect((await service.runSweep(d2)).sent).toBe(1);
    expect((await service.runSweep(d3)).sent).toBe(1);
    expect((await service.runSweep(d4)).sent).toBe(1);
    // Day 5 must not send — max 4 completed
    expect((await service.runSweep(d5)).sent).toBe(0);
    expect(whatsappServiceMock.sendAbandonedCartReminder).toHaveBeenCalledTimes(4);

    const savedReminder = Array.from(reminders.values())[0];
    expect(savedReminder.status).toBe('max_sent');
    expect(savedReminder.sentCount).toBe(4);
  });

  it('stops sending immediately once the customer places an order or completes payment', async () => {
    const { service, carts, orders, reminders, whatsappServiceMock } = createMockEnv();
    const t0 = new Date('2026-12-21T06:00:00.000Z');

    carts.set(701, {
      id: 701,
      status: 'active',
      customerId: 12,
      itemCount: 1,
      abandonedAt: null,
      updatedAt: t0,
      customer: { id: 12, mobile: '9988776655' },
    });

    const d1 = new Date(t0.getTime() + 2 * 60 * 60 * 1000);
    expect((await service.runSweep(d1)).sent).toBe(1);

    // Customer later buys via COD/online with the same mobile
    orders.push({
      id: 88,
      orderNumber: 'ORD-88',
      customerId: 12,
      customerMobile: '9988776655',
      status: 'pending',
      paymentStatus: 'paid',
      paymentMethod: 'online',
      createdAt: new Date(d1.getTime() + 60 * 60 * 1000),
    });

    const d2 = new Date(d1.getTime() + 24 * 60 * 60 * 1000);
    const resDay2 = await service.runSweep(d2);
    expect(resDay2.sent).toBe(0);
    expect(resDay2.stopped).toBe(1);
    expect(whatsappServiceMock.sendAbandonedCartReminder).toHaveBeenCalledTimes(1);

    const savedReminder = Array.from(reminders.values())[0];
    expect(savedReminder.status).toBe('purchased');
  });

  it('deduplicates same mobile across two active carts on the same day', async () => {
    const { service, carts, whatsappServiceMock } = createMockEnv();
    const t0 = new Date('2026-12-21T06:00:00.000Z');

    carts.set(801, {
      id: 801,
      status: 'active',
      customerId: 21,
      itemCount: 1,
      abandonedAt: null,
      updatedAt: t0,
      customer: { id: 21, mobile: '9123456789' },
    });
    carts.set(802, {
      id: 802,
      status: 'active',
      customerId: 22,
      itemCount: 1,
      abandonedAt: null,
      updatedAt: t0,
      customer: { id: 22, mobile: '9123456789' },
    });

    const d1 = new Date(t0.getTime() + 2 * 60 * 60 * 1000);
    const res = await service.runSweep(d1);
    expect(res.sent).toBe(1);
    expect(res.skippedDedup).toBe(1);
    expect(whatsappServiceMock.sendAbandonedCartReminder).toHaveBeenCalledTimes(1);
  });

  it('retries failed Zaple sends without burning the 4-day send counter', async () => {
    const { service, carts, reminders, whatsappServiceMock } = createMockEnv();
    const t0 = new Date('2026-12-21T06:00:00.000Z');

    carts.set(901, {
      id: 901,
      status: 'active',
      customerId: 33,
      itemCount: 1,
      abandonedAt: null,
      updatedAt: t0,
      customer: { id: 33, mobile: '9111222333' },
    });

    whatsappServiceMock.sendAbandonedCartReminder.mockResolvedValueOnce({
      success: false,
      templateId: '329255417975119192051983',
      message: 'HTTP 502',
    });

    const d1 = new Date(t0.getTime() + 2 * 60 * 60 * 1000);
    const resFail = await service.runSweep(d1);
    expect(resFail.sent).toBe(0);
    expect(resFail.failed).toBe(1);

    let saved = Array.from(reminders.values())[0];
    expect(saved.sentCount).toBe(0);
    expect(saved.failureCount).toBe(1);

    // Next attempt 30m later succeeds
    whatsappServiceMock.sendAbandonedCartReminder.mockResolvedValueOnce({
      success: true,
      templateId: '329255417975119192051983',
      message: 'Sent',
      apiResult: { status: true },
    });

    const retryAt = new Date(d1.getTime() + 30 * 60 * 1000);
    const resOk = await service.runSweep(retryAt);
    expect(resOk.sent).toBe(1);

    saved = Array.from(reminders.values())[0];
    expect(saved.sentCount).toBe(1);
    expect(saved.failureCount).toBe(0);
  });

  it('sends a personalized cart recovery link with autocheckout=1 and signed recover token', async () => {
    const { service, carts, whatsappServiceMock } = createMockEnv();
    const t0 = new Date('2026-12-21T06:00:00.000Z');

    carts.set(955, {
      id: 955,
      status: 'active',
      customerId: 44,
      itemCount: 1,
      abandonedAt: null,
      updatedAt: t0,
      customer: { id: 44, mobile: '9876501234' },
      items: [],
    });

    const d1 = new Date(t0.getTime() + 2 * 60 * 60 * 1000);
    const res = await service.runSweep(d1);
    expect(res.sent).toBe(1);

    const payload = whatsappServiceMock.sendAbandonedCartReminder.mock.calls[0][1];
    const parsedUrl = new URL(payload.shopNowUrl);
    expect(parsedUrl.pathname).toBe('/cart');
    expect(parsedUrl.searchParams.get('autocheckout')).toBe('1');

    const rawToken = parsedUrl.searchParams.get('recover') || '';
    expect(rawToken.length).toBeGreaterThan(20);
    const decoded = verifyCartRecoveryToken(rawToken);
    expect(decoded.cartId).toBe(955);
    expect(decoded.mobile).toBe('9876501234');
  });
});
