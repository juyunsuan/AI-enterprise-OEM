import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { archiveCommand } from './upgrade.config';
import { backupCode } from './upgrade-backup.service';

describe('upgrade code backup', () => {
  const previous = process.env.UPGRADE_INSTALL_DIR;

  afterEach(() => {
    if (previous === undefined) delete process.env.UPGRADE_INSTALL_DIR;
    else process.env.UPGRADE_INSTALL_DIR = previous;
  });

  it('never includes root .env credentials in the code archive', async () => {
    const install = mkdtempSync(resolve(tmpdir(), 'upgrade-install-'));
    const job = mkdtempSync(resolve(tmpdir(), 'upgrade-job-'));
    process.env.UPGRADE_INSTALL_DIR = install;
    writeFileSync(resolve(install, '.env'), 'JWT_SECRET=do-not-backup\n');
    writeFileSync(resolve(install, '.env.example'), 'JWT_SECRET=\n');
    writeFileSync(resolve(install, 'keep.txt'), 'ok\n');
    try {
      const result = await backupCode(job, () => undefined);
      const manifest = JSON.parse(
        readFileSync(result.manifestPath, 'utf8'),
      ) as { archive: string };
      const list = execFileSync(archiveCommand(), ['-tzf', manifest.archive], {
        encoding: 'utf8',
      });
      expect(list).not.toMatch(/(^|\/)\.env(\.|$)/m);
      expect(list).toContain('keep.txt');
    } finally {
      rmSync(install, { recursive: true, force: true });
      rmSync(job, { recursive: true, force: true });
    }
  });
});
