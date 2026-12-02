// oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
// oxlint-disable typescript/no-unsafe-return -- runtime modules are plain JavaScript.
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { Store } from '../runtime/lib/storage.js'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { SocialService } from '../runtime/lib/social.js'

const cleanups: Array<() => void> = []
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup() })

function fixture(sharedCredentials?: Map<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'small-world-social-'))
  const credentials = sharedCredentials ?? new Map<string, string>()
  const store = new Store(dir)
  cleanups.push(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  const service = new SocialService(store, {
    getCredential: async (name: string) => credentials.get(name) ?? null,
    setCredential: async (name: string, value: string) => { credentials.set(name, value) },
  })
  return { dir, store, service, credentials }
}

describe('local-first social service', () => {
  it('persists a signed identity and refuses to continue without its private key', async () => {
    const first = fixture()
    const identity = (await first.service.status()).identity
    expect(identity.public_key).toMatch(/^[A-Za-z0-9+/=]+$/)
    expect(first.credentials.has('small-world-social-identity')).toBe(true)
    expect(first.store.db.prepare('SELECT * FROM social_identities').get()).toMatchObject({ id: identity.id })
    const secondStore = new Store(first.dir)
    cleanups.push(() => secondStore.close())
    const second = new SocialService(secondStore, { getCredential: async () => null, setCredential: async () => {} })
    await expect(second.status()).rejects.toThrow('private key is unavailable')
  })

  it('keeps immutable signed content revisions, hashes and delete tombstones', async () => {
    const { service, store } = fixture()
    const channel = await service.createChannel({ name: 'Journal' })
    const content = await service.createContent({ channelId: channel.id, title: 'First', body: 'Original' })
    await service.updateContent({ contentId: content.id, title: 'Second', body: 'Updated' })
    await service.deleteContent({ contentId: content.id })
    const revisions = store.db.prepare('SELECT * FROM social_content_revisions ORDER BY revision').all()
    expect(revisions.map((row: { revision: number }) => row.revision)).toEqual([1, 2, 3])
    expect(revisions[1].previous_hash).toBe(revisions[0].event_hash)
    expect(revisions[2].previous_hash).toBe(revisions[1].event_hash)
    expect(revisions[0].payload_json).toContain('Original')
    expect(revisions[2].payload_json).toContain('Delete')
    const identity = (await service.status()).identity
    for (const revision of revisions) {
      const payload: unknown = JSON.parse(String(revision.payload_json))
      expect(service.verifyPayload(identity.public_key, payload, revision.signature)).toBe(true)
    }
    expect(service.listContents()).toEqual([])
    expect(store.db.prepare('SELECT kind FROM social_outbox ORDER BY created_at').all().map((row: { kind: string }) => row.kind)).toEqual(['Create', 'Update', 'Delete'])
  })

  it('upserts subscriptions without creating a server-side copy', async () => {
    const { service, store } = fixture()
    const input = { channelAddress: 'http://[2001:db8::1]:17630', publicKey: 'peer-key', name: 'Peer', folder: 'Friends' }
    const first = await service.subscribe(input)
    await service.subscribe({ ...input, name: 'Renamed' })
    expect(service.listSubscriptions()).toHaveLength(1)
    expect(service.listSubscriptions()[0]).toMatchObject({ id: first.id, name: 'Renamed' })
    expect(store.db.prepare('SELECT COUNT(*) AS value FROM social_contents').get().value).toBe(0)
    expect(service.unsubscribe({ subscriptionId: first.id })).toEqual({ removed: true })
  })

  it('exports only public signed content and accepts it under the same identity key', async () => {
    const publisher = fixture()
    const subscriber = fixture()
    const publicChannel = await publisher.service.createChannel({ name: 'Public' })
    const privateChannel = await publisher.service.createChannel({ name: 'Private', visibility: 'PRIVATE' })
    await publisher.service.createContent({ channelId: publicChannel.id, title: 'Visible', body: 'Public body' })
    await publisher.service.createContent({ channelId: privateChannel.id, title: 'Hidden', body: 'Secret body' })
    const identity = (await publisher.service.status()).identity
    const feed = publisher.service.exportPublicFeed()
    expect(feed.channels.map((channel: { name: string }) => channel.name)).toEqual(['Public'])
    expect(feed.contents.map((content: { title: string }) => content.title)).toEqual(['Visible'])
    expect(JSON.stringify(feed)).not.toContain('Secret body')
    const verified = subscriber.service.verifyRemoteFeed(identity.public_key, feed)
    expect(verified.contents[0]).toMatchObject({ title: 'Visible', body: 'Public body', revision: 1 })
  })

  it('rejects unsafe subscription origins and tampered remote signatures', async () => {
    const publisher = fixture()
    const subscriber = fixture()
    const channel = await publisher.service.createChannel({ name: 'Public' })
    await publisher.service.createContent({ channelId: channel.id, title: 'Signed', body: 'Body' })
    const identity = (await publisher.service.status()).identity
    const unsafe = await subscriber.service.subscribe({ channelAddress: 'http://127.0.0.1:17630', publicKey: identity.public_key })
    await expect(subscriber.service.syncSubscription({ subscriptionId: unsafe.id })).rejects.toThrow('global unicast IPv6')
    const subscription = await subscriber.service.subscribe({ channelAddress: 'http://[2409:8a6c::1]:17630', publicKey: identity.public_key })
    const tampered = publisher.service.exportPublicFeed()
    tampered.contents[0].body = 'Tampered'
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(tampered), { status: 200 }))
    try {
      await expect(subscriber.service.syncSubscription({ subscriptionId: subscription.id })).rejects.toThrow('does not match signed payload')
      const feed = publisher.service.exportPublicFeed()
      globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(feed), { status: 200 }))
      const result = await subscriber.service.syncSubscription({ subscriptionId: subscription.id })
      expect(result.contents).toBe(1)
      expect(subscriber.service.listRemoteContents({ subscriptionId: subscription.id })[0]).toMatchObject({ title: 'Signed', body: 'Body', revision: 1 })
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('requires moderation for a moderated channel and exposes only approved comments', async () => {
    const { service } = fixture()
    const channel = await service.createChannel({ name: 'Moderated', commentPolicy: 'MODERATED' })
    const content = await service.createContent({ channelId: channel.id, title: 'Post' })
    const comment = await service.createComment({ contentId: content.id, body: 'Please review' })
    expect(comment.status).toBe('PENDING')
    expect((await service.getContent({ contentId: content.id })).comments).toEqual([])
    service.moderateComment({ commentId: comment.id, status: 'APPROVED' })
    expect((await service.getContent({ contentId: content.id })).comments).toHaveLength(1)
    const closed = await service.createChannel({ name: 'Closed', commentPolicy: 'CLOSED' })
    const closedContent = await service.createContent({ channelId: closed.id, title: 'No comments' })
    await expect(service.createComment({ contentId: closedContent.id, body: 'No' })).rejects.toThrow('comments are closed')
  })

  it('links private-chat events by sender sequence and records signed acknowledgements', async () => {
    const { service } = fixture()
    const conversation = await service.createConversation({ peerIdentity: 'peer-identity', peerName: 'Peer' })
    const first = await service.sendMessage({ conversationId: conversation.id, body: 'Hello' })
    const second = await service.sendMessage({ conversationId: conversation.id, body: 'Again' })
    expect(second.sender_sequence).toBe(2)
    expect(second.previous_event_hash).toBe(first.event_hash)
    expect(service.ackMessage({ messageId: second.id, identityId: 'peer-identity' }).acked).toBe(true)
    const receipts = service.store.db.prepare('SELECT * FROM social_chat_receipts').all()
    expect(receipts).toHaveLength(1)
    expect(receipts[0]).toMatchObject({ message_id: second.id, identity_id: 'peer-identity' })
    const identity = (await service.status()).identity
    expect(service.verifyPayload(identity.public_key, {
      type: 'Message', id: second.id, conversationId: conversation.id, senderIdentity: identity.id,
      senderSequence: 2, previousEventHash: first.event_hash, body: 'Again', createdAt: second.created_at,
    }, second.signature)).toBe(true)
  })

  it('defaults sensitive Bot actions to confirmation and revokes active grants', async () => {
    const { service } = fixture()
    const bot = await service.createBot({ name: 'Draft Bot', capabilities: ['chat.draft', 'message.send'] })
    expect(service.authorizeBotAction({ botId: bot.id, action: 'chat.draft' }).status).toBe('APPROVED')
    const sensitive = service.authorizeBotAction({ botId: bot.id, action: 'message.send', target: 'peer' })
    expect(sensitive.status).toBe('PENDING')
    expect(service.authorizeBotAction({ botId: bot.id, action: 'message.send', confirmation: sensitive.confirmation }).status).toBe('APPROVED')
    await expect(service.grantBot({ botId: bot.id, capabilities: ['file.read'] })).rejects.toThrow('not declared')
    service.revokeBot({ botId: bot.id })
    expect(() => service.authorizeBotAction({ botId: bot.id, action: 'chat.draft' })).toThrow('bot not found')
  })

  it('verifies third-party Bot manifests before installation', async () => {
    const { service } = fixture()
    const pair = generateKeyPairSync('ed25519')
    const publicKey = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    const canonical = (value: unknown): string => {
      if (value === null || typeof value !== 'object') return JSON.stringify(value)
      if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
      return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`
    }
    const manifest = { id: 'external-bot', name: 'External', description: '', visibility: 'PUBLIC', ownerIdentity: 'external-owner', publicKey, capabilities: ['chat.draft'], knowledgeScope: [], tokenBudget: 1000, createdAt: Date.now() }
    const signature = sign(null, Buffer.from(canonical(manifest)), pair.privateKey).toString('base64')
    await expect(service.installBot({ manifest: JSON.stringify(manifest), signature: 'invalid' })).rejects.toThrow('invalid bot signature')
    const installed = await service.installBot({ manifest: JSON.stringify(manifest), signature })
    expect(installed).toMatchObject({ id: manifest.id, installed: 1, public_key: publicKey })
    await expect(service.installBot({ manifest: JSON.stringify({ ...manifest, name: 'Changed' }), signature })).rejects.toThrow('invalid bot signature')
  })
})
