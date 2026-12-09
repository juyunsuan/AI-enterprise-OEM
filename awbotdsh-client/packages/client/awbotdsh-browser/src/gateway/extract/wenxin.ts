/**
 * 文心一言应答解析（探测式）。
 *
 * 之前这里卡在一个教条上：必须先有取证好的"正文字段路径"才敢写解析器，否则就拒绝接入。
 * 结果是把取证成本转嫁给用户——用户已经打开并登录了，界面却回一句"你先去打开登录"。
 * 现在改成先跑再取证：逐帧遍历响应 JSON，挑**持续增长**的那段文本当正文（回答一定是越收越长的），
 * 命中路径同时记进 stats，跑完就是一份真取证记录。
 */
import { frameJson, type SseFrame } from '../frames.ts'

export type WenxinEvent =
  | { readonly kind: 'text'; readonly delta: string }
  | { readonly kind: 'reset' }
  | { readonly kind: 'done'; readonly reason: 'flag' | 'stream-end' }

/** 正文特征：自然语言一定有中文/标点/空白；id、hash、URL 没有。 */
const PROSE = /[一-龥]/u
const PUNCT = new RegExp('[。！？，；：、' + String.fromCharCode(10) + ']', 'u')

function proseScore(value: string): number {
  if (value.length === 0) return 0
  const lower = value.toLowerCase()
  // 排除明显的非正文：链接、纯 id/hash、内嵌 JSON。
  if (lower.startsWith('http') || lower.includes('://')) return 0
  if (value.includes('{"') || value.includes('=') && !PUNCT.test(value)) return 0
  if (!PROSE.test(value) && !PUNCT.test(value)) return 0
  const cjk = (value.match(/[一-龥]/gu) || []).length
  const prose = PUNCT.test(value) ? 1 : 0.4
  return Math.round(value.length * (cjk / Math.max(1, value.length) + 0.5) * prose)
}

/**
 * 这些字段名一律不当正文：提问回显、id/hash、链接与素材、界面挂件。
 * 取证 2026-11-24 20:26 新增末几项——`generator.interactiveArea.likeText`（"收到你的喜欢啦"）、
 * `dislikeOptions.text[]`、`recommendWord[].text`、`inputBoxGuide[]` 全是挂在回答旁边的按钮文案，
 * 叶子都叫 text，只看叶子就等于没设防。
 */
const NEVER_KEYS = ['abstract', 'reference', 'titleicon', 'likkey', 'dislikekey', 'pmgrstatus', 'query', 'question', 'lid', 'qid', 'uuid', 'traceid', 'requestid', 'msgid', 'sessionid', 'sid', 'sign', 'token', 'url', 'src', 'href', 'image', 'img', 'icon', 'avatar', 'cover', 'time', 'timestamp', 'shareid', 'pkgid', 'baiduid', 'stage', 'interactivearea', 'liketext', 'disliketext', 'dislikeoption', 'recommendword', 'inputboxguide', 'actiontext']

/** 优先当作正文的字段名片段（越大越像正文）。 */
// 取证 2026-11-24（probe-site-flow 字段骨架）：正文落在
// data.message.content.generator.text；同层的 shareId/msgId/pkgId/sessionId 等都是标识符。
// 实测教训（20:07）：`showmsg`/`msg` 装的是站点 toast——问"1+1 等于几"却回
// "感谢反馈，我将努力提供更好的回答！"，200 状态加一段像人话的中文，比直接报错更难发现。
// 所以清单只留在真取证里出现过的正文键名，宁可漏一段也不脑补字段。
const ANSWER_HINTS = ['generator.text', 'content', 'answer', 'text', 'delta']
/** 站点自己的操作回执（提交反馈、点赞、复制）：措辞固定，几乎不会出现在真回答里。
 *  刻意不收"加载/请稍候"这类宽词——真回答里也会提到它们，误杀一段比放过一条回执更难发现。 */
const TOAST_PATTERN = new RegExp(['提供更好的回答', '我会努力', '感谢你的反馈', '已收到你的反馈', '反馈成功', '复制成功', '谢谢你的反馈'].join('|'), 'u')
/** 明确表示这一轮结束的字段。 */
const DONE_KEYS = ['islast', 'finished', 'finish', 'done', 'endflag', 'complete']
/** 一条从没变长过的文本，短到这个程度就不可能是回答（"继续对话"、"收到你的喜欢啦"都在这条线以下）。 */
const MIN_STANDALONE_ANSWER = 8

interface Candidate {
  path: string
  value: string
}

function strings(value: unknown, path: string, out: Candidate[], depth: number): void {
  if (depth > 10) return
  if (typeof value === 'string') {
    if (value.length > 0) out.push({ path, value })
    return
  }
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    value.forEach((item, index) =>{  strings(item, path + '[' + String(index) + ']', out, depth + 1) })
    return
  }
  for (const [key, child] of Object.entries(value)) {
    if (child !== null && typeof child === 'object') {
      strings(child, path === '' ? key : path + '.' + key, out, depth + 1)
      continue
    }
    if (typeof child === 'string' && child !== '') {
      out.push({ path: path === '' ? key : path + '.' + key, value: child })
    }
  }
}

function leafKey(path: string): string {
  const leaf = path.split('.').pop() ?? ''
  return (leaf.split('[').pop() ?? leaf).toLowerCase()
}

function isEcho(candidate: Candidate, sentText: string): boolean {
  if (sentText === '') return false
  const compact = candidate.value.replace(/\s+/gu, '')
  return compact !== '' && sentText.includes(compact)
}

function hinted(candidate: Candidate): boolean {
  // 禁令要看**整条路径**：取证 2026-11-24 20:21，真机把
  // `data.message.content.generator.data.referenceList[21].text` 当成了正文——叶子是 `text`，
  // 但父段是 `referenceList`，那是检索引用材料，不是回答。只看叶子等于没设禁令。
  const segments = candidate.path.toLowerCase().split('.').flatMap(seg => seg.split('['))
  if (segments.some(seg => NEVER_KEYS.some(word => seg.includes(word)))) return false
  const key = leafKey(candidate.path)
  const tail = candidate.path.split('.').slice(-2).join('.').toLowerCase()
  return ANSWER_HINTS.some(hint => key.includes(hint) || tail.includes(hint))
}

/**
 * 像"操作回执"而不是"回答"：短、成句、带站点固定话术。
 * 只按文本形状判定，不依赖字段名——回执可能挂在任何键上。
 */
function isToast(value: string): boolean {
  return value.length <= 48 && TOAST_PATTERN.test(value)
}

export function createWenxinParser(sent?: string): {
  readonly push: (frame: SseFrame) => WenxinEvent[]
  readonly finish: () => WenxinEvent[]
  readonly stats: () => { readonly answerPath: string; readonly ignoredFrames: number; readonly seenPaths: readonly string[] }
} {
  let bestPath = ''
  let heldPath = ''
  let held = ''
  let itemPaths: string[] | undefined
  let seen = ''
  // 我们自己发出去的那段文本会在响应里回显；不排掉就会被当成"回答"返回。
  const sentText = (sent ?? '').replace(/\s+/gu, '')
  let ignored = 0
  let finished = false

  function scan(frame: SseFrame): WenxinEvent[] {
    const { json } = frameJson(frame)
    if (json === null || typeof json !== 'object') {
      ignored += 1
      return []
    }
    const candidates: Candidate[] = []
    strings(json, '', candidates, 0)
    let done = false
    for (const candidate of candidates) {
      const leaf = candidate.path.split('.').pop() ?? ''
      if (DONE_KEYS.some(key => leaf.toLowerCase().includes(key))) {
        const flag = candidate.value
        if (flag === 'true' || flag === '1') done = true
      }
    }
    // 正文候选：字段名像正文、且比已知正文更长的（回答只会越收越长）。
    const scored = candidates
      .filter(candidate => hinted(candidate) && !isEcho(candidate, sentText) && !isToast(candidate.value))
      .map(candidate => ({ candidate, score: proseScore(candidate.value) }))
      .filter(item => item.score > 0 && item.candidate.value.length >= seen.length)
    if (itemPaths === undefined) itemPaths = []
    for (const item of scored) {
      if (!itemPaths.includes(item.candidate.path)) itemPaths.push(item.candidate.path)
    }
    const ranked = scored
      .sort((left, right) => right.score - left.score || right.candidate.value.length - left.candidate.value.length)
      .map(item => item.candidate)
    const pick = ranked[0]
    if (pick === undefined) {
      if (!done) ignored += 1
      return done ? finishNow('flag') : []
    }
    if (bestPath === '') {
      // 还没认定正文出处：只有一条路"变长过"才算回答。按钮文案、引用材料从第一帧到最后一帧
      // 长度一动不动，按"挑最长的那段"必然命中它们（真机交回过"继续对话"和一段图文材料题）。
      const grew = pick.path === heldPath && pick.value.length > held.length
      heldPath = pick.path
      held = pick.value
      if (!grew) return done ? closeHeld('flag') : []
      bestPath = pick.path
      seen = pick.value
      held = ''
      const started: WenxinEvent[] = [{ kind: 'text', delta: seen }]
      return done ? [...started, ...finishNow('flag')] : started
    }
    const switched = pick.path !== bestPath
    if (switched && pick.value.length <= seen.length) {
      return done ? finishNow('flag') : []
    }
    const text = pick.value
    const delta = switched ? text : (text.startsWith(seen) ? text.slice(seen.length) : text)
    if (delta === '') return done ? finishNow('flag') : []
    seen = text
    if (switched) bestPath = pick.path
    const events: WenxinEvent[] = []
    // 换了字段出处就是换了这条回答的来源：先作废，别把两段无关的话连成一句。
    if (switched) events.push({ kind: 'reset' })
    events.push({ kind: 'text', delta })
    if (done) events.push(...finishNow('flag'))
    return events
  }

  /**
   * 流结束时仍未确认"在变长"：够长的一段照收（站点把整段答案塞在一帧里时不会增长），
   * 短文案一律不当回答——收下一句按钮提示比报错更难发现。
   */
  function closeHeld(reason: 'flag' | 'stream-end'): WenxinEvent[] {
    const keep = held.length >= MIN_STANDALONE_ANSWER && !isToast(held)
    const events: WenxinEvent[] = keep ? [{ kind: 'text', delta: held }] : []
    if (keep) {
      bestPath = heldPath
      seen = held
    }
    held = ''
    return [...events, ...finishNow(reason)]
  }

  function finishNow(reason: 'flag' | 'stream-end'): WenxinEvent[] {
    if (finished) return []
    finished = true
    return [{ kind: 'done', reason }]
  }

  return {
    push: frame => (finished ? [] : scan(frame)),
    finish: () => (bestPath === '' ? closeHeld('stream-end') : finishNow('stream-end')),
    stats: () => ({ answerPath: bestPath === '' ? heldPath : bestPath, ignoredFrames: ignored, seenPaths: (itemPaths ?? []).slice(0, 12) }),
  }
}
