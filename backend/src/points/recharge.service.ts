import type { Prisma, RechargeOrder } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { allocateNo } from '../common/document-number';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { Logger } from '../common/logger';
import { joinSiteUrl, resolveSiteUrl } from '../common/site-url';
import {
  PointsSettingsService,
  type PointsSettings,
} from './points-settings.service';
import { PointsService } from './points.service';
import { WechatPayClient, type WechatTransaction } from './wechat-pay.client';
import {
  StripePayClient,
  type StripeCheckoutSession,
} from './stripe-pay.client';
import type { PaymentEventLogService } from './payment-event-log.service';

function toNum(v: Prisma.Decimal | number | null | undefined): number {
  return v === null || v === undefined ? 0 : Number(v);
}

/** 分 / 美分 → 积分：按建单时锁定的汇率折算，保留 4 位。 */
function minorToPoints(minor: number, rate: number) {
  return Number(((minor / 100) * rate).toFixed(4));
}

/** Prisma 唯一约束冲突（P2002）：并发/重复回调走「已确认」而非报错。 */
function isUniqueViolation(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    (error as { code?: string }).code === 'P2002'
  );
}

function moneyLabel(minor: number, currency: PaymentCurrency) {
  return `${currency === 'USD' ? '$' : '¥'}${(minor / 100).toFixed(2)}`;
}

export type PaymentCurrency = 'CNY' | 'USD';
export type RechargeChannel = 'WECHAT' | 'STRIPE';
/** 单笔上限 10,000 币种单位，防止误操作与刷单。 */
const MAX_ORDER_AMOUNT_MINOR = 1_000_000;
/** Stripe Checkout Session 有效期：31 分钟（留 1 分钟时钟余量，Stripe 要求至少 30 分钟）。 */
const STRIPE_SESSION_TTL_MS = 31 * 60_000;

export interface PaymentSettlement {
  channel: RechargeChannel;
  orderNo: string;
  /** 渠道交易号：微信 transaction_id / Stripe payment_intent。 */
  transactionId: string;
  /** 渠道实收金额（最小单位）；0 表示回调未带金额，跳过金额核对。 */
  amountMinor: number;
  currency: PaymentCurrency;
  eventType: string;
  /** 事件日志 id（Stripe event.id / 微信派生键）；用于把「已验签」更新为「已入账」。 */
  eventId?: string | null;
  rawPayload: string;
  clientIp?: string;
}

/**
 * 充值链路：人民币（微信 Native/H5）与美元（Stripe Checkout）共用下单、结算、查单与关单。
 * 幂等键＝渠道 transactionId（RechargeOrder.transactionId 唯一索引）与积分流水 idempotency_key；
 * 回调中断后重入（渠道重试、主动查单、日批兜底）只补齐缺失步骤，不重复入账。
 */
export class RechargeService {
  private readonly logger = new Logger(RechargeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PointsSettingsService,
    private readonly points: PointsService,
    private readonly pay: WechatPayClient,
    private readonly stripe: StripePayClient,
    private readonly events: PaymentEventLogService,
  ) {}

  /** 用户下单：amountCents 或按档位 tierIndex 二选一；币种由渠道推导，不接受前端自报。 */
  async createOrder(
    userId: string,
    input: {
      amountCents?: number;
      tierIndex?: number;
      channel: 'NATIVE' | 'H5' | 'STRIPE';
      clientIp?: string;
    },
  ) {
    const cfg = await this.settings.view();
    const channel: RechargeChannel =
      input.channel === 'STRIPE' ? 'STRIPE' : 'WECHAT';
    const currency: PaymentCurrency = channel === 'STRIPE' ? 'USD' : 'CNY';
    this.assertChannelAvailable(cfg, channel);

    const tiers = currency === 'USD' ? cfg.rechargeTiersUsd : cfg.rechargeTiers;
    const minCents =
      currency === 'USD' ? cfg.rechargeMinCentsUsd : cfg.rechargeMinCents;
    const rate = currency === 'USD' ? cfg.rateUsd : cfg.rate;
    let cents = input.amountCents;
    if (input.tierIndex !== undefined) {
      const tier = tiers[input.tierIndex];
      if (!tier)
        throw new BusinessException(ErrorCode.BAD_REQUEST, '充值档位不存在');
      cents = tier.cents;
    }
    if (!cents || !Number.isInteger(cents) || cents < minCents) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `充值金额不得低于 ${moneyLabel(minCents, currency)}`,
      );
    }
    if (cents > MAX_ORDER_AMOUNT_MINOR) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `单笔充值不得超过 ${moneyLabel(MAX_ORDER_AMOUNT_MINOR, currency)}`,
      );
    }
    const pending = await this.prisma.rechargeOrder.count({
      where: { userId, status: 'CREATED' },
    });
    if (pending >= cfg.rechargePendingLimit) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `有 ${pending} 笔未完成充值订单，请先完成或等待过期（上限 ${cfg.rechargePendingLimit} 笔）`,
      );
    }
    const tier = tiers.find((item) => item.cents === cents);
    const bonusPercent = tier ? tier.bonusPercent : 0;
    const pointsAmount = minorToPoints(cents, rate);
    const bonusPointsAmount = Number(
      ((pointsAmount * bonusPercent) / 100).toFixed(4),
    );

    const orderNo = await allocateNo(this.prisma, 'RP');
    const order = await this.prisma.rechargeOrder.create({
      data: {
        orderNo,
        userId,
        currency,
        amountCents: cents,
        rateAmount: rate,
        pointsAmount,
        bonusPointsAmount,
        channel,
        status: 'CREATED',
      },
    });

    if (channel === 'WECHAT') {
      return this.createWechatPayment(
        order,
        cfg,
        input.channel === 'H5' ? 'H5' : 'NATIVE',
        input.clientIp,
      );
    }
    return this.createStripePayment(order, cfg);
  }

  private assertChannelAvailable(
    cfg: PointsSettings,
    channel: RechargeChannel,
  ) {
    if (channel === 'WECHAT') {
      if (!cfg.wechatEnabled) {
        throw new BusinessException(
          ErrorCode.SERVICE_UNAVAILABLE,
          '微信支付已关闭，请选择其他支付方式',
        );
      }
      if (!cfg.wechatConfigured) {
        throw new BusinessException(
          ErrorCode.SERVICE_UNAVAILABLE,
          '微信支付尚未配置，请联系管理员',
        );
      }
      if (!(cfg.rate > 0)) {
        throw new BusinessException(
          ErrorCode.SERVICE_UNAVAILABLE,
          '人民币积分汇率未配置，请联系管理员',
        );
      }
      return;
    }
    if (!cfg.stripeEnabled) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        'Stripe 支付已关闭，请选择其他支付方式',
      );
    }
    if (!cfg.stripeConfigured) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        'Stripe 支付尚未配置，请联系管理员',
      );
    }
    if (!(cfg.rateUsd > 0)) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '美元积分汇率未配置，请联系管理员',
      );
    }
  }

  private async createWechatPayment(
    order: RechargeOrder,
    cfg: PointsSettings,
    channel: 'NATIVE' | 'H5',
    clientIp?: string,
  ) {
    const credentials = await this.settings.wechatCredentials();
    const notifyUrl = credentials.notifyUrl || cfg.wechatNotifyUrl;
    if (!notifyUrl) {
      await this.failOrder(order, '微信支付回调地址未配置');
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '微信支付回调地址未配置，请联系管理员',
      );
    }
    const description = `积分充值 ${toNum(order.pointsAmount)}分`;
    let codeUrl = '';
    let h5Url = '';
    try {
      if (channel === 'H5') {
        h5Url = await this.pay.h5(credentials, {
          outTradeNo: order.orderNo,
          description,
          amountCents: order.amountCents,
          notifyUrl,
          clientIp: clientIp || '127.0.0.1',
        });
      } else {
        codeUrl = await this.pay.native(credentials, {
          outTradeNo: order.orderNo,
          description,
          amountCents: order.amountCents,
          notifyUrl,
        });
      }
    } catch (error) {
      await this.failOrder(
        order,
        error instanceof Error ? error.message : '微信支付下单失败',
      );
      throw error;
    }
    await this.prisma.rechargeOrder.update({
      where: { id: order.id },
      data: { codeUrl: codeUrl || h5Url },
    });
    await this.events.record({
      channel: 'WECHAT',
      eventType: 'wechat.checkout.create',
      orderNo: order.orderNo,
      userId: order.userId,
      result: 'PROCESSED',
      amountMinor: order.amountCents,
      currency: order.currency,
    });
    return {
      orderNo: order.orderNo,
      currency: order.currency,
      amountCents: order.amountCents,
      pointsAmount: toNum(order.pointsAmount),
      bonusPointsAmount: toNum(order.bonusPointsAmount),
      rate: toNum(order.rateAmount),
      channel,
      codeUrl,
      h5Url,
    };
  }

  private async createStripePayment(order: RechargeOrder, cfg: PointsSettings) {
    const credentials = await this.settings.stripeCredentials();
    const site = await resolveSiteUrl(this.prisma);
    if (!site) {
      await this.failOrder(order, '站点域名未配置');
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '站点域名未配置，无法生成 Stripe 支付回跳地址，请联系管理员',
      );
    }
    const successUrl =
      cfg.stripeSuccessUrl ||
      joinSiteUrl(
        site,
        `/points?tab=recharge&orderNo=${encodeURIComponent(order.orderNo)}&paid=1`,
      );
    const cancelUrl =
      cfg.stripeCancelUrl ||
      joinSiteUrl(
        site,
        `/points?tab=recharge&orderNo=${encodeURIComponent(order.orderNo)}&canceled=1`,
      );
    let session: StripeCheckoutSession;
    try {
      session = await this.stripe.createCheckoutSession(credentials, {
        orderNo: order.orderNo,
        amountMinor: order.amountCents,
        description: `积分充值 ${toNum(order.pointsAmount)}分`,
        successUrl,
        cancelUrl,
        expiresAt: Date.now() + STRIPE_SESSION_TTL_MS,
        promotionCodes: cfg.stripePromotionCodes,
      });
    } catch (error) {
      await this.failOrder(
        order,
        error instanceof Error ? error.message : 'Stripe 下单失败',
      );
      throw error;
    }
    if (!session.url) {
      await this.failOrder(order, 'Stripe 未返回收银台地址');
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        'Stripe 未返回收银台地址，请稍后重试',
      );
    }
    await this.prisma.rechargeOrder.update({
      where: { id: order.id },
      data: { providerRef: session.id },
    });
    await this.events.record({
      channel: 'STRIPE',
      eventType: 'stripe.checkout.create',
      orderNo: order.orderNo,
      userId: order.userId,
      result: 'PROCESSED',
      amountMinor: order.amountCents,
      currency: order.currency,
    });
    return {
      orderNo: order.orderNo,
      currency: order.currency,
      amountCents: order.amountCents,
      pointsAmount: toNum(order.pointsAmount),
      bonusPointsAmount: toNum(order.bonusPointsAmount),
      rate: toNum(order.rateAmount),
      channel: 'STRIPE' as const,
      payUrl: session.url,
    };
  }

  private async failOrder(order: RechargeOrder, message: string) {
    await this.prisma.rechargeOrder
      .update({ where: { id: order.id }, data: { status: 'FAILED' } })
      .catch(() => undefined);
    await this.events.record({
      channel: order.channel === 'STRIPE' ? 'STRIPE' : 'WECHAT',
      eventType:
        order.channel === 'STRIPE'
          ? 'stripe.checkout.create'
          : 'wechat.checkout.create',
      orderNo: order.orderNo,
      userId: order.userId,
      result: 'FAILED',
      amountMinor: order.amountCents,
      currency: order.currency,
      message,
    });
    this.logger.error({
      action: 'recharge_create_failed',
      orderNo: order.orderNo,
      channel: order.channel,
      message,
    });
  }

  /**
   * 微信回调：验签解密后只认 SUCCESS 入账；失败/关单只改未支付订单，已 PAID 单绝不降级。
   */
  async handleNotify(rawBody: string, headers: Record<string, string>) {
    const credentials = await this.settings.wechatCredentials();
    if (!credentials.configured) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '微信支付未配置',
      );
    }
    let txn: WechatTransaction;
    try {
      txn = await this.pay.parseNotify(credentials, headers, rawBody);
    } catch (error) {
      await this.events.record({
        channel: 'WECHAT',
        eventType: 'wechat.notify.rejected',
        result: 'REJECTED',
        message: error instanceof Error ? error.message : '微信回调验签失败',
        payload: { raw: rawBody.slice(0, 2000) },
      });
      throw error;
    }
    const outTradeNo = String(txn.out_trade_no || '');
    if (!outTradeNo) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '回调缺少商户订单号');
    }
    const order = await this.prisma.rechargeOrder.findUnique({
      where: { orderNo: outTradeNo },
    });
    if (!order) {
      await this.events.record({
        channel: 'WECHAT',
        eventId: `wx:${outTradeNo}:not-found`,
        eventType: 'wechat.notify',
        orderNo: outTradeNo,
        result: 'FAILED',
        message: '充值订单不存在',
      });
      throw new BusinessException(ErrorCode.NOT_FOUND, '充值订单不存在');
    }
    if (order.channel !== 'WECHAT') {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '订单支付渠道与回调不匹配',
      );
    }
    const transactionId = String(txn.transaction_id || '');
    const eventId = `wx:${transactionId || outTradeNo}:${
      txn.trade_state || ''
    }`;
    await this.events.record({
      channel: 'WECHAT',
      eventId,
      eventType: 'wechat.notify',
      orderNo: outTradeNo,
      userId: order.userId,
      result: 'VERIFIED',
      amountMinor: txn.amount?.total ?? 0,
      currency: 'CNY',
      payload: txn,
    });
    if (txn.trade_state !== 'SUCCESS') {
      if (order.status !== 'PAID') {
        await this.prisma.rechargeOrder.update({
          where: { id: order.id },
          data: {
            status: txn.trade_state === 'CLOSED' ? 'CLOSED' : 'FAILED',
          },
        });
      }
      await this.events.mark(
        eventId,
        'IGNORED',
        `交易状态 ${txn.trade_state || '未知'}，未入账`,
      );
      return {
        orderNo: outTradeNo,
        status: 'NOT_SUCCESS',
        tradeState: txn.trade_state,
      };
    }
    if (!transactionId) {
      await this.events.mark(eventId, 'FAILED', '回调缺少微信交易号');
      throw new BusinessException(ErrorCode.BAD_REQUEST, '回调缺少微信交易号');
    }
    const result = await this.settle({
      channel: 'WECHAT',
      orderNo: outTradeNo,
      transactionId,
      amountMinor: txn.amount?.total ?? 0,
      currency: 'CNY',
      eventType: 'wechat.notify',
      eventId,
      rawPayload: rawBody,
    });
    return result;
  }

  /**
   * 统一结算：校验订单/渠道/币种/金额 → 支付确认 → 本金 → 赠送 → 首充返奖。
   * 每一步幂等，回调重试、主动查单、日批兜底只补齐缺失步骤，不重复入账。
   */
  async settle(payment: PaymentSettlement) {
    const order = await this.prisma.rechargeOrder.findUnique({
      where: { orderNo: payment.orderNo },
    });
    if (!order) {
      await this.events.record({
        channel: payment.channel,
        eventId: payment.eventId,
        eventType: payment.eventType,
        orderNo: payment.orderNo,
        result: 'FAILED',
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        message: '充值订单不存在',
        clientIp: payment.clientIp,
      });
      throw new BusinessException(ErrorCode.NOT_FOUND, '充值订单不存在');
    }
    const fail = async (message: string) => {
      await this.events.record({
        channel: payment.channel,
        eventId: payment.eventId,
        eventType: payment.eventType,
        orderNo: payment.orderNo,
        userId: order.userId,
        result: 'FAILED',
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        message,
        clientIp: payment.clientIp,
      });
      this.logger.error({
        action: 'recharge_settle_rejected',
        orderNo: payment.orderNo,
        channel: payment.channel,
        message,
      });
      throw new BusinessException(ErrorCode.BAD_REQUEST, message);
    };
    if (order.channel !== payment.channel) {
      await fail('订单支付渠道与回调不匹配');
    }
    if (order.currency !== payment.currency) {
      await fail('支付币种与订单不一致');
    }
    if (payment.amountMinor > 0 && payment.amountMinor !== order.amountCents) {
      await fail('支付金额与订单不一致');
    }
    if (!payment.transactionId) {
      await fail('回调缺少渠道交易号');
    }
    if (
      order.status === 'PAID' &&
      order.transactionId &&
      order.transactionId !== payment.transactionId
    ) {
      await fail('订单已由另一笔交易支付，请人工核对并退款');
    }
    let confirmed = false;
    try {
      const paid = await this.prisma.rechargeOrder.updateMany({
        where: { id: order.id, status: { not: 'PAID' } },
        data: {
          status: 'PAID',
          transactionId: payment.transactionId,
          paidAt: new Date(),
          notifyPayload: this.jsonPayload(payment.rawPayload),
        },
      });
      confirmed = paid.count > 0;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const fresh = await this.prisma.rechargeOrder.findUnique({
        where: { id: order.id },
      });
      if (fresh?.status !== 'PAID') throw error;
    }
    const pointsAmount = toNum(order.pointsAmount);
    const bonus = toNum(order.bonusPointsAmount);
    const principal =
      pointsAmount > 0
        ? await this.points.credit(order.userId, 'RECHARGE', pointsAmount, {
            scene: 'recharge',
            refType: 'recharge_order',
            refId: String(order.id),
            remark: `${this.channelLabel(payment.channel)}充值 ${moneyLabel(
              order.amountCents,
              order.currency as PaymentCurrency,
            )}`,
            idempotencyKey: `recharge:${order.id}:principal`,
          })
        : { applied: false };
    const bonusCredited =
      bonus > 0
        ? await this.points.credit(order.userId, 'RECHARGE_BONUS', bonus, {
            scene: 'recharge_bonus',
            refType: 'recharge_order',
            refId: String(order.id),
            remark: '充值档位赠送',
            idempotencyKey: `recharge:${order.id}:bonus`,
          })
        : { applied: false };
    await this.grantInviterFirstRecharge(order);
    const duplicated =
      !confirmed && !principal.applied && !bonusCredited.applied;
    if (payment.eventId) {
      await this.events.mark(
        payment.eventId,
        'PROCESSED',
        duplicated ? '重复回调，已幂等处理' : '入账成功',
      );
    }
    this.logger.log({
      action: 'recharge_paid',
      orderNo: payment.orderNo,
      channel: payment.channel,
      amountMinor: order.amountCents,
      currency: order.currency,
      duplicated,
    });
    return {
      orderNo: payment.orderNo,
      status: 'PAID',
      currency: order.currency,
      pointsAmount,
      bonus,
      ...(duplicated ? { duplicated: true } : {}),
    };
  }

  /** 首充判定：该用户此前无 PAID 单，则给其邀请人返奖。 */
  private async grantInviterFirstRecharge(order: {
    id: number;
    userId: string;
    pointsAmount: Prisma.Decimal;
  }) {
    const prior = await this.prisma.rechargeOrder.count({
      where: { userId: order.userId, status: 'PAID', id: { not: order.id } },
    });
    if (prior > 0) return;
    const account = await this.prisma.account.findUnique({
      where: { id: Number(order.userId) },
      select: { invitedBy: true },
    });
    if (!account?.invitedBy) return;
    await this.points
      .grantOnFirstRecharge(
        account.invitedBy,
        order.userId,
        toNum(order.pointsAmount),
        String(order.id),
      )
      .catch(() => undefined);
  }

  private jsonPayload(raw: string): Prisma.InputJsonValue {
    try {
      return JSON.parse(raw) as Prisma.InputJsonValue;
    } catch {
      return { raw: raw.slice(0, 2000) };
    }
  }

  private channelLabel(channel: string) {
    return channel === 'STRIPE' ? 'Stripe' : '微信';
  }

  /** 前端轮询：本地状态；仍 CREATED 时按渠道主动查一次上游兜底。 */
  async query(userId: string, orderNo: string) {
    const order = await this.prisma.rechargeOrder.findFirst({
      where: { orderNo, userId },
    });
    if (!order)
      throw new BusinessException(ErrorCode.NOT_FOUND, '充值订单不存在');
    if (order.status === 'CREATED') {
      if (order.channel === 'STRIPE') {
        await this.queryStripe(order);
      } else {
        await this.queryWechat(order);
      }
    }
    const fresh = await this.prisma.rechargeOrder.findUnique({
      where: { id: order.id },
    });
    return {
      orderNo,
      status: fresh?.status || order.status,
      channel: order.channel,
      currency: order.currency,
      amountCents: order.amountCents,
      pointsAmount: toNum(order.pointsAmount),
      bonusPointsAmount: toNum(order.bonusPointsAmount),
      refundStatus: fresh?.refundStatus || order.refundStatus,
      refundedAmountMinor:
        fresh?.refundedAmountMinor ?? order.refundedAmountMinor,
      paidAt: fresh?.paidAt || null,
    };
  }

  private async queryWechat(order: RechargeOrder) {
    const credentials = await this.settings.wechatCredentials();
    if (!credentials.configured) return;
    try {
      const txn = await this.pay.query(credentials, order.orderNo);
      if (txn.trade_state === 'SUCCESS' && txn.transaction_id) {
        await this.settle({
          channel: 'WECHAT',
          orderNo: order.orderNo,
          transactionId: txn.transaction_id,
          amountMinor: txn.amount?.total ?? 0,
          currency: 'CNY',
          eventType: 'wechat.query.fallback',
          eventId: `wx-query:${txn.transaction_id}`,
          rawPayload: JSON.stringify(txn),
        });
      } else if (
        ['CLOSED', 'REVOKED', 'PAYERROR'].includes(String(txn.trade_state))
      ) {
        await this.prisma.rechargeOrder.update({
          where: { id: order.id },
          data: { status: 'CLOSED' },
        });
      }
    } catch {
      // 查单失败不阻断，保持 CREATED 让前端继续轮询
    }
  }

  private async queryStripe(order: RechargeOrder) {
    const credentials = await this.settings.stripeCredentials();
    if (!credentials.configured || !order.providerRef) return;
    try {
      const session = await this.stripe.retrieveSession(
        credentials,
        order.providerRef,
      );
      if (this.stripe.isPaid(session)) {
        await this.settle({
          channel: 'STRIPE',
          orderNo: order.orderNo,
          transactionId: this.stripe.transactionIdOf(session),
          amountMinor: session.amount_total ?? order.amountCents,
          currency: 'USD',
          eventType: 'stripe.query.fallback',
          eventId: `stripe-query:${session.id}`,
          rawPayload: JSON.stringify(session),
        });
      } else if (session.status === 'expired') {
        await this.prisma.rechargeOrder.update({
          where: { id: order.id },
          data: { status: 'CLOSED' },
        });
      }
    } catch {
      // 查单失败不阻断，保持 CREATED 让前端继续轮询
    }
  }

  /** 我的充值订单列表。 */
  async listOrders(userId: string, page: number, size: number) {
    const [list, total] = await this.prisma.$transaction([
      this.prisma.rechargeOrder.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
      this.prisma.rechargeOrder.count({ where: { userId } }),
    ]);
    return {
      total,
      page,
      size,
      list: list.map((row) => ({
        orderNo: row.orderNo,
        amountCents: row.amountCents,
        currency: row.currency,
        pointsAmount: toNum(row.pointsAmount),
        bonusPointsAmount: toNum(row.bonusPointsAmount),
        status: row.status,
        channel: row.channel,
        refundStatus: row.refundStatus,
        refundedAmountMinor: row.refundedAmountMinor,
        createdAt: row.createdAt,
        paidAt: row.paidAt,
      })),
    };
  }

  /** 管理端订单列表（可按状态 / 用户 / 渠道 / 币种过滤）。 */
  async adminListOrders(opts: {
    status?: string;
    keyword?: string;
    channel?: string;
    currency?: string;
    page: number;
    size: number;
  }) {
    const where: Prisma.RechargeOrderWhereInput = {};
    if (opts.status) where.status = opts.status;
    if (opts.channel) where.channel = opts.channel;
    if (opts.currency) where.currency = opts.currency;
    if (opts.keyword) {
      const users = await this.prisma.account.findMany({
        where: {
          OR: [
            { username: { contains: opts.keyword } },
            { inviteCode: { equals: opts.keyword.toUpperCase() } },
          ],
        },
        select: { id: true },
      });
      const ids = users.map((u) => String(u.id));
      where.OR = [
        { orderNo: { contains: opts.keyword } },
        { userId: { in: ids.length ? ids : ['-1'] } },
      ];
    }
    const [list, total] = await this.prisma.$transaction([
      this.prisma.rechargeOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.size,
        take: opts.size,
      }),
      this.prisma.rechargeOrder.count({ where }),
    ]);
    const userIds = [...new Set(list.map((r) => Number(r.userId)))];
    const users = await this.prisma.account.findMany({
      where: { id: { in: userIds } },
      select: { id: true, username: true },
    });
    const nameMap = new Map(users.map((u) => [String(u.id), u.username]));
    return {
      total,
      page: opts.page,
      size: opts.size,
      list: list.map((row) => ({
        orderNo: row.orderNo,
        userId: row.userId,
        username: nameMap.get(row.userId) || '',
        currency: row.currency,
        channel: row.channel,
        amountCents: row.amountCents,
        pointsAmount: toNum(row.pointsAmount),
        bonusPointsAmount: toNum(row.bonusPointsAmount),
        status: row.status,
        transactionId: row.transactionId || '',
        providerRef: row.providerRef,
        refundStatus: row.refundStatus,
        refundedAmountMinor: row.refundedAmountMinor,
        createdAt: row.createdAt,
        paidAt: row.paidAt,
      })),
    };
  }

  /** 管理端订单详情：订单 + 支付事件时间线 + 退款单。 */
  async adminOrderDetail(orderNo: string) {
    const order = await this.prisma.rechargeOrder.findUnique({
      where: { orderNo },
    });
    if (!order)
      throw new BusinessException(ErrorCode.NOT_FOUND, '充值订单不存在');
    const [events, refunds, account] = await Promise.all([
      this.prisma.paymentEventLog.findMany({
        where: { orderNo },
        orderBy: { createdAt: 'asc' },
        take: 200,
      }),
      this.prisma.rechargeRefund.findMany({
        where: { orderNo },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.account.findUnique({
        where: { id: Number(order.userId) },
        select: { username: true },
      }),
    ]);
    return {
      order: {
        ...order,
        pointsAmount: toNum(order.pointsAmount),
        bonusPointsAmount: toNum(order.bonusPointsAmount),
        rateAmount: toNum(order.rateAmount),
        refundedPointsAmount: toNum(order.refundedPointsAmount),
        refundedBonusPointsAmount: toNum(order.refundedBonusPointsAmount),
        username: account?.username || '',
      },
      events,
      refunds: refunds.map((row) => ({
        ...row,
        pointsAmount: toNum(row.pointsAmount),
        bonusPointsAmount: toNum(row.bonusPointsAmount),
      })),
    };
  }

  /** 关闭超时未支付订单（日批调用）：先查上游，已付补结算，未付关单。 */
  async closeExpired(olderThan: Date) {
    const stale = await this.prisma.rechargeOrder.findMany({
      where: { status: 'CREATED', createdAt: { lt: olderThan } },
      take: 200,
    });
    let closed = 0;
    for (const order of stale) {
      if (order.channel === 'STRIPE') {
        if (await this.closeExpiredStripe(order)) closed += 1;
        continue;
      }
      const credentials = await this.settings.wechatCredentials();
      if (credentials.configured) {
        try {
          const txn = await this.pay.query(credentials, order.orderNo);
          if (txn.trade_state === 'SUCCESS' && txn.transaction_id) {
            await this.settle({
              channel: 'WECHAT',
              orderNo: order.orderNo,
              transactionId: txn.transaction_id,
              amountMinor: txn.amount?.total ?? 0,
              currency: 'CNY',
              eventType: 'wechat.expire.fallback',
              eventId: `wx-expire:${txn.transaction_id}`,
              rawPayload: JSON.stringify(txn),
            });
            continue;
          }
          await this.pay.close(credentials, order.orderNo);
        } catch {
          // 关单失败下轮再试
        }
      }
      await this.prisma.rechargeOrder.update({
        where: { id: order.id },
        data: { status: 'CLOSED' },
      });
      closed += 1;
    }
    return closed;
  }

  private async closeExpiredStripe(order: RechargeOrder): Promise<boolean> {
    if (!order.providerRef) {
      await this.prisma.rechargeOrder.update({
        where: { id: order.id },
        data: { status: 'CLOSED' },
      });
      return true;
    }
    const credentials = await this.settings.stripeCredentials();
    if (!credentials.configured) {
      this.logger.warn({
        action: 'stripe_close_skipped',
        orderNo: order.orderNo,
        reason: 'Stripe 凭据未配置，保留订单等待人工核对',
      });
      return false;
    }
    try {
      const session = await this.stripe.retrieveSession(
        credentials,
        order.providerRef,
      );
      if (this.stripe.isPaid(session)) {
        await this.settle({
          channel: 'STRIPE',
          orderNo: order.orderNo,
          transactionId: this.stripe.transactionIdOf(session),
          amountMinor: session.amount_total ?? order.amountCents,
          currency: 'USD',
          eventType: 'stripe.expire.fallback',
          eventId: `stripe-expire:${session.id}`,
          rawPayload: JSON.stringify(session),
        });
        return false;
      }
      if (session.status === 'open') {
        await this.stripe
          .expireSession(credentials, session.id)
          .catch(() => undefined);
      }
    } catch {
      // 上游查询失败：保留 CREATED，下轮再试
      return false;
    }
    await this.prisma.rechargeOrder.update({
      where: { id: order.id },
      data: { status: 'CLOSED' },
    });
    return true;
  }

  /** 测试微信配置连通性（拉平台证书）。 */
  async testConnection() {
    const credentials = await this.settings.wechatCredentials();
    if (!credentials.configured) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请先完整填写微信支付五项配置',
      );
    }
    return this.pay.testConnection(credentials);
  }

  /** 测试 Stripe 配置连通性（读账户 / 余额）。 */
  async testStripeConnection() {
    const credentials = await this.settings.stripeCredentials();
    if (!credentials.configured) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请先填写 Stripe Secret Key 与 Webhook Secret',
      );
    }
    return this.stripe.testConnection(credentials);
  }
}
