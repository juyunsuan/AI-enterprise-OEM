/**
 * 网页模型源的发送口径回归。
 *
 * 两块内容：
 *   1) 一次模型请求的六部分里，只允许第【4】部分「本轮用户消息」进网页输入框；
 *   2) 第【4】部分超预算时按 harness 自己的剪枝口径处理（留头 + 固定标记 + 留尾，见 src/webchat/prune.ts）。
 *   3) 装配韧性：模型提供方的注册不能被前面任何一步的失败带走（见 src/gateway/init-steps.ts）。
 *
 * 运行：node --experimental-transform-types scripts/check-webchat-parts.mts
 */
import { readFileSync } from 'node:fs'
import { WebChatAdapter } from '../src/webchat/adapter.ts'
import { codePointLength, DEFAULTS, PRUNE_MARKER } from '../src/webchat/prune.ts'
import { DEFAULT_RECIPES } from '../src/webchat/recipes.ts'

/** 与 prune.ts 的默认阈值对齐；改预算时这里一起改。 */
const BUDGET = DEFAULTS.thresholdChars

const sent: string[] = []
const echoAsker = {
  async ask(_recipe: unknown, prompt: string) {
    sent.push(prompt)
    return { text: '我是文心，由百度研发的AI助手。' }
  },
} as any

const adapter = new WebChatAdapter(DEFAULT_RECIPES as any, echoAsker)

const TIME = 'Time sampled while preparing turn 10, step 1: 2026-11-23T08:06:32+08:00[Asia/Shanghai]\n'
  + 'Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.\n'
  + 'Elapsed since the preceding model-visible message: 6h 10m 13s.'

const human = (id: string, text: string) => ({ id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] })
const injected = (id: string, kind: string, text: string) => ({ id, role: 'user', source: { kind, form: 'snapshot', sections: [{ name: kind, text }] }, content: [{ type: 'text', text }] })
const assistant = (id: string, text: string) => ({ id, role: 'assistant', source: { kind: 'model', provider: 'web-chat', model: 'web-wenxin', replayState: null }, content: [{ type: 'text', text }] })
const toolCall = (id: string, callId: string) => ({ id, role: 'assistant', source: { kind: 'model', provider: 'web-chat', model: 'web-wenxin', replayState: null }, content: [{ type: 'tool-call', callId, toolName: 'read', toolInput: { path: 'README.md' } }] })
const toolResult = (id: string, callId: string, body: string) => ({ id, role: 'tool', source: { kind: 'tool', callId }, content: [{ type: 'tool-content', text: body }] })

async function ask(messages: any[], sessionId: string, instance: WebChatAdapter = adapter, model = 'web-wenxin'): Promise<string> {
  let out = ''
  for await (const chunk of instance.stream({
    provider: 'web-chat',
    model,
    sessionId,
    messages,
    tools: [{ name: 'read', description: '读取文件', parameters: {} }],
    systemPrompt: '你是企业服务工作台的 Agent，请按下列约束行动……',
  } as any)) {
    if ((chunk as any).type === 'text-delta') out += String((chunk as any).text || '')
  }
  return out
}

const cases: Array<[string, unknown, unknown]> = []
const check = (name: string, got: unknown, want: unknown): void => { cases.push([name, got, want]) }

// —— 一、六部分里只发第【4】部分 ——

// 【1】系统提示词、【3】工具定义、【5】注入旁白都不许出现在发出去的内容里。
const r1 = await ask([human('u1', '你是什么大模型'), injected('x1', 'time-context', TIME), injected('x2', 'runtime-context', 'Current working directory: E:\\demo')], 's1')
check('只发本轮用户消息', sent[0], '你是什么大模型')
check('回答原样回给 harness', r1, '我是文心，由百度研发的AI助手。')

// 【2】历史不重放：同一条提问在后续步骤反复出现，只算发过一次。
sent.length = 0
await ask([human('u1', '你是什么大模型'), injected('x1', 'time-context', TIME), assistant('a1', '我是文心'), injected('x2', 'time-context', TIME.replace('turn 10', 'turn 11'))], 's1')
check('无新提问时只发占位句', sent[0], '请继续上面的话题。')

// 中途从别的模型切到网页模型：整段历史都是旧提问，只能送最新这一句。
// 这是真机翻车的那一组数据（旧游标为进程内状态，切换后是空的，整段历史被拼进输入框）。
sent.length = 0
await ask([
  human('u1', '@docs\\AWBotBuddy迁移优化方案.md 基于你的经验，帮我分析一下这个方案'),
  assistant('a1', '好，我先看文档。'),
  human('u2', '1.目标版本选最新的 2.匿名配对是什么意思'),
  assistant('a2', '匿名配对指的是……'),
  human('u3', '匿名配对是什么意思'),
  assistant('a3', '就是不需要输入网址、用户名和密码。'),
  human('u4', '你是什么模型'),
  assistant('a4', '我是文心。'),
  human('u5', '出什么问题了'),
  assistant('a5', '看起来是发送内容错位。'),
  human('u6', '你是什么大模型'),
  injected('x6', 'time-context', TIME),
], 's1b')
check('切换模型后只发最新那句', sent[0], '你是什么大模型')

// 换新一轮只发新提问。
sent.length = 0
await ask([human('u1', '你是什么大模型'), assistant('a1', '我是文心'), injected('x2', 'time-context', TIME), human('u2', '再说一句')], 's1')
check('换新一轮只发新提问', sent[0], '再说一句')

// 同一轮里追加的插话也属于【4】，按顺序一起发，不能只留最后一条。
sent.length = 0
await ask([human('u1', '第一个问题'), human('u2', '补充一句：用中文回答'), injected('x1', 'time-context', TIME)], 's2')
check('同轮多条真人消息全部送达', sent[0], '第一个问题\n\n补充一句：用中文回答')

// 【5】旁白并进人话正文时按行剔掉，只留真人打的字。
sent.length = 0
await ask([human('u1', '帮我看看这段日志\n\n' + TIME)], 's3')
check('嵌在正文里的旁白被剔掉', sent[0], '帮我看看这段日志')

// 【6】工具结果（整篇文件正文）绝不进网页，也不会顶替上一轮的提问被当成新问题。
sent.length = 0
await ask([human('u1', '读一下 README'), toolCall('c1', 'k1'), toolResult('r1', 'k1', '整篇 README 正文'.repeat(800)), injected('x1', 'time-context', TIME)], 's4')
check('工具结果不顶替提问进网页', sent[0], '请继续上面的话题。')
check('工具结果正文没进网页', String(sent[0]).includes('整篇 README'), false)

// 附件不由这一路自己拼说明：声明 text-only 后 harness 在适配器边界前就投影成文字，
// 这里收到的就是和其他大模型 API 同源的 handle text，原样带上即可。
sent.length = 0
const HANDLE = '[File "shot.png" (2048 bytes, sha256:deadbeef): verbatim read-only copy saved at "/copies/deadbeef.png".]'
await ask([human('u1', '这张图里是什么\n' + HANDLE)], 's5')
check('投影后的附件句柄原样送出', sent[0], '这张图里是什么\n' + HANDLE)

// 万一还有没投影的非文字块（图片/文件），也不能崩、不能送半截乱码。
sent.length = 0
await ask([{ id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '这张图里是什么' }, { type: 'image', attachment: { attachmentId: 'sha256:x', mediaType: 'image/png', bytes: 2048, name: 'shot.png' } }] } as any], 's5b')
check('未投影的图片块不送出', sent[0], '这张图里是什么')

// 一次性裸提问（没有 id、没有 source）也要认。
sent.length = 0
await ask([{ role: 'user', content: [{ type: 'text', text: '你好' }] } as any], 's6')
check('无 source 的裸提问照发', sent[0], '你好')

// 发失败不能把提问吞掉，同一句下一轮必须能重试（无游标的直接结果）。
const retried: string[] = []
const flaky = new WebChatAdapter(DEFAULT_RECIPES as any, {
  async ask(_recipe: unknown, prompt: string) {
    retried.push(prompt)
    if (retried.length === 1) throw new Error('页面出现验证码，已停下等人工处理')
    return { text: '好' }
  },
} as any)
for (let round = 0; round < 2; round += 1) {
  try {
    await ask([human('u1', '重试的问题')], 's7', flaky)
  } catch {
    /* 第一次预期失败 */
  }
}
check('失败后同一句原样重试', retried.join(' | '), '重试的问题 | 重试的问题')

// —— 二、第【4】部分超预算时的上下文治理 ——
const LONG_HEAD = '这段日志为什么会超时？\n'
// 每行带上序号，剪掉的到底是哪一段才是可断言的（重复行的任意片段处处命中）。
const LONG_LINES = Array.from({ length: 3000 }, (_, index) => 'timeout: worker-0 retry attempt 3 elapsed 1200ms seq=' + index)
const LONG_BODY = LONG_LINES.map((line) => line + '\n').join('')
const LONG_TAIL = '重点看最后三行的 connection refused。'

// 预算内原样发送，一个字都不动。
sent.length = 0
await ask([human('u1', '短问题，不用剪'), injected('x1', 'time-context', TIME)], 's8')
check('预算内不剪枝', sent[0], '短问题，不用剪')

// 要求 + 大段粘贴 + 结尾追问：头尾都在，中间换成固定标记。
sent.length = 0
await ask([human('u1', LONG_HEAD + LONG_BODY + LONG_TAIL)], 's9')
const p9 = sent[0] || ''
check('超长时开头要求保留', p9.startsWith(LONG_HEAD), true)
check('超长时结尾追问保留', p9.endsWith(LONG_TAIL), true)
check('超长时不超预算', codePointLength(p9) <= BUDGET, true)
check('超长时换成固定省略标记', p9.includes(PRUNE_MARKER), true)
check('省略标记本身不吃预算', codePointLength(PRUNE_MARKER) <= 60, true)
check('粘贴正文不整段送出', p9.includes(LONG_BODY), false)
check('粘贴正文的中段不送出', p9.includes(LONG_LINES[2000]), false)
check('旁白没混进剪枝结果', p9.includes('Time sampled'), false)
check('剪枝边界落在完整行', LONG_LINES.includes(p9.split(PRUNE_MARKER)[0].split('\n').pop() || ''), true)
check('剪枝结果严格小于原文', codePointLength(p9) < codePointLength(LONG_HEAD + LONG_BODY + LONG_TAIL), true)

// 整段是一行超长文本时，头尾照样留得住，不能只剩一句说明。
sent.length = 0
await ask([human('u1', '长'.repeat(9000))], 's10')
const p10 = sent[0] || ''
check('单行超长也留正文', p10.startsWith('长'.repeat(1000)) && p10.endsWith('长'.repeat(1000)), true)
check('单行超长不超预算', codePointLength(p10) <= BUDGET, true)
check('单行超长也插省略标记', p10.includes(PRUNE_MARKER), true)

// 同轮多条且总长爆预算：最新的保持不动，较早的那条被剪短。
sent.length = 0
await ask([human('u1', '先看我贴的这份配置\n' + LONG_BODY), human('u2', '改成 4 核 8G 要怎么配')], 's11')
const p11 = sent[0] || ''
check('同轮最新一条完整送达', p11.endsWith('改成 4 核 8G 要怎么配'), true)
check('同轮总长不超预算', codePointLength(p11) <= BUDGET, true)
check('较早那条被剪短', p11.includes('先看我贴的这份配置') && p11.indexOf('先看我贴的这份配置') < p11.indexOf('改成 4 核 8G 要怎么配'), true)
check('同轮也没有整段正文', p11.includes(LONG_BODY), false)

// 站点可以按输入框实况收紧预算，也可以整段照发不剪。
sent.length = 0
const tight = new WebChatAdapter([{ id: 'tiny', name: 'Tiny', maxInputChars: 2000 }, ...DEFAULT_RECIPES] as any, echoAsker)
await ask([human('u1', LONG_HEAD + LONG_BODY)], 's12', tight, 'web-tiny')
const p12 = sent[0] || ''
check('站点预算生效', codePointLength(p12) <= 2000, true)
check('站点预算内留头留尾', p9.length > 0 && p12.startsWith(LONG_HEAD) && p12.includes(PRUNE_MARKER), true)

sent.length = 0
const raw = new WebChatAdapter([{ id: 'noprun', name: 'NoPrune', pruneInput: false }, ...DEFAULT_RECIPES] as any, echoAsker)
await ask([human('u1', LONG_HEAD + LONG_BODY.slice(0, 20000))], 's13', raw, 'web-noprun')
check('关掉剪枝就整段原样送出', codePointLength(sent[0] || '') > BUDGET, true)

// —— 装配韧性：这两处的回归会让「模型服务里没有网页模型」重新变成静默故障。
const entrySource = readFileSync(new URL('../src/webchat/index.ts', import.meta.url), 'utf8')
const providerSource = readFileSync(new URL('../src/gateway/provider.ts', import.meta.url), 'utf8')
const serviceSource = readFileSync(new URL('../src/gateway/gateway-service.ts', import.meta.url), 'utf8')
check('装配按步隔离', entrySource.includes('runSteps('), true)
check('网关提供方走兜底注册', entrySource.includes('registerProvider(GATEWAY_PROVIDER'), true)
check('旧 DOM 链路不得再当模型提供方', !entrySource.includes('registerProvider(WEB_CHAT_PROVIDER'), true)
check('注册不再裸挂在 effect 上', entrySource.includes('ctx.effect?.(() => ctx.llm.registerAdapter'), false)
check('网关提供方可自愈启动', serviceSource.includes('ensureStarted: startNow'), true)
check('打包自检已串进 bundle 脚本', (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts?.bundle || '').includes('check-bundle-loads'), true)
// —— 边界：网关只是 DSH 与网页之间的传输层，不得替 harness 做上下文治理
const providerSrc = readFileSync(new URL('../src/gateway/provider.ts', import.meta.url), 'utf8')
const runnerSrc = readFileSync(new URL('../src/gateway/web-runner.ts', import.meta.url), 'utf8')
const payloadSrc = readFileSync(new URL('../src/gateway/payload.ts', import.meta.url), 'utf8')
const sitesSrc = readFileSync(new URL('../src/gateway/sites.ts', import.meta.url), 'utf8')
check('提供方不筛消息来源', !providerSrc.includes('source?.kind') && !providerSrc.includes('stripInjected'), true)
check('传输层不做自行剪枝', !runnerSrc.includes('fitTurns') && !payloadSrc.includes('export function fitTurns'), true)
check('声明容量高于压缩余量', sitesSrc.includes('WEB_CONTEXT_WINDOW = 262_144'), true)

check('超限指向 harness 压缩', payloadSrc.includes('compaction'), true)
// 报错必须可行动：站点自己回的错误信封（风控验证、次数用尽）要翻成"下一步做什么"，
// 而不是把"要人工验证"糊成"协议可能改版"——那样只会让人去改解析器。
check('站点错误信封翻成可行动提示', runnerSrc.includes('siteErrorDigest(') && runnerSrc.includes('CHALLENGE_REQUIRED'), true)
check('解析不出正文时带出接口原文', runnerSrc.includes('本轮接口原文'), true)
// 页面回读是"帧里没有正文"的兜底，但它读的是整块答案区：状态行（"搜索1个关键词 共参考25篇资料"）
// 又短又稳定，不卡进度语和新增字数两道门槛就会把站点自己的话当成回答交回 harness。
check('页面回读要过进度语与字数双门槛', runnerSrc.includes('MIN_REPLY_FRESH_CHARS') && runnerSrc.includes('isProgressChatter(text)'), true)

check('模型服务目录注册存在', entrySource.includes('registerConfigurableProviders('), true)
check('模型发现注册存在', entrySource.includes('registerModelDiscovery('), true)
const stepsSource = readFileSync(new URL('../src/gateway/init-steps.ts', import.meta.url), 'utf8')
check('装配报告落盘可查', stepsSource.includes("INIT_REPORT_FILE = 'webchat-init.json'") && entrySource.includes('writeInitReport('), true)
check('插件启动失败也留现场', (readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')).includes('appendInitReport('), true)
check('上下文预算取目录声明值', providerSource.includes('contextWindow: found.contextWindow'), true)

let failed = 0
for (const [name, got, want] of cases) {
  const ok = got === want
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + name + ' => ' + JSON.stringify(typeof got === 'string' ? got.slice(0, 120) : got)
    + (ok ? '' : '  期望 ' + JSON.stringify(want)))
}
console.log(failed ? 'FAILURES: ' + failed : 'ALL PASS (' + cases.length + ' checks)')
process.exitCode = failed ? 1 : 0
