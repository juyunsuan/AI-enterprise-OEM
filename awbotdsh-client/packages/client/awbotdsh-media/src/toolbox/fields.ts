import type { AcceptKind, ToolModelKind } from './spec.js'

/** Bilingual copy owned by the toolbox page. */
export interface LocalizedText {
  readonly zh: string
  readonly en: string
}

/** Input control a tool form renders. */
export type ToolFieldType = 'text' | 'textarea' | 'number' | 'select' | 'switch' | 'model' | 'upload' | 'box'

/** One declarative form control; executors own the keys their run() reads. */
export interface ToolField {
  readonly key: string
  readonly type: ToolFieldType
  /** Model fields default to required; false keeps an optional AI picker. */
  readonly required?: boolean
  readonly label: LocalizedText
  readonly hint?: LocalizedText
  readonly placeholder?: LocalizedText
  readonly options?: ReadonlyArray<{ readonly value: string; readonly label: LocalizedText }>
  readonly accept?: AcceptKind
  readonly multiple?: boolean
  readonly maxFiles?: number
  readonly modelKind?: ToolModelKind | 'text' | 'asr'
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly defaultValue?: unknown
  /** Render only while another field holds one of these values. */
  readonly when?: { readonly key: string; readonly equals?: unknown; readonly in?: readonly unknown[] }
  /** Visual section heading; adjacent fields with the same section stay together. */
  readonly section?: LocalizedText
}

/** One native tool implementation and the form that feeds it. */
export interface ToolExecutor {
  readonly fields: readonly ToolField[]
  run(input: Record<string, unknown>, run: import('./run.js').ToolRun): Promise<unknown>
}
