/**
 * 大模型站点配方：只描述「怎么问一次、怎么判定答完」，选择器一律多候选。
 * 默认值只作初始参考，站点改版时优先改 $DSH_HOME/awbotdsh-browser/webchat-recipes.json，
 * 不改插件。verified=false 表示尚未在真机核对过。
 */

import { existsSync, readFileSync } from 'node:fs'

export interface Recipe {
  id: string
  name: string
  startUrl: string
  hosts: string[]
  input: string[]
  send: string[]
  reply: string[]
  stop: string[]
  login?: string[]
  captcha?: string[]
  sendMode?: 'enter' | 'click'
  stableMs?: number
  timeoutMs?: number
  minIntervalMs?: number
  /** 本站点输入框能收多少字（Unicode 码点）；不设则用剪枝默认预算，0 表示不做长度治理。 */
  maxInputChars?: number
  /** 显式关掉送出前的剪枝，等价于 maxInputChars: 0。 */
  pruneInput?: boolean
  verified?: boolean
}

const RECIPES: Recipe[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    startUrl: 'https://chat.deepseek.com/',
    hosts: ['chat.deepseek.com'],
    input: ['textarea#chat-input', 'textarea[placeholder]', 'div[contenteditable="true"]'],
    send: ['button[aria-label*="发送"]', 'div[role="button"][aria-label*="发送"]', 'button[type="submit"]'],
    reply: ['div.ds-markdown', 'div[class*="ds-markdown"]', 'div[class*="markdown"]'],
    stop: ['button[aria-label*="停止"]', 'div[class*="stop"]', 'button[class*="stop"]'],
    captcha: ['iframe[src*="captcha"]', 'div[class*="captcha"]', '[id*="captcha"]'],
    sendMode: 'enter',
    stableMs: 2500,
    verified: false,
  },
  {
    id: 'kimi',
    name: 'Kimi',
    startUrl: 'https://www.kimi.com/',
    hosts: ['kimi.moonshot.cn', 'www.kimi.com', 'kimi.com'],
    input: ['.chat-input-editor', '[data-lexical-editor="true"]', 'div[contenteditable="true"]', 'textarea'],
    send: ['button[aria-label*="发送"]', 'div[class*="send-btn"]', 'button[type="submit"]'],
    reply: ['div[class*="markdown"]', 'div[class*="message-content"]', 'div[class*="chat-content-item"]'],
    stop: ['button[aria-label*="停止"]', 'div[class*="stop"]'],
    captcha: ['iframe[src*="captcha"]', 'div[class*="captcha"]'],
    sendMode: 'enter',
    stableMs: 2500,
    verified: false,
  },
  {
    id: 'doubao',
    name: '豆包',
    startUrl: 'https://www.doubao.com/chat/',
    hosts: ['www.doubao.com', 'doubao.com'],
    input: ['div[contenteditable="true"]', 'textarea'],
    send: ['button[aria-label*="发送"]', 'button[class*="send"]', 'button[type="submit"]'],
    reply: ['div[class*="response-content"]', 'div[class*="markdown"]', 'div[class*="message-content"]'],
    stop: ['button[aria-label*="停止"]', 'button[class*="stop"]'],
    captcha: ['iframe[src*="captcha"]', 'div[class*="captcha"]'],
    sendMode: 'click',
    stableMs: 3000,
    minIntervalMs: 4000,
    verified: false,
  },
  {
    id: 'glm',
    name: '智谱清言',
    startUrl: 'https://chatglm.cn/',
    hosts: ['chatglm.cn'],
    input: ['div[contenteditable="true"]', 'textarea'],
    send: ['button[aria-label*="发送"]', 'button[class*="send"]'],
    reply: ['div[class*="markdown"]', 'div[class*="message-content"]', 'div[class*="answer"]'],
    stop: ['button[aria-label*="停止"]', 'button[class*="stop"]'],
    captcha: ['iframe[src*="captcha"]', 'div[class*="captcha"]'],
    sendMode: 'click',
    stableMs: 2500,
    verified: false,
  },
  {
    id: 'wenxin',
    name: '文心（原 文心一言）',
    // 取证 2026-11-24：会话端点在 chat.baidu.com/aichat/api/conversation（老域名会跳过去），
    // 入口直接用新域名，否则开到的页面没有我们旁听的那个接口。
    startUrl: 'https://chat.baidu.com/',
    hosts: ['chat.baidu.com', 'wenxin.baidu.com', 'yiyan.baidu.com'],
    input: ['textarea', 'div[contenteditable="true"]'],
    // 取证 2026-11-24（probe-site-flow）：这站的提交控件是 span.ci-submit-button，
    // 填入文本后才出现激活态 img#ci-submit-button-ai.ci-submit-button-ai-active。
    send: [
      'span.ci-submit-button',
      '#ci-submit-button-ai',
      '[class*="ci-submit"]',
      'button[aria-label*="发送"]',
      '[class*="send-btn"]',
      'button[class*="submit"]',
      '[class*="submit"]',
      '[class*="send"]',
    ],
    // 实测 2026-11-23：最新一条回答在 div.chat-qa-container.last 里的 div.answer-box；
    // 旧选择器保留作兜底。读取用 last 模式，只认这一问的新回答。
    reply: [
      'div.chat-qa-container.last .answer-box',
      'div.chat-qa-container.last div[class*="answer-container"]',
      'div[class*="answer-box"]',
      'div[class*="markdown"]',
      'div[class*="message-content"]',
      'div[class*="answer"]',
    ],
    stop: ['button[aria-label*="停止"]', '[class*="stop"]'],
    captcha: ['iframe[src*="captcha"]', 'div[class*="captcha"]'],
    sendMode: 'enter',
    stableMs: 3000,
    verified: true,
  },
  {
    id: 'qwen',
    name: '通义千问',
    startUrl: 'https://tongyi.aliyun.com/qianwen/',
    hosts: ['tongyi.aliyun.com', 'www.tongyi.com'],
    input: ['div[contenteditable="true"]', 'textarea'],
    send: ['button[aria-label*="发送"]', 'button[class*="send"]'],
    reply: ['div[class*="markdown"]', 'div[class*="message-content"]', 'div[class*="answer"]'],
    stop: ['button[aria-label*="停止"]', 'div[class*="stop"]'],
    captcha: ['iframe[src*="captcha"]', 'div[class*="captcha"]'],
    sendMode: 'click',
    stableMs: 2500,
    verified: false,
  },
  {
    id: 'yuanbao',
    name: '腾讯元宝',
    startUrl: 'https://yuanbao.tencent.com/',
    hosts: ['yuanbao.tencent.com'],
    input: ['div[contenteditable="true"]', 'textarea'],
    send: ['button[aria-label*="发送"]', 'button[class*="send"]'],
    reply: ['div[class*="markdown"]', 'div[class*="message-content"]', 'div[class*="answer"]'],
    stop: ['button[aria-label*="停止"]', 'div[class*="stop"]'],
    captcha: ['iframe[src*="captcha"]', 'div[class*="captcha"]'],
    sendMode: 'click',
    stableMs: 2500,
    verified: false,
  },
  {
    id: 'spark',
    name: '讯飞星火',
    startUrl: 'https://xinghuo.xfyun.cn/',
    hosts: ['xinghuo.xfyun.cn'],
    input: ['div[contenteditable="true"]', 'textarea'],
    send: ['button[aria-label*="发送"]', 'button[class*="send"]'],
    reply: ['div[class*="markdown"]', 'div[class*="message-content"]', 'div[class*="answer"]'],
    stop: ['button[aria-label*="停止"]', 'div[class*="stop"]'],
    captcha: ['iframe[src*="captcha"]', 'div[class*="captcha"]'],
    sendMode: 'click',
    stableMs: 2500,
    verified: false,
  },
]

export const DEFAULT_RECIPES: readonly Recipe[] = RECIPES

/** 覆盖行的取值：id 必须是字符串，其余键原样并入 Recipe，与旧 any 版筛选一致。 */
function overrideRow(value: unknown): (Recipe & Record<string, unknown>) | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  return typeof row.id === 'string' ? row as Recipe & Record<string, unknown> : null
}

export function loadRecipes(file: string): Recipe[] {
  const base = RECIPES.map(item => ({
    ...item,
    input: [...item.input],
    send: [...item.send],
    reply: [...item.reply],
    stop: [...item.stop],
  }))
  if (!existsSync(file)) return base
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(parsed)) return base
    const byId = new Map(base.map(item => [item.id, item]))
    for (const item of parsed) {
      const raw = overrideRow(item)
      if (raw === null) continue
      const current = byId.get(raw.id)
      const merged = current === undefined ? raw : Object.assign({}, current, raw)
      if (current) byId.set(raw.id, merged)
      else base.push(merged)
    }
    return base
  } catch {
    return base
  }
}

export function recipeOf(recipes: Recipe[], id: string): Recipe | undefined {
  return recipes.find(item => item.id === id)
}
