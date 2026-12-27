import {
  apiEnvelope,
  homepageSettingsSchema,
  type HomepageSettings,
} from "@enterprise/contracts";
import { http, type HttpOptions } from "./http";

const envelope = apiEnvelope(homepageSettingsSchema);
const customSiteEnvelope = apiEnvelope(homepageSettingsSchema.shape.customSite);

async function unwrap(
  path: string,
  options: HttpOptions = {},
): Promise<HomepageSettings> {
  const result = await http(path, envelope, options);
  return result.data.data as HomepageSettings;
}

async function unwrapCustomSite(
  path: string,
  options: HttpOptions = {},
): Promise<HomepageSettings["customSite"]> {
  const result = await http(path, customSiteEnvelope, options);
  return result.data.data as HomepageSettings["customSite"];
}

/** 官网首页配置：公开读取 + 平台管理员维护（系统设置 → 首页设置）。 */
export const homepageApi = {
  view: (options?: HttpOptions) => unwrap("/api/homepage", options),
  adminGet: (options?: HttpOptions) =>
    unwrap("/api/backend/enterprise/admin/homepage", options),
  adminSave: (body: HomepageSettings, options?: HttpOptions) =>
    unwrap("/api/backend/enterprise/admin/homepage", {
      ...options,
      method: "PUT",
      body,
    }),
  /** 上传自定义html官网 zip 包（覆盖旧官网），返回解压后的状态。 */
  adminUploadCustomSite: (file: File, options?: HttpOptions) => {
    const form = new FormData();
    form.append("file", file);
    return unwrapCustomSite(
      "/api/backend/enterprise/admin/homepage/custom-site",
      {
        ...options,
        method: "POST",
        body: form,
        timeoutMs: 180000,
      },
    );
  },
  /** 删除已上传的自定义html官网文件。 */
  adminRemoveCustomSite: (options?: HttpOptions) =>
    unwrapCustomSite(
      "/api/backend/enterprise/admin/homepage/custom-site",
      { ...options, method: "DELETE" },
    ),
};
