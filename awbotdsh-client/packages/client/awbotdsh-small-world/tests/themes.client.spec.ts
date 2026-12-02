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
  it('uses the light palette without mutating the theme package', () => {
    const style = themeStyle(theme, false) as Record<string, string>
    expect(style['--sw-background']).toBe('#f7f9fc')
    expect(style['--dsw-alias-card-fill']).toBe('#ffffff')
    expect(style['--dsw-alias-label-primary-foreground']).toBe('#ffffff')
    expect(style.colorScheme).toBe('light')
    expect(theme.modes.light.background).toBe('#f7f9fc')
  })

  it('uses the dark palette for host surfaces and controls', () => {
    const style = themeStyle(theme, true) as Record<string, string>
    expect(style['--sw-background']).toBe('#07111f')
    expect(style['--dsw-alias-card-fill']).toBe('#0b1627')
    expect(style['--dsw-alias-label-primary-foreground']).toBe('#0b1627')
    expect(style['--dsw-alias-button-primary-fill']).toBe('#a5b4fc')
    expect(style.colorScheme).toBe('dark')
  })

  it('keeps the host palette unchanged before themes load', () => {
    expect(themeStyle(undefined, false)).toEqual({})
  })
})
