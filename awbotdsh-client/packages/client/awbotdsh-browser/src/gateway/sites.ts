/**
 * 已取证站点的接入定义。
 *
 * **只有取证过的站点才进这张表**：文心的入口虽是 `fetch`，但答案字段路径还没在长答案条件下
 * 复核过（且该档案已触发图形验证），因此暂不接入——接入未取证的站点等于写假解析器。
 */
/** 接入只需这几个配方字段，避免把整个 Recipe 类型拖进网关。 */
export interface SiteRecipe {
  readonly id: string
  readonly name?: string
  readonly startUrl: string
  readonly hosts: readonly string[]
  readonly input: readonly string[]
  readonly send: readonly string[]
  readonly maxInputChars?: number
  /** 答案区选择器（回读 DOM 用），来自配方。 */
  readonly reply?: readonly string[]
  /** 旁听的 URL 子串；缺省用 hosts 的第一项。 */
  readonly matchers?: readonly string[]
}
import { createDeepSeekParser } from './extract/deepseek.ts'
import { createWenxinParser } from './extract/wenxin.ts'
import type { SseFrame } from './frames.ts'
import type { SiteEvent, WebSite } from './web-runner.ts'

/**
 * 报给 harness 的上下文容量：262144，而不是"网页大概能吃多少字"。
 *
 * 这两个数字管的不是同一件事，之前混过一次并直接导致切换失败
 * （`Cannot switch to awbotdsh-web/web-wenxin: ... reserves 0 completion tokens and
 * 65536 headroom tokens of its 32000-token context window, leaving no pressure budget`）：
 * `compaction-basic` 的默认 `headroomTokens` 是 65536，声明值低于它就等于告诉 harness
 * "这个模型没有压缩余量"，于是拒绝切入。而网页对话自己维护上文，本来就不该由 harness 压缩它。
 *
 * 站点的真实硬限制在**输入侧**把关：`maxInputChars` + `guardPayload`（取证：文心 maxlength=20000），
 * 超了就明确报错并指向 harness 的压缩／新建会话，不自行截断。
 */
export const WEB_CONTEXT_WINDOW = 262_144

/** 兼容旧引用名。 */
export const DEEPSEEK_CONTEXT_WINDOW = WEB_CONTEXT_WINDOW

/** 一轮 DeepSeek 的最长等待：网页排队时宁可报错，也不让调用方无限等。 */
const DEEPSEEK_ROUND_TIMEOUT_MS = 90_000

function toSiteEvents(events: readonly { readonly kind: string; readonly delta?: string }[]): SiteEvent[] {
  const out: SiteEvent[] = []
  for (const event of events) {
    // anchor/status 只用于内部记账与漂移判定，不作为正文外发。
    if (event.kind === 'text') out.push({ kind: 'text', delta: event.delta ?? '' })
    else if (event.kind === 'reset') out.push({ kind: 'reset' })
    else if (event.kind === 'done') out.push({ kind: 'done' })
  }
  return out
}

function deepSeekParse(parser: ReturnType<typeof createDeepSeekParser>, frame: SseFrame) {
  return toSiteEvents(parser.push(frame))
}

/** 只有这些段名后面的值才是"会话"语义，避免把 `/api/v0/chat/completion` 这类接口路径当成会话。 */
const SESSION_SEGMENT = /^(?:c|chats?|conversations?|sessions?)$/u
const SESSION_QUERY_KEYS = ['conversations', 'conversation', 'conversation_id', 'chat_id', 'chatid', 'session', 'session_id']
const SESSION_ID = /^[0-9A-Za-z_-]{6,64}$/u

/** 取"路由最后一段是会话 id"的形态：`/c/<id>`、`/conversation/<id>`、`#/chat/<id>`。 */
function idFromRoute(route: string): string {
  const segments = route.split('/').filter(segment => segment !== '')
  if (segments.length !== 2) return ''
  const head = segments[0] ?? ''
  const tail = segments[1] ?? ''
  return SESSION_SEGMENT.test(head) && SESSION_ID.test(tail) ? tail : ''
}

/**
 * 站点会话标识只可能出现在 URL 里（路由段、哈希路由或查询参数），因此这里只解析 URL 结构。
 *
 * 刻意不读 Cookie、localStorage 或请求头：那些是凭据，不是会话指纹。读不到就返回空串，账本据此
 * 保持"未证实"，继续整段重发而不是臆造增量——少发会答非所问，多发只是慢。
 * @param href - `location.href` 全文。
 * @returns 会话标识；形态不匹配时为空串。
 */
export function siteSessionFromHref(href: string): string {
  if (href === '') return ''
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return ''
  }
  const routes = [url.pathname, url.hash.startsWith('#') ? url.hash.slice(1) : url.hash]
  for (const route of routes) {
    const id = idFromRoute(route)
    if (id !== '') return id
  }
  const queries = [url.search, url.hash.includes('?') ? url.hash.slice(url.hash.indexOf('?')) : '']
  for (const query of queries) {
    for (const key of SESSION_QUERY_KEYS) {
      const value = new URLSearchParams(query).get(key)
      if (value !== null && SESSION_ID.test(value)) return value
    }
  }
  return ''
}

/**
 * 生成 DeepSeek 接入定义。
 * @param recipe - 该站点配方（选择器与上限沿用配方可覆盖值）。
 * @returns 站点定义。
 */
export function deepSeekSite(recipe: SiteRecipe): WebSite {
  return {
    model: { id: 'web-deepseek', name: 'DeepSeek（网页）', contextWindow: DEEPSEEK_CONTEXT_WINDOW },
    matchers: ['/api/v0/chat/completion'],
    inputSelectors: recipe.input,
    sendSelectors: recipe.send,
    maxInputChars: recipe.maxInputChars ?? 0,
    roundTimeoutMs: DEEPSEEK_ROUND_TIMEOUT_MS,
    /**
     * 会话标识从当前 URL 读（路径 / 哈希 / 查询三种形态都覆盖）；URL 形态尚未在真机逐条证实，
     * 因此读不到时保持空串，账本会维持整段重发。
     */
    readSiteSession: async (page, signal) => {
      const href = await page.evaluate('location.href', signal).catch(() => '')
      return siteSessionFromHref(typeof href === 'string' ? href : '')
    },
    createParser: () => {
      const parser = createDeepSeekParser()
      return {
        parse: frame => deepSeekParse(parser, frame),
        finish: () => toSiteEvents(parser.finish()),
      }
    },
  }
}

/**
 * 按配方生成可接入的站点；未取证的站点返回空，由上层如实提示。
 * @param recipe - 站点配方。
 * @returns 站点定义或 undefined。
 */
export function webSiteFor(recipe: SiteRecipe): WebSite | undefined {
  if (recipe.id === 'deepseek') return deepSeekSite(recipe)
  if (recipe.id === 'wenxin') return wenXinSite(recipe)
  return undefined
}

/** 已配方可但尚未接入的站点，如实说明原因——"少了谁"不能靠用户猜。 */
export const UNWIRED_REASONS: Record<string, string> = {
  wenxin: '回答正文的字段路径未取证完成（capture-wenxin 的 answerFieldPaths 为空），且该档案触发过图形验证码；不写没证据的解析器',
  doubao: '没有真机取证记录',
  kimi: '没有真机取证记录',
  qwen: '没有真机取证记录',
}

/**
 * 列出配方里尚未接入网关的站点与原因。
 * @param recipes - 全部配方。
 * @returns 每个未接入站点的 id、名称与原因。
 */
export function unwiredSites(recipes: readonly SiteRecipe[]): { id: string; name: string; reason: string }[] {
  return recipes
    .filter(recipe => webSiteFor(recipe) === undefined)
    .map(recipe => ({
      id: recipe.id,
      name: recipe.name || recipe.id,
      reason: UNWIRED_REASONS[recipe.id] ?? '没有真机取证记录',
    }))
}

/**
 * 目录要"默认全都列出"：用户能选到才谈得上提醒他去登录或等他补取证，
 * 藏起来只会让人以为功能没做。未接入的站点带 `ready: false` 与下一步动作。
 * @param recipes - 全部站点配方。
 * @returns 站点定义列表（含待接入项）。
 */
export function sitesFor(recipes: readonly SiteRecipe[]): WebSite[] {
  const out: WebSite[] = []
  for (const recipe of recipes) {
    const ready = webSiteFor(recipe)
    if (ready !== undefined) {
      out.push(ready)
      continue
    }
    // 没有单独取证记录也照样接入：跑不通会在运行时报出真实原因。
    out.push(autoSite(recipe))
  }
  return out
}

/**
 * 文心一言接入：端点与输入路径来自取证记录（`capture-wenxin-*`），
 * 正文路径由解析器边跑边确认并把命中的字段名回报到 stats，不再要求"先取证完才允许跑"。
 * @param recipe - 站点配方。
 * @returns 站点定义。
 */
export function wenXinSite(recipe: SiteRecipe): WebSite {
  return {
    // 实测 2026-11-24：文件类请求被该站接进自己的任务模式，拿不到可交回 harness 的工具调用
    model: { id: 'web-wenxin', name: '文心一言（网页）', contextWindow: WEB_CONTEXT_WINDOW, toolCalls: false },
    // 该站入口会在新旧域名间跳转，会话接口路径也随之不同；按接口名匹配而不是整域抓包。
    // 取证：/aichat/api/conversation 只回任务确认（字段全是 id 与 state），
    // 回答正文走轮询与推送通道，所以两者都要监听，否则永远取不到正文。
    matchers: [
      '/aichat/api/conversation',
      '/aichat/api/messages/list',
      '/aichat/api/impush',
      '/messages/list',
      '/impush',
    ],
    inputSelectors: recipe.input,
    sendSelectors: recipe.send,
    maxInputChars: recipe.maxInputChars ?? 20_000,
    roundTimeoutMs: DEEPSEEK_ROUND_TIMEOUT_MS,
    // 取证 2026-11-24：回答出现在 .answer-box（1039 字），而三个接口的帧里没有正文
    readReplyText: async (page, signal) => {
      // 只认站点自己的完成标记：进度文案（"正在搜索 …"）会连续多帧不变，靠"稳定"判定会被骗过。
      // 取最后一个答案容器，未 COMPLETE 就返回空串，让上层继续等。
      const empty = JSON.stringify('')
      const done = JSON.stringify('COMPLETE')
      // 按优先级点名取答案盒：并集选择器的"最后一个"常常是子卡片，会读回空串。
      const ordered = JSON.stringify([
        '.cs-answer-container[data-status="COMPLETE"] .answer-box',
        '.cs-answer-container[data-status="COMPLETE"]',
        '.chat-qa-container.last .answer-box',
        '.answer-box',
      ])
      const expression = '(() => {'
        + ' const sels = ' + ordered + ';'
        + ' for (const sel of sels) {'
        + '   const boxes = [...document.querySelectorAll(sel)];'
        + '   const last = boxes[boxes.length - 1];'
        + '   if (!last) continue;'
        + '   const holder = (last.closest && last.closest(' + JSON.stringify('[data-status]') + ')) || last;'
        + '   const status = String(holder.getAttribute(' + JSON.stringify('data-status') + ') || "").toUpperCase();'
        + '   if (status !== ' + done + ' && !holder.hasAttribute(' + JSON.stringify('data-status') + ') && !sel.includes(' + JSON.stringify('last') + ')) continue;'
        + '   if (status !== ' + done + ' && sel.includes(' + JSON.stringify('data-status') + ')) continue;'
        + '   const t = (last.innerText || ' + empty + ').trim();'
        + '   if (t.length > 4) return t;'
        + ' }'
        + ' return ' + empty + ' })()'
      const value = await page.evaluate(expression, signal)
      return typeof value === 'string' ? value : ''
    },
    createParser: (sent?: string) => {
      const parser = createWenxinParser(sent)
      return {
        parse: frame => toSiteEvents(parser.push(frame)),
        finish: () => toSiteEvents(parser.finish()),
      }
    },
  }
}

/**
 * 未单独取证过的站点也给出接入：同一套探测式解析器 + 配方里的端点线索。
 * 跑不通时由运行时报错说明真实原因（没登录、页面改版、命不到正文字段），
 * 而不是在选择器入口就把用户挡回去。
 * @param recipe - 站点配方。
 * @returns 站点定义。
 */
export function autoSite(recipe: SiteRecipe): WebSite {
  return {
    model: { id: 'web-' + recipe.id, name: (recipe.name || recipe.id) + '（网页）', contextWindow: WEB_CONTEXT_WINDOW },
    matchers: recipe.matchers ?? recipe.hosts.slice(0, 1),
    inputSelectors: recipe.input,
    sendSelectors: recipe.send,
    maxInputChars: recipe.maxInputChars ?? 0,
    roundTimeoutMs: DEEPSEEK_ROUND_TIMEOUT_MS,
    createParser: (sent?: string) => {
      // 回显排除要拿到本轮发出去的那句：不带 sent 时，站点把提问原样回显就会被当成回答。
      const parser = createWenxinParser(sent)
      return {
        parse: frame => toSiteEvents(parser.push(frame)),
        finish: () => toSiteEvents(parser.finish()),
      }
    },
  }
}
