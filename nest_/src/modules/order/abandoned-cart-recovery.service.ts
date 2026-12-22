import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentService } from '../payment/payment.service';
import { WhatsappService } from '../auth/whatsapp.service';
import { signCartRecoveryToken } from '../cart/cart-recovery-token.util';

export interface RecoveryCandidate {
  cartId: number;
  customerId: number | null;
  mobile: string;
  razorpayOrderId: string | null;
  referenceTime: Date;
}

export interface SweepResult {
  skipped?: boolean;
  enabled: boolean;
  discovered: number;
  updated: number;
  stopped: number;
  sent: number;
  skippedDedup: number;
  failed: number;
  elapsedMs: number;
}

@Injectable()
export class AbandonedCartRecoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AbandonedCartRecoveryService.name);
  private initialBootTimer: NodeJS.Timeout | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;
  private isSweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => PaymentService)) private readonly paymentService: PaymentService,
    private readonly whatsappService: WhatsappService,
  ) {}

  getConfig() {
    const parsePositiveInt = (raw: string | undefined, fallback: number): number => {
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
    };

    const enabled = process.env.ABANDONED_CART_ENABLED !== 'false';
    const initialDelayMs = parsePositiveInt(
      process.env.ABANDONED_CART_INITIAL_DELAY_MS,
      2 * 60 * 60 * 1000, // 2 hours
    );
    const repeatIntervalMs = parsePositiveInt(
      process.env.ABANDONED_CART_REPEAT_INTERVAL_MS,
      24 * 60 * 60 * 1000, // 24 hours
    );
    const maxReminders = parsePositiveInt(process.env.ABANDONED_CART_MAX_REMINDERS, 4);
    const sweepIntervalMs = parsePositiveInt(
      process.env.ABANDONED_CART_SWEEP_INTERVAL_MS,
      10 * 60 * 1000, // 10 minutes
    );
    const discoveryLookbackMs = parsePositiveInt(
      process.env.ABANDONED_CART_LOOKBACK_MS,
      4 * 24 * 60 * 60 * 1000, // 4 days
    );
    const retryDelayMs = parsePositiveInt(
      process.env.ABANDONED_CART_RETRY_DELAY_MS,
      30 * 60 * 1000, // 30 minutes
    );
    // Allow 30m jitter tolerance inside the per-mobile daily anti-spam check so Day 2..4 never drift
    const mobileDedupWindowMs = Math.max(
      1000,
      repeatIntervalMs - Math.min(30 * 60 * 1000, Math.floor(repeatIntervalMs * 0.1)),
    );

    return {
      enabled,
      initialDelayMs,
      repeatIntervalMs,
      maxReminders,
      sweepIntervalMs,
      discoveryLookbackMs,
      retryDelayMs,
      mobileDedupWindowMs,
      ...this.whatsappService.getAbandonedCartTemplateConfig(),
    };
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    const cfg = this.getConfig();
    if (!cfg.enabled) {
      this.logger.log('Abandoned cart WhatsApp recovery disabled via ABANDONED_CART_ENABLED=false');
      return;
    }

    this.logger.log(
      `Abandoned cart WhatsApp recovery scheduled (template=${cfg.templateId}, initialDelay=${Math.round(
        cfg.initialDelayMs / 60000,
      )}m, repeat=${Math.round(cfg.repeatIntervalMs / 3600000)}h, max=${cfg.maxReminders}, sweepEvery=${Math.round(
        cfg.sweepIntervalMs / 60000,
      )}m)`,
    );

    this.initialBootTimer = setTimeout(() => {
      void this.runSweep().catch((err) => {
        this.logger.error(`Initial abandoned-cart recovery sweep failed: ${err?.message || err}`);
      });
    }, 60 * 1000);
    this.initialBootTimer.unref?.();

    this.sweepTimer = setInterval(() => {
      void this.runSweep().catch((err) => {
        this.logger.error(`Scheduled abandoned-cart recovery sweep failed: ${err?.message || err}`);
      });
    }, cfg.sweepIntervalMs);
    this.sweepTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.initialBootTimer) {
      clearTimeout(this.initialBootTimer);
      this.initialBootTimer = null;
    }
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  normalizeIndianMobile(raw: unknown): string {
    const digits = String(raw || '').replace(/\D/g, '').slice(-10);
    return /^[6-9]\d{9}$/.test(digits) ? digits : '';
  }

  extractContactFromRazorpay(ro?: any, payments: any[] = []): string {
    const cd = ro?.customer_details || {};
    const ship = cd.shipping_address || {};
    const bill = cd.billing_address || {};

    const candidates: unknown[] = [
      ship.contact,
      bill.contact,
      cd.contact,
      ro?.contact,
      ...payments.map((p) => p?.contact),
    ];

    for (const candidate of candidates) {
      const mobile = this.normalizeIndianMobile(candidate);
      if (mobile) return mobile;
    }
    return '';
  }

  resolveFirstCartItemImagePath(items: any[] = []): string | null {
    if (!Array.isArray(items) || items.length === 0) return null;

    for (const item of items) {
      const vImages = Array.isArray(item?.productVariant?.variantImages)
        ? item.productVariant.variantImages
        : [];
      if (vImages.length > 0) {
        const primary =
          vImages.find(
            (img: any) =>
              img?.type === 'MAIN' || img?.type === 'PRIMARY' || Number(img?.isPrimary) === 1,
          ) || vImages[0];
        const pathVal = primary?.media?.filePath || primary?.media?.fileName;
        if (pathVal) return String(pathVal);
      }

      const prodMedia = Array.isArray(item?.productVariant?.product?.productMedia)
        ? item.productVariant.product.productMedia
        : Array.isArray(item?.Product?.productMedia)
        ? item.Product.productMedia
        : [];
      if (prodMedia.length > 0) {
        const primary =
          prodMedia.find((m: any) => m?.type === 'MAIN' || m?.type === 'PRIMARY') || prodMedia[0];
        const pathVal = primary?.media?.filePath || primary?.media?.fileName;
        if (pathVal) return String(pathVal);
      }

      const beltPath = item?.belt?.image?.filePath || item?.belt?.image?.fileName;
      if (beltPath) return String(beltPath);
    }

    return null;
  }

  async markCartRecovered(params: {
    cartId?: number | null;
    razorpayOrderId?: string | null;
    reason?: string;
  }) {
    const { cartId, razorpayOrderId, reason = 'Order completed' } = params;
    const orFilters: any[] = [];
    if (cartId) orFilters.push({ cartId: Number(cartId) });
    if (razorpayOrderId) orFilters.push({ razorpayOrderId: String(razorpayOrderId) });
    if (orFilters.length === 0) return;

    await this.prisma.abandonedCartReminder
      .updateMany({
        where: {
          status: 'active',
          OR: orFilters,
        },
        data: {
          status: 'purchased',
          stoppedReason: reason,
        },
      })
      .catch((err) => {
        this.logger.warn(`Failed to close abandoned reminder on completion: ${err?.message || err}`);
      });
  }

  async runSweep(now: Date = new Date()): Promise<SweepResult> {
    const startedAt = Date.now();
    const cfg = this.getConfig();

    if (!cfg.enabled) {
      return {
        skipped: true,
        enabled: false,
        discovered: 0,
        updated: 0,
        stopped: 0,
        sent: 0,
        skippedDedup: 0,
        failed: 0,
        elapsedMs: Date.now() - startedAt,
      };
    }

    if (this.isSweeping) {
      return {
        skipped: true,
        enabled: true,
        discovered: 0,
        updated: 0,
        stopped: 0,
        sent: 0,
        skippedDedup: 0,
        failed: 0,
        elapsedMs: Date.now() - startedAt,
      };
    }

    this.isSweeping = true;
    try {
      const syncStats = await this.syncAbandonedCandidates(now, cfg);
      const dispatchStats = await this.processDueReminders(now, cfg);

      return {
        enabled: true,
        discovered: syncStats.discovered,
        updated: syncStats.updated,
        stopped: syncStats.stopped + dispatchStats.stopped,
        sent: dispatchStats.sent,
        skippedDedup: dispatchStats.skippedDedup,
        failed: dispatchStats.failed,
        elapsedMs: Date.now() - startedAt,
      };
    } finally {
      this.isSweeping = false;
    }
  }

  private async syncAbandonedCandidates(
    now: Date,
    cfg: ReturnType<AbandonedCartRecoveryService['getConfig']>,
  ): Promise<{ discovered: number; updated: number; stopped: number }> {
    const lookbackStart = new Date(now.getTime() - cfg.discoveryLookbackMs);
    let stopped = 0;

    // 1. Stop any active reminders whose cart is no longer active or has been emptied
    const activeReminders = await this.prisma.abandonedCartReminder.findMany({
      where: { status: 'active' },
      include: {
        cart: {
          select: {
            id: true,
            status: true,
            _count: { select: { items: true } },
          },
        },
      },
    });

    for (const rem of activeReminders) {
      const itemCount = rem.cart?._count?.items ?? 0;
      if (!rem.cart || rem.cart.status !== 'active' || itemCount <= 0) {
        const isCompleted = rem.cart?.status === 'completed';
        await this.prisma.abandonedCartReminder.update({
          where: { id: rem.id },
          data: {
            status: isCompleted ? 'purchased' : 'cleared',
            stoppedReason: isCompleted ? 'Cart completed' : 'Cart emptied or removed',
          },
        });
        stopped++;
      }
    }

    // 2. Fetch recent Razorpay orders (cached 45s inside PaymentService) so Razorpay-registered guests are resolved
    const fromUnix = Math.floor(lookbackStart.getTime() / 1000);
    const toUnix = Math.floor(now.getTime() / 1000) + 60;
    const rzpOrders = await this.paymentService
      .listRecentOrders(fromUnix, toUnix, 100)
      .catch(() => [] as any[]);
    const rzpOrderMap = new Map<string, any>();
    for (const ro of rzpOrders) {
      if (ro?.id) rzpOrderMap.set(ro.id, ro);
    }

    // 3. Collect unresolved CHECKOUT_INITIATED logs inside lookback window
    const checkoutLogs = await this.prisma.activityLog.findMany({
      where: {
        action: 'CHECKOUT_INITIATED',
        additionalData: null,
        createdAt: { gte: lookbackStart },
      },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });

    const latestLogByCartId = new Map<number, { log: any; parsed: any; razorpayOrderId: string }>();
    for (const log of checkoutLogs) {
      let parsed: any = null;
      try {
        parsed = log.newData ? JSON.parse(log.newData) : null;
      } catch {
        continue;
      }
      const cartId = Number(parsed?.cartId || log.entityId || 0);
      if (!cartId || latestLogByCartId.has(cartId)) continue;
      const razorpayOrderId = String(parsed?.razorpayOrderId || log.oldData || '').trim();
      latestLogByCartId.set(cartId, { log, parsed, razorpayOrderId });
    }

    // Load active carts linked either to recent checkout logs OR recent registered-customer activity
    const checkoutCartIds = Array.from(latestLogByCartId.keys());
    const rzpCartIds = rzpOrders
      .map((ro) => Number(ro?.notes?.cartId || 0))
      .filter((id) => id > 0);
    const extraCartIds = Array.from(new Set([...checkoutCartIds, ...rzpCartIds]));

    const activeCarts = await this.prisma.cart.findMany({
      where: {
        status: 'active',
        items: { some: {} },
        OR: [
          ...(extraCartIds.length > 0 ? [{ id: { in: extraCartIds } }] : []),
          {
            customerId: { not: null },
            abandonedAt: { gte: lookbackStart },
          },
          {
            customerId: { not: null },
            updatedAt: { gte: lookbackStart },
          },
        ],
      },
      include: {
        customer: {
          select: { id: true, mobile: true },
        },
      },
    });

    const activeCartMap = new Map<number, (typeof activeCarts)[number]>();
    for (const cart of activeCarts) {
      activeCartMap.set(cart.id, cart);
    }

    const candidatesByCartId = new Map<number, RecoveryCandidate>();
    let liveOrderFetches = 0;

    // 4A. Prioritize checkout-initiated carts (capturing phone numbers from Razorpay & ActivityLog)
    for (const [cartId, entry] of latestLogByCartId.entries()) {
      const cart = activeCartMap.get(cartId);
      if (!cart) continue;

      const { log, parsed, razorpayOrderId } = entry;
      let mobile =
        this.normalizeIndianMobile(parsed?.customerMobile) ||
        this.normalizeIndianMobile(cart.customer?.mobile);

      let ro = razorpayOrderId ? rzpOrderMap.get(razorpayOrderId) : null;
      if (!ro && !mobile && razorpayOrderId && razorpayOrderId.startsWith('order_') && liveOrderFetches < 15) {
        liveOrderFetches++;
        ro = await this.paymentService.fetchOrder(razorpayOrderId).catch(() => null);
      }

      if (ro && (ro.status === 'paid' || Number(ro.amount_paid || 0) > 0)) {
        await this.markCartRecovered({
          cartId,
          razorpayOrderId,
          reason: 'Paid in Razorpay',
        });
        continue;
      }

      if (!mobile && ro) {
        mobile = this.extractContactFromRazorpay(ro);
        if (!mobile && (ro.status === 'attempted' || Number(ro.attempts || 0) > 0) && razorpayOrderId) {
          const paymentsRes = await this.paymentService
            .fetchOrderPayments(razorpayOrderId)
            .catch(() => ({ items: [] }));
          const paymentItems = Array.isArray(paymentsRes?.items) ? paymentsRes.items : [];
          mobile = this.extractContactFromRazorpay(ro, paymentItems);
        }

        // Persist discovered Razorpay phone into ActivityLog so future sweeps don't need to refetch
        if (mobile && !parsed?.customerMobile) {
          await this.prisma.activityLog
            .update({
              where: { id: log.id },
              data: {
                newData: JSON.stringify({
                  ...parsed,
                  customerMobile: mobile,
                  stage: parsed?.stage || 'Razorpay Contact Captured',
                }),
                updatedAt: now,
              },
            })
            .catch(() => {});
        }
      }

      if (!mobile) continue;

      const rawRef = parsed?.initiatedAt || cart.abandonedAt || log.createdAt || cart.updatedAt || now;
      candidatesByCartId.set(cartId, {
        cartId,
        customerId: cart.customerId || log.customerId || null,
        mobile,
        razorpayOrderId: razorpayOrderId || null,
        referenceTime: new Date(rawRef),
      });
    }

    // 4B. Fallback for Razorpay Magic Orders whose cart is still active even if CHECKOUT_INITIATED log wasn't saved
    for (const ro of rzpOrders) {
      const cartId = Number(ro?.notes?.cartId || 0);
      if (!cartId || candidatesByCartId.has(cartId)) continue;
      if (ro.status === 'paid' || Number(ro.amount_paid || 0) > 0) continue;

      const cart = activeCartMap.get(cartId);
      if (!cart) continue;

      const mobile =
        this.extractContactFromRazorpay(ro) || this.normalizeIndianMobile(cart.customer?.mobile);
      if (!mobile) continue;

      const refDate = ro.created_at
        ? new Date(Number(ro.created_at) * 1000)
        : cart.abandonedAt || cart.updatedAt || now;

      candidatesByCartId.set(cartId, {
        cartId,
        customerId: cart.customerId || null,
        mobile,
        razorpayOrderId: ro.id,
        referenceTime: refDate,
      });
    }

    // 4C. Signed-in / registered customers who added items to cart without clicking Checkout
    for (const cart of activeCarts) {
      if (candidatesByCartId.has(cart.id)) continue;
      const mobile = this.normalizeIndianMobile(cart.customer?.mobile);
      if (!mobile) continue;

      const refDate = cart.abandonedAt || cart.updatedAt || cart.createdAt;
      if (!refDate || refDate < lookbackStart) continue;

      candidatesByCartId.set(cart.id, {
        cartId: cart.id,
        customerId: cart.customerId,
        mobile,
        razorpayOrderId: null,
        referenceTime: new Date(refDate),
      });
    }

    // 5. Upsert candidates into AbandonedCartReminder without mutating Cart.updatedAt
    const candidateCartIds = Array.from(candidatesByCartId.keys());
    if (candidateCartIds.length === 0) {
      return { discovered: 0, updated: 0, stopped };
    }

    const existingRows = await this.prisma.abandonedCartReminder.findMany({
      where: { cartId: { in: candidateCartIds } },
    });
    const existingByCartId = new Map<number, (typeof existingRows)[number]>();
    for (const row of existingRows) {
      if (row.cartId) existingByCartId.set(row.cartId, row);
    }

    let discovered = 0;
    let updated = 0;

    for (const candidate of candidatesByCartId.values()) {
      const existing = existingByCartId.get(candidate.cartId);

      if (!existing) {
        await this.prisma.abandonedCartReminder.create({
          data: {
            cartId: candidate.cartId,
            customerId: candidate.customerId,
            mobile: candidate.mobile,
            razorpayOrderId: candidate.razorpayOrderId,
            status: 'active',
            sentCount: 0,
            failureCount: 0,
            referenceTime: candidate.referenceTime,
            nextSendAt: new Date(candidate.referenceTime.getTime() + cfg.initialDelayMs),
          },
        });
        discovered++;
        continue;
      }

      if (existing.status === 'active') {
        const needsMetadataUpdate =
          existing.mobile !== candidate.mobile ||
          existing.customerId !== (candidate.customerId ?? existing.customerId) ||
          (candidate.razorpayOrderId && existing.razorpayOrderId !== candidate.razorpayOrderId);

        if (needsMetadataUpdate) {
          await this.prisma.abandonedCartReminder.update({
            where: { id: existing.id },
            data: {
              mobile: candidate.mobile,
              customerId: candidate.customerId ?? existing.customerId,
              razorpayOrderId: candidate.razorpayOrderId || existing.razorpayOrderId,
            },
          });
          updated++;
        }
        continue;
      }

      // If cart was previously emptied ('cleared') and user re-added items after it cleared, start a fresh cycle
      if (
        existing.status === 'cleared' &&
        candidate.referenceTime.getTime() > existing.updatedAt.getTime()
      ) {
        await this.prisma.abandonedCartReminder.update({
          where: { id: existing.id },
          data: {
            customerId: candidate.customerId ?? existing.customerId,
            mobile: candidate.mobile,
            razorpayOrderId: candidate.razorpayOrderId,
            status: 'active',
            sentCount: 0,
            failureCount: 0,
            referenceTime: candidate.referenceTime,
            nextSendAt: new Date(candidate.referenceTime.getTime() + cfg.initialDelayMs),
            lastError: null,
            stoppedReason: null,
          },
        });
        discovered++;
      }
    }

    return { discovered, updated, stopped };
  }

  private async processDueReminders(
    now: Date,
    cfg: ReturnType<AbandonedCartRecoveryService['getConfig']>,
  ): Promise<{ stopped: number; sent: number; skippedDedup: number; failed: number }> {
    const dueReminders = await this.prisma.abandonedCartReminder.findMany({
      where: {
        status: 'active',
        nextSendAt: { lte: now },
        sentCount: { lt: cfg.maxReminders },
      },
      include: {
        cart: {
          select: {
            id: true,
            status: true,
            customerId: true,
            _count: { select: { items: true } },
            customer: { select: { id: true, mobile: true } },
            items: {
              take: 3,
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              include: {
                productVariant: {
                  include: {
                    variantImages: {
                      orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
                      include: { media: { select: { filePath: true, fileName: true } } },
                    },
                    product: {
                      include: {
                        productMedia: {
                          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
                          include: { media: { select: { filePath: true, fileName: true } } },
                        },
                      },
                    },
                  },
                },
                Product: {
                  include: {
                    productMedia: {
                      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
                      include: { media: { select: { filePath: true, fileName: true } } },
                    },
                  },
                },
                belt: {
                  include: {
                    image: { select: { filePath: true, fileName: true } },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { nextSendAt: 'asc' },
      take: 100,
    });

    let stopped = 0;
    let sent = 0;
    let skippedDedup = 0;
    let failed = 0;

    // Prevent same-run duplicates across multiple open carts belonging to the same phone number
    const dispatchedMobilesThisRun = new Set<string>();

    for (const reminder of dueReminders) {
      const cartItemsCount = reminder.cart?._count?.items ?? 0;
      if (!reminder.cart || reminder.cart.status !== 'active' || cartItemsCount <= 0) {
        const isCompleted = reminder.cart?.status === 'completed';
        await this.prisma.abandonedCartReminder.update({
          where: { id: reminder.id },
          data: {
            status: isCompleted ? 'purchased' : 'cleared',
            stoppedReason: isCompleted ? 'Cart completed' : 'Cart emptied or removed',
          },
        });
        stopped++;
        continue;
      }

      const cleanMobile =
        this.normalizeIndianMobile(reminder.mobile) ||
        this.normalizeIndianMobile(reminder.cart.customer?.mobile);
      if (!cleanMobile) {
        await this.prisma.abandonedCartReminder.update({
          where: { id: reminder.id },
          data: {
            status: 'failed',
            stoppedReason: 'No valid 10-digit Indian mobile number',
          },
        });
        stopped++;
        continue;
      }

      const purchaseReason = await this.findOrderOrPaidReason(reminder, cleanMobile);
      if (purchaseReason) {
        await this.prisma.abandonedCartReminder.update({
          where: { id: reminder.id },
          data: {
            status: 'purchased',
            stoppedReason: purchaseReason,
          },
        });
        stopped++;
        continue;
      }

      const dedupCutoff = new Date(now.getTime() - cfg.mobileDedupWindowMs);
      const recentForMobile = dispatchedMobilesThisRun.has(cleanMobile)
        ? { lastSentAt: now }
        : await this.prisma.abandonedCartReminder.findFirst({
            where: {
              mobile: cleanMobile,
              lastSentAt: { gte: dedupCutoff },
            },
            orderBy: { lastSentAt: 'desc' },
            select: { lastSentAt: true },
          });

      if (recentForMobile?.lastSentAt) {
        const deferUntil = new Date(
          new Date(recentForMobile.lastSentAt).getTime() + cfg.repeatIntervalMs,
        );
        await this.prisma.abandonedCartReminder.update({
          where: { id: reminder.id },
          data: { nextSendAt: deferUntil },
        });
        skippedDedup++;
        continue;
      }

      const imagePath = this.resolveFirstCartItemImagePath(reminder.cart.items || []);
      const checkoutUrl = this.buildRecoveryCheckoutUrl(
        cfg.shopNowUrl,
        reminder.cartId,
        reminder.id,
        cleanMobile,
      );
      const sendResult = await this.whatsappService.sendAbandonedCartReminder(cleanMobile, {
        templateId: cfg.templateId,
        shopNowUrl: checkoutUrl,
        copyCode: cfg.copyCode,
        imagePath,
      });

      const truncatedResponse = sendResult.apiResult
        ? JSON.stringify(sendResult.apiResult).slice(0, 1000)
        : sendResult.message.slice(0, 500);

      if (sendResult.success) {
        dispatchedMobilesThisRun.add(cleanMobile);
        const nextCount = reminder.sentCount + 1;
        const reachedMax = nextCount >= cfg.maxReminders;
        const nextSendAt = new Date(now.getTime() + cfg.repeatIntervalMs);

        await this.prisma.abandonedCartReminder.update({
          where: { id: reminder.id },
          data: {
            mobile: cleanMobile,
            sentCount: nextCount,
            failureCount: 0,
            lastSentAt: now,
            nextSendAt,
            status: reachedMax ? 'max_sent' : 'active',
            stoppedReason: reachedMax ? `Completed ${cfg.maxReminders}-day reminder sequence` : null,
            lastTemplateId: sendResult.templateId,
            lastError: null,
            lastApiResponse: truncatedResponse,
          },
        });

        await this.logReminderDispatch({
          customerId: reminder.customerId || reminder.cart.customerId || null,
          cartId: reminder.cartId,
          mobile: cleanMobile,
          dayNumber: nextCount,
          maxReminders: cfg.maxReminders,
          templateId: sendResult.templateId,
          shopNowUrl: checkoutUrl,
          now,
        });

        sent++;
      } else {
        const nextFailures = reminder.failureCount + 1;
        const exhaustedRetries = nextFailures >= 5;
        await this.prisma.abandonedCartReminder.update({
          where: { id: reminder.id },
          data: {
            failureCount: nextFailures,
            lastTemplateId: sendResult.templateId,
            lastError: sendResult.message.slice(0, 500),
            lastApiResponse: truncatedResponse,
            nextSendAt: exhaustedRetries
              ? reminder.nextSendAt
              : new Date(now.getTime() + cfg.retryDelayMs),
            status: exhaustedRetries ? 'failed' : 'active',
            stoppedReason: exhaustedRetries ? 'Max delivery retries exceeded' : null,
          },
        });
        failed++;
      }
    }

    return { stopped, sent, skippedDedup, failed };
  }

  private async findOrderOrPaidReason(
    reminder: {
      customerId: number | null;
      razorpayOrderId: string | null;
      referenceTime: Date;
    },
    cleanMobile: string,
  ): Promise<string | null> {
    if (reminder.razorpayOrderId) {
      const existingAttempt = await this.prisma.paymentAttempt.findFirst({
        where: { attemptId: reminder.razorpayOrderId },
        select: { orderId: true },
      });
      if (existingAttempt) return 'Order already recorded for Razorpay session';
    }

    const orderWindowStart = new Date(reminder.referenceTime.getTime() - 2 * 60 * 1000);
    const mobileVariants = [cleanMobile, `91${cleanMobile}`, `+91${cleanMobile}`];

    const matchingOrder = await this.prisma.order.findFirst({
      where: {
        createdAt: { gte: orderWindowStart },
        status: { notIn: ['cancelled', 'refunded'] },
        AND: [
          {
            OR: [
              { paymentStatus: { in: ['paid', 'partially_paid'] } },
              { paymentMethod: { in: ['cod', 'partial_cod'] } },
            ],
          },
          {
            OR: [
              ...(reminder.customerId ? [{ customerId: reminder.customerId }] : []),
              { customerMobile: { in: mobileVariants } },
              { customerMobile: { endsWith: cleanMobile } },
            ],
          },
        ],
      },
      select: { id: true, orderNumber: true },
    });

    if (matchingOrder) {
      return `Order placed (${matchingOrder.orderNumber || `#${matchingOrder.id}`})`;
    }

    if (reminder.razorpayOrderId && reminder.razorpayOrderId.startsWith('order_')) {
      const rzpOrder = await this.paymentService
        .fetchOrder(reminder.razorpayOrderId)
        .catch(() => null);
      if (rzpOrder && (rzpOrder.status === 'paid' || Number(rzpOrder.amount_paid || 0) > 0)) {
        return 'Paid in Razorpay';
      }
    }

    return null;
  }

  private async logReminderDispatch(params: {
    customerId: number | null;
    cartId: number | null;
    mobile: string;
    dayNumber: number;
    maxReminders: number;
    templateId: string;
    shopNowUrl: string;
    now: Date;
  }) {
    const { customerId, cartId, mobile, dayNumber, maxReminders, templateId, shopNowUrl, now } =
      params;

    await this.prisma.activityLog
      .create({
        data: {
          customerId,
          action: 'ABANDONED_CART_WHATSAPP_SENT',
          entityType: 'cart',
          entityId: cartId,
          oldData: mobile,
          newData: JSON.stringify({
            dayNumber,
            maxReminders,
            templateId,
            shopNowUrl,
            mobile,
            sentAt: now.toISOString(),
          }),
          createdAt: now,
          updatedAt: now,
        },
      })
      .catch(() => {});

    if (customerId) {
      await this.prisma.notificationLog
        .create({
          data: {
            customerId,
            type: 'whatsapp_abandoned_cart',
            subject: `Abandoned Cart Reminder (${dayNumber}/${maxReminders})`,
            content: `Sent Zaple template ${templateId} to ${mobile}`,
            createdAt: now,
            updatedAt: now,
          },
        })
        .catch(() => {});
    }
  }

  async getRecoveryStatus() {
    const cfg = this.getConfig();
    const [groupedCounts, recentReminders] = await Promise.all([
      this.prisma.abandonedCartReminder.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.abandonedCartReminder.findMany({
        orderBy: { updatedAt: 'desc' },
        take: 25,
        include: {
          customer: { select: { id: true, name: true } },
        },
      }),
    ]);

    const counts: Record<string, number> = {
      active: 0,
      max_sent: 0,
      purchased: 0,
      cleared: 0,
      failed: 0,
    };
    for (const row of groupedCounts) {
      counts[row.status] = row._count._all;
    }

    return {
      config: {
        enabled: cfg.enabled,
        templateId: cfg.templateId,
        shopNowUrl: cfg.shopNowUrl,
        copyCode: cfg.copyCode,
        initialDelayHours: Number((cfg.initialDelayMs / 3600000).toFixed(2)),
        repeatIntervalHours: Number((cfg.repeatIntervalMs / 3600000).toFixed(2)),
        maxReminders: cfg.maxReminders,
      },
      counts,
      recent: recentReminders.map((r) => ({
        id: r.id,
        cartId: r.cartId,
        customerId: r.customerId,
        customerName: r.customer?.name || 'Razorpay / Guest Shopper',
        mobileMasked: r.mobile ? `******${r.mobile.slice(-4)}` : '',
        razorpayOrderId: r.razorpayOrderId,
        status: r.status,
        sentCount: r.sentCount,
        failureCount: r.failureCount,
        referenceTime: r.referenceTime,
        lastSentAt: r.lastSentAt,
        nextSendAt: r.nextSendAt,
        stoppedReason: r.stoppedReason,
        lastError: r.lastError,
      })),
    };
  }

  private buildRecoveryCheckoutUrl(
    baseShopUrl: string,
    cartId: number | null | undefined,
    reminderId: number,
    mobile: string,
  ): string {
    const rawBase = (baseShopUrl || 'https://fylexwatches.com/cart').trim();
    if (!cartId) return rawBase;

    const token = signCartRecoveryToken({
      purpose: 'cart_recovery',
      cartId,
      reminderId,
      mobile,
    });

    try {
      const url = new URL(rawBase);
      if (url.pathname === '/' || url.pathname === '/checkout' || url.pathname === '/checkout/') {
        url.pathname = '/cart';
      }
      url.searchParams.set('recover', token);
      url.searchParams.set('autocheckout', '1');
      return url.toString();
    } catch {
      const sep = rawBase.includes('?') ? '&' : '?';
      return `${rawBase}${sep}recover=${encodeURIComponent(token)}&autocheckout=1`;
    }
  }
}
