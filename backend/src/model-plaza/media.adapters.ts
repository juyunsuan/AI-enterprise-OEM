import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { text } from '../common/api';
import { httpRequest, TransportError } from '../http/transport';
import { OpenspeechClient } from '../content/openspeech.client';
import type {
  MediaAdapterQuery,
  MediaAdapterSubmit,
  MediaMetering,
  MediaTaskStatus,
} from './media.types';

export type MediaCredentials = {
  upstreamId: number;
  provider: string;
  baseUrl: string;
  apiKey: string;
  protocol: string;
  config: Record<string, unknown>;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function baseOf(credentials: MediaCredentials): string {
  return String(credentials.baseUrl || '').replace(/\/+$/, '');
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function jsonOf(body: string, action: string): Record<string, unknown> {
  try {
    return JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new BusinessException(
      ErrorCode.SERVICE_UNAVAILABLE,
      `${action}失败：上游返回的不是合法 JSON`,
    );
  }
}

function upstreamError(
  action: string,
  status: number,
  body: string,
): BusinessException {
  const payload = (() => {
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return {} as Record<string, unknown>;
    }
  })();
  const error = objectOf(payload.error);
  const message =
    text(error.message) || text(payload.message) || text(payload.error);
  return new BusinessException(
    ErrorCode.SERVICE_UNAVAILABLE,
    `${action}失败（HTTP ${status}）${message ? `：${message.slice(0, 160)}` : ''}`,
  );
}

function bearer(apiKey: string) {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
}

async function postJson(
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  operation: string,
  timeoutMs = 120_000,
): Promise<{ status: number; ok: boolean; text: string; headers: Headers }> {
  try {
    const response = await httpRequest<string>(url, {
      method: 'POST',
      headers: bearer(apiKey),
      body: JSON.stringify(body),
      timeoutMs,
      readAs: 'text',
      operation,
    });
    return {
      status: response.status,
      ok: response.ok,
      text: response.data,
      headers: response.headers,
    };
  } catch (error) {
    if (error instanceof TransportError) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '上游不可达或超时',
      );
    }
    throw error;
  }
}

async function getJson(
  url: string,
  apiKey: string,
  operation: string,
  timeoutMs = 30_000,
): Promise<{ status: number; ok: boolean; text: string }> {
  try {
    const response = await httpRequest<string>(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      timeoutMs,
      readAs: 'text',
      operation,
    });
    return { status: response.status, ok: response.ok, text: response.data };
  } catch (error) {
    if (error instanceof TransportError) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '上游不可达或超时',
      );
    }
    throw error;
  }
}

function statusOf(raw: unknown, provider: 'mediakit' | 'ark'): MediaTaskStatus {
  const status = text(raw).toLowerCase();
  if (provider === 'ark') {
    if (status === 'queued' || status === 'pending') return 'QUEUED';
    if (status === 'running' || status === 'processing') return 'RUNNING';
    if (
      status === 'succeeded' ||
      status === 'success' ||
      status === 'completed'
    )
      return 'SUCCEEDED';
    if (status === 'failed' || status === 'cancelled' || status === 'error')
      return 'FAILED';
    return 'UNKNOWN';
  }
  if (status === 'running' || status === 'queued' || status === 'pending')
    return 'RUNNING';
  if (status === 'completed' || status === 'succeeded') return 'SUCCEEDED';
  if (status === 'failed' || status === 'error') return 'FAILED';
  return 'UNKNOWN';
}

/** 火山 AI MediaKit：/tools/* 提交 + /tasks/{id} 查询。 */
export class MediaKitAdapter {
  constructor(private readonly credentials: MediaCredentials) {}

  private base() {
    return baseOf(this.credentials);
  }

  async submit(
    metering: MediaMetering,
    input: Record<string, unknown>,
    callbackUrl: string,
  ): Promise<MediaAdapterSubmit> {
    const path = metering.submitPath || `/tools/${metering.tool}`;
    const body: Record<string, unknown> = { ...input };
    if (callbackUrl) body.callback_url = callbackUrl;
    const response = await postJson(
      `${this.base()}${path}`,
      this.credentials.apiKey,
      body,
      'model-plaza:media-submit',
    );
    if (!response.ok) {
      throw upstreamError('提交 MediaKit 任务', response.status, response.text);
    }
    const payload = jsonOf(response.text, '提交 MediaKit 任务');
    if (payload.success === false) {
      throw upstreamError('提交 MediaKit 任务', 200, response.text);
    }
    const result = objectOf(payload.result || payload);
    const taskId =
      text(result.task_id) || text(payload.task_id) || text(result.id);
    const direct = text(
      result.video_url || result.image_url || result.audio_url || result.url,
    );
    return {
      upstreamTaskId: taskId,
      status: taskId ? 'QUEUED' : 'SUCCEEDED',
      result: direct ? { ...result, url: direct } : result,
      expiresAt: taskId ? null : new Date(Date.now() + 24 * 3600_000),
    };
  }

  async query(taskId: string): Promise<MediaAdapterQuery> {
    const response = await getJson(
      `${this.base()}/tasks/${encodeURIComponent(taskId)}`,
      this.credentials.apiKey,
      'model-plaza:media-query',
    );
    if (!response.ok) {
      return {
        status: 'UNKNOWN',
        result: {},
        errorMessage: `MediaKit 任务查询失败（HTTP ${response.status}）`,
      };
    }
    const payload = jsonOf(response.text, '查询 MediaKit 任务');
    if (payload.success === false) {
      return {
        status: 'UNKNOWN',
        result: {},
        errorMessage:
          text(objectOf(payload.error).message) || 'MediaKit 查询失败',
      };
    }
    return {
      status: statusOf(payload.status, 'mediakit'),
      result: objectOf(payload.result),
      expiresAt: Number(payload.expires_at)
        ? new Date(Number(payload.expires_at) * 1000)
        : null,
      errorMessage: text(objectOf(payload.error).message),
    };
  }

  /** 探测视频元信息：拿不到时长时用于预扣估算。 */
  async probeVideo(videoUrl: string): Promise<Record<string, unknown> | null> {
    return this.probe('/tools/probe-video-metadata', 'video_url', videoUrl);
  }

  /** 探测音频元信息：音频工具与视频元信息共用计费单元。 */
  async probeAudio(audioUrl: string): Promise<Record<string, unknown> | null> {
    return this.probe('/tools/probe-audio-metadata', 'audio_url', audioUrl);
  }

  private async probe(
    path: string,
    field: string,
    url: string,
  ): Promise<Record<string, unknown> | null> {
    if (!url) return null;
    const submitted = await this.submit(
      {
        provider: 'MediaKit',
        tool: path.split('/').pop() || 'probe',
        submitPath: path,
        taskPath: '',
        basis: 'success_count',
        unit: 'thousand',
        unitScale: 1000,
        listPriceRmb: 0.1,
        salePriceRmb: 0.1,
        costRate: 1,
        minChargeRmb: 0,
        maxDurationSec: 0,
        callMode: 'mediakit',
        resolutionTiers: [],
        fpsTiers: [],
        versionCoefficients: {},
        inputParams: [],
        tokenPricing: null,
        speech: null,
        arkApi: '',
        outputKind: 'file',
      },
      { [field]: url },
      '',
    );
    if (submitted.status === 'SUCCEEDED') return submitted.result;
    if (!submitted.upstreamTaskId) return null;
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await sleep(3000);
      const query = await this.query(submitted.upstreamTaskId);
      if (query.status === 'SUCCEEDED') return query.result;
      if (query.status === 'FAILED' || query.status === 'UNKNOWN') return null;
    }
    return null;
  }

  /** MediaKit MaaS 代理：豆包语音/方舟能力的可选统一入口。 */
  async callMaasProxy(
    api: string,
    input: Record<string, unknown>,
    callbackUrl: string,
  ): Promise<MediaAdapterSubmit> {
    const body: Record<string, unknown> = { api, ...input };
    if (callbackUrl) body.callback_url = callbackUrl;
    const response = await postJson(
      `${this.base()}/tools/call-maas-proxy`,
      this.credentials.apiKey,
      body,
      'model-plaza:media-maas-proxy',
    );
    if (!response.ok) {
      throw upstreamError(
        '提交 MediaKit 代理任务',
        response.status,
        response.text,
      );
    }
    const payload = jsonOf(response.text, '提交 MediaKit 代理任务');
    if (payload.success === false) {
      throw upstreamError('提交 MediaKit 代理任务', 200, response.text);
    }
    return {
      upstreamTaskId: text(payload.task_id),
      status: 'QUEUED',
      result: objectOf(payload.result),
    };
  }
}

/** 火山方舟：Chat / 图片 / 视频生成 / TTS。 */
export class ArkAdapter {
  constructor(private readonly credentials: MediaCredentials) {}

  private base() {
    return baseOf(this.credentials);
  }

  private modelOf(metering: MediaMetering, input: Record<string, unknown>) {
    return (
      text(input.model) ||
      metering.tokenPricing?.modelKey ||
      text(this.credentials.config.defaultModel)
    );
  }

  async submit(
    metering: MediaMetering,
    input: Record<string, unknown>,
    _callbackUrl = '',
  ): Promise<MediaAdapterSubmit> {
    void _callbackUrl;
    const api =
      metering.arkApi ||
      (metering.outputKind === 'video'
        ? 'video'
        : metering.outputKind === 'image'
          ? 'image'
          : metering.outputKind === 'audio'
            ? 'tts'
            : 'chat');
    if (api === 'tts') {
      return this.tts(metering, input);
    }
    if (api === 'video') {
      return this.video(metering, input);
    }
    const path = api === 'image' ? '/images/generations' : '/chat/completions';
    const model = this.modelOf(metering, input);
    const body = {
      ...input,
      ...(model ? { model } : {}),
    };
    const response = await postJson(
      `${this.base()}${path}`,
      this.credentials.apiKey,
      body,
      'model-plaza:ark-submit',
      300_000,
    );
    if (!response.ok) {
      throw upstreamError('方舟调用', response.status, response.text);
    }
    return {
      upstreamTaskId: '',
      status: 'SUCCEEDED',
      result: jsonOf(response.text, '方舟调用'),
    };
  }

  private async video(
    metering: MediaMetering,
    input: Record<string, unknown>,
  ): Promise<MediaAdapterSubmit> {
    const model = this.modelOf(metering, input);
    const content = Array.isArray(input.content)
      ? input.content
      : [
          ...(text(input.prompt) || text(input.text)
            ? [{ type: 'text', text: text(input.prompt) || text(input.text) }]
            : []),
          ...(text(input.image_url)
            ? [{ type: 'image_url', image_url: { url: text(input.image_url) } }]
            : []),
        ];
    const body: Record<string, unknown> = {
      ...input,
      ...(model ? { model } : {}),
      content,
    };
    delete body.prompt;
    const response = await postJson(
      `${this.base()}/contents/generations/tasks`,
      this.credentials.apiKey,
      body,
      'model-plaza:ark-video-submit',
    );
    if (!response.ok) {
      throw upstreamError('方舟视频生成提交', response.status, response.text);
    }
    const payload = jsonOf(response.text, '方舟视频生成提交');
    return {
      upstreamTaskId: text(payload.id) || text(payload.task_id),
      status: 'QUEUED',
      result: payload,
    };
  }

  private async tts(
    metering: MediaMetering,
    input: Record<string, unknown>,
  ): Promise<MediaAdapterSubmit> {
    const model = this.modelOf(metering, input);
    const response = await httpRequest<Uint8Array>(
      `${this.base()}/audio/speech`,
      {
        method: 'POST',
        headers: bearer(this.credentials.apiKey),
        body: JSON.stringify({
          model,
          input: text(input.text) || text(input.input),
          voice: text(input.voice) || metering.speech?.voiceType || undefined,
          response_format: text(input.format) || 'mp3',
        }),
        timeoutMs: 300_000,
        readAs: 'bytes',
        operation: 'model-plaza:ark-tts',
      },
    );
    if (!response.ok) {
      throw upstreamError(
        '方舟语音合成',
        response.status,
        new TextDecoder().decode(response.data),
      );
    }
    return {
      upstreamTaskId: '',
      status: 'SUCCEEDED',
      result: {},
      bytes: Buffer.from(response.data),
      contentType: response.headers.get('content-type') || 'audio/mpeg',
    };
  }

  async query(taskId: string): Promise<MediaAdapterQuery> {
    const response = await getJson(
      `${this.base()}/contents/generations/tasks/${encodeURIComponent(taskId)}`,
      this.credentials.apiKey,
      'model-plaza:ark-video-query',
    );
    if (!response.ok) {
      return {
        status: 'UNKNOWN',
        result: {},
        errorMessage: `方舟任务查询失败（HTTP ${response.status}）`,
      };
    }
    const payload = jsonOf(response.text, '查询方舟任务');
    return {
      status: statusOf(payload.status, 'ark'),
      result: payload,
      errorMessage: text(objectOf(payload.error).message),
    };
  }
}

/** 豆包语音识别：openspeech v3 直连（独立于方舟 Key）。 */
export class SpeechAdapter {
  constructor(private readonly credentials: MediaCredentials) {}

  async submit(
    metering: MediaMetering,
    input: Record<string, unknown>,
    _callbackUrl = '',
  ): Promise<MediaAdapterSubmit> {
    void _callbackUrl;
    const audioUrl =
      text(input.audio_url) ||
      text(input.audioUrl) ||
      text(input.url) ||
      text(input.video_url);
    if (!audioUrl) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '豆包语音识别需要 audio_url（公网可访问的音频地址）',
      );
    }
    const model =
      text(input.model) ||
      metering.speech?.model ||
      text(this.credentials.config.defaultModel);
    const textOut = await new OpenspeechClient(
      this.credentials.apiKey,
    ).transcribe({
      audioUrl,
      model,
    });
    return {
      upstreamTaskId: '',
      status: 'SUCCEEDED',
      result: { text: textOut },
    };
  }

  query(_taskId: string): Promise<MediaAdapterQuery> {
    void _taskId;
    return Promise.resolve({ status: 'SUCCEEDED', result: {} });
  }
}

export function adapterOf(
  credentials: MediaCredentials,
  metering: MediaMetering,
): MediaKitAdapter | ArkAdapter | SpeechAdapter {
  if (
    metering.callMode === 'mediakit' ||
    metering.callMode === 'mediakit_proxy'
  ) {
    return new MediaKitAdapter(credentials);
  }
  if (metering.callMode === 'ark') return new ArkAdapter(credentials);
  if (metering.callMode === 'doubao_direct')
    return new SpeechAdapter(credentials);
  if (credentials.protocol === 'mediakit')
    return new MediaKitAdapter(credentials);
  if (credentials.protocol === 'ark') return new ArkAdapter(credentials);
  if (credentials.protocol === 'doubao-speech')
    return new SpeechAdapter(credentials);
  return new ArkAdapter(credentials);
}
