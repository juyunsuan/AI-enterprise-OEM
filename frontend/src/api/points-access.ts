import { endpoints } from "@enterprise/contracts";
import { endpoint } from "./endpoint";

export const pointsAccessApi = {
  setupStatus: endpoint(endpoints.AccessSetup_status),
  capabilities: endpoint(endpoints.AccessSetup_capabilities),
  delegations: endpoint(endpoints.PointDelegation_list),
  createDelegation: endpoint(endpoints.PointDelegation_create),
  revokeDelegation: endpoint(endpoints.PointDelegation_revoke),
};
