import { Logger } from '../common/logger';
import type { CurrentUser } from '../auth/current-user';
import type { GeoDeliveryService } from './geo-delivery.service';
import type { GeoScanService } from './geo-scan.service';
import type { GeoSnapshotService } from './geo-snapshot.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * GEO 运营调度（进程内定时器，与周采集共用 geo-worker，不新增端口）：
 * - 每 10 分钟检查启用中的投放任务，距上次扫描 ≥36 小时则执行任务扫描；
 * - 同一任务用内存集合互斥，多实例靠 GeoTaskScan 的 (taskId, scheduledAt) 唯一键幂等；
 * - GEO_OPS_TICK_MS 可调 tick；GEO_OPS_DISABLED=1 可关闭。
 */
export class GeoOpsScheduler {
  private readonly logger = new Logger(GeoOpsScheduler.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  private readonly running = new Set<number>();
  private snapshotDay = '';
  constructor(
    private readonly prisma: PrismaService,
    private readonly scan: GeoScanService,
    private readonly delivery?: GeoDeliveryService,
    private readonly snapshot?: GeoSnapshotService,
  ) {}
  onModuleInit() {
    if (String(process.env.GEO_OPS_DISABLED || '').trim() === '1') {
      this.logger.warn('GEO 运营调度已禁用（GEO_OPS_DISABLED=1）');
      return;
    }
    const tickMs = Math.max(
      60000,
      Number(process.env.GEO_OPS_TICK_MS || 600000),
    );
    this.timer = setInterval(() => void this.tick(), tickMs);
    void this.tick();
    this.logger.log(
      `GEO 运营调度已启动：任务扫描 36 小时一次，tick ${tickMs}ms`,
    );
  }
  private async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const tasks = await this.prisma.geoDeliveryTask.findMany({
        where: {
          status: { in: ['ACTIVE', 'SCHEDULED'] },
          questionId: { gt: 0 },
        },
        orderBy: { id: 'asc' },
        take: 20,
      });
      for (const task of tasks) {
        if (this.running.has(task.id)) continue;
        if (!(await this.scan.due(task.id))) continue;
        this.running.add(task.id);
        try {
          await this.scan.scanTask(task.id);
        } catch (error) {
          this.logger.warn(
            `GEO 任务 #${task.id} 扫描失败：${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          this.running.delete(task.id);
        }
      }
      // 自动投放：到期的重复任务按任务 owner 身份执行一次（半自动发布项照常生成）。
      if (this.delivery) {
        const due = await this.prisma.geoDeliveryTask.findMany({
          where: {
            status: 'ACTIVE',
            scheduleType: { in: ['DAILY', 'WEEKLY'] },
            nextRunAt: { lte: new Date() },
          },
          orderBy: { nextRunAt: 'asc' },
          take: 10,
        });
        for (const task of due) {
          if (this.running.has(task.id)) continue;
          this.running.add(task.id);
          try {
            await this.delivery.runTask(
              {
                userId: task.createdBy || task.projectId.toString(),
              } as CurrentUser,
              task.id,
            );
          } catch (error) {
            this.logger.warn(
              `GEO 自动投放 #${task.id} 失败：${error instanceof Error ? error.message : String(error)}`,
            );
            await this.prisma.geoDeliveryTask.update({
              where: { id: task.id },
              data: {
                nextRunAt: new Date(Date.now() + 3600000),
                updatedAt: new Date(),
              },
            });
          } finally {
            this.running.delete(task.id);
          }
        }
      }
      // 月度快照：每天最多补算一次上月，幂等。
      if (this.snapshot) {
        const today = new Date().toISOString().slice(0, 10);
        if (this.snapshotDay !== today) {
          this.snapshotDay = today;
          await this.snapshot.refresh().catch((error) => {
            this.logger.warn(
              `GEO 月度快照失败：${error instanceof Error ? error.message : String(error)}`,
            );
          });
        }
      }
    } finally {
      this.busy = false;
    }
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
