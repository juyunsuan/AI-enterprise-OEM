import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { Logger } from '../common/logger';
import { PrismaService } from '../prisma/prisma.service';
import type { PaymentEventLogService } from './payment-event-log.service';
import type { PointsSettingsService } from './points-settings.service';
import type { RechargeService } from './recharge.service';
import type { RechargeRefundService } from './recharge-refund.service';
import {
  StripePayClient,
  type StripeCheckoutSession,
  type StripeWebhookEvent,
} from './stripe-pay.client';

function sessionOrderNo(session: StripeCheckoutSession): string {
  const metadata = session.metadata || {};
  return (
    session.client_reference_id || metadata.orderNo || metadata.order_no || ''
  );
}

/**
 * Stripe Webhook 编排：验签 → 事件日志 → 支付入账 / 退款状态收敛。
 * 渠道只关开关、不删密钥时仍结算存量订单；未配置 Webhook Secret 才拒绝。
 */
export class StripeWebhookService {
  private readonly logger = new Logger(StripeWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PointsSettingsService,
    private readonly stripe: StripePayClient,
    private readonly recharge: RechargeService,
    private readonly refunds: RechargeRefundService,
    private readonly events: PaymentEventLogService,
  ) {}

  async handle(
    rawBody: string,
    signature: string,
    clientIp = '',
  ): Promise<{ received: true }> {
    const credentials = await this.settings.stripeCredentials();
    if (!credentials.configured) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        'Stripe 未配置，已拒绝回调',
      );
    }
    let event: StripeWebhookEvent;
    try {
      event = this.stripe.verifyWebhook(
        rawBody,
        signature,
        credentials.webhookSecret,
      );
    } catch (error) {
      await this.events.record({
        channel: 'STRIPE',
        eventType: 'stripe.webhook.rejected',
        result: 'REJECTED',
        message: error instanceof Error ? error.message : 'Stripe 回调验签失败',
        payload: { raw: rawBody.slice(0, 2000) },
        clientIp,
      });
      throw error;
    }
    const object = event.data.object as unknown as StripeCheckoutSession &
      Record<string, unknown>;
    const orderNo = sessionOrderNo(object);
    await this.events.record({
      channel: 'STRIPE',
      eventId: event.id,
      eventType: event.type,
      orderNo,
      result: 'VERIFIED',
      amountMinor: Number(object.amount_total || 0),
      currency: String(object.currency || '').toUpperCase(),
      payload: event,
      clientIp,
    });
    try {
      switch (event.type) {
        case 'checkout.session.completed':
          await this.onCheckoutCompleted(event, object, clientIp);
          break;
        case 'checkout.session.async_payment_succeeded':
          await this.onCheckoutPaid(event, object, clientIp);
          break;
        case 'checkout.session.async_payment_failed':
          await this.onCheckoutFailed(event, object, '异步支付失败');
          break;
        case 'checkout.session.expired':
          await this.onCheckoutExpired(event, orderNo);
          break;
        case 'refund.updated':
        case 'refund.created':
        case 'charge.refunded':
          await this.refunds.handleStripeRefundEvent(event);
          await this.events.mark(event.id, 'PROCESSED', '退款事件已处理');
          break;
        default:
          await this.events.mark(event.id, 'IGNORED', '未订阅的事件');
      }
      return { received: true };
    } catch (error) {
      if (isDeterministic(error)) {
        await this.events.mark(
          event.id,
          'FAILED',
          error instanceof Error ? error.message : '处理失败',
        );
        this.logger.error({
          action: 'stripe_webhook_rejected',
          eventType: event.type,
          orderNo,
          message: error instanceof Error ? error.message : String(error),
        });
        return { received: true };
      }
      throw error;
    }
  }

  private async onCheckoutCompleted(
    event: StripeWebhookEvent,
    session: StripeCheckoutSession,
    clientIp: string,
  ) {
    if (session.status !== 'complete') {
      await this.events.mark(
        event.id,
        'IGNORED',
        `Session 状态 ${session.status || '未知'}`,
      );
      return;
    }
    if (session.payment_status !== 'paid') {
      await this.events.mark(
        event.id,
        'IGNORED',
        `支付状态 ${session.payment_status || '未知'}，等待异步结果`,
      );
      return;
    }
    await this.onCheckoutPaid(event, session, clientIp);
  }

  private async onCheckoutPaid(
    event: StripeWebhookEvent,
    session: StripeCheckoutSession,
    clientIp: string,
  ) {
    const orderNo = sessionOrderNo(session);
    if (!orderNo) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'Stripe 回调缺少订单号',
      );
    }
    const currency = String(session.currency || '').toUpperCase();
    if (currency && currency !== 'USD') {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'Stripe 支付币种不是美元，已拒绝入账',
      );
    }
    if (!session.amount_total || session.amount_total <= 0) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'Stripe 回调缺少支付金额，已拒绝入账',
      );
    }
    await this.recharge.settle({
      channel: 'STRIPE',
      orderNo,
      transactionId: this.stripe.transactionIdOf(session),
      amountMinor: session.amount_total,
      currency: 'USD',
      eventType: event.type,
      eventId: event.id,
      rawPayload: JSON.stringify(session),
      clientIp,
    });
  }

  private async onCheckoutFailed(
    event: StripeWebhookEvent,
    session: StripeCheckoutSession,
    message: string,
  ) {
    const orderNo = sessionOrderNo(session);
    if (!orderNo) return;
    const order = await this.prisma.rechargeOrder.findUnique({
      where: { orderNo },
    });
    if (!order) {
      await this.events.mark(event.id, 'FAILED', '充值订单不存在');
      return;
    }
    if (order.channel !== 'STRIPE') {
      await this.events.mark(event.id, 'FAILED', '订单渠道不匹配');
      return;
    }
    if (order.status !== 'PAID') {
      await this.prisma.rechargeOrder.update({
        where: { id: order.id },
        data: { status: 'FAILED' },
      });
    }
    await this.events.mark(event.id, 'PROCESSED', message);
  }

  private async onCheckoutExpired(event: StripeWebhookEvent, orderNo: string) {
    if (!orderNo) {
      await this.events.mark(event.id, 'FAILED', '回调缺少订单号');
      return;
    }
    const order = await this.prisma.rechargeOrder.findUnique({
      where: { orderNo },
    });
    if (!order) {
      await this.events.mark(event.id, 'FAILED', '充值订单不存在');
      return;
    }
    if (order.status !== 'PAID') {
      await this.prisma.rechargeOrder.update({
        where: { id: order.id },
        data: { status: 'CLOSED' },
      });
    }
    await this.events.mark(event.id, 'PROCESSED', 'Session 已过期');
  }
}

/** 金额 / 订单 / 渠道不匹配属于确定性错误：记录后停止重试，等人工对账。 */
function isDeterministic(error: unknown): boolean {
  if (!(error instanceof BusinessException)) return false;
  const code = error.errorCode.code;
  return (
    code === ErrorCode.BAD_REQUEST.code || code === ErrorCode.NOT_FOUND.code
  );
}
