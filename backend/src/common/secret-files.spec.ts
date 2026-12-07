import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { applySecretFiles } from './secret-files';

describe('applySecretFiles', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'secret-files-'));
  const file = resolve(dir, 'secret');

  afterEach(() => {
    delete process.env.TEST_SECRET;
    delete process.env.TEST_SECRET_FILE;
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reads <NAME>_FILE and overrides the env value', () => {
    writeFileSync(file, 'from-file\n');
    process.env.TEST_SECRET = 'from-env';
    process.env.TEST_SECRET_FILE = file;
    applySecretFiles(['TEST_SECRET']);
    expect(process.env.TEST_SECRET).toBe('from-file');
  });

  it('fails loudly when the secret file is missing', () => {
    process.env.TEST_SECRET_FILE = resolve(dir, 'missing');
    expect(() => applySecretFiles(['TEST_SECRET'])).toThrow('TEST_SECRET_FILE');
  });
});
