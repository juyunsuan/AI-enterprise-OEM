/** Account settings renders safe Host state and explicit login actions. */
import { Big } from 'big.js'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Button, IconRightUpOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AccountDetails, AccountView, SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { PropsRuntime, PropsLocale, PropsRenderSlots, InjectFace, HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { PlatformPage, PlatformPages } from './platform-pages.ts'
import { formatAwcoin, formatBalance } from './formatBalance.ts'
import { AccountAvatar } from './AccountAvatar.tsx'
import type { AccountAvatarSnapshot } from './account-avatar.ts'
import { authorizeUrlWithTheme } from './authorize-url.ts'
import css from './AccountSection.module.css'

/** AWcoin read state shown beside the DeepSeek wallets. */
export type AwcoinBalance =
  | { status: 'loading' }
  | { status: 'ready'; value: number }
  | { status: 'unavailable' }

/** Whether the shared AIPDD API Key is configured on this Host. */
export type AipddKeyState =
  | { status: 'loading' }
  | { status: 'ready'; configured: boolean; masked: string }
  | { status: 'unavailable' }

/** Safe account snapshot shared by the settings page and launcher. */
export interface AccountSnapshot {
  /** Latest Host state, absent until the stream responds. */
  view: AccountView | undefined
  /** Sanitized profile and balance query outcomes, absent while loading. */
  details: Partial<AccountDetails> | undefined
  /** AIPDD upstream AWcoin balance; absent until the first read starts. */
  awcoin?: AwcoinBalance
  /** Shared AIPDD API Key presence; absent until the first read starts. */
  aipddKey?: AipddKeyState
  /** Shared picture load; absent until a profile supplies a picture or after sign-out. */
  avatar: AccountAvatarSnapshot | undefined
  /** Whether the state stream failed. */
  failed: boolean
  /** Explicitly opened account dialog outside onboarding. */
  loginVisible?: boolean
  /** Latest explicit start request failed before a Host state was available. */
  loginFailed?: boolean
  /** Model credential onboarding owns the login dialog and delays account notifications while mounted. */
  onboarding?: boolean
  /** Desktop introduction covers the workspace during loading, saving, and exit animation.
   * True on Desktop until shell.overlay reports visibility, false in browsers; Desktop layouts must render that slot.
   */
  desktopOnboardingVisible?: boolean
}

/** Host operations injected into the Cordis-free account component. */
export interface AccountSectionInjected {
  /** @param snapshot - picture attempt whose rendered image failed; superseded attempts are ignored. */
  avatarFailed: (snapshot: AccountAvatarSnapshot) => void
  /** Subscribe to live credential-expiry notifications.
   * @param listener - callback after the current credential is removed.
   * @returns listener cleanup.
   */
  subscribeSessionExpired?: (listener: () => void) => () => void
  /** Subscribe to live model sign-in guidance; the returned function removes the listener.
   * @param listener - callback for one rejected account-model request.
   * @returns listener cleanup.
   */
  subscribeModelSignInRequired?: (listener: () => void) => () => void
  /** Desktop-only: show one page in the account feature's shared native host; absent in ordinary browsers. */
  openPlatformPage?: PlatformPages['open']

  /** Account stream owned by the Host and theme snapshots published by the renderer, observed through framework hooks. */
  hooks: {
    account: HostObservable<AccountSnapshot>
    /** Palette the Platform login pages follow. */
    theme: HostObservable<ThemeSnapshot>
  }
  /**
   * Retry a failed avatar, read the profile and balances, and notify account refresh extensions. The Settings launcher
   * calls it on each entry, and a page opener on return from top-up.
   * @returns after the account queries settle; image loading completes independently.
   */
  refreshAccount: () => Promise<void>
  /** Open the external support questionnaire with the account, build and environment sampled by this click. */
  contactUs: () => void
  /** Open or dismiss the login dialog. */
  showLogin: (visible: boolean) => void
  /** Claim dialog ownership for the onboarding step. */
  setOnboarding: (active: boolean) => void
  /** @returns after the login attempt is created. */
  start: () => Promise<void>
  /** @param id - attempt to cancel. @returns after cancellation or an already-admitted commit. */
  cancel: (id: SignInAttemptId) => Promise<void>
  /** @returns whether a running task currently uses the account token. */
  hasRunningAccountTasks: () => Promise<boolean>
  /** @returns after local account credentials are removed. */
  signOut: () => Promise<void>
}
/** Marker owner share for the account page's top slot. */
export interface SettingsAccountTopOwnerProps { children?: never }

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Content above the account cards; the platform device-binding card lives here. */
    'settings.account.top': { kind: 'single'; scope: 'root'; owner: SettingsAccountTopOwnerProps }
  }
}

/** Composed account section props. */
export type AccountSectionProps =
  PropsRuntime<'settings.section'> & PropsLocale<'settings.account'> & PropsRenderSlots<'settings.account.top'>
  & InjectFace<AccountSectionInjected>
/** Both AIPDD actions and the AWcoin fallback open the platform financial page. */
const FINANCIAL_URL = 'https://app.aipdd.work/#/cn/financial'
/** @param props - localized actions and the shared account and theme subscriptions. @returns account settings UI. */
export function AccountSection({ t, renderSlot, useAccount, useTheme, cancel, openPlatformPage, avatarFailed }: AccountSectionProps) {
  const { view: state, details, avatar, awcoin, aipddKey, failed: streamFailed } = useAccount(value => value)
  const colorScheme = useTheme(snapshot => snapshot.active.colorScheme)
  // The shared host owns the native view; this page holds only its own request,
  // and only while it is the latest owner.
  const releasePage = useRef<(() => void) | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const profile = details?.profile?.status === 'ready' ? details.profile.value : undefined
  const wallets = details?.balance?.status === 'ready' ? details.balance.value : undefined
  const bonusWallets = details?.balance?.status === 'ready'
    ? details.balance.bonusWallets.filter(wallet => new Big(wallet.balance).gt(0)) : []
  const showBonusRow = details?.balance?.status !== 'ready' || bonusWallets.length > 0
  const attempt = state?.attempt
  const active = attempt !== null && attempt !== undefined
    && ['initializing', 'waiting-browser', 'exchanging', 'committing'].includes(attempt.phase)
  const signedIn = state?.status === 'credential-stored'
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setFailed(false)
    try { await action() } catch { setFailed(true) } finally { setBusy(false) }
  }
  useEffect(() => () => { releasePage.current?.(); releasePage.current = undefined }, [])
  useEffect(() => {
    if (signedIn) return
    releasePage.current?.()
    releasePage.current = undefined
  }, [signedIn])
  /**
   * DeepSeek destinations stay the Host-provided Platform URLs: an embedded page on
   * Desktop, a new tab elsewhere. The AIPDD card never uses this channel.
   * @param page - Platform destination the click requests.
   * @returns the anchor click handler.
   */
  const openPlatform = (page: PlatformPage) => (event: MouseEvent<HTMLAnchorElement>): void => {
    if (openPlatformPage === undefined || !signedIn) return
    event.preventDefault()
    releasePage.current?.()
    releasePage.current = openPlatformPage(page, () => { releasePage.current = undefined })
  }
  /**
   * One DeepSeek destination: the Host-provided Platform URL, shown in the shared native
   * view on Desktop and in a new tab elsewhere.
   * @param label - localized link copy.
   * @param className - link treatment for the row that renders it.
   * @param page - Platform destination the click requests.
   * @param href - Host-provided Platform URL.
   * @returns the Platform anchor.
   */
  const platformLink = (label: string, className: string | undefined, page: PlatformPage, href: string | undefined) => (
    <a className={className} href={href} target="_blank" rel="noreferrer" onClick={openPlatform(page)}>{label}</a>
  )
  /** The AIPDD card leaves for the platform financial page in a normal tab. */
  const financialLink = (label: string, className: string | undefined) => (
    <a className={className} href={FINANCIAL_URL} target="_blank" rel="noreferrer">{label}</a>
  )
  const status = failed || streamFailed || attempt?.phase === 'failed' ? t('failed')
    : attempt?.phase === 'expired' ? t('expired')
      : active ? t(attempt.phase === 'initializing' ? 'initializing' : attempt.phase === 'waiting-browser' ? 'waiting' : 'completing')
        : signedIn ? profile?.contact ?? t(details?.profile === undefined ? 'loading' : 'profileUnavailable') : t('signInDescription')
  const awcoinRow = (
    <div className={css.row}>
      <span>{t('awcoinBalance')}</span>
      {awcoin?.status === 'ready'
        ? <span className={css.amount}>{formatAwcoin(awcoin.value)}</span>
        : awcoin?.status === 'unavailable'
          ? financialLink(t('balanceUnavailable'), css.unavailableLink)
          : <span className={css.unavailable}>{t('loading')}</span>}
    </div>
  )
  const keyRow = (
    <div className={css.row}>
      <span>{t('apiKey')}</span>
      {aipddKey?.status === 'ready'
        ? aipddKey.configured
          ? <span className={css.plainValue}>{aipddKey.masked === '' ? t('apiKeyConfigured') : `${t('apiKeyConfigured')} · ${aipddKey.masked}`}</span>
          : <span className={css.unavailable}>{t('apiKeyMissing')}</span>
        : aipddKey?.status === 'unavailable'
          ? <span className={css.unavailable}>{t('apiKeyUnknown')}</span>
          : <span className={css.unavailable}>{t('loading')}</span>}
    </div>
  )
  /** The AIPDD card's actions both lead to the platform financial page. */
  const aipddMoreRow = (
    <div className={css.row}>
      <span className={css.secondary}>{t('more')}</span>
      <div className={css.links}>
        {financialLink(t('usage'), css.linkButton)}
        {financialLink(t('topUp'), `${css.linkButton} ${css.primary}`)}
      </div>
    </div>
  )
  /** The DeepSeek card keeps the Platform's own usage and top-up addresses. */
  const deepseekMoreRow = (
    <div className={css.row}>
      <span className={css.secondary}>{t('more')}</span>
      <div className={css.links}>
        {platformLink(t('usage'), css.linkButton, 'usage', state?.links.usageUrl)}
        {platformLink(t('topUp'), `${css.linkButton} ${css.primary}`, 'top-up', state?.links.topUpUrl)}
      </div>
    </div>
  )
  const top = renderSlot('settings.account.top', {})
  const aipddCard = (
    <div className={css.balanceCard} data-aipdd-card>
      <span className={css.cardTitle}>{t('aipddTitle')}</span>
      {keyRow}
      <div className={css.divider} />
      {awcoinRow}
      <div className={css.divider} />
      {aipddMoreRow}
    </div>
  )
  if (!signedIn && !active) return (
    <section className={css.section} aria-label={t('nav')}>
      {top}
      <div className={css.balanceCard}>
        <span className={css.cardTitle}>{t('deepseekTitle')}</span>
        <div className={css.signedOutContent}>
          <div className={css.signedOutCopy}>
            <span className={css.signedOutTitle}>{t('signedOutTitle')}</span>
            <span className={css.signedOutDescription} role="status">
              {t('signedOutDescription')}
            </span>
          </div>
        </div>
      </div>
      {aipddCard}
    </section>
  )
  return (
    <section className={css.section} aria-label={t('nav')}>
      {top}
      <div className={css.balanceCard} data-account-card>
        <span className={css.cardTitle}>{t('deepseekTitle')}</span>
        <div className={css.identityRow}>
          <div className={css.identity}>
            <span className={css.avatar} data-avatar-status={signedIn ? avatar?.status : undefined}>
              <AccountAvatar avatar={signedIn ? avatar : undefined} avatarFailed={avatarFailed} />
            </span>
            <div className={css.identityCopy}>
              <span className={css.name}>{signedIn ? profile?.name ?? t('signedIn') : t('signedOut')}</span>
              <span className={css.status} role="status">{status}</span>
            </div>
          </div>
          {signedIn && <a className={css.accountInfo} href={new URL('/', state.links.usageUrl).href} target="_blank" rel="noopener noreferrer">
            {t('accountInfo')}<IconRightUpOutlineRegular size={12} />
          </a>}
        </div>
        {active && <div className={css.actions}>
          {attempt.authorizeUrl && <a className={css.linkButton} href={authorizeUrlWithTheme(attempt.authorizeUrl, colorScheme)}
            target="_blank" rel="noreferrer">
            {t('open')}
          </a>}
          <Button variant="outline" disabled={busy || attempt.phase === 'committing'}
            onClick={() => { void run(() => cancel(attempt.id)) }}>{t('cancel')}</Button>
        </div>}
        <div className={css.divider} />
        <div className={css.row}>
          <span>{t('balance')}</span>
          {signedIn && wallets !== undefined && wallets.length > 0
            ? <span className={css.amount}>{wallets.map(wallet => <span key={wallet.currency}>
              {formatBalance(wallet.balance, wallet.currency === 'CNY' ? '¥' : '$')}
            </span>)}</span>
            : !signedIn || details?.balance === undefined
              ? <span className={css.unavailable}>{t(!signedIn ? 'balanceSignedOut' : 'loading')}</span>
              : platformLink(t('balanceUnavailable'), css.unavailableLink, 'usage', state.links.usageUrl)}
        </div>
        {signedIn && showBonusRow && <>
          <div className={css.divider} />
          <div className={css.row}>
            <span>{t('bonusBalance')}</span>
            <span className={css.bonusValue}>
              {bonusWallets.length > 0
                ? <span className={css.amount}>{bonusWallets.map(wallet => <span key={wallet.currency}>
                  {formatBalance(wallet.balance, wallet.currency === 'CNY' ? '¥' : '$')}
                </span>)}</span>
                : details?.balance === undefined
                  ? <span className={css.unavailable}>{t('loading')}</span>
                  : platformLink(t('balanceUnavailable'), css.unavailableLink, 'usage', state.links.usageUrl)}
            </span>
          </div>
        </>}
        <div className={css.divider} />
        {deepseekMoreRow}
      </div>
      {aipddCard}
    </section>
  )
}
