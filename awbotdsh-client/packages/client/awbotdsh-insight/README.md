# 智慧分析（AWBotDSH 独立插件）

## Summary

独立运行在 AWBotDSH 客户端的智慧分析插件：配置公开页面数据源，抓取或导入内容与商品，计算热点分层和趋势指标，生成 AI 或规则式快报；数据、报告与采集配置保存在本机，只调用宿主模型与网页能力，不连接企业平台。

在 AWBotDSH 客户端里独立运行的全域内容热点分析与流行趋势分析。数据、报告和采集配置全部保存在本机 `$DSH_HOME/awbotdsh-insight`，不连接企业平台，也不依赖平台的采集通道。

## 功能

- **全域内容热点分析**：配置关键词搜索页/话题页/博主主页/自定义网站源头，采集公开内容的标题、摘要与互动展示值；按关键词聚合成热点，计算热度分与阶段（萌芽/上升/峰值/衰退），提供大盘、榜单、详情、内容库与 AI 快报。
- **流行趋势分析**：配置电商列表页/店铺页/自定义网站源头，采集商品价格、销量、评价与元素/色彩标签；计算元素热度、色彩占比、价格带、上新占比与红蓝海四象限。
- **采集方式**：宿主网页搜索/抓取 + 宿主模型抽取公开页面；也可粘贴 CSV/JSON 或抓取单个公开链接。按 URL 幂等去重，每一轮都留下采集批次。
- **本机定时**：订阅可设为每天/每周；插件进程存活时每分钟检查一次，到点采集。
- **Agent 可调用**：注册 `insight_*` 工具与 `awbotdsh-insight` 技能，模型可完成“查现状 → 配数据源 → 采集/导入 → 出热点/趋势 → 生成报告”的完整流程。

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
- 报告镜像：`$DSH_HOME/awbotdsh-insight/reports/*.md`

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
- `src/routes.ts`：`/insight` 面板与 `/api/insight/*` 接口。
- `src/client/`：侧栏面板与设置页入口。
- `panel/`：无构建依赖的本机面板（HTML/CSS/JS，中英文文案）。

## 许可

MIT

## Model Experience

### Tools and skill

#### What the model sees

Sixteen `insight_*` tools expose the local workflow: inspect sources, subscriptions, runs and analysis; save or delete sources and subscriptions; collect or import rows; list and inspect hotspots; search collected rows; read trend metrics; and generate a report. A runtime skill, `awbotdsh-insight`, teaches the same order (inspect → configure → collect/import → analyze → report) and the public-page/no-fabrication constraints. Tool results carry compact summaries and actionable errors; the report tool returns at most 12,000 characters and marks truncation.

#### Token effect

Tool declarations are present whenever the plugin is mounted. Each collection, import, query, or report call appends only its bounded result; stored rows and reports are not injected automatically. The skill body is loaded only when the model invokes it.

#### KV Cache effect

Tool declarations remain stable for a plugin version, so routine collection and analysis do not rewrite the prompt prefix. Tool results append to the transcript; switching the model or the selected provider starts a new route and therefore a new cache prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Web collection requires a usable host `ctx.web` search or fetch provider. Login walls and unknown page structures fail with an actionable message; the plugin never bypasses authentication.
- Hotspot grouping uses explicit keywords and a keyword union-find. It does not perform vector clustering, so one broad keyword can merge unrelated items; users can split them by supplying narrower keywords.
- Color analysis accepts hex values and a fixed set of common color names. Image-based dominant-color extraction is not included; import or extraction must supply colors, or values stay empty rather than guessed.
- AI reports use the host model gateway. Without a configured model the plugin writes a rule-based Markdown report; it does not produce PPTX, PDF, or slide decks.
- The local JSON store rolls off the oldest rows past 20,000 contents, 20,000 products, 2,000 runs, and 500 reports. It performs no cross-device sync and no compaction of historical batches.
- The panel lists the latest 200 rows per query and has no virtualized table or dedicated mobile layout; very large queries rely on search or export instead.
- Automated browser profiles and logged-in session reuse are out of scope. Scheduled collection runs only while the DSH client process is alive; missed runs are not backfilled.
