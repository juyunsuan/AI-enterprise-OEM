import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { ApiEnv } from '../http/types';
import type { Services } from '../http/services';
import { stub } from '../../test/doubles';
import type { CurrentUser } from '../auth/current-user';
import { createPlatformModule } from './platform.routes';
import {
  registerPlatformAdminRoutes,
  registerPlatformPublicRoutes,
} from './platform.routes';
import { handleError } from '../http/error-handler';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { buildStoreZip } from '../private-mini/package-builder';

const admin = stub<CurrentUser>({
  userId: 'admin-1',
  role: 'admin',
  isAdmin: () => true,
});
const visitor = stub<CurrentUser>({
  userId: 'user-1',
  role: 'user',
  isAdmin: () => false,
});

function build(options: { user?: CurrentUser } = {}) {
  const store = new Map<string, string>();
  const prisma = stub<Services['prisma']>({
    systemSetting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        store.has(where.key)
          ? { key: where.key, value: store.get(where.key) }
          : null,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { key: string };
        create: { value: string };
        update: { value: string };
      }) => {
        store.set(where.key, create?.value ?? update.value);
        return { key: where.key, value: store.get(where.key) };
      },
    },
  });
  const services = stub<Services>({
    prisma,
    extensionCatalog: {} as Services['extensionCatalog'],
  });
  const module = createPlatformModule(services);
  const app = new OpenAPIHono<ApiEnv>();
  app.onError(handleError);
  app.use('*', async (c, next) => {
    c.set('user', options.user ?? admin);
    await next();
  });
  registerPlatformPublicRoutes(app, module);
  registerPlatformAdminRoutes(app, module, (user) => {
    if (!user.isAdmin()) {
      throw new BusinessException(ErrorCode.ROLE_MISMATCH, '需要平台管理员');
    }
  });
  return { app, module, store };
}

function zipOf(files: Record<string, string>): Buffer {
  const mtime = new Date('2026-01-01T00:00:00Z');
  return buildStoreZip(
    Object.entries(files).map(([name, content]) => ({
      name,
      content: Buffer.from(content),
      mtime,
    })),
  );
}

function zipForm(bytes: Buffer, name = 'site.zip'): FormData {
  const form = new FormData();
  form.append(
    'file',
    new File([new Uint8Array(bytes)], name, { type: 'application/zip' }),
  );
  return form;
}

describe('平台首页设置 · 自定义html官网', () => {
  const dirs: string[] = [];
  const previous = process.env.HOMEPAGE_CUSTOM_SITE_DIR;
  beforeEach(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'platform-homepage-'));
    dirs.push(dir);
    process.env.HOMEPAGE_CUSTOM_SITE_DIR = join(dir, 'site');
  });
  afterEach(async () => {
    for (const item of dirs.splice(0)) {
      await rm(item, { recursive: true, force: true });
    }
    if (previous === undefined) delete process.env.HOMEPAGE_CUSTOM_SITE_DIR;
    else process.env.HOMEPAGE_CUSTOM_SITE_DIR = previous;
  });

  it('公开读取 /api/homepage 返回默认 builtin 与未上传的 customSite', async () => {
    const { app } = build();
    const res = await app.request('/api/homepage');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      code: number;
      data: { mode: string; customSite: { uploaded: boolean } };
    };
    expect(body.code).toBe(0);
    expect(body.data.mode).toBe('builtin');
    expect(body.data.customSite.uploaded).toBe(false);
  });

  it('管理员上传 zip 后可选择 custom 模式，公开路由按路径返回文件与 Content-Type', async () => {
    const { app } = build();
    const upload = await app.request('/enterprise/admin/homepage/custom-site', {
      method: 'POST',
      body: zipForm(
        zipOf({
          'index.html': '<h1>自定义官网</h1>',
          'css/site.css': 'body{color:red}',
          'js/app.js': 'console.log(1)',
        }),
      ),
    });
    expect(upload.status).toBe(200);
    expect(await upload.json()).toMatchObject({
      code: 0,
      data: {
        uploaded: true,
        fileName: 'site.zip',
        fileCount: 3,
        entry: 'index.html',
      },
    });

    const save = await app.request('/enterprise/admin/homepage', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'custom' }),
    });
    expect(save.status).toBe(200);
    expect(((await save.json()) as { data: { mode: string } }).data.mode).toBe(
      'custom',
    );

    const index = await app.request('/api/public/homepage-site/index.html');
    expect(index.status).toBe(200);
    expect(index.headers.get('content-type')).toContain('text/html');
    expect(await index.text()).toBe('<h1>自定义官网</h1>');

    const css = await app.request('/api/public/homepage-site/css/site.css');
    expect(css.headers.get('content-type')).toContain('text/css');
    expect(await css.text()).toBe('body{color:red}');

    const js = await app.request('/api/public/homepage-site/js/app.js');
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(await js.text()).toBe('console.log(1)');

    // 空路径落到入口文件
    const root = await app.request('/api/public/homepage-site');
    expect(root.status).toBe(200);
    expect(await root.text()).toBe('<h1>自定义官网</h1>');
  });

  it('路径穿越、元数据文件与不存在的文件都返回 404', async () => {
    const { app } = build();
    await app.request('/enterprise/admin/homepage/custom-site', {
      method: 'POST',
      body: zipForm(zipOf({ 'index.html': 'x' })),
    });
    for (const path of [
      '/api/public/homepage-site/../secret.txt',
      '/api/public/homepage-site/..%2Fsecret.txt',
      '/api/public/homepage-site/.homepage-site.json',
      '/api/public/homepage-site/missing.html',
    ]) {
      const res = await app.request(path);
      expect(res.status).toBe(404);
    }
  });

  it('非管理员（未上传 / 非平台管理员）上传与删除都被拒绝，且不会落盘', async () => {
    const { app } = build({ user: visitor });
    const upload = await app.request('/enterprise/admin/homepage/custom-site', {
      method: 'POST',
      body: zipForm(zipOf({ 'index.html': 'x' })),
    });
    expect(upload.status).toBe(403);
    const del = await app.request('/enterprise/admin/homepage/custom-site', {
      method: 'DELETE',
    });
    expect(del.status).toBe(403);
    const publicRes = await app.request('/api/public/homepage-site/index.html');
    expect(publicRes.status).toBe(404);
  });

  it('上传非 zip 文件被拒绝并给出明确提示', async () => {
    const { app } = build();
    const form = new FormData();
    form.append(
      'file',
      new File([new Uint8Array([1, 2, 3])], 'site.txt', { type: 'text/plain' }),
    );
    const res = await app.request('/enterprise/admin/homepage/custom-site', {
      method: 'POST',
      body: form,
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('.zip');
  });

  it('删除自定义官网后公开路由返回 404', async () => {
    const { app } = build();
    await app.request('/enterprise/admin/homepage/custom-site', {
      method: 'POST',
      body: zipForm(zipOf({ 'index.html': 'x' })),
    });
    expect(
      (await app.request('/api/public/homepage-site/index.html')).status,
    ).toBe(200);
    const del = await app.request('/enterprise/admin/homepage/custom-site', {
      method: 'DELETE',
    });
    expect(del.status).toBe(200);
    expect(await del.json()).toMatchObject({
      code: 0,
      data: { uploaded: false },
    });
    expect(
      (await app.request('/api/public/homepage-site/index.html')).status,
    ).toBe(404);
  });
});
