/* 知识中心页面：平台知识库、内部共享、行业知识库（P2P）与部分分享。 */
const token = document.body.dataset.kbToken || '';
const app = document.getElementById('app');
const S = { tab: 'platform', platform: null, internal: null, industry: null, local: null, status: null, result: '', busy: false, query: '', selected: new Set(), spaceId: 0 };

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const size = (bytes) => { const n = Number(bytes) || 0; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'; if (n < 1073741824) return (n / 1048576).toFixed(2) + ' MB'; return (n / 1073741824).toFixed(2) + ' GB'; };

async function api(action, body) {
  const res = await fetch('/api/kb/center/' + action, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-kb-token': token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || ('请求失败 HTTP ' + res.status));
  return data;
}

function result(value) { S.result = typeof value === 'string' ? value : JSON.stringify(value, null, 2); S.busy = false; render(); }
function fail(error) { S.result = '失败：' + (error && error.message ? error.message : error); S.busy = false; render(); }

async function run(work) { S.busy = true; S.result = '处理中…'; render(); try { await work(); } catch (error) { fail(error); } }

async function loadStatus() { try { S.status = await api('state'); } catch (error) { S.status = { error: String(error.message || error) }; } }

function cards() {
  const status = S.status || {};
  const platform = status.platform || {};
  const p2p = status.p2p || {};
  const local = status.local || {};
  return `<div class="cards">
    <div class="card"><strong>平台账号</strong><div class="value ${platform.connected ? 'status-ok' : ''}">${platform.connected ? '已连接' : '未连接'}</div><div class="muted">${esc(platform.username || '设置 → 知识库 中登录')}</div></div>
    <div class="card"><strong>本地知识</strong><div class="value">${local.entries || 0}</div><div class="muted">${(local.projects || []).length} 个分组</div></div>
    <div class="card"><strong>P2P 服务</strong><div class="value ${p2p.connected ? 'status-ok' : 'status-warn'}">${p2p.connected ? '在线' : '未接入'}</div><div class="muted">${esc(p2p.error || p2p.peerId || 'bigdata 控制面')}</div></div>
  </div>`;
}

function platformTab() {
  if (!S.platform) return '<div class="empty">加载平台知识库…</div>';
  const topics = S.platform.topics || [];
  if (!topics.length) return '<div class="empty">平台还没有发布知识库内容</div>';
  const rows = [];
  for (const topic of topics) for (const system of topic.systems || []) for (const item of system.items || []) {
    rows.push(`<label class="item"><input class="check" type="checkbox" data-pick="${item.id}" /><div class="grow"><div class="name">${esc(item.title)}</div><div class="muted">${esc(topic.name)} / ${esc(system.name)} · ${esc(item.fileName)} · ${size(item.fileSize)}</div>${item.description ? `<div class="muted">${esc(item.description)}</div>` : ''}</div></label>`);
  }
  return `<div class="panel"><div class="row between"><h2>平台知识库</h2><div class="row"><button class="btn" data-action="platform-sync-all">同步全部</button><button class="btn primary" data-action="platform-sync-selected">同步选中</button></div></div><p class="muted">平台管理员发布的行业知识内容。同步后写入本地知识库。</p><div class="list scroll">${rows.join('')}</div></div>`;
}

function internalTab() {
  if (!S.internal) return '<div class="empty">加载内部共享知识库…</div>';
  if (!S.internal.length) return `<div class="panel"><div class="row between"><h2>内部共享知识库</h2><button class="btn primary" data-action="ensure-internal">创建内部共享知识库</button></div><div class="empty">还没有可见的企业/服务商内部知识库</div></div>`;
  return `<div class="panel"><div class="row between"><h2>内部共享知识库</h2><button class="btn" data-action="ensure-internal">新建/获取</button></div><div class="list">${S.internal.map((space) => `<div class="item"><div class="grow"><div class="name">${esc(space.name)}</div><div class="muted">${esc(space.description || '')} · ${space.pageCount || 0} 页</div></div><button class="btn" data-action="internal-sync" data-id="${space.id}">同步</button></div>`).join('')}</div></div>`;
}

function industryTab() {
  const data = S.industry;
  const p2p = (S.status && S.status.p2p) || {};
  const packs = (data && (data.packs || data.list)) || [];
  return `<div class="panel"><div class="row between"><h2>行业知识库（P2P）</h2><button class="btn" data-action="industry-refresh">刷新目录</button></div>${p2p.connected ? '' : `<div class="notice warn">P2P 服务未接入：${esc(p2p.error || '请先启动独立 bigdata P2P 服务')}</div>`}${packs.length ? `<div class="list">${packs.map((pack) => `<div class="item"><div class="grow"><div class="name">${esc(pack.title || pack.pack_id || pack.packId)}</div><div class="muted">${esc(pack.industry || '')} · ${pack.entry_count ?? pack.entryCount ?? 0} 条 · ${size(pack.bytes)}</div>${pack.description ? `<div class="muted">${esc(pack.description)}</div>` : ''}</div><button class="btn primary" data-action="industry-download" data-id="${esc(pack.pack_id || pack.packId)}">加入我的知识库</button></div>`).join('')}</div>` : '<div class="empty">目录为空或 P2P 服务未就绪</div>'}</div>`;
}

function shareTab() {
  const entries = S.local || [];
  const spaces = S.internal || [];
  return `<div class="panel"><h2>分享本地知识</h2><p class="muted">只分享选中的知识，不必分享整个知识库。</p>
    <div class="row" style="margin-bottom:10px"><input id="local-query" placeholder="搜索本地知识" value="${esc(S.query)}" /><button class="btn" data-action="local-search">搜索</button></div>
    <div class="list scroll" style="max-height:300px">${entries.length ? entries.map((entry) => `<label class="item"><input class="check" type="checkbox" data-entry="${esc(entry.id)}" ${S.selected.has(entry.id) ? 'checked' : ''}/><div class="grow"><div class="name">${esc(entry.title)}</div><div class="muted">${esc(entry.project || '')} · ${entry.chars || 0} 字</div><div class="tags">${(entry.tags || []).map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}</div></div></label>`).join('') : '<div class="empty">没有本地知识</div>'}</div>
    <div class="grid2" style="margin-top:14px">
      <div class="panel" style="margin:0"><h3>分享到内部共享知识库</h3><label>目标知识库<select id="share-space"><option value="0">请选择</option>${spaces.map((space) => `<option value="${space.id}">${esc(space.name)}</option>`).join('')}</select></label><div class="row" style="margin-top:8px"><button class="btn primary" data-action="share-internal">分享选中知识</button></div></div>
      <div class="panel" style="margin:0"><h3>分享到行业知识库（P2P）</h3><label>知识包标题<input id="pack-title" placeholder="例如：AI 政策速查"/></label><div class="grid2" style="margin-top:8px"><label>行业<input id="pack-industry" placeholder="例如：人工智能"/></label><label>可见范围<select id="pack-visibility"><option value="PUBLIC">公开行业知识库</option><option value="ORG">仅企业/服务商内部</option></select></label></div><label style="margin-top:8px">说明<textarea id="pack-description" placeholder="内容范围、来源与许可证"></textarea></label><label style="flex-direction:row;align-items:center;gap:6px;margin-top:8px"><input id="pack-legal" type="checkbox" style="width:auto" />我确认内容来源合法、拥有分享权且不含敏感信息</label><div class="row" style="margin-top:8px"><button class="btn primary" data-action="publish-industry">发布选中知识</button></div></div>
    </div>
  </div>`;
}

function render() {
  const tabs = [['platform', '平台知识库'], ['internal', '内部共享'], ['industry', '行业知识库'], ['share', '分享与管理']];
  app.innerHTML = `<header><div><h1>知识中心</h1><p class="muted">下载行业知识、同步平台与内部知识，并按需分享自己的本地知识。 <a href="/kb">返回知识库</a></p></div></header>
    ${cards()}
    <div class="tabs">${tabs.map(([key, label]) => `<button data-tab="${key}" class="${S.tab === key ? 'active' : ''}">${label}</button>`).join('')}</div>
    ${S.tab === 'platform' ? platformTab() : S.tab === 'internal' ? internalTab() : S.tab === 'industry' ? industryTab() : shareTab()}
    ${S.result ? `<div class="panel"><h2>结果</h2><div class="result">${esc(S.result)}</div></div>` : ''}`;
}

async function selectTab(tab) {
  S.tab = tab; render();
  try {
    if (tab === 'platform' && !S.platform) { S.platform = await api('platform-catalog'); }
    if (tab === 'internal' && !S.internal) { S.internal = (await api('internal-spaces')).list || []; }
    if (tab === 'industry' && !S.industry) { S.industry = await api('industry-catalog'); }
    if (tab === 'share' && !S.local) { S.local = (await api('local')).list || []; if (!S.internal) S.internal = (await api('internal-spaces')).list || []; }
  } catch (error) { S.result = '加载失败：' + (error.message || error); }
  render();
}

document.addEventListener('change', (event) => {
  const target = event.target;
  if (target.matches('[data-pick]')) { const id = Number(target.dataset.pick); target.checked ? S.selected.add('item:' + id) : S.selected.delete('item:' + id); }
  if (target.matches('[data-entry]')) { target.checked ? S.selected.add(target.dataset.entry) : S.selected.delete(target.dataset.entry); }
});
document.addEventListener('click', async (event) => {
  const tab = event.target.closest('[data-tab]');
  if (tab) return void selectTab(tab.dataset.tab);
  const button = event.target.closest('[data-action]');
  if (!button || S.busy) return;
  const action = button.dataset.action;
  if (action === 'platform-sync-all') return run(async () => result(await api('platform-sync', {})));
  if (action === 'platform-sync-selected') { const ids = [...S.selected].filter((id) => id.startsWith('item:')).map((id) => Number(id.slice(5))); return run(async () => result(await api('platform-sync', { itemIds: ids }))); }
  if (action === 'internal-sync') return run(async () => result(await api('internal-sync', { spaceIds: [Number(button.dataset.id)] })));
  if (action === 'ensure-internal') return run(async () => { result(await api('ensure-internal-space', {})); S.internal = (await api('internal-spaces')).list || []; });
  if (action === 'industry-refresh') return run(async () => { S.industry = await api('industry-catalog'); result('已刷新行业知识目录'); });
  if (action === 'industry-download') return run(async () => result(await api('industry-download', { packId: button.dataset.id })));
  if (action === 'local-search') { S.query = document.getElementById('local-query').value || ''; return run(async () => { S.local = (await api('local?q=' + encodeURIComponent(S.query))).list || []; result('已搜索'); }); }
  if (action === 'share-internal') { const spaceId = Number(document.getElementById('share-space').value); const entryIds = [...S.selected].filter((id) => !id.startsWith('item:')); return run(async () => result(await api('internal-share', { spaceId, entryIds }))); }
  if (action === 'publish-industry') {
    const entryIds = [...S.selected].filter((id) => !id.startsWith('item:'));
    return run(async () => result(await api('industry-publish', { entryIds, title: document.getElementById('pack-title').value, industry: document.getElementById('pack-industry').value, visibility: document.getElementById('pack-visibility').value, description: document.getElementById('pack-description').value, legalConfirm: document.getElementById('pack-legal').checked })));
  }
});

(async () => { await loadStatus(); render(); await selectTab('platform'); })();