import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tools'
import { registerBigdataMcp } from './bigdata/mcp.ts'
import { registerBigdataRoutes } from './bigdata/routes.ts'
import { BigDataService } from './bigdata/service.ts'
import { bigdataTools } from './bigdata/tools.ts'
import { CorpusService } from './corpus/service.ts'
import { IntelService } from './intel/service.ts'
import { intelTools } from './intel/tools.ts'
import { createLlmRunner } from './llm.ts'
import { commentSignalTools } from './media-comments.ts'
import { createMarketingTools } from './marketing/tools.ts'
import { ProspectService } from './prospect/service.ts'
import { prospectTools } from './prospect/tools.ts'
import { registerRoutes } from './routes.ts'
import { apply as applyKnowledge } from './knowledge/index.ts'
import { InsightService } from './service.ts'
import { INSIGHT_SKILL_CONTENT, INSIGHT_SKILL_DESCRIPTION, INSIGHT_SKILL_NAME, INSIGHT_SKILL_WHEN_TO_USE } from './skill.ts'
import { insightTools } from './tools.ts'

export const name = 'awbotdsh-insight'
export const inject = ['webServer', 'credentials', 'llm', 'web', 'agentDefaultModel', 'tools', 'skills']

/** 智慧分析宿主端：本机数据、独立面板、网页采集与本机定时任务；大数据分片为可选叠加层。 */
export async function apply(ctx: Context): Promise<void> {
  const service = await InsightService.create(ctx)
  ctx.effect(() => () => { service.dispose() })
  const intel = IntelService.create(service.storeHandle)
  for (const definition of insightTools(service)) {
    ctx.effect(() => ctx.tools.register(definition))
  }

  // 评论信号分析：一次调用起读取公开评论，按需求词与提问占比统计
  for (const definition of commentSignalTools(service)) {
    ctx.effect(() => ctx.tools.register(definition))
  }

  // 电商情报：只基于本机采集与共享层同步的行做排序、日报与达人聚合
  for (const definition of intelTools(intel)) {
    ctx.effect(() => ctx.tools.register(definition))
  }

  // 营销数据工具走官方通道，凭据缺失时工具本身会返回可行动错误，不影响注册
  try {
    for (const definition of await createMarketingTools(ctx)) {
      ctx.effect(() => ctx.tools.register(definition))
    }
  } catch (error) {
    ctx.logger.warn(`营销数据工具未注册：${error instanceof Error ? error.message : String(error)}`)
  }

  // 大数据层失败（如宿主缺 node:sqlite 或数据目录不可写）不阻断既有的热点/趋势能力
  let bigdata: BigDataService | null = null
  try {
    bigdata = await BigDataService.create(ctx)
    ctx.effect(() => () => { bigdata?.dispose() })
    bigdata.start()
    registerBigdataRoutes(ctx, bigdata)
    registerBigdataMcp(ctx, bigdata)
    for (const definition of bigdataTools(bigdata)) {
      ctx.effect(() => ctx.tools.register(definition))
    }
  } catch (error) {
    ctx.logger.warn(`大数据模块未启用：${error instanceof Error ? error.message : String(error)}`)
  }

  // 潜客数据挖掘始终注册：大数据不可用时返回可行动错误，而不是让面板落到不存在的接口
  const prospect = new ProspectService(
    service.storeHandle,
    () => bigdata,
    createLlmRunner(ctx, () => service.getSettings()),
  )
  for (const definition of prospectTools(prospect)) {
    ctx.effect(() => ctx.tools.register(definition))
  }

  // 共享数据层：贡献本机采集、同步共享行；热点/趋势/电商情报读同一份本机库
  // bigdata 为 null 时共享层自动降级为“只有本机数据”，采集与分析不受影响
  const corpus = await CorpusService.create(service.storeHandle, bigdata)
  registerRoutes(ctx, service, intel, corpus, prospect)

  // 知识库：原 awbotdsh-knowledge 已并入本插件；保留 awbotdshKnowledge 服务与 knowledge_* 工具契约。
  await applyKnowledge(ctx)

  ctx.effect(() => ctx.skills.register({
    name: INSIGHT_SKILL_NAME,
    description: INSIGHT_SKILL_DESCRIPTION,
    source: 'runtime',
    content: INSIGHT_SKILL_CONTENT,
    whenToUse: INSIGHT_SKILL_WHEN_TO_USE,
  }))
  ctx.logger.info('智慧分析已启用：/insight（本机为主 + 共享网络 + 官方兜底）')
}
