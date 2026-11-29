import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const extensionId = 'a'.repeat(32)
const workflow = { id: 'workflow-1', drawflow: { nodes: [{ label: 'trigger' }] } }

interface FakeClient {
  onText(callback: (text: string) => void): void
  onClose(callback: () => void): void
  sendText(text: string): void
  close(): void
}

function loadRunner(options: { workTabIds?: number[]; failOutcome?: boolean } = {}) {
  const calls: Array<{ method: string; params: any; expression?: string }> = []
  const closed: string[] = []
  const client: FakeClient = {
    onText(callback) { (this as any).text = callback },
    onClose(callback) { (this as any).closeCallback = callback },
    close() { (this as any).closeCallback?.() },
    sendText(raw) {
      const message = JSON.parse(raw)
      calls.push({ method: message.method, params: message.params })
      let result: any = {}
      if (message.method === 'Target.getTargets') result = { targetInfos: [{ targetId: 'sender', type: 'page', url: `chrome-extension://${extensionId}/newtab.html` }] }
      else if (message.method === 'Target.createTarget') result = { targetId: 'created-work-tab' }
      else if (message.method === 'Target.attachToTarget') result = { sessionId: 'attached-' + message.params.targetId }
      else if (message.method === 'Target.closeTarget') closed.push(message.params.targetId)
      else if (message.method === 'Runtime.evaluate') {
        const expression = String(message.params.expression)
        calls.push({ method: message.method, params: message.params, expression })
        if (expression.includes('background--workflow:execute')) result = { result: { value: JSON.stringify({ sent: true }) } }
        else if (expression.includes('chrome.scripting.executeScript')) result = { result: { value: JSON.stringify({ ids: options.workTabIds ?? [42] }) } }
        else if (expression.includes('indexedDB.open')) {
          if (options.failOutcome) result = { result: { value: JSON.stringify({ running: false, item: null }) } }
          else result = { result: { value: JSON.stringify({ running: false, item: { status: 'success', startedAt: Date.now(), endedAt: Date.now() } }) } }
        } else result = { result: { value: true } }
      }
      queueMicrotask(() => (this as any).text?.(JSON.stringify({ id: message.id, result })))
    },
  }
  const modulePath = require.resolve('../src/vendor/rpa-runner.cjs')
  const dependencies: Array<[string, unknown]> = [
    [require.resolve('../src/vendor/ws-client.cjs'), { browserWs: async () => 'ws://127.0.0.1:1/devtools/browser', connect: async () => client }],
    [require.resolve('../src/vendor/launch.cjs'), { open: async () => ({ cdpPort: 9222 }) }],
    [require.resolve('../src/vendor/profiles.cjs'), { agentProfile: () => ({ id: 'agent' }), list: () => [], get: () => ({ id: 'agent', name: 'Agent' }) }],
    [require.resolve('../src/vendor/chrome-extensions.cjs'), { runtimeId: () => extensionId }],
  ]
  const previous = dependencies.map(([path]) => require.cache[path])
  for (const [path, exports] of dependencies) require.cache[path] = { id: path, filename: path, loaded: true, exports } as any
  delete require.cache[modulePath]
  const runner = require(modulePath)
  return { runner, calls, closed, restore() {
    delete require.cache[modulePath]
    dependencies.forEach(([path], index) => {
      if (previous[index]) require.cache[path] = previous[index]
      else delete require.cache[path]
    })
  } }
}

afterEach(() => { /* each loader restores its own cache entry */ })

describe('Automa work-tab ownership', () => {
  it('rejects invalid start URLs before creating any target', async () => {
    const loaded = loadRunner()
    try {
      expect(() => loaded.runner.normalizeStartUrl('javascript:alert(1)')).toThrow()
      expect(() => loaded.runner.normalizeStartUrl('example.com')).toThrow()
      const outcome = await loaded.runner.run({ workflow, startUrl: 'file:///tmp/secret' })
      expect(outcome.status).toBe('failed')
      expect(loaded.calls.some(call => call.method === 'Target.createTarget')).toBe(false)
    } finally { loaded.restore() }
  })

  it('marks the exact created target, passes only its tab id, and closes it in finally', async () => {
    const loaded = loadRunner()
    try {
      const outcome = await loaded.runner.run({ workflow, startUrl: 'https://example.com/start' })
      expect(outcome.status).toBe('success')
      const marker = loaded.calls.find(call => call.expression?.includes('Object.defineProperty'))
      const lookup = loaded.calls.find(call => call.expression?.includes('chrome.scripting.executeScript'))
      expect(marker).toBeDefined()
      expect(lookup?.expression).toContain('world: "MAIN"')
      expect(lookup?.expression).not.toContain('active: true')
      const trigger = loaded.calls.find(call => call.expression?.includes('background--workflow:execute'))
      expect(trigger?.expression).toContain('"tabId":42')
      expect(loaded.closed).toEqual(['created-work-tab'])
    } finally { loaded.restore() }
  })

  it('fails without fallback when the created tab cannot be uniquely identified, but still closes it', async () => {
    const loaded = loadRunner({ workTabIds: [] })
    try {
      const outcome = await loaded.runner.run({ workflow, startUrl: 'https://example.com/start' })
      expect(outcome.status).toBe('failed')
      expect(outcome.message).toMatch(/拒绝操作其它标签页/)
      expect(loaded.closed).toEqual(['created-work-tab'])
    } finally { loaded.restore() }
  })
})
