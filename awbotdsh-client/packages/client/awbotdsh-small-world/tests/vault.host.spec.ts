import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DeviceTokenVault } from '../src/vault.ts'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

async function temporary(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'small-world-vault-'))
  directories.push(directory)
  return directory
}

describe.skipIf(process.platform !== 'win32')('Windows device token vault', () => {
  it('encrypts at rest and survives a new vault instance', async () => {
    const vault = new DeviceTokenVault(await temporary())
    await expect(vault.get()).resolves.toBeNull()
    await vault.set('test-only-token')
    await expect(new DeviceTokenVault(vault.dataDir).get()).resolves.toBe('test-only-token')
    const disk = await readFile(join(vault.dataDir, 'keys', 'device-token.dpapi'), 'utf8')
    expect(disk).not.toContain('test-only-token')
  })

  it('refuses a legacy plaintext token file', async () => {
    const vault = new DeviceTokenVault(await temporary())
    await mkdir(join(vault.dataDir, 'keys'), { recursive: true })
    await writeFile(join(vault.dataDir, 'keys', 'device-token'), 'legacy-plaintext')
    await expect(vault.get()).rejects.toThrow(/明文/)
    await expect(vault.set('replacement')).rejects.toThrow(/明文/)
  })
})
