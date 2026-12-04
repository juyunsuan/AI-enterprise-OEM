import { describe, expect, it } from 'vitest'
import { themeStyle, type ThemePackage } from '../src/client/themes.ts'

const theme: ThemePackage = {
  format: 'awbotdsh-small-world-theme',
  schemaVersion: 1,
  id: 'test-theme',
  name: { zh: '测试主题', en: 'Test Theme' },
  description: { zh: '测试', en: 'Test' },
  author: 'AWBotDSH',
  modes: {
    light: {
      background: '#f7f9fc', surface: '#ffffff', mutedSurface: '#eef3f9', foreground: '#101828',
      foregroundMuted: '#475467', border: '#e4eaf2', primary: '#4f46e5', primarySoft: '#eef2ff',
      success: '#15803d', warning: '#b45309', error: '#b42318',
    },
    dark: {
      background: '#07111f', surface: '#0b1627', mutedSurface: '#101d31', foreground: '#eaf2ff',
      foregroundMuted: '#a5b4ca', border: '#213149', primary: '#a5b4fc', primarySoft: '#172554',
      success: '#4ade80', warning: '#fbbf24', error: '#fda29b',
    },
  },
}

describe('small-world theme projection', () => {
  it('projects the unified dark surface with the theme accent in light host mode', () => {
    const style = themeStyle(theme, false) as Record<string, string>
    expect(style['--sw-background']).toBe('#0a0c12')
    expect(style['--dsw-alias-card-fill']).toBe('#15161d')
    expect(style['--dsw-alias-label-primary-foreground']).toBe('#15161d')
    expect(style['--dsw-alias-button-primary-fill']).toBe('#a5b4fc')
    expect(style.colorScheme).toBe('dark')
    expect(theme.modes.light.background).toBe('#f7f9fc')
  })

  it('projects the same unified dark surface in dark host mode', () => {
    const style = themeStyle(theme, true) as Record<string, string>
    expect(style['--sw-background']).toBe('#0a0c12')
    expect(style['--dsw-alias-card-fill']).toBe('#15161d')
    expect(style['--dsw-alias-label-primary-foreground']).toBe('#15161d')
    expect(style['--dsw-alias-button-primary-fill']).toBe('#a5b4fc')
    expect(style.colorScheme).toBe('dark')
  })

  it('uses the unified blue palette before themes load', () => {
    const style = themeStyle(undefined, false) as Record<string, string>
    expect(style['--sw-background']).toBe('#0a0c12')
    expect(style['--dsw-alias-card-fill']).toBe('#15161d')
    expect(style['--dsw-alias-button-primary-fill']).toBe('#5ba0ff')
    expect(style.colorScheme).toBe('dark')
  })
})
