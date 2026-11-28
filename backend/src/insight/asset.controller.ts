import { parseId } from '../common/parse-id';
import type { CurrentUser } from '../auth/current-user';
import { InsightAssetService } from './asset.service';

/**
 * 资产数据台控制器（S0）。
 * 方法名与 `InsightAsset_*` / `InsightCredit_*` 端点后缀一一对应，
 * 由 automation-routes 的 moduleHandlers 按 user → 路径参数 → query → body 派发。
 */
export class InsightAssetController {
  constructor(private readonly service: InsightAssetService) {}

  async parseFile(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.parseFile(user, body);
  }

  async listInstruments(user: CurrentUser, query: Record<string, unknown>) {
    return this.service.listInstruments(user, query);
  }

  async saveInstrument(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.saveInstrument(user, body);
  }

  async removeInstrument(user: CurrentUser, id: string) {
    return this.service.removeInstrument(user, parseId(id, '资产 ID'));
  }

  async importQuotes(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importQuotes(user, body);
  }

  async listQuotes(user: CurrentUser, query: Record<string, unknown>) {
    return this.service.listQuotes(user, query);
  }

  async importValuations(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importValuations(user, body);
  }

  async listValuations(user: CurrentUser, query: Record<string, unknown>) {
    return this.service.listValuations(user, query);
  }

  async importNews(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importNews(user, body);
  }

  async listNews(user: CurrentUser, query: Record<string, unknown>) {
    return this.service.listNews(user, query);
  }

  async listPortfolios(user: CurrentUser) {
    return this.service.listPortfolios(user);
  }

  async savePortfolio(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.savePortfolio(user, body);
  }

  async removePortfolio(user: CurrentUser, id: string) {
    return this.service.removePortfolio(user, parseId(id, '组合 ID'));
  }

  async listImports(user: CurrentUser, query: Record<string, unknown>) {
    return this.service.listImports(user, query);
  }

  async listSnapshots(user: CurrentUser) {
    return this.service.listSnapshots(user);
  }

  async importLoans(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importLoans(user, body);
  }

  async listLoans(user: CurrentUser, query: Record<string, unknown>) {
    return this.service.listLoans(user, query);
  }

  async removeSnapshot(user: CurrentUser, id: string) {
    return this.service.removeSnapshot(user, parseId(id, '快照 ID'));
  }
}
