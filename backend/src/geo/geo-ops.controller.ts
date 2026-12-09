import type { CurrentUser } from '../auth/current-user';
import { parseId } from '../common/parse-id';
import type { GeoDeliveryService } from './geo-delivery.service';
import type { GeoInsightsService } from './geo-insights.service';
import type { GeoKnowledgeService } from './geo-knowledge.service';

type Json = Record<string, unknown>;

/**
 * GEO 运营增强控制器：方法名 = `GeoOps_` 端点后缀首字母小写，
 * 由 automation-routes 的 moduleHandlers 统一派发；参数顺序＝用户、路径参数、查询、请求体。
 */
export class GeoOpsController {
  constructor(
    private readonly knowledge: GeoKnowledgeService,
    private readonly delivery: GeoDeliveryService,
    private readonly insights: GeoInsightsService,
  ) {}

  dashboard(user: CurrentUser, id: string, query: Json) {
    return this.insights.dashboard(user, parseId(id), query);
  }

  detectPreview(user: CurrentUser, body: Json) {
    return this.insights.detectPreview(user, body);
  }

  detectRun(user: CurrentUser, id: string, body: Json) {
    return this.insights.detectRun(user, parseId(id), body);
  }

  detectStatus(user: CurrentUser, runId: string) {
    return this.insights.detectStatus(user, parseId(runId));
  }

  uploadKnowledgeAsset(user: CurrentUser, body: Json) {
    return this.knowledge.uploadKnowledgeAsset(user, body);
  }

  updateDeliveryItem(user: CurrentUser, id: string, body: Json) {
    return this.delivery.markDeliveryItem(user, parseId(id), body);
  }

  knowledgeBases(user: CurrentUser, id: string) {
    return this.knowledge.knowledgeBases(user, parseId(id));
  }

  saveKnowledgeBase(user: CurrentUser, body: Json) {
    return this.knowledge.saveKnowledgeBase(user, body);
  }

  removeKnowledgeBase(user: CurrentUser, id: string) {
    return this.knowledge.removeKnowledgeBase(user, parseId(id));
  }

  products(user: CurrentUser, id: string, query: Json) {
    return this.knowledge.products(
      user,
      parseId(id),
      Number(query.knowledgeBaseId || 0),
    );
  }

  saveProduct(user: CurrentUser, body: Json) {
    return this.knowledge.saveProduct(user, body);
  }

  removeProduct(user: CurrentUser, id: string) {
    return this.knowledge.removeProduct(user, parseId(id));
  }

  questionLibraries(user: CurrentUser, id: string) {
    return this.knowledge.questionLibraries(user, parseId(id));
  }

  saveQuestionLibrary(user: CurrentUser, body: Json) {
    return this.knowledge.saveQuestionLibrary(user, body);
  }

  removeQuestionLibrary(user: CurrentUser, id: string) {
    return this.knowledge.removeQuestionLibrary(user, parseId(id));
  }

  distillQuestions(user: CurrentUser, body: Json) {
    return this.knowledge.distillQuestions(user, body);
  }

  channelAccounts(user: CurrentUser) {
    return this.delivery.channelAccounts(user);
  }

  bindChannelAccount(user: CurrentUser, body: Json) {
    return this.delivery.bindChannelAccount(user, body);
  }

  unbindChannelAccount(user: CurrentUser, id: string) {
    return this.delivery.unbindChannelAccount(user, parseId(id));
  }

  deliveryTasks(user: CurrentUser, id: string) {
    return this.delivery.deliveryTasks(user, parseId(id));
  }

  saveDeliveryTask(user: CurrentUser, body: Json) {
    return this.delivery.saveDeliveryTask(user, body);
  }

  removeDeliveryTask(user: CurrentUser, id: string) {
    return this.delivery.removeDeliveryTask(user, parseId(id));
  }

  setTaskStatus(user: CurrentUser, id: string, body: Json) {
    return this.delivery.setTaskStatus(user, parseId(id), body);
  }

  runTask(user: CurrentUser, id: string) {
    return this.delivery.runTask(user, parseId(id));
  }

  taskDetail(user: CurrentUser, id: string) {
    return this.delivery.taskDetail(user, parseId(id));
  }

  projectDiagnosis(user: CurrentUser, id: string) {
    return this.insights.projectDiagnosis(user, parseId(id));
  }

  triggerDiagnosis(user: CurrentUser, id: string, body: Json) {
    return this.insights.triggerDiagnosis(user, parseId(id), body);
  }
}
