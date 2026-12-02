import test from 'node:test'
import assert from 'node:assert/strict'
import { Runtime } from '../lib/runtime.js'

test('visibility changes come from the platform and revoke local sessions', async () => {
  const runtime = new Runtime()
  const settings = new Map([['visibility', 'PUBLIC'], ['visibility_version', '1']])
  const statements = []
  runtime.store = {
    setSetting: (key, value) => settings.set(key, value),
    db: { prepare: (sql) => ({ run: () => statements.push(sql) }) },
  }
  runtime.platform = {
    setVisibility: async (value) => {
      assert.equal(value, 'FRIENDS')
      return { visibility: value, visibilityVersion: 2 }
    },
  }
  assert.deepEqual(await runtime.setVisibility('FRIENDS'), {
    visibility: 'FRIENDS',
    visibilityVersion: 2,
  })
  assert.equal(settings.get('visibility'), 'FRIENDS')
  assert.equal(settings.get('visibility_version'), 2)
  assert.deepEqual(statements, ['DELETE FROM local_sessions'])
  await assert.rejects(runtime.setVisibility('EVERYONE'), /unsupported visibility/)
})

test('mode-specific media stop cannot stop a different active session', async () => {
  const runtime = new Runtime()
  runtime.room = { active: { mode: 'CALL' }, stop: async () => ({ stopped: true }) }
  await assert.rejects(runtime.stopMedia('LIVE'), /current media mode is CALL/)
  assert.deepEqual(await runtime.stopMedia('CALL'), { stopped: true })
})
