/** Desktop welcome presentation: settings entry points; credentials stay in the settings pages. */
import { useEffect, useState } from 'react'
import type { WelcomeApi, WelcomeSection } from '../welcome-api.ts'

/**
 * Render the standalone welcome entry with localized copy.
 * @param props.api - isolated preload API; no account credentials reach the renderer.
 * @returns the entry page with fixed bottom actions.
 */
export function Welcome({ api }: { api: WelcomeApi }) {
  const { messages: m } = api
  const [pending, setPending] = useState<WelcomeSection | null>(null)

  useEffect(() => {
    document.documentElement.lang = api.id
    document.title = m.welcomeTitle
  }, [api, m.welcomeTitle])

  const open = async (section: WelcomeSection): Promise<void> => {
    if (pending !== null) return
    setPending(section)
    try {
      await api.openSettings(section)
    } catch (_workspaceFailed: unknown) {
      // The Host reports workspace startup failures; keep the entry usable for a retry.
      setPending(null)
    }
  }

  return <>
    <div className="titlebar" aria-hidden="true" />
    <main className="welcome" aria-labelledby="welcome-heading">
      <img className="brand" src="assets/welcome-brand.svg" alt={m.welcomeBrand} width="472" height="40" />
      <div id="tagline" className="tagline">
        <h1 id="welcome-heading"><span>{m.welcomeTaglineBefore}</span><em>{m.welcomeTaglineBrand}</em><span>{m.welcomeTaglineAfter}</span></h1>
        <p id="welcome-description">{m.welcomeDescription}</p>
      </div>
      <div id="entry-actions" className="actions">
        <button id="api-aggregation" className="primary" type="button" disabled={pending !== null}
          onClick={() => { void open('awbotdsh-api') }}>{m.welcomeApiAggregation}</button>
        <button id="api-key" className="secondary" type="button" disabled={pending !== null}
          onClick={() => { void open('models') }}>{m.welcomeApiKey}</button>
      </div>
    </main>
  </>
}
