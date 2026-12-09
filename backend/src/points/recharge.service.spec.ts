import type { PrismaService } from '../prisma/prisma.service';
import type { PointsService } from './points.service';
import { PointsService as RealPointsService } from './points.service';
import type { PointsSettingsService } from './points-settings.service';
import { RechargeService, type PaymentSettlement } from './recharge.service';
import type { WechatPayClient } from './wechat-pay.client';
import type { StripePayClient } from './stripe-pay.client';
import type { PaymentEventLogService } from './payment-event-log.service';
import { stub } from '../../test/doubles';

/**
 * 充值可恢复结算：支付确认 / 本金 / 赠送 / 资格四步各自幂等，
 * 回调中断后重入只补齐缺失步骤，绝不重复入账。
 */

function seedOrder(over: Record<string, unknown> = {}) {
  return {
    id: 9,
    orderNo: 'RP1',
    userId: 'u9',
    currency: 'CNY',
    amountCents: 10000,
    rateAmount: 10,
    pointsAmount: 1000,
    bonusPointsAmount: 100,
    channel: 'WECHAT',
    status: 'CREATED',
    transactionId: null as string | null,
    providerRef: '',
    codeUrl: '',
    refundedAmountMinor: 0,
    refundedPointsAmount: 0,
    refundedBonusPointsAmount: 0,
    refundStatus: 'NONE',
    notifyPayload: null,
    paidAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

function creditDouble(applied: Set<string>) {
  return jest.fn(
    (
      _userId: string,
      type: string,
      amount: number,
      input: { idempotencyKey?: string } = {},
    ) => {
      const key = input.idempotencyKey ?? `${type}:${amount}`;
      if (applied.has(key)) {
        return Promise.resolve({ applied: false, balance: 0, txId: 0 });
      }
      applied.add(key);
      return Promise.resolve({ applied: true, balance: amount, txId: 1 });
    },
  );
}

function build(
  order: ReturnType<typeof seedOrder>,
  credit: ReturnType<typeof creditDouble>,
  overrides: {
    pay?: Partial<WechatPayClient>;
    settings?: Partial<PointsSettingsService>;
    events?: Partial<PaymentEventLogService>;
  } = {},
) {
  const prisma = {
    rechargeOrder: {
      findUnique: jest.fn(() => Promise.resolve({ ...order })),
      findFirst: jest.fn(() => Promise.resolve({ ...order })),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { status?: { not?: string } };
          data: Record<string, unknown>;
        }) => {
          const hit = where.status?.not
            ? order.status !== where.status.not
            : true;
          if (hit) Object.assign(order, data);
          return Promise.resolve({ count: hit ? 1 : 0 });
        },
      ),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        Object.assign(order, data);
        return Promise.resolve({ ...order });
      }),
      count: jest.fn(() => Promise.resolve(1)),
    },
    // 充值返佣读取邀请人：默认无邀请人，跳过返奖。
    account: {
      findUnique: jest.fn(() => Promise.resolve({ invitedBy: null })),
    },
  };
  const events = {
    record: jest.fn(() => Promise.resolve(1)),
    mark: jest.fn(() => Promise.resolve()),
    ...overrides.events,
  };
  const service = new RechargeService(
    stub<PrismaService>(prisma),
    stub<PointsSettingsService>({
      wechatCredentials: jest.fn(() =>
        Promise.resolve({ configured: true, notifyUrl: 'https://n' }),
      ),
      ...overrides.settings,
    }),
    stub<PointsService>({
      credit,
      grantOnRecharge: jest.fn(() => Promise.resolve()),
    }),
    stub<WechatPayClient>({
      parseNotify: jest.fn(),
      ...overrides.pay,
    }),
    stub<StripePayClient>({}),
    stub<PaymentEventLogService>(events),
  );
  return { service, prisma, events, order };
}

function wechatPayment(
  over: Partial<PaymentSettlement> = {},
): PaymentSettlement {
  return {
    channel: 'WECHAT',
    orderNo: 'RP1',
    transactionId: 'WX1',
    amountMinor: 10000,
    currency: 'CNY',
    eventType: 'wechat.notify',
    rawPayload: '{}',
    ...over,
  };
}

describe('RechargeService 可恢复结算', () => {
  it('首次成功：支付确认 + 本金 + 赠送 一次落齐', async () => {
    const order = seedOrder();
    const credit = creditDouble(new Set());
    const ctx = build(order, credit);

    const result = await ctx.service.settle(wechatPayment());

    expect(result).toMatchObject({
      status: 'PAID',
      pointsAmount: 1000,
      bonus: 100,
    });
    expect(result).not.toHaveProperty('duplicated');
    expect(ctx.order.status).toBe('PAID');
    expect(ctx.order.transactionId).toBe('WX1');
    const keys = credit.mock.calls.map(
      (call) => (call[3] as { idempotencyKey?: string }).idempotencyKey,
    );
    expect(keys).toEqual(['recharge:9:principal', 'recharge:9:bonus']);
  });

  it('支付已确认但入账中断：重入补齐缺失的赠送，不重复已入账的本金', async () => {
    const applied = new Set(['recharge:9:principal']);
    const order = seedOrder({ status: 'PAID', transactionId: 'WX1' });
    const credit = creditDouble(applied);
    const ctx = build(order, credit);

    const result = await ctx.service.settle(wechatPayment());

    expect(ctx.prisma.rechargeOrder.updateMany).toHaveBeenCalledTimes(1);
    expect(result).not.toHaveProperty('duplicated');
    await expect(credit.mock.results[0].value).resolves.toMatchObject({
      applied: false,
    });
    await expect(credit.mock.results[1].value).resolves.toMatchObject({
      applied: true,
    });
    expect(applied.has('recharge:9:bonus')).toBe(true);
  });

  it('完全重复回调：四步皆已落账，标 duplicated 且不再入账', async () => {
    const applied = new Set(['recharge:9:principal', 'recharge:9:bonus']);
    const order = seedOrder({ status: 'PAID', transactionId: 'WX1' });
    const credit = creditDouble(applied);
    const ctx = build(order, credit);

    const result = await ctx.service.settle(wechatPayment());

    expect(result).toMatchObject({ status: 'PAID', duplicated: true });
  });

  it('Stripe 结算：按 USD 订单入账并记录 payment_intent', async () => {
    const order = seedOrder({
      currency: 'USD',
      channel: 'STRIPE',
      amountCents: 1000,
      pointsAmount: 720,
      bonusPointsAmount: 0,
    });
    const credit = creditDouble(new Set());
    const ctx = build(order, credit);

    const result = await ctx.service.settle(
      wechatPayment({
        channel: 'STRIPE',
        currency: 'USD',
        transactionId: 'pi_123',
        amountMinor: 1000,
        eventType: 'checkout.session.completed',
      }),
    );

    expect(result).toMatchObject({ status: 'PAID', currency: 'USD' });
    expect(ctx.order.transactionId).toBe('pi_123');
    expect(credit).toHaveBeenCalledTimes(1);
  });

  it('金额与订单不一致：拒绝入账并留下失败事件', async () => {
    const order = seedOrder();
    const credit = creditDouble(new Set());
    const ctx = build(order, credit);

    await expect(
      ctx.service.settle(wechatPayment({ amountMinor: 1 })),
    ).rejects.toMatchObject({ errorCode: { code: 400 } });
    expect(ctx.order.status).toBe('CREATED');
    expect(credit).not.toHaveBeenCalled();
    expect(ctx.events.record).toHaveBeenCalledWith(
      expect.objectContaining({ result: 'FAILED' }),
    );
  });

  it('已 PAID 的订单不被后到的非成功回调降级', async () => {
    const order = seedOrder({ status: 'PAID', transactionId: 'WX1' });
    const credit = creditDouble(new Set());
    const ctx = build(order, credit, {
      pay: {
        parseNotify: jest.fn(() =>
          Promise.resolve({
            out_trade_no: 'RP1',
            trade_state: 'CLOSED',
          }),
        ),
      },
    });

    const result = await ctx.service.handleNotify('{}', {});

    expect(result).toMatchObject({
      status: 'NOT_SUCCESS',
      tradeState: 'CLOSED',
    });
    expect(ctx.order.status).toBe('PAID');
    expect(ctx.prisma.rechargeOrder.update).not.toHaveBeenCalled();
    expect(credit).not.toHaveBeenCalled();
  });
});

describe('PointsService 幂等入账', () => {
  function buildPoints(tx: object | Error) {
    const prisma = {
      pointAccount: {
        findUnique: jest.fn(() =>
          Promise.resolve({ userId: 'u1', balanceAmount: 50 }),
        ),
      },
      pointTransaction: {
        findFirst: jest.fn(() => Promise.resolve({ id: 3 })),
      },
      $transaction: jest.fn((fn: (client: unknown) => Promise<unknown>) =>
        tx instanceof Error ? Promise.reject(tx) : fn(tx),
      ),
    };
    return new RealPointsService(
      stub<PrismaService>(prisma),
      stub<PointsSettingsService>({}),
    );
  }

  it('带幂等键正常入账：返回 applied:true 并落一条流水', async () => {
    const tx = {
      pointAccount: {
        update: jest.fn(() => Promise.resolve({ balanceAmount: 150 })),
      },
      pointTransaction: {
        create: jest.fn(() => Promise.resolve({ id: 10 })),
      },
    };
    const service = buildPoints(tx);

    const res = await service.credit('u1', 'RECHARGE', 100, {
      idempotencyKey: 'recharge:9:principal',
    });

    expect(res).toMatchObject({ applied: true, balance: 150, txId: 10 });
  });

  it('带幂等键重复入账：唯一冲突按已入账返回，余额不变、不落第二条流水', async () => {
    const duplicate = Object.assign(new Error('unique'), { code: 'P2002' });
    const service = buildPoints(duplicate);

    const res = await service.credit('u1', 'RECHARGE', 100, {
      idempotencyKey: 'recharge:9:principal',
    });

    expect(res).toMatchObject({ applied: false, txId: 3 });
  });
});

describe('PointsService 充值退款冲回', () => {
  function buildRefund(existingKeys: string[] = []) {
    const account = {
      userId: 'u1',
      balanceAmount: 1000,
      totalRechargeAmount: 2000,
      status: 'ACTIVE',
    };
    const tx = {
      pointAccount: {
        findUnique: jest.fn(() => Promise.resolve({ ...account })),
        updateMany: jest.fn(
          ({ data }: { data: { balanceAmount?: { decrement?: number } } }) => {
            const value = data.balanceAmount?.decrement ?? 0;
            account.balanceAmount -= value;
            account.totalRechargeAmount -= value;
            return Promise.resolve({ count: 1 });
          },
        ),
        update: jest.fn(() => Promise.resolve({ ...account })),
      },
      pointTransaction: {
        findMany: jest.fn(() =>
          Promise.resolve(
            existingKeys.map((idempotencyKey) => ({ idempotencyKey })),
          ),
        ),
        create: jest.fn(() => Promise.resolve({ id: 10 })),
      },
    };
    const prisma = {
      pointAccount: {
        findUnique: jest.fn(() => Promise.resolve({ ...account })),
      },
      pointTransaction: { findFirst: jest.fn(() => Promise.resolve(null)) },
      $transaction: jest.fn((fn: (client: unknown) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const service = new RealPointsService(
      stub<PrismaService>(prisma),
      stub<PointsSettingsService>({}),
    );
    return { service, tx, account };
  }

  it('部分退按冲回金额扣余额与累计充值，写负数 REFUND 流水', async () => {
    const { service, tx, account } = buildRefund();
    const res = await service.rechargeRefund('u1', {
      principal: 600,
      bonus: 0,
      allowNegative: false,
      refId: 'RF1',
      principalKey: 'refund:RF1:principal',
      bonusKey: 'refund:RF1:bonus',
    });

    expect(res).toMatchObject({ applied: true, balance: 400 });
    expect(account.balanceAmount).toBe(400);
    expect(tx.pointTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'REFUND',
          amount: -600,
          idempotencyKey: 'refund:RF1:principal',
        }),
      }),
    );
  });

  it('冲回幂等：本金键已存在时不再重复扣减', async () => {
    const { service, tx } = buildRefund(['refund:RF1:principal']);
    const res = await service.rechargeRefund('u1', {
      principal: 600,
      bonus: 0,
      allowNegative: false,
      refId: 'RF1',
      principalKey: 'refund:RF1:principal',
      bonusKey: 'refund:RF1:bonus',
    });

    expect(res).toMatchObject({ applied: false, balance: 1000 });
    expect(tx.pointTransaction.create).not.toHaveBeenCalled();
  });
});
