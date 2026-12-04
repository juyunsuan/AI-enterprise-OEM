import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock, MessageId } from '@deepseek-ai/dsh-llm'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { projectToolResult } from '@deepseek-ai/dsh-mcp-server/src/projection.ts'

const image = {
  attachmentId: brandString<AttachmentId>('image-1'),
  mediaType: 'image/png' as const,
  bytes: 2,
  width: 1,
  height: 1,
}

function images() {
  return {
    read: async () => ({ data: new Uint8Array([1, 2]), mediaType: 'image/png' as const }),
  }
}

function success(content: ContentBlock[]): ToolExecutionResult {
  return { isError: false, value: null, content }
}

describe('projectToolResult', () => {
  it('keeps text and inlines stored images with their verified media type', async () => {
    const result = await projectToolResult(success([
      { type: 'text', text: 'before' },
      { type: 'image', attachment: image },
    ]), [], images(), new AbortController().signal)

    assert.deepEqual(result, {
      content: [
        { type: 'text', text: 'before' },
        { type: 'image', data: Buffer.from([1, 2]).toString('base64'), mimeType: 'image/png' },
      ],
    })
  })

  it('appends deferred context and names block kinds without an MCP rendering', async () => {
    const result = await projectToolResult(success([{ type: 'text', text: 'result' }]), [
      {
        id: brandString<MessageId>('message-1'),
        role: 'user',
        source: { kind: 'user' },
        content: [{
          type: 'file',
          attachment: { attachmentId: brandString<AttachmentId>('file-1'), name: 'a.txt', bytes: 3 },
        }],
      },
    ], images(), new AbortController().signal)

    assert.deepEqual(result.content, [
      { type: 'text', text: 'result' },
      { type: 'text', text: '[file a.txt (3 bytes)]' },
    ])
  })

  it('marks failures and falls back to the error message when no text was produced', async () => {
    const result = await projectToolResult({
      isError: true,
      error: { message: 'tool failed' },
      content: [],
    }, [], images(), new AbortController().signal)

    assert.deepEqual(result, {
      content: [{ type: 'text', text: 'tool failed' }],
      isError: true,
    })
  })
})
