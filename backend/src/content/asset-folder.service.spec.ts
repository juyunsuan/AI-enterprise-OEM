import { CurrentUser } from '../auth/current-user';
import type { UserLookupService } from '../directory/user-lookup.service';
import type { PrismaService } from '../prisma/prisma.service';
import { AssetShareService } from './asset-share.service';
import { AssetFolderService } from './asset-folder.service';
import { stub } from '../../test/doubles';

const user = (userId: string) => new CurrentUser(userId, userId, 'user');

type PrismaPatch = Record<string, unknown>;

const folderRow = (patch: Record<string, unknown> = {}) => ({
  id: 1,
  ownerUserId: 'owner',
  name: '新品素材',
  description: '',
  publicSlug: null,
  publicEnabled: false,
  createdAt: new Date('2026-11-27T00:00:00Z'),
  updatedAt: new Date('2026-11-27T00:00:00Z'),
  ...patch,
});

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const fn = (value: unknown) => jest.fn(value as AnyFn);

/** 组织侧默认无身份；用例按需覆盖。 */
const prismaOf = (patch: PrismaPatch = {}) => {
  const base = {
    contentAssetFolder: {
      findFirst: fn(async () => null),
      findMany: fn(async () => []),
      create: fn(async () => folderRow()),
      update: fn(async () => folderRow()),
      count: fn(async () => 0),
      delete: fn(async () => ({})),
    },
    contentAssetFolderItem: {
      count: fn(async () => 0),
      findMany: fn(async () => []),
      createMany: fn(async () => ({ count: 0 })),
      deleteMany: fn(async () => ({ count: 0 })),
      groupBy: fn(async () => []),
    },
    contentAssetFolderGrant: {
      findFirst: fn(async () => null),
      findMany: fn(async () => []),
      groupBy: fn(async () => []),
      deleteMany: fn(async () => ({ count: 0 })),
      createMany: fn(async () => ({ count: 0 })),
    },
    digitalAssetEntry: { findMany: fn(async () => []) },
    enterpriseProfile: {
      findFirst: fn(async () => null),
      findMany: fn(async () => []),
    },
    orgStaff: { findFirst: fn(async () => null), findMany: fn(async () => []) },
    providerStaff: {
      findFirst: fn(async () => null),
      findMany: fn(async () => []),
    },
    providerApplication: {
      findFirst: fn(async () => null),
      findMany: fn(async () => []),
    },
    staffProfile: { findMany: fn(async () => []) },
    contract: { findMany: fn(async () => []) },
    $transaction: fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => Promise<unknown>)(base)
        : Promise.all(arg as Promise<unknown>[]),
    ),
    ...patch,
  };
  return base;
};

const usersOf = () => ({
  lookup: fn(async (ids: string[]) =>
    ids.map((id) => ({
      id,
      username: id,
      displayName: `账号${id}`,
      avatarUrl: null,
      personalIntro: null,
      enabled: true,
      createdAt: '',
    })),
  ),
});

const make = (
  prisma: ReturnType<typeof prismaOf>,
  users: ReturnType<typeof usersOf>,
) => {
  const usersStub = stub<UserLookupService>(users);
  return new AssetFolderService(
    prisma as unknown as PrismaService,
    usersStub,
    new AssetShareService(prisma as unknown as PrismaService, usersStub),
  );
};

describe('数字资产虚拟文件夹', () => {
  it('未获授权的账号读取别人文件夹按不存在处理', async () => {
    const prisma = prismaOf({
      contentAssetFolder: {
        ...prismaOf().contentAssetFolder,
        findFirst: fn(async () => folderRow()),
      },
    });
    const service = make(prisma, usersOf());
    await expect(service.detail(user('stranger'), '1')).rejects.toThrow(
      '文件夹不存在',
    );
  });

  it('企业成员凭组织授权只读查看，隐藏公开链接与审核拦截资产', async () => {
    const prisma = prismaOf({
      contentAssetFolder: {
        ...prismaOf().contentAssetFolder,
        findFirst: fn(async () =>
          folderRow({ publicEnabled: true, publicSlug: 'abc123' }),
        ),
      },
      orgStaff: {
        findFirst: fn(async () => null),
        findMany: fn(async ({ where }: { where: Record<string, unknown> }) =>
          where.orgType === 'ENTERPRISE' ? [{ orgUserId: 'ent-owner' }] : [],
        ),
      },
      contentAssetFolderGrant: {
        ...prismaOf().contentAssetFolderGrant,
        findFirst: fn(async () => ({ id: 9 })),
      },
      contentAssetFolderItem: {
        ...prismaOf().contentAssetFolderItem,
        findMany: fn(async () => [
          { id: 1, folderId: 1, assetId: '11' },
          { id: 2, folderId: 1, assetId: '12' },
        ]),
        groupBy: fn(async () => [{ folderId: 1, _count: { _all: 2 } }]),
      },
      digitalAssetEntry: {
        findMany: fn(async () => [
          {
            aipddAssetId: 11,
            type: 'image',
            name: '通过',
            url: 'https://oss/11.png',
            previewUrl: '',
            fileSize: 1,
            labels: [],
            caption: null,
            moderation: 'pass',
            moderationNote: '',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          {
            aipddAssetId: 12,
            type: 'image',
            name: '拦截',
            url: 'https://oss/12.png',
            previewUrl: '',
            fileSize: 1,
            labels: [],
            caption: null,
            moderation: 'block',
            moderationNote: '',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]),
      },
    });
    const detail = await make(prisma, usersOf()).detail(user('ent-staff'), '1');
    expect(detail.canEdit).toBe(false);
    expect(detail.folder.publicSlug).toBe('');
    expect(detail.items.map((item) => item.name)).toEqual(['通过']);
    expect(detail.grants.users).toEqual([]);
  });

  it('保存分享只接受本组织成员与关联组织，并自动生成公开标识', async () => {
    const prisma = prismaOf({
      contentAssetFolder: {
        ...prismaOf().contentAssetFolder,
        findFirst: fn(async ({ where }: { where: Record<string, unknown> }) =>
          where.publicSlug ? null : folderRow(),
        ),
        update: fn(async ({ data }: { data: Record<string, unknown> }) =>
          folderRow({
            publicEnabled: data.publicEnabled,
            publicSlug: data.publicSlug,
          }),
        ),
      },
      enterpriseProfile: {
        findFirst: fn(async () => ({ userId: 'owner', name: '我的企业' })),
        findMany: fn(async () => [
          { id: 7, userId: 'owner', name: '我的企业' },
        ]),
      },
      orgStaff: {
        findFirst: fn(async () => null),
        findMany: fn(async ({ where }: { where: Record<string, unknown> }) =>
          where.orgType === 'ENTERPRISE'
            ? [{ memberUserId: 'member', department: '设计' }]
            : [],
        ),
      },
      contract: { findMany: fn(async () => []) },
    });
    const users = usersOf();
    const service = make(prisma, users);
    const saved = await service.saveGrants(user('owner'), '1', {
      publicEnabled: true,
      userIds: ['member', 'stranger'],
      orgs: [{ orgType: 'ENTERPRISE', orgUserId: 'not-linked' }],
    });
    expect(saved.publicEnabled).toBe(true);
    expect(saved.publicSlug).toMatch(/^[a-f0-9]{16}$/);
    const create = prisma.contentAssetFolderGrant.createMany as jest.Mock;
    expect(create).toHaveBeenCalledTimes(1);
    const rows = (
      create.mock.calls[0][0] as {
        data: { grantType: string; targetId: string }[];
      }
    ).data;
    expect(rows).toEqual([
      expect.objectContaining({ grantType: 'USER', targetId: 'member' }),
    ]);
  });

  it('加入文件夹只接受本账号台账里的资产', async () => {
    const prisma = prismaOf({
      contentAssetFolder: {
        ...prismaOf().contentAssetFolder,
        findFirst: fn(async () => folderRow()),
      },
      digitalAssetEntry: {
        findMany: fn(async () => [{ aipddAssetId: 11 }]),
      },
    });
    const service = make(prisma, usersOf());
    const result = await service.addItems(user('owner'), '1', {
      assetIds: ['11', '999'],
    });
    expect(result.added).toBe(1);
    const create = prisma.contentAssetFolderItem.createMany as jest.Mock;
    const rows = (create.mock.calls[0][0] as { data: { assetId: string }[] })
      .data;
    expect(rows).toEqual([{ folderId: 1, assetId: '11' }]);
  });
});
