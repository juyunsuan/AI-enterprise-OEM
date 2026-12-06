import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { stub } from '../../test/doubles';
import type { PrismaService } from '../prisma/prisma.service';
import type { PointsService } from '../points/points.service';
import { ApiUsageService, type ApCallRow } from './usage.service';
import { computeApCost } from './api-plaza.pricing';
import type { ApPolicy } from './api-plaza.policy';

type Rec = Record<string, unknown>;

function makePrisma(count = 0, sum = 0) {
  const created: Rec[] = [];
  const updateMany = jest.fn(async () => ({ count: 1 }));
  const update = jest.fn(async (input: { data: Rec }) => ({
    id: 1,
    ...input.data,
  }));
  const pointAccount = { update: jest.fn(async () => ({})) };
  const prisma = {
    apiUsageLog: {
      create: jest.fn(async (input: { data: Rec }) => {
        created.push(input.data);
        return { id: created.length, ...input.data };
      }),
      findUnique: jest.fn(async () => null as Rec | null),
      findMany: jest.fn(async () => [] as Rec[]),
      count: jest.fn(async () => count),
      aggregate: jest.fn(async () => ({
        _sum: { priceRmb: sum, pointsCost: sum },
      })),
      update,
      updateMany,
      groupBy: jest.fn(async () => []),
    },
    apiCatalog: {
      findMany: jest.fn(async () => [] as Rec[]),
      groupBy: jest.fn(async () => []),
    },
    pointAccount,
    apiKey: { updateMany: jest.fn(async () => ({ count: 1 })) },
    usageEvent: { create: jest.fn(async () => ({})) },
    account: { findMany: jest.fn(async () => [] as Rec[]) },
    $transaction: jest.fn((worker: (tx: unknown) => Promise<unknown>) =>
      worker({
        apiUsageLog: { updateMany, update },
        pointAccount,
        pointTransaction: { create: jest.fn(async () => ({ id: 77 })) },
      }),
    ),
  };
  return {
    prisma: stub<PrismaService>(prisma),
    raw: prisma,
    created,
    updateMany,
    pointAccount,
  };
}

function makePoints(debit?: jest.Mock) {
  const points = {
    summary: jest.fn(async () => ({ status: 'ACTIVE', balance: 100 })),
    debit: debit ?? jest.fn(async () => ({ balance: 90, txId: 42 })),
    refundTx: jest.fn(async () => ({ balance: 100, txId: 88 })),
  };
  return { points: stub<PointsService>(points), ...points };
}

const policy: ApPolicy = {
  dailyBudgetRmb: 200,
  perUserDailyCalls: 100,
  allowDshPointsChannel: true,
  reconcileDays: 7,
  reconcileBatch: 100,
};

const row: ApCallRow = {
  id: 1,
  upstreamId: 0,
  provider: 'AIPDD',
  platform: 'xhs',
  operation: 'search',
  billingUnit: 'call',
  freeCallsDaily: 0,
};

const cost = computeApCost(
  { priceRmb: 0.5, minimumRmb: 0, costRmb: 0.2, costAwcoin: 1 },
  10,
);

describe('API 广场调用前闸门', () => {
  it('欠费账号直接拒绝，不打上游', async () => {
    const { prisma } = makePrisma();
    const points = makePoints();
    points.summary.mockResolvedValueOnce({ status: 'ARREARS', balance: 5 });
    const usage = new ApiUsageService(prisma, stub<PointsService>(points));
    await expect(usage.assertCanCall('9', cost, policy)).rejects.toThrow(
      BusinessException,
    );
  });

  it('余额不够本次扣分时拒绝（避免烧掉上游额度却收不回钱）', async () => {
    const { prisma } = makePrisma();
    const points = makePoints();
    points.summary.mockResolvedValueOnce({ status: 'ACTIVE', balance: 1 });
    const usage = new ApiUsageService(prisma, stub<PointsService>(points));
    await expect(usage.assertCanCall('9', cost, policy)).rejects.toThrow(
      /余额/,
    );
  });

  it('超过单用户日调用上限时拒绝', async () => {
    const { prisma } = makePrisma(100);
    const usage = new ApiUsageService(prisma, makePoints().points);
    await expect(usage.assertCanCall('9', cost, policy)).rejects.toThrow(
      /上限/,
    );
  });

  it('日预算帽按「已用 + 本笔」判定，不只看已用', async () => {
    const { prisma } = makePrisma(1, 199.8);
    const usage = new ApiUsageService(prisma, makePoints().points);
    await expect(usage.assertCanCall('9', cost, policy)).rejects.toThrow(
      /上限/,
    );
  });

  it('免费额度为 0 时永不命中，为 N 时按当日已用量判定', () => {
    const usage = new ApiUsageService(makePrisma().prisma, makePoints().points);
    expect(usage.freeQuotaHits(0, 0)).toBe(false);
    expect(usage.freeQuotaHits(3, 2)).toBe(true);
    expect(usage.freeQuotaHits(3, 3)).toBe(false);
  });
});

describe('API 广场预扣与幂等', () => {
  it('先落 PENDING 流水，快照售价与成本', async () => {
    const { prisma, created } = makePrisma();
    const usage = new ApiUsageService(prisma, makePoints().points);
    await usage.open({
      userId: '9',
      catalogId: 1,
      upstreamId: 0,
      provider: 'AIPDD',
      platform: 'xhs',
      operation: 'search',
      source: 'IN_APP',
      path: '/v1/media/xhs/search',
      requestId: 'req-1',
      isPaging: false,
      cost,
    });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      settleState: 'PENDING',
      pointsCost: 5,
      priceRmb: 0.5,
      costRmb: 0.2,
      requestId: 'req-1',
    });
  });

  it('扣分幂等键取 requestId，重复提交不会双扣', async () => {
    const { prisma } = makePrisma();
    const points = makePoints();
    const usage = new ApiUsageService(prisma, stub<PointsService>(points));
    await usage.reserve('9', 'req-1', cost, row, 'IN_APP');
    expect(points.debit).toHaveBeenCalledWith(
      '9',
      'SPEND',
      5,
      expect.objectContaining({
        scene: 'api_plaza',
        refType: 'api_call',
        refId: 'req-1',
        idempotencyKey: 'api_plaza:req-1',
      }),
    );
  });

  it('免费调用不动积分账本', async () => {
    const { prisma } = makePrisma();
    const points = makePoints();
    const usage = new ApiUsageService(prisma, stub<PointsService>(points));
    const txId = await usage.reserve(
      '9',
      'req-2',
      { ...cost, points: 0 },
      row,
      'IN_APP',
    );
    expect(txId).toBe(0);
    expect(points.debit).not.toHaveBeenCalled();
  });

  it('扣分失败时把账号转欠费并把错误抛回调用方', async () => {
    const { prisma, pointAccount } = makePrisma();
    const points = makePoints(
      jest.fn(async () => {
        throw new BusinessException(ErrorCode.POINTS_INSUFFICIENT);
      }),
    );
    const usage = new ApiUsageService(prisma, stub<PointsService>(points));
    await expect(usage.reserve('9', 'req-3', cost, row, 'API')).rejects.toThrow(
      BusinessException,
    );
    expect(pointAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: '9' },
        data: expect.objectContaining({ status: 'ARREARS' }),
      }),
    );
  });
});

describe('API 广场冲回的并发保护', () => {
  it('只有仍处 PENDING 且未冲回过的行才退款（CAS 挡重复对账）', async () => {
    const { prisma, raw, updateMany } = makePrisma();
    const points = makePoints();
    raw.apiUsageLog.findUnique.mockResolvedValueOnce({
      id: 5,
      userId: '9',
      requestId: 'req-4',
      pointsCost: 5,
      settleState: 'PENDING',
      refundTxId: 0,
    });
    const usage = new ApiUsageService(prisma, stub<PointsService>(points));
    expect(await usage.refund(5, '上游返回 HTTP 400')).toBe(true);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 5,
          settleState: 'PENDING',
          refundTxId: 0,
        }),
      }),
    );
    expect(points.refundTx).toHaveBeenCalled();
  });

  it('已收敛的行不再退款（避免对账重入把积分白送出去）', async () => {
    const { prisma, raw } = makePrisma();
    const points = makePoints();
    raw.apiUsageLog.findUnique.mockResolvedValueOnce({
      id: 6,
      userId: '9',
      requestId: 'req-5',
      pointsCost: 5,
      settleState: 'REFUNDED',
      refundTxId: 88,
    });
    const usage = new ApiUsageService(prisma, stub<PointsService>(points));
    expect(await usage.refund(6, '重复对账')).toBe(false);
    expect(points.refundTx).not.toHaveBeenCalled();
  });

  it('命中免费额度的失败行只收敛状态，不产生退款流水', async () => {
    const { prisma, raw } = makePrisma();
    const points = makePoints();
    raw.apiUsageLog.findUnique.mockResolvedValueOnce({
      id: 7,
      userId: '9',
      requestId: 'req-6',
      pointsCost: 0,
      settleState: 'PENDING',
      refundTxId: 0,
    });
    const usage = new ApiUsageService(prisma, stub<PointsService>(points));
    expect(await usage.refund(7, '上游 402')).toBe(true);
    expect(points.refundTx).not.toHaveBeenCalled();
  });

  it('找不到流水时直接返回 false，不凭空退款', async () => {
    const { prisma } = makePrisma();
    const usage = new ApiUsageService(prisma, makePoints().points);
    expect(await usage.refund(99, '无此记录')).toBe(false);
  });
});
