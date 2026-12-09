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
const asJsonArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

/** 从模型输出里抠出 JSON（容忍代码块与前后解释）。 */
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

const iso = (value: Date | null | undefined): string | null =>
  value ? value.toISOString() : null;

/**
 * GEO 运营 · 知识库与问题库：
 * 企业/产品知识库（附件只存资产引用）、产品 SKU 结构化资料、多问题库与 AI 蒸馏。
 * 所有读写先经项目归属校验；AI 调用只用当前账号已配置的平台渠道。
 */
export class GeoKnowledgeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
    private readonly settings: GeoSettingsService,
  ) {}

  private async requireProject(user: CurrentUser, id: number) {
    return requireGeoProject(this.prisma, this.identity, user, id);
  }

  /** 当前账号可用的生成渠道：优先豆包，其次任一已配置平台。 */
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

  private knowledgeView(row: {
    id: number;
    projectId: number;
    kind: string;
    name: string;
    description: string;
    content: string;
    attachments: unknown;
    kbSpaceId: number;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      projectId: row.projectId,
      kind: row.kind,
      name: row.name,
      description: row.description,
      content: row.content,
      attachments: asJsonArray(row.attachments),
      kbSpaceId: row.kbSpaceId,
      status: row.status,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    };
  }

  async knowledgeBases(user: CurrentUser, projectId: number) {
    await this.requireProject(user, projectId);
    const rows = await this.prisma.geoKnowledgeBase.findMany({
      where: { projectId, status: 'ACTIVE' },
      orderBy: [{ kind: 'asc' }, { id: 'desc' }],
    });
    return rows.map((row) => this.knowledgeView(row));
  }

  async saveKnowledgeBase(user: CurrentUser, body: Json) {
    const projectId = Number(body.projectId || 0);
    await this.requireProject(user, projectId);
    const kind = text(body.kind) === 'PRODUCT' ? 'PRODUCT' : 'ENTERPRISE';
    const id = Number(body.id || 0);
    const data = {
      projectId,
      kind,
      name: text(body.name).trim(),
      description: text(body.description).trim(),
      content: text(body.content),
      attachments: asJsonArray(body.attachments) as never,
      kbSpaceId: Number(body.kbSpaceId || 0),
      updatedAt: new Date(),
    };
    if (!data.name)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写知识库名称');
    if (id) {
      const row = await this.prisma.geoKnowledgeBase.findUnique({
        where: { id },
      });
      if (!row)
        throw new BusinessException(ErrorCode.NOT_FOUND, '知识库不存在');
      await this.requireProject(user, row.projectId);
      const saved = await this.prisma.geoKnowledgeBase.update({
        where: { id },
        data,
      });
      return this.knowledgeView(saved);
    }
    const saved = await this.prisma.geoKnowledgeBase.create({
      data: { ...data, createdBy: user.userId },
    });
    return this.knowledgeView(saved);
  }

  /** 附件登记：只存数字资产引用（id/名称/mime/直链），字节在资产库，不在本表。 */
  async uploadKnowledgeAsset(user: CurrentUser, body: Json) {
    const knowledgeBaseId = Number(body.knowledgeBaseId || 0);
    const kb = await this.prisma.geoKnowledgeBase.findUnique({
      where: { id: knowledgeBaseId },
    });
    if (!kb) throw new BusinessException(ErrorCode.NOT_FOUND, '知识库不存在');
    await this.requireProject(user, kb.projectId);
    const attachment = {
      assetId: Number(body.assetId || 0),
      name: text(body.name).slice(0, 200),
      mime: text(body.mime).slice(0, 120),
      url: text(body.url).slice(0, 1000),
    };
    if (!attachment.name)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '附件缺少文件名');
    const current = asJsonArray(kb.attachments);
    const saved = await this.prisma.geoKnowledgeBase.update({
      where: { id: knowledgeBaseId },
      data: {
        attachments: [...current, attachment] as never,
        updatedAt: new Date(),
      },
    });
    return this.knowledgeView(saved);
  }

  async removeKnowledgeBase(user: CurrentUser, id: number) {
    const row = await this.prisma.geoKnowledgeBase.findUnique({
      where: { id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '知识库不存在');
    await this.requireProject(user, row.projectId);
    const products = await this.prisma.geoProductProfile.count({
      where: { knowledgeBaseId: id },
    });
    if (products) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `该知识库下还有 ${products} 个产品，请先删除产品`,
      );
    }
    await this.prisma.geoKnowledgeBase.delete({ where: { id } });
    return { id };
  }

  private productView(row: {
    id: number;
    projectId: number;
    knowledgeBaseId: number;
    skuName: string;
    category: string;
    spec: string;
    rawMaterial: string;
    process: string;
    flavor: string;
    brewing: string;
    storage: string;
    positioning: string;
    sellingPoints: string;
    priceRange: string;
    service: string;
    images: unknown;
    extra: unknown;
    status: string;
  }) {
    return {
      id: row.id,
      projectId: row.projectId,
      knowledgeBaseId: row.knowledgeBaseId,
      skuName: row.skuName,
      category: row.category,
      spec: row.spec,
      rawMaterial: row.rawMaterial,
      process: row.process,
      flavor: row.flavor,
      brewing: row.brewing,
      storage: row.storage,
      positioning: row.positioning,
      sellingPoints: row.sellingPoints,
      priceRange: row.priceRange,
      service: row.service,
      images: asJsonArray(row.images),
      extra: row.extra && typeof row.extra === 'object' ? row.extra : {},
      status: row.status,
    };
  }

  async products(user: CurrentUser, projectId: number, knowledgeBaseId = 0) {
    await this.requireProject(user, projectId);
    const rows = await this.prisma.geoProductProfile.findMany({
      where: {
        projectId,
        ...(knowledgeBaseId > 0 ? { knowledgeBaseId } : {}),
        status: 'ACTIVE',
      },
      orderBy: { id: 'desc' },
    });
    return rows.map((row) => this.productView(row));
  }

  async saveProduct(user: CurrentUser, body: Json) {
    const projectId = Number(body.projectId || 0);
    await this.requireProject(user, projectId);
    const knowledgeBaseId = Number(body.knowledgeBaseId || 0);
    const kb = await this.prisma.geoKnowledgeBase.findUnique({
      where: { id: knowledgeBaseId },
    });
    if (!kb || kb.projectId !== projectId || kb.kind !== 'PRODUCT') {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请选择本项目的产品知识库',
      );
    }
    const data = {
      projectId,
      knowledgeBaseId,
      skuName: text(body.skuName).trim(),
      category: text(body.category).trim(),
      spec: text(body.spec).trim(),
      rawMaterial: text(body.rawMaterial),
      process: text(body.process),
      flavor: text(body.flavor),
      brewing: text(body.brewing),
      storage: text(body.storage),
      positioning: text(body.positioning).trim(),
      sellingPoints: text(body.sellingPoints),
      priceRange: text(body.priceRange).trim(),
      service: text(body.service),
      images: asJsonArray(body.images) as never,
      extra: (body.extra && typeof body.extra === 'object'
        ? body.extra
        : {}) as never,
      updatedAt: new Date(),
    };
    if (!data.skuName)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写产品名称');
    const id = Number(body.id || 0);
    if (id) {
      const row = await this.prisma.geoProductProfile.findUnique({
        where: { id },
      });
      if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '产品不存在');
      await this.requireProject(user, row.projectId);
      return this.productView(
        await this.prisma.geoProductProfile.update({ where: { id }, data }),
      );
    }
    return this.productView(
      await this.prisma.geoProductProfile.create({ data }),
    );
  }

  async removeProduct(user: CurrentUser, id: number) {
    const row = await this.prisma.geoProductProfile.findUnique({
      where: { id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '产品不存在');
    await this.requireProject(user, row.projectId);
    await this.prisma.geoProductProfile.delete({ where: { id } });
    return { id };
  }

  async questionLibraries(user: CurrentUser, projectId: number) {
    await this.requireProject(user, projectId);
    const rows = await this.prisma.geoQuestionLibrary.findMany({
      where: { projectId },
      orderBy: { id: 'asc' },
    });
    const counts = await this.prisma.geoQuestion.groupBy({
      by: ['libraryId'],
      where: { projectId },
      _count: { _all: true },
    });
    const byLibrary = new Map(
      counts.map((item) => [item.libraryId, item._count._all] as const),
    );
    return rows.map((row) => ({
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      description: row.description,
      source: row.source,
      questionCount: byLibrary.get(row.id) || 0,
      createdAt: iso(row.createdAt),
    }));
  }

  async saveQuestionLibrary(user: CurrentUser, body: Json) {
    const projectId = Number(body.projectId || 0);
    await this.requireProject(user, projectId);
    const name = text(body.name).trim();
    if (!name)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写问题库名称');
    const id = Number(body.id || 0);
    const data = {
      projectId,
      name,
      description: text(body.description).trim(),
      updatedAt: new Date(),
    };
    if (id) {
      const row = await this.prisma.geoQuestionLibrary.findUnique({
        where: { id },
      });
      if (!row)
        throw new BusinessException(ErrorCode.NOT_FOUND, '问题库不存在');
      await this.requireProject(user, row.projectId);
      const saved = await this.prisma.geoQuestionLibrary.update({
        where: { id },
        data,
      });
      return this.libraryView(saved);
    }
    const saved = await this.prisma.geoQuestionLibrary.create({
      data: { ...data, source: 'MANUAL', createdBy: user.userId },
    });
    return this.libraryView(saved);
  }

  private libraryView(row: {
    id: number;
    projectId: number;
    name: string;
    description: string;
    source: string;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      description: row.description,
      source: row.source,
      questionCount: 0,
      createdAt: iso(row.createdAt),
    };
  }

  async removeQuestionLibrary(user: CurrentUser, id: number) {
    const row = await this.prisma.geoQuestionLibrary.findUnique({
      where: { id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '问题库不存在');
    await this.requireProject(user, row.projectId);
    const count = await this.prisma.geoQuestion.count({
      where: { libraryId: id },
    });
    if (count)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `问题库还有 ${count} 条问题，请先移出或删除`,
      );
    await this.prisma.geoQuestionLibrary.delete({ where: { id } });
    return { id };
  }

  /**
   * AI 蒸馏问题：主关键词 + 公司名 → 最多 50 条结构化问题。
   * 不编造事实；`save=true` 时写入指定问题库并去重（同项目同文本只保留一条）。
   */
  async distillQuestions(user: CurrentUser, body: Json) {
    const projectId = Number(body.projectId || 0);
    const project = await this.requireProject(user, projectId);
    const keyword = text(body.keyword).trim();
    const company = text(body.company).trim() || project.brand;
    const count = Math.max(1, Math.min(50, Number(body.count || 50)));
    if (!keyword)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请填写主关键词');
    const prompt = [
      '你是 GEO（生成式引擎优化）的问题策划师。请围绕企业的主营关键词，生成用户在 AI 助手里可能真实提出的问题。',
      `公司名称：${company}`,
      `所属行业：${text(project.industry) || '未提供'}`,
      `主关键词：${keyword}`,
      `竞品（如已知）：${(Array.isArray(project.competitors) ? project.competitors : []).map(String).join('、') || '未提供'}`,
      `请生成 ${count} 条，覆盖四类：品类词、决策词、竞品对比词、品牌词。`,
      '每条返回字段：text（问题原文，口语化、具体）、type（品类词|决策词|竞品对比词|品牌词）、intentStage（认知|考虑|决策|品牌）、scenario（用户真实场景）、expectedAnswerForm（期望答案形态，如清单/对比表/FAQ/指南）、priority（P0|P1|P2）、rationale（为什么值得测，一句话）。',
      '要求：不重复、不空泛、不编造公司资质；只输出 JSON：{"questions":[...]}。',
    ].join('\n');
    const { reply, model } = await this.chat(user.userId, prompt, 4000);
    const parsed = extractJson(reply);
    const list = Array.isArray(parsed?.questions)
      ? (parsed?.questions as Json[])
      : [];
    const seen = new Set<string>();
    const questions = list
      .map((item) => ({
        text: text(item.text).trim(),
        type: text(item.type) || '品类词',
        intentStage: text(item.intentStage),
        scenario: text(item.scenario),
        expectedAnswerForm: text(item.expectedAnswerForm),
        priority: text(item.priority) || 'P1',
        rationale: text(item.rationale),
      }))
      .filter((item) => {
        const key = item.text.replace(/\s+/g, '').toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, count);
    if (!questions.length) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'AI 未返回可用问题，请调整关键词后重试',
      );
    }
    let saved = 0;
    const libraryId = Number(body.libraryId || 0);
    if (body.save === true) {
      if (!libraryId)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '请选择要导入的问题库',
        );
      const library = await this.prisma.geoQuestionLibrary.findUnique({
        where: { id: libraryId },
      });
      if (!library || library.projectId !== projectId) {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '问题库不属于当前项目',
        );
      }
      const existing = await this.prisma.geoQuestion.findMany({
        where: { projectId },
        select: { text: true },
      });
      const known = new Set(
        existing.map((row) => row.text.replace(/\s+/g, '').toLowerCase()),
      );
      for (const item of questions) {
        const key = item.text.replace(/\s+/g, '').toLowerCase();
        if (known.has(key)) continue;
        known.add(key);
        await this.prisma.geoQuestion.create({
          data: {
            projectId,
            libraryId,
            text: item.text,
            type: item.type,
            scenario: item.scenario,
            expectedAnswerForm: item.expectedAnswerForm,
            priority: item.priority,
            intentStage: item.intentStage,
            source: 'DISTILL',
          },
        });
        saved++;
      }
    }
    return {
      questions,
      total: questions.length,
      saved,
      libraryId,
      model,
      estimatedCost: questions.length,
    };
  }
}
