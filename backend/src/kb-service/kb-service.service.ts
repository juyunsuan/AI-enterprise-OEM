import { createHash, randomUUID } from 'node:crypto';
import type { KbSvcItem, KbSvcSystem, KbSvcTopic } from '@enterprise/contracts';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import type { SystemAssetService } from '../system-asset/system-asset.service';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';

/**
 * 知识库服务：主题 → 知识体系 → 内容条目。
 * 平台管理员维护内容，登录用户在前端按主题浏览下载；AWBotDSH 知识插件沿用登录令牌
 * 拉 manifest 与文件。文件字节经 SystemAssetService 入账，下载走登录态鉴权。
 */

const MAX_FILE_BYTES = 200 * 1024 * 1024;
const MAX_FILE_NAME = 200;

type TopicRow = {
  id: number;
  name: string;
  description: string;
  sortOrder: number;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};
type SystemRow = {
  id: number;
  topicId: number;
  name: string;
  description: string;
  sortOrder: number;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};
type ItemRow = {
  id: number;
  systemId: number;
  title: string;
  description: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  ossKey: string;
  sha256: string;
  sortOrder: number;
  enabled: boolean;
  downloadCount: number;
  createdAt: Date;
  updatedAt: Date;
};

function iso(value: Date | null | undefined): string {
  return value ? value.toISOString() : '';
}

function topicView(row: TopicRow, systemCount = 0, itemCount = 0): KbSvcTopic {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    sortOrder: row.sortOrder,
    enabled: row.enabled,
    systemCount,
    itemCount,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function systemView(row: SystemRow, itemCount = 0): KbSvcSystem {
  return {
    id: row.id,
    topicId: row.topicId,
    name: row.name,
    description: row.description,
    sortOrder: row.sortOrder,
    enabled: row.enabled,
    itemCount,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function itemView(row: ItemRow): KbSvcItem {
  return {
    id: row.id,
    systemId: row.systemId,
    title: row.title,
    description: row.description,
    fileName: row.fileName,
    fileSize: row.fileSize,
    mimeType: row.mimeType,
    sha256: row.sha256,
    sortOrder: row.sortOrder,
    enabled: row.enabled,
    downloadCount: row.downloadCount,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function requireText(value: unknown, label: string, max: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    throw new BusinessException(ErrorCode.BAD_REQUEST, `请填写${label}`);
  }
  return text.slice(0, max);
}

/** 只保留文件名本身：上传接口不接受客户端给出的目录段。 */
function safeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || '';
  return (
    base
      .replace(/[\\/:*?"<>|]/g, '')
      .trim()
      .slice(0, MAX_FILE_NAME) || 'file.bin'
  );
}

export class KbServiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly assets: SystemAssetService,
  ) {}

  // ---------------------------------------------------------------- 前端目录

  async catalog() {
    const topics = await this.prisma.kbServiceTopic.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    const topicIds = topics.map((row) => row.id);
    const systems = topicIds.length
      ? await this.prisma.kbServiceSystem.findMany({
          where: { topicId: { in: topicIds }, enabled: true },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        })
      : [];
    const systemIds = systems.map((row) => row.id);
    const [systemCounts, itemCounts] = await Promise.all([
      this.systemCounts(topicIds, true),
      this.itemCounts(systemIds, true),
    ]);
    const itemsByTopic = new Map<number, number>();
    for (const system of systems) {
      itemsByTopic.set(
        system.topicId,
        (itemsByTopic.get(system.topicId) ?? 0) +
          (itemCounts.get(system.id) ?? 0),
      );
    }
    return {
      topics: topics.map((topic) => ({
        ...topicView(
          topic,
          systemCounts.get(topic.id) ?? 0,
          itemsByTopic.get(topic.id) ?? 0,
        ),
        systems: systems
          .filter((system) => system.topicId === topic.id)
          .map((system) => systemView(system, itemCounts.get(system.id) ?? 0)),
      })),
    };
  }

  async items(systemId: number) {
    const system = await this.requireVisibleSystem(systemId);
    const rows = await this.prisma.kbServiceItem.findMany({
      where: { systemId: system.id, enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return { items: rows.map(itemView) };
  }

  async manifest() {
    const catalog = await this.catalog();
    const systems = catalog.topics.flatMap((topic) => topic.systems);
    const systemIds = systems.map((system) => system.id);
    const rows = systemIds.length
      ? await this.prisma.kbServiceItem.findMany({
          where: { systemId: { in: systemIds }, enabled: true },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        })
      : [];
    const itemsBySystem = new Map<number, KbSvcItem[]>();
    for (const row of rows) {
      const list = itemsBySystem.get(row.systemId) ?? [];
      list.push(itemView(row));
      itemsBySystem.set(row.systemId, list);
    }
    return {
      topics: catalog.topics.map((topic) => ({
        ...topic,
        systems: topic.systems.map((system) => ({
          ...system,
          items: itemsBySystem.get(system.id) ?? [],
        })),
      })),
      generatedAt: new Date().toISOString(),
    };
  }

  /** 下载：父级停用与不可见一律按不存在处理，不泄露停用内容。 */
  async download(id: number) {
    const row = await this.prisma.kbServiceItem.findUnique({ where: { id } });
    if (!row || !row.enabled) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '内容条目不存在');
    }
    await this.requireVisibleSystem(row.systemId);
    if (!row.ossKey) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '该条目尚未上传文件，请联系管理员',
      );
    }
    const bytes = await this.storage.read(row.ossKey);
    await this.prisma.kbServiceItem.update({
      where: { id },
      data: { downloadCount: { increment: 1 } },
    });
    return {
      bytes,
      fileName: row.fileName || safeFileName(row.title),
      mimeType: row.mimeType || 'application/octet-stream',
    };
  }

  // ---------------------------------------------------------------- 管理端

  async adminTopics() {
    const topics = await this.prisma.kbServiceTopic.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    const topicIds = topics.map((row) => row.id);
    const systems = topicIds.length
      ? await this.prisma.kbServiceSystem.findMany({
          where: { topicId: { in: topicIds } },
          select: { id: true, topicId: true },
        })
      : [];
    const systemIds = systems.map((row) => row.id);
    const itemCounts = await this.itemCounts(systemIds);
    const systemsByTopic = new Map<number, number>();
    const itemsByTopic = new Map<number, number>();
    for (const system of systems) {
      systemsByTopic.set(
        system.topicId,
        (systemsByTopic.get(system.topicId) ?? 0) + 1,
      );
      itemsByTopic.set(
        system.topicId,
        (itemsByTopic.get(system.topicId) ?? 0) +
          (itemCounts.get(system.id) ?? 0),
      );
    }
    return {
      topics: topics.map((topic) =>
        topicView(
          topic,
          systemsByTopic.get(topic.id) ?? 0,
          itemsByTopic.get(topic.id) ?? 0,
        ),
      ),
    };
  }

  async saveTopic(input: {
    id: number;
    name: string;
    description: string;
    sortOrder: number;
    enabled: boolean;
  }) {
    const name = requireText(input.name, '主题名称', 120);
    const data = {
      name,
      description: (input.description ?? '').trim().slice(0, 500),
      sortOrder: input.sortOrder ?? 0,
      enabled: input.enabled ?? true,
    };
    if (input.id > 0) {
      const exists = await this.prisma.kbServiceTopic.findUnique({
        where: { id: input.id },
      });
      if (!exists) {
        throw new BusinessException(ErrorCode.NOT_FOUND, '主题不存在');
      }
      const updated = await this.prisma.kbServiceTopic.update({
        where: { id: input.id },
        data,
      });
      return topicView(updated);
    }
    const created = await this.prisma.kbServiceTopic.create({ data });
    return topicView(created);
  }

  async removeTopic(id: number) {
    const topic = await this.prisma.kbServiceTopic.findUnique({
      where: { id },
    });
    if (!topic) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '主题不存在');
    }
    const systems = await this.prisma.kbServiceSystem.findMany({
      where: { topicId: id },
      select: { id: true },
    });
    const systemIds = systems.map((row) => row.id);
    const items = systemIds.length
      ? await this.prisma.kbServiceItem.findMany({
          where: { systemId: { in: systemIds } },
          select: { ossKey: true },
        })
      : [];
    await this.prisma.$transaction([
      this.prisma.kbServiceItem.deleteMany({
        where: { systemId: { in: systemIds } },
      }),
      this.prisma.kbServiceSystem.deleteMany({ where: { topicId: id } }),
      this.prisma.kbServiceTopic.delete({ where: { id } }),
    ]);
    await this.removeFiles(items.map((row) => row.ossKey));
    return { removed: true };
  }

  async adminSystems(topicId?: number) {
    const systems = await this.prisma.kbServiceSystem.findMany({
      where: topicId ? { topicId } : {},
      orderBy: [{ topicId: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
    });
    const topicIds = [...new Set(systems.map((row) => row.topicId))];
    const topics = topicIds.length
      ? await this.prisma.kbServiceTopic.findMany({
          where: { id: { in: topicIds } },
          select: { id: true, name: true },
        })
      : [];
    const topicNames = new Map(topics.map((row) => [row.id, row.name]));
    const itemCounts = await this.itemCounts(systems.map((row) => row.id));
    return {
      systems: systems.map((system) => ({
        ...systemView(system, itemCounts.get(system.id) ?? 0),
        topicName: topicNames.get(system.topicId) ?? '',
      })),
    };
  }

  async saveSystem(input: {
    id: number;
    topicId: number;
    name: string;
    description: string;
    sortOrder: number;
    enabled: boolean;
  }) {
    const topic = await this.prisma.kbServiceTopic.findUnique({
      where: { id: input.topicId },
    });
    if (!topic) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '主题不存在');
    }
    const name = requireText(input.name, '知识体系名称', 120);
    const data = {
      topicId: input.topicId,
      name,
      description: (input.description ?? '').trim().slice(0, 500),
      sortOrder: input.sortOrder ?? 0,
      enabled: input.enabled ?? true,
    };
    const duplicate = await this.prisma.kbServiceSystem.findFirst({
      where: {
        topicId: input.topicId,
        name,
        ...(input.id > 0 ? { id: { not: input.id } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '该主题下已存在同名知识体系',
      );
    }
    if (input.id > 0) {
      const exists = await this.prisma.kbServiceSystem.findUnique({
        where: { id: input.id },
      });
      if (!exists) {
        throw new BusinessException(ErrorCode.NOT_FOUND, '知识体系不存在');
      }
      const updated = await this.prisma.kbServiceSystem.update({
        where: { id: input.id },
        data,
      });
      const itemCount = await this.prisma.kbServiceItem.count({
        where: { systemId: updated.id },
      });
      return { ...systemView(updated, itemCount), topicName: topic.name };
    }
    const created = await this.prisma.kbServiceSystem.create({ data });
    return { ...systemView(created, 0), topicName: topic.name };
  }

  async removeSystem(id: number) {
    const system = await this.prisma.kbServiceSystem.findUnique({
      where: { id },
    });
    if (!system) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '知识体系不存在');
    }
    const items = await this.prisma.kbServiceItem.findMany({
      where: { systemId: id },
      select: { ossKey: true },
    });
    await this.prisma.$transaction([
      this.prisma.kbServiceItem.deleteMany({ where: { systemId: id } }),
      this.prisma.kbServiceSystem.delete({ where: { id } }),
    ]);
    await this.removeFiles(items.map((row) => row.ossKey));
    return { removed: true };
  }

  async adminItems(systemId?: number) {
    const items = await this.prisma.kbServiceItem.findMany({
      where: systemId ? { systemId } : {},
      orderBy: [{ systemId: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
    });
    const systemIds = [...new Set(items.map((row) => row.systemId))];
    const systems = systemIds.length
      ? await this.prisma.kbServiceSystem.findMany({
          where: { id: { in: systemIds } },
          select: { id: true, name: true, topicId: true },
        })
      : [];
    const topicIds = [...new Set(systems.map((row) => row.topicId))];
    const topics = topicIds.length
      ? await this.prisma.kbServiceTopic.findMany({
          where: { id: { in: topicIds } },
          select: { id: true, name: true },
        })
      : [];
    const topicNames = new Map(topics.map((row) => [row.id, row.name]));
    const systemMap = new Map(systems.map((row) => [row.id, row]));
    return {
      items: items.map((item) => {
        const system = systemMap.get(item.systemId);
        return {
          ...itemView(item),
          systemName: system?.name ?? '',
          topicName: system ? (topicNames.get(system.topicId) ?? '') : '',
        };
      }),
    };
  }

  async saveItem(input: {
    id: number;
    systemId: number;
    title: string;
    description: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    ossKey: string;
    sha256: string;
    sortOrder: number;
    enabled: boolean;
  }) {
    const system = await this.prisma.kbServiceSystem.findUnique({
      where: { id: input.systemId },
    });
    if (!system) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '知识体系不存在');
    }
    const topic = await this.prisma.kbServiceTopic.findUnique({
      where: { id: system.topicId },
      select: { name: true },
    });
    const title = requireText(input.title, '条目标题', 200);
    const fileName = safeFileName(requireText(input.fileName, '文件名', 200));
    const ossKey = (input.ossKey ?? '').trim().slice(0, 512);
    if (input.id === 0 && !ossKey) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请先上传知识文件');
    }
    const data = {
      systemId: input.systemId,
      title,
      description: (input.description ?? '').trim().slice(0, 1000),
      fileName,
      fileSize: input.fileSize ?? 0,
      mimeType: (input.mimeType ?? '').trim().slice(0, 120),
      ossKey,
      sha256: (input.sha256 ?? '').trim().slice(0, 64),
      sortOrder: input.sortOrder ?? 0,
      enabled: input.enabled ?? true,
    };
    if (input.id > 0) {
      const exists = await this.prisma.kbServiceItem.findUnique({
        where: { id: input.id },
      });
      if (!exists) {
        throw new BusinessException(ErrorCode.NOT_FOUND, '内容条目不存在');
      }
      if (!ossKey) data.ossKey = exists.ossKey;
      const updated = await this.prisma.kbServiceItem.update({
        where: { id: input.id },
        data,
      });
      if (exists.ossKey && exists.ossKey !== updated.ossKey) {
        await this.removeFiles([exists.ossKey]);
      }
      return {
        ...itemView(updated),
        systemName: system.name,
        topicName: topic?.name ?? '',
      };
    }
    const created = await this.prisma.kbServiceItem.create({ data });
    return {
      ...itemView(created),
      systemName: system.name,
      topicName: topic?.name ?? '',
    };
  }

  async removeItem(id: number) {
    const row = await this.prisma.kbServiceItem.findUnique({ where: { id } });
    if (!row) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '内容条目不存在');
    }
    await this.prisma.kbServiceItem.delete({ where: { id } });
    await this.removeFiles([row.ossKey]);
    return { removed: true };
  }

  /** 上传二进制：算 SHA-256 供核对，字节入系统资产台账，返回元数据由保存接口落库。 */
  async upload(userId: string, file: File) {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!bytes.length) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '上传的文件为空');
    }
    if (bytes.length > MAX_FILE_BYTES) {
      throw new BusinessException(
        ErrorCode.PAYLOAD_TOO_LARGE,
        '单个知识文件不能超过 200MB',
      );
    }
    const fileName = safeFileName(file.name || 'file.bin');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const result = await this.assets.put({
      ownerUserId: userId,
      path: `knowledge-service/${randomUUID()}/${fileName}`,
      bytes,
      name: fileName,
      assetType: 'file',
      bizRef: 'knowledge-service',
    });
    return {
      fileName,
      fileSize: bytes.length,
      mimeType: file.type || 'application/octet-stream',
      ossKey: result.key,
      sha256,
    };
  }

  // ---------------------------------------------------------------- 内部

  private async requireVisibleSystem(systemId: number) {
    const system = await this.prisma.kbServiceSystem.findUnique({
      where: { id: systemId },
    });
    if (!system || !system.enabled) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '知识体系不存在');
    }
    const topic = await this.prisma.kbServiceTopic.findUnique({
      where: { id: system.topicId },
      select: { id: true, enabled: true },
    });
    if (!topic?.enabled) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '知识体系不存在');
    }
    return system;
  }

  /** 按主题批量统计知识体系数；空集合直接返回空表，避免 IN () 驱动方言差异。 */
  private async systemCounts(
    ids: number[],
    enabledOnly = false,
  ): Promise<Map<number, number>> {
    if (!ids.length) return new Map();
    const groups = await this.prisma.kbServiceSystem.groupBy({
      by: ['topicId'],
      where: {
        topicId: { in: ids },
        ...(enabledOnly ? { enabled: true } : {}),
      },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.topicId, group._count._all]));
  }

  /** 按知识体系批量统计条目数。 */
  private async itemCounts(
    ids: number[],
    enabledOnly = false,
  ): Promise<Map<number, number>> {
    if (!ids.length) return new Map();
    const groups = await this.prisma.kbServiceItem.groupBy({
      by: ['systemId'],
      where: {
        systemId: { in: ids },
        ...(enabledOnly ? { enabled: true } : {}),
      },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.systemId, group._count._all]));
  }

  /** 文件清理尽力而为：元数据已删时不让单次存储失败回滚整批。 */
  private async removeFiles(keys: string[]) {
    for (const key of keys) {
      if (!key) continue;
      try {
        await this.assets.remove(key);
      } catch {
        // 存储侧失败留给资产台账巡检处理，不阻断内容删除
      }
    }
  }
}
