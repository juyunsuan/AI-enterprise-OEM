import type { PrismaService } from '../prisma/prisma.service';
import { API_PLAZA_POLICY_KEY } from './api-plaza.pricing';

/**
 * API 广场平台策略（存 system_settings，管理员在后台改，即时生效）。
 *
 * 帽子分层：单 Key 日调用数与积分额度沿用 `api_keys` 上的既有字段，
 * 本策略只管「用户 × 自然日」这一层的消费与次数上限，以及 AWBotDSH 积分通道开关。
 */
export type ApPolicy = {
  /** 单用户每日接口消费上限（元）；0 = 不限 */
  dailyBudgetRmb: number;
  /** 单用户每日调用次数上限；0 = 不限（与 Key 日限额取更严者） */
  perUserDailyCalls: number;
  /** 是否允许 AWBotDSH 走平台积分通道 */
  allowDshPointsChannel: boolean;
  /** 对账窗口天数：只核这段时间内的 PENDING */
  reconcileDays: number;
  /** 对账单轮最多处理条数 */
  reconcileBatch: number;
};

export const DEFAULT_AP_POLICY: ApPolicy = {
  dailyBudgetRmb: 200,
  perUserDailyCalls: 2000,
  allowDshPointsChannel: true,
  reconcileDays: 7,
  reconcileBatch: 100,
};

function num(
  source: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = Number(source[key]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function int(
  source: Record<string, unknown>,
  key: string,
  fallback: number,
  max: number,
): number {
  const value = Math.floor(num(source, key, fallback));
  return value > max ? max : value;
}

export async function readApPolicy(prisma: PrismaService): Promise<ApPolicy> {
  const row = await prisma.systemSetting.findUnique({
    where: { key: API_PLAZA_POLICY_KEY },
  });
  if (!row?.value) return { ...DEFAULT_AP_POLICY };
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(row.value) as Record<string, unknown>;
  } catch {
    return { ...DEFAULT_AP_POLICY };
  }
  return {
    dailyBudgetRmb: num(
      raw,
      'dailyBudgetRmb',
      DEFAULT_AP_POLICY.dailyBudgetRmb,
    ),
    perUserDailyCalls: int(
      raw,
      'perUserDailyCalls',
      DEFAULT_AP_POLICY.perUserDailyCalls,
      1000000,
    ),
    allowDshPointsChannel:
      typeof raw.allowDshPointsChannel === 'boolean'
        ? raw.allowDshPointsChannel
        : DEFAULT_AP_POLICY.allowDshPointsChannel,
    reconcileDays: int(
      raw,
      'reconcileDays',
      DEFAULT_AP_POLICY.reconcileDays,
      90,
    ),
    reconcileBatch: int(
      raw,
      'reconcileBatch',
      DEFAULT_AP_POLICY.reconcileBatch,
      500,
    ),
  };
}

export type ApPolicyPatch = Partial<Record<keyof ApPolicy, unknown>>;

export async function saveApPolicy(
  prisma: PrismaService,
  patch: ApPolicyPatch,
): Promise<ApPolicy> {
  const current = await readApPolicy(prisma);
  const next: ApPolicy = {
    dailyBudgetRmb:
      patch.dailyBudgetRmb === undefined
        ? current.dailyBudgetRmb
        : num(patch, 'dailyBudgetRmb', current.dailyBudgetRmb),
    perUserDailyCalls:
      patch.perUserDailyCalls === undefined
        ? current.perUserDailyCalls
        : int(patch, 'perUserDailyCalls', current.perUserDailyCalls, 1000000),
    allowDshPointsChannel:
      typeof patch.allowDshPointsChannel === 'boolean'
        ? patch.allowDshPointsChannel
        : current.allowDshPointsChannel,
    reconcileDays:
      patch.reconcileDays === undefined
        ? current.reconcileDays
        : int(patch, 'reconcileDays', current.reconcileDays, 90) ||
          current.reconcileDays,
    reconcileBatch:
      patch.reconcileBatch === undefined
        ? current.reconcileBatch
        : int(patch, 'reconcileBatch', current.reconcileBatch, 500) ||
          current.reconcileBatch,
  };
  await prisma.systemSetting.upsert({
    where: { key: API_PLAZA_POLICY_KEY },
    create: { key: API_PLAZA_POLICY_KEY, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

/** 策略里带来源说明的文案（管理端展示，避免「0」被读成「禁止」）。 */
export function policyNote(policy: ApPolicy): string {
  const budget =
    policy.dailyBudgetRmb > 0
      ? `每日消费上限 ${policy.dailyBudgetRmb} 元`
      : '每日消费不限额';
  const calls =
    policy.perUserDailyCalls > 0
      ? `每日调用上限 ${policy.perUserDailyCalls} 次`
      : '每日调用不限次数';
  return `${budget}；${calls}`;
}
