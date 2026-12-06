import {
  apiEnvelope,
  endpoints,
  kbSvcUploadSchema,
  z,
  type KbSvcUpload,
} from "@enterprise/contracts";
import { endpoint } from "./endpoint";
import { http } from "./http";

/** 知识库服务·用户侧：目录 / 条目 / 插件 manifest 与鉴权下载。 */
export const kbServiceApi = {
  catalog: endpoint(endpoints.KbSvc_catalog),
  items: endpoint(endpoints.KbSvc_items),
  manifest: endpoint(endpoints.KbSvc_manifest),
};

/** 知识库服务·平台管理端：主题 / 知识体系 / 内容条目维护。 */
export const kbServiceAdminApi = {
  topics: endpoint(endpoints.AdminKbSvc_topics),
  saveTopic: endpoint(endpoints.AdminKbSvc_saveTopic),
  removeTopic: endpoint(endpoints.AdminKbSvc_removeTopic),
  systems: endpoint(endpoints.AdminKbSvc_systems),
  saveSystem: endpoint(endpoints.AdminKbSvc_saveSystem),
  removeSystem: endpoint(endpoints.AdminKbSvc_removeSystem),
  items: endpoint(endpoints.AdminKbSvc_itemList),
  saveItem: endpoint(endpoints.AdminKbSvc_saveItem),
  removeItem: endpoint(endpoints.AdminKbSvc_removeItem),
};

/** 上传知识文件（multipart，不进 JSON 契约）：返回元数据由 saveItem 落库。 */
export async function uploadKbServiceFile(file: File): Promise<KbSvcUpload> {
  const form = new FormData();
  form.append("file", file);
  const result = await http(
    "/api/backend/enterprise/kb-service/admin/items/upload",
    apiEnvelope(kbSvcUploadSchema),
    { method: "POST", body: form, timeoutMs: 300000 },
  );
  if (!result.data.data) throw new Error("知识文件上传没有返回结果");
  return result.data.data;
}

/** 下载：字节流不进 JSON 契约，读成 Blob 后触发浏览器下载。 */
export async function downloadKbServiceItem(
  itemId: number,
  fileName: string,
): Promise<void> {
  const result = await http(
    `/api/backend/enterprise/kb-service/items/${encodeURIComponent(String(itemId))}/file`,
    z.any(),
    { responseType: "blob", timeoutMs: 300000 },
  );
  const href = URL.createObjectURL(result.data as Blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = fileName || `kb-item-${itemId}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(href);
}