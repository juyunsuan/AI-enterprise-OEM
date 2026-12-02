import type { RemoteBindDeviceKind } from '@enterprise/contracts';
import type { CurrentUser } from '../auth/current-user';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { ok } from '../common/api';
import { RemoteBindService } from './remote-bind.service';

function deviceKind(value: unknown): RemoteBindDeviceKind {
  if (value === 'DESKTOP' || value === 'MOBILE') return value;
  throw new BusinessException(ErrorCode.BAD_REQUEST, '无效的设备类型');
}

export class RemoteBindController {
  constructor(private readonly bind: RemoteBindService) {}

  async createCode(user: CurrentUser, body: Record<string, unknown>) {
    return ok(await this.bind.createCode(user, deviceKind(body.kind)));
  }

  async devices(user: CurrentUser) {
    return ok({ list: await this.bind.devices(user) });
  }

  async revokeDevice(user: CurrentUser, deviceId: string) {
    await this.bind.revoke(user, deviceId);
    return ok({ status: 'revoked' as const });
  }
}
