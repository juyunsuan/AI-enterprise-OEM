# 智慧分析（AWBotDSH 独立插件）

## Summary

独立运行在 AWBotDSH 客户端的智慧分析插件：配置公开页面数据源，抓取或导入内容与商品，计算热点分层和趋势指标，生成 AI 或规则式快报；数据、报告与采集配置保存在本机，并可选加入共享大数据网络（P2P 分片）与官方数据通道。

在 AWBotDSH 客户端里独立运行的全域内容热点分析与流行趋势分析。运行口径是「本机为主 + 共享网络 + 官方兜底」：基础采集、分析与报告全部在本机完成（`$DSH_HOME/awbotdsh-insight`）；加入共享大数据网络后可按数据集查询成员贡献的分片；需要新鲜度或敏感补全时走官方通道（本机配置 AIPDD API Key）。

## 功能

- **全域内容热点分析**：配置关键词搜索页/话题页/博主主页/自定义网站源头，采集公开内容的标题、摘要与互动展示值；按关键词聚合成热点，计算热度分与阶段（萌芽/上升/峰值/衰退），提供大盘、榜单、详情、内容库与 AI 快报。
- **流行趋势分析**：配置电商列表页/店铺页/自定义网站源头，采集商品价格、销量、评价与元素/色彩标签；计算元素热度、色彩占比、价格带、上新占比与红蓝海四象限。
- **采集方式**：宿主网页搜索/抓取 + 宿主模型抽取公开页面；也可粘贴 CSV/JSON 或抓取单个公开链接。按 URL 幂等去重，每一轮都留下采集批次。
- **媒体接口采集（可选，按次计费）**：设置里开启后，小红书 / 抖音 / 微信公众号的热点搜索源改走 `awbotdsh-api-link` 的媒体接口（`awbotdshMediaApi`），直接得到平台返回的标题、作者与互动量，不再依赖页面结构；默认关闭，每次成功查询计一次（空结果与续页同样计费），定时订阅会持续消耗积分或 AWcoin。接口能力插件未安装或开关关闭时保持网页搜索。
- **评论信号分析**：`insight_analyze_comments` 读取一条内容的公开评论，返回需求词频、提问占比与高赞样本，帮助判断受众痛点。规则统计不是情绪判断；公众号只回精选评论、抖音只认 aweme_id；结果不落库，续页另计费。
- **本机定时**：订阅可设为每天/每周；插件进程存活时每分钟检查一次，到点采集。
- **Agent 可调用**：注册 `insight_*` 工具与 `awbotdsh-insight` 技能，模型可完成“查现状 → 配数据源 → 采集/导入 → 出热点/趋势 → 生成报告”的完整流程。
- **潜客数据挖掘（P2P 业务）**：原营销工具「AI 获客」迁入。按共享大数据集与字段白名单查询企业 / 买家 / 商务人士 / 达人 / POI 行，映射为候选潜客并沉淀到本机潜客池，再做 AI 意向评分、触达话术、状态管理与 CSV 导出；查询同受分片存储与做种义务闸门约束，不降级、不伪造。
- **共享大数据（P2P 分片）**：按 Origin 协议 v1 接入数据集 Registry/Manifest；分片以不可变 SQLite 文件下载、逐片与整片双重校验；本机持有并通过完整性复核、做种监听在线、心跳新鲜后才解锁 `bigdata_*` 查询——分片的存储与运营由成员自己承担，无贡献不得索取。支持贡献回流（provenance 强制声明）、服务统计、结果水印台账与吊销。
- **官方数据小工具**：把平台营销工具的只读数据能力拆成 12 个 `insight_*` 细粒度工具（获客线索/看板、SEO 关键词与聚类、排名历史、竞品概览、BI 数据集与问数、内容库、分发内容、营销上下文、GEO 报告），走官方通道并使用与供需插件共用的 AIPDD API Key；全部延迟加载，避免挤占上下文。
- **电商情报（本机 + 共享）**：从已采集内容做精选/热点排序、电商日报与达人库聚合；热度 = `10×log10(1+赞+3×评+5×转) × 时间衰减`。提供 `insight_intel_feed/digest/creators` 三个延迟加载工具，不访问第三方数据站。
- **多数据源、同一份库**：本机采集、手动导入/抓取、P2P 共享层都写入同一份本机库；分析只读本机库。共享层是可选来源，停用或不可达时采集、导入、热点、趋势与电商情报照常可用。采集会自动入贡献队列，贡献需来源声明，查询共享层需先完成分片存储与做种义务。

## 安装

默认随 AWBotDSH 客户端内置（`DEFAULT_PROFILE_PLUGINS` + `packages/bundle/web-app` 依赖），启动后侧栏出现「智慧分析」。

手动安装：

```sh
dsh plugin --profile web add /绝对路径/awbotdsh-client/packages/client/awbotdsh-insight
```

## 使用

1. 打开侧栏「智慧分析」，选择「热点分析」或「趋势分析」。
2. 在「采集数据源」新增源头；平台社交页面填关键词，电商/自定义站点填 URL 模板或站点地址。
3. 「采集订阅」把同目的数据源组合成每天/每周任务，或直接点「立即采集」。
4. 没有采集通道时用「手动导入」粘贴 CSV/JSON，或「抓取单个链接」。
5. 在「大盘 / 榜单 / 元素 / 色彩 / 价格带 / 四象限」查看结果，「AI 快报」生成报告。

未配置模型时报告自动降级为规则式版本，不会失败。插件只调用宿主 `ctx.llm` 与 `ctx.web`，不保存任何模型密钥。

## 数据

- 数据库：`$DSH_HOME/awbotdsh-insight/store.json`
- 设置：`$DSH_HOME/awbotdsh-insight/settings.json`
- 共享层贡献/同步台账：`$DSH_HOME/awbotdsh-insight/corpus.json`（收藏在 `store.json`）
- 报告镜像：`$DSH_HOME/awbotdsh-insight/reports/*.md`
- 大数据：`$DSH_HOME/awbotdsh-insight/bigdata/`（`state.db` 状态库、`shards/{dataset}/{dim_key}/{dim_hash}/r{rev}.sqlite` 只读分片、`deltas/` 增量、`wm_{peer}.sqlite` 水印台账、`settings.json` 大数据配置、Registry/Manifest 缓存）

大数据配置只保存非敏感参数；成员令牌、peer_key、配对密钥与平台 Key 都保存在宿主凭据服务，不写入状态库或日志。

页面和接口仅宿主所有者可访问。网页采集只处理公开页面，不绕过登录，不采集私信或登录后可见内容。

## 开发

```sh
pnpm --filter @aipdd/dsh-awbotdsh-insight check   # tsc -b
pnpm --filter @aipdd/dsh-awbotdsh-insight test    # vitest
pnpm --filter @aipdd/dsh-awbotdsh-insight bundle  # lib/index.js + lib/client.js
```

主要目录：

- `src/index.ts`：插件入口，注册服务、路由、工具与技能。
- `src/service.ts` / `src/collector.ts`：作用域校验、采集、导入、去重与调度。
- `src/analysis.ts` / `src/report.ts`：热点与趋势计算、AI/规则报告。
- `src/intel/`：电商情报的排序、日报与达人聚合（`/api/insight/intel/*`、`insight_intel_*`）。
- `src/prospect/`：潜客数据挖掘（`/api/insight/prospect/*`、`insight_prospect_*`），业务数据来自 P2P 分片。
- `src/corpus/`：共享数据层贡献与同步（`/api/insight/corpus/*`），把本机行写入 P2P 数据集并把共享行导回本机库。
- `src/routes.ts`：`/insight` 面板与 `/api/insight/*` 接口。
- `src/client/`：侧栏面板与设置页入口。
- `panel/`：无构建依赖的本机面板（HTML/CSS/JS，中英文文案）。

## 许可

MIT

## Model Experience

### Tools and skill

#### What the model sees

Sixteen local `insight_*` tools expose the collection/analysis workflow; five `bigdata_*` tools expose dataset listing, gated queries, shard status, contribution and network aggregates; three `insight_prospect_*` tools mine shared datasets and manage the local prospect pool; twelve `insight_*` data tools proxy the platform marketing read APIs (acquisition, SEO, BI, content, distribution, marketing context, GEO report). inspect sources, subscriptions, runs and analysis; save or delete sources and subscriptions; collect or import rows; list and inspect hotspots; search collected rows; read trend metrics; and generate a report. A runtime skill, `awbotdsh-insight`, teaches the same order (inspect → configure → collect/import → analyze → report) and the public-page/no-fabrication constraints. Tool results carry compact summaries and actionable errors; the report tool returns at most 12,000 characters and marks truncation.

#### Token effect

Local tool declarations are present whenever the plugin is mounted; the twelve platform data tools declare `deferLoading` and only load on first use. Each call appends only its bounded result (platform list results are array-capped); stored rows, shards and reports are not injected automatically. The skill body is loaded only when the model invokes it.

#### KV Cache effect

Tool declarations remain stable for a plugin version, so routine collection and analysis do not rewrite the prompt prefix. Tool results append to the transcript; switching the model or the selected provider starts a new route and therefore a new cache prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Web collection requires a usable host `ctx.web` search or fetch provider. Login walls and unknown page structures fail with an actionable message; the plugin never bypasses authentication.
- The optional media API channel is off by default and billed per successful call (empty results and each cursor page count as calls). Scheduled subscriptions keep spending points or the user's own AWcoin while enabled; the plugin performs no automatic fallback to web search after a failed media call, so a charged failure stays visible.
- Hotspot grouping uses explicit keywords and a keyword union-find. It does not perform vector clustering, so one broad keyword can merge unrelated items; users can split them by supplying narrower keywords.
- Color analysis accepts hex values and a fixed set of common color names. Image-based dominant-color extraction is not included; import or extraction must supply colors, or values stay empty rather than guessed.
- AI reports use the host model gateway. Without a configured model the plugin writes a rule-based Markdown report; it does not produce PPTX, PDF, or slide decks.
- The local JSON store rolls off the oldest rows past 20,000 contents, 20,000 products, 2,000 runs, and 500 reports. It performs no cross-device sync and no compaction of historical batches.
- The panel lists the latest 200 rows per query and has no virtualized table or dedicated mobile layout; very large queries rely on search or export instead.
- Automated browser profiles and logged-in session reuse are out of scope. Scheduled collection runs only while the DSH client process is alive; missed runs are not backfilled.
- The ecommerce intel and trend/hotspot analyses read the same local database; shared rows only enter it through an explicit `corpus/sync`, and the P2P query requires the local shard-storage and seeding duty. If Origin is unreachable or the local node has not joined, sync fails with an actionable message and local analysis continues. Creator follower counts are not invented; ranking uses content count and interaction only.
- P2P shards follow Origin protocol v1 and were verified against the running Origin service: Ed25519 manifest/registry signatures (`canonical_json` = sorted keys, compact separators, UTF-8), Merkle roots (SHA-256 over concatenated piece digests, odd leaf duplicated), piece/delta paths and `X-Piece-Sha256`/`X-Delta-Sha256` headers, register/heartbeat (bearer token, `revocation_seq`, nested watermarks, storage challenges), flat `/api/{dataset}/query` bodies, and the peer `{data:{rows,total}}` response shape. A signature mismatch fails closed: the manifest is not cached and shards are not indexed.
- The OEM owner API runs on a dedicated loopback listener (`127.0.0.1:{ownerPort}`, default 47653) serving `POST /bigdata/query` and `GET /bigdata/status`; every call needs the pairing key from the Big Data tab. The panel itself uses the host-session route `/api/insight/bigdata/*`. The MCP surface is mounted at `/insight/mcp` (not `/mcp`) to avoid colliding with host routes.
- Origin's per-member watermark overlay (`/p2p/overlay`) is downloaded on first join and stored as `wm_{peer}.sqlite` for file-level traceability; the query engine does not ATTACH it, so leak tracing still relies on the local result-watermark ledger and Origin-side download logs.
- Direct peer piece transfer depends on placement hints from Origin `assign`; with no placements the downloader uses Origin pieces (always reachable) and Origin relay, so early network operation does not require inbound NAT.
- Queries are answered only from shards whose shard dimension matches the filter (for example `kol/channel/...` answers `channel` filters). A dataset-dimension filter that matches no held shard returns `P2P_SHARD_NOT_HELD`; the service then falls back to the official channel when a platform key is configured.
- Seeding is an obligation, not a toggle: there is deliberately no "pause seeding" or "idle-only seeding" switch. Members may lower quotas (QPS, bandwidth, disk) but not stop serving while joined; leaving is an explicit exit (keep or delete shards).
- Local shard files can always be read directly from disk by the OS user; the result watermark ledger and Origin watermarks provide traceability, not prevention.
- Contribution is off by default. Enabling it uploads inbox events with mandatory provenance; the client rejects incomplete declarations locally rather than sending them.
- Direct peer discovery is limited to Origin-provided `assign` and placement hints; the client does not crawl peers, and NAT-unreachable peers rely on Origin relay.
