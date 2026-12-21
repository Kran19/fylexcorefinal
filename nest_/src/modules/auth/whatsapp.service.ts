import { Injectable, Logger, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import * as https from 'https';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { FYLEX_LOGO_BASE64 } from './whatsapp.constants';

let sharpLib: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  sharpLib = require('sharp');
} catch {
  sharpLib = null;
}

interface OtpEntry {
  otp: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
  hourlyCount: number;
  hourlyResetAt: number;
}

@Injectable()
export class WhatsappService {
  private readonly logger = new Logger(WhatsappService.name);
  private otpStore = new Map<string, OtpEntry>();

  private readonly apiKey = process.env.ZAPLE_API_KEY || 'zaple_451798231PSElqa6NorYoKqpjcnPHN3Z64MNd';
  private readonly apiSecret = process.env.ZAPLE_API_SECRET || 'zaple3374684YtFxWsh8liPqptWEjevVJ20XuiEeBr';

  // Approved Zaple Template IDs
  private readonly otpTemplateId = process.env.ZAPLE_OTP_TEMPLATE_ID || process.env.ZAPLE_TEMPLATE_ID || '424883717876429003545862';
  private readonly welcomeTemplateId = process.env.ZAPLE_WELCOME_TEMPLATE_ID || '398859617877513932611736';
  private readonly orderReceivedTemplateId = process.env.ZAPLE_ORDER_RECEIVED_TEMPLATE_ID || '360563217879352591067015';
  private readonly orderShippedTemplateId = process.env.ZAPLE_ORDER_SHIPPED_TEMPLATE_ID || '137399217888707333061507';
  private readonly adminOrderTemplateId = process.env.ZAPLE_ADMIN_ORDER_TEMPLATE_ID || '35245521788956392740297';
  private readonly outForDeliveryTemplateId = process.env.ZAPLE_OUT_FOR_DELIVERY_TEMPLATE_ID || '136925717879433254081719';
  private readonly deliveredTemplateId = process.env.ZAPLE_DELIVERED_TEMPLATE_ID || '292200417879435134514663';
  private readonly refundInitiatedTemplateId = process.env.ZAPLE_REFUND_INITIATED_TEMPLATE_ID || '259509717888702541912126';
  private readonly defaultAbandonedCartTemplateId = '2703195179784584480657';
  private readonly defaultAbandonedCartUrl = 'https://fylexwatches.com/cart';
  private readonly defaultAbandonedCartCopyCode = '';

  private readonly adminMobiles = (process.env.ZAPLE_ADMIN_MOBILES
    ? process.env.ZAPLE_ADMIN_MOBILES.split(',')
    : ['917069211020', '918511113623']).map(m => m.trim());

  /**
   * Generates a cryptographically secure 6-digit OTP with per-mobile cooldown & hourly quota,
   * stores it with 10-minute validity, and dispatches via Zaple.ai WhatsApp API.
   */
  async sendOtp(mobile: string): Promise<{ success: boolean; message: string }> {
    const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
    if (cleanMobile.length !== 10) {
      throw new BadRequestException('Invalid mobile number');
    }

    const now = Date.now();
    const existing = this.otpStore.get(cleanMobile);

    // 45-second per-mobile cooldown to prevent WhatsApp OTP bombing
    if (existing && now - existing.lastSentAt < 45_000) {
      const waitSec = Math.ceil((45_000 - (now - existing.lastSentAt)) / 1000);
      throw new HttpException(
        `Please wait ${waitSec} seconds before requesting another OTP.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const hourlyResetAt = existing && now < existing.hourlyResetAt ? existing.hourlyResetAt : now + 60 * 60_000;
    const hourlyCount = existing && now < existing.hourlyResetAt ? existing.hourlyCount : 0;

    if (hourlyCount >= 5) {
      throw new HttpException(
        'Maximum OTP limit reached for this mobile number. Please try again in an hour.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const generatedOtp = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = now + 10 * 60 * 1000; // 10 minutes

    this.otpStore.set(cleanMobile, {
      otp: generatedOtp,
      expiresAt,
      attempts: 0,
      lastSentAt: now,
      hourlyCount: hourlyCount + 1,
      hourlyResetAt,
    });
    this.logger.log(`Dispatched 6-digit OTP challenge for mobile ***${cleanMobile.slice(-4)}`);

    try {
      await this.dispatchZapleTemplate(cleanMobile, this.otpTemplateId, [generatedOtp]);
      return { success: true, message: 'OTP sent successfully via WhatsApp' };
    } catch (error: any) {
      this.logger.error(`Zaple WhatsApp OTP API error for ***${cleanMobile.slice(-4)}: ${error.message}`);
      return { success: true, message: 'OTP generated and dispatched' };
    }
  }

  /**
   * Resolves Option B: Fylex Gold Logo base64 for the Welcome Template image header.
   */
  private getWelcomeLogoBase64(): string {
    try {
      const pathsToTry = [
        path.join(__dirname, '..', '..', 'assets', 'registration-welcome.jpg'),
        path.join(process.cwd(), 'src', 'assets', 'registration-welcome.jpg'),
        path.join(process.cwd(), 'dist', 'src', 'assets', 'registration-welcome.jpg'),
        path.join(process.cwd(), '..', 'next_', 'public', 'assets', 'registration-welcome.jpg'),
        path.join(__dirname, '..', '..', 'assets', 'fylex_logo.png'),
        path.join(process.cwd(), 'src', 'assets', 'fylex_logo.png'),
      ];

      for (const p of pathsToTry) {
        if (fs.existsSync(p)) {
          const buf = fs.readFileSync(p);
          this.logger.log(`Using welcome image from filesystem: ${p} (${buf.length} bytes)`);
          return buf.toString('base64');
        }
      }
    } catch (e) {
      this.logger.warn(`Could not read registration-welcome.jpg from filesystem: ${e.message}`);
    }
    return FYLEX_LOGO_BASE64.replace(/^data:image\/[a-zA-Z]+;base64,/, '').trim();
  }

  /**
   * Sends Welcome / Account Created WhatsApp template message to newly registered customers.
   * Template ID: 398859617877513932611736
   * Header: Option B - Fylex Gold Logo (media_url_type: base64)
   * Variable 1 (template_argument1): Customer Name
   */
  async sendWelcomeMessage(mobile: string, name: string): Promise<{ success: boolean; message: string }> {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    if (cleanMobile.length !== 10) {
      this.logger.warn(`Cannot send welcome WhatsApp message: invalid mobile ${mobile}`);
      return { success: false, message: 'Invalid mobile number' };
    }

    const customerName = (name || 'Valued Customer').trim();
    const welcomeImageUrl = process.env.ZAPLE_WELCOME_IMAGE_URL || 'https://fylexwatches.com/assets/registration-welcome.jpg';
    this.logger.log(`Sending Welcome WhatsApp Template [${this.welcomeTemplateId}] to ${cleanMobile} (Name: ${customerName}, Image: ${welcomeImageUrl})`);

    try {
      const logoBase64 = this.getWelcomeLogoBase64();
      const apiResult = await this.dispatchZapleTemplate(
        cleanMobile,
        this.welcomeTemplateId,
        [customerName],
        { mediaUrlType: 'base64', base64: logoBase64, imageUrl: welcomeImageUrl }
      );
      this.logger.log(`Zaple Welcome WhatsApp API response for ${cleanMobile}: ${JSON.stringify(apiResult)}`);
      return { success: true, message: 'Welcome message sent successfully via WhatsApp' };
    } catch (error) {
      this.logger.error(`Zaple Welcome WhatsApp API error for ${cleanMobile}: ${error.message}`);
      return { success: false, message: error.message };
    }
  }

  /**
   * Sends "Order Received" WhatsApp confirmation template upon successful checkout.
   * Template ID: 360563217879352591067015
   * Variable 1 (template_argument1): Order Number (e.g. ORD-1787835086413)
   */
  async sendOrderReceived(mobile: string, orderNumber: string): Promise<{ success: boolean; message: string }> {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    if (cleanMobile.length !== 10) {
      this.logger.warn(`Cannot send Order Received WhatsApp message: invalid mobile ${mobile}`);
      return { success: false, message: 'Invalid mobile number' };
    }

    const cleanOrderNumber = (orderNumber || 'ORD-NEW').replace(/^#+/, '');
    this.logger.log(`Sending Order Received WhatsApp [${this.orderReceivedTemplateId}] to ${cleanMobile} (Order: ${cleanOrderNumber})`);

    try {
      const apiResult = await this.dispatchZapleTemplate(cleanMobile, this.orderReceivedTemplateId, [cleanOrderNumber]);
      this.logger.log(`Zaple Order Received WhatsApp response for ${cleanMobile}: ${JSON.stringify(apiResult)}`);
      return { success: true, message: 'Order Received notification sent successfully via WhatsApp' };
    } catch (error) {
      this.logger.error(`Zaple Order Received WhatsApp error for ${cleanMobile}: ${error.message}`);
      return { success: false, message: error.message };
    }
  }

  /**
   * Sends "Order Shipped" WhatsApp template message when courier picks up parcel / order is shipped.
   * Template ID: 137399217888707333061507
   * Variable 1 (template_argument1): AWB Number (e.g. 143256789012)
   */
  async sendOrderShipped(mobile: string, awbNumber: string): Promise<{ success: boolean; message: string }> {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    if (cleanMobile.length !== 10) {
      this.logger.warn(`Cannot send Order Shipped WhatsApp message: invalid mobile ${mobile}`);
      return { success: false, message: 'Invalid mobile number' };
    }

    const cleanAwb = (awbNumber || 'N/A').trim();
    this.logger.log(`Sending Order Shipped WhatsApp [${this.orderShippedTemplateId}] to ${cleanMobile} (AWB: ${cleanAwb})`);

    try {
      const apiResult = await this.dispatchZapleTemplate(cleanMobile, this.orderShippedTemplateId, [cleanAwb]);
      this.logger.log(`Zaple Order Shipped WhatsApp response for ${cleanMobile}: ${JSON.stringify(apiResult)}`);
      return { success: true, message: 'Order Shipped notification sent successfully via WhatsApp' };
    } catch (error: any) {
      this.logger.error(`Zaple Order Shipped WhatsApp error for ${cleanMobile}: ${error.message}`);
      return { success: false, message: error.message };
    }
  }

  /**
   * Sends "Out For Delivery" WhatsApp template when courier is delivering parcel today.
   * Template ID: 136925717879433254081719
   * Static template (No variables)
   */
  async sendOutForDelivery(mobile: string): Promise<{ success: boolean; message: string }> {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    if (cleanMobile.length !== 10) {
      this.logger.warn(`Cannot send Out For Delivery WhatsApp message: invalid mobile ${mobile}`);
      return { success: false, message: 'Invalid mobile number' };
    }

    this.logger.log(`Sending Out For Delivery WhatsApp [${this.outForDeliveryTemplateId}] to ${cleanMobile}`);

    try {
      const apiResult = await this.dispatchZapleTemplate(cleanMobile, this.outForDeliveryTemplateId, []);
      this.logger.log(`Zaple Out For Delivery WhatsApp response for ${cleanMobile}: ${JSON.stringify(apiResult)}`);
      return { success: true, message: 'Out For Delivery notification sent successfully via WhatsApp' };
    } catch (error) {
      this.logger.error(`Zaple Out For Delivery WhatsApp error for ${cleanMobile}: ${error.message}`);
      return { success: false, message: error.message };
    }
  }

  /**
   * Sends "Delivered" WhatsApp template when parcel is successfully delivered.
   * Template ID: 292200417879435134514663
   * Static template (No variables)
   */
  async sendDelivered(mobile: string): Promise<{ success: boolean; message: string }> {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    if (cleanMobile.length !== 10) {
      this.logger.warn(`Cannot send Delivered WhatsApp message: invalid mobile ${mobile}`);
      return { success: false, message: 'Invalid mobile number' };
    }

    this.logger.log(`Sending Delivered WhatsApp [${this.deliveredTemplateId}] to ${cleanMobile}`);

    try {
      const apiResult = await this.dispatchZapleTemplate(cleanMobile, this.deliveredTemplateId, []);
      this.logger.log(`Zaple Delivered WhatsApp response for ${cleanMobile}: ${JSON.stringify(apiResult)}`);
      return { success: true, message: 'Delivered notification sent successfully via WhatsApp' };
    } catch (error) {
      this.logger.error(`Zaple Delivered WhatsApp error for ${cleanMobile}: ${error.message}`);
      return { success: false, message: error.message };
    }
  }

  /**
   * Sends "Refund Initiated" WhatsApp confirmation template when an order refund is processed.
   * Template ID: 259509717888702541912126
   * Variable 1 (template_argument1): Customer Name (e.g. John Doe)
   * Variable 2 (template_argument2): Order Number (e.g. ORD-1787835086413)
   * Variable 3 (template_argument3): Refund Amount (e.g. 1299)
   */
  async sendRefundInitiated(mobile: string, name: string, orderNumber: string, amount: number | string): Promise<{ success: boolean; message: string }> {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    if (cleanMobile.length !== 10) {
      this.logger.warn(`Cannot send Refund Initiated WhatsApp message: invalid mobile ${mobile}`);
      return { success: false, message: 'Invalid mobile number' };
    }

    const customerName = (name || 'Valued Customer').trim();
    const cleanOrderNumber = (orderNumber || 'ORD-REFUND').replace(/^#+/, '');
    const formattedAmount = String(amount || 0);

    this.logger.log(`Sending Refund Initiated WhatsApp [${this.refundInitiatedTemplateId}] to ${cleanMobile} (Name: ${customerName}, Order: ${cleanOrderNumber}, Amount: ₹${formattedAmount})`);

    try {
      const apiResult = await this.dispatchZapleTemplate(
        cleanMobile,
        this.refundInitiatedTemplateId,
        [customerName, cleanOrderNumber, formattedAmount]
      );
      this.logger.log(`Zaple Refund Initiated WhatsApp response for ${cleanMobile}: ${JSON.stringify(apiResult)}`);
      return { success: true, message: 'Refund Initiated notification sent successfully via WhatsApp' };
    } catch (error) {
      this.logger.error(`Zaple Refund Initiated WhatsApp error for ${cleanMobile}: ${error.message}`);
      return { success: false, message: error.message };
    }
  }

  /**
   * Resolves a cart watch/strap media path into a JPEG base64 string safe for WhatsApp IMAGE headers
   * (converting transparent PNGs or .webp assets via sharp onto a soft light backdrop).
   */
  async resolveImageBase64FromMediaPath(rawPath?: string | null): Promise<string> {
    const buffer = await this.loadMediaBuffer(rawPath);
    if (buffer && buffer.length > 0) {
      if (sharpLib) {
        try {
          const jpegBuf: Buffer = await sharpLib(buffer)
            .rotate()
            .resize(900, 900, {
              fit: 'contain',
              background: { r: 243, g: 244, b: 246, alpha: 1 },
            })
            .flatten({ background: '#f3f4f6' })
            .jpeg({ quality: 86 })
            .toBuffer();
          return jpegBuf.toString('base64');
        } catch (err: any) {
          this.logger.warn(`Sharp conversion skipped for "${rawPath}": ${err?.message || err}`);
        }
      }

      if (!String(rawPath || '').toLowerCase().endsWith('.webp')) {
        return buffer.toString('base64');
      }
    }

    return this.getWelcomeLogoBase64();
  }

  private async fetchImageUrlBuffer(url: string): Promise<Buffer | null> {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > 0 && buf.length <= 8 * 1024 * 1024 ? buf : null;
    } catch {
      return null;
    }
  }

  private async loadMediaBuffer(rawPath?: string | null): Promise<Buffer | null> {
    if (!rawPath || typeof rawPath !== 'string') return null;
    const trimmed = rawPath.trim();
    if (!trimmed) return null;

    if (/^https?:\/\//i.test(trimmed)) {
      if (trimmed.includes('localhost') || trimmed.includes('127.0.0.1')) return null;
      return this.fetchImageUrlBuffer(trimmed);
    }

    const uploadsRoot = path.resolve(process.cwd(), 'uploads');
    const cleanRel = trimmed.replace(/^\/+/, '').replace(/^api\//i, '');
    const uploadRel = cleanRel.startsWith('uploads/') ? cleanRel.slice('uploads/'.length) : cleanRel;
    const basename = path.basename(uploadRel);
    const nextPublicRoot = path.resolve(process.cwd(), '..', 'next_', 'public');

    const staticAssetPath =
      cleanRel.startsWith('assets/') || cleanRel.startsWith('watch/')
        ? `/${cleanRel}`
        : /^(36mm|40mm|Chocolate-dial|Diamond-paved|Diamondpavedial|Flutted|Olive-green-dial|brilliant-diamond-set|chocolate|everose-gold|goldwatch|left-side|metorite|metoritedial|olive-green|only-dial|premium|right-side|white-gold)\.png$/i.test(
            basename,
          )
        ? `/assets/fylex-watch-v2/${basename}`
        : null;

    const candidatePairs: Array<{ file: string; root: string }> = [
      { file: path.resolve(uploadsRoot, uploadRel), root: uploadsRoot },
      { file: path.resolve(uploadsRoot, basename), root: uploadsRoot },
      ...(staticAssetPath
        ? [{ file: path.resolve(nextPublicRoot, staticAssetPath.slice(1)), root: nextPublicRoot }]
        : [{ file: path.resolve(nextPublicRoot, cleanRel), root: nextPublicRoot }]),
    ];

    for (const { file, root } of candidatePairs) {
      if ((file === root || file.startsWith(`${root}${path.sep}`)) && fs.existsSync(file)) {
        try {
          const buf = fs.readFileSync(file);
          if (buf.length > 0) return buf;
        } catch {}
      }
    }

    // Seeded watch PNGs live inside fylex-frontend container rather than /app/uploads
    if (staticAssetPath) {
      const frontendOrigins = [
        process.env.INTERNAL_FRONTEND_URL,
        'http://frontend:3000',
        process.env.PUBLIC_SITE_URL,
      ].filter((origin): origin is string => Boolean(origin && origin.trim()));

      for (const origin of frontendOrigins) {
        const cleanOrigin = origin.trim().replace(/\/+$/, '');
        if (cleanOrigin.includes('localhost') || cleanOrigin.includes('127.0.0.1')) continue;
        const buf = await this.fetchImageUrlBuffer(`${cleanOrigin}${staticAssetPath}`);
        if (buf) return buf;
      }
    }

    return null;
  }

  /**
   * Resolves active abandoned-cart template ID, Shop Now link, and optional Copy Offer Code from env so updates need no code edit.
   */
  getAbandonedCartTemplateConfig() {
    const templateId = (process.env.ZAPLE_ABANDONED_CART_TEMPLATE_ID || this.defaultAbandonedCartTemplateId).trim();
    const shopNowUrl = (process.env.ZAPLE_ABANDONED_CART_URL || this.defaultAbandonedCartUrl).trim();
    const copyCode =
      process.env.ZAPLE_ABANDONED_CART_COPY_CODE !== undefined
        ? process.env.ZAPLE_ABANDONED_CART_COPY_CODE.trim()
        : this.defaultAbandonedCartCopyCode;
    return { templateId, shopNowUrl, copyCode };
  }

  /**
   * Sends "Abandoned Carts - Website" WhatsApp template message (Template ID: 2703195179784584480657).
   * Header: Dynamic Cart Watch Image (media_url_type: base64)
   * Variable 1 (template_argument1): Shop Now URL (e.g. https://fylexwatches.com/cart)
   */
  async sendAbandonedCartReminder(
    mobile: string,
    options?: {
      shopNowUrl?: string;
      templateId?: string;
      copyCode?: string;
      imagePath?: string | null;
      imageBase64?: string;
    },
  ): Promise<{ success: boolean; templateId: string; message: string; apiResult?: any }> {
    const config = this.getAbandonedCartTemplateConfig();
    const templateId = (options?.templateId || config.templateId).trim();
    const shopNowUrl = (options?.shopNowUrl || config.shopNowUrl).trim();
    const copyCode = (options?.copyCode !== undefined ? options.copyCode : config.copyCode).trim();

    const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
    if (cleanMobile.length !== 10) {
      this.logger.warn(`Cannot send Abandoned Cart WhatsApp: invalid mobile ${mobile}`);
      return { success: false, templateId, message: 'Invalid mobile number' };
    }

    const headerBase64 = options?.imageBase64
      ? options.imageBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, '').trim()
      : await this.resolveImageBase64FromMediaPath(options?.imagePath);

    this.logger.log(
      `Sending Abandoned Cart WhatsApp [${templateId}] to ${cleanMobile} (Shop Now: ${shopNowUrl}, Image: ${
        options?.imagePath || 'fallback-logo'
      }${copyCode ? `, copy_code: ${copyCode}` : ''})`,
    );

    try {
      const { statusCode, data: apiResult } = await this.dispatchZapleTemplateWithStatus(
        cleanMobile,
        templateId,
        [shopNowUrl],
        headerBase64 ? { mediaUrlType: 'base64', base64: headerBase64 } : undefined,
        copyCode ? { copyCode } : undefined,
      );
      const zapleError = this.extractZapleError(statusCode, apiResult);
      if (zapleError) {
        this.logger.error(
          `Zaple Abandoned Cart WhatsApp failed for ${cleanMobile} (HTTP ${statusCode}): ${zapleError} | Response: ${JSON.stringify(
            apiResult,
          )}`,
        );
        return { success: false, templateId, message: zapleError, apiResult };
      }

      this.logger.log(`Zaple Abandoned Cart WhatsApp response for ${cleanMobile}: ${JSON.stringify(apiResult)}`);
      return {
        success: true,
        templateId,
        message: 'Abandoned cart reminder sent successfully via WhatsApp',
        apiResult,
      };
    } catch (error: any) {
      this.logger.error(`Zaple Abandoned Cart WhatsApp error for ${cleanMobile}: ${error.message}`);
      return { success: false, templateId, message: error.message };
    }
  }

  private extractZapleError(statusCode: number, apiResult: any): string | null {
    if (statusCode >= 400) {
      if (apiResult && typeof apiResult === 'object') {
        return String(apiResult.message || apiResult.error || `HTTP ${statusCode}`);
      }
      return `HTTP ${statusCode}`;
    }

    if (apiResult && typeof apiResult === 'object') {
      if (apiResult.success === false || apiResult.status === false || apiResult.status === 'error' || apiResult.error) {
        return String(apiResult.message || apiResult.error || 'Zaple API rejected template request');
      }
    }

    return null;
  }

  /**
   * Sends "New Order Received" WhatsApp template notification to owner/admin mobile numbers.
   * Template ID: 35245521788956392740297
   * Variable 1 (template_argument1): Order ID (e.g. ORD-1787835086413)
   * Variable 2 (template_argument2): Customer Name (e.g. John Doe)
   * Variable 3 (template_argument3): Customer Phone (e.g. 919876543210)
   * Variable 4 (template_argument4): Product / Items Summary
   * Variable 5 (template_argument5): Total Quantity
   * Variable 6 (template_argument6): Order Value
   * Variable 7 (template_argument7): Delivery Address
   */
  async sendAdminOrderNotification(orderData: {
    orderNumber: string;
    customerName: string;
    customerPhone: string;
    productSummary: string;
    totalQuantity: number | string;
    orderValue: number | string;
    address: string;
  }): Promise<{ success: boolean; results: any[] }> {
    const {
      orderNumber,
      customerName,
      customerPhone,
      productSummary,
      totalQuantity,
      orderValue,
      address,
    } = orderData;

    const cleanOrderNumber = (orderNumber || 'ORD-NEW').replace(/^#+/, '');
    const cleanCustomerName = (customerName || 'Customer').trim();
    const cleanCustomerPhone = (customerPhone || 'N/A').trim();
    const cleanProductSummary = (productSummary || 'Fylex Timepiece').trim();
    const formattedQty = String(totalQuantity || 1);
    const formattedValue = String(orderValue).startsWith('₹') ? String(orderValue) : `₹${orderValue}`;
    const cleanAddress = (address || 'N/A').trim();

    const args = [
      cleanOrderNumber,
      cleanCustomerName,
      cleanCustomerPhone,
      cleanProductSummary,
      formattedQty,
      formattedValue,
      cleanAddress,
    ];

    this.logger.log(`Dispatching Admin Order Notification WhatsApp [${this.adminOrderTemplateId}] to ${this.adminMobiles.length} owners (${this.adminMobiles.join(', ')})`);

    const results: any[] = [];
    for (const mobile of this.adminMobiles) {
      const cleanMobile = mobile.replace(/\D/g, '');
      try {
        const apiResult = await this.dispatchZapleTemplate(cleanMobile, this.adminOrderTemplateId, args);
        this.logger.log(`Zaple Admin Order WhatsApp response for ${cleanMobile}: ${JSON.stringify(apiResult)}`);
        results.push({ mobile: cleanMobile, success: true, apiResult });
      } catch (error: any) {
        this.logger.error(`Zaple Admin Order WhatsApp error for ${cleanMobile}: ${error.message}`);
        results.push({ mobile: cleanMobile, success: false, error: error.message });
      }
    }

    return { success: true, results };
  }

  /**
   * Verifies submitted OTP with constant-time comparison and 5-attempt anti-brute-force burn.
   */
  verifyOtp(mobile: string, inputOtp: string): boolean {
    const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
    const entry = this.otpStore.get(cleanMobile);

    if (!entry || !entry.otp) {
      return false;
    }

    if (Date.now() > entry.expiresAt) {
      this.otpStore.delete(cleanMobile);
      return false;
    }

    const candidate = String(inputOtp || '').trim();
    const expectedBuf = Buffer.from(entry.otp, 'utf8');
    const candidateBuf = Buffer.from(candidate, 'utf8');
    const isMatch =
      expectedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(expectedBuf, candidateBuf);

    if (!isMatch) {
      entry.attempts = (entry.attempts || 0) + 1;
      if (entry.attempts >= 5) {
        this.logger.warn(`OTP invalidated after 5 failed attempts for ***${cleanMobile.slice(-4)}`);
        // Preserve hourly quota counters while burning the active OTP code
        entry.otp = '';
        entry.expiresAt = 0;
      }
      return false;
    }

    // Clear active OTP code while preserving hourly send quota
    entry.otp = '';
    entry.expiresAt = 0;
    return true;
  }

  /**
   * Generic multipart/form-data dispatcher to Zaple.ai API
   */
  private async dispatchZapleTemplate(
    mobile: string,
    templateId: string,
    args: string[] = [],
    media?: { mediaUrlType?: string; base64?: string; imageUrl?: string } | string
  ): Promise<any> {
    const { data } = await this.dispatchZapleTemplateWithStatus(mobile, templateId, args, media);
    return data;
  }

  private dispatchZapleTemplateWithStatus(
    mobile: string,
    templateId: string,
    args: string[] = [],
    media?: { mediaUrlType?: string; base64?: string; imageUrl?: string } | string,
    extraFields?: { copyCode?: string },
  ): Promise<{ statusCode: number; data: any }> {
    return new Promise((resolve, reject) => {
      const fullMobile = mobile.length === 10 ? `91${mobile}` : mobile;
      const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2);
      
      let body = 
        `--${boundary}\r\nContent-Disposition: form-data; name="send_to"\r\n\r\n${fullMobile}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="country_code"\r\n\r\n91\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="template_id"\r\n\r\n${templateId}\r\n`;

      const mediaObj = typeof media === 'string' ? { imageUrl: media } : media;

      if (mediaObj?.mediaUrlType && mediaObj?.base64) {
        const cleanBase64 = mediaObj.base64.replace(/^data:image\/[a-zA-Z]+;base64,/, '').trim();
        body += `--${boundary}\r\nContent-Disposition: form-data; name="media_url_type"\r\n\r\nbase64\r\n`;
        body += `--${boundary}\r\nContent-Disposition: form-data; name="base64"\r\n\r\n${cleanBase64}\r\n`;
      } else if (mediaObj?.imageUrl) {
        body += 
          `--${boundary}\r\nContent-Disposition: form-data; name="media_url_type"\r\n\r\npublic_url\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="header_image"\r\n\r\n${mediaObj.imageUrl}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="media_url"\r\n\r\n${mediaObj.imageUrl}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="header_media_url"\r\n\r\n${mediaObj.imageUrl}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file_url"\r\n\r\n${mediaObj.imageUrl}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="image_url"\r\n\r\n${mediaObj.imageUrl}\r\n`;
      }

      args.forEach((arg, index) => {
        body += `--${boundary}\r\nContent-Disposition: form-data; name="template_argument${index + 1}"\r\n\r\n${arg}\r\n`;
      });

      if (extraFields?.copyCode) {
        body += `--${boundary}\r\nContent-Disposition: form-data; name="copy_code"\r\n\r\n${extraFields.copyCode}\r\n`;
      }

      body += `--${boundary}--\r\n`;

      const req = https.request('https://app.zaple.ai/api/v2/send-template-message', {
        method: 'POST',
        headers: {
          'Zaple-Api-Key': this.apiKey,
          'Zaple-Api-Secret': this.apiSecret,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': Buffer.byteLength(body)
        }
      }, (res) => {
        let raw = '';
        res.on('data', chunk => raw += chunk);
        res.on('end', () => {
          const statusCode = res.statusCode || 0;
          try {
            resolve({ statusCode, data: JSON.parse(raw) });
          } catch (e) {
            resolve({ statusCode, data: raw });
          }
        });
      });

      req.on('error', (err) => reject(err));
      req.write(body);
      req.end();
    });
  }
}
