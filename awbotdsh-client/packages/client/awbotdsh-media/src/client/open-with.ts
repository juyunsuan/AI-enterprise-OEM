/**
 * 「用 AWBotDSH 打开」的创作插件收件箱（Client 半）。
 *
 * 基座（awbotdsh-api-link 的 `ctx.openWithAwbotdsh`）按扩展名把本机路径分发过来：
 * - 图片 / PSD（png/jpg/jpeg/webp/gif/bmp/psd/psb）→ 读取为 File，交给 AI 图像创作（ImageEditor）；
 * - 3D 模型（glb/gltf/fbx/blend）→ 读取为 File，交给 3D 导演台（DirectorDesk）。
 *
 * 读取走宿主路由 `POST /api/drama/open-local-read`（`src/client/api/open-local.ts`）。
 */
import { MEDIA_OPEN_EXTENSIONS, readMediaLocalFile, toFileOfMediaRead } from './api/open-local.js'
import type { MediaLocalOpenKind } from './api/open-local.js'

/** 送进编辑器的待导入文件。 */
export interface PendingMediaFile {
  readonly name: string
  readonly kind: MediaLocalOpenKind
  readonly file: File
  /** 源文件绝对路径（`.blend` 需要它调用 Blender 转换）。 */
  readonly path: string
}

/** 一次「用 AWBotDSH 打开」的批次：文件与（3D 需要的）目标项目 id。 */
export interface OpenWithBatch {
  readonly files: readonly PendingMediaFile[]
  /** 3D 导演台要打开的项目 id；没有 3D 文件时为空串。 */
  readonly projectId: string
}

/** 收件箱：登记新文件并按类别消费（编辑器导入后清空，避免重复导入）。 */
export interface OpenWithInbox {
  /** 入队；同名同大小的文件只保留一份。 */
  push(files: readonly PendingMediaFile[], projectId?: string): void
  /** 取出某类别的全部待导入文件（不清空，供渲染读取）。 */
  list(kind: MediaLocalOpenKind): readonly PendingMediaFile[]
  /** 最近一次为 3D 文件准备的项目 id；没有时为空串。 */
  projectId(): string
  /** 编辑器导入完某类别后清空该类别的队列。 */
  clear(kind: MediaLocalOpenKind): void
  /** 订阅队列变化（编辑器挂载 / 常驻时收到新文件）。 */
  subscribe(listener: () => void): () => void
}

export function createOpenWithInbox(): OpenWithInbox {
  const items: PendingMediaFile[] = []
  let stageProjectId = ''
  const listeners = new Set<() => void>()
  const cache = new Map<MediaLocalOpenKind, readonly PendingMediaFile[]>()
  const notify = (): void => {
    cache.clear()
    for (const listener of listeners) listener()
  }
  return {
    push(files, projectId) {
      if (projectId !== undefined && projectId !== '') stageProjectId = projectId
      let added = 0
      for (const item of files) {
        if (items.some(existing => existing.name === item.name && existing.file.size === item.file.size)) continue
        items.push(item)
        added += 1
      }
      if (added > 0) notify()
    },
    list(kind) {
      // 内容不变时返回同一数组引用，避免 React 订阅方被无关的同步触发重复导入。
      let hit = cache.get(kind)
      if (hit === undefined) {
        hit = items.filter(item => item.kind === kind)
        cache.set(kind, hit)
      }
      return hit
    },
    projectId() {
      return stageProjectId
    },
    clear(kind) {
      const before = items.length
      for (let index = items.length - 1; index >= 0; index -= 1) {
        if (items[index]?.kind === kind) items.splice(index, 1)
      }
      if (items.length !== before) notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

/** 读取一批本机路径并分好类别；单个文件失败不阻断其余文件，失败原因集中返回。 */
export async function readLocalMediaFiles(
  paths: readonly string[],
): Promise<{ files: PendingMediaFile[]; failures: string[] }> {
  const files: PendingMediaFile[] = []
  const failures: string[] = []
  for (const path of paths) {
    try {
      const result = await readMediaLocalFile(path)
      files.push({ name: result.name, kind: result.kind, file: toFileOfMediaRead(result), path: result.path || path })
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  return { files, failures }
}

export { MEDIA_OPEN_EXTENSIONS }
