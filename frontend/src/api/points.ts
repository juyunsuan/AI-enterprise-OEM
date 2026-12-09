import { apiEnvelope, z } from "@enterprise/contracts";
import { http, type HttpOptions } from "./http";

/**
 * 积分与充值：开源版本地接口（未纳入 contracts 生成表），与 platformApi 同模式，
 * 底层 http() + 轻量 zod 描述信封 data。
 */

export interface RechargeTier {
  cents: number;
  bonusPercent: number;
}

export type PaymentCurrency = "CNY" | "USD";

export interface CurrencyOption {
  code: PaymentCurrency;
  symbol: string;
  channel: "WECHAT" | "STRIPE";
  rate: number;
  minCents: number;
  tiers: RechargeTier[];
  available: boolean;
}

export interface RefundPolicy {
  enabled: boolean;
  windowDays: number;
  maxPercent: number;
  minCents: number;
  needReview: boolean;
}

export interface RefundOrderRow {
  refundNo: string;
  orderNo: string;
  userId: string;
  channel: string;
  currency: string;
  amountMinor: number;
  pointsAmount: number;
  bonusPointsAmount: number;
  status: string;
  reason: string;
  providerRefundId: string;
  providerStatus: string;
  pointsSettledAt?: string | null;
  failReason: string;
  createdAt: string;
  refundedAt?: string | null;
  username?: string;
  reviewedBy?: string;
  reviewedAt?: string | null;
}

export interface ReconciliationRow {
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
}

export interface ReconciliationResult {
  from: string;
  to: string;
  totals: Array<{
    currency: string;
    paidAmountMinor: number;
    refundedAmountMinor: number;
    netAmountMinor: number;
    pointsIssued: number;
    pointsRefunded: number;
  }>;
  rows: ReconciliationRow[];
  pending: { orders: number; refunds: number };
  anomalies: Array<{
    type: string;
    orderNo: string;
    channel: string;
    currency: string;
    message: string;
    createdAt?: string;
  }>;
}

export interface PointsSettings {
  currency: PaymentCurrency;
  rate: number;
  rateUsd: number;
  rechargeMinCents: number;
  rechargeMinCentsUsd: number;
  rechargeTiers: RechargeTier[];
  rechargeTiersUsd: RechargeTier[];
  rechargePendingLimit: number;
  signupBonus: number;
  inviteRewardSignup: number;
  inviteRechargePercent: number;
  inviteRechargeCap: number;
  inviteDailyCount: number;
  rewardDailyCap: number;
  transferEnabled: boolean;
  transferMin: number;
  transferDailyCount: number;
  transferDailyPoints: number;
  transferFeePercent: number;
  arrearsGraceDays: number;
  wechatConfigured: boolean;
  wechatEnabled: boolean;
  wechatNotifyUrl: string;
  wechatRefundNotifyUrl: string;
  wechatAppId: string;
  wechatMchId: string;
  stripeConfigured: boolean;
  stripeEnabled: boolean;
  stripeMode: string;
  stripePublishableKey: string;
  stripeSuccessUrl: string;
  stripeCancelUrl: string;
  stripePromotionCodes: boolean;
  refundEnabled: boolean;
  refundWindowDays: number;
  refundMaxPercent: number;
  refundMinCents: number;
  refundNeedReview: boolean;
  refundAllowNegative: boolean;
}

export interface PricingRow {
  code: string;
  mode: string;
  unit: string;
  unitPriceAmount: number;
  freeQuotaAmount: number;
  minChargeAmount: number;
  enabled: boolean;
}

export interface PointsAccountRow {
  userId: string;
  username: string;
  inviteCode: string;
  balance: number;
  totalRecharge: number;
  totalEarn: number;
  totalSpend: number;
  status: string;
}

export interface PointTxRow {
  id: number;
  type: string;
  scene: string;
  amount: number;
  balanceAmount: number;
  counterparty: string;
  refType: string;
  refId: string;
  remark: string;
  createdAt: string;
}

export interface RechargeOrderRow {
  orderNo: string;
  userId: string;
  username: string;
  currency: string;
  channel: string;
  amountCents: number;
  pointsAmount: number;
  bonusPointsAmount: number;
  status: string;
  transactionId: string;
  providerRef?: string;
  refundStatus: string;
  refundedAmountMinor: number;
  createdAt: string;
  paidAt?: string | null;
}

export interface PageData<T> {
  total: number;
  page: number;
  size: number;
  list: T[];
}

export interface UsageEventRow {
  id: number;
  userId: string;
  code: string;
  quantityAmount: number;
  billed: boolean;
  occurredAt: string;
  remark: string;
  module: string;
  operation: string;
  model: string;
  tokenInAmount: number;
  tokenOutAmount: number;
  pointsAmount: number;
}

/** 统一 AI 用量事实的汇总行（按板块 + 科目）。 */
export interface AiUsageModuleRow {
  module: string;
  code: string;
  calls: number;
  quantityAmount: number;
  tokenInAmount: number;
  tokenOutAmount: number;
  pointsAmount: number;
}

export interface AiUsageSummary {
  from: string;
  to: string;
  modules: AiUsageModuleRow[];
  insights: { scope: string; count: number }[];
  totals: {
    calls: number;
    tokenInAmount: number;
    tokenOutAmount: number;
    pointsAmount: number;
    insightCount: number;
  };
}

const tierSchema = z.object({ cents: z.number(), bonusPercent: z.number() });
const currencyOptionSchema = z.object({
  code: z.enum(["CNY", "USD"]),
  symbol: z.string(),
  channel: z.enum(["WECHAT", "STRIPE"]),
  rate: z.number(),
  minCents: z.number(),
  tiers: z.array(tierSchema),
  available: z.boolean(),
});
const refundPolicySchema = z.object({
  enabled: z.boolean(),
  windowDays: z.number(),
  maxPercent: z.number(),
  minCents: z.number(),
  needReview: z.boolean(),
});
const settingsSchema = apiEnvelope(
  z.object({
    currency: z.enum(["CNY", "USD"]),
    rate: z.number(),
    rateUsd: z.number(),
    rechargeMinCents: z.number(),
    rechargeMinCentsUsd: z.number(),
    rechargeTiers: z.array(tierSchema),
    rechargeTiersUsd: z.array(tierSchema),
    rechargePendingLimit: z.number(),
    signupBonus: z.number(),
    inviteeRewardSignup: z.number(),
    inviteRewardSignup: z.number(),
    inviteRechargePercent: z.number(),
    inviteRechargeCap: z.number(),
    inviteDailyCount: z.number(),
    rewardDailyCap: z.number(),
    transferEnabled: z.boolean(),
    transferMin: z.number(),
    transferDailyCount: z.number(),
    transferDailyPoints: z.number(),
    transferFeePercent: z.number(),
    arrearsGraceDays: z.number(),
    wechatConfigured: z.boolean(),
    wechatEnabled: z.boolean(),
    wechatNotifyUrl: z.string(),
    wechatRefundNotifyUrl: z.string(),
    wechatAppId: z.string(),
    wechatMchId: z.string(),
    stripeConfigured: z.boolean(),
    stripeEnabled: z.boolean(),
    stripeMode: z.string(),
    stripePublishableKey: z.string(),
    stripeSuccessUrl: z.string(),
    stripeCancelUrl: z.string(),
    stripePromotionCodes: z.boolean(),
    refundEnabled: z.boolean(),
    refundWindowDays: z.number(),
    refundMaxPercent: z.number(),
    refundMinCents: z.number(),
    refundNeedReview: z.boolean(),
    refundAllowNegative: z.boolean(),
  }),
);
const pricingRowZod = z.object({
  code: z.string(),
  mode: z.string(),
  unit: z.string(),
  unitPriceAmount: z.number(),
  freeQuotaAmount: z.number(),
  minChargeAmount: z.number(),
  enabled: z.boolean(),
});
const pricingSchema = apiEnvelope(pricingRowZod);
const pricingListSchema = apiEnvelope(z.array(pricingRowZod));
const accountRowZod = z.object({
  userId: z.string(),
  username: z.string(),
  inviteCode: z.string(),
  balance: z.number(),
  totalRecharge: z.number(),
  totalEarn: z.number(),
  totalSpend: z.number(),
  status: z.string(),
});
const accountsSchema = apiEnvelope(
  z.object({ list: z.array(accountRowZod), total: z.number() }),
);
const txRowZod = z.object({
  id: z.number(),
  type: z.string(),
  scene: z.string(),
  amount: z.number(),
  balanceAmount: z.number(),
  counterparty: z.string(),
  refType: z.string(),
  refId: z.string(),
  remark: z.string(),
  createdAt: z.string(),
});
const txPageSchema = apiEnvelope(
  z.object({
    total: z.number(),
    page: z.number(),
    size: z.number(),
    list: z.array(txRowZod),
  }),
);
const orderRowZod = z.object({
  orderNo: z.string(),
  userId: z.string(),
  username: z.string(),
  currency: z.string(),
  channel: z.string(),
  amountCents: z.number(),
  pointsAmount: z.number(),
  bonusPointsAmount: z.number(),
  status: z.string(),
  transactionId: z.string(),
  providerRef: z.string(),
  refundStatus: z.string(),
  refundedAmountMinor: z.number(),
  createdAt: z.string(),
  paidAt: z.string().nullish(),
});
const ordersSchema = apiEnvelope(
  z.object({
    total: z.number(),
    page: z.number(),
    size: z.number(),
    list: z.array(orderRowZod),
  }),
);
const refundRowZod = z.object({
  refundNo: z.string(),
  orderNo: z.string(),
  userId: z.string(),
  channel: z.string(),
  currency: z.string(),
  amountMinor: z.number(),
  pointsAmount: z.number(),
  bonusPointsAmount: z.number(),
  status: z.string(),
  reason: z.string(),
  providerRefundId: z.string(),
  providerStatus: z.string(),
  pointsSettledAt: z.string().nullish(),
  failReason: z.string(),
  createdAt: z.string(),
  refundedAt: z.string().nullish(),
  username: z.string().optional(),
  reviewedBy: z.string().optional(),
  reviewedAt: z.string().nullish(),
});
const refundPageSchema = apiEnvelope(
  z.object({
    total: z.number(),
    page: z.number(),
    size: z.number(),
    list: z.array(refundRowZod),
  }),
);
const refundActionSchema = apiEnvelope(refundRowZod);
const adminOrderDetailSchema = apiEnvelope(
  z.object({
    order: z.object({
      orderNo: z.string(),
      userId: z.string(),
      username: z.string(),
      currency: z.string(),
      channel: z.string(),
      amountCents: z.number(),
      rateAmount: z.number(),
      pointsAmount: z.number(),
      bonusPointsAmount: z.number(),
      status: z.string(),
      transactionId: z.string().nullish(),
      providerRef: z.string(),
      refundStatus: z.string(),
      refundedAmountMinor: z.number(),
      refundedPointsAmount: z.number(),
      refundedBonusPointsAmount: z.number(),
      createdAt: z.string(),
      paidAt: z.string().nullish(),
    }),
    events: z.array(
      z.object({
        id: z.number(),
        channel: z.string(),
        eventId: z.string().nullish(),
        eventType: z.string(),
        orderNo: z.string(),
        userId: z.string(),
        result: z.string(),
        amountMinor: z.number(),
        currency: z.string(),
        message: z.string(),
        createdAt: z.string(),
      }),
    ),
    refunds: z.array(refundRowZod),
  }),
);
const reconciliationSchema = apiEnvelope(
  z.object({
    from: z.string(),
    to: z.string(),
    totals: z.array(
      z.object({
        currency: z.string(),
        paidAmountMinor: z.number(),
        refundedAmountMinor: z.number(),
        netAmountMinor: z.number(),
        pointsIssued: z.number(),
        pointsRefunded: z.number(),
      }),
    ),
    rows: z.array(
      z.object({
        date: z.string(),
        channel: z.string(),
        currency: z.string(),
        paidOrders: z.number(),
        paidAmountMinor: z.number(),
        refundOrders: z.number(),
        refundedAmountMinor: z.number(),
        netAmountMinor: z.number(),
        pointsIssued: z.number(),
        pointsRefunded: z.number(),
      }),
    ),
    pending: z.object({ orders: z.number(), refunds: z.number() }),
    anomalies: z.array(
      z.object({
        type: z.string(),
        orderNo: z.string(),
        channel: z.string(),
        currency: z.string(),
        message: z.string(),
        createdAt: z.string().optional(),
      }),
    ),
  }),
);
const usagePageSchema = apiEnvelope(
  z.object({
    total: z.number(),
    page: z.number(),
    size: z.number(),
    list: z.array(
      z.object({
        id: z.number(),
        userId: z.string(),
        code: z.string(),
        quantityAmount: z.number(),
        billed: z.boolean(),
        occurredAt: z.string(),
        remark: z.string(),
        module: z.string(),
        operation: z.string(),
        model: z.string(),
        tokenInAmount: z.number(),
        tokenOutAmount: z.number(),
        pointsAmount: z.number(),
      }),
    ),
  }),
);
const aiUsageSummarySchema = apiEnvelope(
  z.object({
    from: z.string(),
    to: z.string(),
    modules: z.array(
      z.object({
        module: z.string(),
        code: z.string(),
        calls: z.number(),
        quantityAmount: z.number(),
        tokenInAmount: z.number(),
        tokenOutAmount: z.number(),
        pointsAmount: z.number(),
      }),
    ),
    insights: z.array(z.object({ scope: z.string(), count: z.number() })),
    totals: z.object({
      calls: z.number(),
      tokenInAmount: z.number(),
      tokenOutAmount: z.number(),
      pointsAmount: z.number(),
      insightCount: z.number(),
    }),
  }),
);
const summarySchema = apiEnvelope(
  z.object({
    points: z.object({
      balance: z.number(),
      totalRecharge: z.number(),
      totalEarn: z.number(),
      totalSpend: z.number(),
      status: z.string(),
      arrearsSince: z.string().nullish(),
    }),
    awcoin: z.object({
      value: z.number().nullish(),
      source: z.string(),
    }),
  }),
);
const adjustSchema = apiEnvelope(
  z.object({ balance: z.number(), txId: z.number() }),
);

const userOrdersSchema = apiEnvelope(
  z.object({
    total: z.number(),
    page: z.number(),
    size: z.number(),
    list: z.array(
      z.object({
        orderNo: z.string(),
        amountCents: z.number(),
        currency: z.string(),
        pointsAmount: z.number(),
        bonusPointsAmount: z.number(),
        status: z.string(),
        channel: z.string(),
        refundStatus: z.string(),
        refundedAmountMinor: z.number(),
        createdAt: z.string(),
        paidAt: z.string().nullish(),
      }),
    ),
  }),
);

async function unwrap<T>(
  schema: z.ZodType<{ code: number; message: string; data: T | null }>,
  path: string,
  options: HttpOptions = {},
): Promise<T> {
  const result = await http(path, schema, options);
  return result.data.data as T;
}

const ADMIN = "/api/backend/enterprise/admin/points";
const USER = "/api/backend/enterprise/points";

/** 平台管理后台「积分与充值」。 */
export const pointsAdminApi = {
  settings: (options?: HttpOptions) =>
    unwrap(settingsSchema, `${ADMIN}/settings`, options),
  saveSettings: (body: Record<string, unknown>, options?: HttpOptions) =>
    unwrap(settingsSchema, `${ADMIN}/settings`, {
      ...options,
      method: "PUT",
      body,
    }),
  saveWechat: (
    body: {
      appId?: string;
      mchId?: string;
      apiv3Key?: string;
      certSerial?: string;
      privateKey?: string;
      notifyUrl?: string;
    },
    options?: HttpOptions,
  ) =>
    unwrap(
      apiEnvelope(z.object({ wechatConfigured: z.boolean() })),
      `${ADMIN}/wechat`,
      { ...options, method: "PUT", body },
    ),
  testWechat: (options?: HttpOptions) =>
    unwrap(apiEnvelope(z.unknown()), `${ADMIN}/wechat/test`, {
      ...options,
      method: "POST",
    }),
  pricing: (options?: HttpOptions) =>
    unwrap(pricingListSchema, `${ADMIN}/pricing`, options),
  updatePricing: (
    code: string,
    body: Partial<{
      mode: string;
      unit: string;
      unitPriceAmount: number;
      freeQuotaAmount: number;
      minChargeAmount: number;
      enabled: boolean;
    }>,
    options?: HttpOptions,
  ) =>
    unwrap(pricingSchema, `${ADMIN}/pricing/${encodeURIComponent(code)}`, {
      ...options,
      method: "PUT",
      body,
    }),
  usage: (
    query: {
      code?: string;
      module?: string;
      userId?: string;
      from?: string;
      to?: string;
      page?: number;
      size?: number;
    } = {},
    options?: HttpOptions,
  ) => unwrap(usagePageSchema, `${ADMIN}/usage`, { ...options, query }),
  /** 统一 AI 用量汇总：每个板块花了多少 token / 积分（§4.4）。 */
  aiUsageSummary: (
    query: { userId?: string; from?: string; to?: string } = {},
    options?: HttpOptions,
  ) =>
    unwrap(aiUsageSummarySchema, `${ADMIN}/usage/summary`, {
      ...options,
      query,
    }),
  accounts: (
    query: { keyword?: string; page?: number; size?: number } = {},
    options?: HttpOptions,
  ) => unwrap(accountsSchema, `${ADMIN}/accounts`, { ...options, query }),
  transactions: (
    userId: string,
    query: { page?: number; size?: number } = {},
    options?: HttpOptions,
  ) =>
    unwrap(txPageSchema, `${ADMIN}/transactions/${encodeURIComponent(userId)}`, {
      ...options,
      query,
    }),
  adjust: (
    body: { userId: string; delta: number; remark?: string },
    options?: HttpOptions,
  ) =>
    unwrap(adjustSchema, `${ADMIN}/adjust`, {
      ...options,
      method: "POST",
      body,
    }),
  orders: (
    query: {
      status?: string;
      keyword?: string;
      channel?: string;
      currency?: string;
      page?: number;
      size?: number;
    } = {},
    options?: HttpOptions,
  ) => unwrap(ordersSchema, `${ADMIN}/orders`, { ...options, query }),
  orderDetail: (orderNo: string, options?: HttpOptions) =>
    unwrap(
      adminOrderDetailSchema,
      `${ADMIN}/orders/${encodeURIComponent(orderNo)}`,
      options,
    ),
  saveStripe: (
    body: {
      secretKey?: string;
      webhookSecret?: string;
      publishableKey?: string;
      successUrl?: string;
      cancelUrl?: string;
      promotionCodes?: boolean;
    },
    options?: HttpOptions,
  ) =>
    unwrap(
      apiEnvelope(
        z.object({
          stripeConfigured: z.boolean(),
          stripeMode: z.string(),
        }),
      ),
      `${ADMIN}/stripe`,
      { ...options, method: "PUT", body },
    ),
  testStripe: (options?: HttpOptions) =>
    unwrap(apiEnvelope(z.unknown()), `${ADMIN}/stripe/test`, {
      ...options,
      method: "POST",
    }),
  refunds: (
    query: {
      status?: string;
      channel?: string;
      currency?: string;
      keyword?: string;
      page?: number;
      size?: number;
    } = {},
    options?: HttpOptions,
  ) => unwrap(refundPageSchema, `${ADMIN}/refunds`, { ...options, query }),
  reviewRefund: (
    refundNo: string,
    body: { approve: boolean; reason?: string },
    options?: HttpOptions,
  ) =>
    unwrap(
      refundActionSchema,
      `${ADMIN}/refunds/${encodeURIComponent(refundNo)}/review`,
      { ...options, method: "POST", body },
    ),
  retryRefund: (refundNo: string, options?: HttpOptions) =>
    unwrap(
      refundActionSchema,
      `${ADMIN}/refunds/${encodeURIComponent(refundNo)}/retry`,
      { ...options, method: "POST" },
    ),
  reconciliation: (
    query: {
      from?: string;
      to?: string;
      channel?: string;
      currency?: string;
    } = {},
    options?: HttpOptions,
  ) =>
    unwrap(reconciliationSchema, `${ADMIN}/reconciliation`, {
      ...options,
      query,
    }),
};

/** 用户「积分中心」：余额/流水/赠送/充值。 */
export const pointsApi = {
  summary: (options?: HttpOptions) =>
    unwrap(summarySchema, `${USER}/summary`, options),
  transactions: (
    query: { page?: number; size?: number; type?: string; scene?: string } = {},
    options?: HttpOptions,
  ) => unwrap(txPageSchema, `${USER}/transactions`, { ...options, query }),
  /** 本人各板块的 AI 用量（token / 积分），与后台读同一张用量事实。 */
  aiUsage: (
    query: { from?: string; to?: string } = {},
    options?: HttpOptions,
  ) => unwrap(aiUsageSummarySchema, `${USER}/ai-usage`, { ...options, query }),
  settings: (options?: HttpOptions) =>
    unwrap(
      apiEnvelope(
        z.object({
          rate: z.number(),
          rechargeMinCents: z.number(),
          rechargeTiers: z.array(tierSchema),
          wechatConfigured: z.boolean(),
          transferEnabled: z.boolean(),
          transferMin: z.number(),
          transferFeePercent: z.number(),
          defaultCurrency: z.enum(["CNY", "USD"]),
          currencies: z.array(currencyOptionSchema),
          refund: refundPolicySchema,
        }),
      ),
      `${USER}/settings`,
      options,
    ),
  transferPreview: (body: { to: string }, options?: HttpOptions) =>
    unwrap(
      apiEnvelope(
        z.object({
          exists: z.boolean(),
          displayName: z.string(),
          userId: z.string(),
          transferMin: z.number(),
          feePercent: z.number(),
        }),
      ),
      `${USER}/transfer/preview`,
      { ...options, method: "POST", body },
    ),
  transfer: (
    body: { to: string; amount: number },
    options?: HttpOptions,
  ) =>
    unwrap(
      apiEnvelope(
        z.object({
          sent: z.number(),
          received: z.number(),
          fee: z.number(),
          fromBalance: z.number(),
          toBalance: z.number(),
          toUsername: z.string(),
        }),
      ),
      `${USER}/transfer`,
      { ...options, method: "POST", body },
    ),
  rechargeCreate: (
    body: {
      amountCents?: number;
      tierIndex?: number;
      channel?: "NATIVE" | "H5" | "STRIPE";
    },
    options?: HttpOptions,
  ) =>
    unwrap(
      apiEnvelope(
        z.object({
          orderNo: z.string(),
          currency: z.string(),
          amountCents: z.number(),
          pointsAmount: z.number(),
          bonusPointsAmount: z.number(),
          rate: z.number(),
          channel: z.string(),
          codeUrl: z.string().optional(),
          h5Url: z.string().optional(),
          payUrl: z.string().optional(),
        }),
      ),
      `${USER}/recharge/create`,
      { ...options, method: "POST", body },
    ),
  rechargeQuery: (orderNo: string, options?: HttpOptions) =>
    unwrap(
      apiEnvelope(
        z.object({
          orderNo: z.string(),
          status: z.string(),
          channel: z.string(),
          currency: z.string(),
          amountCents: z.number(),
          pointsAmount: z.number(),
          bonusPointsAmount: z.number(),
          refundStatus: z.string(),
          refundedAmountMinor: z.number(),
          paidAt: z.string().nullish(),
        }),
      ),
      `${USER}/recharge/query/${encodeURIComponent(orderNo)}`,
      options,
    ),
  rechargeOrders: (
    query: { page?: number; size?: number } = {},
    options?: HttpOptions,
  ) => unwrap(userOrdersSchema, `${USER}/recharge/orders`, { ...options, query }),
  requestRefund: (
    body: { orderNo: string; amountMinor?: number; reason?: string },
    options?: HttpOptions,
  ) =>
    unwrap(refundActionSchema, `${USER}/recharge/refund`, {
      ...options,
      method: "POST",
      body,
    }),
  refunds: (
    query: { page?: number; size?: number } = {},
    options?: HttpOptions,
  ) =>
    unwrap(refundPageSchema, `${USER}/recharge/refunds`, { ...options, query }),
  refundQuery: (refundNo: string, options?: HttpOptions) =>
    unwrap(
      refundActionSchema,
      `${USER}/recharge/refunds/${encodeURIComponent(refundNo)}`,
      options,
    ),
};

/** 公开充值参数（SSR/首屏，不含商户敏感项）。 */
export const pointsPublicApi = {
  config: (options?: HttpOptions) =>
    unwrap(
      apiEnvelope(
        z.object({
          rate: z.number(),
          rechargeMinCents: z.number(),
          rechargeTiers: z.array(tierSchema),
          wechatConfigured: z.boolean(),
          transferEnabled: z.boolean(),
          transferMin: z.number(),
          defaultCurrency: z.enum(["CNY", "USD"]).optional(),
          currencies: z.array(currencyOptionSchema).optional(),
          refund: refundPolicySchema.optional(),
          // 邀请奖励（0 = 未开启）：/invite 页展示「邀请可得多少积分」
          signupBonus: z.number().default(0),
          inviteeRewardSignup: z.number().default(0),
          inviteRewardSignup: z.number().default(0),
          inviteRechargePercent: z.number().default(0),
          inviteRechargeCap: z.number().default(0),
          inviteDailyCount: z.number().default(0),
        }),
      ),
      "/api/points-config",
      options,
    ),
};

export type PointsSummary = Awaited<ReturnType<typeof pointsApi.summary>>;
export type UserPointsSettings = Awaited<ReturnType<typeof pointsApi.settings>>;