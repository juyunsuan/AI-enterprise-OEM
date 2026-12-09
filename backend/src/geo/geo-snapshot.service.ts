import type { PrismaService } from '../prisma/prisma.service';

const PLATFORMS = ['豆包', 'DeepSeek', '千问', '元宝'] as const;
const round = (value: number, digits = 3): number => {
  const base = 10 ** digits;
  return Math.round(value * base) / base;
};

/**
 * GEO 运营 · 月度指标快照：
 * 按“项目 × 平台”重算某月（默认上月）的投入/收录/提及率与渠道投放数，幂等 upsert。
 * 无样本也写 0 行，明确该月无数据，避免看板把“没采过”显示成 0% 下滑。
 */
export class GeoSnapshotService {
  constructor(private readonly prisma: PrismaService) {}

  async refresh(month?: string) {
    const target =
      month && /^\d{4}-\d{2}$/.test(month)
        ? month
        : (() => {
            const date = new Date();
            date.setMonth(date.getMonth() - 1);
            return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
          })();
    const from = new Date(`${target}-01T00:00:00+08:00`);
    const to = new Date(from);
    to.setMonth(to.getMonth() + 1);
    const projects = await this.prisma.geoProject.findMany({
      select: { id: true },
    });
    let rows = 0;
    for (const project of projects) {
      const batches = await this.prisma.geoBatch.findMany({
        where: {
          projectId: project.id,
          createdAt: { gte: from, lt: to },
          dataNature: 'real',
        },
        select: { id: true },
      });
      const observations = batches.length
        ? await this.prisma.geoObservation.findMany({
            where: { batchId: { in: batches.map((item) => item.id) } },
            select: { platform: true, brandMentioned: true },
          })
        : [];
      const taskIds = (
        await this.prisma.geoDeliveryTask.findMany({
          where: { projectId: project.id },
          select: { id: true },
        })
      ).map((item) => item.id);
      const deliveryCount = taskIds.length
        ? await this.prisma.geoDeliveryItem.count({
            where: {
              taskId: { in: taskIds },
              status: 'PUBLISHED',
              publishedAt: { gte: from, lt: to },
            },
          })
        : 0;
      for (const platform of PLATFORMS) {
        const own = observations.filter((item) => item.platform === platform);
        const total = own.length;
        const mentioned = own.filter(
          (item) => item.brandMentioned === 1,
        ).length;
        await this.prisma.geoMetricSnapshot.upsert({
          where: {
            projectId_month_platform: {
              projectId: project.id,
              month: target,
              platform,
            },
          },
          create: {
            projectId: project.id,
            month: target,
            platform,
            total,
            mentioned,
            mentionRate: total ? round(mentioned / total) : 0,
            deliveryCount,
          },
          update: {
            total,
            mentioned,
            mentionRate: total ? round(mentioned / total) : 0,
            deliveryCount,
          },
        });
        rows++;
      }
    }
    return { month: target, rows };
  }
}
