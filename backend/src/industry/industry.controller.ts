import { text } from '../common/api';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import type { CurrentUser } from '../auth/current-user';
import { IndustryService } from './industry.service';

/** 行业配置：仅平台管理员可读写。 */
export class IndustryController {
  constructor(private readonly service: IndustryService) {}

  async list(user: CurrentUser) {
    this.requireAdmin(user);
    return this.service.list();
  }

  async save(user: CurrentUser, body: Record<string, unknown>) {
    this.requireAdmin(user);
    return this.service.save({
      id: body.id === undefined ? undefined : Number(body.id),
      name: text(body.name),
      sortOrder:
        body.sortOrder === undefined ? undefined : Number(body.sortOrder),
      enabled: body.enabled === undefined ? undefined : body.enabled === true,
    });
  }

  async remove(user: CurrentUser, id: string) {
    this.requireAdmin(user);
    return this.service.remove(Number(id));
  }

  private requireAdmin(user: CurrentUser) {
    if (!user.isAdmin()) {
      throw new BusinessException(ErrorCode.FORBIDDEN, '需要平台管理员');
    }
  }
}
