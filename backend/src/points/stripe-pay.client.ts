import { createHmac, timingSafeEqual } from 'node:crypto';
import { text } from '../common/api';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { httpRequest } from '../http/transport';

const HOST = 'https://api.stripe.com';
/** 回调时间戳容差：与 Stripe 默认建议一致，防重放。 */
const WEBHOOK_TOLERANCE_SEC = 300;

export type StripeMode = '' | 'test' | 'live';

export type StripeCredentials = {
  secretKey: string;
  webhookSecret: string;
  publishableKey: string;
  successUrl: string;
  cancelUrl: string;
  promotionCodes: boolean;
  configured: boolean;
  mode: StripeMode;
};

export type StripeCheckoutSession = {
  id: string;
  url?: string;
  status?: string;
  payment_status?: string;
  payment_intent?: string | { id?: string; status?: string } | null;
  amount_total?: number;
  currency?: string;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
  customer?: string | null;
};

export type StripeRefund = {
  id: string;
  status?: string;
  amount?: number;
  currency?: string;
  payment_intent?: string;
  metadata?: Record<string, string> | null;
  failure_reason?: string | null;
};

export type StripeWebhookEvent = {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
};

function isFormBody(body: string | undefined): boolean {
  return typeof body === 'string' && body.length > 0;
}

function trimMessage(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 200) : '';
}

function paymentIntentOf(
  value: StripeCheckoutSession['payment_intent'],
): string {
  if (!value) return '';
  return typeof value === 'string' ? value : text(value.id);
}

/**
 * Stripe 精简客户端：Checkout Session 建单 / 查单 / 过期、退款 / 退款查询、回调验签。
 * 走统一 `httpRequest`，不引 Stripe SDK（SDK 自带 fetch 会绕过网络唯一出口）。
 */
export class StripePayClient {
  private async call<T>(
    credentials: StripeCredentials,
    method: 'GET' | 'POST',
    path: string,
    body: string | undefined,
    operation: string,
    idempotencyKey?: string,
  ): Promise<T> {
    if (!credentials.secretKey) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        'Stripe 密钥未配置，请在后台「支付渠道 → Stripe」填写 Secret Key',
      );
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${credentials.secretKey}`,
      Accept: 'application/json',
    };
    if (isFormBody(body))
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const response = await httpRequest<string>(`${HOST}${path}`, {
      method,
      headers,
      body,
      timeoutMs: 15000,
      readAs: 'text',
      operation,
    });
    let parsed: Record<string, unknown> = {};
    try {
      parsed = response.data
        ? (JSON.parse(response.data) as Record<string, unknown>)
        : {};
    } catch {
      // 非 JSON 错误体按状态码提示
    }
    if (!response.ok) {
      const error = (parsed.error || {}) as Record<string, unknown>;
      const detail = trimMessage(error.message);
      const deterministic =
        response.status === 400 ||
        response.status === 402 ||
        response.status === 404 ||
        response.status === 409;
      let hint = '';
      if (response.status === 401) {
        hint = 'Stripe Secret Key 无效，请在后台支付渠道重新配置';
      } else if (response.status === 403) {
        hint = 'Stripe 密钥权限不足，请检查 Key 的权限范围';
      } else if (response.status === 429) {
        hint = 'Stripe 请求过于频繁，请稍后重试';
      } else if (response.status >= 500) {
        hint = 'Stripe 服务暂时不可用，请稍后重试';
      }
      throw new BusinessException(
        deterministic ? ErrorCode.BAD_REQUEST : ErrorCode.SERVICE_UNAVAILABLE,
        `Stripe 接口失败（HTTP ${response.status}）${
          hint || detail ? `：${hint || detail}` : ''
        }`,
      );
    }
    return parsed as T;
  }

  /** 创建 Checkout Session：金额内联（支持任意档位与自定义金额），客户端引用＝订单号。 */
  async createCheckoutSession(
    credentials: StripeCredentials,
    input: {
      orderNo: string;
      amountMinor: number;
      description: string;
      successUrl: string;
      cancelUrl: string;
      expiresAt: number;
      promotionCodes: boolean;
    },
  ) {
    const params = new URLSearchParams();
    params.set('mode', 'payment');
    params.set('client_reference_id', input.orderNo);
    params.set('success_url', input.successUrl);
    params.set('cancel_url', input.cancelUrl);
    params.set('line_items[0][price_data][currency]', 'usd');
    params.set(
      'line_items[0][price_data][unit_amount]',
      String(input.amountMinor),
    );
    params.set(
      'line_items[0][price_data][product_data][name]',
      input.description.slice(0, 120),
    );
    params.set('line_items[0][quantity]', '1');
    params.set('expires_at', String(Math.floor(input.expiresAt / 1000)));
    params.set('metadata[orderNo]', input.orderNo);
    params.set('payment_intent_data[metadata][orderNo]', input.orderNo);
    if (input.promotionCodes) params.set('allow_promotion_codes', 'true');
    return this.call<StripeCheckoutSession>(
      credentials,
      'POST',
      '/v1/checkout/sessions',
      params.toString(),
      'stripe:checkout',
      input.orderNo,
    );
  }

  /** 查单：带出 payment_intent，便于核对到账交易号。 */
  async retrieveSession(credentials: StripeCredentials, sessionId: string) {
    return this.call<StripeCheckoutSession>(
      credentials,
      'GET',
      `/v1/checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=payment_intent`,
      undefined,
      'stripe:query',
    );
  }

  /** 超时关单：仅 open 的 Session 可过期。 */
  async expireSession(credentials: StripeCredentials, sessionId: string) {
    return this.call<StripeCheckoutSession>(
      credentials,
      'POST',
      `/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`,
      undefined,
      'stripe:expire',
    );
  }

  /** 退款：按 payment_intent 退指定金额，支持部分退；退款单号作为幂等键。 */
  async refund(
    credentials: StripeCredentials,
    input: {
      paymentIntentId: string;
      amountMinor: number;
      refundNo: string;
      reason?: string;
    },
  ) {
    const params = new URLSearchParams();
    params.set('payment_intent', input.paymentIntentId);
    params.set('amount', String(input.amountMinor));
    params.set('metadata[refundNo]', input.refundNo);
    if (input.reason) params.set('reason', input.reason.slice(0, 80));
    return this.call<StripeRefund>(
      credentials,
      'POST',
      '/v1/refunds',
      params.toString(),
      'stripe:refund',
      input.refundNo,
    );
  }

  async retrieveRefund(credentials: StripeCredentials, refundId: string) {
    return this.call<StripeRefund>(
      credentials,
      'GET',
      `/v1/refunds/${encodeURIComponent(refundId)}`,
      undefined,
      'stripe:refund-query',
    );
  }

  /** 测试连接：优先读账户信息，受限 Key 无权限时回落余额接口。 */
  async testConnection(credentials: StripeCredentials) {
    try {
      const account = await this.call<Record<string, unknown>>(
        credentials,
        'GET',
        '/v1/account',
        undefined,
        'stripe:account',
      );
      return {
        checked: 'account',
        accountId: text(account.id),
        country: text(account.country),
        defaultCurrency: text(account.default_currency),
      };
    } catch (error) {
      const balance = await this.call<Record<string, unknown>>(
        credentials,
        'GET',
        '/v1/balance',
        undefined,
        'stripe:account',
      );
      const available = Array.isArray(balance.available)
        ? balance.available.length
        : 0;
      return {
        checked: 'balance',
        accountId: '',
        country: '',
        defaultCurrency: '',
        availableCurrencies: available,
        note: error instanceof Error ? error.message : undefined,
      };
    }
  }

  /** 回调验签：HMAC-SHA256(t.payload)，多 v1 逐个比对，时间戳容差 5 分钟。 */
  verifyWebhook(
    rawBody: string,
    signatureHeader: string,
    webhookSecret: string,
  ): StripeWebhookEvent {
    if (!webhookSecret) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        'Stripe Webhook Secret 未配置，已拒绝回调',
      );
    }
    const parts = String(signatureHeader || '')
      .split(',')
      .map((part) => part.trim());
    const timestamp = parts.find((part) => part.startsWith('t='))?.slice(2);
    const signatures = parts
      .filter((part) => part.startsWith('v1='))
      .map((part) => part.slice(3))
      .filter(Boolean);
    if (!timestamp || !signatures.length) {
      throw new BusinessException(
        ErrorCode.UNAUTHORIZED,
        'Stripe 回调缺少签名',
      );
    }
    const skew = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (!Number.isFinite(skew) || skew > WEBHOOK_TOLERANCE_SEC) {
      throw new BusinessException(
        ErrorCode.UNAUTHORIZED,
        'Stripe 回调时间戳异常',
      );
    }
    const expected = createHmac('sha256', webhookSecret)
      .update(`${timestamp}.${rawBody}`, 'utf8')
      .digest('hex');
    const expectedBuffer = Buffer.from(expected, 'hex');
    const verified = signatures.some((signature) => {
      try {
        const actual = Buffer.from(signature, 'hex');
        return (
          actual.length === expectedBuffer.length &&
          timingSafeEqual(actual, expectedBuffer)
        );
      } catch {
        return false;
      }
    });
    if (!verified) {
      throw new BusinessException(
        ErrorCode.UNAUTHORIZED,
        'Stripe 回调验签失败',
      );
    }
    let event: unknown;
    try {
      event = JSON.parse(rawBody);
    } catch {
      throw new BusinessException(ErrorCode.BAD_REQUEST, 'Stripe 回调报文非法');
    }
    const parsed = event as Partial<StripeWebhookEvent>;
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      typeof parsed.type !== 'string' ||
      !parsed.data ||
      typeof parsed.data.object !== 'object'
    ) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, 'Stripe 回调结构非法');
    }
    return parsed as StripeWebhookEvent;
  }

  /** 从 Session 取渠道交易号（payment_intent 优先，缺失回落 session id）。 */
  transactionIdOf(session: StripeCheckoutSession): string {
    return paymentIntentOf(session.payment_intent) || session.id;
  }

  /** Session 是否已支付：completed 且 payment_status=paid。 */
  isPaid(session: StripeCheckoutSession): boolean {
    return session.status === 'complete' && session.payment_status === 'paid';
  }
}
