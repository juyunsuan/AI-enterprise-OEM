import { createHmac } from 'node:crypto';
import { BusinessException } from '../common/business.exception';

jest.mock('../http/transport', () => ({
  httpRequest: jest.fn(),
}));

import { httpRequest } from '../http/transport';
import { StripePayClient, type StripeCredentials } from './stripe-pay.client';

const mockedHttp = httpRequest as unknown as jest.Mock;

const credentials: StripeCredentials = {
  secretKey: 'sk_test_123',
  webhookSecret: 'whsec_test',
  publishableKey: '',
  successUrl: '',
  cancelUrl: '',
  promotionCodes: false,
  configured: true,
  mode: 'test',
};

function sign(payload: string, secret = credentials.webhookSecret) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${payload}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

function reply(body: Record<string, unknown>) {
  mockedHttp.mockResolvedValue({
    ok: true,
    status: 200,
    data: JSON.stringify(body),
  });
}

describe('StripePayClient 回调验签', () => {
  beforeEach(() => mockedHttp.mockReset());

  it('合法签名通过并解析事件', () => {
    const payload = JSON.stringify({
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', amount_total: 1000, currency: 'usd' } },
    });
    const event = new StripePayClient().verifyWebhook(
      payload,
      sign(payload),
      credentials.webhookSecret,
    );
    expect(event).toMatchObject({
      id: 'evt_1',
      type: 'checkout.session.completed',
    });
  });

  it('签名不匹配拒绝', () => {
    const payload = JSON.stringify({
      id: 'evt_1',
      type: 'x',
      data: { object: {} },
    });
    expect(() =>
      new StripePayClient().verifyWebhook(
        payload,
        sign(payload, 'whsec_other'),
        credentials.webhookSecret,
      ),
    ).toThrow(BusinessException);
  });

  it('时间戳超出容差拒绝', () => {
    const payload = JSON.stringify({
      id: 'evt_1',
      type: 'x',
      data: { object: {} },
    });
    const old = Math.floor(Date.now() / 1000) - 3600;
    const signature = createHmac('sha256', credentials.webhookSecret)
      .update(`${old}.${payload}`, 'utf8')
      .digest('hex');
    expect(() =>
      new StripePayClient().verifyWebhook(
        payload,
        `t=${old},v1=${signature}`,
        credentials.webhookSecret,
      ),
    ).toThrow('Stripe 回调时间戳异常');
  });
});

describe('StripePayClient 请求', () => {
  beforeEach(() => mockedHttp.mockReset());

  it('创建 Checkout Session：内联金额 + 订单号幂等键', async () => {
    reply({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' });
    const session = await new StripePayClient().createCheckoutSession(
      credentials,
      {
        orderNo: 'RP1',
        amountMinor: 1000,
        description: '积分充值 72分',
        successUrl: 'https://example.com/ok',
        cancelUrl: 'https://example.com/cancel',
        expiresAt: Date.now() + 30 * 60_000,
        promotionCodes: false,
      },
    );
    expect(session.url).toBe('https://checkout.stripe.com/c/pay/cs_1');
    const [url, init] = mockedHttp.mock.calls[0] as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.headers.Authorization).toBe('Bearer sk_test_123');
    expect(init.headers['Idempotency-Key']).toBe('RP1');
    expect(init.headers['Content-Type']).toBe(
      'application/x-www-form-urlencoded',
    );
    expect(init.body).toContain('client_reference_id=RP1');
    expect(init.body).toContain(
      'line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=1000',
    );
  });

  it('退款：按 payment_intent 退指定金额，退款单号幂等', async () => {
    reply({ id: 're_1', status: 'succeeded', amount: 400 });
    const refund = await new StripePayClient().refund(credentials, {
      paymentIntentId: 'pi_1',
      amountMinor: 400,
      refundNo: 'RF1',
      reason: 'requested_by_customer',
    });
    expect(refund).toMatchObject({ id: 're_1', status: 'succeeded' });
    const [url, init] = mockedHttp.mock.calls[0] as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(url).toBe('https://api.stripe.com/v1/refunds');
    expect(init.headers['Idempotency-Key']).toBe('RF1');
    expect(init.body).toContain('payment_intent=pi_1');
    expect(init.body).toContain('amount=400');
  });
});
