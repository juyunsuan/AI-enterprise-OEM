import type { PrismaService } from '../prisma/prisma.service';
import { toJsonInput } from '../common/json-input';
import type { PlazaCategory } from './model-plaza.category';
import type { MediaMetering, MediaProvider } from './media.types';

export type MediaSeedTool = {
  modelKey: string;
  displayName: string;
  vendor: string;
  description: string;
  category: PlazaCategory;
  endpoints: string[];
  tags: string[];
  sort: number;
  metering: MediaMetering;
};

const RES_VIDEO = [
  { maxShortEdge: 720, coefficient: 1 },
  { maxShortEdge: 1080, coefficient: 2 },
  { maxShortEdge: 1440, coefficient: 4 },
  { maxShortEdge: 2160, coefficient: 8 },
];

const FPS_VIDEO = [
  { max: 30, coefficient: 1 },
  { max: 60, coefficient: 2 },
  { max: 120, coefficient: 4 },
];

const RES_EDIT = [
  { maxShortEdge: 360, coefficient: 1 },
  { maxShortEdge: 480, coefficient: 1.5 },
  { maxShortEdge: 540, coefficient: 2 },
  { maxShortEdge: 720, coefficient: 3 },
  { maxShortEdge: 1080, coefficient: 6 },
  { maxShortEdge: 1440, coefficient: 12 },
  { maxShortEdge: 2160, coefficient: 24 },
];

function metering(
  provider: MediaProvider,
  tool: string,
  patch: Partial<MediaMetering> & Pick<MediaMetering, 'basis' | 'unit'>,
): MediaMetering {
  return {
    provider,
    tool,
    submitPath: '',
    taskPath: '',
    unitScale:
      patch.unit === 'minute' ? 60 : patch.unit === 'thousand' ? 1000 : 1,
    listPriceRmb: 0,
    salePriceRmb: 0,
    costRate: 1,
    minChargeRmb: 0,
    maxDurationSec: 1800,
    callMode:
      provider === 'MediaKit'
        ? 'mediakit'
        : provider === 'VolcengineArk'
          ? 'ark'
          : 'doubao_direct',
    resolutionTiers: [],
    fpsTiers: [],
    versionCoefficients: {},
    inputParams: [],
    tokenPricing: null,
    speech: null,
    arkApi: '',
    outputKind: 'file',
    ...patch,
  };
}

function mediaKit(
  tool: string,
  displayName: string,
  description: string,
  category: PlazaCategory,
  patch: Partial<MediaMetering> & Pick<MediaMetering, 'basis' | 'unit'>,
  sort: number,
): MediaSeedTool {
  return {
    modelKey: tool,
    displayName,
    vendor: '火山引擎 AI MediaKit',
    description,
    category,
    endpoints: ['/media/tasks'],
    tags: ['MediaKit', category],
    sort,
    metering: metering('MediaKit', tool, {
      submitPath: `/tools/${tool}`,
      ...patch,
    }),
  };
}

function ark(
  modelKey: string,
  displayName: string,
  description: string,
  category: PlazaCategory,
  arkApi: 'chat' | 'image' | 'video' | 'tts',
  patch: Partial<MediaMetering> & Pick<MediaMetering, 'basis' | 'unit'>,
  sort: number,
): MediaSeedTool {
  return {
    modelKey,
    displayName,
    vendor: '火山方舟',
    description,
    category,
    endpoints:
      arkApi === 'chat'
        ? ['/chat/completions']
        : arkApi === 'image'
          ? ['/images/generations']
          : ['/media/tasks'],
    tags: ['方舟', category],
    sort,
    metering: metering('VolcengineArk', modelKey, {
      arkApi,
      tokenPricing:
        arkApi === 'chat'
          ? {
              modelKey,
              inputRmbPerMillion: 6,
              outputRmbPerMillion: 30,
              cacheReadRmbPerMillion: 0,
              cacheWriteRmbPerMillion: 0,
              saleInputRmbPerMillion: 6,
              saleOutputRmbPerMillion: 30,
              costRate: 1,
            }
          : null,
      ...patch,
    }),
  };
}

/** MediaKit 原生工具：价格是官方基准价，管理员导入后按控制台核价再上架。 */
export const MEDIAKIT_SEED_TOOLS: MediaSeedTool[] = [
  mediaKit(
    'enhance-video-fast',
    '画质增强（极速版）',
    '输出视频按分辨率与帧率系数计费，适合批量快速增强。',
    'video',
    {
      basis: 'output_duration',
      unit: 'minute',
      listPriceRmb: 0.2,
      salePriceRmb: 0.2,
      resolutionTiers: RES_VIDEO,
      fpsTiers: FPS_VIDEO,
      outputKind: 'video',
      inputParams: ['video_url', 'resolution', 'fps'],
      maxDurationSec: 1800,
    },
    120,
  ),
  mediaKit(
    'enhance-video-generative',
    '画质增强（大模型版）',
    '生成式视频超分，按输出时长 × 分辨率/帧率系数计费。',
    'video',
    {
      basis: 'output_duration',
      unit: 'minute',
      listPriceRmb: 2.5,
      salePriceRmb: 2.5,
      resolutionTiers: RES_VIDEO,
      fpsTiers: FPS_VIDEO,
      outputKind: 'video',
      inputParams: ['video_url', 'resolution', 'fps'],
      maxDurationSec: 1800,
    },
    118,
  ),
  mediaKit(
    'enhance-video',
    '画质增强（标准/专业版）',
    '标准版与专业版画质增强，按输出时长与分辨率计费。',
    'video',
    {
      basis: 'output_duration',
      unit: 'minute',
      listPriceRmb: 0.75,
      salePriceRmb: 0.75,
      resolutionTiers: RES_VIDEO,
      outputKind: 'video',
      inputParams: ['video_url', 'resolution', 'mode'],
      maxDurationSec: 1800,
    },
    116,
  ),
  mediaKit(
    'erase-video-subtitle',
    '字幕擦除',
    '按累计擦除时长计费；未指定时间段时按输出时长。',
    'video',
    {
      basis: 'erase_duration',
      unit: 'minute',
      listPriceRmb: 1,
      salePriceRmb: 1,
      versionCoefficients: { standard: 0.4, pro: 1, precise: 1 },
      outputKind: 'video',
      inputParams: ['video_url', 'mode', 'time_segment_filter'],
      maxDurationSec: 1800,
    },
    110,
  ),
  mediaKit(
    'scene-segmentation',
    '场景切分',
    '按输入视频时长计费，输出镜头切分结果。',
    'video',
    {
      basis: 'input_duration',
      unit: 'minute',
      listPriceRmb: 0.02,
      salePriceRmb: 0.02,
      outputKind: 'file',
      inputParams: ['video_url'],
      maxDurationSec: 3600,
    },
    90,
  ),
  mediaKit(
    'transcode-video',
    '视频转码',
    '按输出时长与分辨率系数计费。',
    'video',
    {
      basis: 'output_duration',
      unit: 'minute',
      listPriceRmb: 0.05,
      salePriceRmb: 0.05,
      resolutionTiers: RES_VIDEO,
      outputKind: 'video',
      inputParams: ['video_url', 'resolution'],
    },
    88,
  ),
  mediaKit(
    'extract-frames',
    '视频抽帧',
    '按成功处理的帧数计费。',
    'video',
    {
      basis: 'image_count',
      unit: 'thousand',
      listPriceRmb: 0.1,
      salePriceRmb: 0.1,
      outputKind: 'image',
      inputParams: ['video_url', 'time_interval', 'count'],
    },
    86,
  ),
  mediaKit(
    'video-matting',
    '视频抠图',
    '按输入视频时长计费。',
    'video',
    {
      basis: 'input_duration',
      unit: 'minute',
      listPriceRmb: 0.1,
      salePriceRmb: 0.1,
      outputKind: 'video',
      inputParams: ['video_url'],
    },
    84,
  ),
  mediaKit(
    'face-blur-video',
    '视频人脸打码',
    '按输出视频时长与分辨率计费。',
    'video',
    {
      basis: 'output_duration',
      unit: 'minute',
      listPriceRmb: 0.1,
      salePriceRmb: 0.1,
      resolutionTiers: RES_VIDEO,
      outputKind: 'video',
      inputParams: ['video_url'],
    },
    82,
  ),
  mediaKit(
    'video-frame-interpolation',
    '视频插帧',
    '按输出视频时长与分辨率计费。',
    'video',
    {
      basis: 'output_duration',
      unit: 'minute',
      listPriceRmb: 0.1,
      salePriceRmb: 0.1,
      resolutionTiers: RES_VIDEO,
      fpsTiers: FPS_VIDEO,
      outputKind: 'video',
      inputParams: ['video_url', 'fps'],
    },
    80,
  ),
  mediaKit(
    'enhance-image',
    '图像画质增强',
    '按成功处理张数计费，6 元/千次。',
    'image',
    {
      basis: 'image_count',
      unit: 'thousand',
      listPriceRmb: 6,
      salePriceRmb: 6,
      outputKind: 'image',
      inputParams: ['image_url', 'count'],
    },
    78,
  ),
  mediaKit(
    'evaluate-image-quality',
    '图像画质评估',
    '按成功处理张数计费。',
    'image',
    {
      basis: 'image_count',
      unit: 'thousand',
      listPriceRmb: 1.38,
      salePriceRmb: 1.38,
      outputKind: 'file',
      inputParams: ['image_url', 'count'],
    },
    76,
  ),
  mediaKit(
    'remove-image-background',
    '图像背景移除（智能抠图）',
    '按成功处理张数计费。',
    'image',
    {
      basis: 'image_count',
      unit: 'thousand',
      listPriceRmb: 0.069,
      salePriceRmb: 0.069,
      outputKind: 'image',
      inputParams: ['image_url', 'count'],
    },
    74,
  ),
  mediaKit(
    'separate-voice',
    '人声背景音分离',
    '按输入音频时长计费，0.07 元/分钟。',
    'audio',
    {
      basis: 'input_duration',
      unit: 'minute',
      listPriceRmb: 0.07,
      salePriceRmb: 0.07,
      outputKind: 'audio',
      inputParams: ['audio_url'],
    },
    72,
  ),
  mediaKit(
    'transcode-audio',
    '音频转码',
    '按输入音频时长计费。',
    'audio',
    {
      basis: 'input_duration',
      unit: 'minute',
      listPriceRmb: 0.02,
      salePriceRmb: 0.02,
      outputKind: 'audio',
      inputParams: ['audio_url'],
    },
    70,
  ),
  mediaKit(
    'concat-video',
    '音视频拼接',
    '基础剪辑工具，按输出时长与分辨率系数计费。',
    'video',
    {
      basis: 'output_duration',
      unit: 'minute',
      listPriceRmb: 0.01,
      salePriceRmb: 0.01,
      resolutionTiers: RES_EDIT,
      outputKind: 'video',
      inputParams: ['video_urls'],
    },
    68,
  ),
  mediaKit(
    'trim-media',
    '音视频裁剪',
    '基础剪辑工具，按输出时长与分辨率系数计费。',
    'video',
    {
      basis: 'output_duration',
      unit: 'minute',
      listPriceRmb: 0.01,
      salePriceRmb: 0.01,
      resolutionTiers: RES_EDIT,
      outputKind: 'video',
      inputParams: ['video_url', 'start', 'end'],
    },
    66,
  ),
  mediaKit(
    'add-aigc-metadata',
    '添加 AIGC 元数据标识',
    '按成功处理的媒体文件数计费。',
    'other',
    {
      basis: 'success_count',
      unit: 'call',
      listPriceRmb: 0.01,
      salePriceRmb: 0.01,
      outputKind: 'file',
      inputParams: ['video_url', 'image_url', 'audio_url'],
    },
    64,
  ),
  mediaKit(
    'video-understanding',
    '视频理解',
    '按输入视频时长计费；返回 token_usage 时叠加方舟 Token 成本。',
    'video',
    {
      basis: 'input_duration',
      unit: 'minute',
      listPriceRmb: 0.08,
      salePriceRmb: 0.08,
      outputKind: 'text',
      inputParams: ['video_urls', 'prompt'],
      tokenPricing: {
        modelKey: 'doubao-seed-2.1-pro',
        inputRmbPerMillion: 6,
        outputRmbPerMillion: 30,
        cacheReadRmbPerMillion: 0,
        cacheWriteRmbPerMillion: 0,
        saleInputRmbPerMillion: 6,
        saleOutputRmbPerMillion: 30,
        costRate: 1,
      },
    },
    60,
  ),
];

/** 火山方舟：LLM / 图片 / 视频 / TTS。 */
export const ARK_SEED_TOOLS: MediaSeedTool[] = [
  ark(
    'doubao-seed-2.1-pro',
    '豆包 Seed 2.1 Pro',
    '方舟旗舰文本/视觉模型，按输入输出 Token 计费。',
    'text',
    'chat',
    {
      basis: 'tokens',
      unit: 'token',
      outputKind: 'text',
      inputParams: ['messages', 'max_tokens'],
    },
    160,
  ),
  ark(
    'doubao-seedream-3.0',
    '豆包 Seedream 3.0',
    '方舟图片生成模型，按张计费。',
    'image',
    'image',
    {
      basis: 'image_count',
      unit: 'image',
      listPriceRmb: 0.2,
      salePriceRmb: 0.2,
      outputKind: 'image',
      inputParams: ['prompt', 'size', 'n'],
    },
    158,
  ),
  ark(
    'doubao-seedance-1.0',
    '豆包 Seedance 1.0',
    '方舟视频生成模型，按输出秒数与分辨率计费。',
    'video',
    'video',
    {
      basis: 'output_duration',
      unit: 'second',
      listPriceRmb: 0.5,
      salePriceRmb: 0.5,
      resolutionTiers: [
        { maxShortEdge: 480, coefficient: 1 },
        { maxShortEdge: 720, coefficient: 1.6 },
        { maxShortEdge: 1080, coefficient: 2.4 },
      ],
      outputKind: 'video',
      inputParams: ['prompt', 'image_url', 'duration', 'resolution'],
    },
    156,
  ),
  ark(
    'doubao-tts-2.0',
    '豆包语音合成 2.0',
    '方舟语音合成，接口 /audio/speech，按字符计费。',
    'audio',
    'tts',
    {
      basis: 'characters',
      unit: 'character',
      unitScale: 10000,
      listPriceRmb: 0.2,
      salePriceRmb: 0.2,
      outputKind: 'audio',
      inputParams: ['text', 'voice', 'format'],
      speech: { mode: 'ark_tts', model: 'doubao-tts-2.0' },
    },
    154,
  ),
];

/** 豆包语音识别：openspeech 直连，按音频时长计费。 */
export const SPEECH_SEED_TOOLS: MediaSeedTool[] = [
  {
    modelKey: 'doubao-asr-2.0',
    displayName: '豆包语音识别 2.0',
    vendor: '豆包语音',
    description: 'openspeech v3 直连，按音频时长计费；凭证与方舟 Key 不同。',
    category: 'audio',
    endpoints: ['/media/tasks'],
    tags: ['豆包语音', 'ASR'],
    sort: 152,
    metering: metering('DoubaoSpeech', 'doubao-asr-2.0', {
      callMode: 'doubao_direct',
      basis: 'audio_duration',
      unit: 'minute',
      listPriceRmb: 0.1,
      salePriceRmb: 0.1,
      outputKind: 'text',
      inputParams: ['audio_url'],
      speech: { mode: 'openspeech_asr', resourceId: 'volc.seedasr.auc' },
    }),
  },
];

export function seedToolsOf(provider: MediaProvider): MediaSeedTool[] {
  if (provider === 'MediaKit') return MEDIAKIT_SEED_TOOLS;
  if (provider === 'VolcengineArk') return ARK_SEED_TOOLS;
  return SPEECH_SEED_TOOLS;
}

export function providerOfProtocol(protocol: string): MediaProvider | null {
  if (protocol === 'mediakit') return 'MediaKit';
  if (protocol === 'ark' || protocol === 'openai') return 'VolcengineArk';
  if (protocol === 'doubao-speech') return 'DoubaoSpeech';
  return null;
}

/** 导入某条上游的工具清单；已存在时只补可展示字段，不覆盖管理员调过的价格。 */
export async function importMediaTools(
  prisma: PrismaService,
  upstreamId: number,
  userId: string,
): Promise<{ created: number; updated: number; skipped: number }> {
  const upstream = await prisma.modelUpstream.findUnique({
    where: { id: upstreamId },
  });
  if (!upstream) return { created: 0, updated: 0, skipped: 0 };
  const provider = providerOfProtocol(upstream.protocol);
  if (!provider) return { created: 0, updated: 0, skipped: 0 };
  const tools = seedToolsOf(provider);
  let created = 0;
  let updated = 0;
  const skipped = 0;
  for (const tool of tools) {
    const existing = await prisma.modelCatalog.findUnique({
      where: {
        provider_modelKey: { provider, modelKey: tool.modelKey },
      },
    });
    const meteringJson = toJsonInput({
      ...tool.metering,
      provider,
    });
    if (!existing) {
      await prisma.modelCatalog.create({
        data: {
          upstreamId,
          provider,
          modelKey: tool.modelKey,
          upstreamModelKey: tool.modelKey,
          displayName: tool.displayName,
          vendor: tool.vendor,
          description: tool.description,
          quotaType: tool.metering.unit === 'token' ? 'TOKEN' : 'CALL',
          billingUnit: tool.metering.unit,
          category: tool.category,
          inputRmbPrice: tool.metering.tokenPricing?.inputRmbPerMillion ?? 0,
          outputRmbPrice: tool.metering.tokenPricing?.outputRmbPerMillion ?? 0,
          callRmbPrice: tool.metering.listPriceRmb,
          minimumRmb: tool.metering.minChargeRmb,
          tiers: toJsonInput([]),
          components: toJsonInput([]),
          metering: meteringJson,
          discountRate: 1,
          modalities: {
            input: ['text', 'image', 'video', 'audio'],
            output: [tool.metering.outputKind],
          },
          endpoints: tool.endpoints,
          tags: tool.tags,
          enabled: false,
          sort: tool.sort,
          remark: '媒体工具初始清单（未核价上架）',
          createdBy: userId,
        },
      });
      created += 1;
      continue;
    }
    await prisma.modelCatalog.update({
      where: { id: existing.id },
      data: {
        upstreamId,
        displayName: tool.displayName,
        vendor: tool.vendor,
        description: tool.description,
        category: tool.category,
        billingUnit: tool.metering.unit,
        endpoints: tool.endpoints,
        tags: tool.tags,
        ...(!Number(existing.inputRmbPrice) && tool.metering.tokenPricing
          ? {
              inputRmbPrice: tool.metering.tokenPricing.inputRmbPerMillion,
              outputRmbPrice: tool.metering.tokenPricing.outputRmbPerMillion,
            }
          : {}),
        ...(!Number(existing.callRmbPrice) && tool.metering.listPriceRmb > 0
          ? {
              callRmbPrice: tool.metering.listPriceRmb,
              minimumRmb: tool.metering.minChargeRmb,
            }
          : {}),
        ...(existing.metering ? {} : { metering: meteringJson }),
      },
    });
    updated += 1;
  }
  return { created, updated, skipped };
}
