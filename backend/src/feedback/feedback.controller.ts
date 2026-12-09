import type { FeedbackSuggestionInput } from '@enterprise/contracts';
import type { CurrentUser } from '../auth/current-user';
import { FeedbackService } from './feedback.service';

/** AWBotDSH 提建议入口：任意登录账号可提交，后台自动投递到管理员 AI 客服。 */
export class FeedbackController {
  constructor(private readonly service: FeedbackService) {}

  async suggest(user: CurrentUser, body: FeedbackSuggestionInput) {
    return this.service.suggest(user, body);
  }
}
