import type { CurrentUser } from '../auth/current-user';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { assertAiAllowed } from '../ai/ai-guard.service';
import { meterChatCall } from '../ai/ai-gateway';
import { geoChat } from './geo-llm.client';
import { requireGeoProject } from './geo-access';
import { GEO_PROVIDERS, GeoSettingsService } from './geo-settings.service';
import type { IdentityService } from '../identity/identity.service';
import type { PrismaService } from '../prisma/prisma.service';

type Json = Record<string, unknown>;

const text = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return `${value}`;
  }
  return '';
};
const asArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => String(item)) : [];
const iso = (value: Date | null | undefined): string | null =>
  value ? value.toISOString() : null;

function extractJson(raw: string): Json | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(body.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Json) : null;
  } catch {
    return null;
  }
}

const CHANNEL_NAMES: Record<string, string> = {
  weibo: '微博',
  xiaohongshu: '小红书',
  douyin: '抖音',
  zhihu: '知乎',
  toutiao: '今日头条',
  kuaishou: '快手',
  weixin_channels: '微信视频号',
  zsxq: '知识星球',
  weixin: '微信公众号',
  baijiahao: '百家号',
  bilibili: 'B站专栏',
  jianshu: '简书',
  douban: '豆瓣笔记',
};

/**
 * GEO 运营 · 投放与看板：
 * 渠道账户登记、投放任务（问题 + 知识库 + 渠道）、内容生成、看板聚合与 AI 诊断。
 * 发布为半自动：内容生成后按渠道建投放项，由用户在已登录的渠道页面发布并回填链接。
 */
export class GeoDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
    private readonly settings: GeoSettingsService,
  ) {}

  private requireProject(user: CurrentUser, id: number) {
    return requireGeoProject(this.prisma, this.identity, user, id);
  }

  private async resolveModel(userId: string) {
    const platforms = await this.settings.availablePlatforms(userId);
    const spec =
      GEO_PROVIDERS.find(
        (item) => item.platform === '豆包' && platforms.includes(item.platform),
      ) || GEO_PROVIDERS.find((item) => platforms.includes(item.platform));
    if (!spec) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '未配置可用的 AI 模型：请先在「营销工具 → GEO → 采集平台 Key」配置豆包等平台的 API Key 与模型',
      );
    }
    const resolved = await this.settings.resolve(userId, spec.code);
    if (!resolved.apiKey || !resolved.model) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `${spec.label} 缺少 API Key 或模型`,
      );
    }
    return { ...resolved, spec: resolved.spec };
  }

  private async chat(userId: string, prompt: string, maxTokens = 2400) {
    const model = await this.resolveModel(userId);
    await assertAiAllowed(userId);
    const result = await geoChat({
      baseUrl: model.baseUrl,
      apiKey: model.apiKey,
      model: model.model,
      api: model.spec.api,
      prompt,
      maxTokens,
      timeoutMs: 180000,
      platform: model.spec.code,
    });
    await meterChatCall(userId, result, {
      module: 'geo',
      operation: 'generate',
      model: model.model,
    });
    return { reply: result.reply, model: model.model };
  }

  async channelAccounts(user: CurrentUser) {
    const rows = await this.prisma.geoChannelAccount.findMany({
      where: {
        OR: [{ ownerUserId: user.userId }, { enterpriseUserId: user.userId }],
        status: { not: 'UNBOUND' },
      },
      orderBy: { id: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      channelCode: row.channelCode,
      channelName: CHANNEL_NAMES[row.channelCode] || row.channelCode,
      accountName: row.accountName,
      accountHandle: row.accountHandle,
      status: row.status,
      boundAt: iso(row.boundAt),
      lastVerifiedAt: iso(row.lastVerifiedAt),
      note: row.note,
    }));
  }

  async bindChannelAccount(user: CurrentUser, body: Json) {
    const channelCode = text(body.channelCode).trim();
    const accountName = text(body.accountName).trim();
    if (!channelCode)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请选择渠道');
    if (!accountName)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写渠道账号名称');
    const id = Number(body.id || 0);
    const data = {
      ownerUserId: user.userId,
      channelCode,
      accountName,
      accountHandle: text(body.accountHandle).trim(),
      note: text(body.note).trim(),
      status: 'BOUND',
      boundAt: new Date(),
      lastVerifiedAt: new Date(),
      updatedAt: new Date(),
    };
    const saved = id
      ? await this.prisma.geoChannelAccount.update({ where: { id }, data })
      : await this.prisma.geoChannelAccount.create({ data });
    return {
      id: saved.id,
      channelCode: saved.channelCode,
      channelName: CHANNEL_NAMES[saved.channelCode] || saved.channelCode,
      accountName: saved.accountName,
      accountHandle: saved.accountHandle,
      status: saved.status,
      boundAt: iso(saved.boundAt),
      lastVerifiedAt: iso(saved.lastVerifiedAt),
      note: saved.note,
    };
  }

  async unbindChannelAccount(user: CurrentUser, id: number) {
    const row = await this.prisma.geoChannelAccount.findUnique({
      where: { id },
    });
    if (!row)
      throw new BusinessException(ErrorCode.NOT_FOUND, '渠道账户不存在');
    if (
      row.ownerUserId !== user.userId &&
      row.enterpriseUserId !== user.userId
    ) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        '只能解绑自己的渠道账户',
      );
    }
    await this.prisma.geoChannelAccount.update({
      where: { id },
      data: { status: 'UNBOUND', updatedAt: new Date() },
    });
    return { id };
  }

  private async questionText(questionId: number): Promise<string> {
    if (!questionId) return '';
    const row = await this.prisma.geoQuestion.findUnique({
      where: { id: questionId },
    });
    return row?.text || '';
  }

  private async latestScan(taskId: number) {
    return this.prisma.geoTaskScan.findFirst({
      where: { taskId },
      orderBy: { id: 'desc' },
    });
  }

  private async taskView(row: {
    id: number;
    projectId: number;
    questionId: number;
    libraryId: number;
    name: string;
    channelCodes: unknown;
    enterpriseKbId: number;
    productKbId: number;
    contentId: number;
    scheduleType: string;
    repeatRule: unknown;
    status: string;
    nextRunAt: Date | null;
    lastRunAt: Date | null;
    budgetLimit: number;
    budgetUsed: number;
    autoApprove: number;
    note: string;
  }) {
    const scan = await this.latestScan(row.id);
    return {
      id: row.id,
      projectId: row.projectId,
      questionId: row.questionId,
      questionText: await this.questionText(row.questionId),
      libraryId: row.libraryId,
      name: row.name,
      channelCodes: asArray(row.channelCodes),
      enterpriseKbId: row.enterpriseKbId,
      productKbId: row.productKbId,
      contentId: row.contentId,
      scheduleType: row.scheduleType,
      repeatRule:
        row.repeatRule && typeof row.repeatRule === 'object'
          ? row.repeatRule
          : {},
      status: row.status,
      nextRunAt: iso(row.nextRunAt),
      lastRunAt: iso(row.lastRunAt),
      budgetLimit: row.budgetLimit,
      budgetUsed: row.budgetUsed,
      autoApprove: row.autoApprove,
      note: row.note,
      latestScan: scan
        ? {
            id: scan.id,
            mentionRate: scan.mentionRate,
            sampleCount: scan.sampleCount,
            includedCount: scan.includedCount,
            scannedAt: iso(scan.finishedAt || scan.createdAt),
          }
        : null,
    };
  }

  async deliveryTasks(user: CurrentUser, projectId: number) {
    await this.requireProject(user, projectId);
    const rows = await this.prisma.geoDeliveryTask.findMany({
      where: { projectId },
      orderBy: { id: 'desc' },
    });
    return Promise.all(rows.map((row) => this.taskView(row)));
  }

  private nextRunAt(scheduleType: string, repeatRule: Json): Date | null {
    if (scheduleType === 'ONCE') return null;
    const hour = Math.max(0, Math.min(23, Number(repeatRule.hour ?? 9)));
    const next = new Date();
    next.setHours(hour, 0, 0, 0);
    if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
    return next;
  }

  async saveDeliveryTask(user: CurrentUser, body: Json) {
    const projectId = Number(body.projectId || 0);
    await this.requireProject(user, projectId);
    const name = text(body.name).trim();
    if (!name)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写任务名称');
    const questionId = Number(body.questionId || 0);
    if (questionId) {
      const question = await this.prisma.geoQuestion.findUnique({
        where: { id: questionId },
      });
      if (!question || question.projectId !== projectId) {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '问题不属于当前项目',
        );
      }
    }
    const channelCodes = asArray(body.channelCodes).filter(Boolean);
    if (!channelCodes.length)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请至少选择一个投放渠道',
      );
    const enterpriseKbId = Number(body.enterpriseKbId || 0);
    if (enterpriseKbId) {
      const kb = await this.prisma.geoKnowledgeBase.findUnique({
        where: { id: enterpriseKbId },
      });
      if (!kb || kb.projectId !== projectId || kb.kind !== 'ENTERPRISE') {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '请选择本项目的企业知识库',
        );
      }
    }
    const productKbId = Number(body.productKbId || 0);
    if (productKbId) {
      const kb = await this.prisma.geoKnowledgeBase.findUnique({
        where: { id: productKbId },
      });
      if (!kb || kb.projectId !== projectId || kb.kind !== 'PRODUCT') {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '产品知识库建议至多选择一个，且必须属于当前项目',
        );
      }
    }
    const scheduleType = ['ONCE', 'DAILY', 'WEEKLY'].includes(
      text(body.scheduleType),
    )
      ? text(body.scheduleType)
      : 'ONCE';
    const repeatRule = (
      body.repeatRule && typeof body.repeatRule === 'object'
        ? body.repeatRule
        : {}
    ) as Json;
    const id = Number(body.id || 0);
    const existing = id
      ? await this.prisma.geoDeliveryTask.findUnique({ where: { id } })
      : null;
    if (id && !existing)
      throw new BusinessException(ErrorCode.NOT_FOUND, '投放任务不存在');
    if (existing) await this.requireProject(user, existing.projectId);
    const data = {
      projectId,
      questionId,
      libraryId: Number(body.libraryId || 0),
      name,
      channelCodes: channelCodes as never,
      enterpriseKbId,
      productKbId,
      scheduleType,
      repeatRule: repeatRule as never,
      nextRunAt: this.nextRunAt(scheduleType, repeatRule),
      budgetLimit: Math.max(0, Number(body.budgetLimit || 0)),
      autoApprove: body.autoApprove === true ? 1 : 0,
      note: text(body.note).trim(),
      status:
        existing?.status || (scheduleType === 'ONCE' ? 'DRAFT' : 'SCHEDULED'),
      updatedAt: new Date(),
    };
    const saved = existing
      ? await this.prisma.geoDeliveryTask.update({ where: { id }, data })
      : await this.prisma.geoDeliveryTask.create({
          data: { ...data, createdBy: user.userId },
        });
    return this.taskView(saved);
  }

  async removeDeliveryTask(user: CurrentUser, id: number) {
    const row = await this.prisma.geoDeliveryTask.findUnique({ where: { id } });
    if (!row)
      throw new BusinessException(ErrorCode.NOT_FOUND, '投放任务不存在');
    await this.requireProject(user, row.projectId);
    await this.prisma.geoDeliveryTask.delete({ where: { id } });
    return { id };
  }

  async setTaskStatus(user: CurrentUser, id: number, body: Json) {
    const row = await this.prisma.geoDeliveryTask.findUnique({ where: { id } });
    if (!row)
      throw new BusinessException(ErrorCode.NOT_FOUND, '投放任务不存在');
    await this.requireProject(user, row.projectId);
    const status = text(body.status);
    if (!['ACTIVE', 'PAUSED', 'DONE'].includes(status)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '不支持的任务状态');
    }
    const saved = await this.prisma.geoDeliveryTask.update({
      where: { id },
      data: {
        status,
        nextRunAt:
          status === 'ACTIVE'
            ? row.nextRunAt ||
              this.nextRunAt(row.scheduleType, (row.repeatRule || {}) as Json)
            : null,
        updatedAt: new Date(),
      },
    });
    return this.taskView(saved);
  }

  /** 组装生成上下文：企业知识库正文 + 产品 SKU 结构化资料，截断避免超长。 */
  private async contentContext(
    enterpriseKbId: number,
    productKbId: number,
  ): Promise<string> {
    const parts: string[] = [];
    if (enterpriseKbId) {
      const kb = await this.prisma.geoKnowledgeBase.findUnique({
        where: { id: enterpriseKbId },
      });
      if (kb) {
        parts.push(`【企业知识库：${kb.name}】\n${kb.content}`);
        const attachments = Array.isArray(kb.attachments) ? kb.attachments : [];
        if (attachments.length) {
          parts.push(
            `【企业附件】${attachments
              .map((item) => text((item as Json)?.name))
              .filter(Boolean)
              .join('、')}`,
          );
        }
      }
    }
    if (productKbId) {
      const kb = await this.prisma.geoKnowledgeBase.findUnique({
        where: { id: productKbId },
      });
      const products = await this.prisma.geoProductProfile.findMany({
        where: { knowledgeBaseId: productKbId, status: 'ACTIVE' },
        orderBy: { id: 'asc' },
        take: 20,
      });
      if (kb) parts.push(`【产品知识库：${kb.name}】\n${kb.content}`);
      for (const row of products) {
        parts.push(
          [
            `产品：${row.skuName}`,
            row.category ? `品类：${row.category}` : '',
            row.spec ? `规格：${row.spec}` : '',
            row.rawMaterial ? `原料：${row.rawMaterial}` : '',
            row.process ? `工艺：${row.process}` : '',
            row.flavor ? `风味：${row.flavor}` : '',
            row.brewing ? `冲泡：${row.brewing}` : '',
            row.storage ? `储存：${row.storage}` : '',
            row.positioning ? `定位：${row.positioning}` : '',
            row.sellingPoints ? `卖点：${row.sellingPoints}` : '',
            row.priceRange ? `价格区间：${row.priceRange}` : '',
            row.service ? `服务：${row.service}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        );
      }
    }
    return parts.join('\n\n').slice(0, 14000);
  }

  /**
   * 立即执行一次投放：校验渠道账户与预算 → 生成内容 → 建渠道投放项（半自动发布）。
   * 不伪造发布成功；未绑定账户在生成前就拒绝，避免白烧模型费用。
   */
  async runTask(user: CurrentUser, id: number) {
    const task = await this.prisma.geoDeliveryTask.findUnique({
      where: { id },
    });
    if (!task)
      throw new BusinessException(ErrorCode.NOT_FOUND, '投放任务不存在');
    const project = await this.requireProject(user, task.projectId);
    if (task.budgetLimit > 0 && task.budgetUsed >= task.budgetLimit) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '任务预算已用完，请调整预算或新建任务',
      );
    }
    const channels = asArray(task.channelCodes);
    if (!channels.length)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '任务未选择投放渠道');
    const accounts = await this.prisma.geoChannelAccount.findMany({
      where: {
        ownerUserId: user.userId,
        channelCode: { in: channels },
        status: 'BOUND',
      },
    });
    const missing = channels.filter(
      (code) => !accounts.some((item) => item.channelCode === code),
    );
    if (missing.length) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `渠道未绑定账户：${missing.map((code) => CHANNEL_NAMES[code] || code).join('、')}，请先在任务里绑定`,
      );
    }
    const question = task.questionId
      ? await this.prisma.geoQuestion.findUnique({
          where: { id: task.questionId },
        })
      : null;
    if (!question)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '任务未关联有效问题');
    const context = await this.contentContext(
      task.enterpriseKbId,
      task.productKbId,
    );
    const prompt = [
      '你是 GEO（生成式引擎优化）内容编辑。请围绕下面的问题写一篇可被 AI 回答引用的中文内容。',
      `品牌：${project.brand}${project.industry ? `（行业：${project.industry}）` : ''}`,
      `目标问题：${question.text}`,
      context
        ? `可用资料（只能据此写，不得编造）：\n${context}`
        : '可用资料：无，请只写通用方法论，不要编造品牌事实。',
      '要求：',
      '1. 标题具体，不要标题党；开头直接回答目标问题。',
      '2. 用清晰小标题、清单或对比表，便于 AI 抽取。',
      '3. 只写资料支持的事实；资料没有的资质、价格、功效一律不写。',
      '4. 引用资料时在文末列出来源名称。',
      '只输出 JSON：{"title":"","summary":"","body":"Markdown 正文","citations":[{"title":"","quote":""}]}',
    ].join('\n');
    const { reply, model } = await this.chat(user.userId, prompt, 4000);
    const parsed = extractJson(reply);
    if (!parsed || !text(parsed.body).trim()) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'AI 未返回可用内容，请重试',
      );
    }
    const content = await this.prisma.geoContent.create({
      data: {
        projectId: task.projectId,
        taskId: task.id,
        questionId: task.questionId,
        title: text(parsed.title).trim() || question.text.slice(0, 100),
        summary: text(parsed.summary).trim(),
        body: text(parsed.body),
        html: '',
        citations: (Array.isArray(parsed.citations)
          ? parsed.citations
          : []) as never,
        model,
        promptVersion: 'geo-content-v1',
        status: task.autoApprove ? 'APPROVED' : 'REVIEW',
        createdBy: user.userId,
      },
    });
    const run = await this.prisma.geoDeliveryRun.create({
      data: {
        taskId: task.id,
        scheduledAt: new Date(),
        status: 'RUNNING',
        contentId: content.id,
        startedAt: new Date(),
        estimatedCost: 0,
      },
    });
    for (const code of channels) {
      const account = accounts.find((item) => item.channelCode === code);
      await this.prisma.geoDeliveryItem.create({
        data: {
          runId: run.id,
          taskId: task.id,
          channelCode: code,
          accountId: account?.id || 0,
          status: 'MANUAL',
          error: '',
        },
      });
    }
    await this.prisma.geoDeliveryRun.update({
      where: { id: run.id },
      data: { status: 'DONE', finishedAt: new Date() },
    });
    const saved = await this.prisma.geoDeliveryTask.update({
      where: { id: task.id },
      data: {
        contentId: content.id,
        lastRunAt: new Date(),
        status:
          task.scheduleType === 'ONCE'
            ? 'DONE'
            : task.status === 'PAUSED'
              ? 'PAUSED'
              : 'ACTIVE',
        nextRunAt:
          task.scheduleType === 'ONCE'
            ? null
            : this.nextRunAt(
                task.scheduleType,
                (task.repeatRule || {}) as Json,
              ),
        updatedAt: new Date(),
      },
    });
    return this.taskView(saved);
  }

  async taskDetail(user: CurrentUser, id: number) {
    const task = await this.prisma.geoDeliveryTask.findUnique({
      where: { id },
    });
    if (!task)
      throw new BusinessException(ErrorCode.NOT_FOUND, '投放任务不存在');
    await this.requireProject(user, task.projectId);
    const view = await this.taskView(task);
    const scan = await this.latestScan(id);
    const samples = scan
      ? await this.prisma.geoTaskScanSample.findMany({
          where: { scanId: scan.id },
          orderBy: { id: 'asc' },
        })
      : [];
    const diagnosis = await this.prisma.geoDiagnosis.findFirst({
      where: { scope: 'TASK_36H', taskId: id },
      orderBy: { id: 'desc' },
    });
    return {
      task: view,
      latestScan: scan
        ? {
            id: scan.id,
            taskId: scan.taskId,
            scheduledAt: iso(scan.scheduledAt),
            status: scan.status,
            sampleCount: scan.sampleCount,
            includedCount: scan.includedCount,
            mentionRate: scan.mentionRate,
            cost: scan.cost,
            error: scan.error,
            samples: samples.map((row) => ({
              platform: row.platform,
              included: row.included,
              excerpt: row.excerpt,
              citationGenre: row.citationGenre,
              citationDomains: row.citationDomains,
              modelVersion: row.modelVersion,
            })),
          }
        : null,
      diagnosis: diagnosis
        ? {
            id: diagnosis.id,
            scope: diagnosis.scope,
            projectId: diagnosis.projectId,
            taskId: diagnosis.taskId,
            periodKey: diagnosis.periodKey,
            status: diagnosis.status,
            model: diagnosis.model,
            summary: diagnosis.summary,
            suggestions: (Array.isArray(diagnosis.suggestions)
              ? diagnosis.suggestions
              : []) as Json[],
            evidence: (diagnosis.evidence &&
            typeof diagnosis.evidence === 'object'
              ? diagnosis.evidence
              : {}) as Json,
            createdAt: iso(diagnosis.createdAt),
          }
        : null,
    };
  }

  /** 标记渠道投放项：人工发布后回填链接，或记录失败原因。 */
  async markDeliveryItem(user: CurrentUser, id: number, body: Json) {
    const item = await this.prisma.geoDeliveryItem.findUnique({
      where: { id },
    });
    if (!item) throw new BusinessException(ErrorCode.NOT_FOUND, '投放项不存在');
    const task = await this.prisma.geoDeliveryTask.findUnique({
      where: { id: item.taskId },
    });
    if (!task)
      throw new BusinessException(ErrorCode.NOT_FOUND, '投放任务不存在');
    await this.requireProject(user, task.projectId);
    const status = text(body.status) === 'PUBLISHED' ? 'PUBLISHED' : 'FAILED';
    const saved = await this.prisma.geoDeliveryItem.update({
      where: { id },
      data: {
        status,
        externalUrl: text(body.externalUrl).trim().slice(0, 1000),
        error: text(body.error).trim().slice(0, 500),
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
        updatedAt: new Date(),
      },
    });
    return {
      id: saved.id,
      status: saved.status,
      externalUrl: saved.externalUrl,
    };
  }
}
