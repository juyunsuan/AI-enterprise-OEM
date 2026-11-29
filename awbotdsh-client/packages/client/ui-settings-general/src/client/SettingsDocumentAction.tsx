/** Optional settings-header action for previewing the file-backed Host document. */

import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Button, CodeBlock, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SettingsDocumentStore } from './settings-document-store.ts'
import css from './SettingsDocumentAction.module.css'

/** Registrant-owned dependencies of {@link SettingsDocumentAction}. */
export interface SettingsDocumentActionInjected {
  /** Provider metadata and action state owner. */
  controller: SettingsDocumentStore
  hooks: {
    /** Controller snapshot bound by the UI renderer as useSnapshot. */
    snapshot: SettingsDocumentStore['store']
  }
}

/** Header-action owner share, localized copy, and the registrant's state face. */
export type SettingsDocumentActionProps =
  PropsRuntime<'settings.action'> & PropsLocale<'settings'> & InjectFace<SettingsDocumentActionInjected>

/**
 * Render the open-document action only after Host metadata confirms document availability.
 * @param props - header owner props, localized copy, and injected document state.
 * @returns the action and its read-only viewer, or null while unavailable.
 */
export function SettingsDocumentAction({ controller, useSnapshot, t }: SettingsDocumentActionProps): ReactNode {
  const state = useSnapshot(snapshot => snapshot)

  useEffect(() => {
    void controller.load()
  }, [controller])

  if (state.status !== 'ready') return null

  return (
    <div className={css.action}>
      {/* Disabling the focused trigger here would erase the modal's return-focus target. */}
      <Button
        variant="outline"
        size="sm"
        onClick={() => { void controller.open() }}
      >
        {t('openDocument')}
      </Button>
      <Modal
        open={state.visible}
        onClose={() => { controller.close() }}
        closeLabel={t('close')}
        title={t('openDocument.title')}
        description={t('openDocument.readOnly')}
        className={css.dialog ?? ''}
        contentClassName={css.content ?? ''}
        footer={<>
          {state.error === null ? null : <Button variant="outline" disabled={state.opening} onClick={() => { void controller.open() }}>
            {t('openDocument.retry')}
          </Button>}
          <Button variant="outline" data-modal-autofocus onClick={() => { controller.close() }}>{t('close')}</Button>
        </>}
      >
        {state.opening ? <div className={css.viewerMessage} role="status">{t('openDocument.loading')}</div> : null}
        {state.error === null ? null : <div className={css.viewerError} role="alert">{t('openDocument.error')}</div>}
        {state.content === null ? null : <CodeBlock
          code={state.content}
          lang="yaml"
          lineNumbers
          className={css.viewer}
          copyLabel={t('openDocument.copy')}
          copiedLabel={t('openDocument.copied')}
        />}
      </Modal>
    </div>
  )
}
