import { createHash } from 'node:crypto';
import type { RemoteBindResolveRequest } from '@enterprise/contracts';
import type { CurrentUser } from '../auth/current-user';
import type { BotHostService } from '../bot-host/bot-host.service';
import type { PrismaService } from '../prisma/prisma.service';
import { RemoteBindService } from './remote-bind.service';

const codeHash = (code: string) =>
  createHash('sha256').update(code.toUpperCase()).digest('hex');

const prisma = {
  remoteBindCode: {
    create: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  },
  account: {
    findUnique: jest.fn(),
  },
};
const botHost = {
  issueBindingHost: jest.fn(),
};
const service = new RemoteBindService(
  prisma as unknown as PrismaService,
  botHost as unknown as BotHostService,
);

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'code1',
    userId: '42',
    codeHash: codeHash('ABCD-EFGH'),
    kind: 'DESKTOP',
    roles: ['host', 'client'],
    serverUrl: 'https://aaa.com',
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
    consumedBy: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function input(
  overrides: Partial<RemoteBindResolveRequest> = {},
): RemoteBindResolveRequest {
  return {
    v: 1,
    code: 'ABCD-EFGH',
    serverUrl: 'https://aaa.com',
    devices: [
      {
        deviceId: 'devhost01',
        name: 'PC',
        role: 'host',
        platform: 'win32',
        identityKey: 'a'.repeat(43),
        clientVersion: '1.0.0',
      },
    ],
    ...overrides,
  };
}

beforeAll(() => {
  process.env.JWT_SECRET ||= 'test-secret';
});

beforeEach(() => {
  jest.clearAllMocks();
  prisma.remoteBindCode.findUnique.mockResolvedValue(row());
  prisma.remoteBindCode.updateMany.mockResolvedValue({ count: 1 });
  prisma.account.findUnique.mockResolvedValue({
    id: 42,
    username: 'u',
    role: 'USER',
    status: 'ACTIVE',
    tokenVersion: 0,
  });
  botHost.issueBindingHost.mockResolvedValue({
    hostId: 7,
    token: 'bot_x',
    hostName: 'PC',
  });
});

describe('RemoteBindService.createCode', () => {
  it('uses the current browser origin without requiring site settings', async () => {
    prisma.remoteBindCode.create.mockResolvedValue({});
    const result = await service.createCode(
      { userId: '42' } as CurrentUser,
      'DESKTOP',
      'http://192.168.1.10:15890',
    );
    expect(result.serverUrl).toBe('http://192.168.1.10:15890');
    expect(prisma.remoteBindCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: '42',
        kind: 'DESKTOP',
        serverUrl: 'http://192.168.1.10:15890',
      }),
    });
  });
});

describe('RemoteBindService.resolve', () => {
  it('consumes a desktop code once and issues bot host credentials', async () => {
    const result = await service.resolve(input());
    expect(result.account).toEqual({ userId: '42', username: 'u' });
    expect(result.roles).toEqual(['host', 'client']);
    expect(result.platformToken).toEqual(expect.any(String));
    expect(result.bot).toEqual({ hostId: 7, token: 'bot_x', hostName: 'PC' });
    expect(botHost.issueBindingHost).toHaveBeenCalledWith(
      '42',
      expect.stringContaining('PC'),
      'win32',
    );
    expect(prisma.remoteBindCode.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'code1', consumedAt: null },
      }),
    );
  });

  it('does not create a bot host for a mobile (client-only) claim', async () => {
    prisma.remoteBindCode.findUnique.mockResolvedValue(
      row({ roles: ['client'], kind: 'MOBILE' }),
    );
    const result = await service.resolve(
      input({
        devices: [
          {
            deviceId: 'devclient1',
            name: 'Phone',
            role: 'client',
            platform: 'android',
            identityKey: 'b'.repeat(43),
            clientVersion: '1.0.0',
          },
        ],
      }),
    );
    expect(result.bot).toBeUndefined();
    expect(botHost.issueBindingHost).not.toHaveBeenCalled();
  });

  it('rejects a used code', async () => {
    prisma.remoteBindCode.findUnique.mockResolvedValue(
      row({ consumedAt: new Date() }),
    );
    await expect(service.resolve(input())).rejects.toMatchObject({
      code: 'BIND_CODE_USED',
    });
  });

  it('rejects an expired code', async () => {
    prisma.remoteBindCode.findUnique.mockResolvedValue(
      row({ expiresAt: new Date(Date.now() - 1_000) }),
    );
    await expect(service.resolve(input())).rejects.toMatchObject({
      code: 'BIND_CODE_EXPIRED',
    });
  });

  it('rejects a claim from another server origin', async () => {
    await expect(
      service.resolve(input({ serverUrl: 'https://bbb.com' })),
    ).rejects.toMatchObject({ code: 'BIND_CODE_INVALID' });
  });

  it('rejects a role the code does not allow', async () => {
    prisma.remoteBindCode.findUnique.mockResolvedValue(
      row({ roles: ['client'] }),
    );
    await expect(service.resolve(input())).rejects.toMatchObject({
      code: 'BIND_ROLE_DENIED',
    });
  });
});
