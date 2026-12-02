// oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
// oxlint-disable typescript/no-unsafe-return -- runtime modules are plain JavaScript.
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { canReadSocialContent, createLocalServer, socialContentList } from '../runtime/lib/http.js'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { Store } from '../runtime/lib/storage.js'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { SocialService } from '../runtime/lib/social.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup() })

async function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'small-world-social-routes-'))
  const store = new Store(dir)
  const credentials = new Map<string, string>()
  const social = new SocialService(store, {
    getCredential: async (name: string) => credentials.get(name) ?? null,
    setCredential: async (name: string, value: string) => { credentials.set(name, value) },
  })
  const channel = await social.createChannel({ name: 'Public' })
  const content = await social.createChannel({ name: 'Private', visibility: 'PRIVATE' }).then((privateChannel: { id: string }) => social.createContent({ channelId: privateChannel.id, title: 'Hidden', visibility: 'PUBLIC' }))
  const visible = await social.createContent({ channelId: channel.id, title: 'Visible' })
  const runtime = {
    open: true,
    store,
    social: social.dispatch.bind(social),
    publicConfig: () => null,
  }
  const publicServer = await createLocalServer(runtime, { host: '::1', port: 0 })
  const publicPort = (publicServer.address() as AddressInfo).port
  store.setSetting('port', String(publicPort))
  const controlServer = await createLocalServer(runtime, { control: true, host: '::1', port: 0, token: 'test-token' })
  cleanups.push(async () => {
    publicServer.closeAllConnections()
    controlServer.closeAllConnections()
    await Promise.all([
      new Promise<void>((resolve) => { publicServer.close(() => { resolve() }) }),
      new Promise<void>((resolve) => { controlServer.close(() => { resolve() }) }),
    ])
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    publicPort,
    controlPort: (controlServer.address() as AddressInfo).port,
    visible,
    hidden: content,
  }
}

describe('social HTTP boundaries', () => {
  it('publishes only content in public channels and hides restricted details', () => {
    const channels = [{ id: 'public', visibility: 'PUBLIC' }, { id: 'private', visibility: 'PRIVATE' }]
    const contents = [
      { id: 'visible', channel_id: 'public', visibility: 'PUBLIC', title: 'Visible', kind: 'article', summary: '', revision: 1, created_at: 1, updated_at: 1 },
      { id: 'hidden', channel_id: 'private', visibility: 'PUBLIC', title: 'Hidden', kind: 'article', summary: '', revision: 1, created_at: 1, updated_at: 1 },
    ]
    expect(socialContentList(channels, contents, false)).toEqual([expect.objectContaining({ id: 'visible', channelId: 'public' })])
    expect(socialContentList(channels, contents, true)).toHaveLength(2)
    expect(canReadSocialContent({ visibility: 'PUBLIC', channel: channels[0] }, false)).toBe(true)
    expect(canReadSocialContent({ visibility: 'PUBLIC', channel: channels[1] }, false)).toBe(false)
    expect(canReadSocialContent({ visibility: 'PRIVATE', channel: channels[0] }, false)).toBe(false)
    expect(canReadSocialContent({ visibility: 'PRIVATE', channel: channels[0] }, true)).toBe(false)
  })

  it('exports only public feed data from the public origin', async () => {
    const { publicPort } = await fixture()
    const response = await fetch(`http://[::1]:${publicPort}/api/social/export`)
    expect(response.status).toBe(200)
    const feed = await response.json()
    expect(feed.version).toBe(1)
    expect(feed.channels).toEqual([expect.objectContaining({ name: 'Public' })])
    expect(feed.contents).toEqual([expect.objectContaining({ title: 'Visible' })])
    expect(JSON.stringify(feed)).not.toContain('Hidden')
  })

  it('requires the loopback control token before dispatching social actions', async () => {
    const { controlPort, visible } = await fixture()
    const url = `http://[::1]:${controlPort}/api/control/social`
    const denied = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ socialAction: 'content-list' }) })
    expect(denied.status).toBe(401)
    const allowed = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-awbot-session-token': 'test-token' }, body: JSON.stringify({ socialAction: 'content-list' }) })
    expect(allowed.status).toBe(200)
    expect(await allowed.json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: visible.id })]))
  })
})
