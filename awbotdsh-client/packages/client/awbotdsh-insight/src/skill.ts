export const INSIGHT_SKILL_NAME = 'awbotdsh-insight'
export const INSIGHT_SKILL_DESCRIPTION = '独立的本机智慧分析工作流：配置采集源、抓取或导入公开数据、计算热点分层与趋势指标、生成快报'
export const INSIGHT_SKILL_WHEN_TO_USE = '用户要分析内容热点、流行趋势、元素/色彩/价格带，或要求把公开页面数据整理成研判报告时使用。'

export const INSIGHT_SKILL_CONTENT = `# 智慧分析（本机独立运行）

所有数据保存在本机 DSH 数据目录，不连接企业平台。网页采集只使用宿主已配置的网页搜索/抓取能力与文本模型；不绕过登录、不采集私密内容、不编造缺失数字。

## 工具分工

- \`insight_overview\`：先看现状（数据源、订阅、最近批次、热点/趋势摘要）。
- \`insight_list_sources\` / \`insight_save_source\` / \`insight_remove_source\`：管理采集对象。
- \`insight_list_subscriptions\` / \`insight_save_subscription\` / \`insight_remove_subscription\`：把数据源按目的组合，设置手动/每天/每周，或删除订阅。
- \`insight_list_runs\`：查看最近批次的状态、抽取/新增/去重条数与失败原因。
- \`insight_collect\`：立即采集；只跑公开页面，失败会给出原因。
- \`insight_import_items\` / \`insight_import_url\`：没有采集通道时手动补数。
- \`insight_list_hotspots\` / \`insight_get_hotspot\`：热点榜单与详情。
- \`insight_trend_metrics\`：元素、色彩、价格带、红蓝海四象限。
- \`insight_generate_report\`：生成并保存快报/趋势报告。

## 热点分析流程

1. 调 \`insight_overview(scope="hotspot")\` 确认是否已有数据源与数据。
2. 没有数据源时先配：\`insight_save_source\`，例如
   - 社媒搜索页：kind=platformSearch，platform=xiaohongshu，keyword=护肤；
   - 自定义网站：kind=customSite，urlTemplate=https://example.com/search?q={keyword}，keyword=护肤。
3. 需要定时就跑 \`insight_save_subscription\`（purpose="hotspot"，sourceIds 指向数据源）；只跑一次可直接 \`insight_collect(scope="hotspot") \`。
4. 用户已有一批数据时优先 \`insight_import_items\`，热点表头：title,url,platform,author,summary,likes,comments,shares,views,publishedAt。
5. 调 \`insight_list_hotspots\` 看分层；对萌芽或上升热点再调 \`insight_get_hotspot\`。
6. 最后 \`insight_generate_report(scope="hotspot")\` 产出快报。

## 趋势分析流程

1. \`insight_overview(scope="trend")\` 确认现状。
2. \`insight_save_source\` 配电商列表页（kind=ecomList/shopPage，platform=taobao，urlTemplate 或 siteUrl），或自定义站点（kind=customSite）。
3. \`insight_save_subscription(purpose="trend-element" | "trend-color" | "trend-commercial", ...)\`。
4. 采集：\`insight_collect(scope="trend")\`；或导入商品行：title,url,platform,shop,price,sales,reviews,elementTags,colors,listedAt。
5. \`insight_trend_metrics\` 看元素/色彩/价格带/四象限。
6. \`insight_generate_report(scope="trend")\`。

## 红线

- 无目的不采集：每个数据源都要有明确的采集目的；热点与趋势的配置互不可见。
- 只采公开页面：需要登录的页面应如实告知用户，不用任何方式绕过。
- 数字只取页面展示值：缺失就留空或说明，不估算、不补造销量、互动与价格。
- 采集与分析解耦：分析只读已落库内容；删掉报告可由数据重算。
`
