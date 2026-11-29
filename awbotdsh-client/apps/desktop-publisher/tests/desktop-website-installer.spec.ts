import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createDesktopCos } from '@deepseek-ai/dsh-desktop-publisher/desktop-cos.ts'
import { desktopPublishCos } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish-cos.ts'
import { answer, cosError, startCosLoopback } from './cos-loopback.ts'
import { prepareWebsiteInstaller, uploadWebsiteInstaller } from '@deepseek-ai/dsh-desktop-publisher/desktop-website-installer.ts'
import type { DesktopRetainedManifest } from '@deepseek-ai/dsh-desktop-publisher/desktop-release-store.ts'
import type { DesktopPublishRoute } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish-route.ts'
import { desktopBuildRecordFilename, desktopUpdateMetadataFilename, resolveDesktopAutoUpdateConfig } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'

import type { DesktopPackageKernelVerifier } from '@deepseek-ai/dsh-desktop-publisher/desktop-fingerprint-kernel-evidence.ts'

const verifyKernel: DesktopPackageKernelVerifier = async input => input.evidence
const FINGERPRINT_KERNEL = { version: '150.0.7871.186', executableSha256: '1'.repeat(64),
  licenseSha256: '2'.repeat(64), treeSha256: '3'.repeat(64) }

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })
async function fixture(target: DesktopPublishRoute['target'] = 'mac-arm64') {
  const directory = await mkdtemp(join(tmpdir(), 'website-installer-'))
  roots.push(directory)
  const bytes = Buffer.from('final installer bytes')
  const route: DesktopPublishRoute = { runId: '12', attempt: '1', commit: 'a'.repeat(40), sourceRef: 'master',
    channel: 'nightly', runnerName: 'mini', runnerLabel: 'dsh-mini', target, preset: 'production' }
  const filename = `awbotdsh-0.2.1-rc.5-${target}.${target === 'win-x64' ? 'exe' : 'dmg'}`
  await writeFile(join(directory, filename), bytes)
  const platform = target === 'win-x64' ? 'win32' : 'darwin'
  const arch = target === 'mac-arm64' ? 'arm64' : 'x64'
  const publicUrl = resolveDesktopAutoUpdateConfig({
    DSH_DESKTOP_AUTO_UPDATE_ENV: 'production', DSH_DESKTOP_UPDATE_CHANNEL: 'nightly',
  }, platform, arch).publicUrl
  const recordName = desktopBuildRecordFilename(target)
  const record = Buffer.from(JSON.stringify({ schemaVersion: 1, target, version: '0.2.1-rc.5', channel: 'nightly',
    environment: 'production', publicUrl, commit: route.commit, dirty: false, fingerprintKernel: FINGERPRINT_KERNEL,
    ...(target === 'win-x64' ? {} : { installer: { filename, size: bytes.length,
      sha512: createHash('sha512').update(bytes).digest('base64') } }) }))
  await writeFile(join(directory, recordName), record)
  const metadataName = target === 'win-x64' ? desktopUpdateMetadataFilename('0.2.1-rc.5', 'win32', 'nightly') : undefined
  const metadata = metadataName === undefined ? undefined : Buffer.from(JSON.stringify({ version: '0.2.1-rc.5',
    files: [{ url: filename, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') }] }))
  if (metadataName !== undefined && metadata !== undefined) await writeFile(join(directory, metadataName), metadata)
  const manifest: DesktopRetainedManifest = { schemaVersion: 1, source: {
    runId: route.runId, attempt: route.attempt, commit: route.commit, sourceRef: route.sourceRef,
    channel: route.channel, runnerName: route.runnerName, target: route.target, preset: route.preset, repository: 'owner/repo', workflowCommit: route.commit, productVersion: '0.2.1', version: '0.2.1-rc.5',
    testReleaseId: null, qualification: target === 'win-x64' ? 'signed' : 'notarized',
  }, files: [{ name: filename, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') },
    { name: recordName, size: record.length, sha512: createHash('sha512').update(record).digest('base64') },
    ...(metadataName === undefined || metadata === undefined ? [] : [{ name: metadataName, size: metadata.length,
      sha512: createHash('sha512').update(metadata).digest('base64') }])] }
  return { directory, bytes, route, manifest }
}

it.each(['mac-arm64', 'mac-x64', 'win-x64'] as const)('accepts only the final %s installer without any update files or current checkout version', async (target) => {
  const f = await fixture(target)
  f.manifest = { ...f.manifest, files: [...f.manifest.files,
    { name: 'missing-update.zip', size: 1, sha512: 'unused' }, { name: 'nightly.yml', size: 1, sha512: 'unused' }] }
  const installer = await prepareWebsiteInstaller(f.directory, f.manifest, f.route, 'owner/repo', 'production-123', verifyKernel)
  try {
    expect(installer.plan.version).toBe('0.2.1-rc.5')
    expect(installer.plan.fingerprintKernel).toEqual(FINGERPRINT_KERNEL)
    expect(installer.plan.artifacts).toHaveLength(1)
    expect(installer.digest).toEqual({ size: f.bytes.length, sha512: f.manifest.files[0]!.sha512 })
  } finally { await installer.source.close() }
})

it.each(['missing', 'filename', 'size', 'sha512'] as const)('rejects %s macOS completion-record installer evidence', async (scenario) => {
  const f = await fixture()
  const recordName = desktopBuildRecordFilename(f.route.target)
  const record = JSON.parse(await readFile(join(f.directory, recordName), 'utf8')) as Record<string, unknown>
  if (scenario === 'missing') delete record.installer
  else {
    const installer = record.installer as Record<string, unknown>
    if (scenario === 'filename') installer.filename = 'other.dmg'
    if (scenario === 'size') installer.size = 1
    if (scenario === 'sha512') installer.sha512 = 'other'
  }
  const contents = Buffer.from(JSON.stringify(record))
  await writeFile(join(f.directory, recordName), contents)
  const manifest = { ...f.manifest, files: f.manifest.files.map(file => file.name === recordName
    ? { ...file, size: contents.length, sha512: createHash('sha512').update(contents).digest('base64') } : file) }
  await expect(prepareWebsiteInstaller(f.directory, manifest, f.route, 'owner/repo', 'production-123', verifyKernel))
    .rejects.toThrow(/installer identity differs/u)
})

it.each(['missing', 'size', 'sha512'] as const)('rejects %s Windows updater installer evidence', async (scenario) => {
  const f = await fixture('win-x64')
  const metadataName = desktopUpdateMetadataFilename('0.2.1-rc.5', 'win32', 'nightly')
  const metadata = JSON.parse(await readFile(join(f.directory, metadataName), 'utf8')) as Record<string, unknown>
  const files = metadata.files as Record<string, unknown>[]
  if (scenario === 'missing') files.splice(0)
  if (scenario === 'size') files[0]!.size = 1
  if (scenario === 'sha512') files[0]!.sha512 = 'other'
  const contents = Buffer.from(JSON.stringify(metadata))
  await writeFile(join(f.directory, metadataName), contents)
  const manifest = { ...f.manifest, files: f.manifest.files.map(file => file.name === metadataName
    ? { ...file, size: contents.length, sha512: createHash('sha512').update(contents).digest('base64') } : file) }
  await expect(prepareWebsiteInstaller(f.directory, manifest, f.route, 'owner/repo', 'production-123', verifyKernel))
    .rejects.toThrow(scenario === 'missing' ? /exactly once/u : /installer identity differs/u)
})

it('rejects changed installer bytes', async () => {
  const f = await fixture()
  await writeFile(join(f.directory, f.manifest.files[0]!.name), 'wrong bytes')
  await expect(prepareWebsiteInstaller(f.directory, f.manifest, f.route, 'owner/repo', 'production-123', verifyKernel)).rejects.toThrow('differs from build manifest')
})

it('uploads the same frozen bytes that kernel verification inspected', async () => {
  const f = await fixture()
  const original = join(f.directory, f.manifest.files[0]!.name)
  let verifiedPath: string | undefined
  const installer = await prepareWebsiteInstaller(f.directory, f.manifest, f.route, 'owner/repo', 'production-123', async (input) => {
    verifiedPath = input.packagePath
    expect(input.packagePath).not.toBe(original)
    expect(input.packagePath).toMatch(/\.dmg$/u)
    return input.evidence
  })
  try {
    await writeFile(original, 'replacement after verification')
    const chunks: Buffer[] = []
    const cos = Object.assign(new EventEmitter(), {
      async putObject(options: { Body: AsyncIterable<Buffer> }) {
        for await (const bytes of options.Body) chunks.push(Buffer.from(bytes))
        return { statusCode: 200 }
      },
    }) as unknown as ReturnType<typeof createDesktopCos>
    const disposition = `attachment; filename="${f.manifest.files[0]!.name}"`
    let reads = 0
    const transport = { read: async () => ++reads === 1 ? null : ({
      size: f.bytes.length, sha512: f.manifest.files[0]!.sha512, contentDisposition: disposition,
    }) }
    expect(await uploadWebsiteInstaller(installer, { secretId: 'fixture-id', secretKey: 'fixture-key' }, transport,
      async () => {}, { createClient: () => cos })).toBe('uploaded')
    expect(verifiedPath).toBe(installer.source.path)
    expect(Buffer.concat(chunks)).toEqual(f.bytes)
  } finally { await installer.source.close() }
})

it.each(['missing', 'changed', 'evidence'] as const)('rejects %s package kernel evidence before website publication', async (scenario) => {
  const f = await fixture()
  const recordName = desktopBuildRecordFilename(f.route.target)
  let manifest = f.manifest
  if (scenario === 'missing') manifest = { ...manifest, files: manifest.files.filter(file => file.name !== recordName) }
  if (scenario === 'changed') await writeFile(join(f.directory, recordName), 'changed')
  if (scenario === 'evidence') {
    const record = JSON.parse(await readFile(join(f.directory, recordName), 'utf8')) as Record<string, unknown>
    delete record.fingerprintKernel
    const contents = Buffer.from(JSON.stringify(record))
    await writeFile(join(f.directory, recordName), contents)
    manifest = { ...manifest, files: manifest.files.map(file => file.name === recordName
      ? { ...file, size: contents.length, sha512: createHash('sha512').update(contents).digest('base64') } : file) }
  }
  await expect(prepareWebsiteInstaller(f.directory, manifest, f.route, 'owner/repo', 'production-123', verifyKernel))
    .rejects.toThrow(scenario === 'evidence' ? /fingerprint kernel evidence/u
      : scenario === 'missing' ? /manifest has no retained file/u : /differs from manifest/u)
})

it.each(['preset', 'qualification', 'attempt', 'commit', 'target', 'repository', 'runId', 'runnerName', 'sourceRef', 'channel'] as const)('rejects mismatched %s even when file bytes match', async (field) => {
  const f = await fixture()
  const source = { ...f.manifest.source }
  if (field === 'preset') source.preset = 'test'
  if (field === 'qualification') source.qualification = 'unnotarized'
  if (field === 'attempt') source.attempt = '2'
  if (field === 'commit') source.commit = 'b'.repeat(40)
  if (field === 'target') source.target = 'mac-x64'
  if (field === 'repository') source.repository = 'other/repo'
  if (field === 'runId') source.runId = '13'
  if (field === 'runnerName') source.runnerName = 'other'
  if (field === 'sourceRef') source.sourceRef = 'dsh-v0.2.1'
  if (field === 'channel') source.channel = 'stable'
  await expect(prepareWebsiteInstaller(f.directory, { ...f.manifest, source }, f.route, 'owner/repo', 'production-123', verifyKernel)).rejects.toThrow('identity or production qualification mismatch')
})

it.each(['absent', 'missing-header', 'wrong-header', 'header-not-retained'] as const)('reconciles %s after audit failure without repeating the fixed-object PUT', async (initial) => {
  const f = await fixture()
  const installer = await prepareWebsiteInstaller(f.directory, f.manifest, f.route, 'owner/repo', 'production-123', verifyKernel)
  let stored: Buffer | undefined = initial === 'absent' ? undefined : f.bytes
  const disposition = `attachment; filename="${f.manifest.files[0]!.name}"`
  let storedDisposition = initial === 'wrong-header' ? 'attachment; filename="old.dmg"' : undefined
  const server = await startCosLoopback((request, response) => {
    if (request.method === 'PUT') {
      expect(request.headers['x-cos-forbid-overwrite']).toBeUndefined()
      expect(request.headers['content-md5']).toBe(createHash('md5').update(f.bytes).digest('base64'))
      expect(request.headers['content-disposition']).toBe(disposition)
      storedDisposition = disposition
      stored = request.body
      answer(response)
    } else if (stored) answer(response, 200, stored, storedDisposition && initial !== 'header-not-retained' ? { 'content-disposition': storedDisposition } : {})
    else answer(response, 404, cosError('NoSuchKey'))
  })
  try {
    const credentials = { secretId: 'fixture-id', secretKey: 'fixture-key' }
    const createClient: typeof createDesktopCos = (credentials) => {
      const client = createDesktopCos(credentials)
      server.redirect(client)
      return client
    }
    const transport = desktopPublishCos(installer.plan, credentials, createClient)
    await expect(uploadWebsiteInstaller(installer, credentials, transport, async (event) => {
      if (event === 'uploaded') throw new Error('audit unavailable')
    }, { createClient })).rejects.toThrow(initial === 'header-not-retained' ? 'remote download filename unconfirmed' : 'audit unavailable')
    if (initial === 'header-not-retained') {
      expect(server.requests.filter(request => request.method === 'PUT')).toHaveLength(1)
      return
    }
    const events: string[] = []
    expect(await uploadWebsiteInstaller(installer, credentials, transport, async (event) => { events.push(event) }, { createClient })).toBe('present')
    expect(events).toEqual(['uploaded'])
    expect(stored).toEqual(f.bytes)
    expect(server.requests.filter(request => request.method === 'PUT')).toHaveLength(1)
  } finally { await installer.source.close(); await server.close() }
})

it('does not replace changed bytes when recovering an already completed publication', async () => {
  const f = await fixture()
  const installer = await prepareWebsiteInstaller(f.directory, f.manifest, f.route, 'owner/repo', 'production-123', verifyKernel)
  try {
    await expect(uploadWebsiteInstaller(installer, { secretId: 'fixture-id', secretKey: 'fixture-key' },
      { read: async () => ({ size: 1, sha512: 'different' }) }, async () => { throw new Error('unexpected write intent') },
      { createClient: () => { throw new Error('unexpected PUT') }, previouslyUploaded: true })).rejects.toThrow('recorded upload no longer matches')
  } finally { await installer.source.close() }
})

it('rejects an unsupported source ref even when route and manifest agree', async () => {
  const f = await fixture()
  const route = { ...f.route, sourceRef: 'feature/unapproved' }
  const manifest = { ...f.manifest, source: { ...f.manifest.source, sourceRef: route.sourceRef } }
  await expect(prepareWebsiteInstaller(f.directory, manifest, route, 'owner/repo', 'production-123', verifyKernel)).rejects.toThrow('identity or production qualification mismatch')
})
