import { parseId } from '../common/parse-id';
import type { CurrentUser } from '../auth/current-user';
import { InsightAnalysisService } from './analysis.service';

export class InsightAnalysisController {
  constructor(private readonly service: InsightAnalysisService) {}

  research(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.research(user, body);
  }
  portfolio(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.portfolio(user, body);
  }
  optimize(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.optimize(user, body);
  }
  backtest(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.backtest(user, body);
  }
  credit(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.credit(user, body);
  }
  list(user: CurrentUser, query: Record<string, unknown>) {
    return this.service.listAnalyses(user, query);
  }
  get(user: CurrentUser, id: string) {
    return this.service.getAnalysis(user, parseId(id, '分析 ID'));
  }
  remove(user: CurrentUser, id: string) {
    return this.service.removeAnalysis(user, parseId(id, '分析 ID'));
  }
  export(user: CurrentUser, id: string, body: Record<string, unknown>) {
    return this.service.exportAnalysis(user, parseId(id, '分析 ID'), body);
  }

  importDataset(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importDataset(user, body);
  }
  buildScorecard(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.buildScorecard(user, body);
  }
  runAbs(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.runAbs(user, body);
  }

  importAssets(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importRwaAssets(user, body);
  }
  importValuations(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importRwaValuations(user, body);
  }
  importQuotes(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importRwaQuotes(user, body);
  }
  importSettlements(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importRwaSettlements(user, body);
  }
  analyze(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.analyzeRwa(user, body);
  }
  readContract(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.readRwaContract(user, body);
  }

  skills() {
    return this.service.listSkills();
  }
  tools() {
    return this.service.listTools();
  }
  listRuns(user: CurrentUser) {
    return this.service.listAgentRuns(user);
  }
  createRun(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.createAgentRun(user, body);
  }
  updateRun(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.updateAgentRun(user, body);
  }
  importResult(user: CurrentUser, body: Record<string, unknown>) {
    return this.service.importAgentResult(user, body);
  }
}
