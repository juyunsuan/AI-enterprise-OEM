/**
 * 环境监测的凭据分组只保留 AIPDD 媒体 Key。
 *
 * 短剧没有独立的 API Key；火山 MediaKit 由用户在音视频的服务设置里配置，
 * 两者都不属于环境层，重复出现在环境页只会误导用户。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scanEnvironment } from '../src/platform/env-scanner.ts'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'env-credentials-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('环境监测凭据分组', () => {
  it('只检查 AIPDD 媒体 Key，不再探测火山 MediaKit 或短剧 API Key', async () => {
    const hasCredential = vi.fn(async () => true)
    const report = await scanEnvironment({
      dshHome: root,
      home: root,
      platform: 'win32',
      env: {},
      run: async () => ({ ok: false, code: 1, stdout: '', stderr: '', error: 'missing' }),
      probe: async () => false,
      hasCredential,
      release: async () => null,
      ipv6: (async () => null) as never,
    })
    expect(report.items.filter(item => item.group === 'credentials').map(item => item.id)).toEqual(['key-aipdd'])
    expect(hasCredential).toHaveBeenCalledTimes(1)
    expect(hasCredential).toHaveBeenCalledWith('AIPDD_API_KEY')
    expect(report.items.some(item => item.id === 'key-volc' || item.id === 'key-drama')).toBe(false)
  })
})