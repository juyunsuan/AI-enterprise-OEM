/**
 * web-chat 装配：站点配方 + 两种浏览器载体 + LlmAdapter + 本机 Chrome 桥 + 调试入口。
 * 随 @aipdd/dsh-awbotdsh-browser 默认安装，不需要用户额外装插件。
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IncomingMessage } from 'node:http'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { HostContext } from '../host-context.ts'
import type { VendorLaunch, VendorProfiles, VendorWsClient } from '../vendor-loader.ts'
import { isAborted, record, strOf } from '../narrow.ts'
import { WebChatAdapter, WEB_CHAT_PROVIDER } from './adapter.ts'
import { createAsker } from './ask.ts'
import { createBridgeServer, type BridgeServer } from './bridge-server.ts'
import { BridgeCarrier, BuiltinCarrier } from './carriers.ts'
import { loadRecipes, type Recipe } from './recipes.ts'
import { createGatewayService } from '../gateway/gateway-service.ts'
import { GATEWAY_PROVIDER, GatewayLlmAdapter } from '../gateway/provider.ts'
import { runSteps, stepSummary, writeInitReport, type MutableStep } from '../gateway/init-steps.ts'
import { boundedJson } from '../browser-service.ts'

export interface WebChatDeps {
  dataDir: string
  bundledExtensionsDir: string
  launch: VendorLaunch
  wsClient: VendorWsClient
  profiles: VendorProfiles
  logger?: (message: string) => void
}

export function resolveBundledExtensions(importMetaUrl: string): string {
  const env = (process.env.AWBOTDSH_BUILTIN_EXTENSIONS || '').trim()
  if (env && existsSync(env)) return env
  for (const relative of ['../bundled-extensions', './bundled-extensions']) {
    const dir = fileURLToPath(new URL(relative, importMetaUrl))
    if (!existsSync(dir)) continue
    // 打包后路径在 app.asar 内；扩展被 asarUnpack 到 app.asar.unpacked，
    // Chromium 的 --load-extension 只认真实目录。
    const external = dir.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2')
    return external !== dir && existsSync(external) ? external : dir
  }
  return fileURLToPath(new URL('../bundled-extensions', importMetaUrl))
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString()
      if (raw.length > 1024 * 1024) req.destroy()
    })
    req.on('end', () => {
      try {
        const value: unknown = JSON.parse(raw || '{}')
        resolve(record(value))
      } catch {
        resolve({})
      }
    })
    req.on('error', () =>{  resolve({}) })
  })
}

export async function registerWebChat(ctx: HostContext, deps: WebChatDeps): Promise<{
  recipes: Recipe[]
  bridge: BridgeServer
  adapter: WebChatAdapter | undefined
  gateway: ReturnType<typeof createGatewayService> | undefined
  reports: MutableStep[]
}> {
  const reports: MutableStep[] = []
  /** 装配报告落盘：进入函数就先留一份，任何一步炸了都有现场。 */
  const persist = (): void => { writeInitReport(deps.dataDir, reports) }
  persist()
  /** 一步只坏一步：前面的故障不能把模型提供方一起带走。 */
  const step = async (name: string, label: string, run: () => unknown): Promise<void> => {
    reports.push(...(await runSteps([{ name, label, run }], deps.logger)))
  }

  let recipes: Recipe[] = []
  await step('recipes', '站点配方', () => {
    recipes = loadRecipes(join(deps.dataDir, 'webchat-recipes.json'))
  })

  const bridge = createBridgeServer({
    dataDir: deps.dataDir,
    bundledExtensionsDir: deps.bundledExtensionsDir,
    logger: deps.logger,
  })
  await step('bridge', '本机 Chrome 桥', async () => {
    const started = await bridge.start()
    if (!started.ok) throw new Error(started.error || '端口未就绪')
  })

  const profileId = () => {
    try {
      const agent = deps.profiles.agentProfile()
      return agent?.id || ''
    } catch {
      return ''
    }
  }

  let asker: ReturnType<typeof createAsker> | undefined
  let adapter: WebChatAdapter | undefined
  let builtin: BuiltinCarrier | undefined
  let local: BridgeCarrier | undefined
  await step('carriers', '问答载体与适配器', () => {
    builtin = new BuiltinCarrier({ launch: deps.launch, wsClient: deps.wsClient, profileId })
    local = new BridgeCarrier(bridge)
    asker = createAsker({
      builtin,
      local,
      bridgeInfo: () => bridge.info(),
      logger: deps.logger,
    })
    adapter = new WebChatAdapter(recipes, asker)
  })

  let gateway: ReturnType<typeof createGatewayService> | undefined
  await step('gateway', '本地模型网关装配', () => {
    gateway = createGatewayService({
      dataDir: deps.dataDir,
      recipes,
      profileId,
      logger: deps.logger,
    })
  })
  const gatewayService = gateway
  if (gatewayService !== undefined) {
    ctx.effect(() => () => { void gatewayService.stop() })
  }

  /** 把提供方挂进「模型服务」目录：没有这一步，适配器只能被调用，界面上看不见。 */
  const registerDirectory = (gatewayAdapter: GatewayLlmAdapter, displayName: string): void => {
    const settingsNs = String(ctx.fiber?.entry?.options?.id || '@aipdd/dsh-awbotdsh-browser')
    const entry: MutableStep = { name: 'directory-' + GATEWAY_PROVIDER, label: '模型服务目录项', ok: false, error: '尚未注册' }
    reports.push(entry)
    const attempt = (): void => {
      const status = gatewayAdapter.statusForDirectory()
      const dispose = ctx.llm?.registerConfigurableProviders([{
        provider: GATEWAY_PROVIDER,
        displayName,
        settingsNs,
        settingsPath: [],
        // 路由由插件自带，不是用户配出来的网关地址。
        declared: false,
        ...(status.baseUrl === '' ? {} : { defaultBaseURL: status.baseUrl }),
      }])
      if (typeof dispose === 'function') ctx.effect(() => () => { dispose() })
    }
    try {
      attempt()
      entry.ok = true
      entry.error = ''
    } catch (error: unknown) {
      entry.error = error instanceof Error ? error.message : String(error)
      ctx.effect(() => {
        try {
          attempt()
          entry.ok = true
          entry.error = ''
        } catch (retry: unknown) {
          entry.error = retry instanceof Error ? retry.message : String(retry)
        }
      })
    }
    deps.logger?.('模型服务目录：' + (entry.ok ? '已注册' : '注册失败 ' + entry.error))
  }

  /** 模型发现：选择器要列模型时直接问适配器，不发网络请求。 */
  const registerDiscovery = (gatewayAdapter: GatewayLlmAdapter): void => {
    const settingsNs = String(ctx.fiber?.entry?.options?.id || '@aipdd/dsh-awbotdsh-browser')
    const entry: MutableStep = { name: 'discovery-' + GATEWAY_PROVIDER, label: '模型发现', ok: false, error: '尚未注册' }
    reports.push(entry)
    const attempt = (): void => {
      const dispose = ctx.llm?.registerModelDiscovery(settingsNs, async () =>
        (await gatewayAdapter.listModels(GATEWAY_PROVIDER)).map(model => ({
          id: model.id,
          name: model.name,
          description: model.description ?? '',
        })))
      if (typeof dispose === 'function') ctx.effect(() => () => { dispose() })
    }
    try {
      attempt()
      entry.ok = true
      entry.error = ''
    } catch (error: unknown) {
      entry.error = error instanceof Error ? error.message : String(error)
    }
    deps.logger?.('模型发现：' + (entry.ok ? '已注册' : '注册失败 ' + entry.error))
  }

  /**
   * 注册模型提供方：先直接注册，上下文没就绪就退到 effect 里重试。
   * 两条路的结果都写回同一份报告，设置面板据此说清"为什么这里没有模型"。
   */
  const registerProvider = (provider: string, llmAdapter: LlmAdapter, label: string): void => {
    const entry: MutableStep = { name: 'adapter-' + provider, label, ok: false, error: '尚未注册' }
    reports.push(entry)
    const attempt = (): void => {
      const dispose = ctx.llm?.registerAdapter([provider], llmAdapter)
      if (typeof dispose === 'function') ctx.effect(() => () => { dispose() })
    }
    try {
      attempt()
      entry.ok = true
      entry.error = ''
      persist()
      return
    } catch (error: unknown) {
      entry.error = error instanceof Error ? error.message : String(error)
    }
    ctx.effect(() => {
      try {
        attempt()
        entry.ok = true
        entry.error = ''
      } catch (retry: unknown) {
        entry.ok = false
        entry.error = retry instanceof Error ? retry.message : String(retry)
        deps.logger?.('装配降级 ' + label + '：' + entry.error)
      }
    })
  }

  // 旧 DOM 链路**不再注册成模型提供方**：它按设计只把用户打的字送进网页输入框，
  // 会把 harness 已经组装好的工作区上下文（附件正文、目录快照、工具结果）整段丢掉——
  // 用户看到的就是"我让改 index.html，网页只收到一句 @index.html …"，改动永远不可能发生。
  // 要选网页模型请走「网页模型网关（AWBotDSH）」，那条路原样透传 harness 组装的报文。
  // 桥接与工具（问答/探测）仍保留，等 M5 连同本目录一起退役。
  const gatewayAdapter = gatewayService === undefined ? undefined : new GatewayLlmAdapter({
    status: () => gatewayService.status(),
    ensureStarted: gatewayService.ensureStarted,
    logger: deps.logger,
  })
  if (gatewayAdapter !== undefined) {
    registerProvider(GATEWAY_PROVIDER, gatewayAdapter, '网页模型网关')
    // 只有适配器还不够：模型服务列的是「可配置提供方」目录，选择器的模型清单走模型发现。
    registerDirectory(gatewayAdapter, '网页模型网关（AWBotDSH）')
    registerDiscovery(gatewayAdapter)
  }
  // 监听放到注册之后：端口被占或未登录只影响调用，不该推迟模型出现在界面里。
  if (gatewayService !== undefined) {
    void step('gateway-listen', '本地模型网关监听', async () => {
      const record = await gatewayService.ensureStarted()
      if (record === undefined) throw new Error('端口被占或没有取证通过的站点')
    }).then(persist)
  }
  persist()

  const output = {
    schema: { type: 'string' as const },
    render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }],
  }
  const registerTool = (definition: ToolDefinition): void => {
    const dispose = ctx.tools.register(definition)
    if (typeof dispose === 'function') ctx.effect(() => dispose)
  }
  registerTool(
    defineTool({
      name: 'awbotdsh_webchat_bridge',
      description:
        '查看网页模型的本机 Chrome 桥状态。返回连接状态与桥接地址，不返回令牌；需要配对时请在客户端设置页查看。',
      parameters: {},
      output,
      execute: () => {
        const status = bridge.status()
        return Promise.resolve(boundedJson({ ...status, ...bridge.info(), token: undefined, hasToken: Boolean(status.token) }))
      },
    }),
  )
  registerTool(
    defineTool({
      name: 'awbotdsh_webchat_ask',
      description:
        '直接向某个网页大模型问一次（调试用）。site 取 deepseek/kimi/doubao/glm/wenxin/qwen/yuanbao/spark；local=true 强制走本机 Chrome。',
      parameters: {
        site: { type: 'string' },
        prompt: { type: 'string' },
        local: { type: 'boolean' },
      },
      output,
      async execute(args, exec) {
        const recipe = recipes.find(item => item.id === strOf(args.site))
        if (!recipe) throw new Error('没有这个站点：' + strOf(args.site))
        if (asker === undefined) throw new Error('问答载体没装配起来，原因见设置面板的装配降级')
        const result = await asker.ask(recipe, strOf(args.prompt), { forceLocal: args.local === true, signal: exec.signal })
        return boundedJson(result)
      },
    }),
  )

  registerTool(
    defineTool({
      name: 'awbotdsh_webchat_probe',
      description:
        '调试用：打开指定站点的对话页，返回输入框/发送键/各类回复容器的命中数与文本，用来核对选择器是否抓错位置。site 取 deepseek/kimi/doubao/glm/wenxin/qwen/yuanbao/spark；带 prompt 时会真的发一次并回看抓到的内容。',
      parameters: { site: { type: 'string' }, prompt: { type: 'string' }, local: { type: 'boolean' } },
      output,
      async execute(args, exec) {
        if (isAborted(exec.signal)) throw new Error('aborted')
        const recipe = recipes.find(item => item.id === strOf(args.site))
        if (!recipe) throw new Error('没有这个站点：' + strOf(args.site))
        if (builtin === undefined || local === undefined) throw new Error('问答载体没装配起来，原因见设置面板的装配降级')
        const carrier = args.local === true || !(await builtin.available()) ? local : builtin
        const target = await carrier.ensure(recipe)
        await carrier.activate(target).catch(() => undefined)
        const probe = async (selectors: string[], mode: 'all' | 'count' | 'longest') => {
          try {
            const res = await carrier.step(target, { op: 'read', selectors, mode })
            return { count: res.count, tail: (res.values || []).slice(-3).map(item => item.slice(0, 160)) }
          } catch (error: unknown) {
            return { error: error instanceof Error ? error.message : strOf(error) }
          }
        }
        const containers: Record<string, unknown> = {}
        const result: Record<string, unknown> = {
          url: target.url,
          input: await probe(recipe.input, 'count'),
          send: await probe(recipe.send, 'count'),
          containers,
        }
        for (const selector of [
          'div[class*="markdown"]',
          '[class*="message-content"]',
          '[class*="answer"]',
          '[class*="chat-content"]',
          '[class*="conversation"]',
          '[class*="msg"]',
          '[class*="recommend"]',
          '[class*="suggest"]',
        ]) {
          if (isAborted(exec.signal)) throw new Error('aborted')
          containers[selector] = await probe([selector], 'all')
        }
        if (strOf(args.prompt).trim()) {
          if (isAborted(exec.signal)) throw new Error('aborted')
          await carrier.step(target, { op: 'fill', selectors: recipe.input, value: strOf(args.prompt) })
          await carrier
            .step(target, { op: 'click', selectors: recipe.send })
            .catch(() => carrier.step(target, { op: 'press', key: 'Enter' }))
          await new Promise(resolve => setTimeout(resolve, 12000))
          if (isAborted(exec.signal)) throw new Error('aborted')
          result.longest = await probe(recipe.reply, 'longest')
          result.all = await probe(recipe.reply, 'all')
        }
        return boundedJson(result)
      },
    }),
  )

  ctx.inject(['webServer'], (child) => {
    const webServer = child.webServer
    if (webServer === undefined) return
    child.effect(() => webServer.register({
      kind: 'prefix',
      path: '/api/webchat',
      handler: async (req, res) => {
        const send = (status: number, body: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(body))
        }
        try {
          const url = new URL(req.url || '/', 'http://local')
          const action = url.pathname.slice('/api/webchat'.length).replace(/^\//, '')
          if (!action || action === 'state') {
            send(200, {
              recipes: recipes.map(item => ({ id: item.id, name: item.name, verified: Boolean(item.verified) })),
              bridge: { ...bridge.status(), ...bridge.info() },
              models: adapter === undefined ? [] : await adapter.listModels(WEB_CHAT_PROVIDER),
              // 网关状态：设置面板据此展示可复制的 baseUrl/key；key 仅本机回环可见。
              gateway: gateway === undefined
                ? { running: false, port: 0, baseUrl: '', token: '', models: [], catalog: [], unwired: [] }
                : gateway.status(),
              // 装配降级必须看得见：面板据此说明"为什么模型服务里没有这些模型"。
              init: { reports, summary: stepSummary(reports) },
            }); return
          }
          if (action === 'ask' && req.method === 'POST') {
            const body = await readJsonBody(req)
            const site = strOf(body.site)
            const recipe = recipes.find(item => item.id === site)
            if (!recipe) {  send(400, { error: '没有这个站点：' + site }); return }
            if (asker === undefined) {  send(503, { error: '问答载体没装配起来，原因见设置面板的装配降级' }); return }
            const result = await asker.ask(recipe, strOf(body.prompt), { forceLocal: body.local === true })
            send(200, result); return
          }
          send(404, { error: '接口不存在' }); return
        } catch (error: unknown) {
          send(400, { error: (error instanceof Error ? error.message : '') || '请求失败' }); return
        }
      },
    }))
  })

  ctx.effect(() => () =>{  bridge.stop() })

  deps.logger?.(
    'webchat: ' +
      String(recipes.length) +
      ' 个站点；装配 ' +
      stepSummary(reports),
  )
  return { recipes, bridge, adapter, gateway, reports }
}
