export const MARKETING_SKILL_NAME = 'awbotdsh-marketing'
export const MARKETING_SKILL_DESCRIPTION = 'AWBotDSH 营销工具：GEO 可见度、营销技能库、出海导航、多平台内容分发、AI 获客、达人建联与 Google 潜客。'
export const MARKETING_SKILL_WHEN = '用户要做品牌 GEO 监测、营销内容生成、多平台分发、线索评分/触达/跟进、达人建联或网页潜客挖掘时使用。'

export const MARKETING_SKILL_CONTENT = String.raw`# AWBotDSH 营销工具（Agent 入口）

这个插件把营销工作台与本地数据暴露为一组 Agent 工具；面板是同一套数据的视图。

## 边界

- 文本生成、评分、平台文案、潜客整理统一走宿主模型网关（ctx.llm）；插件不保存模型 Key。
- 潜客与达人发现使用宿主搜索能力（ctx.web.search），不需要额外搜索 Key。
- 内容分发、触达均为**半自动**：插件生成文案并给出发布/联系入口，实际发布或发送由用户在自己的账号里确认；不要声称已经自动发布。
- 所有数据保存在 $DSH_HOME/awbotdsh-marketing，不访问企业平台。

## 工具

1. marketing_geo：GEO 项目、问题、报告、立即采集、自动采集开关。
2. marketing_skill：列出/运行营销技能；运行结果进入内容资产。
3. marketing_distribute：内容台账、生成平台文案、回写发布结果与效果。
4. marketing_leads：线索保存/评分/触达话术/跟进；google_prospect 搜索公开网页整理候选潜客，kol_prospect 搜索候选达人，import 批量沉淀。
5. marketing_nav：出海导航分类与站点增删查、JSON 目录导入。

## 推荐流程

- GEO：先 marketing_geo(action=projects) 看项目；没有就 create_project；录入问题后 collect_now 或开启自动采集；用 report 读指标与缺口。
- 内容：marketing_skill 先 list 选技能，再 run；需要多平台时 marketing_distribute 创建台账并 generate，然后把用户引导到面板复制/打开发布页。
- 获客：marketing_leads 保存或导入线索 → score → outreach 生成话术 → followup 建跟进；发送由用户完成。
- 达人：kol_prospect 搜索候选达人 → import(type=KOL) → score → outreach 生成建联话术 → followup 建跟进。
- Google 潜客：google_prospect → 从 candidates 里挑选 → import(type=GOOGLE)。

## 失败处理

- 没有可用的平台模型配置时，明确提示用户先在平台「模型服务 → 模型设置」配置豆包等渠道，再连接 AWBotDSH 并同步到「GEO → 模型绑定」，不要伪造文案或评分。
- 搜索无结果时如实说明，并建议放宽关键词或改用手工新增线索。
`
