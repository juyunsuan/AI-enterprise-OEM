/**
 * 页内 fetch 中继：在页面上下文里包住 `window.fetch`，把站点**自己发出**的那条会话响应
 * 逐块抄一份回本机。
 *
 * 为什么这样取：两站都要页面自己算签名/PoW（DeepSeek 每轮 PoW、文心每条消息 `X-Chat-Message`），
 * 离线重放等于长期复刻私有算法；而 CDP 的 `Network.getResponseBody` 拿不到分块增量
 * （实验里复读长度恒定）。包住页面自己的 fetch 既能保住签名与 Cookie，又能拿到真流式。
 *
 * 页面侧只旁听不改写：响应体 `tee()` 一路原样交还站点，另一路进队列给宿主。
 */

/** 队列在 `window` 上的键名；同页多次注入靠它去重。 */
export const RELAY_STATE_KEY = '__awbotdshRelay'

/** 单轮中继的文本上限：超过就停抄，避免把整段会话历史灌进宿主内存。 */
export const RELAY_MAX_CHARS = 4_000_000

/** 一次排空拿到的页面侧状态。 */
export interface RelayDrain {
  readonly chunks: readonly string[]
  readonly done: boolean
  readonly error: string
}

/** 排空后的增量结果：新拼到的正文、结束状态，以及被旁听到的端点清单。 */
export interface RelayProgress {
  readonly text: string
  readonly done: boolean
  readonly error: string
  /** 形如 `fetch https://…` / `xhr https://…`：0 条说明站点绕过了两个入口或这一轮没发出去。 */
  readonly seen: readonly string[]
}

/**
 * 生成注入页面的中继脚本。
 * @param matchers - 命中即旁听的 URL 子串（每站一条，来自取证表，如 `api/v0/chat/completion`）。
 * @param stateKey - 队列键名，默认 `RELAY_STATE_KEY`。
 * @returns 可交给 `Runtime.evaluate` 的表达式字符串。
 */
export function relayInjectionScript(matchers: readonly string[], stateKey: string = RELAY_STATE_KEY): string {
  const pattern = JSON.stringify(matchers)
  return `(function () {
  var key = ${JSON.stringify(stateKey)};
  var matchers = ${pattern};
  var state = window[key];
  if (state && state.installed) return 'already-installed';
  state = { installed: true, chunks: [], done: false, error: '', dropped: 0 };
  window[key] = state;
  var limit = ${RELAY_MAX_CHARS};
  var held = 0;
  function note(text) {
    if (!text) return;
    if (held >= limit) { state.dropped += text.length; return; }
    var room = limit - held;
    var take = text.length > room ? text.slice(0, room) : text;
    held += take.length;
    state.chunks.push(take);
  }
  var original = window.fetch;
  if (typeof original !== 'function') { state.error = 'no-fetch'; return 'no-fetch'; }
  state.seen = [];
  function noteSeen(kind, url) {
    state.seen.push(kind + ' ' + url);
    if (state.seen.length > 24) state.seen.shift();
  }
  window.fetch = function (input, init) {
    var promise = original.apply(this, arguments);
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      if (method !== 'POST') return promise;
      if (!matchers.some(function (m) { return url.indexOf(m) >= 0; })) return promise;
      noteSeen('fetch', url);
    } catch (error) { return promise; }
    return promise.then(function (response) {
      try {
        if (!response || !response.body || typeof response.body.tee !== 'function') return response;
        var pair = response.body.tee();
        var reader = pair[1].getReader();
        var decoder = new TextDecoder('utf-8');
        state.chunks = [];
        state.done = false;
        state.error = '';
        held = 0;
        (function pump() {
          return reader.read().then(function (entry) {
            if (entry.done) { state.done = true; return; }
            note(decoder.decode(entry.value, { stream: true }));
            return pump();
          }, function (error) {
            state.error = String((error && error.message) || 'read-failed');
            state.done = true;
          });
        })();
        return new Response(pair[0], {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      } catch (error) {
        state.error = String((error && error.message) || 'relay-failed');
        return response;
      }
    });
  };
  var Xhr = window.XMLHttpRequest;
  if (typeof Xhr === 'function' && Xhr.prototype && !Xhr.prototype.__awbotdshPatched) {
    var originalOpen = Xhr.prototype.open;
    var originalSend = Xhr.prototype.send;
    Xhr.prototype.open = function (method, url) {
      this.__awbotdsh = { method: String(method || 'GET').toUpperCase(), url: String(url || '') };
      return originalOpen.apply(this, arguments);
    };
    Xhr.prototype.send = function () {
      var info = this.__awbotdsh;
      if (info && info.method === 'POST' && matchers.some(function (m) { return info.url.indexOf(m) >= 0; })) {
        noteSeen('xhr', info.url);
        state.chunks = [];
        state.done = false;
        state.error = '';
        held = 0;
        var last = 0;
        var take = function () {
          var text = '';
          try { text = String(this.responseText || ''); } catch (error) { return; }
          if (text.length > last) { note(text.slice(last)); last = text.length; }
        };
        this.addEventListener('progress', take);
        this.addEventListener('loadend', function () {
          take.call(this);
          state.done = true;
        });
        this.addEventListener('error', function () { state.error = 'xhr-error'; state.done = true; });
      }
      return originalSend.apply(this, arguments);
    };
    Xhr.prototype.__awbotdshPatched = true;
  }
  return 'installed';
})()`
}

/**
 * 生成排空队列的表达式：取走并清空 `chunks`，同时回报结束与错误状态。
 * @param stateKey - 队列键名。
 * @returns 可交给 `Runtime.evaluate` 的表达式字符串。
 */
export function relayDrainExpression(stateKey: string = RELAY_STATE_KEY): string {
  return `(function () {
  var state = window[${JSON.stringify(stateKey)}];
  if (!state) return { missing: true, chunks: [], done: false, error: '', seen: [] };
  var taken = state.chunks.slice();
  state.chunks = [];
  return { missing: false, chunks: taken, done: Boolean(state.done), error: String(state.error || ''), seen: (state.seen || []).slice() };
})()`
}

/**
 * 校验并合并一次排空结果；页面侧结构不可信，形状不符一律按错误处理。
 * @param value - `Runtime.evaluate` 返回的原始值。
 * @returns 本轮新增正文与状态；`null` 表示结构不合（调用方按中继失败处理）。
 */
export function readRelayDrain(value: unknown): RelayProgress | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (record.missing === true) return { text: '', done: false, error: 'relay-missing', seen: [] }
  if (!Array.isArray(record.chunks) || typeof record.done !== 'boolean' || typeof record.error !== 'string') return null
  if (record.seen !== undefined && !Array.isArray(record.seen)) return null
  const text = record.chunks.filter((chunk): chunk is string => typeof chunk === 'string').join('')
  const seen = Array.isArray(record.seen)
    ? record.seen.filter((item): item is string => typeof item === 'string')
    : []
  return { text, done: record.done, error: record.error, seen }
}
