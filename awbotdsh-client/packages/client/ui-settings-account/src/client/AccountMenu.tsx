/** 左下角设置入口：图标 + 设置，点击直接打开设置面板，不再弹菜单。 */
import { useEffect, useRef, useState } from 'react'
import { Toast, IconSettingsOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountSectionInjected } from './AccountSection.tsx'
import type {} from './account-ui.ts'
import css from './AccountMenu.module.css'

export type AccountMenuProps = PropsRuntime<'settings.launcher'> & PropsLocale<'settings.account'> & InjectFace<AccountSectionInjected>

export function AccountMenu({
  subscribeSessionExpired, wide, openSettings, settingsOpen,
  useAccount, refreshAccount, t,
}: AccountMenuProps) {
  const settingsWasOpen = useRef(false)
  useEffect(() => {
    if (settingsOpen && !settingsWasOpen.current) void refreshAccount()
    settingsWasOpen.current = settingsOpen
  }, [refreshAccount, settingsOpen])
  const account = useAccount(state => state)
  const signedIn = account.view?.status === 'credential-stored'
  const [expiryNotice, setExpiryNotice] = useState(false)
  useEffect(() => subscribeSessionExpired?.(() => { setExpiryNotice(true) }), [subscribeSessionExpired])
  return <div className={css.root} data-inset={signedIn && wide}>
    {expiryNotice && <Toast text={t('sessionExpired')} onDone={() => { setExpiryNotice(false) }} />}
    <button type="button" className={css.trigger} data-collapsed={!wide} aria-label={t('settings')} title={t('settings')}
      onClick={() => openSettings()}>
      <IconSettingsOutlineRegular size={14} />
      {wide && <span className={css.label}>{t('settings')}</span>}
    </button>
  </div>
}