import type { PrismaService } from '../prisma/prisma.service';
import type { PointsService } from '../points/points.service';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { pageOf, pageParam, text } from '../common/api';
import {
  API_PLAZA_USAGE_CODE,
  toAmount,
  type ApCost,
} from './api-plaza.pricing';
import type { ApPolicy } from './api-plaza.policy';
import {
  AP_OPERATION_LABELS,
  AP_PLATFORM_LABELS,
  type ApOperation,
  type ApPlatform,
} from './api-plaza.matrix';

const DAY_MS = 86_400_000;
const SUMMARY_ROW_CAP = 50_000;
/** 对账重试上限：超过后转 UNKNOWN 等人工核对，不再自动冲回（宁可挂账也不误退）。 */
export const RECONCILE_MAX_ATTEMPTS = 20;

export type ApSource = 'IN_APP' | 'API' | 'DSH';
export type ApSettleState =
  'FREE' | 'SETTLED' | 'PENDING' | 'REFUNDED' | 'UNKNOWN';

/** 目录行里计量需要的字段（Prisma 行与内存对象都能进来）。 */
export type ApCallRow = {
  id: number;
  upstreamId: number;
  provider: string;
  platform: string;
  operation: string;
  billingUnit: string;
  freeCallsDaily: number;
};

export type ApLogInput = {
  userId: string;
  catalogId: number;
  upstreamId: number;
  provider: string;
  platform: string;
  operation: string;
  source: ApSource;
  apiKeyId?: number | null;
  path: string;
  requestId: string;
  taskId?: string;
  isPaging?: boolean;
  /** 计划扣费（调用前算好，调用失败时按这笔冲回） */
  cost: ApCost;
  settleState?: ApSettleState;
  status?: 'SUCCESS' | 'FAILED';
  pointTxId?: number;
  message?: string;
};

function dayStart(daysAgo = 0): Date {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return new Date(start.getTime() - daysAgo * DAY_MS);
}

function dateKey(value: Date): string {
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, '0');
  const d = String(value.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 幂等键派生：同一 requestId 的扣分与冲回各自只生效一次。 */
function debitKey(requestId: string): string {
  return `api_plaza:${requestId}`;
}

/**
 * API 广场用量与积分结算（背靠背收费的落账处）。
 *
 * 顺序刻意是「先落 PENDING 流水 → 再扣分 → 再打上游 → 最后收敛」：
 * 任何一步崩溃，积分账本里都能找到一条带 requestId 的业务行，
 * 对账任务据此收敛，不会出现「扣了分不知道买了什么」或「打了上游没收到钱」。
 */
export class ApiUsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly points: PointsService,
  ) {}

  /**
   * 调用前闸门：欠费或零余额先拒，避免烧掉上游额度却收不回积分；
   * 再核管理员设的「用户 × 自然日」预算帽与次数帽。
   */
  async assertCanCall(
    userId: string,
    cost: ApCost,
    policy: ApPolicy,
  ): Promise<void> {
    const summary = await this.points.summary(userId);
    if (summary.status === 'ARREARS') {
      throw new BusinessException(
        ErrorCode.POINTS_ARREARS,
        '账号处于欠费状态，请先在「积分中心」结清后再调用接口',
      );
    }
    if (cost.points > 0 && summary.balance < cost.points) {
      throw new BusinessException(
        ErrorCode.POINTS_INSUFFICIENT,
        `本次调用需要 ${cost.points} 积分，当前余额 ${summary.balance}，请先充值`,
      );
    }
    if (policy.perUserDailyCalls > 0) {
      const used = await this.todayCalls(userId);
      if (used >= policy.perUserDailyCalls) {
        throw new BusinessException(
          ErrorCode.RATE_LIMITED,
          `今日接口调用已达上限（${policy.perUserDailyCalls} 次），请明天再试或联系管理员调整`,
        );
      }
    }
    if (policy.dailyBudgetRmb > 0 && cost.rmb > 0) {
      const spent = await this.todaySpendRmb(userId);
      if (spent + cost.rmb > policy.dailyBudgetRmb) {
        throw new BusinessException(
          ErrorCode.RATE_LIMITED,
          `今日接口消费将达上限（已用 ${spent.toFixed(4)} 元 / 上限 ${policy.dailyBudgetRmb} 元），请联系管理员调整「API 广场 → 策略」`,
        );
      }
    }
  }

  /** 今日该接口已用的免费次数（FREE 与已扣分的正常调用都占额度，防刷）。 */
  async freeUsedToday(userId: string, catalogId: number): Promise<number> {
    return this.prisma.apiUsageLog.count({
      where: {
        userId,
        catalogId,
        status: 'SUCCESS',
        createdAt: { gte: dayStart() },
      },
    });
  }

  /** 是否命中每日免费额度（在落 PENDING 行之前判定，故已用数不含本次）。 */
  freeQuotaHits(freeCallsDaily: number, usedToday: number): boolean {
    return freeCallsDaily > 0 && usedToday < freeCallsDaily;
  }

  /** 落一行 PENDING 流水（调用前），返回行 ID。 */
  async open(input: ApLogInput): Promise<number> {
    const row = await this.prisma.apiUsageLog.create({
      data: {
        userId: input.userId,
        catalogId: input.catalogId,
        upstreamId: input.upstreamId,
        provider: input.provider,
        platform: input.platform,
        operation: input.operation,
        source: input.source,
        apiKeyId: input.apiKeyId ?? null,
        path: input.path.slice(0, 200),
        requestId: input.requestId.slice(0, 64),
        taskId: (input.taskId || '').slice(0, 64),
        priceRmb: input.cost.rmb,
        costRmb: input.cost.costRmb,
        costAwcoin: input.cost.costAwcoin,
        pointsCost: input.cost.points,
        settleState: input.settleState ?? 'PENDING',
        status: input.status ?? 'SUCCESS',
        pointTxId: input.pointTxId ?? 0,
        message: (input.message || '').slice(0, 200),
      },
    });
    return row.id;
  }

  /**
   * 预扣积分：幂等键 = requestId，同一 requestId 重复扣分直接被唯一约束挡下。
   * 余额不足时把账号转欠费（与模型广场同口径）后抛出，由调用方转成 402。
   */
  async reserve(
    userId: string,
    requestId: string,
    cost: ApCost,
    row: ApCallRow,
    source: ApSource,
  ): Promise<number> {
    if (!(cost.points > 0)) return 0;
    try {
      const debit = await this.points.debit(userId, 'SPEND', cost.points, {
        scene: API_PLAZA_USAGE_CODE,
        refType: 'api_call',
        refId: requestId,
        remark: `API 广场 ${row.platform}/${row.operation}（${source}）按次扣费`,
        idempotencyKey: debitKey(requestId),
      });
      return debit.txId;
    } catch (error) {
      if (
        error instanceof BusinessException &&
        error.errorCode.code === ErrorCode.POINTS_INSUFFICIENT.code
      ) {
        await this.prisma.pointAccount
          .update({
            where: { userId },
            data: { status: 'ARREARS', arrearsSince: new Date() },
          })
          .catch(() => undefined);
      }
      throw error;
    }
  }

  /**
   * 收敛一行流水。`settle` 只在调用成功时落用量事件；
   * `refund` 走 CAS（只从 PENDING 翻到 REFUNDED），并发或对账重入都不会二次退款。
   */
  async close(
    id: number,
    patch: {
      settleState: ApSettleState;
      status?: 'SUCCESS' | 'FAILED';
      taskId?: string;
      isPaging?: boolean;
      emptyResult?: boolean;
      itemCount?: number;
      /** 对账回填的真实上游成本（元）；不传则保留调用前的成本快照 */
      costRmb?: number;
      elapsedMs?: number;
      message?: string;
    },
  ): Promise<void> {
    await this.prisma.apiUsageLog
      .updateMany({
        where: { id },
        data: {
          settleState: patch.settleState,
          ...(patch.status ? { status: patch.status } : {}),
          ...(patch.taskId !== undefined
            ? { taskId: patch.taskId.slice(0, 64) }
            : {}),
          ...(patch.isPaging !== undefined ? { isPaging: patch.isPaging } : {}),
          ...(patch.emptyResult !== undefined
            ? { emptyResult: patch.emptyResult }
            : {}),
          ...(patch.itemCount !== undefined
            ? { itemCount: patch.itemCount }
            : {}),
          ...(patch.costRmb !== undefined ? { costRmb: patch.costRmb } : {}),
          ...(patch.elapsedMs !== undefined
            ? { elapsedMs: patch.elapsedMs }
            : {}),
          ...(patch.message !== undefined
            ? { message: patch.message.slice(0, 200) }
            : {}),
        },
      })
      .catch(() => undefined);
  }

  /** 预扣成功后回填流水：pointTxId 是「哪笔积分对应这次调用」的唯一线索。 */
  async attachTx(id: number, txId: number): Promise<void> {
    if (!txId) return;
    await this.prisma.apiUsageLog
      .updateMany({ where: { id }, data: { pointTxId: txId } })
      .catch(() => undefined);
  }

  /** 明确失败：把预扣的积分冲回（同事务内 CAS，重复调用只退一次）。 */
  async refund(id: number, reason: string): Promise<boolean> {
    const row = await this.prisma.apiUsageLog.findUnique({ where: { id } });
    if (!row) return false;
    if (row.settleState !== 'PENDING' && row.settleState !== 'UNKNOWN')
      return false;
    if (!(toAmount(row.pointsCost) > 0)) {
      await this.close(id, {
        settleState: 'REFUNDED',
        status: 'FAILED',
        message: reason,
      });
      return true;
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const flipped = await tx.apiUsageLog.updateMany({
          where: { id, settleState: row.settleState, refundTxId: 0 },
          data: {
            settleState: 'REFUNDED',
            status: 'FAILED',
            message: reason.slice(0, 200),
          },
        });
        if (!flipped.count) throw new Error('已收敛，跳过');
        const refund = await this.points.refundTx(
          tx,
          row.userId,
          toAmount(row.pointsCost),
          {
            scene: API_PLAZA_USAGE_CODE,
            refType: 'api_call',
            refId: row.requestId,
            remark: `API 广场调用失败冲回：${reason}`.slice(0, 190),
          },
        );
        await tx.apiUsageLog.update({
          where: { id },
          data: { refundTxId: refund.txId },
        });
      });
      return true;
    } catch {
      // 并发下别人已收敛：视为已退款，不重复退
      return false;
    }
  }

  /** 上游结果待核实：保留扣分，等对账任务收敛。 */
  async markPending(
    id: number,
    taskId: string,
    message: string,
  ): Promise<void> {
    await this.close(id, {
      settleState: 'PENDING',
      taskId,
      message: message || '上游结算中，稍后自动核对，不会重复扣费',
    });
  }

  /** 对账回填：真实成本落库，状态收敛为 SETTLED。 */
  async markSettled(
    id: number,
    costRmb: number | null,
    message: string,
  ): Promise<void> {
    await this.close(id, {
      settleState: 'SETTLED',
      ...(costRmb !== null ? { costRmb } : {}),
      message,
    });
    await this.prisma.apiUsageLog
      .updateMany({ where: { id }, data: { reconciledAt: new Date() } })
      .catch(() => undefined);
  }

  async bumpAttempts(id: number): Promise<void> {
    await this.prisma.apiUsageLog
      .updateMany({
        where: { id },
        data: { reconcileAttempts: { increment: 1 }, reconciledAt: new Date() },
      })
      .catch(() => undefined);
  }

  async markUnknown(id: number, message: string): Promise<void> {
    await this.close(id, { settleState: 'UNKNOWN', message });
  }

  /** 待对账流水：PENDING / UNKNOWN，限定窗口与批量。 */
  async reconcileRows(days: number, limit: number) {
    return this.prisma.apiUsageLog.findMany({
      where: {
        settleState: { in: ['PENDING', 'UNKNOWN'] },
        status: 'SUCCESS',
        createdAt: { gte: dayStart(Math.max(0, days - 1)) },
      },
      orderBy: { id: 'asc' },
      take: limit,
    });
  }

  async pendingCount(): Promise<number> {
    return this.prisma.apiUsageLog.count({
      where: { settleState: { in: ['PENDING', 'UNKNOWN'] } },
    });
  }

  /** 同一 requestId 是否已落过账（重入保护）。 */
  async findByRequestId(requestId: string) {
    if (!requestId) return null;
    return this.prisma.apiUsageLog.findFirst({
      where: { requestId },
      orderBy: { id: 'desc' },
    });
  }

  // ---------- 闸门计数 ----------

  async todayCalls(userId: string): Promise<number> {
    return this.prisma.apiUsageLog.count({
      where: { userId, createdAt: { gte: dayStart() } },
    });
  }

  async todaySpendRmb(userId: string): Promise<number> {
    const row = await this.prisma.apiUsageLog.aggregate({
      where: {
        userId,
        createdAt: { gte: dayStart() },
        settleState: { in: ['SETTLED', 'PENDING'] },
      },
      _sum: { priceRmb: true },
    });
    return toAmount(row._sum.priceRmb);
  }

  /** 对外 Key 维度日调用数（含失败，防刷）——与模型广场同一口径的闸门。 */
  async todayCallsByKey(apiKeyId: number): Promise<number> {
    return this.prisma.apiUsageLog.count({
      where: { apiKeyId, createdAt: { gte: dayStart() } },
    });
  }

  /** 对外 Key 维度累计消耗积分，供 `api_keys.pointsQuota` 闸门使用。 */
  async pointsUsedByKey(apiKeyId: number): Promise<number> {
    const row = await this.prisma.apiUsageLog.aggregate({
      where: { apiKeyId, settleState: { in: ['SETTLED', 'PENDING'] } },
      _sum: { pointsCost: true },
    });
    return toAmount(row._sum.pointsCost);
  }

  async touchKey(apiKeyId: number): Promise<void> {
    await this.prisma.apiKey
      .updateMany({
        where: { id: apiKeyId },
        data: { callCount: { increment: 1 }, lastUsedAt: new Date() },
      })
      .catch(() => undefined);
  }

  // ---------- 查询视图 ----------

  private async nameMap(
    rows: { catalogId: number | null }[],
  ): Promise<Map<number, string>> {
    const ids = Array.from(
      new Set(rows.map((row) => row.catalogId ?? 0).filter((id) => id > 0)),
    );
    if (!ids.length) return new Map();
    const list = await this.prisma.apiCatalog.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, platform: true, operation: true },
    });
    return new Map(
      list.map((row) => [
        row.id,
        row.name || `${row.platform}/${row.operation}`,
      ]),
    );
  }

  private logView(
    row: {
      id: number;
      catalogId: number | null;
      provider: string;
      platform: string;
      operation: string;
      source: string;
      path: string;
      requestId: string;
      taskId: string;
      isPaging: boolean;
      emptyResult: boolean;
      itemCount: number;
      priceRmb: unknown;
      costRmb: unknown;
      pointsCost: unknown;
      settleState: string;
      status: string;
      message: string;
      elapsedMs: number;
      createdAt: Date;
    },
    names: Map<number, string>,
  ) {
    return {
      id: row.id,
      platform: row.platform,
      platformLabel:
        AP_PLATFORM_LABELS[row.platform as ApPlatform] || row.platform,
      operation: row.operation,
      operationLabel:
        AP_OPERATION_LABELS[row.operation as ApOperation] || row.operation,
      name:
        (row.catalogId && names.get(row.catalogId)) ||
        `${row.platform}/${row.operation}`,
      provider: row.provider,
      source:
        row.source === 'API' || row.source === 'DSH' ? row.source : 'IN_APP',
      path: row.path,
      requestId: row.requestId,
      taskId: row.taskId,
      isPaging: row.isPaging,
      emptyResult: row.emptyResult,
      itemCount: row.itemCount,
      priceRmb: toAmount(row.priceRmb),
      costRmb: toAmount(row.costRmb),
      pointsCost: toAmount(row.pointsCost),
      settleState: row.settleState,
      status: row.status === 'FAILED' ? 'FAILED' : 'SUCCESS',
      message: row.message,
      elapsedMs: row.elapsedMs,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private rangeWhere(query: { from: string; to: string }) {
    const gte = query.from ? new Date(query.from) : null;
    const lte = query.to ? new Date(query.to) : null;
    const where: Record<string, unknown> = {};
    if (gte && !Number.isNaN(gte.getTime())) where.gte = gte;
    if (lte && !Number.isNaN(lte.getTime())) {
      const end = new Date(lte);
      end.setHours(23, 59, 59, 999);
      where.lte = end;
    }
    return Object.keys(where).length ? where : undefined;
  }

  private filterWhere(query: {
    source: string;
    platform: string;
    operation: string;
    settleState: string;
    from: string;
    to: string;
    userId?: string;
  }) {
    const range = this.rangeWhere(query);
    return {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.source && query.source !== 'ALL'
        ? { source: query.source }
        : {}),
      ...(query.platform && query.platform !== 'ALL'
        ? { platform: query.platform }
        : {}),
      ...(query.operation && query.operation !== 'ALL'
        ? { operation: query.operation }
        : {}),
      ...(query.settleState && query.settleState !== 'ALL'
        ? { settleState: query.settleState }
        : {}),
      ...(range ? { createdAt: range } : {}),
    };
  }

  /** 聚合：次数、金额、待核销、按接口/来源/日期分桶。 */
  private async aggregate(where: Record<string, unknown>) {
    const rows = await this.prisma.apiUsageLog.findMany({
      where,
      select: {
        catalogId: true,
        platform: true,
        operation: true,
        source: true,
        priceRmb: true,
        costRmb: true,
        pointsCost: true,
        status: true,
        settleState: true,
        isPaging: true,
        emptyResult: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
      take: SUMMARY_ROW_CAP,
    });
    const byInterface = new Map<
      string,
      {
        key: string;
        platform: string;
        operation: string;
        calls: number;
        pointsCost: number;
        rmbCost: number;
        costRmb: number;
      }
    >();
    const bySource = new Map<
      string,
      { source: string; calls: number; pointsCost: number }
    >();
    const daily = new Map<
      string,
      { date: string; calls: number; pointsCost: number; rmbCost: number }
    >();
    let pointsCost = 0;
    let rmbCost = 0;
    let costRmb = 0;
    let successCalls = 0;
    let pagingCalls = 0;
    let emptyCalls = 0;
    let pendingCalls = 0;
    for (const row of rows) {
      const charged =
        row.settleState === 'SETTLED' || row.settleState === 'PENDING';
      pointsCost += charged ? toAmount(row.pointsCost) : 0;
      rmbCost += charged ? toAmount(row.priceRmb) : 0;
      costRmb += row.status === 'SUCCESS' ? toAmount(row.costRmb) : 0;
      if (row.status === 'SUCCESS') successCalls += 1;
      if (row.isPaging) pagingCalls += 1;
      if (row.emptyResult) emptyCalls += 1;
      if (row.settleState === 'PENDING' || row.settleState === 'UNKNOWN')
        pendingCalls += 1;
      const key = `${row.platform}/${row.operation}`;
      const iface = byInterface.get(key) ?? {
        key,
        platform: row.platform,
        operation: row.operation,
        calls: 0,
        pointsCost: 0,
        rmbCost: 0,
        costRmb: 0,
      };
      iface.calls += 1;
      iface.pointsCost += charged ? toAmount(row.pointsCost) : 0;
      iface.rmbCost += charged ? toAmount(row.priceRmb) : 0;
      iface.costRmb += row.status === 'SUCCESS' ? toAmount(row.costRmb) : 0;
      byInterface.set(key, iface);
      const src = bySource.get(row.source) ?? {
        source: row.source,
        calls: 0,
        pointsCost: 0,
      };
      src.calls += 1;
      src.pointsCost += charged ? toAmount(row.pointsCost) : 0;
      bySource.set(row.source, src);
      const date = dateKey(row.createdAt);
      const day = daily.get(date) ?? {
        date,
        calls: 0,
        pointsCost: 0,
        rmbCost: 0,
      };
      day.calls += 1;
      day.pointsCost += charged ? toAmount(row.pointsCost) : 0;
      day.rmbCost += charged ? toAmount(row.priceRmb) : 0;
      daily.set(date, day);
    }
    return {
      calls: rows.length,
      successCalls,
      pagingCalls,
      emptyCalls,
      pendingCalls,
      pointsCost: toAmount(Number(pointsCost.toFixed(4))),
      rmbCost: Number(rmbCost.toFixed(6)),
      costRmb: Number(costRmb.toFixed(6)),
      grossRmb: Number((rmbCost - costRmb).toFixed(6)),
      byInterface: Array.from(byInterface.values())
        .sort((a, b) => b.calls - a.calls)
        .map((row) => ({
          ...row,
          pointsCost: Number(row.pointsCost.toFixed(4)),
          rmbCost: Number(row.rmbCost.toFixed(6)),
          costRmb: Number(row.costRmb.toFixed(6)),
        })),
      bySource: Array.from(bySource.values()).map((row) => ({
        ...row,
        pointsCost: Number(row.pointsCost.toFixed(4)),
      })),
      daily: Array.from(daily.values())
        .sort((a, b) => (a.date < b.date ? -1 : 1))
        .map((row) => ({
          ...row,
          pointsCost: Number(row.pointsCost.toFixed(4)),
          rmbCost: Number(row.rmbCost.toFixed(6)),
        })),
    };
  }

  async userList(
    userId: string,
    query: {
      page: number;
      pageSize: number;
      source: string;
      platform: string;
      operation: string;
      settleState: string;
      from: string;
      to: string;
    },
  ) {
    const { page, pageSize, offset } = pageParam(query.page, query.pageSize);
    const where = this.filterWhere({ ...query, userId });
    const [rows, total, summary] = await Promise.all([
      this.prisma.apiUsageLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: offset,
        take: pageSize,
      }),
      this.prisma.apiUsageLog.count({ where }),
      this.aggregate(where),
    ]);
    const names = await this.nameMap(rows);
    return {
      ...pageOf(
        rows.map((row) => this.logView(row, names)),
        total,
        page,
        pageSize,
      ),
      summary,
    };
  }

  async userSummary(userId: string, days: number) {
    const since = dayStart(Math.max(0, days - 1));
    return this.aggregate({ userId, createdAt: { gte: since } });
  }

  async adminList(query: {
    page: number;
    pageSize: number;
    source: string;
    platform: string;
    operation: string;
    settleState: string;
    from: string;
    to: string;
    userId: string;
  }) {
    const { page, pageSize, offset } = pageParam(query.page, query.pageSize);
    const where = this.filterWhere({
      ...query,
      userId: query.userId || undefined,
    });
    const [rows, total, summary] = await Promise.all([
      this.prisma.apiUsageLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: offset,
        take: pageSize,
      }),
      this.prisma.apiUsageLog.count({ where }),
      this.aggregate(where),
    ]);
    const names = await this.nameMap(rows);
    const userIds = Array.from(new Set(rows.map((row) => row.userId)));
    const numeric = userIds
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    const accounts = numeric.length
      ? await this.prisma.account.findMany({
          where: { id: { in: numeric } },
          select: { id: true, username: true },
        })
      : [];
    const userNames = new Map(
      accounts.map((account) => [String(account.id), account.username]),
    );
    return {
      ...pageOf(
        rows.map((row) => ({
          ...this.logView(row, names),
          userId: row.userId,
          userName: userNames.get(row.userId) || row.userId,
        })),
        total,
        page,
        pageSize,
      ),
      summary,
    };
  }

  async adminSummary(days: number) {
    const since = dayStart(Math.max(0, days - 1));
    return this.aggregate({ createdAt: { gte: since } });
  }

  /** 我的近 7 天按接口聚合（目录卡片显示用）。 */
  async myUsageByInterface(userId: string, days = 7) {
    const since = dayStart(Math.max(0, days - 1));
    const rows = await this.prisma.apiUsageLog.findMany({
      where: { userId, createdAt: { gte: since } },
      select: {
        catalogId: true,
        pointsCost: true,
        priceRmb: true,
        settleState: true,
        status: true,
      },
    });
    const map = new Map<
      number,
      { calls: number; pointsCost: number; rmbCost: number }
    >();
    for (const row of rows) {
      const id = row.catalogId ?? 0;
      const charged =
        row.settleState === 'SETTLED' || row.settleState === 'PENDING';
      const item = map.get(id) ?? { calls: 0, pointsCost: 0, rmbCost: 0 };
      item.calls += 1;
      item.pointsCost += charged ? toAmount(row.pointsCost) : 0;
      item.rmbCost += charged ? toAmount(row.priceRmb) : 0;
      map.set(id, item);
    }
    return map;
  }

  /** 管理端按接口聚合近 N 天调用（目录表格一次取齐，不逐行查）。 */
  async adminUsageByInterface(ids: number[], days = 7) {
    const unique = Array.from(new Set(ids.filter((id) => id > 0)));
    const map = new Map<
      number,
      { calls: number; pointsCost: number; rmbCost: number }
    >();
    if (!unique.length) return map;
    const rows = await this.prisma.apiUsageLog.findMany({
      where: {
        catalogId: { in: unique },
        createdAt: { gte: dayStart(Math.max(0, days - 1)) },
      },
      select: {
        catalogId: true,
        pointsCost: true,
        priceRmb: true,
        settleState: true,
      },
    });
    for (const row of rows) {
      const id = row.catalogId ?? 0;
      const charged =
        row.settleState === 'SETTLED' || row.settleState === 'PENDING';
      const item = map.get(id) ?? { calls: 0, pointsCost: 0, rmbCost: 0 };
      item.calls += 1;
      item.pointsCost += charged ? toAmount(row.pointsCost) : 0;
      item.rmbCost += charged ? toAmount(row.priceRmb) : 0;
      map.set(id, item);
    }
    return map;
  }

  /** 同步一条用量事件，让既有「AI 用量」页与积分账本口径不断裂（与模型广场同法）。 */
  async writeUsageEvent(input: {
    userId: string;
    row: ApCallRow;
    source: ApSource;
    requestId: string;
    points: number;
    txId: number;
    billed: number;
    remark?: string;
  }): Promise<void> {
    await this.prisma.usageEvent
      .create({
        data: {
          userId: input.userId,
          code: API_PLAZA_USAGE_CODE,
          quantityAmount: 1,
          occurredAt: new Date(),
          billed: input.billed,
          billTxId: input.txId,
          remark: (
            input.remark ||
            `API 广场 ${input.row.platform}/${input.row.operation}（${input.source}）`
          ).slice(0, 190),
          module: 'api_plaza',
          operation: input.source === 'IN_APP' ? 'trial' : 'open-api',
          model: text(`${input.row.platform}/${input.row.operation}`).slice(
            0,
            128,
          ),
          pointsAmount: input.points,
        },
      })
      .catch(() => undefined);
  }
}
