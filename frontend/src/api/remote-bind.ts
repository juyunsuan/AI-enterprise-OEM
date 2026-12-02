import { endpoints } from "@enterprise/contracts";
import { endpoint } from "./endpoint";

/** Remote 设备绑定：平台后台「我的设备」。 */
export const remoteBindApi = {
  createCode: endpoint(endpoints.RemoteBind_createCode),
  devices: endpoint(endpoints.RemoteBind_devices),
  revokeDevice: endpoint(endpoints.RemoteBind_revokeDevice),
};
