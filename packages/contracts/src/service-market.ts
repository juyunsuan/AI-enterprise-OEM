import { z } from "zod";
import { pageSchema } from "./pagination";

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ code: z.number(), message: z.string(), data: data.nullable() });
const emptyQuery = z.object({});
const okResult = z.object({ ok: z.boolean(), message: z.string() });

const points = z.number().min(0).max(9_999_999_999);
const idQuery = z.object({ id: z.coerce.number().int().positive() });

export const SERVICE_MARKET_DOMAINS = [
  "MARKETING",
  "SUPPLY",
  "TAX",
  "OVERSEAS",
  "FLEX",
  "LOGISTICS",
  "SMART",
  "IP",
  "LEGAL",
  "THINK_TANK",
  "ASSET",
  "DIGITAL",
] as const;
export type ServiceMarketDomain = (typeof SERVICE_MARKET_DOMAINS)[number];

export const SERVICE_MARKET_PRODUCT_TYPES = ["SERVICE", "DIGITAL"] as const;
export type ServiceMarketProductType =
  (typeof SERVICE_MARKET_PRODUCT_TYPES)[number];

export const SERVICE_MARKET_PRODUCT_STATUSES = [
  "DRAFT",
  "PENDING",
  "ONLINE",
  "OFFLINE",
  "REJECTED",
] as const;
export type ServiceMarketProductStatus =
  (typeof SERVICE_MARKET_PRODUCT_STATUSES)[number];
export const SERVICE_MARKET_PRODUCT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "草稿",
  PENDING: "待审核",
  ONLINE: "销售中",
  OFFLINE: "已下架",
  REJECTED: "已驳回",
};

export const SERVICE_MARKET_ORDER_STATUSES = [
  "PAID",
  "ACCEPTED",
  "DELIVERING",
  "DELIVERED",
  "COMPLETED",
  "REFUNDING",
  "REFUNDED",
  "CLOSED",
  "CANCELLED",
] as const;
export type ServiceMarketOrderStatus =
  (typeof SERVICE_MARKET_ORDER_STATUSES)[number];
export const SERVICE_MARKET_ORDER_STATUS_LABELS: Record<string, string> = {
  PAID: "已支付",
  ACCEPTED: "已接单",
  DELIVERING: "履约中",
  DELIVERED: "待确认",
  COMPLETED: "已完成",
  REFUNDING: "售后中",
  REFUNDED: "已退款",
  CLOSED: "已关闭",
  CANCELLED: "已取消",
};

export const SERVICE_MARKET_PRICE_GUIDE_MODES = [
  "NONE",
  "REFERENCE",
  "FIXED",
] as const;
export type ServiceMarketPriceGuideMode =
  (typeof SERVICE_MARKET_PRICE_GUIDE_MODES)[number];
export const SERVICE_MARKET_PRICE_GUIDE_LABELS: Record<string, string> = {
  NONE: "服务商自主定价",
  REFERENCE: "平台参考价",
  FIXED: "平台标准价",
};

export const SERVICE_MARKET_STORE_STATUSES = [
  "PENDING",
  "ACTIVE",
  "SUSPENDED",
  "CLOSED",
] as const;
export const SERVICE_MARKET_STORE_STATUS_LABELS: Record<string, string> = {
  PENDING: "待审核",
  ACTIVE: "营业中",
  SUSPENDED: "已停用",
  CLOSED: "已关闭",
};

export const SERVICE_MARKET_WITHDRAWAL_STATUSES = [
  "PENDING",
  "APPROVED",
  "PAID",
  "REJECTED",
  "FAILED",
  "CANCELLED",
] as const;
export const SERVICE_MARKET_WITHDRAWAL_STATUS_LABELS: Record<string, string> = {
  PENDING: "待审核",
  APPROVED: "待打款",
  PAID: "已打款",
  REJECTED: "已驳回",
  FAILED: "打款失败",
  CANCELLED: "已取消",
};

export const SERVICE_MARKET_AFTER_SALE_STATUSES = [
  "PENDING",
  "PROVIDER_AGREED",
  "PROVIDER_REJECTED",
  "PLATFORM_PENDING",
  "RESOLVED",
  "REJECTED",
  "CANCELLED",
] as const;
export const SERVICE_MARKET_AFTER_SALE_STATUS_LABELS: Record<string, string> = {
  PENDING: "待商家处理",
  PROVIDER_AGREED: "商家已同意",
  PROVIDER_REJECTED: "商家已拒绝",
  PLATFORM_PENDING: "待平台判定",
  RESOLVED: "已处理",
  REJECTED: "已驳回",
  CANCELLED: "已撤回",
};

// ---------------------------------------------------------------- 视图模型

export const serviceMarketCategorySchema = z.object({
  categoryId: z.string(),
  domain: z.string(),
  name: z.string(),
  parentName: z.string().default(""),
  parentKey: z.string().default(""),
  enabled: z.boolean(),
  commissionRateBps: z.number(),
  depositPoints: points,
  sortOrder: z.number(),
});
export type ServiceMarketCategory = z.infer<typeof serviceMarketCategorySchema>;

export const serviceMarketSpecSchema = z.object({
  id: z.number(),
  name: z.string(),
  pricePoints: points,
  guideMode: z.string(),
  standardPoints: points.nullable(),
  referencePoints: points.nullable(),
  deliveryDays: z.number(),
  licenseCount: z.number(),
  assetId: z.string().default(""),
  folderId: z.number().nullable(),
  licenseMeta: z.record(z.string(), z.unknown()).default({}),
  enabled: z.boolean(),
  sortOrder: z.number(),
});
export type ServiceMarketSpec = z.infer<typeof serviceMarketSpecSchema>;

export const serviceMarketProductSchema = z.object({
  id: z.number(),
  productNo: z.string(),
  storeId: z.number(),
  providerUserId: z.string(),
  domain: z.string(),
  categoryId: z.string(),
  categoryName: z.string().default(""),
  title: z.string(),
  subtitle: z.string().default(""),
  description: z.string().default(""),
  tags: z.string().default(""),
  type: z.string(),
  digitalScope: z.string().default(""),
  specMode: z.string(),
  priceGuideMode: z.string(),
  status: z.string(),
  deliveryMode: z.string().default(""),
  province: z.string().default(""),
  city: z.string().default(""),
  responseTime: z.string().default(""),
  salesCount: z.number(),
  auditNote: z.string().default(""),
  storeName: z.string().default(""),
  minPoints: points.nullable(),
  specs: z.array(serviceMarketSpecSchema),
  createdAt: z.string().optional(),
});
export type ServiceMarketProduct = z.infer<typeof serviceMarketProductSchema>;

export const serviceMarketSettlementAccountSchema = z.object({
  providerUserId: z.string(),
  method: z.string(),
  holder: z.string(),
  accountNo: z.string(),
  bankName: z.string(),
  verified: z.boolean(),
});
export type ServiceMarketSettlementAccount = z.infer<
  typeof serviceMarketSettlementAccountSchema
>;

export const serviceMarketStoreSchema = z.object({
  id: z.number(),
  providerUserId: z.string(),
  name: z.string(),
  logo: z.string().default(""),
  intro: z.string().default(""),
  status: z.string(),
  serviceDeskSiteId: z.string().default(""),
  serviceDeskAiAgentId: z.string().default(""),
  rating: z.number(),
  salesCount: z.number(),
  auditNote: z.string().default(""),
});
export type ServiceMarketStore = z.infer<typeof serviceMarketStoreSchema>;

export const serviceMarketOrderItemSchema = z.object({
  id: z.number(),
  productId: z.number(),
  specId: z.number(),
  title: z.string(),
  specName: z.string().default(""),
  type: z.string(),
  unitPoints: points,
  quantity: z.number(),
  categoryId: z.string(),
  commissionRateBps: z.number(),
  commissionPoints: points,
  incomePoints: points,
  refundedPoints: points,
  fulfillmentStatus: z.string(),
  delivery: z
    .object({
      id: z.number(),
      type: z.string(),
      note: z.string().default(""),
      assetKey: z.string().default(""),
      cardBatch: z.string().default(""),
      licenseFile: z.string().default(""),
      deliveredAt: z.string().nullable(),
      confirmedAt: z.string().nullable(),
    })
    .nullable()
    .optional(),
  access: z
    .object({
      id: z.number(),
      scopeType: z.string(),
      assetId: z.string().default(""),
      folderId: z.number().nullable(),
      status: z.string(),
    })
    .nullable()
    .optional(),
});
export type ServiceMarketOrderItem = z.infer<
  typeof serviceMarketOrderItemSchema
>;

export const serviceMarketOrderSchema = z.object({
  id: z.number(),
  orderNo: z.string(),
  buyerUserId: z.string(),
  buyerSubject: z.string().default("PERSONAL"),
  enterpriseId: z.number().nullable(),
  storeId: z.number(),
  providerUserId: z.string(),
  storeName: z.string().default(""),
  totalPoints: points,
  commissionPoints: points,
  incomePoints: points,
  refundedPoints: points,
  status: z.string(),
  remark: z.string().default(""),
  items: z.array(serviceMarketOrderItemSchema),
  createdAt: z.string().optional(),
});
export type ServiceMarketOrder = z.infer<typeof serviceMarketOrderSchema>;

export const serviceMarketIncomeSchema = z.object({
  providerUserId: z.string(),
  availablePoints: points,
  frozenPoints: points,
  negativePoints: points,
  totalIncomePoints: points,
  totalCommissionPoints: points,
  totalWithdrawnPoints: points,
});
export type ServiceMarketIncome = z.infer<typeof serviceMarketIncomeSchema>;

export const serviceMarketIncomeTxSchema = z.object({
  id: z.number(),
  type: z.string(),
  amount: points,
  balancePoints: points,
  refType: z.string().default(""),
  refId: z.string().default(""),
  remark: z.string().default(""),
  createdAt: z.string(),
});
export type ServiceMarketIncomeTx = z.infer<typeof serviceMarketIncomeTxSchema>;

export const serviceMarketWithdrawalSchema = z.object({
  id: z.number(),
  withdrawalNo: z.string(),
  providerUserId: z.string(),
  applyPoints: points,
  feePoints: points,
  netPoints: points,
  currency: z.string(),
  rate: z.number(),
  netAmountCents: z.number(),
  method: z.string(),
  status: z.string(),
  auditNote: z.string().default(""),
  voucher: z.string().default(""),
  voucherNo: z.string().default(""),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
});
export type ServiceMarketWithdrawal = z.infer<
  typeof serviceMarketWithdrawalSchema
>;

export const serviceMarketDepositSchema = z.object({
  id: z.number(),
  categoryId: z.string(),
  categoryName: z.string().default(""),
  requiredPoints: points,
  paidPoints: points,
  deductedPoints: points,
  status: z.string(),
  refundedPoints: points,
  createdAt: z.string().optional(),
});
export type ServiceMarketDeposit = z.infer<typeof serviceMarketDepositSchema>;

export const serviceMarketAfterSaleSchema = z.object({
  id: z.number(),
  afterSaleNo: z.string(),
  orderId: z.number(),
  orderItemId: z.number(),
  buyerUserId: z.string(),
  providerUserId: z.string(),
  type: z.string(),
  applyPoints: points,
  reason: z.string().default(""),
  evidence: z.array(z.unknown()).default([]),
  status: z.string(),
  providerDecision: z.string().default(""),
  providerNote: z.string().default(""),
  platformDecision: z.string().default(""),
  platformNote: z.string().default(""),
  refundPoints: points,
  deadlineAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ServiceMarketAfterSale = z.infer<
  typeof serviceMarketAfterSaleSchema
>;

export const serviceMarketSettingsSchema = z.object({
  defaultCommissionRateBps: z.number(),
  withdrawFeeRateBps: z.number(),
  withdrawFeeFixedPoints: points,
  withdrawMinPoints: points,
  withdrawMaxPoints: points,
  withdrawMinFeePoints: points,
  withdrawMaxFeePoints: points,
  autoConfirmDays: z.number(),
  acceptTimeoutHours: z.number(),
  refundWindowDays: z.number(),
  platformServiceDeskSiteId: z.string().default(""),
});
export type ServiceMarketSettings = z.infer<typeof serviceMarketSettingsSchema>;

// ---------------------------------------------------------------- 入参

export const serviceMarketProductQuerySchema = z.object({
  domain: z.string().optional(),
  categoryId: z.string().optional(),
  type: z.string().optional(),
  keyword: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});
export const serviceMarketProviderProductQuerySchema =
  serviceMarketProductQuerySchema.extend({
    status: z.string().optional(),
  });
export const serviceMarketOrderQuerySchema = z.object({
  status: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});

export const serviceMarketStoreSaveBodySchema = z.object({
  name: z.string().min(1).max(120),
  logo: z.string().max(500).optional(),
  intro: z.string().max(20000).optional(),
  serviceDeskSiteId: z.string().max(64).optional(),
  serviceDeskAiAgentId: z.string().max(64).optional(),
  /** 开店时一次选好经营类目，提交即按类目扣押金 */
  categoryIds: z.array(z.string().min(1).max(64)).max(50).optional(),
});

export const serviceMarketSpecSaveSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().min(1).max(120),
  pricePoints: points.default(0),
  deliveryDays: z.number().int().min(0).default(0),
  licenseCount: z.number().int().min(0).default(0),
  assetId: z.string().max(128).optional(),
  folderId: z.number().int().positive().nullable().optional(),
  licenseMeta: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

export const serviceMarketProductSaveBodySchema = z.object({
  id: z.number().int().positive().optional(),
  domain: z.enum(SERVICE_MARKET_DOMAINS),
  categoryId: z.string().min(1),
  title: z.string().min(1).max(200),
  subtitle: z.string().max(200).optional(),
  description: z.string().max(20000).optional(),
  tags: z.string().max(300).optional(),
  type: z.enum(SERVICE_MARKET_PRODUCT_TYPES),
  digitalScope: z.enum(["", "FILE", "FOLDER"]).default(""),
  specMode: z.enum(["GENERIC", "SPECIAL"]).default("GENERIC"),
  priceGuideMode: z.enum(SERVICE_MARKET_PRICE_GUIDE_MODES).default("NONE"),
  deliveryMode: z.string().max(16).optional(),
  province: z.string().max(48).optional(),
  city: z.string().max(48).optional(),
  responseTime: z.string().max(64).optional(),
  publish: z.boolean().default(false),
  specs: z.array(serviceMarketSpecSaveSchema).min(1),
});

export const serviceMarketProductStatusBodySchema = z.object({
  id: z.number().int().positive(),
  status: z.enum(["ONLINE", "OFFLINE", "DRAFT"]),
});

export const serviceMarketOrderCreateBodySchema = z.object({
  productId: z.number().int().positive(),
  specId: z.number().int().positive(),
  quantity: z.number().int().positive().max(99).default(1),
  remark: z.string().max(500).optional(),
});

export const serviceMarketOrderActionBodySchema = z.object({
  id: z.number().int().positive(),
  note: z.string().max(2000).optional(),
  assetKey: z.string().max(500).optional(),
  cardBatch: z.string().max(64).optional(),
  licenseFile: z.string().max(500).optional(),
  licenseMeta: z.record(z.string(), z.unknown()).optional(),
});

export const serviceMarketAfterSaleApplyBodySchema = z.object({
  orderId: z.number().int().positive(),
  orderItemId: z.number().int().positive().optional(),
  type: z.enum(["REFUND", "PARTIAL_REFUND", "DISPUTE"]).default("REFUND"),
  applyPoints: points,
  reason: z.string().max(500).optional(),
  evidence: z.array(z.unknown()).max(20).optional(),
});

export const serviceMarketAfterSaleHandleBodySchema = z.object({
  id: z.number().int().positive(),
  decision: z.enum(["AGREE", "REJECT"]),
  note: z.string().max(500).optional(),
  refundPoints: points.optional(),
});

export const serviceMarketAfterSaleResolveBodySchema = z.object({
  id: z.number().int().positive(),
  decision: z.enum(["REFUND", "PARTIAL_REFUND", "REJECT"]),
  refundPoints: points.default(0),
  note: z.string().max(500).optional(),
});

export const serviceMarketWithdrawApplyBodySchema = z.object({
  points: points,
  currency: z.enum(["CNY", "USD"]).default("CNY"),
});

export const serviceMarketWithdrawAuditBodySchema = z.object({
  id: z.number().int().positive(),
  decision: z.enum(["APPROVE", "PAID", "REJECT", "FAILED"]),
  note: z.string().max(500).optional(),
  voucher: z.string().max(500).optional(),
  voucherNo: z.string().max(120).optional(),
});

export const serviceMarketDepositPayBodySchema = z.object({
  categoryId: z.string().min(1),
});

export const serviceMarketCategorySaveBodySchema = z.object({
  categoryId: z.string().min(1),
  domain: z.string().min(1),
  enabled: z.boolean().default(true),
  commissionRateBps: z.number().int().min(0).max(10000).default(0),
  depositPoints: points.default(0),
  sortOrder: z.number().int().default(0),
});

export const serviceMarketStoreAuditBodySchema = z.object({
  providerUserId: z.string().min(1),
  status: z.enum(["ACTIVE", "SUSPENDED", "CLOSED"]),
  note: z.string().max(500).optional(),
});

export const serviceMarketProductAuditBodySchema = z.object({
  id: z.number().int().positive(),
  status: z.enum(["ONLINE", "REJECTED", "OFFLINE"]),
  note: z.string().max(500).optional(),
});

export const serviceMarketPriceGuideBodySchema = z.object({
  specId: z.number().int().positive(),
  guideMode: z.enum(SERVICE_MARKET_PRICE_GUIDE_MODES),
  standardPoints: points.nullable().optional(),
  referencePoints: points.nullable().optional(),
});

export const serviceMarketSettingsSaveBodySchema =
  serviceMarketSettingsSchema.partial();

export const serviceMarketDepositRefundBodySchema = z.object({
  id: z.number().int().positive(),
  note: z.string().max(500).optional(),
});

// ---------------------------------------------------------------- 端点清单

const get = <Q extends z.ZodType, R extends z.ZodType>(
  path: string,
  query: Q,
  response: R,
) => ({
  method: "get" as const,
  path,
  params: z.object({}),
  query,
  body: z.undefined(),
  response: envelope(response),
});

const post = <B extends z.ZodType, R extends z.ZodType>(
  path: string,
  body: B,
  response: R,
) => ({
  method: "post" as const,
  path,
  params: z.object({}),
  query: emptyQuery,
  body,
  response: envelope(response),
});

const adminPageQuery = z.object({
  status: z.string().optional(),
  keyword: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});

export const serviceMarketDigitalAccessSchema = z.object({
  id: z.number(),
  scopeType: z.string(),
  assetId: z.string().default(""),
  folderId: z.number().nullable(),
  status: z.string(),
  grantedAt: z.string(),
  revokedAt: z.string().nullable(),
  downloadCount: z.number(),
});

export const serviceMarketEndpoints = {
  // ---------- 公开/买家 ----------
  ServiceMarket_categories: get(
    "/enterprise/service-market/categories",
    z.object({ domain: z.string().optional() }),
    z.array(serviceMarketCategorySchema),
  ),
  ServiceMarket_products: get(
    "/enterprise/service-market/products",
    serviceMarketProductQuerySchema,
    pageSchema(serviceMarketProductSchema),
  ),
  ServiceMarket_productDetail: get(
    "/enterprise/service-market/product",
    idQuery,
    serviceMarketProductSchema,
  ),
  ServiceMarket_storeDetail: get(
    "/enterprise/service-market/store",
    z.object({ id: z.coerce.number().int().positive().optional(), providerUserId: z.string().optional() }),
    serviceMarketStoreSchema,
  ),
  ServiceMarket_orderCreate: post(
    "/enterprise/service-market/order/create",
    serviceMarketOrderCreateBodySchema,
    serviceMarketOrderSchema,
  ),
  ServiceMarket_orders: get(
    "/enterprise/service-market/orders",
    serviceMarketOrderQuerySchema,
    pageSchema(serviceMarketOrderSchema),
  ),
  ServiceMarket_orderDetail: get(
    "/enterprise/service-market/order",
    idQuery,
    serviceMarketOrderSchema,
  ),
  ServiceMarket_orderConfirm: post(
    "/enterprise/service-market/order/confirm",
    z.object({ id: z.number().int().positive() }),
    serviceMarketOrderSchema,
  ),
  ServiceMarket_orderCancel: post(
    "/enterprise/service-market/order/cancel",
    z.object({ id: z.number().int().positive(), reason: z.string().max(500).optional() }),
    serviceMarketOrderSchema,
  ),
  ServiceMarket_afterSaleApply: post(
    "/enterprise/service-market/after-sale/apply",
    serviceMarketAfterSaleApplyBodySchema,
    serviceMarketAfterSaleSchema,
  ),
  ServiceMarket_afterSales: get(
    "/enterprise/service-market/after-sales",
    serviceMarketOrderQuerySchema,
    pageSchema(serviceMarketAfterSaleSchema),
  ),
  ServiceMarket_digitalAccess: get(
    "/enterprise/service-market/digital-access",
    emptyQuery,
    z.array(serviceMarketDigitalAccessSchema),
  ),

  // ---------- 服务商 ----------
  ServiceMarket_storeMine: get(
    "/enterprise/service-market/provider/store",
    emptyQuery,
    serviceMarketStoreSchema.nullable(),
  ),
  ServiceMarket_storeSave: post(
    "/enterprise/service-market/provider/store/save",
    serviceMarketStoreSaveBodySchema,
    serviceMarketStoreSchema,
  ),
  ServiceMarket_storeClose: post(
    "/enterprise/service-market/provider/store/close",
    z.object({}),
    serviceMarketStoreSchema,
  ),
  ServiceMarket_providerProducts: get(
    "/enterprise/service-market/provider/products",
    serviceMarketProviderProductQuerySchema,
    pageSchema(serviceMarketProductSchema),
  ),
  ServiceMarket_providerProductDetail: get(
    "/enterprise/service-market/provider/product",
    idQuery,
    serviceMarketProductSchema,
  ),
  ServiceMarket_productSave: post(
    "/enterprise/service-market/provider/product/save",
    serviceMarketProductSaveBodySchema,
    serviceMarketProductSchema,
  ),
  ServiceMarket_productStatus: post(
    "/enterprise/service-market/provider/product/status",
    serviceMarketProductStatusBodySchema,
    serviceMarketProductSchema,
  ),
  ServiceMarket_providerOrders: get(
    "/enterprise/service-market/provider/orders",
    serviceMarketOrderQuerySchema,
    pageSchema(serviceMarketOrderSchema),
  ),
  ServiceMarket_orderAccept: post(
    "/enterprise/service-market/provider/order/accept",
    z.object({ id: z.number().int().positive() }),
    serviceMarketOrderSchema,
  ),
  ServiceMarket_orderDeliver: post(
    "/enterprise/service-market/provider/order/deliver",
    serviceMarketOrderActionBodySchema,
    serviceMarketOrderSchema,
  ),
  ServiceMarket_income: get(
    "/enterprise/service-market/provider/income",
    emptyQuery,
    serviceMarketIncomeSchema,
  ),
  ServiceMarket_incomeTx: get(
    "/enterprise/service-market/provider/income/tx",
    serviceMarketOrderQuerySchema,
    pageSchema(serviceMarketIncomeTxSchema),
  ),
  ServiceMarket_deposits: get(
    "/enterprise/service-market/provider/deposits",
    emptyQuery,
    z.array(serviceMarketDepositSchema),
  ),
  ServiceMarket_depositPay: post(
    "/enterprise/service-market/provider/deposit/pay",
    serviceMarketDepositPayBodySchema,
    serviceMarketDepositSchema,
  ),
  ServiceMarket_withdrawals: get(
    "/enterprise/service-market/provider/withdrawals",
    serviceMarketOrderQuerySchema,
    pageSchema(serviceMarketWithdrawalSchema),
  ),
  ServiceMarket_withdrawApply: post(
    "/enterprise/service-market/provider/withdraw/apply",
    serviceMarketWithdrawApplyBodySchema,
    serviceMarketWithdrawalSchema,
  ),
  ServiceMarket_afterSaleHandle: post(
    "/enterprise/service-market/provider/after-sale/handle",
    serviceMarketAfterSaleHandleBodySchema,
    serviceMarketAfterSaleSchema,
  ),
  ServiceMarket_saveSettlementAccount: post(
    "/enterprise/service-market/provider/settlement-account",
    z.object({
      method: z.string().max(16).default("BANK"),
      holder: z.string().min(1).max(120),
      accountNo: z.string().min(1).max(120),
      bankName: z.string().max(120).optional(),
    }),
    serviceMarketSettlementAccountSchema,
  ),
  ServiceMarket_bindAi: post(
    "/enterprise/service-market/provider/ai/bind",
    z.object({
      serviceDeskSiteId: z.string().max(64).optional(),
      serviceDeskAiAgentId: z.string().max(64).optional(),
    }),
    serviceMarketStoreSchema,
  ),

  // ---------- 平台 ----------
  ServiceMarketAdmin_categories: get(
    "/enterprise/service-market/admin/categories",
    z.object({ domain: z.string().optional() }),
    z.array(serviceMarketCategorySchema),
  ),
  ServiceMarketAdmin_categorySave: post(
    "/enterprise/service-market/admin/category/save",
    serviceMarketCategorySaveBodySchema,
    serviceMarketCategorySchema,
  ),
  ServiceMarketAdmin_stores: get(
    "/enterprise/service-market/admin/stores",
    adminPageQuery,
    pageSchema(serviceMarketStoreSchema),
  ),
  ServiceMarketAdmin_storeAudit: post(
    "/enterprise/service-market/admin/store/audit",
    serviceMarketStoreAuditBodySchema,
    serviceMarketStoreSchema,
  ),
  ServiceMarketAdmin_products: get(
    "/enterprise/service-market/admin/products",
    adminPageQuery.extend({ domain: z.string().optional() }),
    pageSchema(serviceMarketProductSchema),
  ),
  ServiceMarketAdmin_productAudit: post(
    "/enterprise/service-market/admin/product/audit",
    serviceMarketProductAuditBodySchema,
    serviceMarketProductSchema,
  ),
  ServiceMarketAdmin_priceGuide: post(
    "/enterprise/service-market/admin/price-guide",
    serviceMarketPriceGuideBodySchema,
    serviceMarketSpecSchema,
  ),
  ServiceMarketAdmin_orders: get(
    "/enterprise/service-market/admin/orders",
    adminPageQuery,
    pageSchema(serviceMarketOrderSchema),
  ),
  ServiceMarketAdmin_afterSales: get(
    "/enterprise/service-market/admin/after-sales",
    adminPageQuery,
    pageSchema(serviceMarketAfterSaleSchema),
  ),
  ServiceMarketAdmin_afterSaleResolve: post(
    "/enterprise/service-market/admin/after-sale/resolve",
    serviceMarketAfterSaleResolveBodySchema,
    serviceMarketAfterSaleSchema,
  ),
  ServiceMarketAdmin_withdrawals: get(
    "/enterprise/service-market/admin/withdrawals",
    adminPageQuery,
    pageSchema(serviceMarketWithdrawalSchema),
  ),
  ServiceMarketAdmin_withdrawAudit: post(
    "/enterprise/service-market/admin/withdraw/audit",
    serviceMarketWithdrawAuditBodySchema,
    serviceMarketWithdrawalSchema,
  ),
  ServiceMarketAdmin_deposits: get(
    "/enterprise/service-market/admin/deposits",
    adminPageQuery.extend({ providerUserId: z.string().optional() }),
    pageSchema(serviceMarketDepositSchema),
  ),
  ServiceMarketAdmin_depositRefund: post(
    "/enterprise/service-market/admin/deposit/refund",
    serviceMarketDepositRefundBodySchema,
    serviceMarketDepositSchema,
  ),
  ServiceMarketAdmin_settings: get(
    "/enterprise/service-market/admin/settings",
    emptyQuery,
    serviceMarketSettingsSchema,
  ),
  ServiceMarketAdmin_saveSettings: post(
    "/enterprise/service-market/admin/settings/save",
    serviceMarketSettingsSaveBodySchema,
    serviceMarketSettingsSchema,
  ),
};

