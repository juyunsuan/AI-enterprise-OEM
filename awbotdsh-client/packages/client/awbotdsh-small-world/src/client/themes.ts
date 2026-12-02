import { useEffect, useState, type CSSProperties } from 'react'

export type ThemeMode = 'light' | 'dark'
export type ThemePalette = {
  background: string
  surface: string
  mutedSurface: string
  foreground: string
  foregroundMuted: string
  border: string
  primary: string
  primarySoft: string
  success: string
  warning: string
  error: string
}
export type ThemePackage = {
  format: 'awbotdsh-small-world-theme'
  schemaVersion: 1
  id: string
  name: { zh: string; en: string }
  description: { zh: string; en: string }
  author: string
  modes: Record<ThemeMode, ThemePalette>
}
export type ThemeState = { themes: ThemePackage[]; activeId: string; theme: ThemePackage }

export function useDarkMode(): boolean {
  const [dark, setDark] = useState(() => typeof document !== 'undefined'
    && (document.body.hasAttribute('data-ds-dark-theme') || document.documentElement.style.colorScheme === 'dark'))
  useEffect(() => {
    const update = () => { setDark(document.body.hasAttribute('data-ds-dark-theme') || document.documentElement.style.colorScheme === 'dark') }
    const observer = new MutationObserver(update)
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    return () => { observer.disconnect() }
  }, [])
  return dark
}

export function themeStyle(theme: ThemePackage | undefined, dark: boolean): CSSProperties {
  if (!theme) return {}
  const palette = theme.modes[dark ? 'dark' : 'light']
  const values: Record<string, string> = {
    '--sw-background': palette.background,
    '--sw-surface': palette.surface,
    '--sw-muted-surface': palette.mutedSurface,
    '--sw-foreground': palette.foreground,
    '--sw-foreground-muted': palette.foregroundMuted,
    '--sw-border': palette.border,
    '--sw-primary': palette.primary,
    '--sw-primary-soft': palette.primarySoft,
    '--sw-success': palette.success,
    '--sw-warning': palette.warning,
    '--sw-error': palette.error,
    '--dsw-alias-bg-base': palette.background,
    '--dsw-alias-bg-layer-1': palette.background,
    '--dsw-alias-bg-layer-2': palette.mutedSurface,
    '--dsw-alias-bg-layer-3': palette.mutedSurface,
    '--dsw-alias-card-fill': palette.surface,
    '--dsw-alias-card-fill-hover': palette.mutedSurface,
    '--dsw-alias-settings-card-fill': palette.surface,
    '--dsw-alias-label-primary': palette.foreground,
    '--dsw-alias-label-secondary': palette.foregroundMuted,
    '--dsw-alias-label-tertiary': palette.foregroundMuted,
    '--dsw-alias-label-caption': palette.foregroundMuted,
    '--dsw-alias-label-primary-foreground': palette.surface,
    '--dsw-alias-link': palette.primary,
    '--dsw-alias-state-business-primary': palette.primary,
    '--dsw-alias-state-success-primary': palette.success,
    '--dsw-alias-state-warn-primary': palette.warning,
    '--dsw-alias-state-error-primary': palette.error,
    '--dsw-alias-border-l1': palette.border,
    '--dsw-alias-border-l2': palette.border,
    '--dsw-alias-border-l3': palette.border,
    '--dsw-alias-border-l4': palette.border,
    '--dsw-alias-button-primary-fill': palette.primary,
    '--dsw-alias-button-primary-hover': palette.primary,
    '--dsw-alias-button-primary-dimmed': palette.primarySoft,
    '--dsw-alias-interactive-bg-hover': palette.primarySoft,
    '--dsw-alias-interactive-bg-hover-solid': palette.mutedSurface,
  }
  return { ...values, colorScheme: dark ? 'dark' : 'light' }
}
