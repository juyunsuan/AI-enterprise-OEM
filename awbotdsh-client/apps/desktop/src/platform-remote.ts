/** Platform origin for the bundled AWBotDSH Remote plugin, reused from the platform login. */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Resolve the platform origin the Remote plugin must dial. An explicit
 * AIPDD_REMOTE_SERVER_URL wins; otherwise the address the user already entered
 * for the platform account (awbotdsh-link state) is reused. Without either, the
 * plugin stays disabled: there is deliberately no public server fallback.
 * @param environment - Host environment that points at the Harness home.
 * @returns The platform origin, or undefined when no platform login exists.
 */
export function platformRemoteServerUrl(environment: NodeJS.ProcessEnv): string | undefined {
  const configured = environment.AIPDD_REMOTE_SERVER_URL?.trim()
  if (configured !== undefined && configured !== '') return configured
  const home = environment.DSH_HOME?.trim()
    || join(environment.USERPROFILE?.trim() || environment.HOME?.trim() || homedir(), '.dsh')
  try {
    const state = JSON.parse(readFileSync(join(home, 'awbotdsh-link', 'link.json'), 'utf8')) as { baseUrl?: unknown }
    const raw = typeof state.baseUrl === 'string' ? state.baseUrl.trim() : ''
    if (raw === '') return undefined
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== ''
      || url.search !== '' || url.hash !== '') return undefined
    return url.origin
  } catch {
    return undefined
  }
}
