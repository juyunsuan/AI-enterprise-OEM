// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, act, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountDetails, AccountView, SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import { AccountSection, type AccountSectionInjected, type AccountSnapshot, type AipddKeyState, type AwcoinBalance } from '../src/client/AccountSection.tsx'
import type { AccountMenuProps } from '../src/client/AccountMenu.tsx'
import type { AccountNoticesProps } from '../src/client/AccountNotices.tsx'
import type { AccountNotificationsOwnerProps } from '../src/client/account-ui.ts'
import type {} from '../src/client/index.ts'
import { en, zh, type AccountKey } from '../src/client/locales.ts'
import css from '../src/client/AccountSection.module.css'
import type { AccountAvatarSnapshot } from '../src/client/account-avatar.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const FINANCIAL = 'https://app.aipdd.work/#/cn/financial'

/** One resolved theme snapshot per scheme; the slot's theme hook serves these in the application. */
const themeOf = (colorScheme: 'light' | 'dark'): ThemeSnapshot => ({
  preference: colorScheme, fontSizes: { text: 14, code: 11, terminal: 13 }, fontFamilies: { text: '', code: '', terminal: '' },
  active: { id: colorScheme, colorScheme, tokens: {} }, themes: [], revision: 0,
})

function operationsOf(state: Omit<AccountView, 'links'>, details?: Partial<AccountDetails>,
  awcoin?: AwcoinBalance, avatar?: AccountAvatarSnapshot, aipddKey?: AipddKeyState): AccountSectionInjected {
  return {
    hooks: {
      account: {
        getSnapshot: () => ({
          view: { ...state, links: { usageUrl: 'http://localhost:8081/usage', topUpUrl: 'http://localhost:8081/top_up' } },
          details, avatar,
          ...awcoin === undefined ? {} : { awcoin },
          ...aipddKey === undefined ? {} : { aipddKey },
          failed: false,
        }),
        subscribe: () => () => {},
      },
      theme: { getSnapshot: () => themeOf('light'), subscribe: () => () => {} },
    },
    hasRunningAccountTasks: vi.fn(async () => false),
    contactUs: vi.fn(), showLogin: vi.fn(), setOnboarding: vi.fn(),
    refreshAccount: vi.fn(() => Promise.resolve()),
    avatarFailed: vi.fn(),
    start: vi.fn(() => Promise.resolve()), cancel: vi.fn(() => Promise.resolve()), signOut: vi.fn(() => Promise.resolve()),
  }
}

function mount(state: Omit<AccountView, 'links'>, copy: typeof en | typeof zh = en, details?: Partial<AccountDetails>,
  awcoin?: AwcoinBalance, avatar?: AccountAvatarSnapshot, top?: ReactNode, aipddKey?: AipddKeyState) {
  const operations = operationsOf(state, details, awcoin, avatar, aipddKey)
  // AccountSection consumes no global hooks; the slot supplies them in the application.
  const globals = {} as GlobalStandardProps
  render(<AccountSection {...globals} {...operations}
    renderSlot={name => name === 'settings.account.top' ? top : null}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())}
    close={() => {}} t={key => key in copy ? copy[key as AccountKey] : key} />)
  return operations
}

/**
 * @param operations - account face the launcher injects.
 * @param snapshot - reads the account state the launcher renders, so a rerender observes the latest value.
 * @param settingsOpen - whether the settings panel covers the sidebar.
 * @returns the sidebar launcher with its framework hooks wired to the test face.
 */
async function accountMenu(operations: AccountSectionInjected, snapshot: () => AccountSnapshot, settingsOpen: boolean) {
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  return <AccountMenu {...({} as GlobalStandardProps)} {...operations}
    settingsOpen={settingsOpen} useAccount={selector => selector(snapshot())} wide
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())}
    openOnboarding={() => {}} openSettings={() => {}} t={key => en[key as AccountKey]} />
}

it.each([en, zh])('renders account cards without inventing profile or balance data', async (copy) => {
  mount({ status: 'credential-stored', attempt: null }, copy)
  expect(screen.getByText(copy.signedIn)).toBeTruthy()
  expect(screen.getAllByText(copy.loading)).toHaveLength(5)
  expect(screen.getByText(copy.deepseekTitle)).toBeTruthy()
  expect(screen.getByText(copy.aipddTitle)).toBeTruthy()
  expect(screen.getByText(copy.awcoinBalance)).toBeTruthy()
  expect(screen.getByText(copy.apiKey)).toBeTruthy()
  // DeepSeek actions keep the Host Platform URLs; AIPDD actions use the financial page.
  const cards = screen.getByRole('region', { name: copy.nav })
  const hrefsIn = (selector: string, label: string) => [...cards.querySelector(selector)!.querySelectorAll('a')]
    .filter(node => node.textContent?.includes(label)).map(node => node.getAttribute('href'))
  expect(hrefsIn('[data-account-card]', copy.usage)).toEqual(['http://localhost:8081/usage'])
  expect(hrefsIn('[data-account-card]', copy.topUp)).toEqual(['http://localhost:8081/top_up'])
  expect(hrefsIn('[data-aipdd-card]', copy.usage)).toEqual([FINANCIAL])
  expect(hrefsIn('[data-aipdd-card]', copy.topUp)).toEqual([FINANCIAL])
  expect(screen.queryByRole('button', { name: copy.signOut })).toBeNull()
  expect(document.body.textContent).not.toContain('209.00')
  await expect(`${screen.getByRole('region').textContent}\n`).toMatchFileSnapshot(`./expected/account-${copy === en ? 'en' : 'zh'}.txt`)
})

it('starts sign-in and disables cancellation during persistence', async () => {
  const operations = mount({ status: 'signed-out', attempt: null })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.signIn })) })
  expect(operations.start).toHaveBeenCalledOnce()
  cleanup()
  mount({ status: 'signed-out', attempt: { id: 'attempt' as SignInAttemptId, phase: 'committing' } })
  expect(screen.getByRole('button', { name: en.cancel }).hasAttribute('disabled')).toBe(true)
  expect(screen.queryByRole('button', { name: en.signIn })).toBeNull()
})

it.each([en, zh].flatMap(copy => ([false, true, 'unknown'] as const).map(running => ({ copy, running }))))('confirms sidebar sign-out with task impact $running', async ({ copy, running }) => {
  const signOut = vi.fn(() => Promise.resolve())
  const openSettings = vi.fn()
  const operations = mount({ status: 'credential-stored', attempt: null }, copy)
  cleanup()
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  render(<AccountMenu {...({} as GlobalStandardProps)} {...operations} settingsOpen={false} signOut={signOut}
    hasRunningAccountTasks={async () => { if (running === 'unknown') throw new Error('offline'); return running }}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())} wide openOnboarding={() => {}} openSettings={openSettings}
    t={key => key in copy ? copy[key as AccountKey] : key} />)
  fireEvent.click(screen.getByRole('button', { name: copy.menu }))
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([copy.settings, copy.contactUs, copy.signOut])
  await expect(`${screen.getByRole('menu').textContent}\n`).toMatchFileSnapshot(`./expected/menu-${copy === en ? 'en' : 'zh'}.txt`)
  fireEvent.click(screen.getByRole('menuitem', { name: copy.settings }))
  expect(openSettings).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: copy.menu }))
  fireEvent.click(screen.getByRole('menuitem', { name: copy.contactUs }))
  expect(operations.contactUs).toHaveBeenCalledOnce()
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: copy.menu }))
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: copy.signOut })) })
  expect(signOut).not.toHaveBeenCalled()
  expect(screen.getByText(running === 'unknown' ? copy.signOutUnknownDescription : running ? copy.signOutRunningDescription : copy.signOutDescription)).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.signOut })) })
  expect(signOut).toHaveBeenCalledOnce()
  expect(screen.queryByRole('menu')).toBeNull()
})

it.each([en, zh])('updates the Settings menu keycaps and accessible combination from its owner', async (copy) => {
  const operations = mount({ status: 'signed-out', attempt: null }, copy)
  cleanup()
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  const props: AccountMenuProps = {
    ...({} as GlobalStandardProps), ...operations, wide: true, settingsOpen: false,
    useAccount: selector => selector(operations.hooks.account.getSnapshot()),
    useTheme: selector => selector(operations.hooks.theme.getSnapshot()),
    openSettings: vi.fn(() => { expect(document.activeElement).toBe(screen.getByRole('button', { name: copy.menu })) }),
    openOnboarding: vi.fn(),
    t: key => key in copy ? copy[key as AccountKey] : key,
  }
  const view = render(<AccountMenu {...props} settingsShortcut={{ keys: ['⌘', ','], aria: 'Meta+,' }} />)
  fireEvent.click(screen.getByRole('button', { name: copy.menu }))
  const settings = screen.getByRole('menuitem', { name: copy.settings })
  expect(settings.getAttribute('aria-keyshortcuts')).toBe('Meta+,')
  expect([...settings.querySelectorAll('kbd')].map(key => key.textContent)).toEqual(['⌘', ','])

  view.rerender(<AccountMenu {...props} settingsShortcut={{ keys: ['Ctrl', 'Shift', 'S'], aria: 'Control+Shift+S' }} />)
  expect(settings.getAttribute('aria-keyshortcuts')).toBe('Control+Shift+S')
  expect([...settings.querySelectorAll('kbd')].map(key => key.textContent)).toEqual(['Ctrl', 'Shift', 'S'])

  view.rerender(<AccountMenu {...props} />)
  expect(settings.hasAttribute('aria-keyshortcuts')).toBe(false)
  expect(settings.querySelector('kbd')).toBeNull()
  fireEvent.click(settings)
  expect(props.openSettings).toHaveBeenCalledOnce()
})

it.each([en, zh])('offers settings, contact and sign-in from the signed-out account menu', async (copy) => {
  const openSettings = vi.fn()
  const operations = operationsOf({ status: 'signed-out', attempt: null })
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  render(<AccountMenu {...({} as GlobalStandardProps)} {...operations} settingsOpen={false}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())} wide openOnboarding={() => {}} openSettings={openSettings}
    t={key => key in copy ? copy[key as AccountKey] : key} />)
  const trigger = screen.getByRole('button', { name: copy.menu })
  expect(trigger.textContent).toBe(copy.more)
  expect(trigger.querySelector('svg')).not.toBeNull()
  fireEvent.click(trigger)
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([copy.settings, copy.contactUs, copy.signIn])
  await expect(`${screen.getByRole('menu').textContent}\n`).toMatchFileSnapshot(`./expected/menu-signed-out-${copy === en ? 'en' : 'zh'}.txt`)
  fireEvent.click(screen.getByRole('menuitem', { name: copy.settings }))
  expect(openSettings).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: copy.menu }))
  fireEvent.click(screen.getByRole('menuitem', { name: copy.contactUs }))
  expect(operations.contactUs).toHaveBeenCalledOnce()
})

it.each([true, false])('keeps the account inset local through sign-in changes with wide=%s', async (wide) => {
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  let operations = operationsOf({ status: 'signed-out', attempt: null })
  const props: AccountMenuProps = {
    ...({} as GlobalStandardProps), ...operations, wide, settingsOpen: false,
    useAccount: selector => selector(operations.hooks.account.getSnapshot()),
    useTheme: selector => selector(operations.hooks.theme.getSnapshot()),
    openSettings: vi.fn(), openOnboarding: vi.fn(), t: key => en[key as AccountKey],
  }
  const view = render(<AccountMenu {...props} />)
  const root = view.container.firstElementChild
  const trigger = screen.getByRole('button', { name: en.menu })
  trigger.focus()
  expect(root?.getAttribute('data-inset')).toBe('false')
  operations = operationsOf({ status: 'credential-stored', attempt: null })
  view.rerender(<AccountMenu {...props} />)
  expect(root?.getAttribute('data-inset')).toBe(String(wide))
  expect(screen.getByRole('button', { name: en.menu })).toBe(trigger)
  expect(document.activeElement).toBe(trigger)
  operations = operationsOf({ status: 'signed-out', attempt: null })
  view.rerender(<AccountMenu {...props} />)
  expect(root?.getAttribute('data-inset')).toBe('false')
})

it('reports a failed start in the login dialog, not as a sidebar alert', async () => {
  const operations = mount({ status: 'signed-out', attempt: null })
  cleanup()
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  const links = { usageUrl: 'http://localhost:8081/usage', topUpUrl: 'http://localhost:8081/top_up' }
  let snapshot: AccountSnapshot = { view: { status: 'signed-out', attempt: null, links }, details: undefined, avatar: undefined, failed: false }
  // The plugin's start publishes the failure through the account snapshot, then rejects.
  const start = vi.fn((): Promise<void> => {
    snapshot = { ...snapshot, loginVisible: true, loginFailed: true }
    return Promise.reject(new Error('account start failed'))
  })
  const view = render(<AccountMenu {...({} as GlobalStandardProps)} {...operations} settingsOpen={false}
    start={start}
    useAccount={selector => selector(snapshot)} useTheme={selector => selector(operations.hooks.theme.getSnapshot())}
    wide openOnboarding={() => {}} openSettings={() => {}}
    t={key => key in en ? en[key as AccountKey] : key} />)
  fireEvent.click(screen.getByRole('button', { name: en.menu }))
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: en.signIn })) })
  expect(start).toHaveBeenCalledOnce()
  expect(screen.queryByRole('alert')).toBeNull()
  view.rerender(<AccountMenu {...({} as GlobalStandardProps)} {...operations} settingsOpen={false}
    start={start}
    useAccount={selector => selector(snapshot)} useTheme={selector => selector(operations.hooks.theme.getSnapshot())}
    wide openOnboarding={() => {}} openSettings={() => {}}
    t={key => key in en ? en[key as AccountKey] : key} />)
  expect(screen.getByRole('dialog').textContent).toContain(en.failed)
  expect(screen.queryByRole('alert')).toBeNull()
  // The dialog is the only place that reports the failure, so its copy appears once.
  expect(document.body.textContent.split(en.failed)).toHaveLength(2)
  await expect(`${document.body.textContent}\n`).toMatchFileSnapshot('./expected/login-failed-en.txt')
})

it('keeps the confirmation dialog open after a failed sign-out', async () => {
  const operations = mount({ status: 'credential-stored', attempt: null })
  cleanup()
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  const signOut = vi.fn((): Promise<void> => Promise.reject(new Error('account sign-out failed')))
  render(<AccountMenu {...({} as GlobalStandardProps)} {...operations} settingsOpen={false}
    signOut={signOut}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())} wide
    openOnboarding={() => {}} openSettings={() => {}} t={key => key in en ? en[key as AccountKey] : key} />)
  fireEvent.click(screen.getByRole('button', { name: en.menu }))
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: en.signOut })) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.signOut })) })
  // The confirmation dialog owns the failure; the launcher renders no error of its own.
  const dialog = screen.getByRole('dialog')
  expect(within(dialog).getByRole('alert').textContent).toBe(en.failed)
})

it.each([en, zh])('renders Platform profile and recharge wallet balances', async (copy) => {
  mount({ status: 'credential-stored', attempt: null }, copy, {
    profile: { status: 'ready', value: { id: null, name: 'Harness Mock (TEST ONLY)', contact: '138****0000' } },
    balance: { status: 'ready', bonusWallets: [], value: [{ currency: 'CNY', balance: '1234.56000000' }, { currency: 'USD', balance: '0.00000100' }] },
  })
  expect(screen.getByText('Harness Mock (TEST ONLY)')).toBeTruthy()
  expect(screen.getByText('138****0000')).toBeTruthy()
  expect(screen.getByText('¥1,234.56')).toBeTruthy()
  expect(screen.getByText('<$0.01')).toBeTruthy()
  await expect(`${screen.getByRole('region').textContent}\n`).toMatchFileSnapshot(`./expected/details-${copy === en ? 'en' : 'zh'}.txt`)
})

it('splits DeepSeek and AIPDD into two cards below the top slot', () => {
  mount({ status: 'credential-stored', attempt: null }, en, undefined, { status: 'ready', value: 1 }, undefined,
    <div data-testid="binding">设备绑定</div>, { status: 'ready', configured: true, masked: 'sk-****bbbb' })
  const region = screen.getByRole('region', { name: en.nav })
  expect(region.firstElementChild?.getAttribute('data-testid')).toBe('binding')
  expect(region.querySelectorAll('[data-account-card]')).toHaveLength(1)
  expect(region.querySelectorAll('[data-aipdd-card]')).toHaveLength(1)
  expect(region.querySelector('[data-account-card]')!.contains(screen.getByText(en.balance))).toBe(true)
  const aipdd = region.querySelector('[data-aipdd-card]')!
  expect(aipdd.contains(screen.getByText(en.awcoinBalance))).toBe(true)
  expect(aipdd.textContent).toContain(`${en.apiKeyConfigured} · sk-****bbbb`)
})

it.each([
  [{ status: 'unavailable' } as AipddKeyState, 'apiKeyUnknown', undefined],
  [{ status: 'ready', configured: true, masked: '' } as AipddKeyState, 'apiKeyConfigured', undefined],
])('reports the AIPDD key state %s', (aipddKey, expected, awcoin) => {
  mount({ status: 'credential-stored', attempt: null }, en, undefined, awcoin ?? { status: 'unavailable' }, undefined, undefined, aipddKey)
  expect(screen.getByText(en[expected as keyof typeof en])).toBeTruthy()
})

it('routes DeepSeek actions to the shared native page and leaves AIPDD actions external', () => {
  const operations = operationsOf({ status: 'credential-stored', attempt: null })
  const openPlatformPage = vi.fn(() => () => {})
  render(<AccountSection {...({} as GlobalStandardProps)} {...operations} openPlatformPage={openPlatformPage}
    renderSlot={() => null}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())} close={() => {}}
    t={key => key in en ? en[key as AccountKey] : key} />)
  const region = screen.getByRole('region', { name: en.nav })
  const usage = within(region.querySelector('[data-account-card]') as HTMLElement).getByRole('link', { name: en.usage })
  const deepseekClick = new MouseEvent('click', { bubbles: true, cancelable: true })
  usage.dispatchEvent(deepseekClick)
  expect(deepseekClick.defaultPrevented).toBe(true)
  expect(openPlatformPage).toHaveBeenCalledWith('usage', expect.any(Function))
  const financial = within(region.querySelector('[data-aipdd-card]') as HTMLElement).getByRole('link', { name: en.topUp })
  const aipddClick = new MouseEvent('click', { bubbles: true, cancelable: true })
  financial.dispatchEvent(aipddClick)
  expect(aipddClick.defaultPrevented).toBe(false)
  expect(openPlatformPage).toHaveBeenCalledOnce()
  cleanup()
  // While a sign-in is still running there is no Platform session to embed, so the
  // DeepSeek actions open in a tab like any other browser link.
  const pending = operationsOf({ status: 'signed-out', attempt: { id: 'attempt' as SignInAttemptId, phase: 'waiting-browser' } })
  const pendingOpen = vi.fn(() => () => {})
  render(<AccountSection {...({} as GlobalStandardProps)} {...pending} openPlatformPage={pendingOpen}
    renderSlot={() => null}
    useAccount={selector => selector(pending.hooks.account.getSnapshot())}
    useTheme={selector => selector(pending.hooks.theme.getSnapshot())} close={() => {}}
    t={key => key in en ? en[key as AccountKey] : key} />)
  const pendingUsage = within(screen.getByRole('region', { name: en.nav }).querySelector('[data-account-card]') as HTMLElement)
    .getByRole('link', { name: en.usage })
  const pendingClick = new MouseEvent('click', { bubbles: true, cancelable: true })
  pendingUsage.dispatchEvent(pendingClick)
  expect(pendingClick.defaultPrevented).toBe(false)
  expect(pendingOpen).not.toHaveBeenCalled()
})

it.each([en, zh])('keeps the AWcoin balance and financial links on the signed-out page', async (copy) => {
  mount({ status: 'signed-out', attempt: null }, copy, undefined, { status: 'ready', value: 1536 }, undefined, undefined,
    { status: 'ready', configured: false, masked: '' })
  expect(screen.getByText(copy.signedOutTitle)).toBeTruthy()
  expect(screen.getByText(copy.signedOutDescription)).toBeTruthy()
  expect(screen.queryByText(copy.balance)).toBeNull()
  expect(screen.getByText(copy.awcoinBalance)).toBeTruthy()
  expect(screen.getByText(copy.apiKeyMissing)).toBeTruthy()
  expect(screen.getByText('1,536')).toBeTruthy()
  expect(screen.getByRole('link', { name: copy.usage }).getAttribute('href')).toBe(FINANCIAL)
  expect(screen.getByRole('link', { name: copy.topUp }).getAttribute('href')).toBe(FINANCIAL)
  await expect(`${screen.getByRole('region').textContent}\n`)
    .toMatchFileSnapshot(`./expected/account-signed-out-${copy === en ? 'en' : 'zh'}.txt`)
})




it('shows the profile while the balance is still loading', async () => {
  mount({ status: 'credential-stored', attempt: null }, en, {
    profile: { status: 'ready', value: { id: null, name: 'Ready User', contact: '138****0000' } },
  })
  expect(screen.getByText('Ready User')).toBeTruthy()
  // The recharge, bonus, AWcoin, and API Key rows report their own pending read.
  expect(screen.getAllByText(en.loading)).toHaveLength(4)
  expect(screen.queryByText(en.balanceUnavailable)).toBeNull()
  await expect(`${screen.getByRole('region').textContent}\n`).toMatchFileSnapshot('./expected/profile-before-balance.txt')
})





it.each([
  ['Preferred name', '138****0000', 'Preferred name'],
  [null, '138****0000', '138****0000'],
  [null, 'u***@example.com', 'u***@example.com'],
  [null, null, en.signedIn],
])('uses the sidebar profile label %s / %s', async (name, contact, expected) => {
  const operations = mount({ status: 'credential-stored', attempt: null }, en, {
    profile: { status: 'ready', value: { id: null, name, contact } },
  })
  cleanup()
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  render(<AccountMenu {...({} as GlobalStandardProps)} {...operations} settingsOpen={false}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())}
    wide openSettings={() => {}} openOnboarding={() => {}} t={key => en[key as AccountKey]} />)
  expect(screen.getByRole('button', { name: en.menu }).textContent).toBe(expected)
})

it('shows the same shared picture outcome in settings and the sidebar', async () => {
  const avatar: AccountAvatarSnapshot = { status: 'ready', url: 'https://example.test/avatar.png' }
  const operations = mount({ status: 'credential-stored', attempt: null }, en, {
    profile: { status: 'ready', value: { id: null, name: 'User', contact: null, avatarUrl: 'https://example.test/avatar.png' } },
  }, undefined, avatar)
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  render(<AccountMenu {...({} as GlobalStandardProps)} {...operations} settingsOpen={false}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())}
    wide openSettings={() => {}} openOnboarding={() => {}} t={key => en[key as AccountKey]} />)
  const images = document.querySelectorAll('img')
  expect(images).toHaveLength(2)
  for (const image of images) expect(image.getAttribute('src')).toBe('https://example.test/avatar.png')
  for (const image of images) fireEvent.error(image)
  expect(operations.avatarFailed).toHaveBeenCalledTimes(2)
  expect(operations.avatarFailed).toHaveBeenCalledWith(avatar)
})

it.each(['loading', 'failed'] as const)('shows fallback until the shared avatar is ready (%s)', async (status) => {
  const { AccountAvatar } = await import('../src/client/AccountAvatar.tsx')
  const avatarFailed = vi.fn()
  const view = render(<AccountAvatar avatar={undefined} avatarFailed={avatarFailed} />)
  expect(view.container.querySelector('img')).toBeNull()
  expect(view.container.querySelector('svg')).not.toBeNull()
  view.rerender(<AccountAvatar avatar={{ url: 'https://example.test/avatar.png', status }} avatarFailed={avatarFailed} />)
  expect(view.container.querySelector('img')).toBeNull()
  expect(view.container.querySelector('svg')).not.toBeNull()
  view.rerender(<AccountAvatar avatar={{ url: 'https://example.test/avatar.png', status: 'ready' }} avatarFailed={avatarFailed} />)
  expect(view.container.querySelector('img')!.getAttribute('src')).toBe('https://example.test/avatar.png')
  view.rerender(<AccountAvatar avatar={undefined} avatarFailed={avatarFailed} />)
  expect(view.container.querySelector('img')).toBeNull()
})

it.each([en, zh])('renders positive bonus wallets separately from recharge balances', async (copy) => {
  mount({ status: 'credential-stored', attempt: null }, copy, {
    balance: { status: 'ready', value: [{ currency: 'CNY', balance: '209.00' }, { currency: 'USD', balance: '20.07' }],
      bonusWallets: [{ currency: 'CNY', balance: '5.00' }, { currency: 'USD', balance: '0.000001' }] },
  })
  expect(screen.getByText(copy.balance).parentElement!.textContent).toBe(`${copy.balance}¥209.00$20.07`)
  expect(screen.getByText(copy.bonusBalance).parentElement!.textContent).toBe(`${copy.bonusBalance}¥5.00<$0.01`)
  // Bonus divider, the divider above the DeepSeek actions, plus two in the AIPDD card.
  expect(screen.getByRole('region').querySelectorAll(`.${css.divider}`)).toHaveLength(5)
  await expect(`${screen.getByRole('region').textContent}\n`)
    .toMatchFileSnapshot(`./expected/bonus-${copy === en ? 'en' : 'zh'}.txt`)
})

it.each([[], [{ currency: 'CNY' as const, balance: '0.00' }, { currency: 'USD' as const, balance: '-1.00' }]].map(bonusWallets => ({ bonusWallets })))(
  'omits the bonus row for zero or negative wallets', ({ bonusWallets }) => {
    mount({ status: 'credential-stored', attempt: null }, en, {
      balance: { status: 'ready', value: [{ currency: 'CNY', balance: '0' }], bonusWallets },
    })
    expect(screen.queryByText(en.bonusBalance)).toBeNull()
    // The divider above the bonus row goes with it; the rest of both cards stay.
    expect(screen.getByRole('region').querySelectorAll(`.${css.divider}`)).toHaveLength(4)
    expect(screen.getByText('¥0.00')).toBeTruthy()
    expect(screen.queryByText('¥-1.00')).toBeNull()
  },
)

it('opens more account information at the configured Platform origin', () => {
  mount({ status: 'credential-stored', attempt: null }, en)
  const link = screen.getByRole('link', { name: en.accountInfo })
  expect(link.getAttribute('href')).toBe('http://localhost:8081/')
  expect(link.getAttribute('target')).toBe('_blank')
  expect(link.getAttribute('rel')).toBe('noopener noreferrer')
})

it.each([en, zh])('shows a localized toast when the account credential expires', async (copy) => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const operations = mount({ status: 'signed-out', attempt: null }, copy)
  cleanup()
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  let expire: (() => void) | undefined
  const unsubscribe = vi.fn()
  const element = <AccountMenu {...({} as GlobalStandardProps)} {...operations}
    settingsOpen={false} subscribeSessionExpired={(listener) => { expire = listener; return unsubscribe }}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())} wide openOnboarding={() => {}} openSettings={() => {}}
    t={key => key in copy ? copy[key as AccountKey] : key} />
  const view = render(element)
  expect(screen.queryByRole('alert')).toBeNull()
  act(() => { expire!() })
  expect(screen.getByRole('alert').textContent).toContain(copy.sessionExpired)
  await expect(`${screen.getByRole('alert').textContent}\n`).toMatchFileSnapshot(`./expected/expired-${copy === en ? 'en' : 'zh'}.txt`)
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(screen.queryByRole('alert')).toBeNull()
  view.unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
  render(element)
  expect(screen.queryByRole('alert')).toBeNull()
})

it.each(['initializing', 'waiting-browser', 'exchanging'] as const)('shows %s and lets the user cancel the active attempt', async (phase) => {
  const operations = mount({ status: 'signed-out', attempt: { id: 'attempt' as SignInAttemptId, phase, authorizeUrl: 'https://example.test/authorize' } })
  expect(screen.getByRole('link', { name: en.open }).getAttribute('href')).toBe('https://example.test/authorize?theme=light')
  expect(screen.getByRole('status').textContent).toBe(phase === 'initializing' ? en.initializing : phase === 'waiting-browser' ? en.waiting : en.completing)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.cancel })) })
  expect(operations.cancel).toHaveBeenCalledExactlyOnceWith('attempt')
})

it('opens the authorization link with the active application palette and follows later switches', () => {
  const authorizeUrl = 'https://platform.deepseek.com/dsh/authorize?state=example'
  const operations = operationsOf({ status: 'signed-out', attempt: { id: 'attempt' as SignInAttemptId, phase: 'waiting-browser', authorizeUrl } })
  const element = (theme: ThemeSnapshot) => <AccountSection {...({} as GlobalStandardProps)} {...operations}
    renderSlot={() => null}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(theme)} close={() => {}} t={key => key in en ? en[key as AccountKey] : key} />
  const view = render(element(themeOf('dark')))
  expect(screen.getByRole('link', { name: en.open }).getAttribute('href'))
    .toBe('https://platform.deepseek.com/dsh/authorize?state=example&theme=dark')
  view.rerender(element(themeOf('light')))
  expect(screen.getByRole('link', { name: en.open }).getAttribute('href'))
    .toBe('https://platform.deepseek.com/dsh/authorize?state=example&theme=light')
})

it.each(['failed', 'expired'] as const)('allows a new sign-in after the attempt is %s', (phase) => {
  mount({ status: 'signed-out', attempt: { id: 'attempt' as SignInAttemptId, phase } })
  expect(screen.getByRole('button', { name: en.signIn }).hasAttribute('disabled')).toBe(false)
})

it('shows unavailable details and keeps external Platform links usable in a browser', () => {
  mount({ status: 'credential-stored', attempt: null }, en, {
    profile: { status: 'failed' }, balance: { status: 'failed' },
  }, { status: 'unavailable' })
  expect(screen.getByText(en.profileUnavailable)).toBeTruthy()
  // Both failed wallet rows reach Platform usage; the AWcoin fallback reaches the financial page.
  const unavailable = screen.getAllByRole('link', { name: en.balanceUnavailable })
  expect(unavailable).toHaveLength(3)
  expect(unavailable.map(link => link.getAttribute('href'))).toEqual([
    'http://localhost:8081/usage', 'http://localhost:8081/usage', FINANCIAL,
  ])
  for (const name of [en.usage, en.topUp, en.balanceUnavailable]) {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    screen.getAllByRole('link', { name })[0]!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  }
})



it('reports a rejected settings login and disables login while initial state is unavailable', async () => {
  const operations = mount({ status: 'signed-out', attempt: null })
  cleanup()
  let snapshot: AccountSnapshot = { view: undefined, details: undefined, avatar: undefined, failed: true }
  const props = { ...({} as GlobalStandardProps), ...operations,
    renderSlot: () => null,
    start: vi.fn(async () => { throw new Error('unavailable') }),
    useAccount: <T,>(select: (value: AccountSnapshot) => T) => select(snapshot),
    useTheme: <T,>(select: (value: ThemeSnapshot) => T) => select(operations.hooks.theme.getSnapshot()), close: () => {},
    t: (key: string) => en[key as AccountKey],
  }
  const view = render(<AccountSection {...props} />)
  expect(screen.getByRole('button', { name: en.signIn }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('status').textContent).toBe(en.failed)
  snapshot = operations.hooks.account.getSnapshot()
  view.rerender(<AccountSection {...props} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.signIn })) })
  expect(screen.getByRole('status').textContent).toBe(en.failed)
})

it('dismisses a collapsed menu and hands its login dialog to the API-key onboarding step', async () => {
  const operations = mount({ status: 'credential-stored', attempt: null }, en, { profile: { status: 'failed' } })
  cleanup()
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  const openOnboarding = vi.fn()
  let snapshot = operations.hooks.account.getSnapshot()
  const props = { ...({} as GlobalStandardProps), ...operations, wide: false, settingsOpen: false,
    openSettings: vi.fn(), openOnboarding,
    useAccount: <T,>(select: (value: AccountSnapshot) => T) => select(snapshot),
    useTheme: <T,>(select: (value: ThemeSnapshot) => T) => select(operations.hooks.theme.getSnapshot()),
    t: (key: string) => en[key as AccountKey] }
  const view = render(<AccountMenu {...props} />)
  expect(screen.getByRole('button', { name: en.menu }).textContent).toBe('')
  fireEvent.click(screen.getByRole('button', { name: en.menu }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  snapshot = { ...snapshot, view: { ...snapshot.view!, status: 'signed-out' }, loginVisible: true }
  view.rerender(<AccountMenu {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  expect(operations.showLogin).toHaveBeenLastCalledWith(false)
  fireEvent.click(screen.getByRole('button', { name: en.addApiKey }))
  expect(openOnboarding).toHaveBeenCalledExactlyOnceWith('deepseek-official')
  snapshot = { ...snapshot, onboarding: true }
  view.rerender(<AccountMenu {...props} />)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('reads once per Settings entry, whatever section the entry opens', async () => {
  const operations = mount({ status: 'credential-stored', attempt: null }, en)
  cleanup()
  let snapshot: AccountSnapshot = operations.hooks.account.getSnapshot()
  const view = render(await accountMenu(operations, () => snapshot, false))
  // The sidebar launcher outlives the panel, so a closed panel reads nothing.
  expect(operations.refreshAccount).not.toHaveBeenCalled()
  view.rerender(await accountMenu(operations, () => snapshot, true))
  expect(operations.refreshAccount).toHaveBeenCalledOnce()
  // Staying open — another section, a tab switch, or an unrelated re-render — is not a new entry.
  snapshot = { ...snapshot, details: { ...snapshot.details, balance: { status: 'ready', value: [], bonusWallets: [] } } }
  view.rerender(await accountMenu(operations, () => snapshot, true))
  view.rerender(await accountMenu(operations, () => snapshot, true))
  expect(operations.refreshAccount).toHaveBeenCalledOnce()
  // Closing and reopening is a new entry, so it reads again.
  view.rerender(await accountMenu(operations, () => snapshot, false))
  view.rerender(await accountMenu(operations, () => snapshot, true))
  expect(operations.refreshAccount).toHaveBeenCalledTimes(2)
})



it.each([en, zh])('shows live model sign-in guidance without replaying it after remount', async (copy) => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const operations = operationsOf({ status: 'signed-out', attempt: null })
  let listener: (() => void) | undefined
  const unsubscribe = vi.fn(() => { listener = undefined })
  operations.subscribeModelSignInRequired = (next) => { listener = next; return unsubscribe }
  const { AccountMenu } = await import('../src/client/AccountMenu.tsx')
  const element = <AccountMenu {...({} as GlobalStandardProps)} {...operations}
    settingsOpen={false}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())} wide openOnboarding={() => {}} openSettings={() => {}}
    t={key => key in copy ? copy[key as AccountKey] : key} />
  const view = render(element)
  expect(screen.queryByRole('alert')).toBeNull()
  act(() => { listener?.() })
  expect(screen.getByRole('alert').textContent).toBe(copy.modelSignInRequired)
  act(() => { listener?.() })
  expect(screen.getAllByRole('alert')).toHaveLength(1)
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(screen.queryByRole('alert')).toBeNull()
  act(() => { listener?.() })
  expect(screen.getByRole('alert').textContent).toBe(copy.modelSignInRequired)
  view.unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
  render(element)
  expect(screen.queryByRole('alert')).toBeNull()
})

it.each(['desktopOnboardingVisible', 'onboarding'] as const)('hides the notification slot until %s ends', async (field) => {
  const { AccountNotices } = await import('../src/client/AccountNotices.tsx')
  const operations = operationsOf({ status: 'credential-stored', attempt: null })
  let snapshot: AccountSnapshot = { ...operations.hooks.account.getSnapshot(), [field]: true }
  let active: boolean | undefined
  let openAccount: (() => void) | undefined
  const openSettings = vi.fn()
  const renderSlot: AccountNoticesProps['renderSlot'] = (name, owner) => {
    expect(name).toBe('settings.launcher.notifications')
    const value: object = owner
    const props = value as AccountNotificationsOwnerProps
    active = props.active
    openAccount = props.openAccount
    return null
  }
  const notices = () => <AccountNotices renderSlot={renderSlot} {...({} as GlobalStandardProps)} {...operations}
    useAccount={selector => selector(snapshot)}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())} openSettings={openSettings} />
  const view = render(notices())
  expect(active).toBe(false)
  snapshot = { ...snapshot, [field]: false }
  view.rerender(notices())
  expect(active).toBe(true)
  openAccount?.()
  expect(openSettings).toHaveBeenCalledExactlyOnceWith('account')
})

it('keeps the notification slot inactive while signed out', async () => {
  const { AccountNotices } = await import('../src/client/AccountNotices.tsx')
  const operations = operationsOf({ status: 'signed-out', attempt: null })
  const owners: AccountNotificationsOwnerProps[] = []
  const renderSlot: AccountNoticesProps['renderSlot'] = (_name, owner) => {
    const value: object = owner
    owners.push(value as AccountNotificationsOwnerProps)
    return null
  }
  render(<AccountNotices renderSlot={renderSlot} {...({} as GlobalStandardProps)} {...operations}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useTheme={selector => selector(operations.hooks.theme.getSnapshot())} openSettings={() => {}} />)
  expect(owners.at(-1)?.active).toBe(false)
})
