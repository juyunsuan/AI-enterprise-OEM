import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, describe, expect, it } from 'vitest'
import { createGatewayService, type GatewayRecipe } from '../src/gateway/gateway-service.ts'

const deepseek: GatewayRecipe = {
  id: 'deepseek',
  name: 'DeepSeek',
  startUrl: 'https://chat.deepseek.com/',
  hosts: ['chat.deepseek.com'],
  input: ['textarea'],
  send: [],
}
// 未取证的站点不该被接入：它只出现在配方里，不出现在网关模型里。
const wenxin: GatewayRecipe = {
  id: 'wenxin',
  name: '文心',
  startUrl: 'https://wenxin.baidu.com/',
  hosts: ['wenxin.baidu.com'],
  input: ['textarea'],
  send: [],
}

async function dir(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'awbotdsh-gateway-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

function addressInUse(): Error & { code: string } {
  return Object.assign(new Error('EADDRINUSE'), { code: 'EADDRINUSE' as const })
}

describe('网关服务生命周期', () => {
  it('首次启动生成令牌并落盘，重启复用同一令牌', async () => {
    const root = await dir()
    const first = createGatewayService({
      dataDir: root,
      recipes: [deepseek],
      profileId: () => 'fp1',
      listen: async () => ({ port: 35921, close: async () => undefined }),
    })
    const record = await first.start()
    expect(record?.port).toBe(35921)
    expect(record?.token).toMatch(/^[0-9a-f]{48}$/)
    const file = join(root, 'web-model-gateway.json')
    expect(existsSync(file)).toBe(true)

    const second = createGatewayService({
      dataDir: root,
      recipes: [deepseek],
      profileId: () => 'fp1',
      listen: async () => ({ port: 35921, close: async () => undefined }),
    })
    const again = await second.start()
    expect(again?.token).toBe(record?.token)
    await first.stop()
    await second.stop()
  })

  it('端口被占用时顺延重试并记录实际端口', async () => {
    const root = await dir()
    const attempts: number[] = []
    const service = createGatewayService({
      dataDir: root,
      recipes: [deepseek],
      profileId: () => 'fp1',
      listen: async (port) => {
        attempts.push(port)
        if (attempts.length < 3) throw addressInUse()
        return { port, close: async () => undefined }
      },
    })
    const record = await service.start()
    expect(attempts).toEqual([35921, 35924, 35927])
    expect(record?.port).toBe(35927)
    const saved: unknown = JSON.parse(await readFile(join(root, 'web-model-gateway.json'), 'utf8'))
    expect((saved as { port?: unknown }).port).toBe(35927)
    await service.stop()
  })

  it('所有候选端口都被占用时不启动，只留下可诊断的日志', async () => {
    const root = await dir()
    const logs: string[] = []
    const service = createGatewayService({
      dataDir: root,
      recipes: [deepseek],
      profileId: () => 'fp1',
      listen: async () => { throw addressInUse() },
      logger: (message) => { logs.push(message) },
    })
    expect(await service.start()).toBeUndefined()
    expect(logs.some(line => line.includes('端口都被占用'))).toBe(true)
    expect(service.status().running).toBe(false)
  })

  it('非端口冲突的失败照实抛出，不吞异常', async () => {
    const root = await dir()
    const service = createGatewayService({
      dataDir: root,
      recipes: [deepseek],
      profileId: () => 'fp1',
      listen: async () => { throw new Error('防火墙拦了') },
    })
    await expect(service.start()).rejects.toThrow('防火墙拦了')
  })

  it('默认列出全部站点且不拦截；状态给出可填进 DSH 渠道的地址', async () => {
    const root = await dir()
    const service = createGatewayService({
      dataDir: root,
      recipes: [wenxin, deepseek],
      profileId: () => 'fp1',
      listen: async () => ({ port: 35921, close: async () => undefined }),
    })
    expect(service.status().baseUrl).toBe('')
    await service.start()
    const status = service.status()
    expect(status.running).toBe(true)
    expect(status.baseUrl).toBe('http://127.0.0.1:35921/v1')
    expect(status.models).toEqual(['web-wenxin', 'web-deepseek'])
    // 未单独取证的站点照样可选：入口不做预判拦截，跑不通由运行时报真实原因。
    expect(status.pending).toEqual([])
    expect(status.token.length).toBeGreaterThanOrEqual(48)
    await service.stop()
  })

  it('本机没有任何站点配方时不启动', async () => {
    const root = await dir()
    const logs: string[] = []
    const service = createGatewayService({
      dataDir: root,
      recipes: [],
      profileId: () => 'fp1',
      listen: async () => ({ port: 1, close: async () => undefined }),
      logger: (message) => { logs.push(message) },
    })
    expect(await service.start()).toBeUndefined()
    expect(logs.some(line => line.includes('还没有已取证可接入的站点'))).toBe(true)
  })

  it('重复启动幂等，停止后再启动拿到新监听', async () => {
    const root = await dir()
    let starts = 0
    const service = createGatewayService({
      dataDir: root,
      recipes: [deepseek],
      profileId: () => 'fp1',
      listen: async () => { starts += 1; return { port: 35921 + starts - 1, close: async () => undefined } },
    })
    await service.start()
    await service.start()
    expect(starts).toBe(1)
    expect(service.status().port).toBe(35921)
    await service.stop()
    await service.stop()
    await service.start()
    expect(starts).toBe(2)
    expect(service.status().port).toBe(35922)
    await service.stop()
  })
})
