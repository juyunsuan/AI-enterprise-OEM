import type { AccessSurface } from '@enterprise/contracts';
import type { CurrentUser } from '../auth/current-user';
import { AccessSetupService } from './access-setup.service';
import { PointsService } from './points.service';

export class PointsAccessController {
  constructor(
    private readonly accessSetup: AccessSetupService,
    private readonly points: PointsService,
  ) {}

  status(user: CurrentUser, token: string, surface: AccessSurface = 'USER') {
    return this.accessSetup.status(user, token, surface);
  }

  capabilities(user: CurrentUser) {
    return this.accessSetup.capabilities(user);
  }

  list(
    user: CurrentUser,
    query: {
      page: number;
      pageSize: number;
      direction: 'OUTGOING' | 'INCOMING' | 'ALL';
    },
  ) {
    return this.points.listDelegations(user.userId, query);
  }

  create(
    user: CurrentUser,
    body: {
      identifier: string;
      amount: number;
      expiresAt?: string | null;
      note?: string;
    },
  ) {
    return this.points.createDelegation(user.userId, body);
  }

  revoke(user: CurrentUser, id: string) {
    return this.points.revokeDelegation(user.userId, Number(id));
  }
}
