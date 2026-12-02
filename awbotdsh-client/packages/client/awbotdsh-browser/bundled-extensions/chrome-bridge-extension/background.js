'use strict';

/**
 * AWBotDSH 浏览器桥接：后台脚本。
 *
 * 同一份扩展同时服务「AWBotDSH 内置指纹浏览器」与「本机 Chrome 兜底」：
 * 内置浏览器走 /bootstrap 自助取令牌；本机 Chrome 的扩展 ID 不同，需在弹窗手填令牌。
 * 页面动作只做确定性步骤（查找 / 读写 / 点击 / 按键 / 等待），不 eval、不读凭据。
 */

const DEFAULTS = { bridgeUrl: 'http://127.0.0.1:35911', token: '' };
const POLL_WAIT_MS = 20000;

let running = false;
let lastError = '';
let lastSeenAt = '';

async function settings() {
  const stored = await chrome.storage.local.get(DEFAULTS);
  return {
    bridgeUrl: String(stored.bridgeUrl || DEFAULTS.bridgeUrl).replace(/\/+$/, ''),
    token: String(stored.token || '')
  };
}

async function activeTabId(explicit) {
  if (Number.isInteger(explicit) && explicit > 0) return explicit;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !tab.id) throw new Error('找不到当前标签页');
  return tab.id;
}

/**
 * 注入到目标页的步骤执行器。DSH 内置浏览器通过 CDP 复用的同口径逻辑在
 * awbotdsh-browser/src/webchat/step.ts，改动时两边一起改。
 */
async function stepRunner(step) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const clip = (value, max) => String(value == null ? '' : value).slice(0, max);
  const visible = (el) => Boolean(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  // 追问推荐 / 猜你想问 / 工具调用状态 / 联网搜索过程这类节点长在答案容器里面，
  // 整段读 innerText 就会把它们一起当答案，所以读之前先临时藏起来（同一任务内恢复，页面不会闪）。
  // thinking-steps 是文心的「搜索 N 个关键词 / 共参考 N 篇资料 + 参考清单」过程块（实测 2026-11-23，
  // 藏在 div.ai-thinking-steps 里，占答案容器七成以上的长度）；
  // question-closely / cs-question 是文心的追问推荐 chips。
  const NOISE = '[class*="recommend"],[class*="sugges"],[class*="guess"],[class*="chip"],[class*="related"],[class*="follow"],[class*="thinking-steps"],[class*="question-closely"],[class*="cs-question"],[data-testid*="recommend"],[data-testid*="suggest"]';
  const TOOL_LINE = /^\s*[（(]?\s*(正在|已|成功)?\s*(使用|调用|借助)\s*[^。！？\n]{0,24}(工具|服务|插件|搜索|技能)[^。！？\n]{0,16}[)）]?\s*$/;
  // 联网搜索的状态行：站点没把它包进 thinking-steps 时（改版/其他入口）按行兜底剔掉。
  const STATUS_LINE = /^\s*[（(]?\s*(搜索\s*\d*\s*个?关键词|共参考\s*\d+\s*篇资料|搜索关键词[：:].{0,80}|搜索全球\s*\d+\s*篇资料|使用工具\s*\S{0,24})\s*[)）]?\s*$/;
  const hideNoise = (root) => {
    let nodes = [];
    try { nodes = Array.from(root.querySelectorAll(NOISE)); } catch (_) { nodes = []; }
    const saved = nodes.map((el) => el.style.getPropertyValue('display'));
    for (const el of nodes) { try { el.style.setProperty('display', 'none', 'important'); } catch (_) {} }
    return () => { nodes.forEach((el, i) => { try { if (saved[i]) el.style.setProperty('display', saved[i]); else el.style.removeProperty('display'); } catch (_) {} }); };
  };
  const normalize = (value) => clip(value, 40000).split('\n').map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim()).filter((line, i, all) => line || (all[i - 1] || '').length).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const textOf = (el) => {
    if (!el) return '';
    let restore = () => {};
    let raw = '';
    try {
      restore = hideNoise(el);
      raw = el.innerText != null ? el.innerText : (el.textContent || '');
    } catch (_) {
      raw = el.innerText != null ? el.innerText : (el.textContent || '');
    } finally {
      restore();
    }
    // 输入框这类要保留原样，正文才按行剔掉「使用工具 ××」这类状态行。
    if (step && step.op === 'read' && step.keepLines) return normalize(raw);
    return normalize(raw).split('\n').filter((line) => !TOOL_LINE.test(line) && !STATUS_LINE.test(line)).join('\n').trim();
  };
  const matchOne = (selectors) => {
    for (const selector of selectors || []) {
      try { const el = document.querySelector(selector); if (el) return { el, selector }; } catch (_) {}
    }
    return null;
  };
  const matchAll = (selectors) => {
    const seen = new Set(); const out = [];
    for (const selector of selectors || []) {
      try { for (const el of document.querySelectorAll(selector)) { if (seen.has(el)) continue; seen.add(el); out.push(el); } } catch (_) {}
    }
    // 推荐追问 / 猜你想问这类 chips 不是答案本体，直接排除。
    return out.filter((el) => { try { return !(el.closest && el.closest(NOISE)); } catch (_) { return true; } });
  };
  const setNative = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLInputElement ? HTMLInputElement.prototype : null;
    const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (descriptor && descriptor.set) descriptor.set.call(el, value); else el.value = value;
  };
  const fireInput = (el) => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const fill = (el, value) => {
    try { el.focus(); } catch (_) {}
    if (el.isContentEditable) {
      const selection = window.getSelection(); const range = document.createRange();
      range.selectNodeContents(el); selection.removeAllRanges(); selection.addRange(range);
      let inserted = false;
      try { inserted = document.execCommand('insertText', false, value); } catch (_) {}
      if (!inserted) {
        try { el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: value })); } catch (_) {}
        el.textContent = value;
      }
      try { el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value })); } catch (_) { fireInput(el); }
    } else { setNative(el, value); fireInput(el); }
  };
  const click = (el) => {
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (_) {}
    try { el.focus && el.focus(); } catch (_) {}
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      try { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })); } catch (_) {}
    }
    try { el.click && el.click(); } catch (_) {}
  };
  const press = (el, key, options) => {
    const target = el || document.activeElement || document.body;
    const init = Object.assign({ key, bubbles: true, cancelable: true, code: key === 'Enter' ? 'Enter' : undefined }, options || {});
    for (const type of ['keydown', 'keypress', 'keyup']) { try { target.dispatchEvent(new KeyboardEvent(type, init)); } catch (_) {} }
  };
  const selectorOf = (el) => {
    try {
      if (el.id) return '#' + CSS.escape(el.id);
      for (const attr of ['data-testid', 'name', 'aria-label', 'role']) {
        const value = el.getAttribute && el.getAttribute(attr);
        if (value) return el.tagName.toLowerCase() + '[' + attr + '=' + JSON.stringify(value) + ']';
      }
      const parts = [];
      for (let node = el; node && node.nodeType === 1 && parts.length < 6; node = node.parentElement) {
        const tag = node.tagName.toLowerCase();
        const parent = node.parentElement;
        const same = parent ? Array.from(parent.children).filter((item) => item.tagName === node.tagName) : [];
        parts.unshift(tag + (same.length > 1 ? ':nth-of-type(' + (same.indexOf(node) + 1) + ')' : ''));
      }
      return parts.join(' > ');
    } catch (_) { return ''; }
  };
  const snapshot = (root) => {
    const nodes = [];
    try {
      nodes.push(...Array.from(root.querySelectorAll('a[href],button,input,textarea,select,[role="button"],[role="link"],[contenteditable="true"],[tabindex]')).slice(0, 2000));
    } catch (_) {}
    const limit = Math.min(200, Math.max(1, Number(step.maxElements) || 100));
    const elements = [];
    for (const el of nodes) {
      if (elements.length >= limit) break;
      if (!visible(el)) continue;
      const tag = String(el.tagName || '').toLowerCase();
      const type = String(el.getAttribute ? el.getAttribute('type') || '' : '').toLowerCase();
      const item = {
        index: elements.length, tag, type,
        text: clip(textOf(el), 160),
        selector: selectorOf(el),
        disabled: Boolean(el.disabled),
      };
      const placeholder = el.getAttribute && el.getAttribute('placeholder');
      const aria = el.getAttribute && el.getAttribute('aria-label');
      const href = el.getAttribute && el.getAttribute('href');
      const value = type === 'password' ? '' : (el.value == null ? '' : String(el.value));
      if (placeholder) item.placeholder = clip(placeholder, 160);
      if (aria) item.ariaLabel = clip(aria, 160);
      if (href) item.href = clip(href, 500);
      if (type === 'checkbox' || type === 'radio') item.checked = Boolean(el.checked);
      if (value && type !== 'password') item.value = clip(value, 200);
      elements.push(item);
    }
    return { ok: true, matched: true, page: { url: clip(location.href, 2000), title: clip(document.title, 300), text: clip(textOf(root), 20000) }, elements };
  };
  const op = String(step && step.op);
  if (op === 'snapshot') return snapshot(matchOne(step.selectors)?.el || document.body);
  if (op === 'scroll') {
    const up = String(step.direction || '').toLowerCase() === 'up';
    window.scrollBy({ top: (up ? -1 : 1) * Math.round(window.innerHeight * 0.9), behavior: 'instant' });
    return { ok: true, matched: true };
  }
  if (op === 'count') return { ok: true, count: matchAll(step.selectors).length };
  if (op === 'read') {
    const nodes = matchAll(step.selectors); const values = [];
    for (const el of nodes) {
      if (values.length >= 100) break;
      const text = clip(textOf(el), 20000);
      if (text) values.push(text);
    }
    const truncated = nodes.length > 100;
    const mode = String(step.mode || 'last');
    if (mode === 'count') return { ok: true, count: nodes.length, values, truncated };
    if (mode === 'all') return { ok: true, values, count: nodes.length, truncated };
    if (mode === 'attribute') {
      const attr = String(step.attribute || 'value'); const first = nodes[0];
      let value = '';
      if (first) { value = first[attr] == null ? String(first.getAttribute ? first.getAttribute(attr) || '' : '') : String(first[attr]); }
      return { ok: true, value: value.slice(0, 20000), count: nodes.length };
    }
    if (mode === 'longest') {
      const longest = values.reduce((best, item) => (item.length > (best || '').length ? item : best), '');
      return { ok: true, value: longest, values, count: nodes.length, truncated };
    }
    return { ok: true, value: values.length ? values[values.length - 1] : '', values, count: nodes.length, truncated };
  }
  if (op === 'wait') {
    const timeoutMs = Math.min(20000, Math.max(500, Number(step.timeoutMs) || 10000));
    const startedAt = Date.now();
    for (;;) {
      const nodes = matchAll(step.selectors).filter((el) => (step.visible ? visible(el) : true));
      const hit = step.gone ? nodes.length === 0 : nodes.length > 0;
      if (hit) return { ok: true, matched: true, elapsedMs: Date.now() - startedAt, count: nodes.length };
      if (Date.now() - startedAt >= timeoutMs) return { ok: false, matched: false, elapsedMs: Date.now() - startedAt, error: '等待超时' };
      await sleep(250);
    }
  }
  if (op === 'press') {
    const wanted = step.selectors && step.selectors.length ? matchOne(step.selectors) : null;
    press(wanted ? wanted.el : null, String(step.key || 'Enter'), step.options || {});
    return { ok: true, matched: Boolean(wanted) || !(step.selectors || []).length, tag: wanted ? wanted.el.tagName : '' };
  }
  const found = matchOne(step.selectors);
  if (!found) return { ok: false, matched: false, error: clip('页面没有匹配元素：' + (step.selectors || []).join(' | '), 500) };
  if (op === 'focus') { try { found.el.focus(); } catch (_) {} return { ok: true, matched: true, tag: found.el.tagName }; }
  if (op === 'select') {
    if (found.el.disabled) return { ok: false, matched: true, error: '目标下拉框已禁用' };
    setNative(found.el, String(step.value == null ? '' : step.value)); fireInput(found.el);
    return { ok: true, matched: true, tag: found.el.tagName, value: String(found.el.value || '') };
  }
  if (op === 'check') {
    if (found.el.disabled) return { ok: false, matched: true, error: '目标复选框已禁用' };
    if (Boolean(found.el.checked) !== Boolean(step.checked)) { try { found.el.click(); } catch (_) {} }
    found.el.checked = Boolean(step.checked); fireInput(found.el);
    return { ok: true, matched: true, tag: found.el.tagName, checked: Boolean(found.el.checked) };
  }
  if (op === 'submit') {
    const form = found.el.form || (found.el.closest ? found.el.closest('form') : null);
    if (!form) return { ok: false, matched: true, error: '目标元素不在表单内' };
    try { if (form.requestSubmit) form.requestSubmit(); else form.submit(); }
    catch (error) { return { ok: false, matched: true, error: clip(String((error && error.message) || error), 500) }; }
    return { ok: true, matched: true, tag: 'FORM' };
  }
  if (op === 'fill') { fill(found.el, String(step.value == null ? '' : step.value)); return { ok: true, matched: true, tag: found.el.tagName, contentEditable: Boolean(found.el.isContentEditable) }; }
  if (op === 'click') { click(found.el); return { ok: true, matched: true, tag: found.el.tagName, text: textOf(found.el).slice(0, 200) }; }
  return { ok: false, matched: false, error: '不支持的动作：' + op };
}
async function runStep(tabId, step) {
  const id = await activeTabId(Number(tabId));
  await chrome.tabs.update(id, { active: true }).catch(() => undefined);
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: id },
    func: stepRunner,
    args: [step]
  });
  const value = result && result.result;
  if (!value) throw new Error('页面没有返回结果');
  return value;
}

async function runAction(action, params) {
  const p = params || {};
  if (action === 'tabs.list') {
    const tabs = await chrome.tabs.query({});
    return tabs.map((tab) => ({
      id: tab.id,
      title: tab.title || '',
      url: tab.url || '',
      active: Boolean(tab.active),
      windowId: tab.windowId
    }));
  }
  if (action === 'tab.open') {
    const url = String(p.url || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('只允许打开 http(s) 地址');
    const tab = await chrome.tabs.create({ url, active: true });
    return { id: tab.id, url: tab.url || url };
  }
  if (action === 'tab.activate') {
    const id = await activeTabId(Number(p.tabId));
    const tab = await chrome.tabs.update(id, { active: true });
    if (tab && tab.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
    return { active: id };
  }
  if (action === 'tab.close') {
    const id = await activeTabId(Number(p.tabId));
    await chrome.tabs.remove(id);
    return { closed: id };
  }
  if (action === 'page.text') {
    const id = await activeTabId(Number(p.tabId));
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: () => ({
        title: document.title,
        url: location.href,
        text: (document.body ? document.body.innerText : '').slice(0, 20000)
      })
    });
    return result.result;
  }
  if (action === 'page.step') {
    const value = await runStep(p.tabId, p.step || p);
    if (value.ok === false && value.error) throw new Error(value.error);
    return value;
  }
  if (action === 'page.screenshot') {
    const id = await activeTabId(Number(p.tabId));
    await chrome.tabs.update(id, { active: true });
    const tab = await chrome.tabs.get(id);
    if (!tab.windowId) throw new Error('目标标签页没有窗口');
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    if (!dataUrl || !/^data:image\/png;base64,/.test(dataUrl)) throw new Error('浏览器没有返回截图');
    return { tabId: id, url: tab.url || '', dataUrl };
  }
  if (action === 'page.read') {
    return runStep(p.tabId, { op: 'read', selectors: p.selectors || [p.selector], mode: p.mode || 'last' });
  }
  if (action === 'page.wait') {
    const value = await runStep(p.tabId, {
      op: 'wait',
      selectors: p.selectors || [p.selector],
      gone: Boolean(p.gone),
      visible: Boolean(p.visible),
      timeoutMs: p.timeoutMs
    });
    if (!value.ok) throw new Error(value.error || '等待超时');
    return value;
  }
  if (action === 'page.press') {
    return runStep(p.tabId, {
      op: 'press',
      selectors: p.selectors || (p.selector ? [p.selector] : []),
      key: p.key || 'Enter',
      options: p.options || {}
    });
  }
  if (action === 'page.click') {
    return runStep(p.tabId, { op: 'click', selectors: p.selectors || [p.selector] });
  }
  if (action === 'page.fill') {
    return runStep(p.tabId, {
      op: 'fill',
      selectors: p.selectors || [p.selector],
      value: String(p.value == null ? '' : p.value)
    });
  }
  if (action === 'page.focus') {
    return runStep(p.tabId, { op: 'focus', selectors: p.selectors || [p.selector] });
  }
  throw new Error('未知浏览器动作：' + action);
}

async function report(bridgeUrl, token, id, payload) {
  await fetch(bridgeUrl + '/result', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bridge-token': token },
    body: JSON.stringify(Object.assign({ id }, payload))
  }).catch(() => {});
}

/** 预装扩展自助取令牌：客户端只认内置副本的 Origin，无需用户手填。 */
async function bootstrapToken(bridgeUrl) {
  try {
    const response = await fetch(bridgeUrl + '/bootstrap', { cache: 'no-store' });
    if (!response.ok) return '';
    const data = await response.json();
    if (!data || !data.ok || !data.token) return '';
    await chrome.storage.local.set({
      bridgeUrl: String(data.bridgeUrl || bridgeUrl).replace(/\/+$/, ''),
      token: String(data.token)
    });
    return String(data.token);
  } catch (error) {
    return '';
  }
}

async function loop() {
  if (running) return;
  running = true;
  while (running) {
    let { bridgeUrl, token } = await settings();
    if (!token) {
      token = await bootstrapToken(bridgeUrl);
      if (!token) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        continue;
      }
    }
    try {
      const response = await fetch(
        bridgeUrl + '/poll?token=' + encodeURIComponent(token) + '&wait=' + POLL_WAIT_MS,
        { headers: { 'x-bridge-token': token } }
      );
      if (response.status === 204) continue;
      if (!response.ok) {
        lastError = '桥接返回 ' + response.status;
        await new Promise((resolve) => setTimeout(resolve, 3000));
        continue;
      }
      const data = await response.json();
      lastSeenAt = new Date().toISOString();
      lastError = '';
      const job = data && data.job;
      if (!job || !job.id) continue;
      try {
        const result = await runAction(job.action, job.params);
        await report(bridgeUrl, token, job.id, { ok: true, data: result });
      } catch (error) {
        await report(bridgeUrl, token, job.id, { ok: false, error: error.message });
      }
    } catch (error) {
      lastError = error.message || '连不上客户端桥接';
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(DEFAULTS).then((stored) => {
    chrome.storage.local.set({
      bridgeUrl: stored.bridgeUrl || DEFAULTS.bridgeUrl,
      token: stored.token || ''
    });
  });
  void loop();
});

chrome.runtime.onStartup.addListener(() => void loop());

// service worker 被唤醒时也重连；loop 自带重入保护。
void loop();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message && message.type === 'status') {
    sendResponse({ running, lastError, lastSeenAt });
    return true;
  }
  if (message && message.type === 'reconnect') {
    running = false;
    void loop();
    sendResponse({ ok: true });
    return true;
  }
  return false;
});
