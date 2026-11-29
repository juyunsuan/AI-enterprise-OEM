import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type COS from 'cos-nodejs-sdk-v5'
import { afterEach, expect, it } from 'vitest'
import { createDesktopCos } from '@deepseek-ai/dsh-desktop-publisher/desktop-cos.ts'
import { desktopPublishCos } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish-cos.ts'
import { desktopArtifactDigest } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish.ts'
import type { DesktopUploadPlan } from '../src/desktop-upload-types.ts'
import { answer, cosError, startCosLoopback } from './cos-loopback.ts'
import { desktopPublicationFailure } from '@deepseek-ai/dsh-desktop-publisher/desktop-publication-failure.ts'

function approved(contents: string) {
  return { expectedSize: Buffer.byteLength(contents), expectedSha512: createHash('sha512').update(contents).digest('base64'),
    expectedSha256: createHash('sha256').update(contents).digest('hex') }
}

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function retainedArtifact() {
  const root = await mkdtemp(join(tmpdir(), 'desktop-publish-bytes-'))
  roots.push(root)
  const path = join(root, 'file.exe')
  const contents = 'approved installer bytes'
  await writeFile(path, contents)
  const artifact = { path, filename: 'file.exe', key: 'bin/file.exe', contentType: 'application/octet-stream',
    channelMetadata: false, ...approved(contents) }
  const plan: DesktopUploadPlan = {
    environment: 'test', target: 'win-x64', version: '1.0.0', bucket: 'fixture-1250000000', publicUrl: 'https://example.com/',
    fingerprintKernel: { version: '150.0.7871.186', executableSha256: '1'.repeat(64), licenseSha256: '2'.repeat(64), treeSha256: '3'.repeat(64) },
    secretIdEnvName: 'ID', secretKeyEnvName: 'KEY', artifacts: [artifact],
  }
  return { artifact, plan }
}

it.each([true, false])('preserves download headers and verified bytes with overwrite prevention %s', async (forbidOverwrite) => {
  const objects = new Map<string, Buffer>()
  const server = await startCosLoopback((request, response) => {
    if (request.path.includes('versioning')) { answer(response, 403, cosError('AccessDenied')); return }
    if (request.method === 'PUT') {
      expect(request.headers['x-cos-forbid-overwrite']).toBe(forbidOverwrite ? 'true' : undefined)
      expect(request.headers['content-disposition']).toBe('attachment; filename="file.exe"')
      objects.set(request.path, request.body)
      answer(response)
    } else {
      const bytes = objects.get(request.path)
      if (bytes === undefined) answer(response, 404, cosError('NoSuchKey'))
      else answer(response, 200, bytes)
    }
  })
  try {
    const artifact = { path: '', filename: 'file.exe', key: 'bin/file.exe', contents: 'fixture bytes', contentType: 'application/octet-stream', channelMetadata: !forbidOverwrite, contentDisposition: 'attachment; filename="file.exe"', ...approved('fixture bytes') }
    const plan: DesktopUploadPlan = {
      environment: 'test', target: 'win-x64', version: '1.0.0', bucket: 'fixture-1250000000', publicUrl: 'https://example.com/',
      fingerprintKernel: { version: '150.0.7871.186', executableSha256: '1'.repeat(64), licenseSha256: '2'.repeat(64), treeSha256: '3'.repeat(64) },
      secretIdEnvName: 'ID', secretKeyEnvName: 'KEY', artifacts: [artifact],
    }
    const transport = desktopPublishCos(plan, { secretId: 'fixture-id', secretKey: 'fixture-secret' }, (credentials) => {
      const client = createDesktopCos(credentials)
      server.redirect(client)
      return client
    })
    expect(await transport.read(artifact.key, !forbidOverwrite)).toBeNull()
    const digest = await desktopArtifactDigest(artifact)
    await transport.put(artifact, digest, forbidOverwrite)
    expect(await transport.read(artifact.key, !forbidOverwrite)).toEqual({ ...digest, ...(!forbidOverwrite ? { contents: 'fixture bytes' } : {}) })
    await expect(transport.read('elsewhere/file.exe', false)).rejects.toThrow(/outside/u)
    expect(server.requests.filter(request => request.method === 'PUT')).toHaveLength(1)
    expect(server.requests.map(request => request.method)).toEqual(['GET', 'PUT', 'GET'])
    expect(server.requests.every(request => !request.path.includes('versioning'))).toBe(true)
  } finally { await server.close() }
})

it('rejects a retained artifact replaced after digest approval without creating a COS request', async () => {
  const { artifact, plan } = await retainedArtifact()
  const digest = await desktopArtifactDigest(artifact)
  await writeFile(artifact.path, 'replacement bytes')
  let requests = 0
  const transport = desktopPublishCos(plan, { secretId: 'fixture-id', secretKey: 'fixture-secret' }, () => {
    requests++
    throw new Error('COS client must not be created')
  })
  await expect(transport.put(artifact, digest, true)).rejects.toMatchObject({ code: 'invalid-plan' })
  expect(requests).toBe(0)
})

it('streams approved frozen bytes when the COS client replaces the retained path before reading its body', async () => {
  const { artifact, plan } = await retainedArtifact()
  const digest = await desktopArtifactDigest(artifact)
  const sent: Buffer[] = []
  const cos = Object.assign(new EventEmitter(), {
    async putObject(options: { Body: AsyncIterable<Buffer> }) {
      await writeFile(artifact.path, 'replacement bytes')
      for await (const bytes of options.Body) sent.push(Buffer.from(bytes))
      return { statusCode: 200 }
    },
  }) as unknown as COS
  const transport = desktopPublishCos(plan, { secretId: 'fixture-id', secretKey: 'fixture-secret' }, () => cos)
  await transport.put(artifact, digest, true)
  expect(Buffer.concat(sent).toString()).toBe('approved installer bytes')
  expect(await readFile(artifact.path, 'utf8')).toBe('replacement bytes')
})

it('propagates an oversized channel stream error through the SDK and closes the request', async () => {
  const server = await startCosLoopback((_request, response) => { answer(response, 200, Buffer.alloc(1024 * 1024 + 1, 65)) })
  try {
    const artifact = { path: '', filename: 'nightly.yml', key: 'feed/nightly.yml', contents: 'version: 1.0.0\n', contentType: 'application/yaml', channelMetadata: true, ...approved('version: 1.0.0\n') }
    const plan: DesktopUploadPlan = { environment: 'test', target: 'win-x64', version: '1.0.0', bucket: 'fixture-1250000000',
      fingerprintKernel: { version: '150.0.7871.186', executableSha256: '1'.repeat(64), licenseSha256: '2'.repeat(64), treeSha256: '3'.repeat(64) },
      publicUrl: 'https://example.com/', secretIdEnvName: 'ID', secretKeyEnvName: 'KEY', artifacts: [artifact] }
    const transport = desktopPublishCos(plan, { secretId: 'fixture-id', secretKey: 'fixture-secret' }, (credentials) => {
      const client = createDesktopCos(credentials)
      server.redirect(client)
      return client
    })
    await expect(transport.read(artifact.key, true)).rejects.toThrow(/exceeds 1 MiB/u)
    expect(server.requests).toHaveLength(1)
  } finally { await server.close() }
})

it.each(['GetObject', 'PutObject'] as const)('reports %s denial with a safe COS receipt', async (operation) => {
  const server = await startCosLoopback((_request, response) => {
    answer(response, 403, cosError('AccessDenied'), { 'content-type': 'application/xml', 'x-cos-request-id': 'fixture-request' })
  })
  try {
    const artifact = { path: '', filename: 'file.exe', key: 'bin/file.exe', contents: 'fixture bytes', contentType: 'application/octet-stream', channelMetadata: false, ...approved('fixture bytes') }
    const plan: DesktopUploadPlan = { environment: 'test', target: 'win-x64', version: '1.0.0', bucket: 'fixture-1250000000',
      fingerprintKernel: { version: '150.0.7871.186', executableSha256: '1'.repeat(64), licenseSha256: '2'.repeat(64), treeSha256: '3'.repeat(64) },
      publicUrl: 'https://example.com/', secretIdEnvName: 'ID', secretKeyEnvName: 'KEY', artifacts: [artifact] }
    const transport = desktopPublishCos(plan, { secretId: 'fixture-id', secretKey: 'fixture-secret' }, (credentials) => {
      const client = createDesktopCos(credentials)
      server.redirect(client)
      return client
    })
    const digest = await desktopArtifactDigest(artifact)
    const pending = operation === 'GetObject' ? transport.read(artifact.key, false) : transport.put(artifact, digest, true)
    const failure = await pending.then(() => { throw new Error('Expected COS denial') }, (error: unknown) => desktopPublicationFailure(error, 'publication'))
    expect(failure).toMatchObject({ operation, code: 'AccessDenied', httpStatus: 403, requestId: 'fixture-request' })
    expect(JSON.stringify(failure)).not.toContain('fixture-secret')
    await expect(JSON.stringify(failure, null, 2) + '\n').toMatchFileSnapshot(`./expected/cos-${operation}-denied.json`)
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]!.method).toBe(operation === 'GetObject' ? 'GET' : 'PUT')
  } finally { await server.close() }
})
