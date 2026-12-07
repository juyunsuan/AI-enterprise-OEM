import { ledgerPoints, round6 } from './model-plaza.pricing';
import { EMPTY_MEDIA_FACTS, MEDIA_PROVIDERS } from './media.types';
import type {
  MediaBasis,
  MediaCallMode,
  MediaCost,
  MediaCostLine,
  MediaEstimate,
  MediaMetering,
  MediaProvider,
  MediaTokenPricing,
  MediaUnit,
  MediaUsageFacts,
} from './media.types';

const UNITS: MediaUnit[] = [
  'token',
  'image',
  'second',
  'minute',
  'call',
  'thousand',
  'gib',
  'character',
];

const BASES: MediaBasis[] = [
  'input_duration',
  'output_duration',
  'erase_duration',
  'mixed_duration',
  'success_count',
  'image_count',
  'image_gib',
  'tokens',
  'characters',
  'audio_duration',
  'fixed_call',
];

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function ratio(value: unknown, fallback = 1): number {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function providerOf(value: unknown): MediaProvider {
  const raw = text(value);
  return (MEDIA_PROVIDERS as readonly string[]).includes(raw)
    ? (raw as MediaProvider)
    : 'MediaKit';
}

function unitOf(value: unknown, fallback: MediaUnit): MediaUnit {
  const raw = text(value).toLowerCase();
  return (UNITS as string[]).includes(raw) ? (raw as MediaUnit) : fallback;
}

function basisOf(value: unknown): MediaBasis {
  const raw = text(value).toLowerCase();
  return (BASES as string[]).includes(raw)
    ? (raw as MediaBasis)
    : 'success_count';
}

function callModeOf(value: unknown, provider: MediaProvider): MediaCallMode {
  const raw = text(value).toLowerCase();
  if (
    raw === 'mediakit' ||
    raw === 'ark' ||
    raw === 'doubao_direct' ||
    raw === 'mediakit_proxy'
  ) {
    return raw;
  }
  if (provider === 'VolcengineArk') return 'ark';
  if (provider === 'DoubaoSpeech') return 'doubao_direct';
  return 'mediakit';
}

function tokenPricingOf(value: unknown): MediaTokenPricing | null {
  const raw = objectOf(value);
  if (!Object.keys(raw).length) return null;
  const listInput = num(raw.inputRmbPerMillion);
  const listOutput = num(raw.outputRmbPerMillion);
  if (!(listInput > 0) && !(listOutput > 0)) return null;
  return {
    modelKey: text(raw.modelKey) || undefined,
    inputRmbPerMillion: listInput,
    outputRmbPerMillion: listOutput,
    cacheReadRmbPerMillion: num(raw.cacheReadRmbPerMillion),
    cacheWriteRmbPerMillion: num(raw.cacheWriteRmbPerMillion),
    saleInputRmbPerMillion: num(raw.saleInputRmbPerMillion) || listInput,
    saleOutputRmbPerMillion: num(raw.saleOutputRmbPerMillion) || listOutput,
    costRate: ratio(raw.costRate, 1),
  };
}

function speechOf(value: unknown): MediaMetering['speech'] {
  const raw = objectOf(value);
  if (!Object.keys(raw).length) return null;
  const mode = text(raw.mode).toLowerCase();
  return {
    appId: text(raw.appId) || undefined,
    resourceId: text(raw.resourceId) || undefined,
    voiceType: text(raw.voiceType) || undefined,
    mode:
      mode === 'ark_tts' ||
      mode === 'openspeech_asr' ||
      mode === 'mediakit_proxy'
        ? mode
        : undefined,
    api: text(raw.api) || undefined,
    model: text(raw.model) || undefined,
  };
}

/** 把目录里的 metering JSON 归一成可计算结构；脏数据用安全默认值。 */
export function parseMediaMetering(
  raw: unknown,
  providerFallback: MediaProvider = 'MediaKit',
  toolFallback = '',
): MediaMetering {
  const bag = objectOf(raw);
  const provider = providerOf(bag.provider || providerFallback);
  const unit = unitOf(
    bag.unit,
    provider === 'VolcengineArk' ? 'token' : 'call',
  );
  const resolutionTiers = arrayOf(bag.resolutionTiers)
    .map((item) => {
      const row = objectOf(item);
      return {
        maxShortEdge: num(row.maxShortEdge),
        coefficient: num(row.coefficient),
      };
    })
    .filter((item) => item.maxShortEdge > 0 && item.coefficient > 0)
    .sort((a, b) => a.maxShortEdge - b.maxShortEdge);
  const fpsTiers = arrayOf(bag.fpsTiers)
    .map((item) => {
      const row = objectOf(item);
      return { max: num(row.max), coefficient: num(row.coefficient) };
    })
    .filter((item) => item.max > 0 && item.coefficient > 0)
    .sort((a, b) => a.max - b.max);
  const versions: Record<string, number> = {};
  for (const [key, value] of Object.entries(
    objectOf(bag.versionCoefficients),
  )) {
    const coefficient = num(value);
    if (key && coefficient > 0) versions[key.toLowerCase()] = coefficient;
  }
  const listPrice = num(bag.listPriceRmb);
  const salePrice = num(bag.salePriceRmb) || listPrice;
  return {
    provider,
    tool: text(bag.tool) || toolFallback,
    submitPath: text(bag.submitPath),
    taskPath: text(bag.taskPath),
    basis: basisOf(bag.basis),
    unit,
    unitScale: ratio(bag.unitScale, defaultUnitScale(unit)),
    listPriceRmb: listPrice,
    salePriceRmb: salePrice,
    costRate: ratio(bag.costRate, 1),
    minChargeRmb: num(bag.minChargeRmb),
    maxDurationSec: num(bag.maxDurationSec) || 1800,
    callMode: callModeOf(bag.callMode, provider),
    resolutionTiers,
    fpsTiers,
    versionCoefficients: versions,
    inputParams: arrayOf(bag.inputParams)
      .map((item) => text(item))
      .filter(Boolean),
    tokenPricing: tokenPricingOf(bag.tokenPricing),
    speech: speechOf(bag.speech),
    arkApi: ['chat', 'image', 'video', 'tts', 'asr'].includes(
      text(bag.arkApi).toLowerCase(),
    )
      ? (text(bag.arkApi).toLowerCase() as MediaMetering['arkApi'])
      : '',
    outputKind: ['video', 'image', 'audio', 'text', 'file'].includes(
      text(bag.outputKind).toLowerCase(),
    )
      ? (text(bag.outputKind).toLowerCase() as MediaMetering['outputKind'])
      : 'file',
  };
}

export function defaultUnitScale(unit: MediaUnit): number {
  if (unit === 'token') return 1_000_000;
  if (unit === 'thousand') return 1000;
  if (unit === 'minute') return 60;
  if (unit === 'gib') return 1;
  return 1;
}

/** 公开计价说明：不带 costRate / 采购折扣。 */
export function mediaMetaOf(metering: MediaMetering) {
  return {
    provider: metering.provider,
    tool: metering.tool,
    basis: metering.basis,
    unit: metering.unit,
    unitScale: metering.unitScale,
    listPriceRmb: metering.listPriceRmb,
    salePriceRmb: metering.salePriceRmb,
    minChargeRmb: metering.minChargeRmb,
    maxDurationSec: metering.maxDurationSec,
    callMode: metering.callMode,
    resolutionTiers: metering.resolutionTiers,
    fpsTiers: metering.fpsTiers,
    versionCoefficients: metering.versionCoefficients,
    inputParams: metering.inputParams,
  };
}

function shortEdgeOf(
  resolution: string,
  width: number,
  height: number,
): number {
  if (width > 0 && height > 0) return Math.min(width, height);
  const raw = resolution.trim().toLowerCase();
  if (!raw) return 0;
  const size = /(\d+)\s*[x×*]\s*(\d+)/.exec(raw);
  if (size) return Math.min(Number(size[1]), Number(size[2]));
  const p = /(\d+)\s*p/.exec(raw);
  if (p) return Number(p[1]);
  const k = /(\d+(?:\.\d+)?)\s*k/.exec(raw);
  if (k) return Math.round(Number(k[1]) * 1000);
  return 0;
}

function resolutionCoefficient(
  metering: MediaMetering,
  facts: MediaUsageFacts,
): number {
  if (!metering.resolutionTiers.length) return 1;
  const shortEdge = shortEdgeOf(facts.resolution, facts.width, facts.height);
  if (!(shortEdge > 0)) return 1;
  for (const tier of metering.resolutionTiers) {
    if (shortEdge <= tier.maxShortEdge) return tier.coefficient;
  }
  return metering.resolutionTiers[metering.resolutionTiers.length - 1]
    .coefficient;
}

function fpsCoefficient(
  metering: MediaMetering,
  facts: MediaUsageFacts,
): number {
  if (!metering.fpsTiers.length || !(facts.fps > 0)) return 1;
  for (const tier of metering.fpsTiers) {
    if (facts.fps <= tier.max) return tier.coefficient;
  }
  return metering.fpsTiers[metering.fpsTiers.length - 1].coefficient;
}

function versionCoefficient(
  metering: MediaMetering,
  facts: MediaUsageFacts,
): number {
  const key = facts.version.trim().toLowerCase();
  if (!key) return 1;
  return metering.versionCoefficients[key] ?? 1;
}

function coefficientOf(
  metering: MediaMetering,
  facts: MediaUsageFacts,
): number {
  return round6(
    resolutionCoefficient(metering, facts) *
      fpsCoefficient(metering, facts) *
      versionCoefficient(metering, facts),
  );
}

function secondsOf(input: Record<string, unknown>): {
  input: number;
  output: number;
  erase: number;
  mixed: number;
} {
  const direct = (key: string) => num(input[key]);
  const segments = arrayOf(input.time_segment_filter ?? input.timeSegments);
  let erase = 0;
  for (const item of segments) {
    if (Array.isArray(item) && item.length >= 2) {
      const start = Number(item[0]);
      const end = Number(item[1]);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        erase += end - start;
      }
      continue;
    }
    const row = objectOf(item);
    const start = Number(row.start ?? row.start_time ?? row.begin);
    const end = Number(row.end ?? row.end_time ?? row.finish);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      erase += end - start;
    }
  }
  const inputSeconds =
    direct('input_duration') ||
    direct('inputDuration') ||
    direct('duration') ||
    direct('duration_sec') ||
    direct('seconds');
  const outputSeconds =
    direct('output_duration') || direct('outputDuration') || inputSeconds;
  const mixed = num(input.mixed_duration) || inputSeconds + outputSeconds;
  return {
    input: inputSeconds,
    output: outputSeconds,
    erase: erase || direct('erase_duration') || direct('eraseDuration'),
    mixed,
  };
}

function dimensionsOf(input: Record<string, unknown>): {
  width: number;
  height: number;
  resolution: string;
} {
  const size = text(input.size);
  const matched = /(\d+)\s*[x×*]\s*(\d+)/.exec(size);
  return {
    width: num(input.width) || (matched ? Number(matched[1]) : 0),
    height: num(input.height) || (matched ? Number(matched[2]) : 0),
    resolution:
      text(input.resolution) ||
      text(input.video_resolution) ||
      (matched ? size : ''),
  };
}

/** 请求体 → 初始计量事实；结果返回后再用 mergeResult 覆盖。 */
export function factsFromInput(
  input: Record<string, unknown>,
  metering: MediaMetering,
): MediaUsageFacts {
  void metering;
  const seconds = secondsOf(input);
  const dims = dimensionsOf(input);
  const images = arrayOf(input.images ?? input.image_urls);
  const count =
    num(input.n) ||
    num(input.count) ||
    num(input.image_count) ||
    (images.length ? images.length : 0) ||
    1;
  const bodyText =
    text(input.text) ||
    text(input.input) ||
    text(input.prompt) ||
    text(input.ssml);
  const gib =
    num(input.image_gib) ||
    num(input.gib) ||
    (num(input.bytes) ? num(input.bytes) / 1_000_000_000 : 0);
  return {
    ...EMPTY_MEDIA_FACTS,
    inputSeconds: seconds.input,
    outputSeconds: seconds.output,
    eraseSeconds: seconds.erase,
    count,
    textCharacters: bodyText.length,
    imageGiB: gib,
    width: dims.width,
    height: dims.height,
    resolution: dims.resolution,
    fps: num(input.fps) || num(input.frame_rate),
    version:
      text(input.version) ||
      text(input.mode) ||
      text(input.toolVersion) ||
      text(input.quality),
    promptTokens: num(input.prompt_tokens) || num(input.promptTokens),
    completionTokens:
      num(input.completion_tokens) ||
      num(input.completionTokens) ||
      num(input.max_tokens),
  };
}

function tokenFacts(result: Record<string, unknown>) {
  const usage = objectOf(result.usage);
  const tokenUsage = objectOf(result.token_usage);
  const pick = (bag: Record<string, unknown>, ...keys: string[]) => {
    for (const key of keys) {
      const value = num(bag[key]);
      if (value > 0) return value;
    }
    return 0;
  };
  return {
    promptTokens:
      pick(tokenUsage, 'input_tokens', 'prompt_tokens', 'inputTokens') ||
      pick(usage, 'prompt_tokens', 'input_tokens'),
    completionTokens:
      pick(tokenUsage, 'output_tokens', 'completion_tokens', 'outputTokens') ||
      pick(usage, 'completion_tokens', 'output_tokens'),
    cacheReadTokens: pick(
      usage,
      'cache_read_input_tokens',
      'cache_read_tokens',
    ),
    cacheWriteTokens: pick(
      usage,
      'cache_creation_input_tokens',
      'cache_write_tokens',
    ),
  };
}

/** 上游结果 → 实际计量事实；保留请求里的分辨率/版本作为兜底。 */
export function mergeResultFacts(
  base: MediaUsageFacts,
  result: Record<string, unknown>,
): MediaUsageFacts {
  const usageBag = objectOf(result.usage);
  const contentBag = objectOf(result.content);
  const outputBag = objectOf(result.output);
  const merged = { ...result, ...usageBag, ...contentBag, ...outputBag };
  const seconds = secondsOf(merged);
  const dims = dimensionsOf(merged);
  const tokens = tokenFacts(result);
  const images = arrayOf(result.images ?? result.data);
  const count =
    num(result.image_count) ||
    num(result.video_count) ||
    num(result.count) ||
    (images.length ? images.length : 0);
  const textOut =
    text(result.text) || text(result.transcript) || text(result.content) || '';
  return {
    ...base,
    inputSeconds: seconds.input || base.inputSeconds,
    outputSeconds: seconds.output || seconds.input || base.outputSeconds,
    eraseSeconds: seconds.erase || base.eraseSeconds,
    count: count || base.count,
    textCharacters: base.textCharacters || textOut.length,
    width: dims.width || base.width,
    height: dims.height || base.height,
    resolution: dims.resolution || base.resolution,
    fps: num(merged.fps) || base.fps,
    version: text(merged.version) || text(merged.mode) || base.version,
    promptTokens: tokens.promptTokens || base.promptTokens,
    completionTokens: tokens.completionTokens || base.completionTokens,
    cacheReadTokens: tokens.cacheReadTokens || base.cacheReadTokens,
    cacheWriteTokens: tokens.cacheWriteTokens || base.cacheWriteTokens,
  };
}

function quantityOf(
  metering: MediaMetering,
  facts: MediaUsageFacts,
): { quantity: number; dimension: string } {
  switch (metering.basis) {
    case 'input_duration':
      return { quantity: facts.inputSeconds, dimension: 'input_duration' };
    case 'output_duration':
      return { quantity: facts.outputSeconds, dimension: 'output_duration' };
    case 'erase_duration':
      return {
        quantity: facts.eraseSeconds || facts.outputSeconds,
        dimension: 'erase_duration',
      };
    case 'mixed_duration':
      return {
        quantity: facts.inputSeconds + facts.outputSeconds,
        dimension: 'mixed_duration',
      };
    case 'audio_duration':
      return { quantity: facts.inputSeconds, dimension: 'audio_duration' };
    case 'image_count':
      return { quantity: facts.count, dimension: 'image_count' };
    case 'image_gib':
      return { quantity: facts.imageGiB, dimension: 'image_gib' };
    case 'characters':
      return { quantity: facts.textCharacters, dimension: 'characters' };
    case 'tokens':
      return {
        quantity: facts.promptTokens + facts.completionTokens,
        dimension: 'tokens',
      };
    case 'fixed_call':
      return { quantity: 1, dimension: 'call' };
    case 'success_count':
    default:
      return { quantity: facts.count || 1, dimension: 'success_count' };
  }
}

function lineOf(input: {
  metering: MediaMetering;
  unit: MediaUnit;
  dimension: string;
  quantity: number;
  unitScale: number;
  coefficient: number;
  listPrice: number;
  salePrice: number;
  tier: Record<string, unknown>;
  minCharge?: number;
}): MediaCostLine {
  const quantity = Math.max(0, input.quantity);
  const billUnits = quantity / Math.max(0.000001, input.unitScale);
  let listRmb = billUnits * input.coefficient * input.listPrice;
  let saleRmb = billUnits * input.coefficient * input.salePrice;
  const minimum = input.minCharge ?? 0;
  if (minimum > 0 && saleRmb < minimum) {
    const scale = saleRmb > 0 ? minimum / saleRmb : 1;
    saleRmb = minimum;
    listRmb = listRmb * scale;
  }
  listRmb = round6(listRmb);
  saleRmb = round6(saleRmb);
  return {
    unit: input.unit,
    dimension: input.dimension,
    quantity,
    unitScale: input.unitScale,
    coefficient: input.coefficient,
    listUnitPriceRmb: round6(input.listPrice),
    saleUnitPriceRmb: round6(input.salePrice),
    upstreamCostRmb: round6(listRmb * input.metering.costRate),
    saleRmb,
    points: ledgerPoints(saleRmb * 0), // 由调用方按汇率补齐
    tier: input.tier,
  };
}

function tokenLines(
  metering: MediaMetering,
  facts: MediaUsageFacts,
): MediaCostLine[] {
  const pricing = metering.tokenPricing;
  if (!pricing) return [];
  const rows: {
    dimension: string;
    quantity: number;
    listPrice: number;
    salePrice: number;
  }[] = [
    {
      dimension: 'token_in',
      quantity: facts.promptTokens,
      listPrice: pricing.inputRmbPerMillion,
      salePrice: pricing.saleInputRmbPerMillion,
    },
    {
      dimension: 'token_out',
      quantity: facts.completionTokens,
      listPrice: pricing.outputRmbPerMillion,
      salePrice: pricing.saleOutputRmbPerMillion,
    },
    {
      dimension: 'cache_read',
      quantity: facts.cacheReadTokens,
      listPrice: pricing.cacheReadRmbPerMillion,
      salePrice: pricing.cacheReadRmbPerMillion,
    },
    {
      dimension: 'cache_write',
      quantity: facts.cacheWriteTokens,
      listPrice: pricing.cacheWriteRmbPerMillion,
      salePrice: pricing.cacheWriteRmbPerMillion,
    },
  ];
  return rows
    .filter((row) => row.quantity > 0 && row.listPrice > 0)
    .map((row) =>
      lineOf({
        metering,
        unit: 'token',
        dimension: row.dimension,
        quantity: row.quantity,
        unitScale: 1_000_000,
        coefficient: 1,
        listPrice: row.listPrice,
        salePrice: row.salePrice,
        tier: {},
      }),
    );
}

/** 计算一次媒体调用成本；rate 是 1 元人民币对应的积分。 */
export function computeMediaCost(
  metering: MediaMetering,
  rate: number,
  facts: MediaUsageFacts,
): MediaCost {
  const primary = quantityOf(metering, facts);
  const coefficient = coefficientOf(metering, facts);
  const tier = {
    resolution: facts.resolution,
    width: facts.width,
    height: facts.height,
    fps: facts.fps,
    version: facts.version,
  };
  const lines: MediaCostLine[] = [];
  if (metering.listPriceRmb > 0 || metering.salePriceRmb > 0) {
    lines.push(
      lineOf({
        metering,
        unit: metering.unit,
        dimension: primary.dimension,
        quantity: primary.quantity,
        unitScale: metering.unitScale,
        coefficient,
        listPrice: metering.listPriceRmb,
        salePrice: metering.salePriceRmb,
        tier,
        minCharge: metering.minChargeRmb,
      }),
    );
  }
  lines.push(...tokenLines(metering, facts));
  const ratio = Number.isFinite(rate) && rate > 0 ? rate : 0;
  for (const line of lines) {
    line.points = ledgerPoints(line.saleRmb * ratio);
  }
  const totalPoints = Number(
    lines.reduce((sum, line) => sum + line.points, 0).toFixed(4),
  );
  const totalSale = round6(lines.reduce((sum, line) => sum + line.saleRmb, 0));
  const totalList = round6(
    lines.reduce(
      (sum, line) =>
        sum +
        line.listUnitPriceRmb *
          (line.quantity / line.unitScale) *
          line.coefficient,
      0,
    ),
  );
  const upstreamCost = round6(
    lines.reduce((sum, line) => sum + line.upstreamCostRmb, 0),
  );
  const primaryLine = lines[0];
  const noteParts: string[] = [];
  if (primaryLine) {
    noteParts.push(
      `${primaryLine.quantity.toFixed(3)} ${unitLabel(metering.unit)} × 系数 ${coefficient}`,
    );
  }
  const tokenCount = facts.promptTokens + facts.completionTokens;
  if (tokenCount > 0) noteParts.push(`Token ${tokenCount}`);
  return {
    lines,
    points: totalPoints,
    rmb: totalSale || totalList,
    upstreamCostRmb: upstreamCost,
    billingUnit: primaryLine?.unit ?? 'token',
    quantity: primaryLine?.quantity ?? tokenCount,
    coefficient,
    note: noteParts.join('；'),
  };
}

function unitLabel(unit: MediaUnit): string {
  if (unit === 'minute') return '分钟';
  if (unit === 'second') return '秒';
  if (unit === 'thousand') return '千次';
  if (unit === 'image') return '张';
  if (unit === 'gib') return 'GiB';
  if (unit === 'character') return '字符';
  if (unit === 'token') return 'Token';
  return '次';
}

export function estimateMedia(
  model: { id: number; modelKey: string; provider: string },
  metering: MediaMetering,
  rate: number,
  input: Record<string, unknown>,
): MediaEstimate {
  const facts = factsFromInput(input, metering);
  const cost = computeMediaCost(metering, rate, facts);
  const primary = cost.lines[0];
  return {
    modelId: model.id,
    modelKey: model.modelKey,
    provider: model.provider,
    billingUnit: cost.billingUnit,
    quantity: cost.quantity,
    unitScale: primary?.unitScale ?? metering.unitScale,
    coefficient: cost.coefficient,
    listRmb: cost.lines.reduce(
      (sum, line) =>
        sum +
        line.listUnitPriceRmb *
          (line.quantity / line.unitScale) *
          line.coefficient,
      0,
    ),
    saleRmb: cost.rmb,
    points: cost.points,
    note: cost.note,
    cost,
  };
}

export function settleMedia(
  metering: MediaMetering,
  rate: number,
  input: Record<string, unknown>,
  result: Record<string, unknown>,
): MediaCost {
  const facts = mergeResultFacts(factsFromInput(input, metering), result);
  return computeMediaCost(metering, rate, facts);
}

/** 需要探测时长时返回 true：请求里没有任何时长线索。 */
export function needsDurationProbe(
  metering: MediaMetering,
  input: Record<string, unknown>,
): boolean {
  if (
    metering.basis !== 'input_duration' &&
    metering.basis !== 'output_duration' &&
    metering.basis !== 'erase_duration' &&
    metering.basis !== 'mixed_duration' &&
    metering.basis !== 'audio_duration'
  ) {
    return false;
  }
  const facts = factsFromInput(input, metering);
  return !(
    facts.inputSeconds > 0 ||
    facts.outputSeconds > 0 ||
    facts.eraseSeconds > 0
  );
}
