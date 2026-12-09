import { arkTools } from './tools-ark.js'
import { catalogTools } from './tools-catalog.js'
import { computeTools } from './tools-compute.js'
import { enhancementTools } from './tools-enhance.js'
import { maasTools } from './tools-maas.js'
import { mediaAipddTools } from './tools-media.js'
import { textAipddTools } from './tools-text.js'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

/** Build the complete AIPDD capability tool surface for one Host context. */
export function aipddTools(ctx: Context): ToolDefinition[] {
  return [
    ...textAipddTools(ctx),
    ...mediaAipddTools(ctx),
    ...enhancementTools(ctx),
    ...catalogTools(ctx),
    ...maasTools(ctx),
    ...arkTools(ctx),
    ...computeTools(ctx),
  ]
}
