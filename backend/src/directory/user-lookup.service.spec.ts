import { UserLookupService } from './user-lookup.service';
import type { PrismaService } from '../prisma/prisma.service';
import { stub } from '../../test/doubles';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function setup(enabled = 1, syncedAt: Date | null = null) {
  const row = {
    userId: '1',
    username: 'local-name',
    displayName: 'Local Name',
    email: '',
    avatarUrl: '',
    role: 'user',
    enabled,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    syncedAt,
  };
  const account = {
    username: 'local-name',
    email: 'local@example.com',
    avatar: '/avatar.png',
    role: 'user',
    status: 'ACTIVE',
  };
  const prisma = {
    userDirectory: {
      findUnique: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue([row]),
      upsert: jest.fn().mockResolvedValue(row),
    },
    account: { findUnique: jest.fn().mockResolvedValue(account) },
  };
  return {
    prisma,
    row,
    account,
    users: new UserLookupService(stub<PrismaService>(prisma)),
  };
}

describe('local user directory synchronization', () => {
  it('batches cold directory ids, preserves order and caches missing ids', async () => {
    const { users, prisma, row } = setup();
    const other = { ...row, userId: '9', enabled: 0 };
    prisma.userDirectory.findMany.mockResolvedValue([other, row]);
    const ids = [row.userId, '', other.userId, row.userId, 'unknown'];
    expect(await users.lookup(ids)).toMatchObject([
      { id: row.userId, enabled: true },
      { id: other.userId, enabled: false },
    ]);
    expect(prisma.userDirectory.findMany).toHaveBeenCalledTimes(1);
    expect(await users.lookup(ids)).toHaveLength(2);
    expect(prisma.userDirectory.findMany).toHaveBeenCalledTimes(1);
  });

  it('syncs local account profile and status without any remote request', async () => {
    const { users, prisma, row, account } = setup();
    prisma.userDirectory.findUnique.mockResolvedValue(null);
    await users.remember(row.userId, 'input-name');
    await expect(users.requireActiveUser(row.userId)).resolves.toMatchObject({
      username: account.username,
      email: account.email,
      avatarUrl: account.avatar,
      enabled: true,
    });
    expect(prisma.account.findUnique).toHaveBeenCalledWith({
      where: { id: 1 },
      select: {
        username: true,
        email: true,
        avatar: true,
        role: true,
        status: true,
      },
    });
    expect(prisma.userDirectory.upsert).toHaveBeenCalledTimes(1);
  });

  it('disables local users when the account status is not ACTIVE', async () => {
    const { users, prisma, row } = setup();
    prisma.account.findUnique.mockResolvedValue({
      username: 'local-name',
      email: '',
      avatar: '',
      role: 'user',
      status: 'BANNED',
    });
    await users.remember(row.userId, row.username);
    await expect(users.requireActiveUser(row.userId)).rejects.toThrow(
      'user disabled',
    );
  });

  it('shares an in-flight directory sync', async () => {
    const { users, prisma, row } = setup();
    const write = deferred<typeof row>();
    prisma.userDirectory.upsert.mockReturnValue(write.promise);
    const first = users.remember(row.userId, row.username);
    expect(users.remember(row.userId, row.username)).toBe(first);
    write.resolve(row);
    await first;
    expect(prisma.userDirectory.upsert).toHaveBeenCalledTimes(1);
  });

  it('retries persistence on the next cold read after a write failure', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { users, prisma, row } = setup();
    prisma.userDirectory.findUnique.mockResolvedValueOnce(null);
    const write = deferred<typeof row>();
    prisma.userDirectory.upsert
      .mockReturnValueOnce(write.promise)
      .mockResolvedValueOnce(row);
    await users.remember(row.userId, 'changed-name');
    write.reject(new Error('database unavailable'));
    await Promise.resolve();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
    await users.remember(row.userId, 'changed-name');
    expect(prisma.userDirectory.upsert).toHaveBeenCalledTimes(2);
  });
});
