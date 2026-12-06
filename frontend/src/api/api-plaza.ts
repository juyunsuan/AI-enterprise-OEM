import { endpoints } from "@enterprise/contracts";
import { endpoint } from "./endpoint";

/** API 广场：用户侧目录/详情/试用/用量/接入方式（按次计费的对外接口网关）。 */
export const apiPlazaApi = {
  catalog: endpoint(endpoints.Ap_catalog),
  detail: endpoint(endpoints.Ap_detail),
  /** 试用会真实走上游查询，耗时可能超过默认 30s，按外部接口口径放宽。 */
  trial: endpoint(endpoints.Ap_trial, { timeoutMs: 90000 }),
  usage: endpoint(endpoints.Ap_usage),
  usageSummary: endpoint(endpoints.Ap_usageSummary),
  connection: endpoint(endpoints.Ap_connection),
};

/** API 广场平台侧：目录与定价、上游渠道、策略、全站台账与对账。 */
export const apiPlazaAdminApi = {
  overview: endpoint(endpoints.AdminAp_overview),
  listCatalog: endpoint(endpoints.AdminAp_listCatalog),
  saveCatalog: endpoint(endpoints.AdminAp_saveCatalog),
  batchPrice: endpoint(endpoints.AdminAp_batchPrice),
  toggleCatalog: endpoint(endpoints.AdminAp_toggleCatalog),
  removeCatalog: endpoint(endpoints.AdminAp_removeCatalog),
  seed: endpoint(endpoints.AdminAp_seed),
  upstreams: endpoint(endpoints.AdminAp_upstreams),
  policy: endpoint(endpoints.AdminAp_policy),
  savePolicy: endpoint(endpoints.AdminAp_savePolicy),
  usageList: endpoint(endpoints.AdminAp_usageList),
  reconcile: endpoint(endpoints.AdminAp_reconcile, { timeoutMs: 90000 }),
};
