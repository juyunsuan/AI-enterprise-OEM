/** Durable, credential-free evidence for test and production Desktop uploads. */
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type COS from 'cos-nodejs-sdk-v5'
import { gt, valid } from 'semver'
import { load } from 'js-yaml'
import type { DesktopUploadPlan } from './desktop-upload-plan.ts'
import { freezeDesktopUploadArtifact, type FrozenDesktopArtifact, type DesktopPublishTransport } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish.ts'
import { DESKTOP_COS_REGION } from '@deepseek-ai/dsh-desktop-publisher/desktop-cos.ts'
import { desktopPublishCos } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish-cos.ts'
import { recordPackagingEvent } from './packaging-run.mjs'

const FAILURE_CODES = new Set(['AccessDenied', 'InternalError', 'NoSuchBucket', 'BadDigest', 'SignatureDoesNotMatch',
  'RequestTimeout', 'TimeoutError', 'AbortError', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ENOSPC', 'EACCES', 'EPERM', 'ENOENT'])

/** Object keys fingerprinted into every upload record to bind evidence to this uploader. */
const UPLOADER_SOURCES = {
  'desktop-upload-run.ts': new URL('./desktop-upload-run.ts', import.meta.url),
  'upload-target.ts': new URL('./upload-target.ts', import.meta.url),
  'desktop-upload-plan.ts': new URL('./desktop-upload-plan.ts', import.meta.url),
  'desktop-cos.ts': new URL(import.meta.resolve('@deepseek-ai/dsh-desktop-publisher/desktop-cos.ts')),
  'desktop-publish-cos.ts': new URL(import.meta.resolve('@deepseek-ai/dsh-desktop-publisher/desktop-publish-cos.ts')),
}

function receipt(value: unknown): object {
  if (typeof value !== 'object' || value === null) return {}
  const response = value as { statusCode?: unknown; RequestId?: unknown }
  return {
    ...(typeof response.statusCode === 'number' ? { httpStatus: response.statusCode } : {}),
    ...(typeof response.RequestId === 'string' && /^[\w+/=.-]{1,256}$/u.test(response.RequestId)
      ? { requestId: response.RequestId } : {}),
  }
}

function failureReceipt(error: unknown): object {
  const codes = typeof error === 'object' && error !== null
    ? ['code' in error ? error.code : undefined, 'name' in error ? error.name : undefined] : []
  const errorCode = codes.find(code => typeof code === 'string' && FAILURE_CODES.has(code)) ?? 'UNCLASSIFIED'
  return { errorCode, ...receipt(error) }
}

function remoteVersion(contents: string): string {
  let value: unknown
  try { value = load(contents) }
  catch { throw new Error('desktop upload: remote channel is invalid') }
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || !('version' in value) || typeof value.version !== 'string' || valid(value.version) === null) {
    throw new Error('desktop upload: remote channel version is invalid')
  }
  return value.version
}

/**
 * Upload an already validated installer or update plan, flushing intent and response evidence around every PUT.
 *
 * Each object is sent as one streamed PUT with an explicit length and Content-MD5, which is also
 * what keeps the COS SDK's internal retry path unreachable: it repeats a request only when the
 * body is not a stream. This function never retries either, so every confirmed PUT is the only
 * write for its key.
 * @param plan Validated release metadata; credential values must not be included.
 * @param cos Caller-owned client from the Desktop COS factory in `desktop-cos.ts`.
 * @param recordsRoot Local retained evidence parent, outside disposable artifact directories.
 * @param readRemote Remote byte reader; defaults to the bounded COS transport used by release publication.
 * @returns Fresh record directory after all PUTs succeed; errors retain partial evidence and stop later PUTs.
 */
export async function uploadDesktopRelease(plan: DesktopUploadPlan, cos: COS, recordsRoot: string,
  readRemote: DesktopPublishTransport['read'] = desktopPublishCos(plan, { secretId: '', secretKey: '' }, () => cos).read,
): Promise<string> {
  await mkdir(recordsRoot, { recursive: true })
  const directory = await mkdtemp(join(recordsRoot, `${plan.environment}-${plan.target}-`))
  process.stdout.write(`desktop upload: record ${directory}\n`)
  const startedAt = new Date().toISOString()
  let stage = 'prepare'
  let key: string | undefined
  let confirmedPuts = 0
  let success = false
  let failure: object | undefined
  const frozen: FrozenDesktopArtifact[] = []
  try {
    await writeFile(join(directory, 'events.jsonl'), '', { flag: 'wx', mode: 0o600, flush: true })
    recordPackagingEvent(directory, { type: 'upload-start', environment: plan.environment, target: plan.target, version: plan.version })
    const artifacts = []
    for (const artifact of plan.artifacts) {
      stage = 'hash-input'
      key = artifact.key
      const source = await freezeDesktopUploadArtifact(artifact)
      frozen.push(source)
      artifacts.push({ ...artifact, ...source.fingerprint })
    }
    const sourceSha256: Record<string, string> = {}
    for (const [filename, source] of Object.entries(UPLOADER_SOURCES)) {
      sourceSha256[filename] = createHash('sha256').update(await readFile(source)).digest('hex')
    }
    await writeFile(join(directory, 'plan.json'), `${JSON.stringify({ schemaVersion: 1,
      environment: plan.environment, target: plan.target, version: plan.version, bucket: plan.bucket,
      publicUrl: plan.publicUrl, maxAttempts: 1, sourceSha256, artifacts }, null, 2)}\n`, { flag: 'wx', mode: 0o600, flush: true })
    const channelSnapshots = new Map<string, string | null>()
    for (const artifact of artifacts.filter(item => item.channelMetadata)) {
      stage = 'verify-channel'
      key = artifact.key
      if (artifact.contents === undefined || remoteVersion(artifact.contents) !== plan.version) {
        throw new Error('desktop upload: planned channel version differs from package')
      }
      const remote = await readRemote(artifact.key, true)
      if (remote?.contents !== undefined && gt(remoteVersion(remote.contents), plan.version)) {
        throw new Error('desktop upload: a newer version already owns this channel')
      }
      if (remote?.contents !== undefined && remoteVersion(remote.contents) === plan.version
        && remote.contents !== artifact.contents) {
        throw new Error('desktop upload: the same version already owns different channel bytes')
      }
      channelSnapshots.set(artifact.key, remote?.contents ?? null)
    }
    for (const [index, artifact] of artifacts.entries()) {
      const source = frozen[index]!
      key = artifact.key
      stage = 'verify-input'
      if (source.fingerprint.sha512 !== artifact.sha512 || source.fingerprint.sha256 !== artifact.sha256
        || source.fingerprint.size !== artifact.size || source.fingerprint.size !== artifact.expectedSize
        || source.fingerprint.sha512 !== artifact.expectedSha512 || source.fingerprint.sha256 !== artifact.expectedSha256) {
        throw new Error('desktop upload: input changed')
      }
      if (artifact.channelMetadata) {
        stage = 'verify-channel'
        const current = await readRemote(artifact.key, true)
        if ((current?.contents ?? null) !== channelSnapshots.get(artifact.key)) {
          throw new Error('desktop upload: channel changed after preflight')
        }
      }
      stage = 'put'
      recordPackagingEvent(directory, { type: 'put-intent', key, size: artifact.size, sha512: artifact.sha512,
        channelMetadata: artifact.channelMetadata })
      const body = source.body()
      try {
        const response = await cos.putObject({ Bucket: plan.bucket, Region: DESKTOP_COS_REGION, Key: key,
          Body: body, ContentLength: artifact.size, ContentType: artifact.contentType,
          Headers: { 'Content-MD5': artifact.md5,
            ...(artifact.channelMetadata ? {} : { 'x-cos-forbid-overwrite': 'true' }),
            ...(artifact.contentDisposition ? { 'Content-Disposition': artifact.contentDisposition } : {}) } })
        confirmedPuts++
        stage = 'record-response'
        recordPackagingEvent(directory, { type: 'put-confirmed', key, attempts: 1, ...receipt(response) })
      } finally {
        body.destroy()
        if (!body.closed) await once(body, 'close')
      }
      process.stdout.write(`desktop upload: uploaded ${key}\n`)
      stage = 'verify-readback'
      const remote = await readRemote(key, artifact.channelMetadata)
      if (remote?.size !== artifact.size || remote.sha512 !== artifact.sha512
        || (artifact.contentDisposition !== undefined && remote.contentDisposition !== artifact.contentDisposition)) {
        throw new Error('desktop upload: remote bytes or download metadata are unconfirmed')
      }
      recordPackagingEvent(directory, { type: 'put-verified', key, size: remote.size, sha512: remote.sha512 })
    }
    stage = 'complete'
    recordPackagingEvent(directory, { type: 'upload-complete', confirmedPuts })
    success = true
    return directory
  } catch (error) {
    failure = failureReceipt(error)
    throw new Error(`desktop upload: stopped at ${stage}; inspect ${directory} before another upload`)
  } finally {
    try {
      await writeFile(join(directory, 'result.json'), `${JSON.stringify({ schemaVersion: 1, startedAt,
        finishedAt: new Date().toISOString(), environment: plan.environment, target: plan.target, version: plan.version,
        success, stage, key, confirmedPuts, failure, publicReadback: success ? 'performed' : 'not-completed' }, null, 2)}\n`,
      { flag: 'wx', mode: 0o600, flush: true })
    } finally { await Promise.all(frozen.map(source => source.close())) }
  }
}
