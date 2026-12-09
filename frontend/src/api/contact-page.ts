import {
  apiEnvelope,
  contactPageSchema,
  type ContactPage,
  z,
} from "@enterprise/contracts";
import { http, type HttpOptions } from "./http";

const envelope = apiEnvelope(contactPageSchema);
const uploadEnvelope = apiEnvelope(
  z.object({ key: z.string(), url: z.string(), fileName: z.string() }),
);

async function unwrap(
  path: string,
  options: HttpOptions = {},
): Promise<ContactPage> {
  const result = await http(path, envelope, options);
  return result.data.data as ContactPage;
}

/** 「联系我们」公开页：公开读取 + 平台管理员维护（系统设置 → 联系我们）。 */
export const contactPageApi = {
  view: (options?: HttpOptions) => unwrap("/api/contact-page", options),
  adminGet: (options?: HttpOptions) =>
    unwrap("/api/backend/enterprise/admin/contact-page", options),
  adminSave: (body: { title: string; html: string }, options?: HttpOptions) =>
    unwrap("/api/backend/enterprise/admin/contact-page", {
      ...options,
      method: "PUT",
      body,
    }),
  /** 富文本插图 / 附件：上传到本站 OSS，返回公网直链。 */
  uploadImage: uploadSiteMedia,
  uploadFile: uploadSiteMedia,
};

async function uploadSiteMedia(file: File) {
  const form = new FormData();
  form.append("file", file);
  const result = await http(
    "/api/backend/enterprise/admin/site-media",
    uploadEnvelope,
    { method: "POST", body: form, timeoutMs: 120000 },
  );
  if (!result.data.data) throw new Error("上传没有返回结果");
  return result.data.data;
}