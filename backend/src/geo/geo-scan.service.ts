import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { buildAskPrompt, buildParsePrompt } from './geo-collection.service';
import { assertAiAllowed } from '../ai/ai-guard.service';
import { meterChatCall } from '../ai/ai-gateway';
import { geoChat } from './geo-llm.client';
import { GEO_PROVIDERS, GeoSettingsService } from './geo-settings.service';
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

/** 与附件一致：先只做四个主平台。 */
export const GEO_SCAN_PLATFORMS = ['豆包', 'DeepSeek', '千问', '元宝'] as const;
/** 两次任务扫描的最小间隔。 */
export const GEO_SCAN_INTERVAL_MS = 36 * 3600 * 1000;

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

/**
 * GEO 运营 · 任务级 36 小时扫描：
 * 对任务问题在四个主平台各提问一次，解析成样本，落 GeoTaskScan/Sample，
 * 再生成一次任务级 AI 诊断（GeoDiagnosis TASK_36H）。
 * 无平台 Key 时记录“未配置”并跳过该平台，不伪造样本；成本字段按模型调用次数记账。
 */
export class GeoScanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: GeoSettingsService,
  ) {}

  async scanTask(taskId: number, now = new Date()) {
    const task = await this.prisma.geoDeliveryTask.findUnique({
      where: { id: taskId },
    });
    if (!task || !task.questionId) return null;
    const project = await this.prisma.geoProject.findUnique({
      where: { id: task.projectId },
    });
    const question = await this.prisma.geoQuestion.findUnique({
      where: { id: task.questionId },
    });
    if (!project || !question) return null;
    // 时间槽按小时取整，保证同一任务同一槽只扫一次（多实例幂等）。
    const scheduledAt = new Date(Math.floor(now.getTime() / 3600000) * 3600000);
    const existing = await this.prisma.geoTaskScan.findUnique({
      where: { taskId_scheduledAt: { taskId, scheduledAt } },
    });
    if (existing) return existing;
    const scan = await this.prisma.geoTaskScan.create({
      data: {
        taskId,
        projectId: task.projectId,
        scheduledAt,
        status: 'RUNNING',
        startedAt: now,
      },
    });
    let samples = 0;
    let included = 0;
    let calls = 0;
    for (const platform of GEO_SCAN_PLATFORMS) {
      const spec = GEO_PROVIDERS.find((item) => item.platform === platform);
      if (!spec) continue;
      const resolved = await this.settings.resolve(
        project.ownerUserId,
        spec.code,
      );
      if (!resolved.apiKey || !resolved.model) continue;
      try {
        await assertAiAllowed(project.ownerUserId);
        const asked = await geoChat({
          baseUrl: resolved.baseUrl,
          apiKey: resolved.apiKey,
          model: resolved.model,
          api: spec.api,
          prompt: buildAskPrompt(project, question),
          maxTokens: 3000,
          timeoutMs: 180000,
          platform: spec.code,
        });
        calls++;
        await meterChatCall(project.ownerUserId, asked, {
          module: 'geo',
          operation: 'scan-ask',
          model: resolved.model,
        });
        const parserSpec = GEO_PROVIDERS.find(
          (item) => item.code === 'doubao',
        )!;
        const parser = await this.settings.resolve(
          project.ownerUserId,
          'doubao',
        );
        if (!parser.apiKey || !parser.model) {
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            `解析模型未配置（${parserSpec.label} 的 API Key / 模型）`,
          );
        }
        const parsedReply = await geoChat({
          baseUrl: parser.baseUrl,
          apiKey: parser.apiKey,
          model: parser.model,
          prompt: buildParsePrompt(project, question, asked.reply),
          maxTokens: 1200,
          timeoutMs: 120000,
          platform: 'doubao',
        });
        calls++;
        await meterChatCall(project.ownerUserId, parsedReply, {
          module: 'geo',
          operation: 'scan-parse',
          model: parser.model,
        });
        const parsed = extractJson(parsedReply.reply);
        if (!parsed) continue;
        const mentioned = Number(
          parsed.brand_mentioned ?? parsed.brandMentioned ?? 0,
        )
          ? 1
          : 0;
        const domains = Array.isArray(parsed.citation_domains)
          ? parsed.citation_domains.map((item) => String(item)).join(', ')
          : text(parsed.citation_domains ?? parsed.citationDomains);
        await this.prisma.geoTaskScanSample.create({
          data: {
            scanId: scan.id,
            platform,
            questionId: question.id,
            included: mentioned,
            excerpt: text(parsed.excerpt ?? parsed.answer_excerpt).slice(
              0,
              2000,
            ),
            citationGenre:
              text(parsed.citation_genre ?? parsed.citationGenre) || '无',
            citationDomains: domains.slice(0, 500),
            modelVersion: resolved.model.slice(0, 64),
          },
        });
        samples++;
        if (mentioned) included++;
      } catch {
        // 单个平台失败不拖垮整次扫描；已采样本保留，未采平台在诊断里按“无样本”说明。
        calls++;
      }
    }
    const mentionRate = samples ? included / samples : 0;
    const saved = await this.prisma.geoTaskScan.update({
      where: { id: scan.id },
      data: {
        status: 'DONE',
        sampleCount: samples,
        includedCount: included,
        mentionRate,
        cost: calls,
        finishedAt: new Date(),
        error: samples ? '' : '四平台均未取得有效样本（检查平台 Key/模型配置）',
      },
    });
    await this.diagnose(task, project, question, saved, calls).catch(
      () => undefined,
    );
    return saved;
  }

  /** 任务级诊断：基于本次样本生成 2–4 条整改建议；同槽唯一，不重复计费。 */
  private async diagnose(
    task: {
      id: number;
      projectId: number;
      name: string;
      budgetLimit: number;
      budgetUsed: number;
    },
    project: {
      brand: string;
      industry: string;
      competitors: unknown;
      ownerUserId: string;
    },
    question: { text: string },
    scan: {
      id: number;
      scheduledAt: Date;
      sampleCount: number;
      includedCount: number;
      mentionRate: number;
    },
    calls: number,
  ) {
    if (task.budgetLimit > 0 && task.budgetUsed + calls > task.budgetLimit)
      return;
    const samples = await this.prisma.geoTaskScanSample.findMany({
      where: { scanId: scan.id },
    });
    const periodKey = scan.scheduledAt.toISOString();
    const parser = await this.settings.resolve(project.ownerUserId, 'doubao');
    if (!parser.apiKey || !parser.model) return;
    const prompt = [
      '你是 GEO（生成式引擎优化）顾问。下面是某个投放任务在四个 AI 平台的真实检测样本。',
      `品牌：${project.brand}；行业：${project.industry || '未提供'}；任务：${task.name}`,
      `问题：${question.text}`,
      `样本：${JSON.stringify(
        samples.map((row) => ({
          platform: row.platform,
          included: row.included,
          citationGenre: row.citationGenre,
          citationDomains: row.citationDomains,
          excerpt: row.excerpt.slice(0, 300),
        })),
      )}`,
      '要求：只依据样本，先一句话结论，再给 2-4 条可执行建议（补知识库 / 改内容 / 换渠道 / 加结构化数据 / 调整问题）。没有样本的平台直接说明。',
      '只输出 JSON：{"summary":"","suggestions":[{"title":"","detail":"","priority":"P0|P1|P2","action":""}]}',
    ].join('\n');
    await assertAiAllowed(project.ownerUserId);
    const reply = await geoChat({
      baseUrl: parser.baseUrl,
      apiKey: parser.apiKey,
      model: parser.model,
      prompt,
      maxTokens: 1600,
      timeoutMs: 120000,
      platform: 'doubao',
    });
    await meterChatCall(project.ownerUserId, reply, {
      module: 'geo',
      operation: 'task-diagnosis',
      model: parser.model,
    });
    const parsed = extractJson(reply.reply);
    const suggestions: unknown[] = Array.isArray(parsed?.suggestions)
      ? parsed.suggestions
      : [];
    if (!suggestions.length) return;
    await this.prisma.geoDiagnosis.upsert({
      where: {
        scope_projectId_taskId_periodKey: {
          scope: 'TASK_36H',
          projectId: task.projectId,
          taskId: task.id,
          periodKey,
        },
      },
      create: {
        scope: 'TASK_36H',
        projectId: task.projectId,
        taskId: task.id,
        periodKey,
        status: 'DONE',
        model: parser.model,
        summary: text(parsed?.summary),
        suggestions: suggestions as never,
        evidence: {
          scanId: scan.id,
          sampleCount: scan.sampleCount,
          includedCount: scan.includedCount,
          mentionRate: scan.mentionRate,
        } as never,
      },
      update: {
        status: 'DONE',
        model: parser.model,
        summary: text(parsed?.summary),
        suggestions: suggestions as never,
        evidence: {
          scanId: scan.id,
          sampleCount: scan.sampleCount,
          includedCount: scan.includedCount,
          mentionRate: scan.mentionRate,
        } as never,
      },
    });
    await this.prisma.geoDeliveryTask.update({
      where: { id: task.id },
      data: { budgetUsed: { increment: calls + 1 } },
    });
    await this.prisma.geoProject.update({
      where: { id: task.projectId },
      data: { lastDiagnosisAt: new Date() },
    });
  }

  /** 是否到期：取最近一次扫描，超过 36 小时或从未扫描。 */
  async due(taskId: number, now = new Date()): Promise<boolean> {
    const last = await this.prisma.geoTaskScan.findFirst({
      where: { taskId },
      orderBy: { id: 'desc' },
      select: { scheduledAt: true },
    });
    return (
      !last ||
      now.getTime() - last.scheduledAt.getTime() >= GEO_SCAN_INTERVAL_MS
    );
  }
}
