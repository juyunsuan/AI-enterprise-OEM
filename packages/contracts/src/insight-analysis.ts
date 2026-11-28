import { z } from "zod";

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ code: z.number(), message: z.string(), data: data.nullable() });
const emptyQuery = z.object({});
const idParam = z.object({ id: z.string() });
const jsonObject = z.record(z.string(), z.unknown());

const analysisRowSchema = z.object({
  id: z.number(),
  kind: z.string(),
  title: z.string(),
  status: z.string(),
  result: jsonObject,
  model: z.string(),
  error: z.string(),
  createdAt: z.string(),
});
export type InsightAnalysisRow = z.infer<typeof analysisRowSchema>;

const researchBodySchema = z.object({
  symbol: z.string().min(1).max(64),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  benchmarkSymbol: z.string().max(64).optional(),
  newsLimit: z.number().int().min(1).max(100).default(30),
});

const portfolioBodySchema = z.object({
  portfolioId: z.number().int().positive(),
  lookbackDays: z.number().int().min(30).max(2000).default(252),
});

const optimizeBodySchema = portfolioBodySchema.extend({
  method: z
    .enum([
      "equal",
      "inverseVolatility",
      "minVariance",
      "riskParity",
      "hrp",
      "monteCarlo",
    ])
    .default("hrp"),
  bounds: z
    .object({ min: z.number().min(0).max(1).default(0), max: z.number().min(0).max(1).default(1) })
    .optional(),
  monteCarloSamples: z.number().int().min(100).max(20000).default(2000),
});

const backtestBodySchema = z.object({
  symbols: z.array(z.string().min(1).max(64)).min(1).max(200),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  benchmarkSymbol: z.string().max(64).optional(),
  signal: z
    .object({
      type: z.enum(["momentum", "movingAverage", "equalWeight"]),
      lookback: z.number().int().min(2).max(500).default(20),
      topK: z.number().int().min(1).max(200).default(10),
    })
    .default({ type: "momentum", lookback: 20, topK: 10 }),
  rebalanceEvery: z.number().int().min(1).max(250).default(5),
  costBps: z.number().min(0).max(1000).default(10),
});

const creditBodySchema = z.object({
  snapshotId: z.number().int().positive(),
  previousSnapshotId: z.number().int().positive().optional(),
});

const rwaAssetImportSchema = z.object({
  rows: z
    .array(
      z.object({
        chainId: z.number().int().nonnegative(),
        contract: z.string().min(1).max(120),
        tokenId: z.string().min(1).max(120),
        definitionUrl: z.string().max(1000).optional(),
        operatingAgreement: z.string().max(1000).optional(),
        status: z.string().max(40).optional(),
        recoveryStatus: z.string().max(40).optional(),
        referencePrice: z.number().optional(),
        maxPriceDeviation: z.number().optional(),
        maxQuoteAge: z.number().optional(),
        maxLtv: z.number().optional(),
      }),
    )
    .min(1)
    .max(5000),
});

const rwaValuationImportSchema = z.object({
  rows: z
    .array(
      z.object({
        chainId: z.number().int().nonnegative(),
        contract: z.string().min(1).max(120),
        tokenId: z.string().min(1).max(120),
        source: z.string().min(1).max(80),
        value: z.number(),
        currency: z.string().max(8).default("USD"),
        confidence: z.number().min(0).max(1).optional(),
        valuedAt: z.string().max(40),
        writtenAt: z.string().max(40).optional(),
        cycle: z.number().int().optional(),
      }),
    )
    .min(1)
    .max(10000),
});

const rwaQuoteImportSchema = z.object({
  rows: z
    .array(
      z.object({
        chainId: z.number().int().nonnegative(),
        contract: z.string().min(1).max(120),
        tokenId: z.string().min(1).max(120),
        source: z.string().min(1).max(80),
        price: z.number(),
        currency: z.string().max(8).default("USD"),
        timestamp: z.string().max(40),
        duration: z.number().min(0).optional(),
      }),
    )
    .min(1)
    .max(10000),
});

const rwaSettlementImportSchema = z.object({
  rows: z
    .array(
      z.object({
        chainId: z.number().int().nonnegative(),
        contract: z.string().min(1).max(120),
        tokenId: z.string().min(1).max(120),
        txHash: z.string().min(1).max(120),
        type: z.enum(["trade", "collateral", "settlement"]).default("trade"),
        buyer: z.string().max(200).optional(),
        seller: z.string().max(200).optional(),
        borrower: z.string().max(200).optional(),
        price: z.number().optional(),
        payoff: z.number().optional(),
        maxRepayment: z.number().optional(),
        fee: z.number().optional(),
        collateralValue: z.number().optional(),
        settledAt: z.string().max(40),
        status: z.string().max(40).optional(),
      }),
    )
    .min(1)
    .max(10000),
});

const datasetImportSchema = z.object({
  name: z.string().min(1).max(120),
  labelColumn: z.string().min(1).max(80).default("label"),
  rows: z.array(jsonObject).min(1).max(100000),
});

const scorecardBuildSchema = z.object({
  datasetId: z.number().int().positive(),
  features: z.array(z.string().min(1).max(80)).min(1).max(100),
  bins: z.number().int().min(2).max(20).default(5),
  l2: z.number().min(0).max(100).default(1),
  baseScore: z.number().default(600),
  baseOdds: z.number().positive().default(50),
  pdo: z.number().positive().default(20),
});

const absRunSchema = z.object({
  name: z.string().min(1).max(120),
  input: z.object({
    poolBalance: z.number().positive(),
    poolRate: z.number().min(0).max(1),
    periods: z.number().int().min(1).max(360),
    amortization: z.enum(["amortizing", "bullet"]),
    defaultRate: z.number().min(0).max(1),
    prepaymentRate: z.number().min(0).max(1),
    recoveryRate: z.number().min(0).max(1),
    tranches: z
      .array(
        z.object({
          name: z.string().min(1).max(80),
          balance: z.number().nonnegative(),
          rate: z.number().min(0).max(1),
          seniority: z.number().int().min(0),
        }),
      )
      .min(1)
      .max(10),
  }),
  scenarios: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        defaultRate: z.number().min(0).max(1),
        prepaymentRate: z.number().min(0).max(1),
        recoveryRate: z.number().min(0).max(1),
        poolRate: z.number().min(0).max(1).optional(),
      }),
    )
    .max(20)
    .default([]),
});

const agentRunCreateSchema = z.object({
  tool: z.string().min(1).max(40),
  skillSlug: z.string().min(1).max(120),
  input: jsonObject,
  targetKind: z.enum(["DESKTOP", "WORKBUDDY", "AWBOT", "OTHER"]).default("DESKTOP"),
  hostId: z.string().max(120).optional(),
});

const agentRunStatusSchema = z.object({
  runId: z.number().int().positive(),
  status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
  error: z.string().max(2000).optional(),
});

const agentResultImportSchema = z.object({
  runId: z.number().int().positive(),
  result: jsonObject,
  usage: jsonObject.optional(),
  artifactPath: z.string().max(1000).optional(),
});

export const INSIGHT_AGENT_SKILLS = [
  {
    slug: "insight-agent-qlib",
    version: "1.0.0",
    zipFile: "insight-agent-qlib-v1.0.0.zip",
    title: "qlib 全量回测与模型训练",
    dependencies: ["Python 3.11+", "qlib"],
    inputSchema: { type: "object", required: ["quotes", "config"] },
    outputSchema: { type: "object", required: ["metrics", "equityCurve", "trades"] },
  },
  {
    slug: "insight-agent-riskfolio",
    version: "1.0.0",
    zipFile: "insight-agent-riskfolio-v1.0.0.zip",
    title: "Riskfolio 全量风险度量与凸优化",
    dependencies: ["Python 3.11+", "Riskfolio-Lib", "CVXPY"],
    inputSchema: { type: "object", required: ["quotes", "config"] },
    outputSchema: { type: "object", required: ["metrics", "weights", "equityCurve"] },
  },
  {
    slug: "insight-agent-scorecard",
    version: "1.0.0",
    zipFile: "insight-agent-scorecard-v1.0.0.zip",
    title: "scorecardpy / toad 全量评分卡",
    dependencies: ["Python 3.11+", "scorecardpy", "scikit-learn"],
    inputSchema: { type: "object", required: ["rows", "config"] },
    outputSchema: { type: "object", required: ["metrics", "scorecard", "scoredRows"] },
  },
  {
    slug: "insight-agent-absbox",
    version: "1.0.0",
    zipFile: "insight-agent-absbox-v1.0.0.zip",
    title: "AbsBox 全量现金流与瀑布",
    dependencies: ["Python 3.11+", "AbsBox", "用户承担引擎许可"],
    inputSchema: { type: "object", required: ["pool", "deal", "config"] },
    outputSchema: { type: "object", required: ["metrics", "tranches", "cashflows"] },
  },
  {
    slug: "insight-agent-lgd",
    version: "1.0.0",
    zipFile: "insight-agent-lgd-v1.0.0.zip",
    title: "openLGD 单机构统计模型",
    dependencies: ["Python 3.11+", "openLGD", "scikit-learn"],
    inputSchema: { type: "object", required: ["rows", "config"] },
    outputSchema: { type: "object", required: ["metrics", "predictions"] },
  },
  {
    slug: "insight-agent-openbb",
    version: "1.0.0",
    zipFile: "insight-agent-openbb-v1.0.0.zip",
    title: "OpenBB 授权数据导出",
    dependencies: ["Python 3.11+", "OpenBB Platform", "用户数据授权"],
    inputSchema: { type: "object", required: ["query", "config"] },
    outputSchema: { type: "object", required: ["metrics", "data"] },
  },
] as const;
export type InsightAgentSkill = (typeof INSIGHT_AGENT_SKILLS)[number];

export const insightAnalysisEndpoints = {
  InsightAnalysis_research: {
    method: "post" as const,
    path: "/enterprise/insight/analysis/research",
    params: z.object({}),
    query: emptyQuery,
    body: researchBodySchema,
    response: envelope(analysisRowSchema),
  },
  InsightAnalysis_portfolio: {
    method: "post" as const,
    path: "/enterprise/insight/analysis/portfolio",
    params: z.object({}),
    query: emptyQuery,
    body: portfolioBodySchema,
    response: envelope(analysisRowSchema),
  },
  InsightAnalysis_optimize: {
    method: "post" as const,
    path: "/enterprise/insight/analysis/optimize",
    params: z.object({}),
    query: emptyQuery,
    body: optimizeBodySchema,
    response: envelope(analysisRowSchema),
  },
  InsightAnalysis_backtest: {
    method: "post" as const,
    path: "/enterprise/insight/analysis/backtest",
    params: z.object({}),
    query: emptyQuery,
    body: backtestBodySchema,
    response: envelope(analysisRowSchema),
  },
  InsightAnalysis_credit: {
    method: "post" as const,
    path: "/enterprise/insight/analysis/credit",
    params: z.object({}),
    query: emptyQuery,
    body: creditBodySchema,
    response: envelope(analysisRowSchema),
  },
  InsightAnalysis_list: {
    method: "get" as const,
    path: "/enterprise/insight/analysis/records",
    params: z.object({}),
    query: z.object({ kind: z.string().optional(), limit: z.string().optional() }),
    body: z.undefined(),
    response: envelope(z.array(analysisRowSchema)),
  },
  InsightAnalysis_get: {
    method: "get" as const,
    path: "/enterprise/insight/analysis/records/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(analysisRowSchema),
  },
  InsightAnalysis_remove: {
    method: "delete" as const,
    path: "/enterprise/insight/analysis/records/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ id: z.number(), deleted: z.boolean() })),
  },
  InsightAnalysis_export: {
    method: "post" as const,
    path: "/enterprise/insight/analysis/records/:id/export",
    params: idParam,
    query: emptyQuery,
    body: z.object({ format: z.enum(["xlsx", "pptx"]) }),
    response: envelope(z.object({
      format: z.string(),
      assetId: z.string(),
      downloadUrl: z.string(),
      sheets: z.array(z.string()),
      rowCount: z.number(),
      error: z.string(),
    }).passthrough()),
  },
} as const;

export const insightModelEndpoints = {
  InsightModel_importDataset: {
    method: "post" as const,
    path: "/enterprise/insight/model/datasets/import",
    params: z.object({}),
    query: emptyQuery,
    body: datasetImportSchema,
    response: envelope(z.object({ id: z.number(), rows: z.number() })),
  },
  InsightModel_buildScorecard: {
    method: "post" as const,
    path: "/enterprise/insight/model/scorecards/build",
    params: z.object({}),
    query: emptyQuery,
    body: scorecardBuildSchema,
    response: envelope(analysisRowSchema),
  },
  InsightModel_runAbs: {
    method: "post" as const,
    path: "/enterprise/insight/model/abs/run",
    params: z.object({}),
    query: emptyQuery,
    body: absRunSchema,
    response: envelope(analysisRowSchema),
  },
} as const;

export const insightRwaEndpoints = {
  InsightRwa_importAssets: {
    method: "post" as const,
    path: "/enterprise/insight/rwa/assets/import",
    params: z.object({}),
    query: emptyQuery,
    body: rwaAssetImportSchema,
    response: envelope(z.object({ inserted: z.number(), updated: z.number() })),
  },
  InsightRwa_importValuations: {
    method: "post" as const,
    path: "/enterprise/insight/rwa/valuations/import",
    params: z.object({}),
    query: emptyQuery,
    body: rwaValuationImportSchema,
    response: envelope(z.object({ inserted: z.number() })),
  },
  InsightRwa_importQuotes: {
    method: "post" as const,
    path: "/enterprise/insight/rwa/quotes/import",
    params: z.object({}),
    query: emptyQuery,
    body: rwaQuoteImportSchema,
    response: envelope(z.object({ inserted: z.number() })),
  },
  InsightRwa_importSettlements: {
    method: "post" as const,
    path: "/enterprise/insight/rwa/settlements/import",
    params: z.object({}),
    query: emptyQuery,
    body: rwaSettlementImportSchema,
    response: envelope(z.object({ inserted: z.number(), skipped: z.number() })),
  },
  InsightRwa_analyze: {
    method: "post" as const,
    path: "/enterprise/insight/rwa/analyze",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ chainId: z.number().int().nonnegative().optional(), contract: z.string().max(120).optional(), tokenId: z.string().max(120).optional() }),
    response: envelope(analysisRowSchema),
  },
  InsightRwa_readContract: {
    method: "post" as const,
    path: "/enterprise/insight/rwa/read-contract",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      chainId: z.number().int().positive(),
      rpcUrl: z.string().url().max(1000),
      to: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
      data: z.string().regex(/^0x[0-9a-fA-F]*$/).max(200000),
    }),
    response: envelope(z.object({ chainId: z.number(), to: z.string(), result: z.string(), blockTag: z.string() })),
  },
} as const;

export const insightAgentEndpoints = {
  InsightAgent_skills: {
    method: "get" as const,
    path: "/enterprise/insight/agent/skills",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(z.object({ slug: z.string(), version: z.string(), zipFile: z.string(), title: z.string(), dependencies: z.array(z.string()), inputSchema: jsonObject, outputSchema: jsonObject }))),
  },
  InsightAgent_tools: {
    method: "get" as const,
    path: "/enterprise/insight/agent/tools",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(z.object({ name: z.string(), description: z.string(), readOnly: z.boolean(), inputSchema: jsonObject }).passthrough())),
  },
  InsightAgent_listRuns: {
    method: "get" as const,
    path: "/enterprise/insight/agent/runs",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(z.object({ id: z.number(), tool: z.string(), skillSlug: z.string(), skillVersion: z.string(), targetKind: z.string(), hostId: z.string(), status: z.string(), input: jsonObject, result: jsonObject, artifactPath: z.string(), usage: jsonObject, error: z.string(), createdAt: z.string() }))),
  },
  InsightAgent_createRun: {
    method: "post" as const,
    path: "/enterprise/insight/agent/runs",
    params: z.object({}),
    query: emptyQuery,
    body: agentRunCreateSchema,
    response: envelope(z.object({ run: z.object({ id: z.number(), status: z.string() }), bundle: jsonObject })),
  },
  InsightAgent_updateRun: {
    method: "post" as const,
    path: "/enterprise/insight/agent/runs/status",
    params: z.object({}),
    query: emptyQuery,
    body: agentRunStatusSchema,
    response: envelope(z.object({ id: z.number(), status: z.string() })),
  },
  InsightAgent_importResult: {
    method: "post" as const,
    path: "/enterprise/insight/agent/runs/result",
    params: z.object({}),
    query: emptyQuery,
    body: agentResultImportSchema,
    response: envelope(z.object({ runId: z.number(), analysisId: z.number().nullable(), imported: z.boolean() })),
  },
} as const;
