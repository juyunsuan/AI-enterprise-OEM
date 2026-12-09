import {
  DEFAULT_CONTACT_PAGE,
  sanitizeRichTextHtml,
  type ContactPage,
} from '@enterprise/contracts';
import { PrismaService } from '../prisma/prisma.service';

const HTML_MAX = 200_000;

/**
 * 「联系我们」公开页（system_settings 单键 JSON）：
 * 管理员在后台用富文本编辑，保存与下发两侧都按白名单清洗，允许图片。
 */
export class ContactPageService {
  static readonly KEY = 'contact_page';

  constructor(private readonly prisma: PrismaService) {}

  async view(): Promise<ContactPage> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: ContactPageService.KEY },
    });
    if (!row?.value) return DEFAULT_CONTACT_PAGE;
    try {
      return this.normalize(JSON.parse(row.value));
    } catch {
      return DEFAULT_CONTACT_PAGE;
    }
  }

  async save(input: { title?: unknown; html?: unknown }): Promise<ContactPage> {
    const next = this.normalize({
      title: input.title,
      html: input.html,
      updatedAt: new Date().toISOString(),
    });
    await this.prisma.systemSetting.upsert({
      where: { key: ContactPageService.KEY },
      create: { key: ContactPageService.KEY, value: JSON.stringify(next) },
      update: { value: JSON.stringify(next) },
    });
    return next;
  }

  private normalize(raw: unknown): ContactPage {
    const input =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    const title =
      typeof input.title === 'string' && input.title.trim()
        ? input.title.trim().slice(0, 120)
        : DEFAULT_CONTACT_PAGE.title;
    const html =
      typeof input.html === 'string'
        ? sanitizeRichTextHtml(input.html.slice(0, HTML_MAX))
        : DEFAULT_CONTACT_PAGE.html;
    return {
      title,
      html,
      updatedAt:
        typeof input.updatedAt === 'string' ? input.updatedAt.slice(0, 40) : '',
    };
  }
}
