/** State owner for the optional local settings-document action. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the ctx.remote merge into this program.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SettingsDescribeFace } from '@deepseek-ai/dsh-client-ui-settings/client'

/** Browser state of the Host-owned settings document. */
export interface SettingsDocumentState {
  /** Metadata-loading phase; unavailable means the provider has no local document or the read failed. */
  status: 'idle' | 'loading' | 'ready' | 'unavailable'
  /** Whether one redacted-document request is in flight. */
  opening: boolean
  /** Whether the read-only viewer is visible. */
  visible: boolean
  /** Last successfully read redacted YAML. */
  content: string | null
  /** Last metadata/document-read diagnostic; UI exposes only localized copy. */
  error: string | null
}

/** Derives local-document availability from the shared mirror and reads the pathless Host-owned preview. */
export class SettingsDocumentStore {
  /** uSES-safe state source shared by the registered header action. */
  readonly store: SnapshotStore<SettingsDocumentState> = createSnapshotStore({
    status: 'idle', opening: false, visible: false, content: null, error: null,
  })

  private following: (() => void) | undefined
  private request = 0

  /**
   * @param ctx - the plugin's context, whose loopback `remote.settings`
   * namespace reads the provider document.
   * @param describeFace - the shared mirror's describe face (`hasDocument` source).
   */
  constructor(
    private readonly ctx: ClientContext,
    private readonly describeFace: SettingsDescribeFace,
  ) {}

  /**
   * Begin following the mirror (idempotent) and reflect whether the current
   * provider owns a local document.
   * @returns settlement once the snapshot reflects the mirror.
   */
  async load(): Promise<void> {
    this.following ??= this.describeFace.subscribe(() => { this.derive() })
    this.store.update((state) => {
      state.status = 'loading'
      state.error = null
    })
    await this.describeFace.ensure()
    this.derive()
  }

  /**
   * Open the read-only viewer and read a redacted document once; concurrent
   * gestures collapse behind the in-flight action.
   * @returns after the preview request settles, or immediately when unavailable/already opening.
   */
  async open(): Promise<void> {
    const current = this.store.getSnapshot()
    if (current.status !== 'ready' || current.opening) return
    const request = ++this.request
    this.store.update((state) => {
      state.opening = true
      state.visible = true
      state.content = null
      state.error = null
    })
    try {
      const result = await this.ctx.remote.settings.readSettingsDocument()
      if (request !== this.request) return
      if (!result.ok) {
        const { message } = result.error
        this.store.update((state) => { state.error = message })
      } else {
        this.store.update((state) => { state.content = result.value.content })
      }
    } catch (error: unknown) {
      if (request === this.request) {
        this.store.update((state) => { state.error = error instanceof Error ? error.message : String(error) })
      }
    } finally {
      if (request === this.request) this.store.update((state) => { state.opening = false })
    }
  }

  /** Close the viewer and ignore any in-flight read when it settles. */
  close(): void {
    this.request++
    this.store.update((state) => {
      state.opening = false
      state.visible = false
      state.content = null
      state.error = null
    })
  }

  /** Stop following the mirror and ignore in-flight reads. */
  dispose(): void {
    this.request++
    this.following?.()
    this.following = undefined
  }

  private derive(): void {
    const mirrored = this.describeFace.getSnapshot()
    if (mirrored.view === undefined) {
      // A held failure with no answer means the document cannot be located;
      // without one the read is still in flight and loading stands.
      if (mirrored.error !== null) {
        this.store.update((state) => {
          state.status = 'unavailable'
          state.error = mirrored.error
        })
      }
      return
    }
    const { hasDocument } = mirrored.view
    this.store.update((state) => {
      state.status = hasDocument ? 'ready' : 'unavailable'
      state.error = null
      if (!hasDocument) {
        state.opening = false
        state.visible = false
        state.content = null
      }
    })
    if (!hasDocument) this.request++
  }
}
