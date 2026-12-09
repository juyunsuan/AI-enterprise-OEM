import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CreditLedger,
  FilePieceSink,
  MemoryPieceSink,
  PieceScheduler,
  buildPieceManifest,
  buildFileManifest,
  decodeRawPublicKey,
  evaluateCreditTier,
  hasScope,
  merkleRoot,
  sha256Hex,
  validateManifest,
  verifyCapabilityToken,
  verifyPiece,
} from '../src/index.ts'
import type { PieceSource } from '../src/index.ts'

const data = new TextEncoder().encode('abcdefghij')
const manifest = buildPieceManifest(data, { pieceSize: 4 })
const slice = (index: number) => data.subarray(index * 4, Math.min((index + 1) * 4, data.length))

function sourceOf(label: string, body: (index: number) => Uint8Array): PieceSource {
  return { label, fetch: async index => ({ body: body(index) }) }
}

const good = sourceOf('good', slice)
const bad = sourceOf('bad', index => new Uint8Array(slice(index).length).fill(1))

let directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.map(directory => rm(directory, { recursive: true, force: true })))
  directories = []
})

async function tempDir(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'p2p-core-'))
  directories.push(directory)
  return directory
}

describe('manifest', () => {
  it('builds pieces, verifies lengths and rejects tampering', () => {
    expect(manifest.pieces).toHaveLength(3)
    expect(manifest.size).toBe(10)
    expect(manifest.root).toBe(merkleRoot(manifest.pieces))
    expect(verifyPiece(manifest, 0, slice(0))).toBe(true)
    expect(verifyPiece(manifest, 2, slice(2))).toBe(true)
    expect(verifyPiece(manifest, 2, slice(1))).toBe(false)
    expect(verifyPiece(manifest, 3, new Uint8Array(0))).toBe(false)
    expect(validateManifest(manifest)).toEqual([])
    expect(validateManifest({ ...manifest, root: '0'.repeat(64) })).toContain('merkle root does not match pieces')
    expect(validateManifest({ ...manifest, pieces: ['not-a-hash'] }).length).toBeGreaterThan(0)
  })

  it('supports empty files', () => {
    const empty = buildPieceManifest(new Uint8Array(0))
    expect(empty.pieces).toEqual([])
    expect(empty.root).toBe('')
    expect(validateManifest(empty)).toEqual([])
  })

  it('builds the same manifest by streaming a file', async () => {
    const directory = await tempDir()
    const file = join(directory, 'asset.bin')
    await writeFile(file, data)
    const streamed = await buildFileManifest(file, { pieceSize: 4, version: 'v3' })
    expect(streamed).toEqual({ ...manifest, version: 'v3' })
  })
})

describe('piece scheduler', () => {
  it('downloads every piece from a good source', async () => {
    const sink = new MemoryPieceSink()
    const result = await new PieceScheduler().run({ manifest, sources: [good], sink, concurrency: 2 })
    expect(result.ok).toBe(true)
    expect(result.completed).toBe(3)
    expect(result.receivedBytes).toBe(10)
    expect(sink.bytes).toEqual(data)
  })

  it('switches away from a lying source and records the failure', async () => {
    const failures: string[] = []
    const sink = new MemoryPieceSink()
    const result = await new PieceScheduler().run({
      manifest, sources: [bad, good], sink, badSourceThreshold: 1,
      onSourceFailure: label => failures.push(label),
    })
    expect(result.ok).toBe(true)
    expect(failures).toEqual(['bad', 'bad', 'bad'])
    expect(sink.bytes).toEqual(data)
  })

  it('fails when every source is bad and keeps the verified prefix', async () => {
    const sink = new MemoryPieceSink()
    const result = await new PieceScheduler().run({ manifest, sources: [bad], sink, badSourceThreshold: 1 })
    expect(result.ok).toBe(false)
    expect(result.completed).toBe(0)
    expect(result.failedPieces).toEqual([0, 1, 2])
  })

  it('resumes from a bitmap and truncates the partial file', async () => {
    const directory = await tempDir()
    const target = join(directory, 'asset.bin')
    const firstSource: PieceSource = {
      label: 'first',
      fetch: async (index) => {
        if (index !== 0) throw new Error('offline')
        return { body: slice(0) }
      },
    }
    const first = await new PieceScheduler().run({ manifest, sources: [firstSource], sink: new FilePieceSink(target), concurrency: 1 })
    expect(first.ok).toBe(false)
    expect(first.failedPieces).toEqual([1, 2])

    const second = await new PieceScheduler().run({
      manifest, sources: [good], sink: new FilePieceSink(target), initialBitmap: first.bitmap, concurrency: 1,
    })
    expect(second.ok).toBe(true)
    expect(await readFile(target)).toEqual(Buffer.from(data))
  })

  it('commits empty files and honours abort', async () => {
    const empty = buildPieceManifest(new Uint8Array(0))
    const emptyResult = await new PieceScheduler().run({ manifest: empty, sources: [good], sink: new MemoryPieceSink() })
    expect(emptyResult.ok).toBe(true)

    const controller = new AbortController()
    controller.abort()
    const aborted = await new PieceScheduler().run({ manifest, sources: [good], sink: new MemoryPieceSink(), signal: controller.signal })
    expect(aborted.ok).toBe(false)
    expect(aborted.aborted).toBe(true)
  })
})

describe('capability token', () => {
  const pair = generateKeyPairSync('ed25519')
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' })
  const rawKey = publicKey.subarray(publicKey.length - 32).toString('base64')

  function tokenOf(claims: Record<string, unknown>): string {
    const header = Buffer.from(JSON.stringify({ alg: 'Ed25519', typ: 'JWT' })).toString('base64url')
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
    const signature = sign(null, Buffer.from(`${header}.${payload}`), pair.privateKey).toString('base64url')
    return `${header}.${payload}.${signature}`
  }

  const now = Math.floor(Date.now() / 1000)
  const claims = { sub: 'world-a', scope: ['download'], iat: now, exp: now + 60, jti: 'j1', share_id: 's1', version: 2 }

  it('accepts a valid token and exposes scope/share claims', () => {
    const state = verifyCapabilityToken(tokenOf(claims), rawKey)
    expect(state.verdict).toBe('valid')
    expect(hasScope(state, 'download')).toBe(true)
    expect(hasScope(state, 'seed')).toBe(false)
    expect(state.claims?.share_id).toBe('s1')
    expect(state.claims?.version).toBe(2)
  })

  it('rejects expired, missing, malformed and forged tokens', () => {
    expect(verifyCapabilityToken(tokenOf(claims), rawKey, Date.now() + 120_000).verdict).toBe('expired')
    expect(verifyCapabilityToken('', rawKey).verdict).toBe('missing')
    expect(verifyCapabilityToken('a.b', rawKey).verdict).toBe('malformed')
    expect(verifyCapabilityToken('a.@@@.c', rawKey).verdict).toBe('malformed')
    expect(verifyCapabilityToken(tokenOf(claims).replace(/.$/, 'x'), rawKey).verdict).toBe('bad_signature')
    expect(verifyCapabilityToken(tokenOf(claims), 'not-a-key').verdict).toBe('bad_signature')
  })

  it('decodes only 32-byte raw keys', () => {
    expect(decodeRawPublicKey(rawKey)).toHaveLength(32)
    expect(decodeRawPublicKey('')).toBeNull()
    expect(decodeRawPublicKey(Buffer.alloc(16).toString('base64'))).toBeNull()
  })
})

describe('credit ledger', () => {
  it('maps contribution facts to tiers', () => {
    const entry = { servedBytes: 100, downloadedBytes: 100 }
    const base = { sharing: true, heartbeatFresh: true, integrityOk: true }
    expect(evaluateCreditTier(entry, { ...base, sharing: false }, { l2MinServedBytes: 1000 })).toBe('L0')
    expect(evaluateCreditTier(entry, { ...base, revoked: true }, { l2MinServedBytes: 1000 })).toBe('L0')
    expect(evaluateCreditTier(entry, base, { l2MinServedBytes: 1000 })).toBe('L2')
    expect(evaluateCreditTier(entry, { ...base, relayEnabled: true }, { l2MinServedBytes: 1000 })).toBe('L3')
    expect(evaluateCreditTier({ servedBytes: 10, downloadedBytes: 100 }, base, { l2MinServedBytes: 1000 })).toBe('L1')
  })

  it('tracks served/downloaded bytes and staleness', () => {
    let now = 1_000
    const ledger = new CreditLedger({ l2MinServedBytes: 100, decayMs: 500 }, () => now)
    ledger.recordServed('peer-a', 60)
    ledger.recordDownloaded('peer-a', 100)
    expect(ledger.get('peer-a')?.servedBytes).toBe(60)
    expect(ledger.tier('peer-a', { sharing: true, heartbeatFresh: true, integrityOk: true })).toBe('L1')
    ledger.recordServed('peer-a', 40)
    expect(ledger.tier('peer-a', { sharing: true, heartbeatFresh: true, integrityOk: true })).toBe('L2')
    now += 600
    expect(ledger.snapshot('peer-a', { sharing: true, heartbeatFresh: true, integrityOk: true }).stale).toBe(true)
    expect(ledger.all()).toHaveLength(1)
  })
})

describe('file sink', () => {
  it('rejects a final hash mismatch and removes the temp file', async () => {
    const directory = await tempDir()
    const target = join(directory, 'mismatch.bin')
    const sink = new FilePieceSink(target, sha256Hex('wrong'))
    await sink.prepare(manifest, new Uint8Array(1))
    await sink.write(0, slice(0))
    await sink.write(1, slice(1))
    await sink.write(2, slice(2))
    await expect(sink.commit()).rejects.toThrow('final sha256 mismatch')
    await expect(readFile(`${target}.part`)).resolves.toEqual(Buffer.from(data))
    await sink.abort()
    await expect(readFile(`${target}.part`)).rejects.toThrow()
  })
})
