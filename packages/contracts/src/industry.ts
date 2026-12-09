import { z } from "zod";

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ code: z.number(), message: z.string(), data: data.nullable() });
const emptyQuery = z.object({});

/**
 * 行业配置：平台管理员维护注册可选行业（名称 / 排序 / 启用）。
 * 注册页读取启用项；用户选择后把行业名称快照写入账号，后台改名不影响已注册用户。
 */
export const industryOptionSchema = z.object({
  id: z.number(),
  name: z.string(),
  sortOrder: z.number(),
  enabled: z.boolean(),
});
export type IndustryOptionRow = z.infer<typeof industryOptionSchema>;

const industrySaveBody = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(64),
  sortOrder: z.number().int().min(0).max(1000000).optional(),
  enabled: z.boolean().optional(),
});

export const industryEndpoints = {
  AdminIndustry_list: {
    method: "get" as const,
    path: "/enterprise/admin/industries",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.array(industryOptionSchema)),
  },
  AdminIndustry_save: {
    method: "post" as const,
    path: "/enterprise/admin/industries",
    params: z.object({}),
    query: emptyQuery,
    body: industrySaveBody,
    response: envelope(z.object({ saved: z.boolean(), id: z.number() })),
  },
  AdminIndustry_remove: {
    method: "delete" as const,
    path: "/enterprise/admin/industries/:id",
    params: z.object({ id: z.string() }),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ removed: z.boolean() })),
  },
};