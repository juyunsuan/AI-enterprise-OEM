import { Logger } from '../common/logger';
import type { ApiReconcileService } from './reconcile.service';
import { RECONCILE_INTERVAL_MS } from './api-plaza.controller';

/**
 * API 广场对账调度（进程内定时器，与卡密商城/电商同形态）：
 * 每轮把 `PENDING` 流水拿上游 `task_id` 核对一次，settled 收敛、released 冲回、
 * 多次仍未知转 `UNKNOWN` 等人工。
 *
 * 没有这一步，「上游返回 pending / 502 但可能已扣费」的调用会永远悬着——
 * 用户看到一条说不清的扣分，平台也说不清这笔成本到底有没有发生。
 * 可用 API_PLAZA_RECONCILE_DISABLED=1 关闭、API_PLAZA_RECONCILE_SECONDS 调间隔。
 */
export class ApiPlazaScheduler {
  private readonly logger = new Logger(ApiPlazaScheduler.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(private readonly reconcile: ApiReconcileService) {}

  onModuleInit() {
    if (String(process.env.API_PLAZA_RECONCILE_DISABLED || '').trim() === '1') {
      this.logger.warn(
        'API 广场对账调度已禁用（API_PLAZA_RECONCILE_DISABLED=1）',
      );
      return;
    }
    this.timer = setInterval(() => void this.tick(), RECONCILE_INTERVAL_MS);
    void this.tick();
    this.logger.log(
      `API 广场对账已启动：每 ${Math.round(RECONCILE_INTERVAL_MS / 1000)}s 核对一次待核销流水`,
    );
  }

  private async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const result = await this.reconcile.runOnce();
      if (result.settled || result.refunded || result.unknown) {
        this.logger.log(
          `对账完成：核对 ${result.scanned} 条，收敛 ${result.settled} 条，冲回 ${result.refunded} 条，转人工 ${result.unknown} 条`,
        );
      }
    } catch (error) {
      // 对账失败不影响下一轮，也不能把进程带崩
      this.logger.warn(
        `API 广场对账失败：${error instanceof Error ? error.message : '未知错误'}`,
      );
    } finally {
      this.busy = false;
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
