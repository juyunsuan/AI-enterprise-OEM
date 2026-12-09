import '../config';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { validateConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { IdentityService } from '../identity/identity.service';
import { UserLookupService } from '../directory/user-lookup.service';
import { GeoSettingsService } from './geo-settings.service';
import { GeoCollectionService } from './geo-collection.service';
import { GeoCollectionScheduler } from './geo-collection.scheduler';
import { GeoScanService } from './geo-scan.service';
import { GeoOpsScheduler } from './geo-ops.scheduler';
import { GeoDeliveryService } from './geo-delivery.service';
import { GeoSnapshotService } from './geo-snapshot.service';
import { createSeoScheduler } from '../seo/seo-worker';
import { modelMetrics } from './metrics';

async function start() {
  process.env.SERVICE_ROLE = 'geo-worker';
  validateConfig();
  const prisma = new PrismaService();
  await prisma.$connect();
  const collection = new GeoCollectionService(
    prisma,
    new GeoSettingsService(prisma),
  );
  const scheduler = new GeoCollectionScheduler(collection);
  scheduler.onModuleInit();
  const identity = new IdentityService(prisma, new UserLookupService(prisma));
  const geoWorkerSettings = new GeoSettingsService(prisma);
  const opsScheduler = new GeoOpsScheduler(
    prisma,
    new GeoScanService(prisma, geoWorkerSettings),
    new GeoDeliveryService(prisma, identity, geoWorkerSettings),
    new GeoSnapshotService(prisma),
  );
  opsScheduler.onModuleInit();
  const seoScheduler = createSeoScheduler(prisma);
  seoScheduler.onModuleInit();
  const app = new Hono();
  let stopping = false;
  app.get('/health', (c) =>
    c.json(
      {
        status: stopping ? 'stopping' : 'alive',
        ...collection.workerStatus,
        memoryRss: process.memoryUsage().rss,
        models: modelMetrics(),
        database: prisma.databaseMetrics,
      },
      stopping ? 503 : 200,
    ),
  );
  app.get('/health/ready', async (c) => {
    const backlog = await prisma.geoCollectItem.count({
      where: { status: 'PENDING' },
    });
    const seoBacklog = await seoScheduler.backlog();
    return c.json(
      {
        status: stopping ? 'stopping' : 'alive',
        ...collection.workerStatus,
        backlog,
        seoBacklog,
      },
      stopping ? 503 : 200,
    );
  });
  const port = Number(process.env.GEO_WORKER_PORT || 1695);
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(
        `GEO Worker 启动失败：127.0.0.1:${port} 已被占用（通常已有 GEO Worker 实例在运行）。` +
          `可用 netstat -ano | findstr :${port} 查占用进程，或修改 backend/.env 的 GEO_WORKER_PORT`,
      );
    } else {
      console.error(`GEO Worker HTTP 监听失败：${error.message}`);
    }
    process.exit(1);
  });
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    const forced = setTimeout(() => process.exit(1), 65000);
    forced.unref();
    scheduler.onModuleDestroy();
    opsScheduler.onModuleDestroy();
    seoScheduler.onModuleDestroy();
    try {
      await collection.stop(60000);
    } catch {
      process.exitCode = 1;
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.$disconnect();
      clearTimeout(forced);
    }
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}
void start().catch((error: unknown) => {
  console.error('GEO Worker 启动失败', error);
  console.error(
    '排查：1) backend/.env 的 DATABASE_URL / JWT_SECRET / EXTERNAL_CRED_KEY 是否齐全；' +
      '2) 数据库是否可达；3) 是否已有 GEO Worker 实例占用 GEO_WORKER_PORT',
  );
  process.exitCode = 1;
});
