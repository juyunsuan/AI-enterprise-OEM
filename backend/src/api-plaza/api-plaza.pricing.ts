/**
 * API 广场计价纯函数（无 IO，便于单测）。
 *
 * 口径：
 * - 一期接口全部按次（`billingUnit = call`），上游每次成功查询计一次，
 *   空结果与游标续页各算一次，平台照抄同一口径，不做「翻页免费」的善意误读。
 * - **售价**由平台管理员自设（元 / 次），是唯一扣分依据；
 *   **上游成本**（AWcoin / 元）只用于毛利与对账，永不参与扣分公式——
 *   上游价格数字未登录不可取，只能管理员手填，再由调用日志的真实 `fee` 回填校准。
 * - 积分一律按系统汇率换算（1 元 = rate 积分），与模型广场同一口径，用户不可单独定价。
 */

/** 积分账本科目：用量事件与流水 scene 都用它。 */
export const API_PLAZA_USAGE_CODE = 'api_plaza';
/** 后台策略在 system_settings 里的键。 */
export const API_PLAZA_POLICY_KEY = 'api_plaza_policy';
/** 积分账本最小单元，与 PointsService 的 4 位精度一致。 */
export const LEDGER_MIN_POINTS = 0.0001;
/** 真实成本与配置成本价的偏差告警阈值。 */
export const COST_DRIFT_RATIO = 0.2;

export type ApBillingUnit = 'call' | 'image' | 'second' | 'token';

/** 目录行里与计价有关的字段（Decimal 与 number 都可能进来）。 */
export type ApCostRow = {
  billingUnit?: string | null;
  priceRmb?: unknown;
  minimumRmb?: unknown;
  costRmb?: unknown;
  costAwcoin?: unknown;
};

export type ApCost = {
  /** 计费数量：一期恒为 1（一次调用一次费） */
  quantity: number;
  /** 本次售价（元） */
  rmb: number;
  /** 本次应扣积分 */
  points: number;
  /** 上游成本（元），仅展示与对账 */
  costRmb: number;
  /** 上游成本（AWcoin），仅展示与对账 */
  costAwcoin: number;
  /** 预估毛利（元），可为负 */
  marginRmb: number;
};

/** Decimal / number / string → 非负有限数。 */
export function toAmount(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function round4(value: number): number {
  return Number(value.toFixed(4));
}

export function round6(value: number): number {
  return Number(value.toFixed(6));
}

/**
 * 积分账本取整：四舍五入到 4 位；精确值 > 0 但舍入后为 0 时兜到最小账本单元。
 * 上游成本是实打实发生的，不能因为单次调用便宜就整体免费。
 */
export function ledgerPoints(exact: number): number {
  if (!(exact > 0)) return 0;
  const rounded = Number(exact.toFixed(4));
  return rounded > 0 ? rounded : LEDGER_MIN_POINTS;
}

/** 计费单位归一：历史/异常行按 call 兜底（本广场就是按次卖的）。 */
export function billingUnitOf(
  row: ApCostRow & { billingUnit?: string | null },
): ApBillingUnit {
  const unit = String(row.billingUnit || '')
    .trim()
    .toLowerCase();
  return unit === 'call' ||
    unit === 'image' ||
    unit === 'second' ||
    unit === 'token'
    ? unit
    : 'call';
}

/**
 * 一次调用的成本视图。
 * @param row 目录行（售价与成本快照来源）
 * @param rate 1 元人民币 = rate 积分
 * @param quantity 计费数量，一期恒为 1
 */
export function computeApCost(
  row: ApCostRow,
  rate: number,
  quantity = 1,
): ApCost {
  const count = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
  const unit = toAmount(row.priceRmb);
  const minimum = toAmount(row.minimumRmb);
  const rmb = round6(Math.max(unit * count, minimum));
  const costRmb = round6(toAmount(row.costRmb) * count);
  const costAwcoin = round4(toAmount(row.costAwcoin) * count);
  return {
    quantity: count,
    rmb,
    points: ledgerPoints(rmb * toAmount(rate)),
    costRmb,
    costAwcoin,
    marginRmb: round6(rmb - costRmb),
  };
}

/** 上游金额一律是精确十进制字符串（非 JSON 数值）；解析失败返回 null，绝不猜 0。 */
export function parseDecimal(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** 上游调用记录的结算态（GET /v1/logs/{id} 的 data.fee_state）。 */
export type UpstreamFeeState =
  'pending' | 'reserved' | 'settled' | 'released' | 'unknown';

const FEE_STATES: UpstreamFeeState[] = [
  'pending',
  'reserved',
  'settled',
  'released',
  'unknown',
];

export type UpstreamFee = {
  /** 真实成本（元），拿不到时 null */
  amount: number | null;
  currency: string;
  state: UpstreamFeeState;
  /** 上游记录状态：succeeded / failed / unknown 等 */
  status: string;
};

/**
 * 从上游响应里取成本事实。对账只看 `fee` 与 `fee_state`，
 * 上游明确 released/failed 才允许把已扣的用户积分冲回。
 */
/** 只认字符串字段：上游异常返回对象时不落到 Object 默认 toString。 */
function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function feeOf(parsed: unknown): UpstreamFee {
  const data = (parsed as { data?: Record<string, unknown> } | null)?.data;
  const bag = (data || parsed || {}) as Record<string, unknown>;
  const fee = (bag.fee || {}) as Record<string, unknown>;
  const rawState = str(bag.fee_state).trim().toLowerCase();
  return {
    amount: parseDecimal(fee.amount),
    currency: str(fee.currency).trim().toUpperCase(),
    state: FEE_STATES.includes(rawState as UpstreamFeeState)
      ? (rawState as UpstreamFeeState)
      : 'unknown',
    status: str(bag.status).trim().toLowerCase(),
  };
}

/** 响应头里的 `X-UniAPI-Accounting: pending`：上游预占未结算，不代表本次免费。 */
export function isAccountingPending(
  header: string | null | undefined,
): boolean {
  return (
    String(header || '')
      .trim()
      .toLowerCase() === 'pending'
  );
}

/**
 * 成本漂移判定：真实 fee 中位数与目录里填的成本价偏差超过阈值时提示管理员校准。
 * 样本不足（< minSamples）不报警，避免一次异常调用改价。
 */
export function costDrift(
  medianCostRmb: number,
  configuredCostRmb: number,
  samples: number,
  minSamples = 5,
): boolean {
  if (samples < minSamples) return false;
  if (!(medianCostRmb > 0)) return false;
  if (!(configuredCostRmb > 0)) return true;
  const ratio = Math.abs(medianCostRmb - configuredCostRmb) / medianCostRmb;
  return ratio > COST_DRIFT_RATIO;
}

/** 中位数（用于把一批真实成本收敛成一个代表值）。 */
export function median(values: number[]): number {
  const sorted = values
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
