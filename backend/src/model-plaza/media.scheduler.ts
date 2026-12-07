import { Logger } from '../common/logger';
import type { MediaTaskService } from './media.service';
import type { MediaBillingService } from './media.reconcile.service';

const POLL_INTERVAL_MS = 30_000;
const BILLING_INTERVAL_MS = 6 * 3600_000;

/**
 * 模型广场媒体任务调度：
 * 1. 轮询未收敛的异步任务，避免用户不查询就永远停在 RUNNING；
 * 2. 火山账单自动对账（未配置 AK/SK 时 autoRun 直接跳过）。
 */
export class MediaTaskScheduler {
  private readonly logger = new Logger(MediaTaskScheduler.name);
  private taskTimer?: NodeJS.Timeout;
  private billingTimer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly media: MediaTaskService,
    private readonly billing: MediaBillingService,
  ) {}

  onModuleInit() {
    if (
      String(process.env.MODEL_PLAZA_MEDIA_SCHEDULER_DISABLED || '').trim() ===
      '1'
    ) {
      this.logger.warn(
        '媒体任务调度已禁用（MODEL_PLAZA_MEDIA_SCHEDULER_DISABLED=1）',
      );
      return;
    }
    this.taskTimer = setInterval(() => void this.tickTasks(), POLL_INTERVAL_MS);
    void this.tickTasks();
    this.billingTimer = setInterval(
      () => void this.tickBilling(),
      BILLING_INTERVAL_MS,
    );
    void this.tickBilling();
    this.logger.log(
      `媒体任务调度已启动：每 ${POLL_INTERVAL_MS / 1000}s 收敛任务，每 ${BILLING_INTERVAL_MS / 3600_000}h 核对账单`,
    );
  }

  private async tickTasks() {
    if (this.busy) return;
    this.busy = true;
    try {
      const rows = await this.media.pendingTasks(20);
      for (const row of rows) {
        try {
          await this.media.query(null, row.id);
        } catch (error) {
          this.logger.warn(
            `媒体任务 #${row.id} 收敛失败：${error instanceof Error ? error.message : '未知错误'}`,
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `媒体任务轮询失败：${error instanceof Error ? error.message : '未知错误'}`,
      );
    } finally {
      this.busy = false;
    }
  }

  private async tickBilling() {
    try {
      await this.billing.autoRun();
    } catch (error) {
      this.logger.warn(
        `火山账单自动对账失败：${error instanceof Error ? error.message : '未知错误'}`,
      );
    }
  }

  onModuleDestroy() {
    if (this.taskTimer) clearInterval(this.taskTimer);
    if (this.billingTimer) clearInterval(this.billingTimer);
    this.taskTimer = undefined;
    this.billingTimer = undefined;
  }
}
