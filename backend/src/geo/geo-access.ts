import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import type { CurrentUser } from '../auth/current-user';
import type { IdentityService } from '../identity/identity.service';
import type { PrismaService } from '../prisma/prisma.service';

/** GEO 数据可见性：品牌方当事人、承办人、所属企业成员；平台管理员全量。 */
export async function geoScope(identity: IdentityService, user: CurrentUser) {
  if (identity.isPlatformAdmin(user)) return {};
  const enterprises = await identity.myEnterprises(user.userId);
  return {
    OR: [
      { ownerUserId: user.userId },
      { enterpriseUserId: user.userId },
      { enterpriseId: { in: enterprises.map((item) => item.id) } },
    ],
  };
}

/** 读取并校验 GEO 项目归属；不满足时抛 404 / 403，不泄露他人项目是否存在。 */
export async function requireGeoProject(
  prisma: PrismaService,
  identity: IdentityService,
  user: CurrentUser,
  id: number,
) {
  const project = await prisma.geoProject.findUnique({ where: { id } });
  if (!project)
    throw new BusinessException(ErrorCode.NOT_FOUND, 'GEO 项目不存在');
  if (identity.isPlatformAdmin(user)) return project;
  if (
    project.ownerUserId === user.userId ||
    (project.enterpriseUserId && project.enterpriseUserId === user.userId)
  ) {
    return project;
  }
  const enterprises = await identity.myEnterprises(user.userId);
  if (
    project.enterpriseId &&
    enterprises.some((item) => item.id === project.enterpriseId)
  ) {
    return project;
  }
  throw new BusinessException(
    ErrorCode.FORBIDDEN,
    '数据仅对品牌方当事人与承办人可见',
  );
}
