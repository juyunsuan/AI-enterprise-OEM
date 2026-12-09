/** Bounded, secret-safe projection of a profile patch for the Client viewer. */
import type z from '@deepseek-ai/schemastery'
import { isMap, isNode, isScalar, isSeq, parseDocument, Scalar, visit, type Document, type Node } from 'yaml'
import { redactSecrets } from './redact.ts'

const REDACTED = '[REDACTED]'

function hasAliasOrMergeKey(document: Document): boolean {
  const found: { unsafe: boolean } = { unsafe: false }
  visit(document, {
    Alias() { found.unsafe = true },
    Map(_key, node) {
      if (node.items.some(pair => isScalar(pair.key) && pair.key.value === '<<')) found.unsafe = true
    },
  })
  return found.unsafe
}

function assertSafeYaml(document: Document): void {
  if (hasAliasOrMergeKey(document)) throw new Error('Configuration preview does not support YAML aliases or merge keys')
  visit(document, (_key, node) => {
    if (!isNode(node)) return
    node.commentBefore = null
    node.comment = null
  })
}

function redactConfig(document: Document, path: (string | number)[], schema: z<never>): void {
  const current: unknown = document.getIn(path)
  if (!isMap(current)) {
    document.setIn(path, new Scalar(REDACTED))
    return
  }
  const { secrets } = redactSecrets(schema, current.toJSON())
  for (const secret of secrets) {
    if (!secret.set) continue
    const target = [...path, ...secret.path]
    if (document.getIn(target) === undefined) throw new Error('A configured secret could not be located for redaction')
    document.setIn(target, new Scalar(REDACTED))
  }
}

function sanitizeRows(document: Document, node: Node | null, path: (string | number)[], schemas: ReadonlyMap<string, z<never>>): void {
  if (isSeq(node)) {
    node.items.forEach((item, index) => {
      sanitizeRows(document, isNode(item) ? item : null, [...path, index], schemas)
    })
    return
  }
  if (!isMap(node)) return
  if (node.has('config')) {
    const id = node.get('id')
    const schema = node.has('insert') || typeof id !== 'string' ? undefined : schemas.get(id)
    if (schema === undefined) document.setIn([...path, 'config'], new Scalar(REDACTED))
    else redactConfig(document, [...path, 'config'], schema)
  }
  for (const key of ['insert', 'preset']) {
    if (!node.has(key)) continue
    const value = node.get(key)
    sanitizeRows(document, isNode(value) ? value : null, [...path, key], schemas)
  }
}

/**
 * Parse a profile patch and remove schema-declared secrets, comments, and config
 * blocks whose owning schema is unavailable. Aliases and merge keys are refused
 * because they could retain an unredacted value outside the replaced path.
 * @param source - raw profile patch text.
 * @param schemas - live Config schemas keyed by profile entry id.
 * @returns YAML safe for a read-only Client preview.
 */
export function redactSettingsDocument(source: string, schemas: ReadonlyMap<string, z<never>>): string {
  const document = parseDocument(source, {
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }],
  })
  if (document.errors[0] !== undefined) throw document.errors[0]
  if (!isSeq(document.contents)) throw new Error('Profile patch must be a YAML sequence')
  assertSafeYaml(document)
  sanitizeRows(document, document.contents, [], schemas)
  return String(document)
}
