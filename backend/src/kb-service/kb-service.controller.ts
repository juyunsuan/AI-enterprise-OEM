import type { CurrentUser } from '../auth/current-user';
import type { KbServiceService } from './kb-service.service';

/**
 * 知识库服务契约处理器：用户侧 `KbSvc_` / 平台管理侧 `AdminKbSvc_`，
 * 由 automation-routes 的 moduleHandlers 按 operationId 映射。
 * 管理端动作统一在这里 requireAdmin；下载文件走单独的二进制路由（不进 JSON 契约）。
 */
export class KbServiceController {
  constructor(
    private readonly service: KbServiceService,
    private readonly requireAdmin: (user: CurrentUser) => void,
  ) {}

  // ---------- 用户侧 ----------

  catalog(_user: CurrentUser) {
    void _user;
    return this.service.catalog();
  }

  items(_user: CurrentUser, query: { systemId: number }) {
    return this.service.items(query.systemId);
  }

  manifest(_user: CurrentUser) {
    void _user;
    return this.service.manifest();
  }

  // ---------- 平台管理端 ----------

  topics(user: CurrentUser) {
    this.requireAdmin(user);
    return this.service.adminTopics();
  }

  saveTopic(
    user: CurrentUser,
    body: {
      id: number;
      name: string;
      description: string;
      sortOrder: number;
      enabled: boolean;
    },
  ) {
    this.requireAdmin(user);
    return this.service.saveTopic(body);
  }

  removeTopic(user: CurrentUser, id: string) {
    this.requireAdmin(user);
    return this.service.removeTopic(Number(id));
  }

  systems(user: CurrentUser, query: { topicId?: number }) {
    this.requireAdmin(user);
    return this.service.adminSystems(query.topicId);
  }

  saveSystem(
    user: CurrentUser,
    body: {
      id: number;
      topicId: number;
      name: string;
      description: string;
      sortOrder: number;
      enabled: boolean;
    },
  ) {
    this.requireAdmin(user);
    return this.service.saveSystem(body);
  }

  removeSystem(user: CurrentUser, id: string) {
    this.requireAdmin(user);
    return this.service.removeSystem(Number(id));
  }

  itemList(user: CurrentUser, query: { systemId?: number }) {
    this.requireAdmin(user);
    return this.service.adminItems(query.systemId);
  }

  saveItem(
    user: CurrentUser,
    body: {
      id: number;
      systemId: number;
      title: string;
      description: string;
      fileName: string;
      fileSize: number;
      mimeType: string;
      ossKey: string;
      sha256: string;
      sortOrder: number;
      enabled: boolean;
    },
  ) {
    this.requireAdmin(user);
    return this.service.saveItem(body);
  }

  removeItem(user: CurrentUser, id: string) {
    this.requireAdmin(user);
    return this.service.removeItem(Number(id));
  }
}
