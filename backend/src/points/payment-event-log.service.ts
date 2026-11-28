import type { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { Logger } from '../common/logger';

export type PaymentChannel = 'WECHAT' | 'STRIPE';
export type PaymentEventResult =
  'RECEIVED' | 'VERIFIED' | 'REJECTED' | 'IGNORED' | 'PROCESSED' | 'FAILED';

export interface PaymentEventInput {
  channel: PaymentChannel;
  /** Stripe event.id；微信为「交易号 + 状态」派生键。传空则不做去重。 */
  eventId?: string | null;
  eventType: string;
  orderNo?: string;
  userId?: string;
  result: PaymentEventResult;
  amountMinor?: number;
  currency?: string;
  message?: string;
  payload?: unknown;
  clientIp?: string;
}

/**
 * 支付事件日志：验签、忽略、入账、退款、失败、查单兜底全留痕。
 * 它是审计，不是结算门闩——写日志失败不能阻断资金结算，结算幂等由订单与流水唯一键保证。
 */
export class PaymentEventLogService {
  private readonly logger = new Logger(PaymentEventLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(input: PaymentEventInput): Promise<number | undefined> {
    let payload: Prisma.InputJsonValue | undefined;
    if (input.payload !== undefined) {
      try {
        payload = JSON.parse(
          JSON.stringify(input.payload),
        ) as Prisma.InputJsonValue;
      } catch {
        payload = { raw: 'payload 不可序列化' };
      }
    }
    const data: Prisma.PaymentEventLogUncheckedCreateInput = {
      channel: input.channel,
      eventId: input.eventId || null,
      eventType: input.eventType.slice(0, 64),
      orderNo: (input.orderNo || '').slice(0, 32),
      userId: (input.userId || '').slice(0, 64),
      result: input.result,
      amountMinor: Math.max(0, Math.trunc(input.amountMinor || 0)),
      currency: (input.currency || '').slice(0, 8),
      message: (input.message || '').slice(0, 500),
      clientIp: (input.clientIp || '').slice(0, 64),
      ...(payload === undefined ? {} : { payload }),
    };
    try {
      if (input.eventId) {
        const existing = await this.prisma.paymentEventLog.findUnique({
          where: { eventId: input.eventId },
        });
        if (existing) {
          await this.prisma.paymentEventLog.update({
            where: { eventId: input.eventId },
            data,
          });
          return existing.id;
        }
      }
      const row = await this.prisma.paymentEventLog.create({ data });
      return row.id;
    } catch (error) {
      this.logger.warn({
        action: 'payment_event_log_failed',
        eventType: input.eventType,
        orderNo: input.orderNo,
        result: input.result,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }

  /** 按事件 id 更新最终处理结果（验签通过 → 入账成功 / 失败）。 */
  async mark(
    eventId: string | null | undefined,
    result: PaymentEventResult,
    message?: string,
  ) {
    if (!eventId) return;
    try {
      await this.prisma.paymentEventLog.updateMany({
        where: { eventId },
        data: {
          result,
          ...(message !== undefined ? { message: message.slice(0, 500) } : {}),
        },
      });
    } catch (error) {
      this.logger.warn({
        action: 'payment_event_mark_failed',
        eventId,
        result,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
