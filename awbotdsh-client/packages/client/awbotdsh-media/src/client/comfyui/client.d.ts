import type { Context } from '@deepseek-ai/cordis'
import type { ReactElement } from 'react'

export const name: string
export const inject: Record<string, boolean>
export function apply(ctx: Context): void
export function installLocale(ctx: Context): void
export function ComfyUIPanel(props: { sessionId: string }): ReactElement
