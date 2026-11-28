import { endpoints } from "@enterprise/contracts";
import type { InsightAnalysisRow } from "@enterprise/contracts";
import { endpoint } from "./endpoint";

export type { InsightAnalysisRow };

export const insightAnalysisApi = {
  research: endpoint(endpoints.InsightAnalysis_research, { timeoutMs: 180000 }),
  portfolio: endpoint(endpoints.InsightAnalysis_portfolio, { timeoutMs: 180000 }),
  optimize: endpoint(endpoints.InsightAnalysis_optimize, { timeoutMs: 180000 }),
  backtest: endpoint(endpoints.InsightAnalysis_backtest, { timeoutMs: 180000 }),
  credit: endpoint(endpoints.InsightAnalysis_credit, { timeoutMs: 180000 }),
  records: endpoint(endpoints.InsightAnalysis_list),
  record: endpoint(endpoints.InsightAnalysis_get),
  removeRecord: endpoint(endpoints.InsightAnalysis_remove),
  exportRecord: endpoint(endpoints.InsightAnalysis_export, { timeoutMs: 180000 }),
  importDataset: endpoint(endpoints.InsightModel_importDataset, { timeoutMs: 180000 }),
  buildScorecard: endpoint(endpoints.InsightModel_buildScorecard, { timeoutMs: 180000 }),
  runAbs: endpoint(endpoints.InsightModel_runAbs, { timeoutMs: 180000 }),
  importRwaAssets: endpoint(endpoints.InsightRwa_importAssets),
  importRwaValuations: endpoint(endpoints.InsightRwa_importValuations),
  importRwaQuotes: endpoint(endpoints.InsightRwa_importQuotes),
  importRwaSettlements: endpoint(endpoints.InsightRwa_importSettlements),
  analyzeRwa: endpoint(endpoints.InsightRwa_analyze),
  readRwaContract: endpoint(endpoints.InsightRwa_readContract, { timeoutMs: 20000 }),
  skills: endpoint(endpoints.InsightAgent_skills),
  tools: endpoint(endpoints.InsightAgent_tools),
  runs: endpoint(endpoints.InsightAgent_listRuns),
  createRun: endpoint(endpoints.InsightAgent_createRun),
  updateRun: endpoint(endpoints.InsightAgent_updateRun),
  importResult: endpoint(endpoints.InsightAgent_importResult),
};
