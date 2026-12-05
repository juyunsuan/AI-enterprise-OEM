/** Operations available to the isolated native welcome renderer. */

import type { DesktopLocale } from './locale.ts'

/** Private native welcome channels, installed only while its window exists. */
export const WELCOME_IPC = {
  openSettings: 'dsh-welcome:open-settings',
} as const

/** Settings sections the native entry can open. */
export const WELCOME_SECTIONS = ['models', 'awbotdsh-api'] as const

/** A registered settings section reachable from the native entry. */
export type WelcomeSection = (typeof WELCOME_SECTIONS)[number]

/** Host-owned operations used by the welcome window. */
export interface WelcomeOperations {
  /**
   * Enter the workspace and open one registered settings section.
   * @param sectionId - section to open after the workspace loads.
   * @returns completion after the workspace opens.
   */
  openSettings(sectionId: WelcomeSection): Promise<void>
}

/** The renderer receives localized copy and settings navigation. */
export type WelcomeApi = DesktopLocale & WelcomeOperations

/** Authentication facts supplied at cold start or after a completed sign-out. */
export interface WelcomeAuthentication {
  readonly loggedIn: boolean
  readonly hasApiKey: boolean
  /** Any AIPDD / platform API key stored through the settings pages. */
  readonly hasProviderKey: boolean
}

/**
 * Decide whether a startup or sign-out requires the native entry.
 * @param authentication - current account, provider key, and shared aggregation key facts.
 * @returns true only when no authentication route is configured.
 */
export function needsWelcome(authentication: WelcomeAuthentication): boolean {
  return !authentication.loggedIn && !authentication.hasApiKey && !authentication.hasProviderKey
}
