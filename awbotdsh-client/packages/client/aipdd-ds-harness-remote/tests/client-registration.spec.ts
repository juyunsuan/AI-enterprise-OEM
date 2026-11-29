/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

describe('AIPDD remote client bundle', () => {
  it('registers the brand-scoped package id the loader requests', () => {
    const ids: string[] = []
    Object.defineProperty(window, '__ModuleLoader__', {
      configurable: true,
      value: { load: (module: { id: string }) => { ids.push(module.id) } },
    })
    try {
      window.eval(readFileSync(resolve(PACKAGE_ROOT, 'dist/client.js'), 'utf8'))
      expect(ids).toEqual(['@aipdd/aipdd-ds-harness-remote'])
    } finally {
      Reflect.deleteProperty(window, '__ModuleLoader__')
    }
  })
})
