/** Mark over the Session panel toggle while a bound change request needs attention. */

import type { ReactNode } from 'react'
import { createElement } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionActivity, SessionActivitySource } from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PanelSnapshot } from './source.ts'
import { needsAttention } from './status.ts'

/** Id of the activity source, which also keys its icon in the Session island. */
export const ATTENTION_ACTIVITY_ID = 'forge.attention'

/**
 * Build the activity source that reports one ongoing activity per Session while
 * any bound change request needs attention, so the island paints the warning
 * icon beside the toggle.
 * @param panelOf - resolves one Session's panel snapshot hook.
 * @param title - the source's localized name in the island.
 * @returns the source to register with `sessionActivities`.
 */
export function attentionActivitySource(
  panelOf: (sessionId: SessionId) => HostObservable<PanelSnapshot>,
  title: () => string,
): SessionActivitySource {
  return {
    id: ATTENTION_ACTIVITY_ID,
    uncounted: true,
    title,
    observe: (sessionId) => {
      const panel = panelOf(sessionId)
      const attention = (snapshot: PanelSnapshot): readonly SessionActivity[] =>
        snapshot.state?.changeRequests.some(needsAttention) === true
          ? [{ id: ATTENTION_ACTIVITY_ID, status: 'running' }]
          : []
      // Memoized on the panel snapshot identity, so a read after an unobserved change still sees the latest state.
      let from: PanelSnapshot | undefined
      let cached: readonly SessionActivity[] = []
      const snapshot: ObservableSnapshot<readonly SessionActivity[]> = {
        getSnapshot: () => {
          const current = panel.getSnapshot()
          if (current !== from) { from = current; cached = attention(current) }
          return cached
        },
        subscribe: listener => panel.subscribe(listener),
      }
      return snapshot
    },
  }
}

/**
 * Render the warning glyph in the Session island; the activity source above
 * decides when the island shows it.
 * @returns the icon element.
 */
export function AttentionActivityIcon(): ReactNode {
  return createElement(IconWarningOutlineRegular, { size: 16 })
}
