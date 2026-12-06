import type { PrismaService } from '../prisma/prisma.service';
import type { CurrentUser } from '../auth/current-user';
import type { PointsService } from '../points/points.service';
import type { PointsSettingsService } from '../points/points-settings.service';
import type { ModelUpstreamService } from '../model-plaza/upstream.service';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { resolveSiteUrl } from '../common/site-url';
import { text } from '../common/api';
import { ApiCatalogService } from './catalog.service';
import { ApiCallService } from './call.service';
import { ApiReconcileService } from './reconcile.service';
import { ApiUsageService } from './usage.service';
import {
  readApPolicy,
  saveApPolicy,
  type ApPolicyPatch,
} from './api-plaza.policy';
import type { TrialInput } from './api-plaza.matrix';

type TrialBody = {
  interfaceId: number;
  keyword?: string;
  id?: string;
  url?: string;
  parentId?: string;
  commentId?: string;
  type?: string;
  cursor?: string;
  includeVideoUrl?: boolean;
};

function trialInput(body: TrialBody): TrialInput {
  return {
    keyword: text(body.keyword),
    id: text(body.id),
    url: text(body.url),
    parentId: text(body.parentId),
    commentId: text(body.commentId),
    type: text(body.type),
    cursor: text(body.cursor),
    includeVideoUrl: body.includeVideoUrl === true,
  };
}

function dayStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** API 广场契约处理器：Ap_ 用户侧 / AdminAp_ 管理端，由 moduleHandlers 按 operationId 映射。 */
export class ApiPlazaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogSvc: ApiCatalogService,
    private readonly callSvc: ApiCallService,
    private readonly usageSvc: ApiUsageService,
    private readonly reconcileSvc: ApiReconcileService,
    private readonly upstreamSvc: ModelUpstreamService,
    private readonly points: PointsService,
    private readonly settings: PointsSettingsService,
    private readonly requireAdmin: (user: CurrentUser) => void,
    /** 板块开关：与站内菜单同口径，关掉后已签发的 Key 也一并拒 */
    private readonly isOpen: (code: string, userId: string) => Promise<boolean>,
  ) {}

  // ---------- 用户侧 ----------

  async catalog(
    user: CurrentUser,
    query: { platform: string; operation: string; keyword: string },
  ) {
    const enabled = await this.isOpen('api-plaza', user.userId);
    return this.catalogSvc.userCatalog(user, query, { enabled });
  }

  detail(user: CurrentUser, id: string) {
    return this.catalogSvc.detail(user, Number(id));
  }

  /** 站内试用：按次扣分并落一行流水（source=IN_APP）。 */
  async trial(user: CurrentUser, body: TrialBody) {
    const enabled = await this.isOpen('api-plaza', user.userId);
    if (!enabled) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        'API 广场已被管理员关闭',
      );
    }
    const id = Number(body.interfaceId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请选择要调用的接口');
    }
    const row = await this.prisma.apiCatalog.findUnique({ where: { id } });
    if (!row || !row.enabled) {
      throw new BusinessException(
        ErrorCode.NOT_FOUND,
        '该接口未上架，暂不可调用',
      );
    }
    const outcome = await this.callSvc.invoke(row, trialInput(body), {
      userId: user.userId,
      source: 'IN_APP',
    });
    const summary = await this.points.summary(user.userId);
    const data =
      (outcome.parsed as { data?: unknown } | null)?.data ?? outcome.parsed;
    return {
      data,
      requestId: outcome.requestId,
      taskId: outcome.taskId,
      nextCursor: outcome.nextCursor,
      itemCount: outcome.itemCount,
      emptyResult: outcome.emptyResult,
      pointsCost: outcome.pointsCost,
      rmbCost: outcome.rmbCost,
      settleState: outcome.settleState,
      elapsedMs: outcome.elapsedMs,
      balance: summary.balance,
      message: outcome.message,
    };
  }

  usage(
    user: CurrentUser,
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
    return this.usageSvc.userList(user.userId, query);
  }

  usageSummary(user: CurrentUser, query: { days: number }) {
    return this.usageSvc.userSummary(user.userId, query.days);
  }

  /** 接入信息：对外 baseURL + 接口前缀 + 我的 Key 掩码 + 当日调用数（不返回任何明文）。 */
  async connection(user: CurrentUser) {
    const [siteUrl, settingsView, keys] = await Promise.all([
      resolveSiteUrl(this.prisma),
      this.settings.view(),
      this.prisma.apiKey.findMany({
        where: { userId: user.userId, status: 'ACTIVE' },
        orderBy: { id: 'desc' },
      }),
    ]);
    const ids = keys.map((key) => key.id);
    const counts = ids.length
      ? await this.prisma.apiUsageLog.groupBy({
          by: ['apiKeyId'],
          where: { apiKeyId: { in: ids }, createdAt: { gte: dayStart() } },
          _count: { _all: true },
        })
      : [];
    const todayOf = (id: number) =>
      counts.find((row) => row.apiKeyId === id)?._count._all ?? 0;
    const dailyLimit = Number(process.env.API_PLAZA_DAILY_LIMIT || 2000);
    return {
      baseUrl: siteUrl ? `${siteUrl}/v1` : '/v1',
      mediaPath: '/v1/media',
      mcpPath: '/api/v1/mcp',
      rate: settingsView.rate,
      dailyLimit:
        Number.isFinite(dailyLimit) && dailyLimit > 0
          ? Math.floor(dailyLimit)
          : 2000,
      keys: keys.map((key) => ({
        id: key.id,
        name: key.name || `API Key #${key.id}`,
        masked: key.masked,
        rateLimitDay: key.rateLimitDay,
        callCount: key.callCount,
        todayCalls: todayOf(key.id),
        lastUsedAt: key.lastUsedAt ? key.lastUsedAt.toISOString() : null,
        createdAt: key.createdAt.toISOString(),
      })),
      awcoinNote:
        '不想消耗平台积分时，可在客户端把默认通道改成「AWcoin 直连」：用你自己的 AIPDD Key 直接调上游，费用由上游按 AWcoin 结算，平台不经手、不抽成。',
    };
  }

  // ---------- 管理端 ----------

  overview(user: CurrentUser) {
    this.requireAdmin(user);
    return this.catalogSvc.overview();
  }

  listCatalog(
    user: CurrentUser,
    query: {
      page: number;
      pageSize: number;
      keyword: string;
      platform: string;
      operation: string;
      enabled: string;
    },
  ) {
    this.requireAdmin(user);
    return this.catalogSvc.adminList(query);
  }

  saveCatalog(user: CurrentUser, body: Record<string, unknown>) {
    this.requireAdmin(user);
    return this.catalogSvc.save(user.userId, body);
  }

  batchPrice(
    user: CurrentUser,
    body: {
      priceRmb?: number;
      costAwcoin?: number;
      costRmb?: number;
      freeCallsDaily?: number;
      platforms: string[];
      operations: string[];
      enabled?: boolean;
    },
  ) {
    this.requireAdmin(user);
    return this.catalogSvc.batchPrice({
      ...body,
      platforms: Array.isArray(body.platforms) ? body.platforms : [],
      operations: Array.isArray(body.operations) ? body.operations : [],
    });
  }

  toggleCatalog(user: CurrentUser, id: string, body: { enabled: boolean }) {
    this.requireAdmin(user);
    return this.catalogSvc.toggle(
      user.userId,
      Number(id),
      Boolean(body.enabled),
    );
  }

  removeCatalog(user: CurrentUser, id: string) {
    this.requireAdmin(user);
    return this.catalogSvc.remove(user.userId, Number(id));
  }

  seed(user: CurrentUser) {
    this.requireAdmin(user);
    return this.catalogSvc.seed();
  }

  upstreams(user: CurrentUser) {
    this.requireAdmin(user);
    return this.catalogSvc.upstreams();
  }

  async policy(user: CurrentUser) {
    this.requireAdmin(user);
    return readApPolicy(this.prisma);
  }

  savePolicy(user: CurrentUser, body: ApPolicyPatch) {
    this.requireAdmin(user);
    return saveApPolicy(this.prisma, body);
  }

  usageList(
    user: CurrentUser,
    query: {
      page: number;
      pageSize: number;
      source: string;
      platform: string;
      operation: string;
      settleState: string;
      from: string;
      to: string;
      userId: string;
    },
  ) {
    this.requireAdmin(user);
    return this.usageSvc.adminList(query);
  }

  /** 手动跑一轮对账（自动任务是同一个入口，管理员可随时催一次）。 */
  reconcile(user: CurrentUser) {
    this.requireAdmin(user);
    return this.reconcileSvc.runOnce();
  }
}

/** 对账周期（秒）：默认 5 分钟，进程内串行，幂等可重入。 */
export const RECONCILE_INTERVAL_MS =
  Math.max(30, Number(process.env.API_PLAZA_RECONCILE_SECONDS || 300)) * 1000;
