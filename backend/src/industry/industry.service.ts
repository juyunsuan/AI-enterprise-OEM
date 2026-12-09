import type { IndustryOptionRow } from '@enterprise/contracts';
import { text } from '../common/api';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { PrismaService } from '../prisma/prisma.service';

type IndustryInput = {
  id?: number;
  name: string;
  sortOrder?: number;
  enabled?: boolean;
};

/**
 * 行业配置：平台管理员维护注册可选行业。
 * 注册页只读启用项；后台改名单不影响已注册用户（账号里存的是选择时的名称快照）。
 */
export class IndustryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<IndustryOptionRow[]> {
    const rows = await this.prisma.industryOption.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      sortOrder: row.sortOrder,
      enabled: row.enabled,
    }));
  }

  /** 注册页用：只返回启用项，按排序序号升序。 */
  async publicOptions() {
    return this.prisma.industryOption.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });
  }

  async save(input: IndustryInput) {
    const name = text(input.name).trim().slice(0, 64);
    if (!name) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写行业名称');
    }

    if (input.id) {
      const current = await this.prisma.industryOption.findUnique({
        where: { id: input.id },
      });
      if (!current) {
        throw new BusinessException(ErrorCode.NOT_FOUND, '行业不存在');
      }
      const duplicate = await this.prisma.industryOption.findFirst({
        where: { name, id: { not: current.id } },
        select: { id: true },
      });
      if (duplicate) {
        throw new BusinessException(ErrorCode.CONFLICT, '已有同名行业');
      }
      await this.prisma.industryOption.update({
        where: { id: current.id },
        data: {
          name,
          sortOrder: input.sortOrder ?? current.sortOrder,
          enabled: input.enabled ?? current.enabled,
        },
      });
      return { saved: true, id: current.id };
    }

    const duplicate = await this.prisma.industryOption.findFirst({
      where: { name },
      select: { id: true },
    });
    if (duplicate) {
      throw new BusinessException(ErrorCode.CONFLICT, '已有同名行业');
    }
    const max = await this.prisma.industryOption.aggregate({
      _max: { sortOrder: true },
    });
    try {
      const created = await this.prisma.industryOption.create({
        data: {
          name,
          sortOrder: input.sortOrder ?? (max._max.sortOrder ?? -1) + 1,
          enabled: input.enabled ?? true,
        },
      });
      return { saved: true, id: created.id };
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new BusinessException(ErrorCode.CONFLICT, '已有同名行业');
      }
      throw error;
    }
  }

  async remove(id: number) {
    const removed = await this.prisma.industryOption.deleteMany({
      where: { id },
    });
    if (!removed.count) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '行业不存在');
    }
    return { removed: true };
  }
}
