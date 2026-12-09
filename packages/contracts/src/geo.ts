import { z } from "zod";

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ code: z.number(), message: z.string(), data: data.nullable() });
const emptyQuery = z.object({});

/** GEO 运营增强：知识库、问题库、蒸馏、投放任务、任务监控与诊断。 */
export const GEO_PRIMARY_PLATFORMS = ["豆包", "DeepSeek", "千问", "元宝"] as const;

export const geoKnowledgeAttachmentSchema = z
  .object({
    assetId: z.number().int().min(0),
    name: z.string(),
    mime: z.string(),
    url: z.string(),
  })
  .passthrough();

export const geoKnowledgeBaseSchema = z
  .object({
    id: z.number(),
    projectId: z.number(),
    kind: z.string(),
    name: z.string(),
    description: z.string(),
    content: z.string(),
    attachments: z.array(geoKnowledgeAttachmentSchema),
    kbSpaceId: z.number(),
    status: z.string(),
    createdAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
  })
  .passthrough();

export const geoProductSchema = z
  .object({
    id: z.number(),
    projectId: z.number(),
    knowledgeBaseId: z.number(),
    skuName: z.string(),
    category: z.string(),
    spec: z.string(),
    rawMaterial: z.string(),
    process: z.string(),
    flavor: z.string(),
    brewing: z.string(),
    storage: z.string(),
    positioning: z.string(),
    sellingPoints: z.string(),
    priceRange: z.string(),
    service: z.string(),
    images: z.array(z.record(z.string(), z.unknown())),
    extra: z.record(z.string(), z.unknown()),
    status: z.string(),
  })
  .passthrough();

export const geoQuestionLibrarySchema = z
  .object({
    id: z.number(),
    projectId: z.number(),
    name: z.string(),
    description: z.string(),
    source: z.string(),
    questionCount: z.number(),
    createdAt: z.string().nullable(),
  })
  .passthrough();

export const geoChannelAccountSchema = z
  .object({
    id: z.number(),
    channelCode: z.string(),
    channelName: z.string(),
    accountName: z.string(),
    accountHandle: z.string(),
    status: z.string(),
    boundAt: z.string().nullable(),
    lastVerifiedAt: z.string().nullable(),
    note: z.string(),
  })
  .passthrough();

export const geoDeliveryTaskSchema = z
  .object({
    id: z.number(),
    projectId: z.number(),
    questionId: z.number(),
    questionText: z.string(),
    libraryId: z.number(),
    name: z.string(),
    channelCodes: z.array(z.string()),
    enterpriseKbId: z.number(),
    productKbId: z.number(),
    contentId: z.number(),
    scheduleType: z.string(),
    repeatRule: z.record(z.string(), z.unknown()),
    status: z.string(),
    nextRunAt: z.string().nullable(),
    lastRunAt: z.string().nullable(),
    budgetLimit: z.number(),
    budgetUsed: z.number(),
    autoApprove: z.number(),
    note: z.string(),
    latestScan: z
      .object({
        id: z.number(),
        mentionRate: z.number(),
        sampleCount: z.number(),
        includedCount: z.number(),
        scannedAt: z.string().nullable(),
      })
      .nullable(),
  })
  .passthrough();

export const geoTaskScanSchema = z
  .object({
    id: z.number(),
    taskId: z.number(),
    scheduledAt: z.string().nullable(),
    status: z.string(),
    sampleCount: z.number(),
    includedCount: z.number(),
    mentionRate: z.number(),
    cost: z.number(),
    error: z.string(),
    samples: z.array(
      z
        .object({
          platform: z.string(),
          included: z.number(),
          excerpt: z.string(),
          citationGenre: z.string(),
          citationDomains: z.string(),
          modelVersion: z.string(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export const geoDiagnosisSchema = z
  .object({
    id: z.number(),
    scope: z.string(),
    projectId: z.number(),
    taskId: z.number(),
    periodKey: z.string(),
    status: z.string(),
    model: z.string(),
    summary: z.string(),
    suggestions: z.array(
      z
        .object({
          title: z.string(),
          detail: z.string(),
          priority: z.string(),
          action: z.string(),
        })
        .passthrough(),
    ),
    evidence: z.record(z.string(), z.unknown()),
    createdAt: z.string().nullable(),
  })
  .passthrough();

const platformMetricSchema = z
  .object({
    platform: z.string(),
    total: z.number(),
    mentioned: z.number(),
    mentionRate: z.number(),
    prevMentionRate: z.number(),
    deltaPp: z.number(),
    deltaRate: z.number().nullable(),
    available: z.boolean(),
  })
  .passthrough();

export const geoDashboardSchema = z
  .object({
    project: z.record(z.string(), z.unknown()),
    month: z.string(),
    platforms: z.array(platformMetricSchema),
    totals: z
      .object({
        total: z.number(),
        mentioned: z.number(),
        mentionRate: z.number(),
        prevMentionRate: z.number(),
        deltaPp: z.number(),
        deltaRate: z.number().nullable(),
        deliveryCount: z.number(),
        activeTasks: z.number(),
        taskMentionRate: z.number(),
      })
      .passthrough(),
    trend: z.array(
      z
        .object({
          month: z.string(),
          total: z.number(),
          mentioned: z.number(),
          mentionRate: z.number(),
        })
        .passthrough(),
    ),
    competitorTopics: z.array(
      z
        .object({
          questionId: z.number(),
          text: z.string(),
          type: z.string(),
          competitors: z.array(z.string()),
          platforms: z.array(z.string()),
          count: z.number(),
        })
        .passthrough(),
    ),
    diagnosis: geoDiagnosisSchema.nullable(),
    recentScans: z.array(geoTaskScanSchema),
  })
  .passthrough();

export const geoDistillResultSchema = z
  .object({
    questions: z.array(
      z
        .object({
          text: z.string(),
          type: z.string(),
          intentStage: z.string(),
          scenario: z.string(),
          expectedAnswerForm: z.string(),
          priority: z.string(),
          rationale: z.string(),
        })
        .passthrough(),
    ),
    total: z.number(),
    saved: z.number(),
    libraryId: z.number(),
    model: z.string(),
    estimatedCost: z.number(),
  })
  .passthrough();

export const geoDetectPreviewSchema = z
  .object({
    questions: z.array(
      z
        .object({
          text: z.string(),
          type: z.string(),
          intentStage: z.string(),
          scenario: z.string(),
          expectedAnswerForm: z.string(),
          priority: z.string(),
          rationale: z.string(),
        })
        .passthrough(),
    ),
    platforms: z.array(z.string()),
    unavailablePlatforms: z.array(z.string()),
    estimatedCalls: z.number(),
    estimatedCost: z.number(),
    model: z.string(),
  })
  .passthrough();

const knowledgeBaseBody = z.object({
  id: z.number().int().positive().optional(),
  projectId: z.number().int().positive(),
  kind: z.enum(["ENTERPRISE", "PRODUCT"]),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  content: z.string().max(200000).optional(),
  attachments: z.array(geoKnowledgeAttachmentSchema).max(50).optional(),
});

const productBody = z.object({
  id: z.number().int().positive().optional(),
  projectId: z.number().int().positive(),
  knowledgeBaseId: z.number().int().positive(),
  skuName: z.string().trim().min(1).max(120),
  category: z.string().max(120).optional(),
  spec: z.string().max(300).optional(),
  rawMaterial: z.string().max(4000).optional(),
  process: z.string().max(4000).optional(),
  flavor: z.string().max(4000).optional(),
  brewing: z.string().max(4000).optional(),
  storage: z.string().max(4000).optional(),
  positioning: z.string().max(300).optional(),
  sellingPoints: z.string().max(4000).optional(),
  priceRange: z.string().max(120).optional(),
  service: z.string().max(4000).optional(),
  images: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});

const libraryBody = z.object({
  id: z.number().int().positive().optional(),
  projectId: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
});

const distillBody = z.object({
  projectId: z.number().int().positive(),
  keyword: z.string().trim().min(1).max(120),
  company: z.string().trim().max(120).optional(),
  count: z.number().int().min(1).max(50).optional(),
  libraryId: z.number().int().min(0).optional(),
  save: z.boolean().optional(),
});

const channelAccountBody = z.object({
  id: z.number().int().positive().optional(),
  channelCode: z.string().trim().min(1).max(32),
  accountName: z.string().trim().min(1).max(120),
  accountHandle: z.string().max(200).optional(),
  note: z.string().max(500).optional(),
});

const deliveryTaskBody = z.object({
  id: z.number().int().positive().optional(),
  projectId: z.number().int().positive(),
  questionId: z.number().int().min(0),
  libraryId: z.number().int().min(0).optional(),
  name: z.string().trim().min(1).max(200),
  channelCodes: z.array(z.string().max(32)).min(1).max(30),
  enterpriseKbId: z.number().int().min(0),
  productKbId: z.number().int().min(0).optional(),
  scheduleType: z.enum(["ONCE", "DAILY", "WEEKLY"]).optional(),
  repeatRule: z.record(z.string(), z.unknown()).optional(),
  budgetLimit: z.number().min(0).optional(),
  autoApprove: z.boolean().optional(),
  note: z.string().max(500).optional(),
});

const detectBody = z.object({
  projectId: z.number().int().positive(),
  keyword: z.string().trim().min(1).max(120),
  company: z.string().trim().max(120).optional(),
  count: z.number().int().min(1).max(50).optional(),
  platforms: z.array(z.string()).max(12).optional(),
});

const diagnosisBody = z.object({
  force: z.boolean().optional(),
});

const idParam = z.object({ id: z.string() });

export const geoEndpoints = {
  GeoOps_dashboard: {
    method: "get" as const,
    path: "/enterprise/geo/projects/:id/dashboard",
    params: idParam,
    query: z.object({ month: z.string().optional() }).passthrough(),
    body: z.undefined(),
    response: envelope(geoDashboardSchema),
  },
  GeoOps_detectPreview: {
    method: "post" as const,
    path: "/enterprise/geo/detect-preview",
    params: z.object({}),
    query: emptyQuery,
    body: detectBody,
    response: envelope(geoDetectPreviewSchema),
  },
  GeoOps_detectRun: {
    method: "post" as const,
    path: "/enterprise/geo/projects/:id/detect",
    params: idParam,
    query: emptyQuery,
    body: z.object({
      questions: z.array(z.string().trim().min(1).max(500)).min(1).max(50),
      platforms: z.array(z.string()).max(12).optional(),
      libraryId: z.number().int().min(0).optional(),
    }),
    response: envelope(
      z
        .object({
          runId: z.number(),
          status: z.string(),
          planned: z.number(),
          done: z.number(),
          failed: z.number(),
          lastError: z.string(),
        })
        .passthrough(),
    ),
  },
  GeoOps_detectStatus: {
    method: "get" as const,
    path: "/enterprise/geo/detect-runs/:runId",
    params: z.object({ runId: z.string() }),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(
      z
        .object({
          runId: z.number(),
          status: z.string(),
          planned: z.number(),
          done: z.number(),
          failed: z.number(),
          lastError: z.string(),
          batchId: z.number(),
        })
        .passthrough(),
    ),
  },
  GeoOps_uploadKnowledgeAsset: {
    method: "post" as const,
    path: "/enterprise/geo/knowledge-assets",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      knowledgeBaseId: z.number().int().positive(),
      assetId: z.number().int().min(0),
      name: z.string().max(200),
      mime: z.string().max(120),
      url: z.string().max(1000),
    }),
    response: envelope(geoKnowledgeBaseSchema),
  },
  GeoOps_updateDeliveryItem: {
    method: "post" as const,
    path: "/enterprise/geo/delivery-items/:id",
    params: idParam,
    query: emptyQuery,
    body: z.object({
      status: z.enum(["PUBLISHED", "FAILED"]),
      externalUrl: z.string().max(1000).optional(),
      error: z.string().max(500).optional(),
    }),
    response: envelope(
      z.object({ id: z.number(), status: z.string(), externalUrl: z.string() }).passthrough(),
    ),
  },
  GeoOps_knowledgeBases: {
    method: "get" as const,
    path: "/enterprise/geo/projects/:id/knowledge-bases",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(geoKnowledgeBaseSchema)),
  },
  GeoOps_saveKnowledgeBase: {
    method: "post" as const,
    path: "/enterprise/geo/knowledge-bases",
    params: z.object({}),
    query: emptyQuery,
    body: knowledgeBaseBody,
    response: envelope(geoKnowledgeBaseSchema),
  },
  GeoOps_removeKnowledgeBase: {
    method: "delete" as const,
    path: "/enterprise/geo/knowledge-bases/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ id: z.number() })),
  },
  GeoOps_products: {
    method: "get" as const,
    path: "/enterprise/geo/projects/:id/products",
    params: idParam,
    query: z.object({ knowledgeBaseId: z.string().optional() }).passthrough(),
    body: z.undefined(),
    response: envelope(z.array(geoProductSchema)),
  },
  GeoOps_saveProduct: {
    method: "post" as const,
    path: "/enterprise/geo/products",
    params: z.object({}),
    query: emptyQuery,
    body: productBody,
    response: envelope(geoProductSchema),
  },
  GeoOps_removeProduct: {
    method: "delete" as const,
    path: "/enterprise/geo/products/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ id: z.number() })),
  },
  GeoOps_questionLibraries: {
    method: "get" as const,
    path: "/enterprise/geo/projects/:id/question-libraries",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(geoQuestionLibrarySchema)),
  },
  GeoOps_saveQuestionLibrary: {
    method: "post" as const,
    path: "/enterprise/geo/question-libraries",
    params: z.object({}),
    query: emptyQuery,
    body: libraryBody,
    response: envelope(geoQuestionLibrarySchema),
  },
  GeoOps_removeQuestionLibrary: {
    method: "delete" as const,
    path: "/enterprise/geo/question-libraries/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ id: z.number() })),
  },
  GeoOps_distillQuestions: {
    method: "post" as const,
    path: "/enterprise/geo/questions/distill",
    params: z.object({}),
    query: emptyQuery,
    body: distillBody,
    response: envelope(geoDistillResultSchema),
  },
  GeoOps_channelAccounts: {
    method: "get" as const,
    path: "/enterprise/geo/channel-accounts",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(geoChannelAccountSchema)),
  },
  GeoOps_bindChannelAccount: {
    method: "post" as const,
    path: "/enterprise/geo/channel-accounts",
    params: z.object({}),
    query: emptyQuery,
    body: channelAccountBody,
    response: envelope(geoChannelAccountSchema),
  },
  GeoOps_unbindChannelAccount: {
    method: "delete" as const,
    path: "/enterprise/geo/channel-accounts/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ id: z.number() })),
  },
  GeoOps_deliveryTasks: {
    method: "get" as const,
    path: "/enterprise/geo/projects/:id/delivery-tasks",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(geoDeliveryTaskSchema)),
  },
  GeoOps_saveDeliveryTask: {
    method: "post" as const,
    path: "/enterprise/geo/delivery-tasks",
    params: z.object({}),
    query: emptyQuery,
    body: deliveryTaskBody,
    response: envelope(geoDeliveryTaskSchema),
  },
  GeoOps_removeDeliveryTask: {
    method: "delete" as const,
    path: "/enterprise/geo/delivery-tasks/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ id: z.number() })),
  },
  GeoOps_setTaskStatus: {
    method: "post" as const,
    path: "/enterprise/geo/delivery-tasks/:id/status",
    params: idParam,
    query: emptyQuery,
    body: z.object({ status: z.enum(["ACTIVE", "PAUSED", "DONE"]) }),
    response: envelope(geoDeliveryTaskSchema),
  },
  GeoOps_runTask: {
    method: "post" as const,
    path: "/enterprise/geo/delivery-tasks/:id/run",
    params: idParam,
    query: emptyQuery,
    body: z.object({ force: z.boolean().optional() }),
    response: envelope(geoDeliveryTaskSchema),
  },
  GeoOps_taskDetail: {
    method: "get" as const,
    path: "/enterprise/geo/delivery-tasks/:id",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(
      z
        .object({
          task: geoDeliveryTaskSchema,
          latestScan: geoTaskScanSchema.nullable(),
          diagnosis: geoDiagnosisSchema.nullable(),
        })
        .passthrough(),
    ),
  },
  GeoOps_projectDiagnosis: {
    method: "get" as const,
    path: "/enterprise/geo/projects/:id/diagnosis",
    params: idParam,
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(geoDiagnosisSchema.nullable()),
  },
  GeoOps_triggerDiagnosis: {
    method: "post" as const,
    path: "/enterprise/geo/projects/:id/diagnosis",
    params: idParam,
    query: emptyQuery,
    body: diagnosisBody,
    response: envelope(geoDiagnosisSchema),
  },
} as const;

export type GeoEndpoints = typeof geoEndpoints;
