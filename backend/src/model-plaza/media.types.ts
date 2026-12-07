/**
 * 模型广场·媒体产品线类型。
 *
 * MediaKit / 火山方舟 / 豆包语音是三条独立产品线：目录里一个模型只属于一个上游，
 * 不把方舟模型挂在 MediaKit 上游下，也不让一条计费行跨产品线。
 */

export const MEDIA_PROVIDERS = [
  'MediaKit',
  'VolcengineArk',
  'DoubaoSpeech',
] as const;

export type MediaProvider = (typeof MEDIA_PROVIDERS)[number];

export type MediaUnit =
  | 'token'
  | 'image'
  | 'second'
  | 'minute'
  | 'call'
  | 'thousand'
  | 'gib'
  | 'character';

export type MediaBasis =
  | 'input_duration'
  | 'output_duration'
  | 'erase_duration'
  | 'mixed_duration'
  | 'success_count'
  | 'image_count'
  | 'image_gib'
  | 'tokens'
  | 'characters'
  | 'audio_duration'
  | 'fixed_call';

export type MediaCallMode =
  'mediakit' | 'ark' | 'doubao_direct' | 'mediakit_proxy';

export type MediaResolutionTier = {
  maxShortEdge: number;
  coefficient: number;
};

export type MediaFpsTier = {
  max: number;
  coefficient: number;
};

export type MediaTokenPricing = {
  modelKey?: string;
  inputRmbPerMillion: number;
  outputRmbPerMillion: number;
  cacheReadRmbPerMillion: number;
  cacheWriteRmbPerMillion: number;
  saleInputRmbPerMillion: number;
  saleOutputRmbPerMillion: number;
  costRate: number;
};

export type MediaSpeechConfig = {
  appId?: string;
  resourceId?: string;
  voiceType?: string;
  /** ark_tts：方舟 /audio/speech；openspeech_asr：豆包语音识别；mediakit_proxy：MediaKit 代理 */
  mode?: 'ark_tts' | 'openspeech_asr' | 'mediakit_proxy';
  api?: string;
  model?: string;
};

export type MediaMetering = {
  provider: MediaProvider;
  tool: string;
  submitPath: string;
  taskPath: string;
  basis: MediaBasis;
  unit: MediaUnit;
  unitScale: number;
  listPriceRmb: number;
  salePriceRmb: number;
  costRate: number;
  minChargeRmb: number;
  maxDurationSec: number;
  callMode: MediaCallMode;
  resolutionTiers: MediaResolutionTier[];
  fpsTiers: MediaFpsTier[];
  versionCoefficients: Record<string, number>;
  inputParams: string[];
  tokenPricing: MediaTokenPricing | null;
  speech: MediaSpeechConfig | null;
  arkApi: 'chat' | 'image' | 'video' | 'tts' | 'asr' | '';
  outputKind: 'video' | 'image' | 'audio' | 'text' | 'file';
};

export type MediaTaskStatus =
  'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';

export type MediaSettleState =
  'RESERVED' | 'SETTLED' | 'REFUNDED' | 'UNKNOWN' | 'FREE';

export type MediaUsageFacts = {
  /** 输入/输出/擦除时长，秒 */
  inputSeconds: number;
  outputSeconds: number;
  eraseSeconds: number;
  count: number;
  textCharacters: number;
  imageGiB: number;
  width: number;
  height: number;
  fps: number;
  resolution: string;
  version: string;
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export const EMPTY_MEDIA_FACTS: MediaUsageFacts = {
  inputSeconds: 0,
  outputSeconds: 0,
  eraseSeconds: 0,
  count: 1,
  textCharacters: 0,
  imageGiB: 0,
  width: 0,
  height: 0,
  fps: 0,
  resolution: '',
  version: '',
  promptTokens: 0,
  completionTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export type MediaCostLine = {
  unit: MediaUnit;
  dimension: string;
  quantity: number;
  unitScale: number;
  coefficient: number;
  listUnitPriceRmb: number;
  saleUnitPriceRmb: number;
  upstreamCostRmb: number;
  saleRmb: number;
  points: number;
  tier: Record<string, unknown>;
};

export type MediaCost = {
  lines: MediaCostLine[];
  points: number;
  rmb: number;
  upstreamCostRmb: number;
  billingUnit: MediaUnit;
  quantity: number;
  coefficient: number;
  note: string;
};

export type MediaEstimate = {
  modelId: number;
  modelKey: string;
  provider: string;
  billingUnit: MediaUnit;
  quantity: number;
  unitScale: number;
  coefficient: number;
  listRmb: number;
  saleRmb: number;
  points: number;
  note: string;
  cost: MediaCost;
};

export type MediaAdapterSubmit = {
  upstreamTaskId: string;
  status: MediaTaskStatus;
  result: Record<string, unknown>;
  bytes?: Buffer;
  contentType?: string;
  expiresAt?: Date | null;
};

export type MediaAdapterQuery = {
  status: MediaTaskStatus;
  result: Record<string, unknown>;
  expiresAt?: Date | null;
  errorCode?: string;
  errorMessage?: string;
};
