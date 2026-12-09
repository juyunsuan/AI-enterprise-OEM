import { endpoints } from "@enterprise/contracts";
import { endpoint } from "./endpoint";

/** 行业配置：平台管理员维护注册可选行业。 */
export const industryApi = {
  list: endpoint(endpoints.AdminIndustry_list),
  save: endpoint(endpoints.AdminIndustry_save),
  remove: endpoint(endpoints.AdminIndustry_remove),
};