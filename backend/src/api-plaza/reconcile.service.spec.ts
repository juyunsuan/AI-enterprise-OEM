jest.mock('../http/transport', () => ({ httpRequest: jest.fn() }));

import { httpRequest } from '../http/transport';
import { stub } from '../../test/doubles';
import type { PrismaService } from '../prisma/prisma.service';
import type { ModelUpstreamService } from '../model-plaza/upstream.service';
import {
  ApiUsageService,
  RECONCILE_MAX_ATTEMPTS,
  type ApSettleState,
} from './usage.service';
import { ApiReconcileService } from './reconcile.service';

const mockedRequest = httpRequest as jest.MockedFunction<typeof httpRequest>;

type Pending = {
  id: number;
  taskId: string;
  upstreamId: number;
  reconcileAttempts: number;
  settleState: ApSettleState;
};

function makeUsage(rows: Pending[]) {
  const doubles = {
    reconcileRows: jest.fn(async () => rows),
    bumpAttempts: jest.fn(async () => undefined),
    markSettled: jest.fn(async () => undefined),
    markUnknown: jest.fn(async () => undefined),
    refund: jest.fn(async () => true),
  };
  return { usage: stub<ApiUsageService>(doubles), ...doubles };
}

/** 对账服务 + 可控的 prisma 替身（成本校准用例要喂真实样本）。 */
function makeReconcile(usage: ApiUsageService) {
  const prisma = {
    // 无策略行 → 走默认 reconcileDays / reconcileBatch
    systemSetting: { findUnique: jest.fn(async () => null) },
    apiUsageLog: {
      findMany: jest.fn(
        async () => [] as { catalogId: number; costRmb: string }[],
      ),
    },
    apiCatalog: {
      findMany: jest.fn(
        async () =>
          [] as {
            id: number;
            platform: string;
            operation: string;
            costRmb: string;
          }[],
      ),
    },
  };
  const upstreams = stub<ModelUpstreamService>({
    credentials: jest.fn(async () => ({
      upstreamId: 0,
      provider: 'AIPDD',
      baseUrl: 'https://api.test/v1',
      apiKey: 'sk-test',
      protocol: 'openai',
      upstreamName: 'AIPDD',
    })),
  });
  const service = new ApiReconcileService(
    stub<PrismaService>(prisma),
    usage,
    upstreams,
  );
  return { service, prisma };
}

function upstreamResponse(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    data: JSON.stringify(body),
    headers: new Headers(),
  };
}

function pending(over: Partial<Pending> & { id: number }): Pending[] {
  return [
    {
      taskId: `task-${over.id}`,
      upstreamId: 0,
      reconcileAttempts: 1,
      settleState: 'PENDING',
      ...over,
    },
  ];
}

const settledBody = {
  data: {
    fee: { currency: 'CNY', amount: '0.05' },
    fee_state: 'settled',
    status: 'succeeded',
  },
};

beforeEach(() => {
  mockedRequest.mockReset();
});

describe('API 广场对账收敛', () => {
  it('对账查的是 base(含 /v1) + /logs/{id}，不再叠第二层 /v1', async () => {
    const { usage } = makeUsage(pending({ id: 90 }));
    mockedRequest.mockResolvedValue(upstreamResponse(200, settledBody));
    const { service } = makeReconcile(usage);
    await service.runOnce();
    const url = String(mockedRequest.mock.calls[0]?.[0]);
    expect(url).toBe('https://api.test/v1/logs/task-90');
    expect(url).not.toContain('/v1/v1/');
  });

  it('上游已结算：保留扣分并回填真实成本', async () => {
    const { usage, markSettled, refund } = makeUsage(pending({ id: 1 }));
    mockedRequest.mockResolvedValue(upstreamResponse(200, settledBody));
    const { service } = makeReconcile(usage);
    const result = await service.runOnce();
    expect(markSettled).toHaveBeenCalledWith(
      1,
      0.05,
      expect.stringContaining('0.05'),
    );
    expect(refund).not.toHaveBeenCalled();
    expect(result.settled).toBe(1);
  });

  it('上游释放预占：冲回用户积分', async () => {
    const { usage, refund } = makeUsage(
      pending({ id: 2, reconcileAttempts: 3 }),
    );
    mockedRequest.mockResolvedValue(
      upstreamResponse(200, {
        data: { fee_state: 'released', status: 'failed' },
      }),
    );
    const { service } = makeReconcile(usage);
    const result = await service.runOnce();
    expect(refund).toHaveBeenCalledWith(2, expect.stringContaining('released'));
    expect(result.refunded).toBe(1);
  });

  it('上游没有该调用记录：按未扣费冲回，不猜测', async () => {
    const { usage, refund } = makeUsage(pending({ id: 3 }));
    mockedRequest.mockResolvedValue(
      upstreamResponse(404, { error: { message: 'not found' } }),
    );
    const { service } = makeReconcile(usage);
    const result = await service.runOnce();
    expect(refund).toHaveBeenCalledWith(
      3,
      expect.stringContaining('没有该调用记录'),
    );
    expect(result.refunded).toBe(1);
  });

  it('仍在结算中：只加尝试次数，不动积分', async () => {
    const { usage, bumpAttempts, refund, markUnknown } = makeUsage(
      pending({ id: 4, reconcileAttempts: 2 }),
    );
    mockedRequest.mockResolvedValue(
      upstreamResponse(200, { data: { fee_state: 'reserved' } }),
    );
    const { service } = makeReconcile(usage);
    const result = await service.runOnce();
    expect(bumpAttempts).toHaveBeenCalledWith(4);
    expect(refund).not.toHaveBeenCalled();
    expect(markUnknown).not.toHaveBeenCalled();
    expect(result.pending).toBe(1);
  });

  it('核对次数用尽后转人工，不再无限重试', async () => {
    const { usage, markUnknown } = makeUsage(
      pending({ id: 5, reconcileAttempts: RECONCILE_MAX_ATTEMPTS - 1 }),
    );
    mockedRequest.mockResolvedValue(
      upstreamResponse(200, { data: { fee_state: 'pending' } }),
    );
    const { service } = makeReconcile(usage);
    const result = await service.runOnce();
    expect(markUnknown).toHaveBeenCalledWith(5, expect.any(String));
    expect(result.unknown).toBe(1);
  });

  it('没有 task_id 的行核不了：计次到上限转人工（宁可挂账也不误退）', async () => {
    const { usage, markUnknown, refund } = makeUsage(
      pending({
        id: 6,
        taskId: '',
        reconcileAttempts: RECONCILE_MAX_ATTEMPTS,
      }),
    );
    const { service } = makeReconcile(usage);
    const result = await service.runOnce();
    expect(mockedRequest).not.toHaveBeenCalled();
    expect(markUnknown).toHaveBeenCalledWith(
      6,
      expect.stringContaining('缺少上游调用记录号'),
    );
    expect(refund).not.toHaveBeenCalled();
    expect(result.unknown).toBe(1);
  });

  it('网络失败不当成「上游未扣费」，保留扣分等下一轮', async () => {
    const { usage, bumpAttempts, refund } = makeUsage(pending({ id: 7 }));
    mockedRequest.mockRejectedValue(new Error('ETIMEDOUT'));
    const { service } = makeReconcile(usage);
    const result = await service.runOnce();
    expect(bumpAttempts).toHaveBeenCalledWith(7);
    expect(refund).not.toHaveBeenCalled();
    expect(result.pending).toBe(1);
  });

  it('真实成本与管理员填的成本价偏差过大时给出校准建议（只报不改价）', async () => {
    const { usage } = makeUsage([]);
    const { service, prisma } = makeReconcile(usage);
    prisma.apiUsageLog.findMany.mockResolvedValueOnce(
      Array.from({ length: 6 }, () => ({ catalogId: 1, costRmb: '0.9' })),
    );
    prisma.apiCatalog.findMany.mockResolvedValueOnce([
      { id: 1, platform: 'xhs', operation: 'search', costRmb: '0.2' },
    ]);
    const result = await service.runOnce();
    expect(result.drift).toEqual([
      {
        platform: 'xhs',
        operation: 'search',
        medianCostRmb: 0.9,
        configuredCostRmb: 0.2,
        samples: 6,
      },
    ]);
  });

  it('偏差在阈值内或样本不足时不报警（一次异常调用不该改价）', async () => {
    const { usage } = makeUsage([]);
    const { service, prisma } = makeReconcile(usage);
    prisma.apiUsageLog.findMany
      .mockResolvedValueOnce(
        Array.from({ length: 6 }, () => ({ catalogId: 1, costRmb: '0.22' })),
      )
      .mockResolvedValueOnce([{ catalogId: 1, costRmb: '9' }]);
    prisma.apiCatalog.findMany.mockResolvedValue([
      { id: 1, platform: 'xhs', operation: 'search', costRmb: '0.2' },
    ]);
    expect((await service.runOnce()).drift).toEqual([]);
    expect((await service.runOnce()).drift).toEqual([]);
  });
});
