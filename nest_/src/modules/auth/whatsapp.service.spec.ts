import { EventEmitter } from 'events';
import * as https from 'https';
import { WhatsappService } from './whatsapp.service';

jest.mock('https', () => ({
  request: jest.fn(),
}));

describe('WhatsappService - Abandoned Cart Reminder', () => {
  const ORIGINAL_ENV = process.env;

  const mockHttpsResponse = (statusCode: number, responseBody: unknown) => {
    const req = new EventEmitter() as any;
    let capturedBody = '';
    let capturedOptions: any = null;
    let capturedUrl = '';

    req.write = jest.fn((chunk: string) => {
      capturedBody += chunk;
    });
    req.end = jest.fn(() => {
      const res = new EventEmitter() as any;
      res.statusCode = statusCode;
      const callback = (https.request as jest.Mock).mock.calls.at(-1)?.[2];
      if (callback) callback(res);
      res.emit(
        'data',
        typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody),
      );
      res.emit('end');
    });

    (https.request as jest.Mock).mockImplementation((url: string, options: any) => {
      capturedUrl = url;
      capturedOptions = options;
      return req;
    });

    return {
      getCaptured: () => ({ url: capturedUrl, options: capturedOptions, body: capturedBody }),
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    delete process.env.ZAPLE_ABANDONED_CART_TEMPLATE_ID;
    delete process.env.ZAPLE_ABANDONED_CART_URL;
    delete process.env.ZAPLE_ABANDONED_CART_COPY_CODE;
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('dispatches template 329255417975119192051983 with Shop Now URL and no image header', async () => {
    const probe = mockHttpsResponse(200, { status: true, message: 'Message queued' });
    const service = new WhatsappService();

    const result = await service.sendAbandonedCartReminder('+91 98765-43210');

    expect(result.success).toBe(true);
    expect(result.templateId).toBe('329255417975119192051983');

    const { url, options, body } = probe.getCaptured();
    expect(url).toBe('https://app.zaple.ai/api/v2/send-template-message');
    expect(options.method).toBe('POST');
    expect(body).toContain('name="send_to"\r\n\r\n919876543210');
    expect(body).toContain('name="country_code"\r\n\r\n91');
    expect(body).toContain('name="template_id"\r\n\r\n329255417975119192051983');
    expect(body).toContain('name="template_argument1"\r\n\r\nhttps://fylexwatches.com/cart');
    expect(body).toContain('name="copy_code"\r\n\r\nWLCOFF20');
    expect(body).not.toContain('name="media_url"');
    expect(body).not.toContain('name="media_url_type"');
  });

  it('picks up updated ZAPLE_ABANDONED_CART_TEMPLATE_ID, COPY_CODE and URL from env', async () => {
    process.env.ZAPLE_ABANDONED_CART_TEMPLATE_ID = '999999999999';
    process.env.ZAPLE_ABANDONED_CART_URL = 'https://fylexwatches.com/cart?coupon=NEW25';
    process.env.ZAPLE_ABANDONED_CART_COPY_CODE = 'NEW25';

    const probe = mockHttpsResponse(200, { success: true });
    const service = new WhatsappService();

    const result = await service.sendAbandonedCartReminder('9988776655');

    expect(result.success).toBe(true);
    expect(result.templateId).toBe('999999999999');

    const { body } = probe.getCaptured();
    expect(body).toContain('name="template_id"\r\n\r\n999999999999');
    expect(body).toContain(
      'name="template_argument1"\r\n\r\nhttps://fylexwatches.com/cart?coupon=NEW25',
    );
    expect(body).toContain('name="copy_code"\r\n\r\nNEW25');
  });

  it('reports failure when Zaple rejects with HTTP 4xx or error JSON', async () => {
    mockHttpsResponse(400, { status: false, message: 'Template parameter mismatch' });
    const service = new WhatsappService();

    const result = await service.sendAbandonedCartReminder('9876543210');

    expect(result.success).toBe(false);
    expect(result.message).toContain('Template parameter mismatch');
  });

  it('rejects invalid mobile numbers without making an HTTP request', async () => {
    const service = new WhatsappService();
    const result = await service.sendAbandonedCartReminder('12345');

    expect(result.success).toBe(false);
    expect(https.request).not.toHaveBeenCalled();
  });
});
