/**
 * 产物导出（exportArtifact）：把各类型产物导出成具体文件内容，
 * 供产物工作台「存入数字资产」与下载复用。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LlmRunner } from '../../src/llm.ts'
import { DailyService } from '../../src/daily/service.ts'
import { EXPORTABLE_ARTIFACT_KINDS, exportArtifact, imageStore } from '../../src/daily/artifacts.ts'

const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const fakeLlm: LlmRunner = {
  catalog: async () => ({ providers: [], defaultSelection: null }),
  selection: () => ({ provider: 'p', model: 'm' }),
  complete: async () => '',
  json: async () => ({}),
}

let root = ''
let previousHome: string | undefined
let daily: DailyService

beforeEach(async () => {
  previousHome = process.env.DSH_HOME
  root = await mkdtemp(join(tmpdir(), 'awb-artifact-export-'))
  process.env.DSH_HOME = root
  daily = await DailyService.create({
    llm: fakeLlm,
    web: { search: async () => ({ rows: [], warnings: [] }) } as never,
    knowledge: () => '',
    knowledgeProjects: () => [],
    skills: { list: async () => [], get: async () => undefined },
  })
})

afterEach(async () => {
  daily.dispose()
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true })
})

describe('exportArtifact', () => {
  it('declares the exportable kinds', () => {
    expect(EXPORTABLE_ARTIFACT_KINDS).toEqual([
      'word', 'excel', 'ppt', 'pdf', 'mindmap', 'flowchart', 'prototype', 'presentation', 'table', 'memo', 'image',
    ])
  })

  it('exports a Word artifact as a docx file', async () => {
    const doc = await daily.word.create({ title: '周报' })
    const exported = await exportArtifact(daily, 'word', doc.id)
    expect(exported.filename).toMatch(/\.docx$/)
    expect(exported.type).toContain('wordprocessingml')
    expect(exported.bytes.length).toBeGreaterThan(0)
  })

  it('exports an Excel artifact as an xlsx file', async () => {
    const book = await daily.excel.create({ title: '预算表' })
    const exported = await exportArtifact(daily, 'excel', book.id)
    expect(exported.filename).toMatch(/\.xlsx$/)
    expect(exported.bytes.length).toBeGreaterThan(0)
  })

  it('exports a PPT artifact as a pptx file', async () => {
    const deck = await daily.ppt.create({ title: '季度汇报' })
    const exported = await exportArtifact(daily, 'ppt', deck.id)
    expect(exported.filename).toMatch(/\.pptx$/)
    expect(exported.bytes.length).toBeGreaterThan(0)
  })

  it('exports a PDF artifact with its MIME type', async () => {
    const pdf = await daily.pdf.createBlank({ name: '合同.pdf' })
    const exported = await exportArtifact(daily, 'pdf', pdf.id)
    expect(exported.filename).toBe('合同.pdf')
    expect(exported.type).toBe('application/pdf')
    expect(exported.bytes.length).toBeGreaterThan(0)
  })

  it('exports a mind map as xmind and flowcharts / prototypes as html', async () => {
    const mindmap = await daily.mindmap.create({ title: '项目规划' })
    const mindExport = await exportArtifact(daily, 'mindmap', mindmap.id)
    expect(mindExport.filename).toMatch(/\.xmind$/)
    expect(mindExport.bytes.length).toBeGreaterThan(0)

    const flowchart = await daily.flowchart.create('审批流程')
    const flowExport = await exportArtifact(daily, 'flowchart', flowchart.id)
    expect(flowExport.filename).toMatch(/\.html$/)
    expect(flowExport.bytes.toString('utf8')).toContain('<')

    const prototype = await daily.prototype.create({ title: '官网原型' })
    const protoExport = await exportArtifact(daily, 'prototype', prototype.id)
    expect(protoExport.filename).toMatch(/\.html$/)
    expect(protoExport.bytes.length).toBeGreaterThan(0)
  })

  it('exports a presentation canvas as a self-contained html page', async () => {
    const deck = await daily.presentation.create({ title: '发布会' })
    const exported = await exportArtifact(daily, 'presentation', deck.id)
    expect(exported.filename).toBe('发布会.html')
    expect(exported.type).toContain('text/html')
    expect(exported.bytes.toString('utf8')).toContain('发布会')
  })

  it('exports a local table as csv and a memo as markdown', async () => {
    const table = await daily.local.create('客户名单')
    const tableExport = await exportArtifact(daily, 'table', table.id)
    expect(tableExport.filename).toMatch(/\.csv$/)
    expect(tableExport.type).toContain('text/csv')

    const memo = await daily.memos.create({ content: '# 随手记\n\n内容' })
    const memoExport = await exportArtifact(daily, 'memo', memo.id)
    expect(memoExport.filename).toMatch(/\.md$/)
    expect(memoExport.bytes.toString('utf8')).toContain('随手记')
  })

  it('exports an image artifact with its original bytes and MIME type', async () => {
    const store = await imageStore()
    const record = await store.save({ name: 'pic.png', base64: TINY_PNG_BASE64 })
    const exported = await exportArtifact(daily, 'image', record.id)
    expect(exported.filename).toBe('pic.png')
    expect(exported.type).toBe('image/png')
    expect(exported.bytes.equals(Buffer.from(TINY_PNG_BASE64, 'base64'))).toBe(true)
  })

  it('rejects unsupported kinds, missing arguments and missing artifacts', async () => {
    await expect(exportArtifact(daily, 'code', '1')).rejects.toThrow('暂不支持导出')
    await expect(exportArtifact(daily, 'bogus', '1')).rejects.toThrow('暂不支持导出')
    await expect(exportArtifact(daily, 'word', '')).rejects.toThrow('缺少产物类型或 id')
    await expect(exportArtifact(daily, 'word', 999999)).rejects.toThrow('产物不存在或已被删除')
  })
})
