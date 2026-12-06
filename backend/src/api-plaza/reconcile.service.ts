import type { PrismaService } from '../prisma/prisma.service';
import type { ModelUpstreamService } from '../model-plaza/upstream.service';
import { httpRequest } from '../http/transport';
import { text } from '../common/api';
import { feeOf, median, costDrift, toAmount } from './api-plaza.pricing';
import { readApPolicy } from './api-plaza.policy';
import { ApiUsageService, RECONCILE_MAX_ATTEMPTS } from './usage.service';

export type ReconcileResult = {
  scanned: number;
  settled: number;
  refunded: number;
  pending: number;
  unknown: number;
  drift: {
    platform: string;
    operation: string;
    medianCostRmb: number;
    configuredCostRmb: number;
    samples: number;
  }[];
};

const QUERY_TIMEOUT_MS = 15_000;

/**
 * 对账收敛：上游返回 `accounting: pending` 或 502「查询失败可核对调用记录」时，
 * 我方保留扣分并把 `task_id` 记进流水，由本任务查 `GET /v1/logs/{id}` 定状态。
 *
 * 只在**上游明确 released / failed / 记录不存在**时才冲回积分——
 * 结果未知时宁可挂账等人工，也不误退（误退等于让用户白拿一次查询，也掩盖真实成本）。
 */
export class ApiReconcileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: ApiUsageService,
    private readonly upstreams: ModelUpstreamService,
  ) {}

  async runOnce(): Promise<ReconcileResult> {
    const policy = await readApPolicy(this.prisma);
    const rows = await this.usage.reconcileRows(
      policy.reconcileDays,
      policy.reconcileBatch,
    );
    const result: ReconcileResult = {
      scanned: rows.length,
      settled: 0,
      refunded: 0,
      pending: 0,
      unknown: 0,
      drift: [],
    };
    for (const row of rows) {
      if (!row.taskId) {
        // 没有调用记录句柄就核不了：计数到上限转 UNKNOWN，等管理员人工核对
        await this.usage.bumpAttempts(row.id);
        if (row.reconcileAttempts + 1 >= RECONCILE_MAX_ATTEMPTS) {
          await this.usage.markUnknown(
            row.id,
            '缺少上游调用记录号，无法自动核对',
          );
          result.unknown += 1;
        } else {
          result.pending += 1;
        }
        continue;
      }
      const outcome = await this.probe(row.upstreamId, row.taskId);
      if (outcome.networkError) {
        await this.usage.bumpAttempts(row.id);
        result.pending += 1;
        continue;
      }
      if (outcome.missing) {
        const refunded = await this.usage.refund(
          row.id,
          '上游没有该调用记录，按未扣费冲回',
        );
        if (refunded) result.refunded += 1;
        else result.settled += 1;
        continue;
      }
      const fee = outcome.fee;
      if (fee.state === 'settled' || fee.status === 'succeeded') {
        await this.usage.markSettled(
          row.id,
          fee.amount,
          fee.amount !== null
            ? `上游已结算，实际成本 ${fee.amount} ${fee.currency || 'CNY'}`
            : '上游已结算',
        );
        result.settled += 1;
        continue;
      }
      if (
        fee.state === 'released' ||
        fee.status === 'failed' ||
        fee.status === 'cancelled'
      ) {
        const refunded = await this.usage.refund(
          row.id,
          `上游结算未收取（${fee.state || fee.status}）`,
        );
        if (refunded) result.refunded += 1;
        else result.settled += 1;
        continue;
      }
      await this.usage.bumpAttempts(row.id);
      if (row.reconcileAttempts + 1 >= RECONCILE_MAX_ATTEMPTS) {
        await this.usage.markUnknown(
          row.id,
          `多次核对仍为 ${fee.state}，请人工与上游账单核对`,
        );
        result.unknown += 1;
      } else {
        result.pending += 1;
      }
    }
    result.drift = await this.driftRows(policy.reconcileDays);
    return result;
  }

  /** 查上游调用记录；网络失败与「记录不存在」是两种结果，不能混。 */
  private async probe(
    upstreamId: number,
    taskId: string,
  ): Promise<{
    networkError: boolean;
    missing: boolean;
    fee: ReturnType<typeof feeOf>;
  }> {
    const empty = { networkError: true, missing: false, fee: feeOf(null) };
    try {
      const credentials = await this.upstreams.credentials(upstreamId);
      const base = String(credentials.baseUrl || '').replace(/\/+$/, '');
      const result = await httpRequest<string>(
        `${base}/v1/logs/${encodeURIComponent(taskId)}`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${credentials.apiKey}`,
          },
          timeoutMs: QUERY_TIMEOUT_MS,
          readAs: 'text',
          operation: 'api-plaza:reconcile',
        },
      );
      if (result.status === 404) {
        return { networkError: false, missing: true, fee: feeOf(null) };
      }
      let parsed: unknown = null;
      try {
        parsed = result.data ? JSON.parse(result.data) : null;
      } catch {
        parsed = null;
      }
      return {
        networkError: !result.ok,
        missing: false,
        fee: feeOf(parsed),
      };
    } catch {
      return empty;
    }
  }

  /**
   * 成本漂移：把「上游真实 fee 的中位数」与「管理员填的成本价」对比，
   * 只报告不自动改价——定价是经营决策，程序不替管理员决定。
   */
  private async driftRows(days: number): Promise<ReconcileResult['drift']> {
    const since = new Date(Date.now() - Math.max(1, days) * 86_400_000);
    const rows = await this.prisma.apiUsageLog.findMany({
      where: {
        status: 'SUCCESS',
        settleState: 'SETTLED',
        createdAt: { gte: since },
      },
      select: { catalogId: true, costRmb: true },
      take: 5000,
    });
    const byCatalog = new Map<number, number[]>();
    for (const row of rows) {
      const id = row.catalogId ?? 0;
      const value = toAmount(row.costRmb);
      if (!id || !(value > 0)) continue;
      const list = byCatalog.get(id) ?? [];
      list.push(value);
      byCatalog.set(id, list);
    }
    if (!byCatalog.size) return [];
    const catalogs = await this.prisma.apiCatalog.findMany({
      where: { id: { in: Array.from(byCatalog.keys()) } },
      select: { id: true, platform: true, operation: true, costRmb: true },
    });
    const drift: ReconcileResult['drift'] = [];
    for (const catalog of catalogs) {
      const samples = byCatalog.get(catalog.id) || [];
      const actual = median(samples);
      if (!costDrift(actual, toAmount(catalog.costRmb), samples.length))
        continue;
      drift.push({
        platform: text(catalog.platform),
        operation: text(catalog.operation),
        medianCostRmb: Number(actual.toFixed(6)),
        configuredCostRmb: toAmount(catalog.costRmb),
        samples: samples.length,
      });
    }
    return drift;
  }
}
