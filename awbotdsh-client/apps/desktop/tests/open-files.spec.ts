import { describe, expect, it } from 'vitest'
import { filePathsFromCommandLine, MAX_PENDING_OPEN_FILES, OpenFileQueue } from '../src/open-files.ts'

const existing = (paths: readonly string[]) => (path: string): boolean => paths.includes(path)

describe('filePathsFromCommandLine', () => {
  it('skips the executable, switches, URLs and missing files, resolving relative paths against cwd', () => {
    const picked = filePathsFromCommandLine(
      ['AWBotDSH.exe', '--inspect', 'dsh://open?x=1', 'C:\\docs\\报告.docx', 'notes.md', 'missing.md'],
      'C:\\work',
      existing(['C:\\docs\\报告.docx', 'C:\\work\\notes.md']),
    )
    expect(picked).toEqual(['C:\\docs\\报告.docx', 'C:\\work\\notes.md'])
  })

  it('dedupes repeated paths and keeps command-line order', () => {
    const picked = filePathsFromCommandLine(
      ['app', 'C:\\a.pdf', 'C:\\b.docx', 'C:\\a.pdf'],
      'C:\\work',
      () => true,
    )
    expect(picked).toEqual(['C:\\a.pdf', 'C:\\b.docx'])
  })
})

describe('OpenFileQueue', () => {
  it('dedupes, keeps only absolute paths and drops the oldest beyond the cap', () => {
    const queue = new OpenFileQueue()
    expect(queue.push(['relative/a.md', '   ', 'C:\\a.md', 'C:\\a.md'])).toBe(1)
    expect(queue.size()).toBe(1)
    const many = Array.from({ length: MAX_PENDING_OPEN_FILES + 5 }, (_value, index) => `C:\\file-${String(index)}.md`)
    expect(queue.push(many)).toBe(MAX_PENDING_OPEN_FILES + 5)
    const taken = queue.take()
    expect(taken).toHaveLength(MAX_PENDING_OPEN_FILES)
    // 最早入队的 C:\a.md 与最前面的文件被丢弃，只保留最新的 MAX 个。
    expect(taken).not.toContain('C:\\a.md')
    expect(taken.at(-1)).toBe(`C:\\file-${String(MAX_PENDING_OPEN_FILES + 4)}.md`)
    expect(queue.size()).toBe(0)
    expect(queue.take()).toEqual([])
  })
})
