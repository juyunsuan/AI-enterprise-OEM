import { z } from "zod";

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ code: z.number(), message: z.string(), data: data.nullable() });
const emptyQuery = z.object({});
const idParam = z.object({ id: z.string() });

/**
 * 智慧分析 · 资产数据台契约（S0）。
 *
 * 设计口径见 `docs/智慧分析·资产分析工具方案.md`：
 * - 资产侧“数据先行”：先导入资产主数据 / 行情 / 估值 / 新闻 / 持仓 / 贷款台账，再做分析；
 * - 所有数据按 userId 归属，分析层只读；
 * - 文件导入以 AI 表头映射与规则标准化为主，预览确认后提交；JSON 仅供高级用户使用。
 */

// ---------- 枚举 ----------

export const ASSET_CLASSES = [
  "equity",
  "fund",
  "bond",
  "cash",
  "crypto",
  "fx",
  "rwa",
  "other",
] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];
export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  equity: "股票",
  fund: "基金",
  bond: "债券",
  cash: "现金",
  crypto: "加密资产",
  fx: "汇率",
  rwa: "链上资产",
  other: "其他",
};

export const ASSET_MARKETS = ["CN", "HK", "US", "CRYPTO", "RWA", "OTHER"] as const;
export type AssetMarket = (typeof ASSET_MARKETS)[number];
export const ASSET_MARKET_LABELS: Record<AssetMarket, string> = {
  CN: "A 股",
  HK: "港股",
  US: "美股",
  CRYPTO: "加密",
  RWA: "链上",
  OTHER: "其他",
};

export const ASSET_INSTRUMENT_STATUSES = ["active", "inactive"] as const;
export type AssetInstrumentStatus = (typeof ASSET_INSTRUMENT_STATUSES)[number];

export const ASSET_NEWS_SENTIMENTS = ["positive", "neutral", "negative", "mixed", "unknown"] as const;
export type AssetNewsSentiment = (typeof ASSET_NEWS_SENTIMENTS)[number];

// ---------- 资产主数据 ----------

const instrumentRowSchema = z.object({
  id: z.number(),
  symbol: z.string(),
  name: z.string(),
  market: z.string(),
  assetClass: z.string(),
  currency: z.string(),
  industry: z.string(),
  tags: z.array(z.string()),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AssetInstrumentRow = z.infer<typeof instrumentRowSchema>;

const saveInstrumentBodySchema = z
  .object({
    id: z.number().int().positive().optional(),
    symbol: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    market: z.enum(ASSET_MARKETS).default("CN"),
    assetClass: z.enum(ASSET_CLASSES).default("equity"),
    currency: z.string().min(1).max(8).default("CNY"),
    industry: z.string().max(80).optional(),
    tags: z.array(z.string().max(40)).max(20).optional(),
    status: z.enum(ASSET_INSTRUMENT_STATUSES).default("active"),
  })
  .passthrough();

// ---------- 行情 ----------

const quoteRowSchema = z.object({
  id: z.number(),
  symbol: z.string(),
  tradeDate: z.string(),
  open: z.number().nullable(),
  high: z.number().nullable(),
  low: z.number().nullable(),
  close: z.number(),
  adjClose: z.number().nullable(),
  volume: z.number().nullable(),
  amount: z.number().nullable(),
});
export type AssetQuoteRow = z.infer<typeof quoteRowSchema>;

const importQuotesBodySchema = z
  .object({
    rows: z
      .array(
        z.object({
          symbol: z.string().min(1).max(64),
          tradeDate: z.string().min(8).max(16),
          open: z.number().optional(),
          high: z.number().optional(),
          low: z.number().optional(),
          close: z.number(),
          adjClose: z.number().optional(),
          volume: z.number().optional(),
          amount: z.number().optional(),
        }),
      )
      .min(1)
      .max(5000),
    mode: z.enum(["upsert", "skip"]).default("upsert"),
  })
  .passthrough();

// ---------- 多源估值 ----------

const valuationRowSchema = z.object({
  id: z.number(),
  symbol: z.string(),
  source: z.string(),
  kind: z.string(),
  value: z.number(),
  currency: z.string(),
  confidence: z.number().nullable(),
  valuedAt: z.string().nullable(),
  writtenAt: z.string().nullable(),
  cycle: z.number().nullable(),
  createdAt: z.string(),
});
export type AssetValuationRow = z.infer<typeof valuationRowSchema>;

const importValuationsBodySchema = z
  .object({
    rows: z
      .array(
        z.object({
          symbol: z.string().min(1).max(64),
          source: z.string().min(1).max(80),
          kind: z.string().max(40).default("estimate"),
          value: z.number(),
          currency: z.string().min(1).max(8).default("CNY"),
          confidence: z.number().min(0).max(1).optional(),
          valuedAt: z.string().max(40).optional(),
          writtenAt: z.string().max(40).optional(),
          cycle: z.number().int().optional(),
        }),
      )
      .min(1)
      .max(5000),
  })
  .passthrough();

// ---------- 新闻 / 公告 ----------

const newsRowSchema = z.object({
  id: z.number(),
  symbol: z.string(),
  title: z.string(),
  sourceUrl: z.string(),
  publishedAt: z.string(),
  content: z.string(),
  sentiment: z.string(),
  sentimentScore: z.number().nullable(),
  createdAt: z.string(),
});
export type AssetNewsRow = z.infer<typeof newsRowSchema>;

const importNewsBodySchema = z
  .object({
    rows: z
      .array(
        z.object({
          symbol: z.string().max(64).optional(),
          title: z.string().min(1).max(300),
          sourceUrl: z.string().max(1000).optional(),
          publishedAt: z.string().max(40),
          content: z.string().max(20000).optional(),
          contentHash: z.string().max(128).optional(),
        }),
      )
      .min(1)
      .max(1000),
  })
  .passthrough();

// ---------- 持仓快照 ----------

const holdingSchema = z.object({
  symbol: z.string().min(1).max(64),
  quantity: z.number(),
  cost: z.number().optional(),
  marketValue: z.number().optional(),
  currency: z.string().max(8).optional(),
});

const portfolioRowSchema = z.object({
  id: z.number(),
  name: z.string(),
  baseCurrency: z.string(),
  benchmarkSymbol: z.string(),
  asOfDate: z.string(),
  holdings: z.array(holdingSchema),
  note: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AssetPortfolioRow = z.infer<typeof portfolioRowSchema>;

const savePortfolioBodySchema = z
  .object({
    id: z.number().int().positive().optional(),
    name: z.string().min(1).max(120),
    baseCurrency: z.string().min(1).max(8).default("CNY"),
    benchmarkSymbol: z.string().max(64).optional(),
    asOfDate: z.string().max(40),
    holdings: z.array(holdingSchema).max(500),
    note: z.string().max(1000).optional(),
  })
  .passthrough();

// ---------- 信贷台账 ----------

const creditSnapshotRowSchema = z.object({
  id: z.number(),
  name: z.string(),
  asOfDate: z.string(),
  sourceFileName: z.string(),
  rowCount: z.number(),
  status: z.string(),
  error: z.string(),
  createdAt: z.string(),
});
export type CreditSnapshotRow = z.infer<typeof creditSnapshotRowSchema>;

const creditLoanRowSchema = z.object({
  id: z.number(),
  snapshotId: z.number(),
  loanId: z.string(),
  counterparty: z.string(),
  industry: z.string(),
  region: z.string(),
  product: z.string(),
  currency: z.string(),
  balance: z.number(),
  originalAmount: z.number().nullable(),
  interestRate: z.number().nullable(),
  startDate: z.string().nullable(),
  maturityDate: z.string().nullable(),
  dpd: z.number(),
  stage: z.string(),
  classification: z.string(),
  collateralValue: z.number().nullable(),
  collateralType: z.string(),
  ltv: z.number().nullable(),
  forbearance: z.boolean(),
  restructured: z.boolean(),
  status: z.string(),
});
export type CreditLoanRow = z.infer<typeof creditLoanRowSchema>;

const importCreditLoansBodySchema = z
  .object({
    name: z.string().min(1).max(120),
    asOfDate: z.string().max(40),
    sourceFileName: z.string().max(300).optional(),
    rows: z
      .array(
        z.object({
          loanId: z.string().min(1).max(120),
          counterparty: z.string().max(200).optional(),
          industry: z.string().max(120).optional(),
          region: z.string().max(120).optional(),
          product: z.string().max(120).optional(),
          currency: z.string().max(8).optional(),
          balance: z.number(),
          originalAmount: z.number().optional(),
          interestRate: z.number().optional(),
          startDate: z.string().max(40).optional(),
          maturityDate: z.string().max(40).optional(),
          dpd: z.number().int().min(0).optional(),
          stage: z.string().max(20).optional(),
          classification: z.string().max(40).optional(),
          collateralValue: z.number().optional(),
          collateralType: z.string().max(80).optional(),
          ltv: z.number().optional(),
          forbearance: z.boolean().optional(),
          restructured: z.boolean().optional(),
          status: z.string().max(40).optional(),
        }),
      )
      .min(1)
      .max(50000),
  })
  .passthrough();

// ---------- 导入批次 ----------

const importBatchRowSchema = z.object({
  id: z.number(),
  kind: z.string(),
  fileName: z.string(),
  rows: z.number(),
  inserted: z.number(),
  updated: z.number(),
  skipped: z.number(),
  status: z.string(),
  errors: z.array(z.object({ row: z.number(), message: z.string() })),
  createdAt: z.string(),
});
export type AssetImportBatchRow = z.infer<typeof importBatchRowSchema>;

const importResultSchema = z.object({
  batch: importBatchRowSchema,
});
export type AssetImportResult = z.infer<typeof importResultSchema>;

// ---------- 通用删除 ----------

const removeResultSchema = z.object({ id: z.number(), deleted: z.boolean() });

// ---------- 文件解析 ----------

const parseFileBodySchema = z.object({
  kind: z.enum(["quotes", "valuations", "news", "credit-loans"]),
  fileName: z.string().min(1).max(300),
  contentBase64: z.string().min(1).max(20_000_000),
  ai: z.boolean().default(true),
});

const parseFileResultSchema = z.object({
  kind: z.string(),
  fileName: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.unknown())),
  parseMode: z.enum(["ai", "rules", "mixed"]),
  model: z.string(),
  mapping: z.record(z.string(), z.string()),
  issues: z.array(
    z.object({
      row: z.number().int().nonnegative(),
      field: z.string(),
      severity: z.enum(["error", "warning"]),
      message: z.string(),
    }),
  ),
  summary: z.object({
    total: z.number().int().nonnegative(),
    valid: z.number().int().nonnegative(),
    invalid: z.number().int().nonnegative(),
  }),
});

// ---------- 端点 ----------

export const insightAssetEndpoints = {
  InsightAsset_parseFile: {
    method: "post" as const,
    path: "/enterprise/insight/asset/file/parse",
    params: z.object({}),
    query: emptyQuery,
    body: parseFileBodySchema,
    response: envelope(parseFileResultSchema),
  },
  InsightAsset_listInstruments: {
    method: "get" as const,
    path: "/enterprise/insight/asset/instruments",
    params: z.object({}),
    query: z.object({
      keyword: z.string().optional(),
      market: z.string().optional(),
      assetClass: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(z.array(instrumentRowSchema)),
  },
  InsightAsset_saveInstrument: {
    method: "post" as const,
    path: "/enterprise/insight/asset/instruments",
    params: z.object({}),
    query: emptyQuery,
    body: saveInstrumentBodySchema,
    response: envelope(instrumentRowSchema),
  },
  InsightAsset_removeInstrument: {
    method: "delete" as const,
    path: "/enterprise/insight/asset/instruments/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(removeResultSchema),
  },
  InsightAsset_importQuotes: {
    method: "post" as const,
    path: "/enterprise/insight/asset/quotes/import",
    params: z.object({}),
    query: emptyQuery,
    body: importQuotesBodySchema,
    response: envelope(importResultSchema),
  },
  InsightAsset_listQuotes: {
    method: "get" as const,
    path: "/enterprise/insight/asset/quotes",
    params: z.object({}),
    query: z.object({
      symbol: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      limit: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(z.array(quoteRowSchema)),
  },
  InsightAsset_importValuations: {
    method: "post" as const,
    path: "/enterprise/insight/asset/valuations/import",
    params: z.object({}),
    query: emptyQuery,
    body: importValuationsBodySchema,
    response: envelope(importResultSchema),
  },
  InsightAsset_listValuations: {
    method: "get" as const,
    path: "/enterprise/insight/asset/valuations",
    params: z.object({}),
    query: z.object({ symbol: z.string().optional(), limit: z.string().optional() }),
    body: z.undefined(),
    response: envelope(z.array(valuationRowSchema)),
  },
  InsightAsset_importNews: {
    method: "post" as const,
    path: "/enterprise/insight/asset/news/import",
    params: z.object({}),
    query: emptyQuery,
    body: importNewsBodySchema,
    response: envelope(importResultSchema),
  },
  InsightAsset_listNews: {
    method: "get" as const,
    path: "/enterprise/insight/asset/news",
    params: z.object({}),
    query: z.object({
      symbol: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      limit: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(z.array(newsRowSchema)),
  },
  InsightAsset_listPortfolios: {
    method: "get" as const,
    path: "/enterprise/insight/asset/portfolios",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(portfolioRowSchema)),
  },
  InsightAsset_savePortfolio: {
    method: "post" as const,
    path: "/enterprise/insight/asset/portfolios",
    params: z.object({}),
    query: emptyQuery,
    body: savePortfolioBodySchema,
    response: envelope(portfolioRowSchema),
  },
  InsightAsset_removePortfolio: {
    method: "delete" as const,
    path: "/enterprise/insight/asset/portfolios/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(removeResultSchema),
  },
  InsightAsset_listImports: {
    method: "get" as const,
    path: "/enterprise/insight/asset/imports",
    params: z.object({}),
    query: z.object({ kind: z.string().optional(), limit: z.string().optional() }),
    body: z.undefined(),
    response: envelope(z.array(importBatchRowSchema)),
  },
  InsightCredit_listSnapshots: {
    method: "get" as const,
    path: "/enterprise/insight/credit/snapshots",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(creditSnapshotRowSchema)),
  },
  InsightCredit_importLoans: {
    method: "post" as const,
    path: "/enterprise/insight/credit/snapshots/import",
    params: z.object({}),
    query: emptyQuery,
    body: importCreditLoansBodySchema,
    response: envelope(importResultSchema),
  },
  InsightCredit_listLoans: {
    method: "get" as const,
    path: "/enterprise/insight/credit/loans",
    params: z.object({}),
    query: z.object({
      snapshotId: z.string().optional(),
      industry: z.string().optional(),
      page: z.string().optional(),
      pageSize: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(z.array(creditLoanRowSchema)),
  },
  InsightCredit_removeSnapshot: {
    method: "delete" as const,
    path: "/enterprise/insight/credit/snapshots/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(removeResultSchema),
  },
} as const;

export type InsightAssetEndpoints = typeof insightAssetEndpoints;
