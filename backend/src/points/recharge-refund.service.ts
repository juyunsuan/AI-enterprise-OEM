import type {
  Prisma,
  RechargeOrder,
  RechargeRefund,
} from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { allocateNo } from '../common/document-number';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { Logger } from '../common/logger';
import { joinSiteUrl, resolveSiteUrl } from '../common/site-url';
import { PointsSettingsService } from './points-settings.service';
import { PointsService } from './points.service';
import { WechatPayClient, type WechatRefundNotify } from './wechat-pay.client';
import { StripePayClient, type StripeWebhookEvent } from './stripe-pay.client';
import type { PaymentEventLogService } from './payment-event-log.service';

function toNum(v: Prisma.Decimal | number | null | undefined): number {
  return v === null || v === undefined ? 0 : Number(v);
}

function moneyLabel(minor: number, currency: string) {
  return `${currency === 'USD' ? '$' : '¥'}${(minor / 100).toFixed(2)}`;
}

type RefundStatus =
  | 'PENDING_REVIEW'
  | 'CREATED'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'FAILED'
  | 'REJECTED'
  | 'CLOSED';

/**
 * 充值退款：全额 / 部分退；后台开放开关后用户端才可申请。
 * 渠道退款与原路退回由微信 / Stripe 完成；本地负责退款单、积分冲回与事件留痕。
 */
export class RechargeRefundService {
  private readonly logger = new Logger(RechargeRefundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PointsSettingsService,
    private readonly points: PointsService,
    private readonly wechat: WechatPayClient,
    private readonly stripe: StripePayClient,
    private readonly events: PaymentEventLogService,
  ) {}

  /** 用户申请退款：默认退剩余可退金额，可传部分金额。 */
  async request(
    userId: string,
    input: { orderNo: string; amountMinor?: number; reason?: string },
  ) {
    const cfg = await this.settings.view();
    if (!cfg.refundEnabled) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        '退款功能暂未开放，请联系管理员',
      );
    }
    const order = await this.prisma.rechargeOrder.findFirst({
      where: { orderNo: input.orderNo, userId },
    });
    if (!order)
      throw new BusinessException(ErrorCode.NOT_FOUND, '充值订单不存在');
    if (order.status !== 'PAID') {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '只有已支付的充值订单才能退款',
      );
    }
    if (cfg.refundWindowDays > 0) {
      const paidAt = order.paidAt?.getTime() ?? order.createdAt.getTime();
      if (Date.now() - paidAt > cfg.refundWindowDays * 86400_000) {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `该订单已超过 ${cfg.refundWindowDays} 天退款窗口`,
        );
      }
    }
    const credentials =
      order.channel === 'STRIPE'
        ? await this.settings.stripeCredentials()
        : await this.settings.wechatCredentials();
    if (!credentials.configured) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        `${order.channel === 'STRIPE' ? 'Stripe' : '微信支付'}凭据未配置，暂时无法退款，请联系管理员`,
      );
    }
    const active = await this.prisma.rechargeRefund.findFirst({
      where: {
        orderNo: order.orderNo,
        status: { in: ['PENDING_REVIEW', 'CREATED', 'PROCESSING'] },
      },
    });
    if (active) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '该订单已有处理中的退款单，请等待处理完成',
      );
    }
    const unsettled = await this.prisma.rechargeRefund.findFirst({
      where: {
        orderNo: order.orderNo,
        status: 'SUCCESS',
        pointsSettledAt: null,
      },
    });
    if (unsettled) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '该订单有退款积分尚未冲回，请稍后重试或联系管理员',
      );
    }
    const cap =
      Math.floor((order.amountCents * cfg.refundMaxPercent) / 100) -
      order.refundedAmountMinor;
    if (cap <= 0) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '该订单已达到退款上限，无法继续退款',
      );
    }
    const amountMinor = input.amountMinor ?? cap;
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '退款金额必须是大于 0 的整数（最小货币单位）',
      );
    }
    if (amountMinor < cfg.refundMinCents) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `单次退款不得低于 ${moneyLabel(cfg.refundMinCents, order.currency)}`,
      );
    }
    if (amountMinor > cap) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `本次最多可退 ${moneyLabel(cap, order.currency)}`,
      );
    }
    const cumulative = order.refundedAmountMinor + amountMinor;
    const clawback = this.clawbackOf(order, cumulative);
    if (!cfg.refundAllowNegative) {
      const balance = await this.points.balance(userId);
      if (balance < clawback.points + clawback.bonus) {
        const totalPoints =
          toNum(order.pointsAmount) + toNum(order.bonusPointsAmount);
        const maxByBalance =
          totalPoints > 0
            ? Math.floor((balance / totalPoints) * order.amountCents)
            : cap;
        const maxRefund = Math.max(0, Math.min(cap, maxByBalance));
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `当前积分余额不足以冲回本次退款，最多可退 ${moneyLabel(
            maxRefund,
            order.currency,
          )}`,
        );
      }
    }
    const refundNo = await allocateNo(this.prisma, 'RF');
    const status: RefundStatus = cfg.refundNeedReview
      ? 'PENDING_REVIEW'
      : 'CREATED';
    const refund = await this.prisma.rechargeRefund.create({
      data: {
        refundNo,
        orderId: order.id,
        orderNo: order.orderNo,
        userId,
        channel: order.channel,
        currency: order.currency,
        amountMinor,
        pointsAmount: clawback.points,
        bonusPointsAmount: clawback.bonus,
        status,
        reason: (input.reason || '').slice(0, 200),
        requestedBy: userId,
      },
    });
    await this.events.record({
      channel: order.channel === 'STRIPE' ? 'STRIPE' : 'WECHAT',
      eventType: 'refund.requested',
      orderNo: order.orderNo,
      userId,
      result: 'PROCESSED',
      amountMinor,
      currency: order.currency,
      message: status === 'PENDING_REVIEW' ? '待管理员审核' : '提交渠道退款',
    });
    if (status === 'PENDING_REVIEW') return this.view(refund);
    await this.execute(refund.id);
    return this.view(refund.id);
  }

  /** 管理员审核：通过后执行渠道退款，驳回只改状态并留审计。 */
  async review(
    adminId: string,
    refundNo: string,
    approve: boolean,
    reason?: string,
  ) {
    const refund = await this.prisma.rechargeRefund.findUnique({
      where: { refundNo },
    });
    if (!refund)
      throw new BusinessException(ErrorCode.NOT_FOUND, '退款单不存在');
    if (refund.status !== 'PENDING_REVIEW') {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '该退款单不在待审核状态',
      );
    }
    if (!approve) {
      const rejected = await this.prisma.rechargeRefund.update({
        where: { id: refund.id },
        data: {
          status: 'REJECTED',
          reviewedBy: adminId,
          reviewedAt: new Date(),
          failReason: (reason || '管理员驳回').slice(0, 500),
        },
      });
      await this.audit(
        adminId,
        'points.refund.reject',
        `${refund.refundNo} ${reason || ''}`.trim(),
      );
      await this.events.record({
        channel: refund.channel === 'STRIPE' ? 'STRIPE' : 'WECHAT',
        eventType: 'refund.rejected',
        orderNo: refund.orderNo,
        userId: refund.userId,
        result: 'PROCESSED',
        amountMinor: refund.amountMinor,
        currency: refund.currency,
        message: reason || '管理员驳回',
      });
      return this.view(rejected);
    }
    await this.prisma.rechargeRefund.update({
      where: { id: refund.id },
      data: { status: 'CREATED', reviewedBy: adminId, reviewedAt: new Date() },
    });
    await this.audit(adminId, 'points.refund.approve', refund.refundNo);
    await this.execute(refund.id);
    return this.view(refund.id);
  }

  /** 管理员重试：渠道状态未知 / 失败后复用同一退款单号重发（渠道幂等）。 */
  async retry(adminId: string, refundNo: string) {
    const refund = await this.prisma.rechargeRefund.findUnique({
      where: { refundNo },
    });
    if (!refund)
      throw new BusinessException(ErrorCode.NOT_FOUND, '退款单不存在');
    if (refund.status === 'SUCCESS' && !refund.pointsSettledAt) {
      await this.settlePoints(refund.id);
      return this.view(refund.id);
    }
    if (
      !['FAILED', 'CLOSED', 'PROCESSING', 'CREATED'].includes(refund.status)
    ) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '当前退款状态不允许重试',
      );
    }
    await this.prisma.rechargeRefund.update({
      where: { id: refund.id },
      data: { status: 'CREATED', failReason: '' },
    });
    await this.audit(adminId, 'points.refund.retry', refund.refundNo);
    await this.execute(refund.id);
    return this.view(refund.id);
  }

  private async execute(refundId: number) {
    const refund = await this.prisma.rechargeRefund.findUnique({
      where: { id: refundId },
    });
    if (!refund)
      throw new BusinessException(ErrorCode.NOT_FOUND, '退款单不存在');
    const order = await this.prisma.rechargeOrder.findUnique({
      where: { id: refund.orderId },
    });
    if (!order)
      throw new BusinessException(ErrorCode.NOT_FOUND, '充值订单不存在');
    let providerRefundId = '';
    let providerStatus = '';
    let rawPayload: unknown;
    try {
      if (order.channel === 'STRIPE') {
        const credentials = await this.settings.stripeCredentials();
        if (!credentials.configured || !order.transactionId) {
          throw new BusinessException(
            ErrorCode.SERVICE_UNAVAILABLE,
            'Stripe 凭据或交易号缺失，无法退款',
          );
        }
        const result = await this.stripe.refund(credentials, {
          paymentIntentId: order.transactionId,
          amountMinor: refund.amountMinor,
          refundNo: refund.refundNo,
          reason: 'requested_by_customer',
        });
        providerRefundId = result.id;
        providerStatus = result.status || '';
        rawPayload = result;
      } else {
        const credentials = await this.settings.wechatCredentials();
        if (!credentials.configured) {
          throw new BusinessException(
            ErrorCode.SERVICE_UNAVAILABLE,
            '微信支付凭据未配置，无法退款',
          );
        }
        const site = await resolveSiteUrl(this.prisma);
        const refundNotifyUrl =
          credentials.refundNotifyUrl ||
          (site.startsWith('https://')
            ? joinSiteUrl(site, '/api/pay/wechat/refund-notify')
            : '');
        const result = await this.wechat.refundSubmit(credentials, {
          outTradeNo: order.orderNo,
          outRefundNo: refund.refundNo,
          reason: refund.reason || '积分充值退款',
          totalCents: order.amountCents,
          refundCents: refund.amountMinor,
          notifyUrl: refundNotifyUrl || undefined,
        });
        providerRefundId = result.refundId;
        providerStatus = result.status;
        rawPayload = result.raw;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '渠道退款失败';
      const uncertain =
        error instanceof BusinessException &&
        error.errorCode.code === ErrorCode.SERVICE_UNAVAILABLE.code &&
        !/HTTP 4\d\d/.test(message);
      await this.prisma.rechargeRefund.update({
        where: { id: refund.id },
        data: {
          status: uncertain ? 'PROCESSING' : 'FAILED',
          providerStatus: uncertain ? 'UNKNOWN' : 'FAILED',
          failReason: message.slice(0, 500),
        },
      });
      await this.events.record({
        channel: refund.channel === 'STRIPE' ? 'STRIPE' : 'WECHAT',
        eventType: 'refund.provider.failed',
        orderNo: refund.orderNo,
        userId: refund.userId,
        result: 'FAILED',
        amountMinor: refund.amountMinor,
        currency: refund.currency,
        message,
      });
      this.logger.error({
        action: 'refund_execute_failed',
        refundNo: refund.refundNo,
        orderNo: refund.orderNo,
        uncertain,
        message,
      });
      throw error;
    }
    // 渠道已经受理退款后，本地记账失败不能再把退款单改成失败：
    // 保持渠道状态，由退款回调 / 查单 / 日批重试把本地状态补齐。
    await this.applyProviderResult(
      refund,
      providerRefundId,
      providerStatus,
      rawPayload,
    );
  }

  private async applyProviderResult(
    refund: RechargeRefund,
    providerRefundId: string,
    providerStatus: string,
    raw: unknown,
  ) {
    const normalized = String(providerStatus || '').toUpperCase();
    let safeRaw: Prisma.InputJsonValue | undefined;
    if (raw !== undefined) {
      try {
        safeRaw = JSON.parse(JSON.stringify(raw)) as Prisma.InputJsonValue;
      } catch {
        safeRaw = { raw: 'payload 不可序列化' };
      }
    }
    const success = normalized === 'SUCCEEDED' || normalized === 'SUCCESS';
    const processing =
      normalized === 'PENDING' || normalized === 'PROCESSING' || !normalized;
    const status: RefundStatus = success
      ? 'SUCCESS'
      : processing
        ? 'PROCESSING'
        : normalized === 'CLOSED'
          ? 'CLOSED'
          : 'FAILED';
    await this.prisma.rechargeRefund.update({
      where: { id: refund.id },
      data: {
        status,
        providerRefundId: providerRefundId || refund.providerRefundId,
        providerStatus: normalized,
        ...(safeRaw === undefined ? {} : { rawPayload: safeRaw }),
        ...(success ? { refundedAt: new Date() } : {}),
        ...(status === 'FAILED' || status === 'CLOSED'
          ? { failReason: `渠道退款状态 ${normalized || '未知'}` }
          : {}),
      },
    });
    await this.events.record({
      channel: refund.channel === 'STRIPE' ? 'STRIPE' : 'WECHAT',
      eventType: 'refund.provider.result',
      orderNo: refund.orderNo,
      userId: refund.userId,
      result: success
        ? 'PROCESSED'
        : status === 'PROCESSING'
          ? 'VERIFIED'
          : 'FAILED',
      amountMinor: refund.amountMinor,
      currency: refund.currency,
      message: `渠道状态 ${normalized || '未知'}`,
      payload: raw,
    });
    if (success) {
      await this.syncOrderRefundTotals(refund.orderId);
      await this.settlePoints(refund.id);
    }
  }

  /** 按 SUCCESS 退款单重算订单累计退款字段：先锁金额，再冲积分，两者互不阻塞。 */
  private async syncOrderRefundTotals(orderId: number) {
    const order = await this.prisma.rechargeOrder.findUnique({
      where: { id: orderId },
    });
    if (!order) return;
    const agg = await this.prisma.rechargeRefund.aggregate({
      where: { orderNo: order.orderNo, status: 'SUCCESS' },
      _sum: { amountMinor: true, pointsAmount: true, bonusPointsAmount: true },
    });
    const refundedAmount = agg._sum.amountMinor ?? 0;
    await this.prisma.rechargeOrder.update({
      where: { id: order.id },
      data: {
        refundedAmountMinor: refundedAmount,
        refundedPointsAmount: toNum(agg._sum.pointsAmount),
        refundedBonusPointsAmount: toNum(agg._sum.bonusPointsAmount),
        refundStatus:
          refundedAmount >= order.amountCents
            ? 'FULL'
            : refundedAmount > 0
              ? 'PARTIAL'
              : 'NONE',
      },
    });
  }

  /**
   * 渠道退款成功后冲回积分：负数 REFUND 流水 + 订单累计退款字段重算。
   * 重算取所有 SUCCESS 退款单汇总，重入不会重复累加；冲回失败只告警，由日批重试。
   */
  private async settlePoints(refundId: number): Promise<boolean> {
    const refund = await this.prisma.rechargeRefund.findUnique({
      where: { id: refundId },
    });
    if (!refund) return false;
    if (refund.pointsSettledAt) return true;
    const order = await this.prisma.rechargeOrder.findUnique({
      where: { id: refund.orderId },
    });
    if (!order) return false;
    const cfg = await this.settings.view();
    try {
      await this.points.rechargeRefund(refund.userId, {
        principal: toNum(refund.pointsAmount),
        bonus: toNum(refund.bonusPointsAmount),
        allowNegative: cfg.refundAllowNegative,
        refId: refund.refundNo,
        principalKey: `refund:${refund.refundNo}:principal`,
        bonusKey: `refund:${refund.refundNo}:bonus`,
        operator: 'system',
        remark: `${refund.channel === 'STRIPE' ? 'Stripe' : '微信'}退款 ${moneyLabel(
          refund.amountMinor,
          refund.currency,
        )}`,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '积分冲回失败';
      await this.prisma.rechargeRefund.update({
        where: { id: refund.id },
        data: { failReason: message.slice(0, 500) },
      });
      await this.events.record({
        channel: refund.channel === 'STRIPE' ? 'STRIPE' : 'WECHAT',
        eventType: 'refund.points.failed',
        orderNo: refund.orderNo,
        userId: refund.userId,
        result: 'FAILED',
        amountMinor: refund.amountMinor,
        currency: refund.currency,
        message,
      });
      this.logger.error({
        action: 'refund_points_failed',
        refundNo: refund.refundNo,
        orderNo: refund.orderNo,
        message,
      });
      return false;
    }
    await this.syncOrderRefundTotals(order.id);
    // 邀请返佣按本轮退款本金比例冲回；失败只告警，不阻断退款主流程。
    try {
      await this.clawbackInviterReward(refund, order, cfg.refundAllowNegative);
    } catch (error) {
      this.logger.error({
        action: 'refund_invite_reward_failed',
        refundNo: refund.refundNo,
        orderNo: refund.orderNo,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    await this.prisma.rechargeRefund.update({
      where: { id: refund.id },
      data: { pointsSettledAt: new Date(), failReason: '' },
    });
    await this.events.record({
      channel: refund.channel === 'STRIPE' ? 'STRIPE' : 'WECHAT',
      eventType: 'refund.points.settled',
      orderNo: refund.orderNo,
      userId: refund.userId,
      result: 'PROCESSED',
      amountMinor: refund.amountMinor,
      currency: refund.currency,
      message: `冲回 ${toNum(refund.pointsAmount) + toNum(refund.bonusPointsAmount)} 积分`,
    });
    return true;
  }

  /**
   * 邀请充值返佣冲回：按本轮退款本金占订单本金的比例，从邀请人账户收回当年发放的返佣。
   * 幂等键按退款单号，部分退款多次累计不超过当初发放额。
   */
  private async clawbackInviterReward(
    refund: RechargeRefund,
    order: RechargeOrder,
    allowNegative: boolean,
  ) {
    const principal = toNum(order.pointsAmount);
    if (principal <= 0) return;
    const reward = await this.prisma.pointTransaction.findFirst({
      where: {
        type: 'EARN',
        scene: 'invite',
        refType: 'recharge',
        refId: String(order.id),
      },
      orderBy: { id: 'asc' },
    });
    if (!reward) return;
    const awarded = toNum(reward.amount);
    if (awarded <= 0) return;
    const ratio = Math.min(
      1,
      Math.max(0, toNum(refund.pointsAmount) / principal),
    );
    if (ratio <= 0) return;
    const reclaimed = await this.prisma.pointTransaction.aggregate({
      where: {
        userId: reward.userId,
        type: 'REFUND',
        scene: 'invite',
        refType: 'invite_recharge_refund',
        refId: String(order.id),
      },
      _sum: { amount: true },
    });
    const already = Math.abs(toNum(reclaimed._sum.amount));
    const target = Math.min(awarded * ratio, awarded - already);
    if (target <= 0.0001) return;
    await this.points.clawbackInviteReward(reward.userId, {
      amount: Number(target.toFixed(4)),
      allowNegative,
      refType: 'invite_recharge_refund',
      refId: String(order.id),
      remark: `好友充值退款，冲回邀请返佣（订单 ${order.orderNo}）`,
      idempotencyKey: `invite-refund:${refund.refundNo}`,
    });
  }

  /** 按累计退款金额计算本轮应冲回本金 / 赠送；退到全单时做尾差校正。 */
  private clawbackOf(order: RechargeOrder, cumulativeMinor: number) {
    const totalPoints = toNum(order.pointsAmount);
    const totalBonus = toNum(order.bonusPointsAmount);
    const alreadyPoints = toNum(order.refundedPointsAmount);
    const alreadyBonus = toNum(order.refundedBonusPointsAmount);
    if (cumulativeMinor >= order.amountCents) {
      return {
        points: Math.max(0, Number((totalPoints - alreadyPoints).toFixed(4))),
        bonus: Math.max(0, Number((totalBonus - alreadyBonus).toFixed(4))),
      };
    }
    const ratio = cumulativeMinor / order.amountCents;
    const targetPoints = Number((totalPoints * ratio).toFixed(4));
    const targetBonus = Number((totalBonus * ratio).toFixed(4));
    return {
      points: Math.max(0, Number((targetPoints - alreadyPoints).toFixed(4))),
      bonus: Math.max(0, Number((targetBonus - alreadyBonus).toFixed(4))),
    };
  }

  /** 用户退款进度：处理中的单子主动查一次上游。 */
  async query(userId: string, refundNo: string) {
    const refund = await this.prisma.rechargeRefund.findFirst({
      where: { refundNo, userId },
    });
    if (!refund)
      throw new BusinessException(ErrorCode.NOT_FOUND, '退款单不存在');
    if (refund.status === 'PROCESSING') {
      await this.refreshProcessing(refund).catch(() => undefined);
    }
    return this.view(refundNo);
  }

  async listUser(userId: string, page: number, size: number) {
    const [list, total] = await this.prisma.$transaction([
      this.prisma.rechargeRefund.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
      this.prisma.rechargeRefund.count({ where: { userId } }),
    ]);
    return {
      total,
      page,
      size,
      list: list.map((row) => this.mapRow(row)),
    };
  }

  async adminList(opts: {
    status?: string;
    channel?: string;
    currency?: string;
    keyword?: string;
    page: number;
    size: number;
  }) {
    const where: Prisma.RechargeRefundWhereInput = {};
    if (opts.status) where.status = opts.status;
    if (opts.channel) where.channel = opts.channel;
    if (opts.currency) where.currency = opts.currency;
    if (opts.keyword) {
      const users = await this.prisma.account.findMany({
        where: { username: { contains: opts.keyword } },
        select: { id: true },
      });
      where.OR = [
        { refundNo: { contains: opts.keyword } },
        { orderNo: { contains: opts.keyword } },
        {
          userId: {
            in: users.length ? users.map((u) => String(u.id)) : ['-1'],
          },
        },
      ];
    }
    const [list, total] = await this.prisma.$transaction([
      this.prisma.rechargeRefund.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.size,
        take: opts.size,
      }),
      this.prisma.rechargeRefund.count({ where }),
    ]);
    const userIds = [...new Set(list.map((r) => Number(r.userId)))];
    const users = await this.prisma.account.findMany({
      where: { id: { in: userIds } },
      select: { id: true, username: true },
    });
    const names = new Map(users.map((u) => [String(u.id), u.username]));
    return {
      total,
      page: opts.page,
      size: opts.size,
      list: list.map((row) => ({
        ...this.mapRow(row),
        username: names.get(row.userId) || '',
        reviewedBy: row.reviewedBy,
        reviewedAt: row.reviewedAt,
      })),
    };
  }

  /** 微信退款回调：验签解密后按 out_refund_no 收敛退款单。 */
  async handleWechatNotify(rawBody: string, headers: Record<string, string>) {
    const credentials = await this.settings.wechatCredentials();
    if (!credentials.configured) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '微信支付未配置',
      );
    }
    let notify: WechatRefundNotify;
    try {
      notify = await this.wechat.parseRefundNotify(
        credentials,
        headers,
        rawBody,
      );
    } catch (error) {
      await this.events.record({
        channel: 'WECHAT',
        eventType: 'wechat.refund-notify.rejected',
        result: 'REJECTED',
        message:
          error instanceof Error ? error.message : '微信退款回调验签失败',
        payload: { raw: rawBody.slice(0, 2000) },
      });
      throw error;
    }
    const refundNo = String(notify.out_refund_no || '');
    if (!refundNo) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '退款回调缺少商户退款单号',
      );
    }
    const refund = await this.prisma.rechargeRefund.findUnique({
      where: { refundNo },
    });
    if (!refund) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '退款单不存在');
    }
    const eventId = `wx-refund:${notify.refund_id || refundNo}:${
      notify.refund_status || ''
    }`;
    await this.events.record({
      channel: 'WECHAT',
      eventId,
      eventType: notify.event_type || 'REFUND.NOTIFY',
      orderNo: refund.orderNo,
      userId: refund.userId,
      result: 'VERIFIED',
      amountMinor: notify.amount?.refund ?? refund.amountMinor,
      currency: refund.currency,
      payload: notify,
    });
    const status = String(notify.refund_status || '').toUpperCase();
    const notifiedAmount = Number(notify.amount?.refund ?? 0);
    if (notifiedAmount > 0 && notifiedAmount !== refund.amountMinor) {
      await this.prisma.rechargeRefund.update({
        where: { id: refund.id },
        data: {
          status: 'FAILED',
          providerStatus: status,
          failReason: `退款回调金额 ${notifiedAmount} 与退款单金额 ${refund.amountMinor} 不一致`,
        },
      });
      await this.events.mark(eventId, 'FAILED', '退款回调金额与退款单不一致');
      return { refundNo, status: 'AMOUNT_MISMATCH' };
    }
    if (status === 'SUCCESS') {
      await this.applyProviderResult(
        refund,
        notify.refund_id || '',
        'SUCCESS',
        notify,
      );
    } else if (status === 'PROCESSING') {
      await this.prisma.rechargeRefund.update({
        where: { id: refund.id },
        data: { status: 'PROCESSING', providerStatus: status },
      });
      await this.events.mark(eventId, 'PROCESSED', '退款处理中');
    } else {
      await this.prisma.rechargeRefund.update({
        where: { id: refund.id },
        data: {
          status: status === 'CLOSED' ? 'CLOSED' : 'FAILED',
          providerStatus: status,
          failReason: `微信退款状态 ${status || '未知'}`,
        },
      });
      await this.events.mark(eventId, 'FAILED', `微信退款状态 ${status}`);
    }
    return { refundNo, status };
  }

  /** Stripe 退款事件：refund.updated / refund.created 收敛退款单。 */
  async handleStripeRefundEvent(event: StripeWebhookEvent) {
    if (event.type === 'charge.refunded') return;
    const object = event.data.object;
    const metadata = (object.metadata || {}) as Record<string, unknown>;
    const providerRefundId = this.str(object.id);
    const refundNo = this.str(metadata.refundNo);
    const refund = providerRefundId
      ? await this.prisma.rechargeRefund.findFirst({
          where: {
            OR: [{ providerRefundId }, ...(refundNo ? [{ refundNo }] : [])],
          },
        })
      : refundNo
        ? await this.prisma.rechargeRefund.findUnique({
            where: { refundNo },
          })
        : null;
    if (!refund) {
      await this.events.record({
        channel: 'STRIPE',
        eventId: `${event.id}:refund`,
        eventType: event.type,
        result: 'FAILED',
        message: '退款单不存在',
        payload: event,
      });
      return;
    }
    const status = this.str(object.status);
    const notifiedAmount = Number(object.amount ?? 0);
    const notifiedCurrency = this.str(object.currency).toUpperCase();
    if (
      (notifiedAmount > 0 && notifiedAmount !== refund.amountMinor) ||
      (notifiedCurrency && notifiedCurrency !== refund.currency)
    ) {
      await this.prisma.rechargeRefund.update({
        where: { id: refund.id },
        data: {
          status: 'FAILED',
          providerStatus: status,
          failReason: `Stripe 退款金额/币种与退款单不一致（${notifiedAmount} ${notifiedCurrency}）`,
        },
      });
      await this.events.record({
        channel: 'STRIPE',
        eventId: `${event.id}:amount-mismatch`,
        eventType: event.type,
        orderNo: refund.orderNo,
        userId: refund.userId,
        result: 'FAILED',
        amountMinor: notifiedAmount,
        currency: notifiedCurrency,
        message: '退款金额/币种与退款单不一致',
        payload: object,
      });
      return;
    }
    await this.applyProviderResult(refund, providerRefundId, status, object);
  }

  /** 日批兜底：处理中退款查上游；渠道已成功但积分未冲回的重试冲回。 */
  async reconcileProcessing(olderThan: Date) {
    const processing = await this.prisma.rechargeRefund.findMany({
      where: { status: 'PROCESSING', updatedAt: { lt: olderThan } },
      take: 100,
    });
    let refreshed = 0;
    for (const refund of processing) {
      const ok = await this.refreshProcessing(refund).catch(() => false);
      if (ok) refreshed += 1;
    }
    const unsettled = await this.prisma.rechargeRefund.findMany({
      where: { status: 'SUCCESS', pointsSettledAt: null },
      take: 100,
    });
    let settled = 0;
    for (const refund of unsettled) {
      if (await this.settlePoints(refund.id)) settled += 1;
    }
    return { refreshed, settled };
  }

  private async refreshProcessing(refund: RechargeRefund): Promise<boolean> {
    if (refund.channel === 'STRIPE') {
      const credentials = await this.settings.stripeCredentials();
      if (!credentials.configured) return false;
      if (!refund.providerRefundId) {
        await this.execute(refund.id);
        return true;
      }
      const result = await this.stripe.retrieveRefund(
        credentials,
        refund.providerRefundId,
      );
      await this.applyProviderResult(
        refund,
        result.id,
        result.status || '',
        result,
      );
      return true;
    }
    const credentials = await this.settings.wechatCredentials();
    if (!credentials.configured) return false;
    const result = await this.wechat.refundQuery(credentials, refund.refundNo);
    await this.applyProviderResult(
      refund,
      result.refundId,
      result.status,
      result,
    );
    return true;
  }

  private mapRow(row: RechargeRefund) {
    return {
      refundNo: row.refundNo,
      orderNo: row.orderNo,
      userId: row.userId,
      channel: row.channel,
      currency: row.currency,
      amountMinor: row.amountMinor,
      pointsAmount: toNum(row.pointsAmount),
      bonusPointsAmount: toNum(row.bonusPointsAmount),
      status: row.status,
      reason: row.reason,
      providerRefundId: row.providerRefundId || '',
      providerStatus: row.providerStatus,
      pointsSettledAt: row.pointsSettledAt,
      failReason: row.failReason,
      createdAt: row.createdAt,
      refundedAt: row.refundedAt,
    };
  }

  private async view(refundOrId: RechargeRefund | number | string) {
    const refund =
      typeof refundOrId === 'object'
        ? refundOrId
        : typeof refundOrId === 'number'
          ? await this.prisma.rechargeRefund.findUnique({
              where: { id: refundOrId },
            })
          : await this.prisma.rechargeRefund.findUnique({
              where: { refundNo: refundOrId },
            });
    if (!refund)
      throw new BusinessException(ErrorCode.NOT_FOUND, '退款单不存在');
    return this.mapRow(refund);
  }

  private str(value: unknown): string {
    return typeof value === 'string' ? value : '';
  }

  private async audit(adminId: string, action: string, detail: string) {
    await this.prisma.auditLog.create({
      data: { userId: adminId, action, detail: detail.slice(0, 500) },
    });
  }
}
