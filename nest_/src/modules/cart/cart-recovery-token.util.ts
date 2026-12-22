import { JwtService } from '@nestjs/jwt';
import { jwtConstants } from '../auth/constants';

export interface CartRecoveryTokenPayload {
  purpose: 'cart_recovery';
  cartId: number;
  reminderId?: number;
  mobile?: string;
}

const RECOVERY_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

function createRecoveryJwtService(): JwtService {
  return new JwtService({
    secret: process.env.JWT_SECRET || jwtConstants.secret,
  });
}

/**
 * Signs a short-lived cart recovery token used in abandoned-cart WhatsApp checkout links.
 */
export function signCartRecoveryToken(payload: CartRecoveryTokenPayload): string {
  return createRecoveryJwtService().sign(payload, {
    expiresIn: RECOVERY_TOKEN_TTL_SECONDS,
  });
}

/**
 * Verifies a cart recovery token and validates its purpose and cartId claim.
 */
export function verifyCartRecoveryToken(token: string): CartRecoveryTokenPayload {
  const decoded = createRecoveryJwtService().verify<CartRecoveryTokenPayload>(token);
  const cartId = Number(decoded?.cartId);
  if (!decoded || decoded.purpose !== 'cart_recovery' || !Number.isInteger(cartId) || cartId <= 0) {
    throw new Error('Invalid cart recovery token');
  }
  return {
    ...decoded,
    cartId,
  };
}
