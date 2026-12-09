/**
 * 火山 MediaKit Key 的独立配置：保存、掩码状态、清除与回退来源。
 *
 * 这条凭据属于成片增强的可选项，只进本机凭据库；读取时兼容用户已有的
 * VOLCENGINE_API_KEY，但任何返回值都不含明文。
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { clearMediaKitKey, mediaKitKeyStatus, saveMediaKitKey } from '../src/media/mediakit.ts'

function harness(values = new Map<string, string>()): Context {
  const ctx = new Context()
  ctx.provide('credentials', {
    describe: async (ref: string) => {
      const value = values.get(ref)
      return value === undefined
        ? { configured: false, masked: '', writable: true }
        : { configured: true, masked: `${value.slice(0, 4)}****${value.slice(-4)}`, writable: true }
    },
    set: async (ref: string, value: string) => { values.set(ref, value) },
    unset: async (ref: string) => { values.delete(ref) },
    resolve: async (ref: string) => (values.has(ref) ? { value: values.get(ref), source: 'file' } : undefined),
  } as never)
  return ctx
}

describe('火山 MediaKit Key', () => {
  it('未配置时状态为空，保存后返回掩码且不回显明文', async () => {
    const ctx = harness()
    expect(await mediaKitKeyStatus(ctx)).toEqual({ configured: false, masked: '', source: '' })
    const status = await saveMediaKitKey(ctx, '  volc_mediakit_12345678  ')
    expect(status.configured).toBe(true)
    expect(status.source).toBe('本机凭据库')
    expect(status.masked).toBe('volc****5678')
    expect(JSON.stringify(status)).not.toContain('volc_mediakit_12345678')
  })

  it('拒绝空值、带空白与超长 Key，且不写入', async () => {
    const ctx = harness()
    await expect(saveMediaKitKey(ctx, '')).rejects.toThrow('格式不正确')
    await expect(saveMediaKitKey(ctx, 'has space 123')).rejects.toThrow('格式不正确')
    await expect(saveMediaKitKey(ctx, 'k'.repeat(513))).rejects.toThrow('格式不正确')
    expect((await mediaKitKeyStatus(ctx)).configured).toBe(false)
  })

  it('清除本机值后，环境回退的 VOLCENGINE_API_KEY 仍算已配置', async () => {
    const values = new Map<string, string>([['VOLCENGINE_API_KEY', 'env_key_12345678']])
    const ctx = harness(values)
    const before = await mediaKitKeyStatus(ctx)
    expect(before.configured).toBe(true)
    expect(before.source).toBe('VOLCENGINE_API_KEY')

    await saveMediaKitKey(ctx, 'volc_primary_12345678')
    expect((await mediaKitKeyStatus(ctx)).source).toBe('本机凭据库')

    const cleared = await clearMediaKitKey(ctx)
    expect(cleared.configured).toBe(true)
    expect(cleared.source).toBe('VOLCENGINE_API_KEY')
  })
})
