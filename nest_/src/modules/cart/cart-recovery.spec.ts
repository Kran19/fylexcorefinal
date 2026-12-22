import { BadRequestException } from '@nestjs/common';
import { CartService } from './cart.service';
import { signCartRecoveryToken } from './cart-recovery-token.util';

describe('CartService.recoverCart', () => {
  const createCartServiceTestEnv = () => {
    const carts = new Map<number, any>();
    const cartItems = new Map<number, any>();
    let nextCartId = 500;
    let nextItemId = 900;

    const prismaMock: any = {
      cart: {
        findFirst: jest.fn(async ({ where }: any) => {
          const all = Array.from(carts.values());
          const match = all.find((c) => {
            if (where?.id !== undefined && c.id !== where.id) return false;
            if (where?.sessionId !== undefined && c.sessionId !== where.sessionId) return false;
            if (where?.customerId !== undefined && c.customerId !== where.customerId) return false;
            if (where?.status !== undefined && c.status !== where.status) return false;
            return true;
          });
          if (!match) return null;
          const items = Array.from(cartItems.values()).filter((i) => i.cartId === match.id);
          return { ...match, items };
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = carts.get(where.id);
          const updated = { ...existing, ...data };
          carts.set(where.id, updated);
          return updated;
        }),
      },
      cartItem: {
        create: jest.fn(async ({ data }: any) => {
          const row = { id: nextItemId++, ...data };
          cartItems.set(row.id, row);
          return row;
        }),
      },
    };

    const marketingMock: any = {};
    const service = new CartService(prismaMock, marketingMock);

    jest.spyOn(service, 'getOrCreateCart').mockImplementation(async (idOrSession: string) => {
      const isNum = /^\d+$/.test(String(idOrSession || ''));
      const found = Array.from(carts.values()).find((c) =>
        isNum
          ? c.customerId === Number(idOrSession) && c.status === 'active'
          : c.sessionId === idOrSession && c.status === 'active',
      );
      if (found) {
        return {
          ...found,
          items: Array.from(cartItems.values()).filter((i) => i.cartId === found.id),
        };
      }
      const created = {
        id: nextCartId++,
        customerId: isNum ? Number(idOrSession) : null,
        sessionId: isNum ? null : idOrSession,
        status: 'active',
        offerId: null,
        subtotal: 0,
        discountTotal: 0,
        grandTotal: 0,
      };
      carts.set(created.id, created);
      return { ...created, items: [] };
    });

    jest.spyOn(service, 'updateCartTotals').mockImplementation(async (cartId: number) => {
      const existing = carts.get(cartId);
      const items = Array.from(cartItems.values()).filter((i) => i.cartId === cartId);
      const subtotal = items.reduce((sum, i) => sum + Number(i.total || 0), 0);
      carts.set(cartId, { ...existing, subtotal, discountTotal: 0, grandTotal: subtotal });
    });

    jest.spyOn(service, 'getCart').mockImplementation(async (idOrSession: string) => {
      const isNum = /^\d+$/.test(String(idOrSession || ''));
      const found = Array.from(carts.values()).find((c) =>
        isNum
          ? c.customerId === Number(idOrSession) && c.status === 'active'
          : c.sessionId === idOrSession && c.status === 'active',
      );
      if (!found) return null;
      return {
        ...found,
        items: Array.from(cartItems.values()).filter((i) => i.cartId === found.id),
      };
    });

    return { service, carts, cartItems, prismaMock };
  };

  it('rejects invalid or tampered recovery tokens', async () => {
    const { service } = createCartServiceTestEnv();
    await expect(service.recoverCart('invalid.jwt.token', 'gst_abc')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('reports alreadyCompleted when abandoned cart has already been purchased', async () => {
    const { service, carts } = createCartServiceTestEnv();
    carts.set(10, { id: 10, customerId: 5, sessionId: null, status: 'completed', offerId: null });

    const token = signCartRecoveryToken({ purpose: 'cart_recovery', cartId: 10, mobile: '9876543210' });
    const res = await service.recoverCart(token, '');

    expect(res.recovered).toBe(false);
    expect(res.alreadyCompleted).toBe(true);
  });

  it('adopts original guest session cart across browsers and clears pre-applied offerId', async () => {
    const { service, carts, cartItems, prismaMock } = createCartServiceTestEnv();
    carts.set(20, {
      id: 20,
      customerId: null,
      sessionId: 'gst_original_123',
      status: 'active',
      offerId: 7,
      customer: null,
    });
    cartItems.set(1, {
      id: 1,
      cartId: 20,
      productVariantId: 301,
      beltId: null,
      quantity: 1,
      unitPrice: 6999,
      total: 6999,
    });

    const token = signCartRecoveryToken({
      purpose: 'cart_recovery',
      cartId: 20,
      reminderId: 4,
      mobile: '919876543210',
    });

    const res: any = await service.recoverCart(token, '');
    expect(res.recovered).toBe(true);
    expect(res.sessionId).toBe('gst_original_123');
    expect(res.prefill).toEqual({ name: '', contact: '9876543210' });
    expect(res.cart.items).toHaveLength(1);
    expect(res.cart.items[0].productVariantId).toBe(301);
    expect(prismaMock.cart.update).toHaveBeenCalledWith({
      where: { id: 20 },
      data: { offerId: null },
    });
  });

  it('clones customer cart items idempotently into a fresh guest session without exposing account tokens', async () => {
    const { service, carts, cartItems, prismaMock } = createCartServiceTestEnv();
    carts.set(30, {
      id: 30,
      customerId: 77,
      sessionId: null,
      status: 'active',
      offerId: 9,
      customer: { id: 77, name: 'Aarav Patel', mobile: '9988776655' },
    });
    cartItems.set(11, {
      id: 11,
      cartId: 30,
      productVariantId: 401,
      beltId: null,
      quantity: 1,
      unitPrice: 6445,
      total: 6445,
    });
    cartItems.set(12, {
      id: 12,
      cartId: 30,
      productVariantId: null,
      beltId: 52,
      quantity: 2,
      unitPrice: 999,
      total: 1998,
    });

    const token = signCartRecoveryToken({
      purpose: 'cart_recovery',
      cartId: 30,
      mobile: '9988776655',
    });

    // First click from WhatsApp Safari browser (fresh guest session)
    const first: any = await service.recoverCart(token, 'gst_whatsapp_browser');
    expect(first.recovered).toBe(true);
    expect(first.sessionId).toBe('gst_whatsapp_browser');
    expect(first.prefill).toEqual({ name: 'Aarav Patel', contact: '9988776655' });
    expect(first.cart.items).toHaveLength(2);
    expect(prismaMock.cartItem.create).toHaveBeenCalledTimes(2);
    expect(first.cart.offerId).toBeNull();

    // Clicking the same link a second time must not duplicate items
    const second: any = await service.recoverCart(token, 'gst_whatsapp_browser');
    expect(second.recovered).toBe(true);
    expect(second.cart.items).toHaveLength(2);
    expect(prismaMock.cartItem.create).toHaveBeenCalledTimes(2);
  });

  it('restores original cart directly when logged-in owner opens the recovery link', async () => {
    const { service, carts, cartItems } = createCartServiceTestEnv();
    carts.set(40, {
      id: 40,
      customerId: 88,
      sessionId: null,
      status: 'active',
      offerId: 3,
      customer: { id: 88, name: 'Heet', mobile: '7069211020' },
    });
    cartItems.set(21, {
      id: 21,
      cartId: 40,
      productVariantId: 505,
      beltId: null,
      quantity: 1,
      unitPrice: 6999,
      total: 6999,
    });

    const token = signCartRecoveryToken({
      purpose: 'cart_recovery',
      cartId: 40,
      mobile: '7069211020',
    });

    const res: any = await service.recoverCart(token, '88');
    expect(res.recovered).toBe(true);
    expect(res.sessionId).toBeNull();
    expect(res.cart.id).toBe(40);
    expect(res.cart.offerId).toBeNull();
    expect(res.prefill).toEqual({ name: 'Heet', contact: '7069211020' });
  });
});
