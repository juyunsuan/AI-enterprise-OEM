import type { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';

function toNum(v: Prisma.Decimal | number | null | undefined): number {
  return v === null || v === undefined ? 0 : Number(v);
}

function dayOf(date: Date) {
  return date.toISOString().slice(0, 10);
}

type GroupRow = {
  date: string;
  channel: string;
  currency: string;
  paidOrders: number;
  paidAmountMinor: number;
  refundOrders: number;
  refundedAmountMinor: number;
  netAmountMinor: number;
  pointsIssued: number;
  pointsRefunded: number;
};

/**
 * 充值对账：全部来自本地事实表（订单 / 退款 / 积分流水 / 事件日志），不调外部接口。
 * 人民币与美元分开汇总，绝不混加；异常清单只列可执行的差异。
 */
export class PaymentReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(opts: {
    from: Date;
    to: Date;
    channel?: string;
    currency?: string;
  }) {
    const range = { gte: opts.from, lte: opts.to };
    const orderWhere: Prisma.RechargeOrderWhereInput = {
      createdAt: range,
      ...(opts.channel ? { channel: opts.channel } : {}),
      ...(opts.currency ? { currency: opts.currency } : {}),
    };
    const refundWhere: Prisma.RechargeRefundWhereInput = {
      createdAt: range,
      status: 'SUCCESS',
      ...(opts.channel ? { channel: opts.channel } : {}),
      ...(opts.currency ? { currency: opts.currency } : {}),
    };
    const [orders, refunds, events, pendingOrders, pendingRefunds] =
      await Promise.all([
        this.prisma.rechargeOrder.findMany({
          where: orderWhere,
          select: {
            id: true,
            orderNo: true,
            userId: true,
            channel: true,
            currency: true,
            amountCents: true,
            pointsAmount: true,
            bonusPointsAmount: true,
            status: true,
            refundedAmountMinor: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 20000,
        }),
        this.prisma.rechargeRefund.findMany({
          where: refundWhere,
          select: {
            refundNo: true,
            orderNo: true,
            channel: true,
            currency: true,
            amountMinor: true,
            pointsAmount: true,
            bonusPointsAmount: true,
            pointsSettledAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 20000,
        }),
        this.prisma.paymentEventLog.findMany({
          where: {
            createdAt: range,
            result: { in: ['FAILED', 'REJECTED'] },
            ...(opts.channel ? { channel: opts.channel } : {}),
            ...(opts.currency ? { currency: opts.currency } : {}),
          },
          select: {
            channel: true,
            eventType: true,
            orderNo: true,
            result: true,
            message: true,
            currency: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        this.prisma.rechargeOrder.count({
          where: { status: 'CREATED' },
        }),
        this.prisma.rechargeRefund.count({
          where: { status: { in: ['PROCESSING', 'PENDING_REVIEW'] } },
        }),
      ]);

    const groups = new Map<string, GroupRow>();
    const rowOf = (date: string, channel: string, currency: string) => {
      const key = `${date}|${channel}|${currency}`;
      const existing = groups.get(key);
      if (existing) return existing;
      const row: GroupRow = {
        date,
        channel,
        currency,
        paidOrders: 0,
        paidAmountMinor: 0,
        refundOrders: 0,
        refundedAmountMinor: 0,
        netAmountMinor: 0,
        pointsIssued: 0,
        pointsRefunded: 0,
      };
      groups.set(key, row);
      return row;
    };

    const paidOrders = orders.filter((order) => order.status === 'PAID');
    for (const order of paidOrders) {
      const row = rowOf(dayOf(order.createdAt), order.channel, order.currency);
      row.paidOrders += 1;
      row.paidAmountMinor += order.amountCents;
      row.pointsIssued +=
        toNum(order.pointsAmount) + toNum(order.bonusPointsAmount);
    }
    for (const refund of refunds) {
      const row = rowOf(
        dayOf(refund.createdAt),
        refund.channel,
        refund.currency,
      );
      row.refundOrders += 1;
      row.refundedAmountMinor += refund.amountMinor;
      row.pointsRefunded +=
        toNum(refund.pointsAmount) + toNum(refund.bonusPointsAmount);
    }
    const rows = [...groups.values()]
      .map((row) => ({
        ...row,
        netAmountMinor: row.paidAmountMinor - row.refundedAmountMinor,
      }))
      .sort((a, b) =>
        a.date === b.date
          ? `${a.channel}${a.currency}`.localeCompare(
              `${b.channel}${b.currency}`,
            )
          : b.date.localeCompare(a.date),
      );

    const currencyMap = new Map<
      string,
      {
        currency: string;
        paidAmountMinor: number;
        refundedAmountMinor: number;
        netAmountMinor: number;
        pointsIssued: number;
        pointsRefunded: number;
      }
    >();
    for (const row of rows) {
      const total = currencyMap.get(row.currency) || {
        currency: row.currency,
        paidAmountMinor: 0,
        refundedAmountMinor: 0,
        netAmountMinor: 0,
        pointsIssued: 0,
        pointsRefunded: 0,
      };
      total.paidAmountMinor += row.paidAmountMinor;
      total.refundedAmountMinor += row.refundedAmountMinor;
      total.netAmountMinor += row.netAmountMinor;
      total.pointsIssued += row.pointsIssued;
      total.pointsRefunded += row.pointsRefunded;
      currencyMap.set(row.currency, total);
    }

    const anomalies: Array<{
      type: string;
      orderNo: string;
      channel: string;
      currency: string;
      message: string;
      createdAt?: string;
    }> = [];
    if (paidOrders.length) {
      const ids = paidOrders.map((order) => String(order.id));
      const credited = await this.prisma.pointTransaction.findMany({
        where: {
          refType: 'recharge_order',
          refId: { in: ids },
          type: 'RECHARGE',
        },
        select: { refId: true },
      });
      const creditedIds = new Set(credited.map((row) => row.refId));
      for (const order of paidOrders) {
        if (!creditedIds.has(String(order.id))) {
          anomalies.push({
            type: 'PAID_WITHOUT_POINTS',
            orderNo: order.orderNo,
            channel: order.channel,
            currency: order.currency,
            message: '已支付订单缺少本金入账流水',
            createdAt: order.createdAt.toISOString(),
          });
        }
      }
    }
    for (const refund of refunds) {
      if (!refund.pointsSettledAt) {
        anomalies.push({
          type: 'REFUND_POINTS_UNSETTLED',
          orderNo: refund.orderNo,
          channel: refund.channel,
          currency: refund.currency,
          message: `退款 ${refund.refundNo} 已成功但积分未冲回`,
          createdAt: refund.createdAt.toISOString(),
        });
      }
    }
    for (const order of orders) {
      if (order.refundedAmountMinor > order.amountCents) {
        anomalies.push({
          type: 'REFUND_OVER_ORDER',
          orderNo: order.orderNo,
          channel: order.channel,
          currency: order.currency,
          message: `累计退款 ${order.refundedAmountMinor} 超过订单金额 ${order.amountCents}`,
          createdAt: order.createdAt.toISOString(),
        });
      }
    }
    for (const event of events) {
      anomalies.push({
        type: 'PAYMENT_EVENT_FAILED',
        orderNo: event.orderNo,
        channel: event.channel,
        currency: event.currency,
        message: `${event.eventType}（${event.result}）：${event.message || '无详情'}`,
        createdAt: event.createdAt.toISOString(),
      });
    }

    return {
      from: opts.from.toISOString(),
      to: opts.to.toISOString(),
      totals: [...currencyMap.values()],
      rows,
      pending: {
        orders: pendingOrders,
        refunds: pendingRefunds,
      },
      anomalies: anomalies.slice(0, 500),
    };
  }
}
