const state = { mysteryId: null }
const ADMIN_PANELS = {
  overview: ['管理总览', '成员、内容、社区与分布式索引'],
  world: ['世界设置', '可见性、注册模式、默认语言和功能开关'],
  content: ['内容管理', '发布、删除博客/页面/相册/视频'],
  members: ['成员与邀请', '成员、注册模式和一次性邀请码'],
  chat: ['聊天室', '创建、归档、关闭、移出成员和绑定直播'],
  mystery: ['秘境 / 小组 / 活动', '每个主人最多一个秘境'],
  points: ['积分与支付', '规则、兑换、订单与支付宝当面付'],
  rss: ['RSS 发布', '世界/博客/相册/秘境 Feed 与 Token'],
  reader: ['外部订阅', '客户端阅读器的外部 Feed，加密存储'],
  search: ['Bot 搜索', '公开、未启用密码且主人开启的内容才进入索引'],
  sensitive: ['敏感词', '秘境全量过滤；评论/聊天按开关'],
  dht: ['三千世界 / DHT', '签名索引、bootstrap、五类列表策展与副本修复'],
  aiworkin: ['AIworkin 连接', '仅 loopback 控制接口；公网后台只显示连接状态'],
  live: ['直播网络', 'STUN/TURN 配置写入 keys 目录 0600 文件'],
  data: ['数据与责任', '导出和删除只在本机 loopback 控制接口执行'],
  result: ['操作结果', '所有写操作的最新返回'],
}
const THEMES = ['forest', 'ocean', 'sunset', 'midnight']
function applyTheme(name) {
  const theme = THEMES.includes(name) ? name : 'forest'
  document.documentElement.dataset.theme = theme
  localStorage.setItem('sw-theme', theme)
  const select = document.getElementById('admin-theme')
  if (select) select.value = theme
}
function showPanel(name) {
  const target = ADMIN_PANELS[name] ? name : 'overview'
  for (const panel of document.querySelectorAll('.ad-panel')) panel.classList.toggle('active', panel.dataset.panel === target)
  for (const item of document.querySelectorAll('.ad-nav-item[data-panel]')) item.classList.toggle('active', item.dataset.panel === target)
  const [title, desc] = ADMIN_PANELS[target]
  document.getElementById('admin-title').textContent = title
  document.getElementById('admin-desc').textContent = desc
  document.getElementById('ad-rail').classList.remove('open')
  if (location.hash !== `#${target}`) history.pushState(null, '', `#${target}`)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}
applyTheme(localStorage.getItem('sw-theme') || 'forest')
function cookie(name) {
  return document.cookie.split(';').map((value) => value.trim()).find((value) => value.startsWith(`${name}=`))?.slice(name.length + 1) || ''
}
async function request(path, method = 'GET', body) {
  const headers = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (method !== 'GET') headers['x-csrf-token'] = decodeURIComponent(cookie('awsw_csrf'))
  const response = await fetch(path, { credentials: 'same-origin', method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || String(response.status))
  return data
}
function formData(form) {
  const data = Object.fromEntries(new FormData(form))
  for (const input of form.querySelectorAll('input[type=checkbox]')) data[input.name] = input.checked
  return data
}
let adminToastTimer = null
function show(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  document.getElementById('admin-result').textContent = text
  const toast = document.getElementById('admin-toast')
  toast.textContent = text.slice(0, 240)
  toast.classList.add('visible')
  clearTimeout(adminToastTimer)
  adminToastTimer = setTimeout(() => toast.classList.remove('visible'), 4200)
}
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else if (value !== undefined && value !== null) node.setAttribute(key, value)
  }
  for (const child of children.flat()) if (child !== null && child !== undefined) node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  return node
}
function clear(id) { document.getElementById(id).replaceChildren() }
function line(...children) { return h('div', { class: 'row' }, ...children) }
function install(form, path, method = 'POST', after) {
  form.onsubmit = async (event) => {
    event.preventDefault()
    try { show(await request(path, method, formData(form))); form.reset(); if (after) await after() } catch (error) { show(error.message) }
  }
}

async function loadSummary() {
  const summary = await request('/api/admin/summary')
  document.getElementById('summary').textContent = JSON.stringify(summary, null, 2)
  const world = document.getElementById('world-form').elements
  world.name.value = summary.settings.name
  world.visibility.value = summary.settings.visibility
  world.registrationMode.value = summary.settings.registrationMode
  world.defaultLanguage.value = summary.settings.defaultLanguage || 'zh-CN'
  world.requireLoginForRead.checked = summary.settings.requireLoginForRead
  world.pointsEnabled.checked = summary.settings.pointsEnabled
  world.purchaseEnabled.checked = summary.settings.purchaseEnabled
  world.leaderboardEnabled.checked = summary.settings.leaderboardEnabled
  world.rssEnabled.checked = summary.settings.rssEnabled
  world.rssPublicEnabled.checked = summary.settings.rssPublicEnabled
  world.rssIncludeImages.checked = summary.settings.rssIncludeImages
  world.sensitiveCommentsEnabled.checked = summary.settings.sensitiveCommentsEnabled
  world.sensitiveChatEnabled.checked = summary.settings.sensitiveChatEnabled
  world.footprintsEnabled.checked = summary.settings.footprintsEnabled
  world.liveArchiveOnEnd.checked = summary.settings.liveArchiveOnEnd
  document.getElementById('rss-form').elements.contentMode.value = summary.rss.contentMode || 'SUMMARY'
  document.getElementById('rss-form').elements.itemLimit.value = summary.rss.itemLimit || 50
  const search = document.getElementById('search-form').elements
  search.enabled.checked = summary.search.enabled
  search.level.value = summary.search.level
  search.includeBlog.checked = summary.search.includeBlog
  search.includeAlbum.checked = summary.search.includeAlbum
  search.includeMystery.checked = summary.search.includeMystery
  document.getElementById('world-id').textContent = `世界 ID：${summary.worldId || ''}`
  if (!localStorage.getItem('sw-lang') && summary.settings.defaultLanguage && window.SW_I18N) {
    window.SW_I18N.apply(summary.settings.defaultLanguage, { persist: false })
    document.getElementById('admin-lang').value = summary.settings.defaultLanguage
  }
}
async function loadDht() {
  const status = await request('/api/admin/dht/status')
  document.getElementById('dht-status').textContent = JSON.stringify({ settings: status.settings, peers: status.peers, records: status.records }, null, 2) + (status.peers.length < 3 ? '\n警告：在线 peer 少于 3，副本可能不足。' : '')
  document.getElementById('dht-form').elements.bootstrap.value = (() => { try { return JSON.parse(status.settings.bootstrap || '[]').join(',') } catch { return '' } })()
  const display = status.display
  const form = document.getElementById('display-form').elements
  for (const key of ['showWorld', 'showBlog', 'showAlbum', 'showLive', 'showChat']) form[key].checked = display[key] !== false
  for (const key of ['allowWorld', 'allowBlog', 'allowAlbum', 'allowLive', 'allowChat']) form[key].value = (display[key] || []).join(',')
}
async function loadAiworkin() {
  const status = await request('/api/admin/aiworkin/status')
  document.getElementById('aiworkin-status').textContent = status.connected ? `已连接 · 凭据尾号 ${status.keySuffix || ''} · ${status.status}` : '未连接 AIworkin 主人账号'
}
async function loadLive() {
  const data = await request('/api/admin/live-settings')
  document.getElementById('live-form').elements.ice.value = JSON.stringify(data.iceServers || [], null, 2)
}
async function loadContents() {
  const { list } = await request('/api/admin/contents')
  const box = document.getElementById('content-list'); clear('content-list')
  if (!list.length) box.append(h('p', { class: 'muted' }, '暂无内容'))
  for (const row of list) box.append(line(h('span', {}, `${row.kind} · ${row.title} · ${row.visibility} · ${row.status}`), h('button', { class: 'secondary', type: 'button', onclick: async () => { if (!confirm(`删除「${row.title}」？`)) return; try { await request(`/api/admin/contents/${encodeURIComponent(row.id)}`, 'DELETE'); await loadContents() } catch (error) { show(error.message) } } }, '删除')))
}
async function loadUsers() {
  const { list } = await request('/api/admin/users')
  const box = document.getElementById('user-list'); clear('user-list')
  for (const user of list) {
    const action = user.role === 'OWNER' ? h('span', { class: 'muted' }, '主人') : h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await request('/api/admin/users/status', 'POST', { userId: user.id, status: user.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }); await loadUsers() } catch (error) { show(error.message) } } }, user.status === 'ACTIVE' ? '停用' : '启用')
    box.append(line(h('span', {}, `${user.displayName || user.username} · ${user.role} · ${user.status} · ${user.id}`), action))
  }
}
async function loadInvites() {
  const { list } = await request('/api/admin/invites')
  const box = document.getElementById('invite-list'); clear('invite-list')
  for (const invite of list) box.append(h('p', {}, `${invite.hint}… · ${invite.used ? '已使用' : '可用'} · 过期 ${new Date(invite.expiresAt).toLocaleString()}`))
}
async function loadRooms() {
  const { list } = await request('/api/admin/chat-rooms')
  const box = document.getElementById('room-list'); clear('room-list')
  for (const room of list) {
    box.append(line(h('span', {}, `${room.name} · ${room.visibility} · ${room.status}${room.liveSessionId ? ` · live:${room.liveSessionId}` : ''}`),
      h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await request(`/api/admin/chat-rooms/${encodeURIComponent(room.id)}/archive`, 'POST', {}); await loadRooms() } catch (error) { show(error.message) } } }, '归档'),
      h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await request(`/api/admin/chat-rooms/${encodeURIComponent(room.id)}/close`, 'POST', {}); await loadRooms() } catch (error) { show(error.message) } } }, '关闭'),
      h('button', { class: 'secondary', type: 'button', onclick: async () => { const userId = prompt('要移出的成员 ID'); if (!userId) return; try { await request(`/api/admin/chat-rooms/${encodeURIComponent(room.id)}/remove-member`, 'POST', { userId }); await loadRooms() } catch (error) { show(error.message) } } }, '移出成员'),
      h('button', { class: 'secondary', type: 'button', onclick: async () => { const liveSessionId = prompt('直播会话 ID（留空解除绑定）'); if (liveSessionId === null) return; try { await request(`/api/admin/chat-rooms/${encodeURIComponent(room.id)}/live`, 'POST', { liveSessionId }); await loadRooms() } catch (error) { show(error.message) } } }, '绑定直播')))
  }
}
async function loadMystery() {
  const data = await request('/api/admin/mystery')
  state.mysteryId = data.mystery?.id || null
  const box = document.getElementById('mystery-list'); clear('mystery-list')
  if (!data.mystery) { box.append(h('p', { class: 'muted' }, '尚未创建秘境')); return }
  box.append(line(h('span', {}, `秘境：${data.mystery.name} · ${data.mystery.status}`)))
  for (const group of data.groups) box.append(line(h('span', {}, `小组：${group.name} · ${group.visibility}`), h('button', { class: 'secondary', type: 'button', onclick: async () => { if (!confirm('删除小组及其帖子？')) return; try { await request('/api/admin/mystery/groups/delete', 'POST', { groupId: group.id }); await loadMystery() } catch (error) { show(error.message) } } }, '删除小组')))
  for (const activity of data.activities) box.append(line(h('span', {}, `活动：${activity.title} · ${activity.status} · ${activity.capacity || '不限'}`), h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await request('/api/admin/mystery/activities/status', 'POST', { activityId: activity.id, status: activity.status === 'OPEN' ? 'CLOSED' : 'OPEN' }); await loadMystery() } catch (error) { show(error.message) } } }, activity.status === 'OPEN' ? '关闭' : '开放'), h('button', { class: 'secondary', type: 'button', onclick: async () => { if (!confirm('取消活动？')) return; try { await request('/api/admin/mystery/activities/delete', 'POST', { activityId: activity.id }); await loadMystery() } catch (error) { show(error.message) } } }, '取消活动')))
}
async function loadPoints() {
  const accounts = await request('/api/admin/points/accounts')
  const box = document.getElementById('points-list'); clear('points-list')
  for (const row of accounts.list) box.append(line(h('span', {}, `${row.user.displayName || row.user.username} · 余额 ${row.account.balance} · ${row.account.status} · ${row.user.id}`)))
  const rewards = await request('/api/admin/points/rewards')
  for (const reward of rewards.list) box.append(h('p', {}, `兑换项：${reward.name} · ${reward.cost} 积分 · 库存 ${reward.stock}`))
  const redemptions = await request('/api/admin/points/redemptions')
  for (const row of redemptions.list.slice(0, 20)) {
    const actions = row.status === 'REDEEMED' ? [
      h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await request(`/api/admin/points/redemptions/${encodeURIComponent(row.id)}/fulfill`, 'POST', {}); await loadPoints() } catch (error) { show(error.message) } } }, '发放'),
      h('button', { class: 'secondary', type: 'button', onclick: async () => { if (!confirm('取消并退回积分/库存？')) return; try { await request(`/api/admin/points/redemptions/${encodeURIComponent(row.id)}/cancel`, 'POST', {}); await loadPoints() } catch (error) { show(error.message) } } }, '取消')
    ] : []
    box.append(line(h('span', {}, `兑换：${row.rewardName || row.rewardId} · ${row.userName} · ${row.cost} · ${row.status}`), ...actions))
  }
  const orders = await request('/api/admin/points/orders')
  for (const order of orders.list.slice(0, 20)) {
    const actions = ['CREDITED', 'CLOSED'].includes(order.status) ? [] : [h('button', { class: 'secondary', type: 'button', onclick: async () => { if (!confirm('关闭订单？不会退款。')) return; try { await request(`/api/admin/points/orders/${encodeURIComponent(order.id)}/close`, 'POST', {}); await loadPoints() } catch (error) { show(error.message) } } }, '关闭订单')]
    box.append(line(h('span', {}, `订单：${order.outTradeNo} · ¥${order.amount} · ${order.status}`), ...actions))
  }
}
async function loadTokens() {
  const { list } = await request('/api/admin/rss/tokens')
  const box = document.getElementById('token-list'); clear('token-list')
  for (const token of list) box.append(line(h('span', {}, `${token.feed_type} · ${token.scope} · ${token.token_hint} · ${token.revoked_at ? '已撤销' : '有效'}`), token.revoked_at ? null : h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await request('/api/admin/rss/revoke', 'POST', { id: token.id }); await loadTokens() } catch (error) { show(error.message) } } }, '撤销')))
  return list
}
async function loadReader() {
  const { list } = await request('/api/admin/reader/subscriptions')
  const box = document.getElementById('reader-list'); clear('reader-list')
  for (const sub of list) box.append(line(h('span', {}, `${sub.title} · ${sub.last_status}`),
    h('button', { class: 'secondary', type: 'button', onclick: async () => { try { show(await request(`/api/admin/reader/subscriptions/${encodeURIComponent(sub.id)}/refresh`, 'POST')); await loadReader() } catch (error) { show(error.message) } } }, '刷新'),
    h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await request(`/api/admin/reader/subscriptions/${encodeURIComponent(sub.id)}`, 'DELETE'); await loadReader() } catch (error) { show(error.message) } } }, '删除')))
}
async function loadSensitive() {
  const { list } = await request('/api/admin/sensitive-rules')
  const hits = await request('/api/admin/sensitive-hits')
  const box = document.getElementById('sensitive-list'); clear('sensitive-list')
  for (const rule of list) box.append(h('p', {}, `${rule.pattern} · ${rule.action} · ${rule.replacement || ''}`))
  if (hits.list.length) box.append(h('h4', {}, '最近命中'), ...hits.list.slice(0, 10).map((hit) => h('p', { class: 'muted' }, `${hit.target_type} · ${hit.action} · ${new Date(hit.created_at).toLocaleString()}`)))
}

async function start() {
  let session
  try { session = await request('/api/auth/session') } catch (error) { document.getElementById('admin-state').textContent = error.message; return }
  if (!session.user || session.user.role !== 'OWNER') { document.getElementById('admin-state').textContent = '请先用主人账号登录，再打开此页。'; return }
  document.getElementById('admin-state').textContent = `${session.user.displayName || session.user.username} · OWNER`
  await loadSummary()
  await Promise.all([loadContents(), loadUsers(), loadInvites(), loadRooms(), loadMystery(), loadPoints(), loadTokens(), loadReader(), loadSensitive(), loadDht(), loadAiworkin(), loadLive()])
  showPanel((location.hash || '#overview').slice(1))
  install(document.getElementById('world-form'), '/api/admin/world-settings', 'POST', loadSummary)
  install(document.getElementById('content-form'), '/api/admin/contents', 'POST', loadContents)
  install(document.getElementById('member-form'), '/api/admin/users', 'POST', loadUsers)
  install(document.getElementById('invite-form'), '/api/admin/invites', 'POST', loadInvites)
  install(document.getElementById('password-form'), '/api/admin/access-password', 'POST')
  install(document.getElementById('room-form'), '/api/admin/chat-rooms', 'POST', loadRooms)
  install(document.getElementById('mystery-form'), '/api/admin/mystery', 'POST', loadMystery)
  install(document.getElementById('rule-form'), '/api/admin/points/rules', 'POST', loadPoints)
  install(document.getElementById('package-form'), '/api/admin/points/packages', 'POST', loadPoints)
  install(document.getElementById('adjust-form'), '/api/admin/points/adjust', 'POST', loadPoints)
  install(document.getElementById('payment-form'), '/api/admin/payment-config', 'POST')
  install(document.getElementById('rss-form'), '/api/admin/rss/settings', 'POST', loadSummary)
  install(document.getElementById('reader-form'), '/api/admin/reader/subscriptions', 'POST', loadReader)
  install(document.getElementById('search-form'), '/api/admin/search-settings', 'POST', loadSummary)
  install(document.getElementById('sensitive-form'), '/api/admin/sensitive-rules', 'POST', loadSensitive)
  const group = document.getElementById('group-form'); const activity = document.getElementById('activity-form')
  group.onsubmit = async (event) => { event.preventDefault(); if (!state.mysteryId) return show('请先创建秘境'); try { show(await request('/api/admin/mystery/groups', 'POST', { ...formData(group), mysteryId: state.mysteryId })); group.reset(); await loadMystery() } catch (error) { show(error.message) } }
  activity.onsubmit = async (event) => { event.preventDefault(); if (!state.mysteryId) return show('请先创建秘境'); try { show(await request('/api/admin/mystery/activities', 'POST', { ...formData(activity), mysteryId: state.mysteryId })); activity.reset(); await loadMystery() } catch (error) { show(error.message) } }
  document.getElementById('disable-password').onclick = async () => { try { show(await request('/api/admin/access-password', 'POST', { enabled: false })) } catch (error) { show(error.message) } }
  document.getElementById('rss-token').onclick = async () => { try { document.getElementById('rss-result').textContent = JSON.stringify(await request('/api/admin/rss/token', 'POST', { feedType: 'WORLD', scope: 'OWNER', label: 'owner' }), null, 2); await loadTokens() } catch (error) { show(error.message) } }
  document.getElementById('search-rebuild').onclick = async () => { try { document.getElementById('search-result').textContent = JSON.stringify(await request('/api/admin/search-rebuild', 'POST', {}), null, 2) } catch (error) { show(error.message) } }
  document.getElementById('profile-publish').onclick = async () => { try { document.getElementById('profile-result').textContent = JSON.stringify(await request('/api/admin/profile/publish', 'POST', {}), null, 2) } catch (error) { show(error.message) } }
  document.getElementById('profile-heartbeat').onclick = async () => { try { document.getElementById('profile-result').textContent = JSON.stringify(await request('/api/admin/profile/heartbeat', 'POST', {}), null, 2) } catch (error) { show(error.message) } }
  document.getElementById('profile-remove').onclick = async () => { try { document.getElementById('profile-result').textContent = JSON.stringify(await request('/api/admin/profile', 'DELETE'), null, 2) } catch (error) { show(error.message) } }
  document.getElementById('dht-form').onsubmit = async (event) => {
    event.preventDefault()
    const endpoints = event.target.elements.bootstrap.value.split(',').map((value) => value.trim()).filter(Boolean)
    try { show(await request('/api/admin/dht/bootstrap', 'POST', { endpoints })); await loadDht() } catch (error) { show(error.message) }
  }
  document.getElementById('dht-publish').onclick = async () => { try { show(await request('/api/admin/dht/publish', 'POST', {})); await loadDht() } catch (error) { show(error.message) } }
  document.getElementById('dht-refresh').onclick = async () => { try { show(await request('/api/admin/dht/refresh', 'POST', {})); await loadDht() } catch (error) { show(error.message) } }
  document.getElementById('dht-repair').onclick = async () => { try { show(await request('/api/admin/dht/repair', 'POST', {})); await loadDht() } catch (error) { show(error.message) } }
  document.getElementById('display-form').onsubmit = async (event) => {
    event.preventDefault()
    const form = event.target.elements
    const payload = {}
    for (const key of ['showWorld', 'showBlog', 'showAlbum', 'showLive', 'showChat']) payload[key] = form[key].checked
    for (const key of ['allowWorld', 'allowBlog', 'allowAlbum', 'allowLive', 'allowChat']) payload[key] = form[key].value.split(',').map((value) => value.trim()).filter(Boolean)
    try { show(await request('/api/admin/display-rules', 'POST', payload)); await loadDht() } catch (error) { show(error.message) }
  }
  document.getElementById('live-form').onsubmit = async (event) => {
    event.preventDefault()
    try {
      const iceServers = JSON.parse(event.target.elements.ice.value || '[]')
      document.getElementById('live-result').textContent = JSON.stringify(await request('/api/admin/live-settings', 'POST', { iceServers }), null, 2)
    } catch (error) { show(error.message) }
  }
}
for (const item of document.querySelectorAll('.ad-nav-item[data-panel]')) item.addEventListener('click', () => showPanel(item.dataset.panel))
document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-target-panel]')
  if (target) showPanel(target.dataset.targetPanel)
})
document.getElementById('admin-theme').onchange = (event) => applyTheme(event.target.value)
document.getElementById('admin-lang').value = localStorage.getItem('sw-lang') || 'zh-CN'
document.getElementById('admin-lang').onchange = (event) => {
  localStorage.setItem('sw-lang', event.target.value)
  if (window.SW_I18N) window.SW_I18N.apply(event.target.value)
}
document.getElementById('ad-menu').onclick = () => document.getElementById('ad-rail').classList.toggle('open')
window.addEventListener('hashchange', () => showPanel((location.hash || '#overview').slice(1)))
start()