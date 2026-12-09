import type { FeedbackSuggestionInput } from '@enterprise/contracts';
import type { CurrentUser } from '../auth/current-user';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import type { NotificationService } from '../notifications/notification.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ServiceDeskService } from '../service-desk/service-desk.service';

/** 平台管理员接收 AWBotDSH 建议的客服站点名；同名站点存在时直接复用。 */
const PLATFORM_SUGGESTION_SITE = '平台客服';

/**
 * AWBotDSH 提建议：落库留档后投递到平台管理员 AI 客服的访客会话。
 *
 * 复用 service-desk 的公开会话通道：AI 员工、知识库与转人工口径都留在基础模块，
 * 本业务域只负责把建议写进会话，不另建 AI 实体或客服类型。
 */
export class FeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly serviceDesk: ServiceDeskService,
    private readonly notifications: NotificationService,
  ) {}

  async suggest(user: CurrentUser, input: FeedbackSuggestionInput) {
    const module = input.module.trim().slice(0, 80);
    const content = input.content.trim().slice(0, 4000);
    const requestId = input.clientRequestId?.trim() || null;
    if (!module || !content) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请填写建议功能模块和建议内容',
      );
    }
    if (requestId) {
      const existing = await this.prisma.appSuggestion.findUnique({
        where: {
          userId_clientRequestId: {
            userId: user.userId,
            clientRequestId: requestId,
          },
        },
      });
      if (existing) return this.resultOf(existing);
    }

    const admin = await this.prisma.account.findFirst({
      where: { role: 'PLATFORM_ADMIN', status: 'ACTIVE' },
      orderBy: { id: 'asc' },
      select: { id: true, username: true },
    });
    if (!admin) {
      throw new BusinessException(
        ErrorCode.INTERNAL_ERROR,
        '平台还没有可接收建议的管理员账号',
      );
    }

    let row: { id: number };
    try {
      row = await this.prisma.appSuggestion.create({
        data: {
          userId: user.userId,
          username: user.username.slice(0, 64),
          module,
          content,
          clientRequestId: requestId,
        },
      });
    } catch (error) {
      // 并发重试撞上幂等键时返回已有记录，不把用户的重试当成失败。
      if (requestId) {
        const existing = await this.prisma.appSuggestion.findUnique({
          where: {
            userId_clientRequestId: {
              userId: user.userId,
              clientRequestId: requestId,
            },
          },
        });
        if (existing) return this.resultOf(existing);
      }
      throw error;
    }

    try {
      const site =
        (await this.prisma.serviceDeskSite.findFirst({
          where: { ownerUserId: String(admin.id), enabled: true },
          orderBy: { id: 'asc' },
          select: { siteKey: true },
        })) ??
        (await this.serviceDesk.ensureSite(
          String(admin.id),
          PLATFORM_SUGGESTION_SITE,
        ));
      const session = await this.serviceDesk.openSession({
        siteKey: site.siteKey,
        nickname: `${user.username || 'AWBotDSH 用户'} · AWBotDSH`,
        contact: user.username || `user:${user.userId}`,
        sourceUrl: 'awbotdsh://suggestion',
      });
      const body = [
        '【AWBotDSH 建议】',
        `建议功能模块：${module}`,
        `建议内容：${content}`,
        `提交账号：${user.username || user.userId}`,
      ].join('\n');
      await this.serviceDesk.openSend(session.token, session.conversationId, {
        content: body,
        contentType: 'text',
        ...(requestId ? { clientMsgId: requestId } : {}),
      });
      await this.prisma.appSuggestion.update({
        where: { id: row.id },
        data: {
          deskConversationId: session.conversationId,
          syncStatus: 'SYNCED',
          syncError: '',
        },
      });
      return {
        id: row.id,
        synced: true,
        conversationId: session.conversationId,
        message: '建议已同步到平台 AI 客服',
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await this.prisma.appSuggestion
        .update({
          where: { id: row.id },
          data: { syncStatus: 'FAILED', syncError: reason.slice(0, 500) },
        })
        .catch(() => undefined);
      // 投递失败不丢建议：给管理员补一条站内通知作为兜底。
      await this.notifications
        .notify(String(admin.id), {
          category: 'platform',
          title: '收到一条 AWBotDSH 建议',
          body: `${module}：${content.slice(0, 120)}`,
          link: '/service-desk',
        })
        .catch(() => undefined);
      return {
        id: row.id,
        synced: false,
        conversationId: null,
        message: '建议已提交；AI 客服暂不可用，已转站内通知提醒管理员',
      };
    }
  }

  private resultOf(row: {
    id: number;
    deskConversationId: number;
    syncStatus: string;
  }) {
    const synced = row.syncStatus === 'SYNCED' && row.deskConversationId > 0;
    return {
      id: row.id,
      synced,
      conversationId: synced ? row.deskConversationId : null,
      message: synced ? '建议已同步到平台 AI 客服' : '建议已提交',
    };
  }
}
