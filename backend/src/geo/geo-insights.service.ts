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
import type { GeoCollectionService } from './geo-collection.service';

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
const round = (value: number, digits = 3): number => {
  const base = 10 ** digits;
  return Math.round(value * base) / base;
};
const monthOf = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const monthStart = (month: string): Date =>
  new Date(`${month}-01T00:00:00+08:00`);
const shiftMonth = (month: string, delta: number): string => {
  const date = monthStart(month);
  date.setMonth(date.getMonth() + delta);
  return monthOf(date);
};
const weekKey = (date: Date): string => {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + 4 - (day.getDay() || 7));
  const start = new Date(day.getFullYear(), 0, 1);
  const week = Math.ceil(
    ((day.getTime() - start.getTime()) / 86400000 + 1) / 7,
  );
  return `${day.getFullYear()}-W${String(week).padStart(2, '0')}`;
};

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

type Sample = { platform: string; mentioned: number };

function summarize(rows: Sample[]) {
  const total = rows.length;
  const mentioned = rows.filter((row) => row.mentioned === 1).length;
  return { total, mentioned, mentionRate: total ? mentioned / total : 0 };
}

function delta(current: number, previous: number) {
  const pp = round((current - previous) * 100, 1);
  const rate = previous > 0 ? round((current - previous) / previous, 3) : null;
  return { pp, rate };
}

/**
 * GEO 运营 · 看板与诊断：
 * 四平台收录/投入/提及率/环比、竞品话题、6 个月趋势、周度 AI 诊断，以及检测预览。
 * 指标只基于真实观测；无样本时返回 0 并标注，不用模拟数据填充。
 */
export class GeoInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
    private readonly settings: GeoSettingsService,
    private readonly collection: GeoCollectionService,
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

  /** 按月份取项目的观测样本（批次 → 观测）。 */
  private async samplesOf(projectId: number, from: Date, to: Date) {
    const batches = await this.prisma.geoBatch.findMany({
      where: {
        projectId,
        createdAt: { gte: from, lt: to },
        dataNature: 'real',
      },
      select: { id: true, platforms: true },
    });
    if (!batches.length) return [];
    const observations = await this.prisma.geoObservation.findMany({
      where: { batchId: { in: batches.map((row) => row.id) } },
      select: {
        platform: true,
        brandMentioned: true,
        questionId: true,
        answerExcerpt: true,
        sentiment: true,
      },
    });
    return observations.map((row) => ({
      platform: row.platform,
      mentioned: row.brandMentioned,
      questionId: row.questionId,
      excerpt: row.answerExcerpt,
      sentiment: row.sentiment,
    }));
  }

  private projectView(row: {
    id: number;
    brand: string;
    brandAliases: string;
    industry: string;
    competitors: unknown;
    platforms: unknown;
    primaryPlatforms: unknown;
    detectStatus: string;
  }) {
    return {
      id: row.id,
      brand: row.brand,
      brandAliases: row.brandAliases,
      industry: row.industry,
      competitors: asArray(row.competitors),
      platforms: asArray(row.platforms),
      primaryPlatforms: asArray(row.primaryPlatforms),
      detectStatus: row.detectStatus,
    };
  }

  private diagnosisView(row: {
    id: number;
    scope: string;
    projectId: number;
    taskId: number;
    periodKey: string;
    status: string;
    model: string;
    summary: string;
    suggestions: unknown;
    evidence: unknown;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      scope: row.scope,
      projectId: row.projectId,
      taskId: row.taskId,
      periodKey: row.periodKey,
      status: row.status,
      model: row.model,
      summary: row.summary,
      suggestions: Array.isArray(row.suggestions) ? row.suggestions : [],
      evidence:
        row.evidence && typeof row.evidence === 'object' ? row.evidence : {},
      createdAt: iso(row.createdAt),
    };
  }

  /** 看板：四平台卡片、整体环比、6 个月趋势、竞品话题、最新周诊断、近期任务扫描。 */
  async dashboard(user: CurrentUser, projectId: number, query: Json) {
    const project = await this.requireProject(user, projectId);
    const month = /^\d{4}-\d{2}$/.test(text(query.month))
      ? text(query.month)
      : monthOf(new Date());
    const currentFrom = monthStart(month);
    const nextFrom = monthStart(shiftMonth(month, 1));
    const prevFrom = monthStart(shiftMonth(month, -1));
    const [currentRows, prevRows] = await Promise.all([
      this.samplesOf(projectId, currentFrom, nextFrom),
      this.samplesOf(projectId, prevFrom, currentFrom),
    ]);
    const available = new Set(
      await this.settings.availablePlatforms(project.ownerUserId),
    );
    const platforms = ['豆包', 'DeepSeek', '千问', '元宝'].map((platform) => {
      const own = currentRows.filter((row) => row.platform === platform);
      const prev = prevRows.filter((row) => row.platform === platform);
      const cur = summarize(own);
      const before = summarize(prev);
      const change = delta(cur.mentionRate, before.mentionRate);
      return {
        platform,
        total: cur.total,
        mentioned: cur.mentioned,
        mentionRate: round(cur.mentionRate),
        prevMentionRate: round(before.mentionRate),
        deltaPp: change.pp,
        deltaRate: change.rate,
        available: available.has(platform),
      };
    });
    const current = summarize(currentRows);
    const previous = summarize(prevRows);
    const change = delta(current.mentionRate, previous.mentionRate);
    const deliveryCount = await this.prisma.geoDeliveryItem.count({
      where: {
        taskId: {
          in: (
            await this.prisma.geoDeliveryTask.findMany({
              where: { projectId },
              select: { id: true },
            })
          ).map((row) => row.id),
        },
        status: 'PUBLISHED',
        publishedAt: { gte: currentFrom, lt: nextFrom },
      },
    });
    const activeTasks = await this.prisma.geoDeliveryTask.count({
      where: { projectId, status: { in: ['ACTIVE', 'SCHEDULED'] } },
    });
    const scans = await this.prisma.geoTaskScan.findMany({
      where: {
        projectId,
        taskId: {
          in: (
            await this.prisma.geoDeliveryTask.findMany({
              where: { projectId },
              select: { id: true },
            })
          ).map((row) => row.id),
        },
      },
      orderBy: { id: 'desc' },
      take: 5,
    });
    const scanTotal = scans.reduce((sum, row) => sum + row.sampleCount, 0);
    const scanIncluded = scans.reduce((sum, row) => sum + row.includedCount, 0);
    const trend: {
      month: string;
      total: number;
      mentioned: number;
      mentionRate: number;
    }[] = [];
    for (let offset = -5; offset <= 0; offset++) {
      const key = shiftMonth(month, offset);
      const rows =
        offset === 0
          ? currentRows
          : await this.samplesOf(
              projectId,
              monthStart(key),
              monthStart(shiftMonth(key, 1)),
            );
      const sum = summarize(rows);
      trend.push({
        month: key,
        total: sum.total,
        mentioned: sum.mentioned,
        mentionRate: round(sum.mentionRate),
      });
    }
    const competitors = asArray(project.competitors);
    const aliases = [
      project.brand,
      ...project.brandAliases.split(/[,，、]/).map((item) => item.trim()),
    ].filter(Boolean);
    const byQuestion = new Map<
      number,
      { competitors: Set<string>; platforms: Set<string>; count: number }
    >();
    for (const row of currentRows) {
      if (!row.questionId) continue;
      const hit = competitors.filter((name) => row.excerpt.includes(name));
      if (!hit.length) continue;
      if (aliases.some((alias) => row.excerpt.includes(alias))) continue;
      const entry = byQuestion.get(row.questionId) || {
        competitors: new Set<string>(),
        platforms: new Set<string>(),
        count: 0,
      };
      hit.forEach((name) => entry.competitors.add(name));
      entry.platforms.add(row.platform);
      entry.count++;
      byQuestion.set(row.questionId, entry);
    }
    const questionRows = byQuestion.size
      ? await this.prisma.geoQuestion.findMany({
          where: { id: { in: [...byQuestion.keys()] } },
          select: { id: true, text: true, type: true },
        })
      : [];
    const competitorTopics = questionRows
      .map((question) => {
        const entry = byQuestion.get(question.id)!;
        return {
          questionId: question.id,
          text: question.text,
          type: question.type,
          competitors: [...entry.competitors],
          platforms: [...entry.platforms],
          count: entry.count,
        };
      })
      .sort((left, right) => right.count - left.count)
      .slice(0, 10);
    const diagnosis = await this.prisma.geoDiagnosis.findFirst({
      where: { scope: 'PROJECT_WEEK', projectId },
      orderBy: { id: 'desc' },
    });
    return {
      project: this.projectView(project),
      month,
      platforms,
      totals: {
        total: current.total,
        mentioned: current.mentioned,
        mentionRate: round(current.mentionRate),
        prevMentionRate: round(previous.mentionRate),
        deltaPp: change.pp,
        deltaRate: change.rate,
        deliveryCount,
        activeTasks,
        taskMentionRate: scanTotal ? round(scanIncluded / scanTotal) : 0,
      },
      trend,
      competitorTopics,
      diagnosis: diagnosis ? this.diagnosisView(diagnosis) : null,
      recentScans: scans.map((row) => ({
        id: row.id,
        taskId: row.taskId,
        scheduledAt: iso(row.scheduledAt),
        status: row.status,
        sampleCount: row.sampleCount,
        includedCount: row.includedCount,
        mentionRate: row.mentionRate,
        cost: row.cost,
        error: row.error,
        samples: [],
      })),
    };
  }

  private async generateQuestions(
    userId: string,
    project: { brand: string; industry: string; competitors: unknown },
    keyword: string,
    company: string,
    count: number,
  ) {
    const prompt = [
      '你是 GEO（生成式引擎优化）的问题策划师。请围绕企业的主营关键词，生成用户在 AI 助手里可能真实提出的问题。',
      `公司名称：${company || project.brand}`,
      `所属行业：${project.industry || '未提供'}`,
      `主关键词：${keyword}`,
      `竞品（如已知）：${asArray(project.competitors).join('、') || '未提供'}`,
      `请生成 ${count} 条，覆盖：品类词、决策词、竞品对比词、品牌词。`,
      '每条字段：text、type（品类词|决策词|竞品对比词|品牌词）、intentStage（认知|考虑|决策|品牌）、scenario、expectedAnswerForm、priority（P0|P1|P2）、rationale。',
      '不重复、不空泛、不编造资质；只输出 JSON：{"questions":[...]}。',
    ].join('\n');
    const { reply, model } = await this.chat(userId, prompt, 4000);
    const parsed = extractJson(reply);
    const list = Array.isArray(parsed?.questions)
      ? (parsed.questions as Json[])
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
    return { questions, model };
  }

  /** 检测预览：生成起始问题并估算调用量与费用；不扣费、不落库。 */
  async detectPreview(user: CurrentUser, body: Json) {
    const projectId = Number(body.projectId || 0);
    const project = await this.requireProject(user, projectId);
    const keyword = text(body.keyword).trim();
    if (!keyword)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请填写要检测的主关键词或企业名称',
      );
    const count = Math.max(1, Math.min(50, Number(body.count || 20)));
    const requested = asArray(body.platforms);
    const available = await this.settings.availablePlatforms(
      project.ownerUserId,
    );
    const primary = ['豆包', 'DeepSeek', '千问', '元宝'];
    const platforms = (
      requested.length
        ? primary.filter((item) => requested.includes(item))
        : primary
    ).filter((item) => available.includes(item));
    const unavailablePlatforms = primary.filter(
      (item) => !available.includes(item),
    );
    const { questions, model } = await this.generateQuestions(
      user.userId,
      project,
      keyword,
      text(body.company).trim() || project.brand,
      count,
    );
    if (!questions.length) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'AI 未返回可用问题，请调整关键词后重试',
      );
    }
    return {
      questions,
      platforms,
      unavailablePlatforms,
      estimatedCalls: questions.length * Math.max(platforms.length, 1),
      estimatedCost: questions.length * Math.max(platforms.length, 1),
      model,
    };
  }

  /**
   * 执行检测：把选中的问题写入问题库（去重），再调用一次性采集 run。
   * 只使用当前账号已配置的四平台 Key；返回 run 进度供前端轮询。
   */
  async detectRun(user: CurrentUser, projectId: number, body: Json) {
    const project = await this.requireProject(user, projectId);
    const texts = asArray(body.questions)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 50);
    if (!texts.length)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请至少选择一条要检测的问题',
      );
    const libraryId = Number(body.libraryId || 0);
    const existing = await this.prisma.geoQuestion.findMany({
      where: { projectId },
      select: { id: true, text: true },
    });
    const known = new Map(
      existing.map(
        (row) => [row.text.replace(/\s+/g, '').toLowerCase(), row.id] as const,
      ),
    );
    const questionIds: number[] = [];
    for (const item of texts) {
      const key = item.replace(/\s+/g, '').toLowerCase();
      let id = known.get(key) || 0;
      if (!id) {
        const created = await this.prisma.geoQuestion.create({
          data: {
            projectId,
            libraryId,
            text: item,
            type: '品类词',
            source: 'IMPORT',
            status: 'ACTIVE',
          },
        });
        id = created.id;
        known.set(key, id);
      }
      questionIds.push(id);
    }
    const platforms = asArray(body.platforms);
    const run = await this.collection.collectNow(
      projectId,
      questionIds,
      platforms.length ? platforms : asArray(project.platforms),
      '可见度检测',
    );
    return {
      runId: run.id,
      status: run.status,
      planned: run.planned,
      done: run.done,
      failed: run.failed,
      lastError: run.lastError,
    };
  }

  /** 检测进度：校验 run 所属项目归属后返回计数。 */
  async detectStatus(user: CurrentUser, runId: number) {
    const run = await this.prisma.geoCollectRun.findUnique({
      where: { id: runId },
    });
    if (!run)
      throw new BusinessException(ErrorCode.NOT_FOUND, '检测任务不存在');
    await this.requireProject(user, run.projectId);
    return {
      runId: run.id,
      status: run.status,
      planned: run.planned,
      done: run.done,
      failed: run.failed,
      lastError: run.lastError,
      batchId: run.batchId,
    };
  }

  async projectDiagnosis(user: CurrentUser, projectId: number) {
    await this.requireProject(user, projectId);
    const row = await this.prisma.geoDiagnosis.findFirst({
      where: { scope: 'PROJECT_WEEK', projectId },
      orderBy: { id: 'desc' },
    });
    return row ? this.diagnosisView(row) : null;
  }

  /**
   * 周度 AI 诊断：按 ISO 周去重；force 时追加一次（periodKey 带时间戳）。
   * 建议必须带证据；无数据时如实说明，不编造指标。
   */
  async triggerDiagnosis(user: CurrentUser, projectId: number, body: Json) {
    const project = await this.requireProject(user, projectId);
    const periodKey =
      body.force === true
        ? `${weekKey(new Date())}-${Date.now()}`
        : weekKey(new Date());
    if (body.force !== true) {
      const existing = await this.prisma.geoDiagnosis.findUnique({
        where: {
          scope_projectId_taskId_periodKey: {
            scope: 'PROJECT_WEEK',
            projectId,
            taskId: 0,
            periodKey,
          },
        },
      });
      if (existing) return this.diagnosisView(existing);
    }
    const month = monthOf(new Date());
    const rows = await this.samplesOf(
      projectId,
      monthStart(month),
      monthStart(shiftMonth(month, 1)),
    );
    const prev = await this.samplesOf(
      projectId,
      monthStart(shiftMonth(month, -1)),
      monthStart(month),
    );
    const cur = summarize(rows);
    const before = summarize(prev);
    const competitors = asArray(project.competitors);
    const competitorHits = competitors.map((name) => ({
      name,
      hits: rows.filter((row) => row.excerpt.includes(name)).length,
    }));
    const platformRows = ['豆包', 'DeepSeek', '千问', '元宝'].map(
      (platform) => {
        const own = rows.filter((row) => row.platform === platform);
        const sum = summarize(own);
        return {
          platform,
          total: sum.total,
          mentioned: sum.mentioned,
          mentionRate: round(sum.mentionRate),
        };
      },
    );
    const evidence = {
      month,
      total: cur.total,
      mentioned: cur.mentioned,
      mentionRate: round(cur.mentionRate),
      prevMentionRate: round(before.mentionRate),
      platforms: platformRows,
      competitors: competitorHits,
    };
    const prompt = [
      '你是 GEO（生成式引擎优化）顾问。请基于下面的真实数据，给企业一份本周诊断。',
      `品牌：${project.brand}；行业：${project.industry || '未提供'}；竞品：${competitors.join('、') || '未提供'}`,
      `数据：${JSON.stringify(evidence)}`,
      '要求：',
      '1. 先一句话结论，再给 3-5 条建议，按优先级排序。',
      '2. 每条必须引用上面的数字作为证据；没有数据的方面直接说“暂无样本”，不要编造。',
      '3. 建议要可执行：补知识库 / 改内容 / 换渠道 / 加结构化数据 / 调整问题。',
      '只输出 JSON：{"summary":"","suggestions":[{"title":"","detail":"","priority":"P0|P1|P2","action":""}]}',
    ].join('\n');
    const { reply, model } = await this.chat(user.userId, prompt, 2400);
    const parsed = extractJson(reply);
    const suggestions = Array.isArray(parsed?.suggestions)
      ? (parsed?.suggestions as Json[])
      : [];
    if (!suggestions.length) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'AI 未返回可用诊断，请稍后重试',
      );
    }
    const row = await this.prisma.geoDiagnosis.upsert({
      where: {
        scope_projectId_taskId_periodKey: {
          scope: 'PROJECT_WEEK',
          projectId,
          taskId: 0,
          periodKey,
        },
      },
      create: {
        scope: 'PROJECT_WEEK',
        projectId,
        taskId: 0,
        periodKey,
        status: 'DONE',
        model,
        summary: text(parsed?.summary),
        suggestions: suggestions as never,
        evidence: evidence as never,
      },
      update: {
        status: 'DONE',
        model,
        summary: text(parsed?.summary),
        suggestions: suggestions as never,
        evidence: evidence as never,
      },
    });
    await this.prisma.geoProject.update({
      where: { id: projectId },
      data: { lastDiagnosisAt: new Date() },
    });
    return this.diagnosisView(row);
  }
}
