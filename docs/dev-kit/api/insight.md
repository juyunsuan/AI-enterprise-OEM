<!-- 自动生成，请勿手改。源：packages/contracts/src；命令：pnpm api:index -->

# 业务域：智慧分析（`insight`）

> 自动派生摘要。完整 schema 在 `docs/api/openapi.json` 按 path 查找；不要整份加载。

| 操作 ID | 方法 | 路径 | 动作 | 读写 | 通道 | 路径参数 | 查询 | 请求体 | 响应 |
|---|---|---|---|---|---|---|---|---|---|
| `InsightAgent_listRuns` | GET | `/enterprise/insight/agent/runs` | 列表运行记录 | 读 | session(会话) |  |  |  | data |
| `InsightAgent_createRun` | POST | `/enterprise/insight/agent/runs` | 新建运行 | 写 | session(会话) |  |  | tool, skillSlug, input, targetKind, hostId | data |
| `InsightAgent_importResult` | POST | `/enterprise/insight/agent/runs/result` | 导入结果 | 写 | session(会话) |  |  | runId, result, usage, artifactPath | data |
| `InsightAgent_updateRun` | POST | `/enterprise/insight/agent/runs/status` | 修改运行 | 写 | session(会话) |  |  | runId, status, error | data |
| `InsightAgent_skills` | GET | `/enterprise/insight/agent/skills` | 技能 | 读 | session(会话) |  |  |  | data |
| `InsightAgent_tools` | GET | `/enterprise/insight/agent/tools` | 工具 | 读 | session(会话) |  |  |  | data |
| `InsightAnalysis_backtest` | POST | `/enterprise/insight/analysis/backtest` | BACKTEST | 写 | session(会话) |  |  | symbols, from, to, benchmarkSymbol, signal, rebalanceEvery, costBps | data |
| `InsightAnalysis_credit` | POST | `/enterprise/insight/analysis/credit` | CREDIT | 写 | session(会话) |  |  | snapshotId, previousSnapshotId | data |
| `InsightAnalysis_optimize` | POST | `/enterprise/insight/analysis/optimize` | 优化 | 写 | session(会话) |  |  | portfolioId, lookbackDays, method, bounds, monteCarloSamples | data |
| `InsightAnalysis_portfolio` | POST | `/enterprise/insight/analysis/portfolio` | PORTFOLIO | 写 | session(会话) |  |  | portfolioId, lookbackDays | data |
| `InsightAnalysis_list` | GET | `/enterprise/insight/analysis/records` | 列表 | 读 | session(会话) |  | kind, limit |  | data |
| `InsightAnalysis_remove` | DELETE | `/enterprise/insight/analysis/records/:id` | 删除 | 写 | session(会话) | id |  |  | data |
| `InsightAnalysis_get` | GET | `/enterprise/insight/analysis/records/:id` | 获取 | 读 | session(会话) | id |  |  | data |
| `InsightAnalysis_export` | POST | `/enterprise/insight/analysis/records/:id/export` | 导出 | 写 | session(会话) | id |  | format | data |
| `InsightAnalysis_research` | POST | `/enterprise/insight/analysis/research` | 研究 | 写 | session(会话) |  |  | symbol, from, to, benchmarkSymbol, newsLimit | data |
| `InsightAsset_parseFile` | POST | `/enterprise/insight/asset/file/parse` | PARSEFILE | 写 | session(会话) |  |  | kind, fileName, contentBase64, ai | data |
| `InsightAsset_listImports` | GET | `/enterprise/insight/asset/imports` | 列表导入 | 读 | session(会话) |  | kind, limit |  | data |
| `InsightAsset_listInstruments` | GET | `/enterprise/insight/asset/instruments` | 列表INSTRUMENTS | 读 | session(会话) |  | keyword, market, assetClass |  | data |
| `InsightAsset_saveInstrument` | POST | `/enterprise/insight/asset/instruments` | 保存INSTRUMENT | 写 | session(会话) |  |  | id, symbol, name, market, assetClass, currency, industry, tags, status | data |
| `InsightAsset_removeInstrument` | DELETE | `/enterprise/insight/asset/instruments/:id` | 删除INSTRUMENT | 写 | session(会话) | id |  |  | data |
| `InsightAsset_listNews` | GET | `/enterprise/insight/asset/news` | 列表NEWS | 读 | session(会话) |  | symbol, from, to, limit |  | data |
| `InsightAsset_importNews` | POST | `/enterprise/insight/asset/news/import` | 导入NEWS | 写 | session(会话) |  |  | rows | data |
| `InsightAsset_listPortfolios` | GET | `/enterprise/insight/asset/portfolios` | 列表PORTFOLIOS | 读 | session(会话) |  |  |  | data |
| `InsightAsset_savePortfolio` | POST | `/enterprise/insight/asset/portfolios` | 保存PORTFOLIO | 写 | session(会话) |  |  | id, name, baseCurrency, benchmarkSymbol, asOfDate, holdings, note | data |
| `InsightAsset_removePortfolio` | DELETE | `/enterprise/insight/asset/portfolios/:id` | 删除PORTFOLIO | 写 | session(会话) | id |  |  | data |
| `InsightAsset_listQuotes` | GET | `/enterprise/insight/asset/quotes` | 列表报价 | 读 | session(会话) |  | symbol, from, to, limit |  | data |
| `InsightAsset_importQuotes` | POST | `/enterprise/insight/asset/quotes/import` | 导入报价 | 写 | session(会话) |  |  | rows, mode | data |
| `InsightAsset_listValuations` | GET | `/enterprise/insight/asset/valuations` | 列表VALUATIONS | 读 | session(会话) |  | symbol, limit |  | data |
| `InsightAsset_importValuations` | POST | `/enterprise/insight/asset/valuations/import` | 导入VALUATIONS | 写 | session(会话) |  |  | rows | data |
| `Insight_listConsultingAnalyses` | GET | `/enterprise/insight/consulting/analyses` | 列表CONSULTINGANALYSES | 读 | session(会话) |  |  |  | data |
| `Insight_removeConsultingAnalysis` | DELETE | `/enterprise/insight/consulting/analyses/:id` | 删除CONSULTING分析 | 写 | session(会话) | id |  |  | data |
| `Insight_consultingAnalysisDetail` | GET | `/enterprise/insight/consulting/analyses/:id` | CONSULTING分析详情 | 读 | session(会话) | id |  |  | data |
| `Insight_consultingAnalyze` | POST | `/enterprise/insight/consulting/analyze` | CONSULTINGANALYZE | 写 | session(会话) |  |  | companyName, industry, frameworks | data |
| `InsightCredit_listLoans` | GET | `/enterprise/insight/credit/loans` | 列表LOANS | 读 | session(会话) |  | snapshotId, industry, page, pageSize |  | data |
| `InsightCredit_listSnapshots` | GET | `/enterprise/insight/credit/snapshots` | 列表SNAPSHOTS | 读 | session(会话) |  |  |  | data |
| `InsightCredit_removeSnapshot` | DELETE | `/enterprise/insight/credit/snapshots/:id` | 删除SNAPSHOT | 写 | session(会话) | id |  |  | data |
| `InsightCredit_importLoans` | POST | `/enterprise/insight/credit/snapshots/import` | 导入LOANS | 写 | session(会话) |  |  | name, asOfDate, sourceFileName, rows | data |
| `Insight_listFdeAnalyses` | GET | `/enterprise/insight/fde/analyses` | 列表FDEANALYSES | 读 | session(会话) |  |  |  | data |
| `Insight_removeFdeAnalysis` | DELETE | `/enterprise/insight/fde/analyses/:id` | 删除FDE分析 | 写 | session(会话) | id |  |  | data |
| `Insight_fdeAnalysisDetail` | GET | `/enterprise/insight/fde/analyses/:id` | FDE分析详情 | 读 | session(会话) | id |  |  | data |
| `Insight_fdeAnalyze` | POST | `/enterprise/insight/fde/analyze` | FDEANALYZE | 写 | session(会话) |  |  | companyName, industry | data |
| `Insight_hotspotDetail` | GET | `/enterprise/insight/hotspot/:id` | HOTSPOT详情 | 读 | session(会话) | id |  |  | data |
| `Insight_reviewHotspot` | POST | `/enterprise/insight/hotspot/:id/review` | 审核HOTSPOT | 写 | session(会话) | id |  | action, targetId, rowIds, name | data |
| `Insight_syncLedger` | POST | `/enterprise/insight/hotspot/ledger/sync` | 同步热点台账 | 写 | session(会话) |  |  |  | data |
| `Insight_listHotspots` | GET | `/enterprise/insight/hotspot/list` | 列表HOTSPOTS | 读 | session(会话) |  | subscriptionId, platform, stage, window, page, pageSize |  | data |
| `Insight_overview` | GET | `/enterprise/insight/hotspot/overview` | 概览 | 读 | session(会话) |  |  |  | data |
| `Insight_listMetrics` | GET | `/enterprise/insight/metrics` | 列表METRICS | 读 | session(会话) |  | metricType, metricKey |  | data |
| `InsightModel_runAbs` | POST | `/enterprise/insight/model/abs/run` | 运行ABS | 写 | session(会话) |  |  | name, input, scenarios | data |
| `InsightModel_importDataset` | POST | `/enterprise/insight/model/datasets/import` | 导入DATASET | 写 | session(会话) |  |  | name, labelColumn, rows | data |
| `InsightModel_buildScorecard` | POST | `/enterprise/insight/model/scorecards/build` | BUILDSCORECARD | 写 | session(会话) |  |  | datasetId, features, bins, l2, baseScore, baseOdds, pdo | data |
| `Insight_listReports` | GET | `/enterprise/insight/reports` | 列表报告 | 读 | session(会话) |  | kind |  | data |
| `Insight_generateReport` | POST | `/enterprise/insight/reports` | 生成热点/趋势快报 | 写 | session(会话) |  |  | kind, windowDays | data |
| `Insight_listRuns` | GET | `/enterprise/insight/runs` | 列表运行记录 | 读 | session(会话) |  | subscriptionId, sourceId, page, pageSize |  | data |
| `InsightRwa_analyze` | POST | `/enterprise/insight/rwa/analyze` | ANALYZE | 写 | session(会话) |  |  | chainId, contract, tokenId | data |
| `InsightRwa_importAssets` | POST | `/enterprise/insight/rwa/assets/import` | 导入资产 | 写 | session(会话) |  |  | rows | data |
| `InsightRwa_importQuotes` | POST | `/enterprise/insight/rwa/quotes/import` | 导入报价 | 写 | session(会话) |  |  | rows | data |
| `InsightRwa_readContract` | POST | `/enterprise/insight/rwa/read-contract` | 读取合同 | 写 | session(会话) |  |  | chainId, rpcUrl, to, data | data |
| `InsightRwa_importSettlements` | POST | `/enterprise/insight/rwa/settlements/import` | 导入结算单 | 写 | session(会话) |  |  | rows | data |
| `InsightRwa_importValuations` | POST | `/enterprise/insight/rwa/valuations/import` | 导入VALUATIONS | 写 | session(会话) |  |  | rows | data |
| `Insight_getSettings` | GET | `/enterprise/insight/settings` | 获取设置 | 读 | session(会话) |  |  |  | data |
| `Insight_saveSettings` | POST | `/enterprise/insight/settings` | 保存设置 | 写 | session(会话) |  |  |  | data |
| `Insight_listSkills` | GET | `/enterprise/insight/skills` | 列表技能 | 读 | session(会话) |  |  |  | data |
| `Insight_listSources` | GET | `/enterprise/insight/sources` | 列表数据源 | 读 | session(会话) |  | purpose |  | data |
| `Insight_saveSource` | POST | `/enterprise/insight/sources` | 保存数据源 | 写 | session(会话) |  |  |  | data |
| `Insight_removeSource` | DELETE | `/enterprise/insight/sources/:id` | 删除数据源 | 写 | session(会话) | id |  |  | data |
| `Insight_listSubscriptions` | GET | `/enterprise/insight/subscriptions` | 列表SUBSCRIPTIONS | 读 | session(会话) |  |  |  | data |
| `Insight_saveSubscription` | POST | `/enterprise/insight/subscriptions` | 保存SUBSCRIPTION | 写 | session(会话) |  |  |  | data |
| `Insight_removeSubscription` | DELETE | `/enterprise/insight/subscriptions/:id` | 删除SUBSCRIPTION | 写 | session(会话) | id |  |  | data |
| `Insight_collectNow` | POST | `/enterprise/insight/subscriptions/:id/collect` | 立即采集订阅内容 | 写 | session(会话) | id |  |  | data |
| `Insight_toggleSubscription` | POST | `/enterprise/insight/subscriptions/:id/toggle` | 启停SUBSCRIPTION | 写 | session(会话) | id |  | status | data |
| `Insight_trendAnalysis` | GET | `/enterprise/insight/trends/analysis` | 趋势分析 | 读 | session(会话) |  | windowDays, dimension, platform, keyword |  | data |
| `Insight_generateDeck` | POST | `/enterprise/insight/trends/deck` | 生成DECK | 写 | session(会话) |  |  | windowDays, format, template, brandName | data |
| `Insight_deriveStyle` | POST | `/enterprise/insight/trends/derive` | DERIVESTYLE | 写 | session(会话) |  |  | anchor, category, imageUrl, windowDays, withImages | data |
| `Insight_trendExport` | POST | `/enterprise/insight/trends/export` | 趋势导出 | 写 | session(会话) |  |  | windowDays, dimension | data |
| `Insight_trendsOverview` | GET | `/enterprise/insight/trends/overview` | 趋势概览 | 读 | session(会话) |  |  |  | data |
| `Insight_listTrendRuns` | GET | `/enterprise/insight/trends/runs` | 列表趋势运行记录 | 读 | session(会话) |  | subscriptionId, sourceId, page, pageSize |  | data |
| `Insight_listTrendSources` | GET | `/enterprise/insight/trends/sources` | 列表趋势数据源 | 读 | session(会话) |  | purpose |  | data |
| `Insight_saveTrendSource` | POST | `/enterprise/insight/trends/sources` | 保存趋势数据源 | 写 | session(会话) |  |  |  | data |
| `Insight_removeTrendSource` | DELETE | `/enterprise/insight/trends/sources/:id` | 删除趋势数据源 | 写 | session(会话) | id |  |  | data |
| `Insight_listTrendSubscriptions` | GET | `/enterprise/insight/trends/subscriptions` | 列表趋势SUBSCRIPTIONS | 读 | session(会话) |  |  |  | data |
| `Insight_saveTrendSubscription` | POST | `/enterprise/insight/trends/subscriptions` | 保存趋势SUBSCRIPTION | 写 | session(会话) |  |  |  | data |
| `Insight_removeTrendSubscription` | DELETE | `/enterprise/insight/trends/subscriptions/:id` | 删除趋势SUBSCRIPTION | 写 | session(会话) | id |  |  | data |
| `Insight_collectTrendNow` | POST | `/enterprise/insight/trends/subscriptions/:id/collect` | 采集趋势立即 | 写 | session(会话) | id |  |  | data |
| `Insight_toggleTrendSubscription` | POST | `/enterprise/insight/trends/subscriptions/:id/toggle` | 启停趋势SUBSCRIPTION | 写 | session(会话) | id |  | status | data |
| `Insight_tagAssets` | POST | `/enterprise/insight/trends/tag-assets` | 批量视觉打标资产 | 写 | session(会话) |  |  | limit | data |

返回 `INDEX.md`。

