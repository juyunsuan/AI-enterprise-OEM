const state = { session: { user: null, csrf: null, ownerConfigured: false, locked: false }, world: null, room: null, mystery: null, group: null, poll: null, direct: null, directPoll: null, liveTimer: null, livePc: null }
const $ = (id) => document.getElementById(id)
const THEMES = { forest: '松林', ocean: '海蓝', sunset: '暖橙', midnight: '暗夜' }
const PAGE_META = {
  home: ['我的详情', '本地优先的独立世界'],
  blog: ['博客', '主人发布的公开内容'],
  gallery: ['相册与直播', '相册、视频与只读直播'],
  files: ['文件资产', '当前可见内容下的文件'],
  mystery: ['秘境', '小组、活动与本地成员'],
  chat: ['聊天', '聊天室与 1v1 私聊'],
  worlds: ['三千世界', '只读分布式索引'],
  points: ['积分', '本地社区积分'],
  rss: ['RSS', '本世界 Feed'],
  profile: ['资料卡', '按本地关系展示'],
  footprints: ['足迹', '本地成员足迹'],
  account: ['本地账号', '登录、注册与退出'],
}
function applyTheme(name) {
  const theme = THEMES[name] ? name : 'forest'
  document.documentElement.dataset.theme = theme
  localStorage.setItem('sw-theme', theme)
  const select = $('theme-select')
  if (select) select.value = theme
}
function showPage(page, push = true) {
  const target = PAGE_META[page] ? page : 'home'
  for (const section of document.querySelectorAll('.sw-page')) section.classList.toggle('active', section.dataset.page === target)
  for (const item of document.querySelectorAll('.sw-nav-item[data-page]')) item.classList.toggle('active', item.dataset.page === target)
  const [title, subtitle] = PAGE_META[target]
  $('page-title').textContent = title
  $('page-subtitle').textContent = subtitle
  if (push && location.hash !== `#${target}`) history.pushState(null, '', `#${target}`)
  $('sw-rail').classList.remove('open')
  window.scrollTo({ top: 0, behavior: 'smooth' })
}
applyTheme(localStorage.getItem('sw-theme') || 'forest')
const initialLang = localStorage.getItem('sw-lang') || document.documentElement.lang || 'zh-CN'
if (window.SW_I18N) window.SW_I18N.apply(initialLang)
if ($('lang-select')) $('lang-select').value = initialLang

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
let toastTimer = null
function show(message) {
  const el = $('notice')
  el.textContent = message || ''
  el.classList.toggle('visible', !!message)
  clearTimeout(toastTimer)
  if (message) toastTimer = setTimeout(() => el.classList.remove('visible'), 4200)
}
function clear(node) { node.replaceChildren() }
function muted(text) { return h('p', { class: 'muted' }, text) }
async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) }
  if (options.body && !headers['content-type']) headers['content-type'] = 'application/json'
  if (state.session.csrf && options.method && options.method !== 'GET') headers['x-csrf-token'] = state.session.csrf
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `${response.status}`)
  return data
}
function post(path, body) { return api(path, { method: 'POST', body: JSON.stringify(body || {}) }) }
function del(path) { return api(path, { method: 'DELETE' }) }
function card(title, detail, onClick) {
  const node = h('article', { class: 'card' }, h('strong', {}, title), h('p', {}, detail || ''))
  if (onClick) node.addEventListener('click', onClick)
  return node
}
function renderAuth() {
  const stateText = $('account-state'); const actions = $('account-actions')
  clear(actions)
  $('login-form').hidden = !!state.session.user || !state.session.ownerConfigured
  $('register-form').hidden = !!state.session.user || !state.session.ownerConfigured
  $('register-notice').hidden = !!state.session.user || !state.session.ownerConfigured
  $('admin-link').hidden = state.session.user?.role !== 'OWNER'
  $('account-toggle').textContent = state.session.user ? (state.session.user.displayName || state.session.user.username) : '登录'
  if (!state.session.ownerConfigured) { stateText.textContent = '本世界尚未初始化，请在本机 AWBotDSH 后台创建主人。'; return }
  if (state.session.user) {
    const user = state.session.user
    stateText.textContent = `${user.displayName || user.username} · ${user.role} · 加入于 ${user.createdAt ? new Date(user.createdAt).toLocaleDateString() : '未知'}`
    actions.append(h('button', { class: 'secondary', type: 'button', onclick: async () => { await post('/api/auth/logout'); location.reload() } }, '退出登录'))
    if (user.role === 'OWNER') actions.append(h('a', { class: 'button secondary', href: '/admin' }, '进入管理后台'))
  } else {
    stateText.textContent = '登录后可评论、聊天、参加秘境、签到和兑换。'
  }
}
function requireLogin() { show('请先登录'); return false }

async function loadWorld() {
  state.world = await api('/api/world')
  $('world-name').textContent = state.world.name || '小世界'
  if (!localStorage.getItem('sw-lang') && state.world.defaultLanguage && window.SW_I18N) {
    window.SW_I18N.apply(state.world.defaultLanguage, { persist: false })
    if ($('lang-select')) $('lang-select').value = state.world.defaultLanguage
  }
  renderRail()
  if (state.session.locked || state.world.locked) {
    $('unlock').hidden = false
    $('unlock-hint').textContent = state.world.accessHint ? `提示：${state.world.accessHint}` : ''
    show('本世界已设置访问密码，请先解锁。')
    return false
  }
  $('unlock').hidden = true
  return true
}
function initials(value) { return String(value || 'SW').trim().slice(0, 2).toUpperCase() }
function tag(text, tone = '') { return h('span', { class: `sw-tag ${tone}`.trim() }, text) }
function statBlock(label, value) { return h('div', { class: 'sw-stat' }, h('strong', {}, value), h('span', {}, label)) }
function renderRail() {
  const profile = $('rail-profile'); const world = $('rail-world')
  clear(profile); clear(world)
  const user = state.session.user
  if (user) {
    profile.append(h('div', { class: 'sw-rail-person' }, h('div', { class: 'sw-avatar small' }, initials(user.displayName || user.username)), h('div', {}, h('strong', {}, user.displayName || user.username), h('p', { class: 'muted' }, `@${user.username} · ${user.role}`))))
    profile.append(h('div', { class: 'sw-link-list' }, h('button', { class: 'link-button', type: 'button', onclick: () => showPage('profile') }, '编辑资料卡'), h('button', { class: 'link-button', type: 'button', onclick: () => showPage('points') }, '我的积分'), h('button', { class: 'link-button', type: 'button', onclick: () => showPage('chat') }, '聊天与私聊')))
  } else {
    profile.append(h('h2', {}, '欢迎来到小世界'), h('p', { class: 'muted' }, '登录后可评论、聊天、参加秘境、签到和兑换。'), h('button', { type: 'button', onclick: () => showPage('account') }, '登录 / 注册'))
  }
  const worldName = state.world?.name || '小世界'
  world.append(h('h2', {}, '本世界'), h('p', { class: 'muted' }, `${worldName} · ${state.world?.owner?.displayName || '主人未初始化'}`))
  const chips = h('div', { class: 'sw-chips' })
  if (state.world) {
    chips.append(tag(state.world.visibility || 'PUBLIC'))
    chips.append(tag(state.world.features?.points ? '积分' : '积分关闭', state.world.features?.points ? '' : 'muted'))
    chips.append(tag(state.world.features?.rss ? 'RSS' : 'RSS 关闭', state.world.features?.rss ? '' : 'muted'))
    if (state.world.features?.footprints === false) chips.append(tag('足迹关闭', 'muted'))
  }
  world.append(chips, h('div', { class: 'sw-link-list' }, h('a', { href: '/about' }, '数据与责任'), h('a', { href: '/rss.xml' }, '世界 RSS')))
}
function renderHomeGuest() {
  const avatar = $('home-avatar'); const name = $('home-name'); const meta = $('home-meta'); const tags = $('home-tags'); const actions = $('home-actions'); const guest = $('home-guest'); const stats = $('home-stats')
  avatar.textContent = 'SW'; name.textContent = '我的详情'; meta.textContent = '登录后查看你的本地身份、关系与贡献'; clear(tags); clear(actions); clear(guest); clear(stats)
  tags.append(tag('访客'))
  actions.append(h('button', { type: 'button', onclick: () => showPage('account') }, '登录 / 注册'))
  guest.append(h('div', { class: 'sw-empty-state' }, h('strong', {}, '这是你的独立小世界'), h('p', {}, '账号、内容、关系和聊天都只保存在主人本地设备，与 AIworkin 成员零关联。'), h('button', { type: 'button', onclick: () => showPage('account') }, '开始使用')))
}
async function renderHome() {
  const user = state.session.user
  if (!user) { renderHomeGuest(); await renderHomeRecent(null); return }
  const avatar = $('home-avatar'); const name = $('home-name'); const meta = $('home-meta'); const tags = $('home-tags'); const actions = $('home-actions'); const stats = $('home-stats'); const guest = $('home-guest')
  clear(tags); clear(actions); clear(stats); clear(guest)
  avatar.textContent = initials(user.displayName || user.username)
  name.textContent = user.displayName || user.username
  meta.textContent = `@${user.username} · ${user.role} · 加入于 ${user.createdAt ? new Date(user.createdAt).toLocaleDateString() : '未知'}`
  tags.append(tag(user.role === 'OWNER' ? '主人' : '成员', 'primary'), tag(state.world?.visibility || 'PUBLIC'))
  if (state.world?.features?.points) tags.append(tag('积分'))
  if (state.world?.features?.rss) tags.append(tag('RSS'))
  actions.append(h('button', { class: 'secondary', type: 'button', onclick: () => showPage('profile') }, '编辑资料'), h('button', { class: 'secondary', type: 'button', onclick: () => showPage('account') }, '账号设置'))
  if (user.role === 'OWNER') actions.append(h('a', { class: 'button secondary', href: '/admin' }, '管理后台'))
  const results = await Promise.allSettled([
    api('/api/contents'),
    api('/api/relations/following'),
    api('/api/relations/friends'),
    state.world?.features?.points ? api('/api/points/account') : Promise.resolve(null),
    user.role === 'OWNER' ? api('/api/footprints') : Promise.resolve(null),
  ])
  const contents = results[0].status === 'fulfilled' ? results[0].value.list.length : null
  const following = results[1].status === 'fulfilled' ? results[1].value.list.length : null
  const friends = results[2].status === 'fulfilled' ? results[2].value.list.length : null
  const points = results[3].status === 'fulfilled' && results[3].value ? results[3].value.balance : null
  const footprints = results[4].status === 'fulfilled' && results[4].value ? results[4].value.list.length : null
  stats.append(statBlock('内容', contents ?? '—'), statBlock('关注', following ?? '—'), statBlock('好友', friends ?? '—'), statBlock('积分', points ?? '—'), statBlock('足迹', footprints ?? '—'))
  await renderHomeRecent(contents)
  await renderHomeAccounts(user)
}
async function renderHomeRecent() {
  const target = $('home-recent'); clear(target)
  try {
    const { list } = await api('/api/contents')
    if (!list.length) { target.append(h('div', { class: 'sw-empty-state' }, h('p', {}, '还没有内容'))); return }
    for (const item of list.slice(0, 6)) target.append(card(item.title, String(item.body || '').slice(0, 120), () => { showPage('blog'); openContent(item.id) }))
  } catch (error) { target.append(muted(error.message)) }
}
async function renderHomeAccounts(user) {
  const target = $('home-accounts'); clear(target)
  try {
    const { list } = await api(`/api/accounts?userId=${encodeURIComponent(user.id)}`)
    if (!list.length) { target.append(h('p', { class: 'muted' }, '还没有资料卡条目'), h('button', { class: 'secondary', type: 'button', onclick: () => showPage('profile') }, '去添加')); return }
    const chips = h('div', { class: 'sw-chips' })
    for (const row of list) chips.append(tag(`${row.label || row.kind}：${row.value}`))
    target.append(chips)
  } catch (error) { target.append(muted(error.message)) }
}

async function loadContents() {
  const target = $('contents'); clear(target)
  const { list } = await api('/api/contents')
  if (!list.length) target.append(muted('暂无内容'))
  for (const item of list) target.append(card(item.title, String(item.body || '').slice(0, 160), () => openContent(item.id)))
}
async function openContent(id) {
  showPage('blog')
  const detail = $('content-detail'); clear(detail)
  try {
    const content = await api(`/api/contents/${encodeURIComponent(id)}`)
    detail.append(h('article', { class: 'card wide' }, h('h3', {}, content.title), h('p', { class: 'body' }, String(content.body || ''))))
    const { list } = await api(`/api/contents/${encodeURIComponent(id)}/comments`)
    const comments = h('div', { class: 'comments' })
    comments.append(h('h4', {}, `评论 (${list.length})`))
    for (const comment of list) comments.append(h('p', {}, `${comment.authorName}：${comment.body}${comment.masked ? '（已过滤）' : ''}`))
    if (state.session.user) {
      const form = h('form', {}, h('input', { name: 'body', placeholder: '写评论…', required: 'required', maxlength: '4000' }), h('button', { type: 'submit' }, '发表'))
      form.onsubmit = async (event) => { event.preventDefault(); const data = Object.fromEntries(new FormData(form)); try { await post(`/api/contents/${encodeURIComponent(id)}/comments`, data); await openContent(id) } catch (error) { show(error.message) } }
      comments.append(form)
    } else comments.append(muted('登录后可评论。'))
    detail.append(comments)
  } catch (error) { show(error.message) }
}

async function loadGallery() {
  const target = $('gallery-list'); clear(target)
  const { list } = await api('/api/gallery')
  if (!list.length) target.append(muted('暂无相册或视频'))
  for (const item of list) target.append(card(item.title, item.kind, () => openContent(item.id)))
}
async function loadLive() {
  const status = $('live-status'); const video = $('live-video')
  let live
  try { live = await api('/api/live') } catch (error) { status.textContent = error.message; return }
  if (!live.active) { status.textContent = live.message || '当前没有直播'; return }
  status.textContent = `直播进行中${live.chatRoomName ? ` · 聊天室：${live.chatRoomName}` : ''}${live.url ? '' : ''}`
  if (!live.supported || typeof RTCPeerConnection !== 'function') { status.textContent += ' · 当前宿主未接入可观看的媒体信令'; return }
  if (state.livePc) return
  const peerId = `viewer:${Math.random().toString(36).slice(2)}`
  const pc = new RTCPeerConnection({ iceServers: live.iceServers || [] })
  state.livePc = pc
  pc.addTransceiver('audio', { direction: 'recvonly' }); pc.addTransceiver('video', { direction: 'recvonly' })
  pc.ontrack = (event) => { video.srcObject = event.streams[0]; video.hidden = false }
  pc.onicecandidate = (event) => { if (event.candidate) post('/api/live/signals', { kind: 'ice', candidate: event.candidate, peerId, sessionId: live.sessionId || null }).catch(() => {}) }
  const seen = new Set()
  const poll = async () => {
    try {
      const data = await api(`/api/live/signals?peerId=${encodeURIComponent(peerId)}`)
      const list = Array.isArray(data) ? data : data.list || []
      for (const message of list) {
        const id = message.id || JSON.stringify(message)
        if (seen.has(id)) continue
        seen.add(id)
        if (message.kind === 'offer' && message.offer) {
          await pc.setRemoteDescription(message.offer)
          const answer = await pc.createAnswer(); await pc.setLocalDescription(answer)
          await post('/api/live/signals', { kind: 'answer', answer: pc.localDescription, peerId, sessionId: live.sessionId || null })
        } else if (message.kind === 'ice' && message.candidate) await pc.addIceCandidate(message.candidate).catch(() => {})
      }
    } catch (error) { status.textContent = `直播信令失败：${error.message}`; clearInterval(state.liveTimer); state.liveTimer = null }
  }
  state.liveTimer = setInterval(poll, 2000); poll()
}
async function loadFiles() {
  const target = $('file-list'); clear(target)
  const { list } = await api('/api/files')
  if (!list.length) target.append(muted('暂无文件'))
  for (const file of list) {
    const node = h('a', { class: 'card', href: `/api/files/${encodeURIComponent(file.id)}?download=1` }, `${file.mime} · ${file.size} B`)
    target.append(node)
  }
}

async function loadMystery() {
  const target = $('mystery-view'); clear(target)
  const { mystery } = await api('/api/mysteries')
  state.mystery = mystery
  if (!mystery) { target.append(muted('主人尚未创建秘境。')); return }
  target.append(h('h3', {}, mystery.name), h('p', {}, mystery.summary || ''), muted(`状态：${mystery.status} · 可见性：${mystery.visibility}`))
  if (!state.session.user) { target.append(muted('登录后可加入秘境、发帖和报名活动。')); return }
  if (!mystery.joined) {
    target.append(h('button', { type: 'button', onclick: async () => { try { await post(`/api/mysteries/${encodeURIComponent(mystery.id)}/join`); await loadMystery() } catch (error) { show(error.message) } } }, '加入秘境'))
    return
  }
  const { list: groups } = await api(`/api/mysteries/${encodeURIComponent(mystery.id)}/groups`)
  if (!groups.length) { target.append(muted('暂无小组。')); return }
  const selector = h('select', {}, groups.map((group) => h('option', { value: group.id }, group.name)))
  selector.value = state.group || groups[0].id
  selector.onchange = () => { state.group = selector.value; loadPosts() }
  target.append(h('h4', {}, '小组'), selector)
  const posts = h('div', { id: 'mystery-posts' }); target.append(posts)
  state.group = selector.value
  await loadPosts()
  const postForm = h('form', {}, h('input', { name: 'title', placeholder: '标题', maxlength: '200' }), h('textarea', { name: 'body', rows: '3', placeholder: '帖子正文', required: 'required' }), h('button', { type: 'submit' }, '发帖'))
  postForm.onsubmit = async (event) => { event.preventDefault(); try { await post(`/api/mysteries/${encodeURIComponent(mystery.id)}/groups/${encodeURIComponent(state.group)}/posts`, Object.fromEntries(new FormData(postForm))); await loadPosts() } catch (error) { show(error.message) } }
  target.append(postForm)
  const { list: activities } = await api(`/api/mysteries/${encodeURIComponent(mystery.id)}/activities`)
  const box = h('div', {}, h('h4', {}, '活动'))
  for (const activity of activities) {
    const row = h('div', { class: 'row' }, h('span', {}, `${activity.title} · ${activity.status}`), h('button', { type: 'button', onclick: async () => { try { await post(`/api/mysteries/${encodeURIComponent(mystery.id)}/activities/${encodeURIComponent(activity.id)}/signup`); show('已报名') } catch (error) { show(error.message) } } }, '报名'))
    box.append(row)
  }
  target.append(box)
}
async function loadPosts() {
  const box = $('mystery-posts'); if (!box || !state.mystery || !state.group) return
  clear(box)
  try {
    const { list } = await api(`/api/mysteries/${encodeURIComponent(state.mystery.id)}/groups/${encodeURIComponent(state.group)}/posts`)
    if (!list.length) box.append(muted('暂无帖子'))
    for (const item of list) box.append(h('article', { class: 'card wide' }, h('strong', {}, item.title || '无标题'), h('p', {}, item.body), muted(`${item.authorName}`)))
  } catch (error) { box.append(muted(error.message)) }
}

async function loadRooms() {
  const target = $('room-list'); clear(target)
  const { list } = await api('/api/chat/rooms')
  if (!list.length) { target.append(muted('暂无聊天室')); return }
  for (const room of list) {
    target.append(h('button', { class: state.room === room.id ? 'room active' : 'room', type: 'button', onclick: () => selectRoom(room) }, `${room.name}${room.visibility === 'PUBLIC_READ' ? ' · 只读' : ''}`))
  }
}
async function selectRoom(room) {
  state.room = room.id
  $('message-form').hidden = !state.session.user
  $('chat-status').textContent = `${room.name} · ${room.visibility}`
  await loadRooms(); await loadMessages()
  clearInterval(state.poll); state.poll = setInterval(loadMessages, 5000)
}
async function loadMessages() {
  if (!state.room) return
  const target = $('messages')
  try {
    const { list } = await api(`/api/chat/rooms/${encodeURIComponent(state.room)}/messages`)
    clear(target)
    if (!list.length) target.append(muted('暂无消息'))
    for (const message of list) target.append(h('p', {}, h('strong', {}, `${message.authorName}：`), message.body))
    target.scrollTop = target.scrollHeight
  } catch (error) { $('chat-status').textContent = error.message }
}

async function loadDirect() {
  const targets = $('direct-targets'); const list = $('direct-list'); clear(targets); clear(list)
  if (!state.session.user) { $('direct-message-form').hidden = true; targets.append(muted('登录后可 1v1 私聊。')); return }
  const people = new Map()
  for (const route of ['/api/relations/friends', '/api/relations/following']) {
    try { const data = await api(route); for (const user of data.list) if (user.id !== state.session.user.id) people.set(user.id, user) } catch {}
  }
  if (!people.size) targets.append(muted('暂无可私聊的联系人，先关注或添加好友。'))
  for (const user of people.values()) targets.append(h('button', { class: 'secondary', type: 'button', onclick: () => openDirect(user.id) }, `私聊 ${user.displayName || user.username}`))
  const threads = await api('/api/chat/direct')
  if (!threads.list.length) list.append(muted('暂无 1v1 会话'))
  for (const thread of threads.list) list.append(h('button', { class: state.direct === thread.id ? 'room active' : 'room', type: 'button', onclick: () => selectDirect(thread.id) }, `${thread.otherName}${thread.lastMessage ? ` · ${String(thread.lastMessage).slice(0, 20)}` : ''}`))
}
async function openDirect(userId) {
  try { const thread = await post('/api/chat/direct/open', { userId }); await loadDirect(); await selectDirect(thread.id) } catch (error) { show(error.message) }
}
async function selectDirect(threadId) {
  state.direct = threadId
  $('direct-message-form').hidden = !state.session.user
  clearInterval(state.directPoll); state.directPoll = setInterval(loadDirectMessages, 5000)
  await loadDirectMessages()
}
async function loadDirectMessages() {
  if (!state.direct) return
  try {
    const { list } = await api(`/api/chat/direct/${encodeURIComponent(state.direct)}/messages`)
    const target = $('direct-messages'); clear(target)
    if (!list.length) target.append(muted('暂无消息'))
    for (const message of list) target.append(h('p', {}, h('strong', {}, `${message.authorName}：`), message.body))
    $('direct-status').textContent = '私聊消息只保存在本机 SQLite'
    target.scrollTop = target.scrollHeight
  } catch (error) { $('direct-status').textContent = error.message }
}

async function loadPoints() {
  if (!state.session.user) { $('points-balance').textContent = '登录后查看积分'; clear($('points-actions')); return }
  if (!state.world?.features?.points) { $('points-balance').textContent = '主人尚未开启积分'; clear($('points-actions')); return }
  try {
    const account = await api('/api/points/account')
    $('points-balance').textContent = `${account.balance} 积分 · 累计获得 ${account.lifetimeEarned} · 累计消耗 ${account.lifetimeSpent}`
    const actions = $('points-actions'); clear(actions)
    actions.append(h('button', { type: 'button', onclick: async () => { try { await post('/api/points/checkin'); await loadPoints() } catch (error) { show(error.message) } } }, '每日签到'))
    const visibility = h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await api('/api/points/account', { method: 'PATCH', body: JSON.stringify({ leaderboardVisible: !account.leaderboardVisible }) }); await loadPoints() } catch (error) { show(error.message) } } }, account.leaderboardVisible ? '隐藏排行榜' : '展示排行榜')
    actions.append(visibility)
    const { list: ledger } = await api('/api/points/ledger')
    const ledgerBox = $('points-ledger'); clear(ledgerBox); ledgerBox.append(h('h4', {}, '流水'))
    for (const row of ledger) ledgerBox.append(h('p', {}, `${new Date(row.createdAt).toLocaleString()} · ${row.reason} · ${row.delta > 0 ? '+' : ''}${row.delta} → ${row.balanceAfter}`))
    const { list: rewards } = await api('/api/points/rewards')
    const rewardBox = $('points-rewards'); clear(rewardBox); rewardBox.append(h('h4', {}, '兑换'))
    for (const reward of rewards) {
      const button = h('button', { type: 'button', onclick: async () => { try { await post(`/api/points/rewards/${encodeURIComponent(reward.id)}/redeem`, { idempotencyKey: `web:${state.session.user.id}:${reward.id}:${Date.now()}` }); await loadPoints() } catch (error) { show(error.message) } } }, '兑换')
      rewardBox.append(h('div', { class: 'row' }, h('span', {}, `${reward.name} · ${reward.cost} 积分${reward.stock >= 0 ? ` · 库存 ${reward.stock}` : ''}`), button))
    }
    const { list: packages } = await api('/api/points/packages')
    const packageBox = $('points-packages'); clear(packageBox)
    if (packages.length) packageBox.append(h('h4', {}, '购买积分'))
    for (const pack of packages) {
      const button = h('button', { type: 'button', onclick: async () => { try { const order = await post('/api/points/purchase', { packageId: pack.id }); showOrder(order) } catch (error) { show(error.message) } } }, `购买 ¥${pack.price}`)
      packageBox.append(h('div', { class: 'row' }, h('span', {}, `${pack.name} · ${pack.points + pack.bonusPoints} 积分`), button))
    }
    const leaderboard = await api('/api/points/leaderboard')
    const board = $('points-leaderboard'); clear(board)
    if (leaderboard.enabled && leaderboard.list.length) {
      board.append(h('h4', {}, '排行榜'))
      for (const row of leaderboard.list) board.append(h('p', {}, `#${row.rank} ${row.displayName} · ${row.balance}`))
    }
  } catch (error) { show(error.message) }
}
function showOrder(order) {
  const box = $('points-packages')
  box.append(h('article', { class: 'card wide' }, h('strong', {}, `订单 ${order.status} · ¥${order.amount}`), h('p', { class: 'break' }, order.qrCode || ''), h('button', { type: 'button', onclick: async () => { try { const result = await post(`/api/points/purchase/${encodeURIComponent(order.id)}/query`); show(result.status === 'CREDITED' ? '支付成功，积分已到账' : `订单状态：${result.status}`); await loadPoints() } catch (error) { show(error.message) } } }, '支付完成')))
}

const WORLD_LISTS = { world: ['世界', '/api/worlds/list'], blog: ['博客', '/api/blogs/list'], album: ['相册', '/api/albums/list'], live: ['直播', '/api/live/list'], chat: ['聊天室', '/api/chat-rooms/list'] }
async function loadWorlds() {
  const tabs = $('world-tabs'); clear(tabs)
  for (const [kind, [label]] of Object.entries(WORLD_LISTS)) tabs.append(h('button', { class: 'secondary', type: 'button', onclick: () => loadWorldList(kind) }, label))
  await loadWorldList('world')
}
async function loadWorldList(kind) {
  const target = $('world-list'); clear(target)
  const [, route] = WORLD_LISTS[kind]
  try {
    const { list } = await api(route)
    if (!list.length) { target.append(muted('暂无索引，或主人尚未把其他世界加入展示 allowlist。')); return }
    for (const item of list) {
      const title = item.title || item.name || item.postId || item.albumId || item.liveId || item.roomId || item.worldId
      const detail = [item.status || item.openStatus, item.worldId ? `世界 ${String(item.worldId).slice(0, 8)}…` : '', Number.isFinite(item.onlineCount) ? `${item.onlineCount} 人在线` : '', item.region || ''].filter(Boolean).join(' · ')
      const node = h('article', { class: 'card wide' }, h('strong', {}, title), muted(detail))
      if (item.endpoint) node.append(h('a', { href: item.endpoint, target: '_blank', rel: 'noopener noreferrer' }, '进入主人本地'))
      target.append(node)
    }
  } catch (error) { target.append(muted(error.message)) }
}
async function searchWorlds(event) {
  event.preventDefault()
  showPage('worlds')
  const target = $('world-search-results'); clear(target)
  const data = Object.fromEntries(new FormData(event.target))
  try {
    const result = await post('/api/bot/search', { q: data.q, limit: 20 })
    if (!result.list.length) { target.append(muted('没有命中公开索引。')); return }
    for (const item of result.list) {
      const node = h('article', { class: 'card wide' }, h('strong', {}, item.title || item.docId), h('p', {}, item.summary || ''), muted(`${item.kind} · ${item.worldName || item.worldId}`))
      if (item.entryUrl) node.append(h('a', { href: item.entryUrl, target: '_blank', rel: 'noopener noreferrer' }, '打开'))
      target.append(node)
    }
    if (result.truncated) target.append(muted('结果已截断，仅显示 topK。'))
  } catch (error) { target.append(muted(error.message)) }
}

async function loadRss() {
  const feeds = $('rss-feeds'); clear(feeds)
  const data = await api('/api/rss/feeds')
  if (!data.enabled) { feeds.append(muted('主人尚未开启 RSS 发布。')); return }
  for (const feed of data.list) {
    feeds.append(h('button', { class: 'secondary', type: 'button', onclick: () => loadRssItems(feed) }, feed.title))
    if (data.publicEnabled && feed.url) feeds.append(h('a', { href: feed.url, target: '_blank', rel: 'noopener noreferrer' }, '订阅'))
  }
  if (!state.session.user) { $('rss-items').replaceChildren(muted('登录后可阅读本世界 Feed。')); return }
  await loadRssItems({ type: 'WORLD' })
}
async function loadRssItems(feed) {
  const target = $('rss-items'); clear(target)
  try {
    const id = feed.id ? `&id=${encodeURIComponent(feed.id)}` : ''
    const { list } = await api(`/api/rss/items?feed=${encodeURIComponent(feed.type)}${id}`)
    if (!list.length) { target.append(muted('暂无条目')); return }
    for (const item of list) {
      const mark = h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await post('/api/rss/read', { feed: feed.type, id: feed.id || null, itemId: item.id, read: !item.readAt }); await loadRssItems(feed) } catch (error) { show(error.message) } } }, item.readAt ? '标为未读' : '标为已读')
      target.append(h('article', { class: 'card wide' }, h('strong', {}, item.title || '无标题'), h('p', {}, item.summary || ''), muted(`${item.kind} · ${new Date(item.updatedAt).toLocaleString()}${item.readAt ? ' · 已读' : ''}`), mark))
    }
  } catch (error) { target.append(muted(error.message)) }
}

async function loadProfile() {
  if (!state.session.user) { $('profile-list').replaceChildren(muted('登录后可管理资料卡。')); $('profile-form').hidden = true; return }
  $('profile-form').hidden = false
  const { list } = await api(`/api/accounts?userId=${encodeURIComponent(state.session.user.id)}`)
  const target = $('profile-list'); clear(target)
  if (!list.length) target.append(muted('暂无资料卡条目'))
  for (const row of list) {
    target.append(h('div', { class: 'row' }, h('span', {}, `${row.label || row.kind}：${row.value} · ${row.visibility}`), h('button', { class: 'secondary', type: 'button', onclick: async () => { try { await del(`/api/accounts/${encodeURIComponent(row.id)}`); await loadProfile() } catch (error) { show(error.message) } } }, '删除')))
  }
}
async function loadFootprints() {
  const target = $('footprint-view'); clear(target)
  if (state.world?.features?.footprints === false) { $('footprint-form').hidden = true; target.append(muted('主人未开启足迹。')); return }
  if (!state.session.user) { $('footprint-form').hidden = true; target.append(muted('登录后可留下足迹。')); return }
  if (state.session.user.role === 'OWNER') {
    $('footprint-form').hidden = true
    const { list } = await api('/api/footprints')
    if (!list.length) target.append(muted('暂无足迹'))
    for (const row of list) target.append(h('p', {}, `${row.visitorName} · ${row.dayKey} · ${row.message || '（无留言）'} · ${row.status}`))
    return
  }
  $('footprint-form').hidden = false
  target.append(muted('每天可以留下一条足迹。'))
}

async function start() {
  try { state.session = await api('/api/auth/session') } catch { state.session = { user: null, csrf: null, ownerConfigured: false, locked: false } }
  renderAuth()
  const unlocked = await loadWorld().catch((error) => { show(error.message); return false })
  if (!unlocked) { renderHomeGuest(); showPage('account', false); return }
  for (const load of [loadContents, loadGallery, loadLive, loadFiles, loadMystery, loadRooms, loadDirect, loadWorlds, loadPoints, loadRss, loadProfile, loadFootprints]) {
    try { await load() } catch (error) { show(error.message) }
  }
  await renderHome()
  showPage((location.hash || '#home').slice(1), false)
}

for (const item of document.querySelectorAll('.sw-nav-item[data-page]')) item.addEventListener('click', () => showPage(item.dataset.page))
document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-goto]')
  if (target) showPage(target.dataset.goto)
})
$('theme-select').onchange = (event) => applyTheme(event.target.value)
$('lang-select').onchange = (event) => { if (window.SW_I18N) window.SW_I18N.apply(event.target.value) }
$('rail-toggle').onclick = () => $('sw-rail').classList.toggle('open')
window.addEventListener('hashchange', () => showPage((location.hash || '#home').slice(1), false))
$('account-toggle').onclick = () => showPage('account')
$('login-form').onsubmit = async (event) => {
  event.preventDefault()
  try { await post('/api/auth/login', Object.fromEntries(new FormData(event.target))); location.reload() } catch (error) { show(error.message) }
}
$('register-form').onsubmit = async (event) => {
  event.preventDefault()
  const data = Object.fromEntries(new FormData(event.target))
  try {
    await post('/api/auth/register', data)
    await post('/api/auth/login', { username: data.username, password: data.password })
    location.reload()
  } catch (error) { show(error.message) }
}
$('unlock-form').onsubmit = async (event) => {
  event.preventDefault()
  try { await post('/api/auth/world-unlock', Object.fromEntries(new FormData(event.target))); location.reload() } catch (error) { show(error.message) }
}
$('world-search').onsubmit = searchWorlds
$('direct-message-form').onsubmit = async (event) => {
  event.preventDefault()
  try { await post(`/api/chat/direct/${encodeURIComponent(state.direct)}/messages`, Object.fromEntries(new FormData(event.target))); event.target.reset(); await loadDirectMessages() } catch (error) { $('direct-status').textContent = error.message }
}
$('message-form').onsubmit = async (event) => {
  event.preventDefault()
  const form = event.target
  try { await post(`/api/chat/rooms/${encodeURIComponent(state.room)}/messages`, Object.fromEntries(new FormData(form))); form.reset(); await loadMessages() } catch (error) { $('chat-status').textContent = error.message }
}
$('profile-form').onsubmit = async (event) => {
  event.preventDefault()
  try { await post('/api/accounts', Object.fromEntries(new FormData(event.target))); event.target.reset(); await loadProfile() } catch (error) { show(error.message) }
}
$('footprint-form').onsubmit = async (event) => {
  event.preventDefault()
  try { await post('/api/footprints', Object.fromEntries(new FormData(event.target))); show('足迹已留下'); await loadFootprints() } catch (error) { show(error.message) }
}
start()