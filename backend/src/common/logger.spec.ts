import { redactLog } from './logger';
describe('structured log redaction', () => {
  it('removes credentials from structured metadata, URLs and errors', () => {
    const value = redactLog({
      authorization: 'Bearer test-token',
      nested: { apiKey: 'test-key' },
      url: 'https://user:test-password@example.test/?access_token=test-access',
      error: new Error(
        'postgresql://user:test-db@localhost/data Bearer test-bearer',
      ),
    });
    const output = JSON.stringify(value);
    for (const secret of [
      'test-token',
      'test-key',
      'test-password',
      'test-access',
      'test-db',
      'test-bearer',
    ])
      expect(output).not.toContain(secret);
    expect(output).toContain('[redacted]');
  });

  it('redacts cloud provider keys and STS tokens', () => {
    const value = redactLog({
      aliyun: 'LTAI1234567890abcdef',
      tencent: 'AKID1234567890abcdef',
      model: 'sk-ant-1234567890abcdefghij',
      ossHeader: 'x-oss-security-token: sts-token-value',
      pem: '-----BEGIN RSA PRIVATE KEY----- MIIEow',
    });
    const output = JSON.stringify(value);
    for (const secret of [
      'LTAI1234567890abcdef',
      'AKID1234567890abcdef',
      'sk-ant-1234567890abcdefghij',
      'sts-token-value',
      'MIIEow',
    ])
      expect(output).not.toContain(secret);
    expect(output).toContain('[redacted]');
  });
});
