import type { RemoteBindDeviceKind } from '@enterprise/contracts';
import type { CurrentUser } from '../auth/current-user';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { RemoteBindService } from './remote-bind.service';

function deviceKind(value: unknown): RemoteBindDeviceKind {
  if (value === 'DESKTOP' || value === 'MOBILE') return value;
  throw new BusinessException(ErrorCode.BAD_REQUEST, '无效的设备类型');
}

export class RemoteBindController {
  constructor(private readonly bind: RemoteBindService) {}

  async createCode(user: CurrentUser, body: Record<string, unknown>) {
    const value = await this.bind.createCode(
      user,
      deviceKind(body.kind),
      typeof body.siteUrl === 'string' ? body.siteUrl : undefined,
    );
    return { code: value };
  }

  async devices(user: CurrentUser) {
    return { list: await this.bind.devices(user) };
  }

  async revokeDevice(user: CurrentUser, deviceId: string) {
    await this.bind.revoke(user, deviceId);
    return { status: 'revoked' as const };
  }
}
