/**
 * 「目录设置」里的创作目录行：显示并修改本插件的项目目录（workspaceDir）。
 *
 * 值只存在于创作插件自己的 settings.json 里；这一行只是同一份值的第二个视图，
 * 读走 `/api/drama/state`，写走 `settings` 动作，不另存。
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { DirectoryRow as DirectoryRowView, type DirectoryRowLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { NS } from './locales.js'

/** 目录行注入面：读写本插件的目录，并可打开系统目录选择器。 */
export interface DirectoryRowInjected {
  read: () => Promise<string>
  write: (path: string) => Promise<void>
  pick: () => Promise<string | null>
}

type DirectoryRowProps = PropsLocale<typeof NS> & DirectoryRowInjected

function errorText(data: unknown): string {
  if (data !== null && typeof data === 'object' && 'error' in data && typeof data.error === 'string' && data.error) return data.error
  return '请求失败'
}

async function call(action: string, payload: Record<string, unknown> = {}): Promise<unknown> {
  const response = await fetch('/api/drama/' + action, {
    method: action === 'state' ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
    ...(action === 'state' ? {} : { body: JSON.stringify(payload) }),
  })
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok || (data !== null && typeof data === 'object' && 'error' in data && data.error)) throw new Error(errorText(data))
  return data
}

/** 读取当前项目目录。 */
export function readWorkspaceDir(): Promise<{ directory: string }> {
  return call('state').then((data) => {
    const directory = data !== null && typeof data === 'object' && 'workspaceDir' in data && typeof data.workspaceDir === 'string' ? data.workspaceDir : ''
    return { directory }
  })
}

/** 保存新的项目目录；空串由宿主恢复默认。 */
export async function writeWorkspaceDir(path: string): Promise<void> {
  await call('settings', { workspaceDir: path })
}

/** 打开系统目录选择器。 */
export async function pickDirectory(ctx: Context): Promise<string | null> {
  return ctx.uiWorkspace.pickDirectory()
}

/**
 * 渲染一行目录设置，标签与反馈文案取自本插件字典。
 * @param props - 注入的读写/选择能力与 locale 面。
 * @returns 共享目录行控件。
 */
export function DirectoryRow({ t, read, write, pick }: DirectoryRowProps) {
  const labels: DirectoryRowLabels = {
    label: t('directoryRow.label'),
    placeholder: t('directoryRow.default'),
    save: t('directoryRow.save'),
    reset: t('directoryRow.reset'),
    saved: t('directoryRow.saved'),
    failed: t('directoryRow.failed'),
    browse: t('directoryRow.browse'),
  }
  return <DirectoryRowView labels={labels} read={read} write={write} pick={pick} />
}
