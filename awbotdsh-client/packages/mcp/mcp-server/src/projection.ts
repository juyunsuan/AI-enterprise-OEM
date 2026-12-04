/** Project one DSH tool result onto the MCP content model. @module */
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { CallToolResult } from '@modelcontextprotocol/server'

/** MCP content block emitted by the local server. */
type McpContent = CallToolResult['content'][number]

/** Resolves one image block to the bytes and media type the MCP client receives. */
export interface ImageReader {
  read(image: ImageAttachmentRef, signal: AbortSignal): Promise<{ data: Uint8Array; mediaType: string }>
}

function text(value: string): McpContent {
  return { type: 'text', text: value }
}

/**
 * Convert text and images from one DSH execution into MCP content.
 * Image bytes are read through the caller's reader, which chooses the stored
 * image or a provider-selected request version; other block kinds are named
 * rather than silently dropped.
 * @param result - Settled DSH tool outcome.
 * @param deferred - Deferred context messages the execution produced, in order.
 * @param images - Reader for stored or request-version image blocks.
 * @param signal - Cancels pending image reads.
 * @returns MCP content; `isError` mirrors the DSH outcome.
 */
export async function projectToolResult(
  result: ToolExecutionResult,
  deferred: readonly UserMessage[],
  images: ImageReader,
  signal: AbortSignal,
): Promise<CallToolResult> {
  const content: McpContent[] = []
  const blocks: ContentBlock[] = [...result.content, ...deferred.flatMap(message => message.content)]
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
        content.push(text(block.text))
        break
      case 'image': {
        const image = await images.read(block.attachment, signal)
        content.push({ type: 'image', data: Buffer.from(image.data).toString('base64'), mimeType: image.mediaType })
        break
      }
      case 'file':
        content.push(text(`[file ${block.attachment.name} (${String(block.attachment.bytes)} bytes)]`))
        break
      default:
        content.push(text(`[${block.type} content omitted]`))
    }
  }
  if (result.isError) {
    return { content: content.length > 0 ? content : [text(result.error.message)], isError: true }
  }
  return { content }
}
