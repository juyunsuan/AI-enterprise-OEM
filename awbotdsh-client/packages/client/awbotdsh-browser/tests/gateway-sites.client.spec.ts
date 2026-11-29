/**
 * 站点会话标识的取证口径：只从 URL 形态里取，取不到就是"未证实"。
 *
 * 这一条决定账本敢不敢只发增量，所以两侧都要钉住：形态漏读会退化成永远整段重发（慢但安全），
 * 形态误读会把无关路径当会话 id，下一轮真站就会少发历史、答非所问。
 */
import { describe, expect, it } from 'vitest'
import { deepSeekSite, siteSessionFromHref, sitesFor, unwiredSites, WEB_CONTEXT_WINDOW } from '../src/gateway/sites.ts'

const recipe = {
  id: 'deepseek',
  startUrl: 'https://chat.deepseek.com/',
  hosts: ['chat.deepseek.com'],
  input: ['textarea'],
  send: ['button[aria-label="发送"]'],
}

describe('站点会话标识只认 URL 形态', () => {
  it('路径形态 /c/<id>', () => {
    expect(siteSessionFromHref('https://chat.deepseek.com/c/6f1a2b3c-4d5e-6f70')).toBe('6f1a2b3c-4d5e-6f70')
  })

  it('哈希形态 #/c/<id>', () => {
    expect(siteSessionFromHref('https://chat.deepseek.com/#/c/6f1a2b3c4d5e')).toBe('6f1a2b3c4d5e')
  })

  it('查询形态 ?conversations=<id>，后面还能带别的参数', () => {
    expect(siteSessionFromHref('https://chat.deepseek.com/?conversations=6f1a2b3c4d5e&x=1')).toBe('6f1a2b3c4d5e')
  })

  it('查询里的 chat_id / session_id 同样算证据', () => {
    expect(siteSessionFromHref('https://chat.deepseek.com/?chat_id=abcdef123456')).toBe('abcdef123456')
    expect(siteSessionFromHref('https://chat.deepseek.com/?session_id=abcdef123456')).toBe('abcdef123456')
  })

  it('首页与无关路径一律读不到，不许把站点名当成会话', () => {
    expect(siteSessionFromHref('')).toBe('')
    expect(siteSessionFromHref('https://chat.deepseek.com/')).toBe('')
    expect(siteSessionFromHref('https://www.deepseek.com/')).toBe('')
    expect(siteSessionFromHref('https://chat.deepseek.com/zh/settings')).toBe('')
    expect(siteSessionFromHref('https://chat.deepseek.com/api/v0/chat/completion')).toBe('')
  })

  it('过短或过长的形态不当会话 id：宁可回到整段重发', () => {
    expect(siteSessionFromHref('https://chat.deepseek.com/c/abc12')).toBe('')
    expect(siteSessionFromHref('https://chat.deepseek.com/c/' + 'a'.repeat(65))).toBe('')
  })

  it('带查询串的哈希路径也能取到', () => {
    expect(siteSessionFromHref('https://chat.deepseek.com/c/6f1a2b3c4d5e?isReinit=1')).toBe('6f1a2b3c4d5e')
  })
})

describe('DeepSeek 接入只回报读到的会话标识', () => {
  it('读到 href 就给出标识，读不到给空串', async () => {
    const site = deepSeekSite(recipe)
    const read = site.readSiteSession
    if (read === undefined) throw new Error('站点定义缺少 readSiteSession')
    expect(await read({ evaluate: async (_expression: string, _signal?: AbortSignal) => 'https://chat.deepseek.com/c/6f1a2b3c4d5e' } as never, new AbortController().signal)).toBe('6f1a2b3c4d5e')
    expect(await read({ evaluate: async (_expression: string, _signal?: AbortSignal) => 'https://chat.deepseek.com/' } as never, new AbortController().signal)).toBe('')
  })

  it('页面读取失败不抛错，空串让账本继续整段重发', async () => {
    const site = deepSeekSite(recipe)
    const read = site.readSiteSession
    if (read === undefined) throw new Error('站点定义缺少 readSiteSession')
    expect(await read({ evaluate: async (_expression: string, _signal?: AbortSignal) => { throw new Error('页面已关闭') } } as never, new AbortController().signal)).toBe('')
  })
})

describe('未接入站点要说明原因', () => {
  it('已接入的不出现，未接入的带原因', () => {
    const list = unwiredSites([
      { id: 'deepseek', name: 'DeepSeek', startUrl: '', hosts: [], input: [], send: [] },
      { id: 'wenxin', name: '文心一言', startUrl: '', hosts: [], input: [], send: [] },
      { id: 'kimi', name: 'Kimi', startUrl: '', hosts: [], input: [], send: [] },
    ])
    // 文心已有专用解析器，只剩没取证记录的站算"未接入"（仅信息提示，不影响可选）
    expect(list.map(item => item.id)).toEqual(['kimi'])
    expect(list[0]?.reason).toContain('取证')
  })

  it('配方没有名称时退回 id，不显示空白', () => {
    const list = unwiredSites([{ id: 'qwen', startUrl: '', hosts: [], input: [], send: [] }])
    expect(list[0]?.name).toBe('qwen')
  })
})

describe('报给 harness 的容量口径', () => {
  it('必须高于 compaction-basic 的默认 headroom，否则模型直接切不进来', () => {
    // 实测故障：声明 32000 < headroom 65536 →
    // Cannot switch to awbotdsh-web/web-wenxin: ... leaving no pressure budget
    expect(WEB_CONTEXT_WINDOW).toBeGreaterThan(65_536)
  })

  it('未单独取证的站点照样接入，且用同一容量', () => {
    const sites = sitesFor([{ id: 'kimi', name: 'Kimi', startUrl: '', hosts: ['kimi.com'], input: [], send: [] }])
    expect(sites).toHaveLength(1)
    expect(sites[0]?.ready).toBeUndefined()
    expect(sites[0]?.model.contextWindow).toBe(WEB_CONTEXT_WINDOW)
    expect(sites[0]?.matchers).toEqual(['kimi.com'])
  })
})
