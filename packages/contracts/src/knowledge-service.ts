import { z } from "zod";

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ code: z.number(), message: z.string(), data: data.nullable() });
const emptyQuery = z.object({});

/**
 * 知识库服务（平台管理员发布、登录用户与插件下载）：
 * 主题 → 知识体系 → 内容条目三层；条目承载上传的文件包（zip / 文档等），
 * 用户在前端按主题浏览并下载，AWBotDSH 知识插件沿用平台登录令牌拉取 manifest 与文件。
 * 文件字节仍走系统资产账（SystemAssetService），下载经登录态鉴权，不暴露长期公开直链。
 */

export const kbSvcItemSchema = z.object({
  id: z.number(),
  systemId: z.number(),
  title: z.string(),
  description: z.string(),
  fileName: z.string(),
  fileSize: z.number(),
  mimeType: z.string(),
  sha256: z.string(),
  sortOrder: z.number(),
  enabled: z.boolean(),
  downloadCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type KbSvcItem = z.infer<typeof kbSvcItemSchema>;

export const kbSvcSystemSchema = z.object({
  id: z.number(),
  topicId: z.number(),
  name: z.string(),
  description: z.string(),
  sortOrder: z.number(),
  enabled: z.boolean(),
  itemCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type KbSvcSystem = z.infer<typeof kbSvcSystemSchema>;

export const kbSvcTopicSchema = z.object({
  id: z.number(),
  name: z.string(),
  description: z.string(),
  sortOrder: z.number(),
  enabled: z.boolean(),
  systemCount: z.number(),
  itemCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type KbSvcTopic = z.infer<typeof kbSvcTopicSchema>;

/** 前端目录：主题 + 其下知识体系（只含启用项）。 */
export const kbSvcCatalogSchema = z.object({
  topics: z.array(kbSvcTopicSchema.extend({ systems: z.array(kbSvcSystemSchema) })),
});
export type KbSvcCatalog = z.infer<typeof kbSvcCatalogSchema>;

/** 插件 manifest：主题 / 知识体系 / 条目一次性取全，条目带下载所需元数据。 */
export const kbSvcManifestSchema = z.object({
  topics: z.array(
    kbSvcTopicSchema.extend({
      systems: z.array(
        kbSvcSystemSchema.extend({ items: z.array(kbSvcItemSchema) }),
      ),
    }),
  ),
  generatedAt: z.string(),
});
export type KbSvcManifest = z.infer<typeof kbSvcManifestSchema>;

/** 管理端行：补上归属名称，便于后台平铺列表。 */
export const kbSvcAdminItemSchema = kbSvcItemSchema.extend({
  systemName: z.string(),
  topicName: z.string(),
});
export type KbSvcAdminItem = z.infer<typeof kbSvcAdminItemSchema>;
export const kbSvcAdminSystemSchema = kbSvcSystemSchema.extend({
  topicName: z.string(),
});
export type KbSvcAdminSystem = z.infer<typeof kbSvcAdminSystemSchema>;

/** 上传后由 AdminKbSvc_saveItem 落库的文件元数据（multipart 不进 JSON 契约）。 */
export const kbSvcUploadSchema = z.object({
  fileName: z.string(),
  fileSize: z.number(),
  mimeType: z.string(),
  ossKey: z.string(),
  sha256: z.string(),
});
export type KbSvcUpload = z.infer<typeof kbSvcUploadSchema>;

export const kbSvcTopicSaveSchema = z.object({
  id: z.number().int().min(0).default(0),
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(""),
  sortOrder: z.number().int().min(0).max(9999).default(0),
  enabled: z.boolean().default(true),
});
export type KbSvcTopicSave = z.infer<typeof kbSvcTopicSaveSchema>;

export const kbSvcSystemSaveSchema = z.object({
  id: z.number().int().min(0).default(0),
  topicId: z.number().int().positive(),
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(""),
  sortOrder: z.number().int().min(0).max(9999).default(0),
  enabled: z.boolean().default(true),
});
export type KbSvcSystemSave = z.infer<typeof kbSvcSystemSaveSchema>;

export const kbSvcItemSaveSchema = z.object({
  id: z.number().int().min(0).default(0),
  systemId: z.number().int().positive(),
  title: z.string().min(1).max(200),
  description: z.string().max(1000).default(""),
  fileName: z.string().min(1).max(200),
  fileSize: z.number().int().min(0).max(2_000_000_000).default(0),
  mimeType: z.string().max(120).default(""),
  /** 新建必填；更新时留空表示沿用原文件。 */
  ossKey: z.string().max(512).default(""),
  sha256: z.string().max(64).default(""),
  sortOrder: z.number().int().min(0).max(9999).default(0),
  enabled: z.boolean().default(true),
});
export type KbSvcItemSave = z.infer<typeof kbSvcItemSaveSchema>;

export const kbSvcEndpoints = {
  /** 前端目录：启用中的主题与知识体系（登录用户可读）。 */
  KbSvc_catalog: {
    method: "get" as const,
    path: "/enterprise/kb-service/catalog",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(kbSvcCatalogSchema),
  },
  /** 某个知识体系下的内容条目（登录用户可读；父级停用即不可见）。 */
  KbSvc_items: {
    method: "get" as const,
    path: "/enterprise/kb-service/items",
    params: z.object({}),
    query: z.object({ systemId: z.coerce.number().int().positive() }),
    body: z.undefined(),
    response: envelope(z.object({ items: z.array(kbSvcItemSchema) })),
  },
  /** 插件 manifest：一次取全主题/体系/条目，供本地批量下载。 */
  KbSvc_manifest: {
    method: "get" as const,
    path: "/enterprise/kb-service/manifest",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(kbSvcManifestSchema),
  },
  /** 管理端：全部主题（含停用）与计数。 */
  AdminKbSvc_topics: {
    method: "get" as const,
    path: "/enterprise/kb-service/admin/topics",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ topics: z.array(kbSvcTopicSchema) })),
  },
  /** 管理端：新建或更新主题（id=0 新建）。 */
  AdminKbSvc_saveTopic: {
    method: "post" as const,
    path: "/enterprise/kb-service/admin/topics",
    params: z.object({}),
    query: emptyQuery,
    body: kbSvcTopicSaveSchema,
    response: envelope(kbSvcTopicSchema),
  },
  /** 管理端：删除主题（级联其下知识体系与条目，文件同步清理）。 */
  AdminKbSvc_removeTopic: {
    method: "delete" as const,
    path: "/enterprise/kb-service/admin/topics/:id",
    params: z.object({ id: z.coerce.number().int().positive() }),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ removed: z.boolean() })),
  },
  /** 管理端：知识体系列表（可按主题过滤，含停用）。 */
  AdminKbSvc_systems: {
    method: "get" as const,
    path: "/enterprise/kb-service/admin/systems",
    params: z.object({}),
    query: z.object({ topicId: z.coerce.number().int().positive().optional() }),
    body: z.undefined(),
    response: envelope(z.object({ systems: z.array(kbSvcAdminSystemSchema) })),
  },
  /** 管理端：新建或更新知识体系（id=0 新建）。 */
  AdminKbSvc_saveSystem: {
    method: "post" as const,
    path: "/enterprise/kb-service/admin/systems",
    params: z.object({}),
    query: emptyQuery,
    body: kbSvcSystemSaveSchema,
    response: envelope(kbSvcAdminSystemSchema),
  },
  /** 管理端：删除知识体系（级联其下条目，文件同步清理）。 */
  AdminKbSvc_removeSystem: {
    method: "delete" as const,
    path: "/enterprise/kb-service/admin/systems/:id",
    params: z.object({ id: z.coerce.number().int().positive() }),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ removed: z.boolean() })),
  },
  /** 管理端：内容条目列表（可按知识体系过滤，含停用）。 */
  AdminKbSvc_itemList: {
    method: "get" as const,
    path: "/enterprise/kb-service/admin/items",
    params: z.object({}),
    query: z.object({ systemId: z.coerce.number().int().positive().optional() }),
    body: z.undefined(),
    response: envelope(z.object({ items: z.array(kbSvcAdminItemSchema) })),
  },
  /** 管理端：新建或更新内容条目（先经上传接口拿到 ossKey 等元数据）。 */
  AdminKbSvc_saveItem: {
    method: "post" as const,
    path: "/enterprise/kb-service/admin/items",
    params: z.object({}),
    query: emptyQuery,
    body: kbSvcItemSaveSchema,
    response: envelope(kbSvcAdminItemSchema),
  },
  /** 管理端：删除内容条目（文件同步清理）。 */
  AdminKbSvc_removeItem: {
    method: "delete" as const,
    path: "/enterprise/kb-service/admin/items/:id",
    params: z.object({ id: z.coerce.number().int().positive() }),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ removed: z.boolean() })),
  },
};
export type KbSvcEndpoints = typeof kbSvcEndpoints;
