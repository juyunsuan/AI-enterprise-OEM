import { randomBytes } from 'node:crypto';
import { text } from '../common/api';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import type { CurrentUser } from '../auth/current-user';
import type { UserLookupService } from '../directory/user-lookup.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../../generated/prisma';
import type { AssetShareService } from './asset-share.service';

type FolderRow = {
  id: number;
  ownerUserId: string;
  name: string;
  description: string;
  publicSlug: string | null;
  publicEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type GrantRow = {
  id: number;
  folderId: number;
  grantType: string;
  targetId: string;
  targetName: string;
  createdAt: Date;
};

type EntryRow = {
  aipddAssetId: number;
  type: string;
  name: string;
  url: string;
  previewUrl: string;
  fileSize: number;
  labels: unknown;
  caption: string | null;
  moderation: string;
  moderationNote: string;
  createdAt: Date;
  updatedAt: Date;
};

type OrgIdentity = { enterprise: Set<string>; provider: Set<string> };

type LinkedOrg = {
  orgType: 'ENTERPRISE' | 'PROVIDER';
  orgUserId: string;
  name: string;
};

const FOLDER_ITEM_LIMIT = 500;

function labelsOf(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/**
 * 数字资产虚拟文件夹：只做分组与分享，不复制字节；一个资产可同时属于多个文件夹。
 * 分享范围三选（可叠加）：公开链接（含未登录）、组织内指定成员、关联组织全体在职人员。
 */
export class AssetFolderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserLookupService,
    private readonly assetShares: AssetShareService,
  ) {}

  private numericId(value: string) {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '文件夹不存在');
    }
    return id;
  }

  private async ownedFolder(user: CurrentUser, id: string): Promise<FolderRow> {
    const folder = await this.prisma.contentAssetFolder.findFirst({
      where: { id: this.numericId(id), ownerUserId: user.userId },
    });
    if (!folder) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '文件夹不存在');
    }
    return folder;
  }

  private async bump(folderId: number) {
    await this.prisma.contentAssetFolder.update({
      where: { id: folderId },
      data: { updatedAt: new Date() },
    });
  }

  /**
   * 当前账号所属组织：企业负责人/在职成员、服务商负责人/在职成员。
   * 服务商身份按挂靠关系认定，与平台备案审核状态无关（与共享资料同一口径）。
   */
  private async orgIdentities(userId: string): Promise<OrgIdentity> {
    const [
      enterpriseOwn,
      enterpriseStaff,
      providerApps,
      providerStaffOwn,
      providerStaffMember,
      providerOrgStaff,
    ] = await Promise.all([
      this.prisma.enterpriseProfile.findMany({
        where: { userId, status: 'APPROVED' },
        select: { userId: true },
      }),
      this.prisma.orgStaff.findMany({
        where: {
          orgType: 'ENTERPRISE',
          memberUserId: userId,
          status: 'ACTIVE',
        },
        select: { orgUserId: true },
      }),
      this.prisma.providerApplication.findMany({
        where: { userId },
        select: { userId: true },
      }),
      this.prisma.providerStaff.findMany({
        where: { providerUserId: userId, status: 'ACTIVE' },
        select: { providerUserId: true },
      }),
      this.prisma.providerStaff.findMany({
        where: { staffUserId: userId, status: 'ACTIVE' },
        select: { providerUserId: true },
      }),
      this.prisma.orgStaff.findMany({
        where: {
          orgType: 'PROVIDER',
          memberUserId: userId,
          status: 'ACTIVE',
        },
        select: { orgUserId: true },
      }),
    ]);
    return {
      enterprise: new Set([
        ...enterpriseOwn.map((row) => row.userId),
        ...enterpriseStaff.map((row) => row.orgUserId),
      ]),
      provider: new Set([
        ...providerApps.map((row) => row.userId),
        ...providerStaffOwn.map((row) => row.providerUserId),
        ...providerStaffMember.map((row) => row.providerUserId),
        ...providerOrgStaff.map((row) => row.orgUserId),
      ]),
    };
  }

  /**
   * 可整组织分享的目标：本账号所在组织 + 与其有生效签约关系的企业 / 服务商。
   * 企业账号看到服务商，服务商账号看到企业；所在组织也列入，方便「全组织可见」而不必逐个勾成员。
   */
  private async linkedOrgs(userId: string): Promise<LinkedOrg[]> {
    const own = await this.orgIdentities(userId);
    const [enterpriseProfiles, ownProviderRows] = await Promise.all([
      own.enterprise.size
        ? this.prisma.enterpriseProfile.findMany({
            where: { userId: { in: [...own.enterprise] }, status: 'APPROVED' },
            select: { id: true, userId: true, name: true },
          })
        : Promise.resolve([]),
      own.provider.size
        ? this.prisma.providerApplication.findMany({
            where: {
              userId: { in: [...own.provider] },
              status: 'APPROVED',
            },
            orderBy: { id: 'desc' },
            select: { userId: true, orgName: true },
          })
        : Promise.resolve([]),
    ]);
    const ownProviderNames = new Map<string, string>();
    for (const row of ownProviderRows) {
      if (!ownProviderNames.has(row.userId)) {
        ownProviderNames.set(row.userId, text(row.orgName));
      }
    }
    const ownOrgs: LinkedOrg[] = [
      ...enterpriseProfiles.map((row): LinkedOrg => ({
        orgType: 'ENTERPRISE',
        orgUserId: row.userId,
        name: text(row.name),
      })),
      ...[...ownProviderNames].map(([orgUserId, name]): LinkedOrg => ({
        orgType: 'PROVIDER',
        orgUserId,
        name,
      })),
    ];
    const enterpriseIds = enterpriseProfiles.map((row) => row.id);
    const providerIds = [...own.provider];
    const conditions: Prisma.ContractWhereInput[] = [
      ...(enterpriseIds.length
        ? [{ enterpriseId: { in: enterpriseIds } }]
        : []),
      ...(providerIds.length ? [{ providerUserId: { in: providerIds } }] : []),
    ];
    if (!conditions.length) return ownOrgs;
    const contracts = await this.prisma.contract.findMany({
      where: { status: 'ACTIVE', OR: conditions },
      select: { enterpriseId: true, providerUserId: true },
      take: 500,
    });
    const linkedEnterpriseIds = [
      ...new Set(contracts.map((row) => row.enterpriseId)),
    ].filter((id) => !enterpriseIds.includes(id));
    const linkedProviderUserIds = [
      ...new Set(contracts.map((row) => row.providerUserId)),
    ].filter((id) => !own.provider.has(id));
    const [enterprises, providers] = await Promise.all([
      linkedEnterpriseIds.length
        ? this.prisma.enterpriseProfile.findMany({
            where: { id: { in: linkedEnterpriseIds }, status: 'APPROVED' },
            select: { userId: true, name: true },
          })
        : Promise.resolve([]),
      linkedProviderUserIds.length
        ? this.prisma.providerApplication.findMany({
            where: {
              userId: { in: linkedProviderUserIds },
              status: 'APPROVED',
            },
            orderBy: { id: 'desc' },
            select: { userId: true, orgName: true },
          })
        : Promise.resolve([]),
    ]);
    const providerNames = new Map<string, string>();
    for (const row of providers) {
      if (!providerNames.has(row.userId)) {
        providerNames.set(row.userId, text(row.orgName));
      }
    }
    return [
      ...ownOrgs,
      ...enterprises.map((row): LinkedOrg => ({
        orgType: 'ENTERPRISE',
        orgUserId: row.userId,
        name: text(row.name),
      })),
      ...[...providerNames].map(([orgUserId, name]): LinkedOrg => ({
        orgType: 'PROVIDER',
        orgUserId,
        name,
      })),
    ];
  }

  private async canView(folderId: number, userId: string) {
    const own = await this.orgIdentities(userId);
    const conditions: Prisma.ContentAssetFolderGrantWhereInput[] = [
      { grantType: 'USER', targetId: userId },
    ];
    if (own.enterprise.size) {
      conditions.push({
        grantType: 'ENTERPRISE',
        targetId: { in: [...own.enterprise] },
      });
    }
    if (own.provider.size) {
      conditions.push({
        grantType: 'PROVIDER',
        targetId: { in: [...own.provider] },
      });
    }
    const grant = await this.prisma.contentAssetFolderGrant.findFirst({
      where: { folderId, OR: conditions },
      select: { id: true },
    });
    if (grant) return true;
    // 服务市集购买授权：与主人内部授权分开存放，读取时合并。
    const purchased = await this.prisma.serviceMarketDigitalAccess?.findFirst({
      where: {
        folderId,
        buyerUserId: userId,
        scopeType: 'FOLDER',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    return Boolean(purchased);
  }

  private folderView(
    row: FolderRow,
    counts: {
      itemCount: number;
      userShareCount: number;
      orgShareCount: number;
      contains?: boolean;
    },
  ) {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      itemCount: counts.itemCount,
      publicEnabled: row.publicEnabled,
      publicSlug: row.publicSlug || '',
      userShareCount: counts.userShareCount,
      orgShareCount: counts.orgShareCount,
      contains: counts.contains === true,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async countsOf(folderIds: number[]) {
    if (!folderIds.length) {
      return {
        items: new Map<number, number>(),
        grants: new Map<string, number>(),
      };
    }
    const [items, grants] = await Promise.all([
      this.prisma.contentAssetFolderItem.groupBy({
        by: ['folderId'],
        where: { folderId: { in: folderIds } },
        _count: { _all: true },
      }),
      this.prisma.contentAssetFolderGrant.groupBy({
        by: ['folderId', 'grantType'],
        where: { folderId: { in: folderIds } },
        _count: { _all: true },
      }),
    ]);
    return {
      items: new Map(items.map((row) => [row.folderId, row._count._all])),
      grants: new Map(
        grants.map((row) => [
          `${row.folderId}:${row.grantType}`,
          row._count._all,
        ]),
      ),
    };
  }

  private entryView(entry: EntryRow) {
    return {
      id: entry.aipddAssetId,
      type: entry.type || 'file',
      name: entry.name || '',
      url: entry.url || '',
      previewUrl: entry.previewUrl || entry.url || '',
      fileSize: Number(entry.fileSize) || 0,
      labels: labelsOf(entry.labels),
      isOpen: false,
      caption: entry.caption || '',
      moderation: entry.moderation || '',
      moderationNote: entry.moderationNote || '',
      createdAt: entry.createdAt.toISOString(),
      updatedAt: entry.updatedAt.toISOString(),
    };
  }

  /** 文件夹内资产：按资产台账取元数据；被共享者看不到审核拦截的资产。 */
  private async itemsOf(
    ownerUserId: string,
    folderId: number,
    hideBlocked: boolean,
  ) {
    const rows = await this.prisma.contentAssetFolderItem.findMany({
      where: { folderId },
      orderBy: { id: 'asc' },
      take: FOLDER_ITEM_LIMIT,
    });
    const ids = [
      ...new Set(
        rows
          .map((row) => Number(row.assetId))
          .filter((id) => Number.isInteger(id) && id !== 0),
      ),
    ];
    if (!ids.length) return [];
    const entries = await this.prisma.digitalAssetEntry.findMany({
      where: { userId: ownerUserId, aipddAssetId: { in: ids } },
    });
    const map = new Map(entries.map((entry) => [entry.aipddAssetId, entry]));
    const out: ReturnType<AssetFolderService['entryView']>[] = [];
    for (const row of rows) {
      const entry = map.get(Number(row.assetId));
      if (!entry) continue;
      if (hideBlocked && entry.moderation === 'block') continue;
      out.push(this.entryView(entry));
    }
    return out;
  }

  async list(user: CurrentUser, query: Record<string, unknown>) {
    const rows = await this.prisma.contentAssetFolder.findMany({
      where: { ownerUserId: user.userId },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const ids = rows.map((row) => row.id);
    const assetId = text(query.assetId).trim();
    const [counts, containsRows] = await Promise.all([
      this.countsOf(ids),
      assetId && ids.length
        ? this.prisma.contentAssetFolderItem.findMany({
            where: { folderId: { in: ids }, assetId },
            select: { folderId: true },
          })
        : Promise.resolve([]),
    ]);
    const contains = new Set(containsRows.map((row) => row.folderId));
    return rows.map((row) =>
      this.folderView(row, {
        itemCount: counts.items.get(row.id) || 0,
        userShareCount: counts.grants.get(`${row.id}:USER`) || 0,
        orgShareCount:
          (counts.grants.get(`${row.id}:ENTERPRISE`) || 0) +
          (counts.grants.get(`${row.id}:PROVIDER`) || 0),
        contains: contains.has(row.id),
      }),
    );
  }

  async shared(user: CurrentUser) {
    const own = await this.orgIdentities(user.userId);
    const conditions: Prisma.ContentAssetFolderGrantWhereInput[] = [
      { grantType: 'USER', targetId: user.userId },
    ];
    if (own.enterprise.size) {
      conditions.push({
        grantType: 'ENTERPRISE',
        targetId: { in: [...own.enterprise] },
      });
    }
    if (own.provider.size) {
      conditions.push({
        grantType: 'PROVIDER',
        targetId: { in: [...own.provider] },
      });
    }
    const grants = (await this.prisma.contentAssetFolderGrant.findMany({
      where: { OR: conditions },
      orderBy: { id: 'desc' },
      take: 500,
    })) as GrantRow[];
    const purchased = await this.prisma.serviceMarketDigitalAccess.findMany({
      where: {
        buyerUserId: user.userId,
        scopeType: 'FOLDER',
        status: 'ACTIVE',
        folderId: { not: null },
      },
      orderBy: { id: 'desc' },
      take: 500,
    });
    const purchasedByFolder = new Map(
      purchased.map((row) => [Number(row.folderId), row]),
    );
    const folderIds = [
      ...new Set([
        ...grants.map((row) => row.folderId),
        ...purchased.map((row) => Number(row.folderId)),
      ]),
    ];
    if (!folderIds.length) return [];
    const folders = await this.prisma.contentAssetFolder.findMany({
      where: { id: { in: folderIds }, ownerUserId: { not: user.userId } },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    if (!folders.length) return [];
    const counts = await this.countsOf(folders.map((row) => row.id));
    const ownerIds = [...new Set(folders.map((row) => row.ownerUserId))];
    const owners = ownerIds.length ? await this.users.lookup(ownerIds) : [];
    const names = new Map(
      owners.map((item) => [item.id, text(item.displayName) || item.id]),
    );
    return folders.map((folder) => {
      const related = grants.filter((row) => row.folderId === folder.id);
      // 同时命中「指定成员」与「组织全员」时，来源按更精确的指定成员展示。
      const userGrant = related.find((row) => row.grantType === 'USER');
      const orgGrant = userGrant
        ? undefined
        : related.find(
            (row) =>
              (row.grantType === 'ENTERPRISE' ||
                row.grantType === 'PROVIDER') &&
              (row.grantType === 'ENTERPRISE'
                ? own.enterprise.has(row.targetId)
                : own.provider.has(row.targetId)),
          );
      return {
        id: folder.id,
        name: folder.name,
        description: folder.description,
        ownerUserId: folder.ownerUserId,
        ownerName: names.get(folder.ownerUserId) || folder.ownerUserId,
        itemCount: counts.items.get(folder.id) || 0,
        source: userGrant
          ? ('USER' as const)
          : purchasedByFolder.has(folder.id)
            ? ('PURCHASE' as const)
            : ('ORG' as const),
        orgType:
          orgGrant?.grantType === 'ENTERPRISE' ||
          orgGrant?.grantType === 'PROVIDER'
            ? orgGrant.grantType
            : null,
        orgName: orgGrant?.targetName || '',
        updatedAt: folder.updatedAt.toISOString(),
      };
    });
  }

  async detail(user: CurrentUser, id: string) {
    const folder = await this.prisma.contentAssetFolder.findFirst({
      where: { id: this.numericId(id) },
    });
    if (!folder) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '文件夹不存在');
    }
    const isOwner = folder.ownerUserId === user.userId;
    if (!isOwner && !(await this.canView(folder.id, user.userId))) {
      // 对外统一按「不存在」处理，不泄露文件夹是否存在。
      throw new BusinessException(ErrorCode.NOT_FOUND, '文件夹不存在');
    }
    const [items, counts, grants] = await Promise.all([
      this.itemsOf(folder.ownerUserId, folder.id, !isOwner),
      this.countsOf([folder.id]),
      isOwner
        ? this.prisma.contentAssetFolderGrant.findMany({
            where: { folderId: folder.id },
            orderBy: { id: 'asc' },
          })
        : Promise.resolve([] as GrantRow[]),
    ]);
    return {
      folder: this.folderView(
        // 被共享者不拿公开链接，避免把「仅组织内可见」的内容二次公开出去。
        isOwner ? folder : { ...folder, publicSlug: null },
        {
          itemCount: counts.items.get(folder.id) || 0,
          userShareCount: counts.grants.get(`${folder.id}:USER`) || 0,
          orgShareCount:
            (counts.grants.get(`${folder.id}:ENTERPRISE`) || 0) +
            (counts.grants.get(`${folder.id}:PROVIDER`) || 0),
        },
      ),
      canEdit: isOwner,
      items,
      grants: {
        users: grants
          .filter((row) => row.grantType === 'USER')
          .map((row) => ({ userId: row.targetId, name: row.targetName })),
        orgs: grants
          .filter(
            (row) =>
              row.grantType === 'ENTERPRISE' || row.grantType === 'PROVIDER',
          )
          .map((row) => ({
            orgType: row.grantType as 'ENTERPRISE' | 'PROVIDER',
            orgUserId: row.targetId,
            name: row.targetName,
          })),
      },
    };
  }

  async create(user: CurrentUser, body: Record<string, unknown>) {
    const name = text(body.name).trim().slice(0, 80);
    if (!name) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写文件夹名称');
    }
    const description = text(body.description).trim().slice(0, 300);
    const count = await this.prisma.contentAssetFolder.count({
      where: { ownerUserId: user.userId },
    });
    if (count >= 200) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '文件夹数量已达上限（200 个）',
      );
    }
    try {
      const row = await this.prisma.contentAssetFolder.create({
        data: { ownerUserId: user.userId, name, description },
      });
      return this.folderView(row, {
        itemCount: 0,
        userShareCount: 0,
        orgShareCount: 0,
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new BusinessException(ErrorCode.BAD_REQUEST, '已存在同名文件夹');
      }
      throw error;
    }
  }

  async update(user: CurrentUser, id: string, body: Record<string, unknown>) {
    const folder = await this.ownedFolder(user, id);
    const data: { name?: string; description?: string } = {};
    if (body.name !== undefined) {
      const name = text(body.name).trim().slice(0, 80);
      if (!name) {
        throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写文件夹名称');
      }
      data.name = name;
    }
    if (body.description !== undefined) {
      data.description = text(body.description).trim().slice(0, 300);
    }
    try {
      const row = await this.prisma.contentAssetFolder.update({
        where: { id: folder.id },
        data,
      });
      const counts = await this.countsOf([folder.id]);
      return this.folderView(row, {
        itemCount: counts.items.get(folder.id) || 0,
        userShareCount: counts.grants.get(`${folder.id}:USER`) || 0,
        orgShareCount:
          (counts.grants.get(`${folder.id}:ENTERPRISE`) || 0) +
          (counts.grants.get(`${folder.id}:PROVIDER`) || 0),
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new BusinessException(ErrorCode.BAD_REQUEST, '已存在同名文件夹');
      }
      throw error;
    }
  }

  async remove(user: CurrentUser, id: string) {
    const folder = await this.ownedFolder(user, id);
    // 成员与授权由外键级联删除；资产台账本身不受影响。
    await this.prisma.contentAssetFolder.delete({ where: { id: folder.id } });
    return { removed: true };
  }

  async addItems(user: CurrentUser, id: string, body: Record<string, unknown>) {
    const folder = await this.ownedFolder(user, id);
    const requested = [
      ...new Set(
        (Array.isArray(body.assetIds) ? body.assetIds : [])
          .map((item) => Number(item))
          .filter((item) => Number.isInteger(item) && item !== 0),
      ),
    ];
    if (!requested.length) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请选择要加入的资产');
    }
    // 只接受本账号台账里的资产，避免把别人的资产 id 塞进自己的文件夹。
    const entries = await this.prisma.digitalAssetEntry.findMany({
      where: { userId: user.userId, aipddAssetId: { in: requested } },
      select: { aipddAssetId: true },
    });
    const existing = await this.prisma.contentAssetFolderItem.count({
      where: { folderId: folder.id },
    });
    const current = await this.prisma.contentAssetFolderItem.findMany({
      where: { folderId: folder.id },
      select: { assetId: true },
    });
    const seen = new Set(current.map((row) => row.assetId));
    const room = Math.max(0, FOLDER_ITEM_LIMIT - existing);
    const data = entries
      .map((entry) => String(entry.aipddAssetId))
      .filter((assetId) => !seen.has(assetId))
      .slice(0, room)
      .map((assetId) => ({ folderId: folder.id, assetId }));
    if (data.length) {
      await this.prisma.contentAssetFolderItem.createMany({
        data,
        skipDuplicates: true,
      });
      await this.bump(folder.id);
    }
    return { added: data.length };
  }

  async removeItem(user: CurrentUser, id: string, assetId: string) {
    const folder = await this.ownedFolder(user, id);
    const result = await this.prisma.contentAssetFolderItem.deleteMany({
      where: { folderId: folder.id, assetId: text(assetId).trim() },
    });
    if (result.count) await this.bump(folder.id);
    return { removed: result.count > 0 };
  }

  async targets(user: CurrentUser) {
    const [ownOrg, orgs] = await Promise.all([
      this.assetShares.targets(user),
      this.linkedOrgs(user.userId),
    ]);
    return {
      orgName: ownOrg.orgName,
      users: ownOrg.users,
      orgs,
    };
  }

  private async publicSlug() {
    for (let index = 0; index < 5; index += 1) {
      const slug = randomBytes(8).toString('hex');
      const exists = await this.prisma.contentAssetFolder.findFirst({
        where: { publicSlug: slug },
        select: { id: true },
      });
      if (!exists) return slug;
    }
    throw new BusinessException(
      ErrorCode.INTERNAL_ERROR,
      '生成分享链接失败，请重试',
    );
  }

  async saveGrants(
    user: CurrentUser,
    id: string,
    body: Record<string, unknown>,
  ) {
    const folder = await this.ownedFolder(user, id);
    const publicEnabled = body.publicEnabled === true;
    const [ownOrg, linked] = await Promise.all([
      this.assetShares.targets(user),
      this.linkedOrgs(user.userId),
    ]);
    const allowedUsers = new Map(
      ownOrg.users.map((item) => [item.userId, item.name]),
    );
    const allowedOrgs = new Map(
      linked.map((item) => [`${item.orgType}:${item.orgUserId}`, item]),
    );
    const userIds = [
      ...new Set(
        (Array.isArray(body.userIds) ? body.userIds : [])
          .map((item) => text(item).trim())
          .filter((item) => allowedUsers.has(item)),
      ),
    ];
    const orgs = [
      ...new Map(
        (Array.isArray(body.orgs) ? body.orgs : [])
          .map((item) => {
            const row = (item || {}) as Record<string, unknown>;
            const orgType = text(row.orgType).trim();
            const orgUserId = text(row.orgUserId).trim();
            return [orgType, orgUserId] as const;
          })
          .filter(([orgType, orgUserId]) => {
            if (orgType !== 'ENTERPRISE' && orgType !== 'PROVIDER')
              return false;
            return allowedOrgs.has(`${orgType}:${orgUserId}`);
          })
          .map(([orgType, orgUserId]) => [
            `${orgType}:${orgUserId}`,
            { orgType, orgUserId } as const,
          ]),
      ).values(),
    ];
    const slug =
      publicEnabled && !folder.publicSlug
        ? await this.publicSlug()
        : folder.publicSlug;
    const rows = [
      ...userIds.map((userId) => ({
        folderId: folder.id,
        grantType: 'USER',
        targetId: userId,
        targetName: allowedUsers.get(userId) || '',
      })),
      ...orgs.map((org) => ({
        folderId: folder.id,
        grantType: org.orgType,
        targetId: org.orgUserId,
        targetName:
          allowedOrgs.get(`${org.orgType}:${org.orgUserId}`)?.name || '',
      })),
    ];
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.contentAssetFolder.update({
        where: { id: folder.id },
        data: { publicEnabled, publicSlug: slug },
      });
      await tx.contentAssetFolderGrant.deleteMany({
        where: { folderId: folder.id },
      });
      if (rows.length) {
        await tx.contentAssetFolderGrant.createMany({ data: rows });
      }
      return row;
    });
    const counts = await this.countsOf([folder.id]);
    return this.folderView(updated, {
      itemCount: counts.items.get(folder.id) || 0,
      userShareCount: counts.grants.get(`${folder.id}:USER`) || 0,
      orgShareCount:
        (counts.grants.get(`${folder.id}:ENTERPRISE`) || 0) +
        (counts.grants.get(`${folder.id}:PROVIDER`) || 0),
    });
  }

  /** 公开文件夹页：只回展示字段；关闭公开立即失效，不依赖登录态。 */
  async publicView(slug: string) {
    const clean = text(slug).trim().slice(0, 32);
    const folder = clean
      ? await this.prisma.contentAssetFolder.findFirst({
          where: { publicSlug: clean, publicEnabled: true },
        })
      : null;
    if (!folder) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '分享不存在或已关闭');
    }
    const [items, owners] = await Promise.all([
      this.itemsOf(folder.ownerUserId, folder.id, true),
      this.users.lookup([folder.ownerUserId]),
    ]);
    return {
      name: folder.name,
      description: folder.description,
      ownerName:
        text(owners[0]?.displayName) || text(owners[0]?.username) || '分享者',
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type,
        url: item.url,
        previewUrl: item.previewUrl,
        fileSize: item.fileSize,
        createdAt: item.createdAt,
      })),
      updatedAt: folder.updatedAt.toISOString(),
    };
  }
}
