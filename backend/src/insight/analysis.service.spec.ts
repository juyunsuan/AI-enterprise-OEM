import { lookup } from 'node:dns/promises';
import { CurrentUser } from '../auth/current-user';
import { BusinessException } from '../common/business.exception';
import { httpRequest } from '../http/transport';
import { InsightAnalysisService } from './analysis.service';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));
jest.mock('../http/transport', () => ({ httpRequest: jest.fn() }));

const lookupMock = jest.mocked(lookup);
const requestMock = jest.mocked(httpRequest);
const contract = `0x${'a'.repeat(40)}`;
const user = new CurrentUser('user-1', 'tester', 'admin');

function serviceWithAudit() {
  const audit = jest.fn().mockResolvedValue(undefined);
  const service = Object.assign(
    Object.create(InsightAnalysisService.prototype),
    {
      identity: { audit },
    },
  ) as InsightAnalysisService;
  return { service, audit };
}

function body(rpcUrl = 'https://rpc.example.com') {
  return {
    chainId: 1,
    rpcUrl,
    to: contract,
    data: '0x70a08231',
  };
}

describe('InsightAnalysisService.readRwaContract', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    lookupMock.mockResolvedValue([
      { address: '203.0.113.10', family: 4 },
    ] as never);
  });

  it.each([
    'http://rpc.example.com',
    'https://user:pass@rpc.example.com',
    'https://localhost/rpc',
    'https://node.local/rpc',
    'https://node.internal/rpc',
  ])('rejects unsafe RPC URL %s before making a request', async (rpcUrl) => {
    const { service, audit } = serviceWithAudit();
    await expect(
      service.readRwaContract(user, body(rpcUrl)),
    ).rejects.toBeInstanceOf(BusinessException);
    expect(requestMock).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([
    '10.0.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '192.168.1.2',
    '::1',
    'fd00::1',
  ])('rejects a hostname resolving to private address %s', async (address) => {
    lookupMock.mockResolvedValue([
      { address, family: address.includes(':') ? 6 : 4 },
    ] as never);
    const { service } = serviceWithAudit();
    await expect(service.readRwaContract(user, body())).rejects.toThrow(
      'RPC 域名解析到不安全地址',
    );
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('fails closed when DNS resolution fails', async () => {
    lookupMock.mockRejectedValue(new Error('dns failed'));
    const { service } = serviceWithAudit();
    await expect(service.readRwaContract(user, body())).rejects.toThrow(
      'RPC 域名解析到不安全地址',
    );
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('sends only eth_call and audits a successful read', async () => {
    requestMock.mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers(),
      data: { jsonrpc: '2.0', id: 1, result: '0x00' },
    });
    const { service, audit } = serviceWithAudit();
    await expect(service.readRwaContract(user, body())).resolves.toEqual({
      chainId: 1,
      to: contract,
      result: '0x00',
      blockTag: 'latest',
    });
    expect(requestMock).toHaveBeenCalledWith(
      'https://rpc.example.com',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_call',
          params: [{ to: contract, data: '0x70a08231' }, 'latest'],
        }),
        maxBytes: 1_000_000,
      }),
    );
    expect(audit).toHaveBeenCalledWith(
      'user-1',
      'RWA 只读观察',
      `eth_call chain=1 to=${contract}`,
    );
  });

  it('rejects JSON-RPC errors without auditing a successful read', async () => {
    requestMock.mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers(),
      data: { error: { message: 'execution reverted' } },
    });
    const { service, audit } = serviceWithAudit();
    await expect(service.readRwaContract(user, body())).rejects.toThrow(
      'RPC 只读调用失败：execution reverted',
    );
    expect(audit).not.toHaveBeenCalled();
  });
});
