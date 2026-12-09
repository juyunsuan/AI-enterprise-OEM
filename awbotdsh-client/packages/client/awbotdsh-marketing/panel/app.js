(function () {
  'use strict'

  var LOCALES = window.MarketingLocales || { zh: {}, en: {} }
  var IS_SETTINGS = window.location.pathname === '/marketing/settings'
  var S = {
    locale: 'zh',
    hostTheme: 'dark',
    appearance: 'follow',
    view: 'overview',
    feature: 'geo',
    geoView: 'report',
    skillsView: 'library',
    skillsData: null,
    navData: null,
    navQuery: '',
    navManage: false,
    distributionData: null,
    distributionQuery: '',
    distributionMedia: '',
    distributionStatus: '',
    wechat: { data: null, loading: false, error: '', busy: false, busyId: 0 },
    growth: { KOL: null, GOOGLE: null },
    growthQuery: '',
    growthLevel: '',
    growthStatus: '',
    growthPlatform: '',
    growthCategory: '',
    googleResults: null,
    googleLoading: false,
    googleMax: 10,
    googleQuery: '',
    serpKeyInput: '',
    serpSaving: false,
    conn: {
      meta: null,
      list: null,
      total: 0,
      page: 1,
      pageSize: 9,
      loading: false,
      error: '',
      category: 'marketing',
      keyword: '',
      province: '',
      city: '',
      filtersOpen: false,
      filters: {
        channels: [],
        talentCategories: [],
        talentTypes: [],
        serviceScenarios: [],
        identityTypes: [],
        associationTypes: [],
        categoryKeys: [],
        minFollowers: '',
        maxFollowers: '',
        minScore: '',
        minMembers: '',
        maxMembers: '',
        sort: 'latest'
      },
      detail: null
    },
    aiModel: '',
    state: null,
    projectId: null,
    projectData: null,
    report: null,
    observations: [],
    batchId: 0,
    error: '',
    busy: false
  }
  var app = document.getElementById('app')

  function t (key, vars) {
    var dict = LOCALES[S.locale] || {}
    var fallback = LOCALES.zh || {}
    var value = dict[key] || fallback[key] || key
    if (vars) {
      Object.keys(vars).forEach(function (name) {
        value = value.split('{' + name + '}').join(String(vars[name]))
      })
    }
    return value
  }

  function h (tag, attrs) {
    var node = document.createElement(tag)
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key]
        if (value === undefined || value === null || value === false) return
        if (key === 'class') node.className = value
        else if (key === 'text') node.textContent = String(value)
        else if (key === 'onclick') node.addEventListener('click', value)
        else if (key === 'onchange') node.addEventListener('change', value)
        else if (key === 'oninput') node.addEventListener('input', value)
        else if (key === 'value') node.value = value
        else if (key === 'checked') node.checked = Boolean(value)
        else if (key === 'disabled') node.disabled = Boolean(value)
        else if (key === 'multiple') node.multiple = Boolean(value)
        else node.setAttribute(key, String(value))
      })
    }
    for (var i = 2; i < arguments.length; i += 1) append(node, arguments[i])
    return node
  }

  function append (node, child) {
    if (child === null || child === undefined || child === false) return
    if (Array.isArray(child)) {
      child.forEach(function (item) { append(node, item) })
      return
    }
    if (child instanceof Node) node.appendChild(child)
    else node.appendChild(document.createTextNode(String(child)))
  }

  function clear (node) { node.replaceChildren() }

  function badge (text, tone) { return h('span', { class: 'badge ' + (tone || 'gray') }, text) }

  async function api (action, body) {
    var options = body === undefined
      ? {}
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    var response = await fetch('/api/marketing/' + action, options)
    var data = null
    try { data = await response.json() } catch (error) { data = null }
    if (!response.ok) throw new Error((data && data.error) || ('HTTP ' + response.status))
    return data
  }

  function toast (message, kind) {
    var root = document.getElementById('toast-root')
    var item = h('div', { class: 'toast ' + (kind || '') }, message)
    root.appendChild(item)
    setTimeout(function () { item.remove() }, 4200)
  }

  function reportError (prefix, error) {
    toast(prefix + ': ' + (error && error.message ? error.message : String(error)), 'error')
  }

  function downloadText (filename, content, type) {
    var blob = new Blob([content], { type: type })
    var url = URL.createObjectURL(blob)
    var link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
  }

  function csvCell (value) {
    return '"' + String(value === null || value === undefined ? '' : value).replace(/"/g, '""') + '"'
  }

  function csvText (rows) {
    return '\ufeff' + rows.map(function (row) { return row.map(csvCell).join(',') }).join('\n')
  }

  async function loadState () {
    try {
      setState(await api('state'))
      if (!S.projectId && S.state.projects.length) S.projectId = S.state.projects[0].id
      if (S.projectId) await loadProject()
      render()
    } catch (error) {
      S.error = t('error.loadState', { message: error.message || String(error) })
      render()
    }
  }

  async function loadSkills () {
    try {
      S.skillsData = await api('skills')
    } catch (error) {
      reportError(t('common.error'), error)
      S.skillsData = { skills: [], categories: [], context: null, runs: [], artifacts: [], loadError: true }
    }
  }

  async function loadNav () {
    try {
      S.navData = await api('nav')
    } catch (error) {
      reportError(t('common.error'), error)
      S.navData = { categories: [], items: [], loadError: true }
    }
  }

  async function loadDistribution () {
    try {
      S.distributionData = await api('distribution')
    } catch (error) {
      reportError(t('common.error'), error)
      S.distributionData = { meta: { platforms: [], mediaTypes: [], logStatuses: [], contentStatuses: [] }, contents: [], loadError: true }
    }
  }

  async function loadGrowth (type) {
    try {
      S.growth[type] = await api('growth?type=' + type)
    } catch (error) {
      reportError(t('common.error'), error)
      S.growth[type] = {
        meta: { statuses: [], levels: [], channels: [], outreachStatuses: [], types: [] },
        leads: [],
        outreach: [],
        followUps: [],
        stats: { total: 0, hot: 0, contacted: 0, qualified: 0, pendingFollowUps: 0 },
        loadError: true
      }
    }
  }

  async function openFeature (id) {
    S.view = 'feature'
    S.feature = id
    if (id === 'geo') {
      if (S.projectId) await loadProject()
    } else if (id === 'skills') {
      await loadSkills()
    } else if (id === 'nav') {
      await loadNav()
    } else if (id === 'distribution') {
      await loadDistribution()
    } else if (id === 'wechat-mp') {
      await loadWechat()
    } else if (id === 'kol') {
      S.growthLevel = ''; S.growthStatus = ''; S.growthPlatform = ''; S.growthCategory = ''; S.growthQuery = ''
      await loadGrowth('KOL')
      await loadConnectionsMeta()
      await loadConnections()
    } else if (id === 'google-leads') {
      S.growthLevel = ''; S.growthStatus = ''; S.growthPlatform = ''; S.growthCategory = ''
      await loadGrowth('GOOGLE')
    }
    render()
  }

  function featureShell () {
    if (!S.state) return h('main', { class: 'page' }, h('div', { class: 'notice' }, t('common.loading')))
    if (S.feature === 'skills') return skillsShell()
    if (S.feature === 'nav') return navShell()
    if (S.feature === 'distribution') return distributionShell()
    if (S.feature === 'wechat-mp') return wechatShell()
    if (S.feature === 'kol') return growthShell('KOL')
    if (S.feature === 'google-leads') return growthShell('GOOGLE')
    return geoShell()
  }

  async function loadProject () {
    if (!S.projectId) { S.projectData = null; S.report = null; return }
    try {
      S.projectData = await api('project?id=' + S.projectId)
      S.auto = S.projectData.auto || null
      S.report = await api('report?projectId=' + S.projectId + '&batchId=' + (S.batchId || 0))
      if (S.geoView === 'batchDetail') await loadObservations(S.batchId)
    } catch (error) {
      reportError(t('error.loadProject', { message: error.message || String(error) }), error)
    }
  }

  async function loadReport (batchId) {
    if (!S.projectId) return
    S.batchId = batchId || 0
    try {
      S.report = await api('report?projectId=' + S.projectId + '&batchId=' + S.batchId)
      render()
    } catch (error) { reportError(t('error.loadProject', { message: error.message || String(error) }), error) }
  }

  async function loadObservations (batchId) {
    if (!batchId) { S.observations = []; return }
    try {
      S.observations = await api('observations?batchId=' + batchId)
      render()
    } catch (error) { reportError(t('error.loadProject', { message: error.message || String(error) }), error) }
  }

  async function selectProject (id) {
    S.projectId = Number(id)
    S.batchId = 0
    S.projectData = null
    S.report = null
    S.observations = []
    await loadProject()
    render()
  }

  function currentFeature () {
    return ((S.state && S.state.features) || []).filter(function (feature) { return feature.id === S.feature })[0] || null
  }

  function backToOverview () {
    S.view = 'overview'
    render()
  }

  function header () {
    var feature = currentFeature()
    var inSettings = S.view === 'feature' && S.geoView === 'settings'
    return h('header', { class: 'topbar' },
      h('div', { class: 'brand' },
        h('div', { class: 'logo' }, 'M'),
        h('div', null, h('h1', { text: t('title') }), h('p', { text: inSettings ? t('settings.title') : t('subtitle') }))
      ),
      h('div', { class: 'topnav' },
        S.view === 'feature' && feature && !inSettings ? h('span', { class: 'muted' }, feature.name) : null,
        S.view === 'feature' && !IS_SETTINGS
          ? h('button', { class: 'btn small', onclick: backToOverview }, '← ' + t('common.back'))
          : null,
        h('button', {
          class: 'btn small' + (inSettings ? ' primary' : ''),
          'aria-current': inSettings ? 'page' : undefined,
          onclick: openSettingsView
        }, t('nav.settings'))
      )
    )
  }

  function overview () {
    var features = (S.state && S.state.features) || []
    return h('main', { class: 'page' },
      h('section', { class: 'hero' },
        h('h2', { text: t('overview.heroTitle') }),
        h('p', { text: t('overview.heroDesc') }),
        h('div', { class: 'meta' },
          h('span', { class: 'pill' }, t('overview.standalone')),
          h('span', { class: 'pill' }, t('overview.local') + ': ' + ((S.state && S.state.meta && S.state.meta.dataDir) || '—'))
        )
      ),
      h('h3', { class: 'section-title', text: t('overview.features') }),
      h('div', { class: 'feature-grid' }, features.map(function (feature) {
        return h('article', { class: 'feature-card' },
          h('div', { class: 'tagline' }, feature.status === 'ready' ? 'READY' : feature.status),
          h('h3', { text: feature.name }),
          h('p', { text: feature.description }),
          h('div', { class: 'tags' }, (feature.tags || []).map(function (tag) { return h('span', { class: 'pill' }, tag) })),
          h('div', { class: 'actions' },
            h('button', {
              class: 'btn primary',
              onclick: function () { void openFeature(feature.id) }
            }, t('overview.open'))
          )
        )
      }))
    )
  }

  function projectToolbar () {
    var projects = (S.state && S.state.projects) || []
    return h('div', { class: 'toolbar' },
      h('label', { class: 'muted' }, t('geo.projects')),
      h('select', {
        value: S.projectId || '',
        onchange: function (event) { void selectProject(event.target.value) }
      }, projects.map(function (project) {
        return h('option', { value: project.id, selected: project.id === S.projectId }, project.brand + (project.industry ? '（' + project.industry + '）' : ''))
      })),
      h('button', { class: 'btn primary', onclick: function () { openProjectForm(null) } }, '＋ ' + t('geo.newProject')),
      S.projectData ? h('button', { class: 'btn', onclick: function () { openProjectForm(S.projectData.project) } }, t('geo.projectSettings')) : null,
      S.projectData ? h('button', { class: 'btn danger', onclick: function () { deleteProject() } }, t('geo.deleteProject')) : null
    )
  }

  function geoSummary () {
    var project = S.projectData && S.projectData.project
    if (!project) return null
    return h('div', { class: 'notice' },
      t('geo.summary', {
        brand: project.brand,
        industry: project.industry || t('geo.noIndustry'),
        competitors: (project.competitors || []).join(' / ') || t('geo.noCompetitors'),
        platforms: (project.platforms || []).join(' / ') || t('geo.noPlatforms')
      })
    )
  }

  function geoShell () {
    if (!S.state) return h('main', { class: 'page' }, h('div', { class: 'notice' }, t('common.loading')))
    if (!(S.state.projects || []).length) {
      return h('main', { class: 'page' },
        projectToolbar(),
        S.geoView === 'settings'
          ? settingsView()
          : h('div', { class: 'panel' }, h('p', { class: 'muted' }, t('geo.noProject')))
      )
    }
    return h('main', { class: 'page' },
      projectToolbar(),
      geoSummary(),
      h('div', { class: 'tabs' }, [
        ['report', t('geo.report')], ['questions', t('geo.questions')], ['batches', t('geo.batches')],
        ['topics', t('geo.topics')], ['press', t('geo.press')], ['settings', t('geo.settings')]
      ].map(function (item) {
        return h('button', {
          class: 'tab' + (S.geoView === item[0] || (S.geoView === 'batchDetail' && item[0] === 'batches') ? ' active' : ''),
          onclick: function () {
            S.geoView = item[0]
            if (item[0] === 'report') void loadReport(S.batchId)
            else render()
          }
        }, item[1])
      })),
      geoViewContent()
    )
  }

  function geoViewContent () {
    if (!S.projectData) return h('div', { class: 'panel' }, h('p', { class: 'muted' }, t('common.loading')))
    if (S.geoView === 'report') return reportView()
    if (S.geoView === 'questions') return questionsView()
    if (S.geoView === 'batches') return batchesView()
    if (S.geoView === 'batchDetail') return batchDetailView()
    if (S.geoView === 'topics') return topicsView()
    if (S.geoView === 'press') return pressView()
    if (S.geoView === 'settings') return settingsView()
    return h('div')
  }

  function stat (label, value, hint) {
    return h('div', { class: 'stat' },
      h('div', { class: 'label' }, label),
      h('div', { class: 'value' }, value),
      hint ? h('div', { class: 'hint' }, hint) : null
    )
  }

  function table (columns, rows) {
    var head = h('tr', null, columns.map(function (column) { return h('th', null, column.title) }))
    var body = rows.length
      ? rows.map(function (row, index) {
        return h('tr', null, columns.map(function (column) {
          var value = column.render ? column.render(row, index) : row[column.key]
          return h('td', { class: column.class || '' }, value === null || value === undefined || value === '' ? t('common.none') : value)
        }))
      })
      : [h('tr', null, h('td', { class: 'empty', colspan: columns.length }, t('common.none')))]
    return h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', null, head), h('tbody', null, body)))
  }

  function pct (value) {
    if (value === null || value === undefined) return '—'
    return (value * 100).toFixed(1) + '%'
  }

  function score (value) {
    if (value === null || value === undefined) return '—'
    return Number(value).toFixed(1)
  }

  function tierTone (tier) {
    if (tier === '优') return 'green'
    if (tier === '良') return 'sky'
    if (tier === '中') return 'orange'
    return 'red'
  }

  function priorityTone (priority) {
    if (priority === 'P0') return 'red'
    if (priority === 'P1') return 'orange'
    return 'gray'
  }

  function reportView () {
    if (!S.report) return h('div', { class: 'panel' }, h('p', { class: 'muted' }, t('report.loading')))
    var report = S.report
    if (!report.current) {
      return h('div', { class: 'panel' }, h('p', { class: 'muted' }, t('report.noBatch')))
    }
    var current = report.current
    var m = report.metrics
    var prev = report.prevMetrics
    var simulated = current.dataNature !== 'real'
    var batchBar = h('div', { class: 'toolbar' },
      h('span', { class: 'muted' }, t('report.batch')),
      h('select', {
        value: current.id,
        onchange: function (event) { void loadReport(Number(event.target.value)) }
      }, report.batches.map(function (batch) {
        return h('option', {
          value: batch.id,
          selected: batch.id === current.id
        }, batch.periodLabel + '（' + (batch.dataNature === 'real' ? t('batch.real') : t('batch.simulated')) + ' · ' + (batch.observationCount || 0) + '）')
      })),
      badge(simulated ? t('batch.simulated') : t('batch.real'), simulated ? 'orange' : 'green'),
      h('span', { class: 'muted' }, report.baseline && report.baseline.id !== current.id
        ? t('report.baseline') + ': ' + report.baseline.periodLabel
        : t('report.firstBaseline')),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn', disabled: !m || !m.total, onclick: function () { void copyReport() } }, t('report.copy')),
      h('button', { class: 'btn', onclick: function () { exportGeoReportJson() } }, t('report.exportJson')),
      h('button', { class: 'btn', disabled: !(report.gaps || []).length, onclick: function () { exportGeoReportCsv() } }, t('report.exportCsv'))
    )
    if (!m || !m.total) {
      return h('div', null,
        batchBar,
        h('div', { class: 'notice warn' }, t('report.noObservation')),
        h('button', { class: 'btn primary', onclick: function () { S.geoView = 'batches'; render() } }, '＋ ' + t('report.goRecord'))
      )
    }
    return h('div', null,
      batchBar,
      h('div', { class: 'notice' + (simulated ? ' warn' : '') },
        h('strong', null, t('report.summary')),
        h('ol', { class: 'summary-list' }, (report.summary || []).map(function (line) { return h('li', null, line) }))
      ),
      h('div', { class: 'stat-grid' },
        stat(t('report.exposure'), h('span', null, score(m.exposureScore) + ' ', badge(m.tier, tierTone(m.tier))), t('report.metricHint')),
        stat(t('report.mentionRate'), pct(m.mentionRate), prev ? t('report.prev', { value: pct(prev.mentionRate) }) : t('report.firstBaseline')),
        stat(t('report.listRate'), pct(m.listRate), prev ? t('report.prev', { value: pct(prev.listRate) }) : t('report.firstBaseline')),
        stat(t('report.avgRank'), m.avgRank === null ? t('report.noRank') : t('report.rankValue', { value: score(m.avgRank) }), prev && prev.avgRank !== null ? t('report.prev', { value: t('report.rankValue', { value: score(prev.avgRank) }) }) : ''),
        stat(t('report.citationQuality'), score(m.citationQuality), '报告/官网/百科=100，评测/社区=60，无引用=30'),
        stat(t('report.samples'), m.total + ' ' + t('unit.items'), '点名 ' + m.mentioned + ' · 负面 ' + m.negative)
      ),
      h('h3', { class: 'section-title' }, t('report.platformTable')),
      table([
        { title: t('report.platform'), key: 'platform', class: 'cell-strong' },
        { title: t('report.total'), key: 'total' },
        { title: t('report.mentioned'), key: 'mentioned' },
        { title: t('report.listed'), key: 'listed' },
        { title: t('report.avgRank'), render: function (row) { return row.avgRank === null ? t('report.noRank') : score(row.avgRank) } },
        { title: t('report.topCitation'), key: 'topCitation' },
        { title: t('report.note'), render: function (row) { return row.tip ? badge(row.tip, 'orange') : '—' } }
      ], report.platforms || []),
      h('h3', { class: 'section-title' }, t('report.competitorTable')),
      (report.competitors || []).length
        ? table([
          { title: t('report.competitor'), key: 'name', class: 'cell-strong' },
          { title: t('report.mentionRate'), render: function (row) { return row.mentionRate + '%' } },
          { title: t('report.coverGap'), render: function (row) { return row.coverGap ? badge(row.coverGap, 'red') : '0' } }
        ], report.competitors)
        : h('div', { class: 'notice' }, t('report.noCompetitors')),
      h('h3', { class: 'section-title' }, t('report.gaps')),
      h('p', { class: 'muted' }, t('report.gapHint')),
      (report.gaps || []).length
        ? table([
          { title: t('report.priority'), render: function (row) { return badge(row.priority, priorityTone(row.priority)) } },
          { title: t('report.gapType'), key: 'gapType' },
          { title: t('report.question'), key: 'text', class: 'cell-wrap' },
          { title: t('report.questionType'), key: 'type' },
          { title: t('report.platforms'), render: function (row) { return (row.platforms || []).join(' / ') } },
          { title: t('report.detail'), key: 'detail', class: 'cell-wrap' },
          { title: t('report.suggestForm'), key: 'suggestForm' },
          {
            title: t('common.actions'),
            render: function (row) {
              return h('button', { class: 'btn small primary', onclick: function () { addTopicFromGap(row) } }, t('report.addTopic'))
            }
          }
        ], report.gaps)
        : h('div', { class: 'notice ok' }, t('report.noGaps')),
      h('h3', { class: 'section-title' }, t('report.actions')),
      table([
        { title: t('report.priority'), render: function (row) { return badge(row.priority, priorityTone(row.priority)) } },
        { title: t('report.action'), key: 'action', class: 'cell-wrap' },
        { title: t('report.skill'), key: 'skill' },
        { title: t('report.owner'), key: 'owner' },
        { title: t('report.due'), key: 'due' }
      ], report.actions || [])
    )
  }

  function reportMarkdown () {
    var report = S.report
    if (!report || !report.current) return ''
    var m = report.metrics
    var lines = [
      '# GEO 效果报告 · ' + report.project.brand,
      '',
      '- 采集批次：' + report.current.periodLabel,
      '- 回答样本：' + m.total + ' 条（点名 ' + m.mentioned + ' 条）',
      '',
      '## 核心指标',
      '- 曝光效果分数：' + score(m.exposureScore) + '（' + m.tier + '）',
      '- 提及率：' + pct(m.mentionRate),
      '- 上榜率：' + pct(m.listRate),
      '- 平均排名：' + (m.avgRank === null ? '无上榜样本' : '第 ' + score(m.avgRank) + ' 位'),
      '- 引用质量得分：' + score(m.citationQuality),
      '- 负面提及率：' + pct(m.negativeRate),
      '',
      '## 结论摘要'
    ]
    ;(report.summary || []).forEach(function (line, index) { lines.push((index + 1) + '. ' + line) })
    lines.push('', '## 分平台摘要', '| 平台 | 回答条数 | 点名条数 | 上榜条数 | 平均排名 | 主要引用题材 |', '| --- | --- | --- | --- | --- | --- |')
    ;(report.platforms || []).forEach(function (row) {
      lines.push('| ' + row.platform + ' | ' + row.total + ' | ' + row.mentioned + ' | ' + row.listed + ' | ' + (row.avgRank === null ? '—' : score(row.avgRank)) + ' | ' + row.topCitation + ' |')
    })
    lines.push('', '## 可见度缺口与机会点', '| 优先级 | 缺口类型 | 监控问题 | 缺口说明 | 建议内容形态 |', '| --- | --- | --- | --- | --- |')
    if ((report.gaps || []).length) {
      report.gaps.forEach(function (row) { lines.push('| ' + row.priority + ' | ' + row.gapType + ' | ' + row.text + ' | ' + row.detail + ' | ' + row.suggestForm + ' |') })
    } else lines.push('| — | — | — | 本轮未发现明显缺口 | — |')
    lines.push('', '## 下一步动作清单', '| 优先级 | 动作 | 负责角色 | 建议时限 |', '| --- | --- | --- | --- |')
    ;(report.actions || []).forEach(function (row) { lines.push('| ' + row.priority + ' | ' + row.action + ' | ' + row.owner + ' | ' + row.due + ' |') })
    return lines.join('\n')
  }

  function exportGeoReportJson () {
    if (!S.report) return
    downloadText('geo-report.json', JSON.stringify(S.report, null, 2), 'application/json')
  }

  function exportGeoReportCsv () {
    if (!S.report) return
    var rows = [[
      t('report.priority'), t('report.gapType'), t('report.question'), t('report.questionType'),
      t('report.platforms'), t('report.detail'), t('report.suggestForm')
    ]]
    ;(S.report.gaps || []).forEach(function (gap) {
      rows.push([gap.priority, gap.gapType, gap.text, gap.type, (gap.platforms || []).join(' / '), gap.detail, gap.suggestForm])
    })
    downloadText('geo-gaps.csv', csvText(rows), 'text/csv;charset=utf-8')
  }

  async function copyReport () {
    try {
      await navigator.clipboard.writeText(reportMarkdown())
      toast(t('report.copied'), 'ok')
    } catch (error) { toast(t('report.copyFailed'), 'error') }
  }

  function openProjectForm (project) {
    var meta = (S.state && S.state.meta) || {}
    openForm({
      title: project ? t('geo.projectSettings') : t('geo.newProject'),
      submitText: t('common.save'),
      fields: [
        { name: 'brand', label: '品牌名称 *', value: project ? project.brand : '', required: true },
        { name: 'brand_aliases', label: '品牌别名（逗号分隔）', value: project ? project.brandAliases : '' },
        { name: 'industry', label: '所属行业', value: project ? project.industry : '' },
        { name: 'competitors', label: '竞品名称（逗号分隔）', value: project ? (project.competitors || []).join(',') : '' },
        { name: 'platforms', label: '监控平台', type: 'multiselect', value: project ? project.platforms : (meta.platforms || []), options: (meta.platforms || []).map(function (item) { return { value: item, label: item } }) },
        { name: 'note', label: '备注', type: 'textarea', value: project ? project.note : '' }
      ],
      onSubmit: async function (values) {
        if (project) await api('project/update', Object.assign({ id: project.id }, values))
        else {
          var created = await api('project/create', values)
          S.projectId = created.id
        }
        setState(await api('state'))
        await loadProject()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function deleteProject () {
    var project = S.projectData && S.projectData.project
    if (!project) return
    var ok = await confirmDialog(t('confirm.deleteTitle'), '确认删除项目「' + project.brand + '」？其问题、批次、观测与选题一并删除，且不可恢复。')
    if (!ok) return
    try {
      await api('project/delete', { id: project.id })
      S.projectId = null
      S.projectData = null
      S.report = null
      setState(await api('state'))
      if (S.state.projects.length) S.projectId = S.state.projects[0].id
      if (S.projectId) await loadProject()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function questionsView () {
    var data = S.projectData
    var rows = data.questions || []
    var meta = S.state.meta || {}
    var quota = (meta.questionTypes || []).map(function (item) {
      var count = rows.filter(function (row) { return row.type === item.type }).length
      return item.type + ' ' + count + '/' + item.target + '（' + item.share + '%）'
    }).join(' · ')
    return h('div', null,
      h('div', { class: 'notice' }, t('question.quota', { quota: quota })),
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn primary', onclick: function () { openQuestionForm(null) } }, '＋ ' + t('question.add')),
        h('span', { class: 'muted' }, t('question.count', { count: rows.length }))
      ),
      table([
        { title: t('question.seq'), key: 'seq' },
        { title: t('question.text'), key: 'text', class: 'cell-wrap' },
        { title: t('question.type'), key: 'type' },
        { title: t('question.scenario'), key: 'scenario' },
        { title: t('question.expectedForm'), key: 'expectedAnswerForm' },
        { title: t('question.priority'), render: function (row) { return badge(row.priority, priorityTone(row.priority)) } },
        {
          title: t('question.status'),
          render: function (row) { return row.status === 'ACTIVE' ? badge(t('question.active'), 'green') : badge(t('question.retired'), 'gray') }
        },
        {
          title: t('common.actions'),
          class: 'actions-cell',
          render: function (row) {
            return h('div', { class: 'toolbar', style: 'margin:0' },
              h('button', { class: 'btn small', onclick: function () { openQuestionForm(row) } }, t('common.edit')),
              h('button', {
                class: 'btn small',
                onclick: function () { void toggleQuestion(row) }
              }, row.status === 'ACTIVE' ? t('question.retire') : t('question.enable')),
              h('button', { class: 'btn small danger', onclick: function () { void deleteQuestion(row) } }, t('common.delete'))
            )
          }
        }
      ], rows)
    )
  }

  function openQuestionForm (question) {
    var meta = S.state.meta || {}
    openForm({
      title: question ? t('common.edit') : t('question.add'),
      submitText: t('common.save'),
      fields: [
        { name: 'text', label: t('question.text') + ' *', value: question ? question.text : '', required: true },
        { name: 'type', label: t('question.type'), type: 'select', value: question ? question.type : '品类词', options: (meta.questionTypes || []).map(function (item) { return { value: item.type, label: item.type } }) },
        { name: 'priority', label: t('question.priority'), type: 'select', value: question ? question.priority : 'P1', options: ['P0', 'P1', 'P2'].map(function (item) { return { value: item, label: item } }) },
        { name: 'scenario', label: t('question.scenario'), value: question ? question.scenario : '' },
        { name: 'expected_answer_form', label: t('question.expectedForm'), value: question ? question.expectedAnswerForm : '' }
      ],
      onSubmit: async function (values) {
        if (question) await api('question/update', Object.assign({ id: question.id }, values))
        else await api('question/create', Object.assign({ projectId: S.projectId }, values))
        await loadProject()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function toggleQuestion (question) {
    var retiring = question.status === 'ACTIVE'
    var ok = await confirmDialog(
      retiring ? t('question.retire') : t('question.enable'),
      t(retiring ? 'question.retireConfirm' : 'question.enableConfirm', { text: question.text })
    )
    if (!ok) return
    try {
      await api('question/update', { id: question.id, status: retiring ? 'RETIRED' : 'ACTIVE' })
      await loadProject()
      toast(t('common.saved'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  async function deleteQuestion (question) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('question.deleteConfirm', { text: question.text })))) return
    try {
      await api('question/delete', { id: question.id })
      await loadProject()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function autoCard () {
    var auto = S.auto
    if (!auto) return null
    var run = auto.currentRun
    return h('div', { class: 'auto-card' },
      h('div', { class: 'row' },
        h('strong', null, auto.enabled ? t('batch.autoOn', { week: auto.weekLabel }) : t('batch.autoOff')),
        badge(auto.enabled ? t('question.active') : t('common.none'), auto.enabled ? 'green' : 'gray'),
        h('div', { class: 'spacer' }),
        h('button', {
          class: 'btn' + (auto.enabled ? ' danger' : ' primary'),
          onclick: function () { void toggleAuto(!auto.enabled) }
        }, auto.enabled ? t('batch.autoDisable') : t('batch.autoEnable')),
        h('button', { class: 'btn', onclick: function () { void collectNow() } }, t('batch.collectNow')),
        auto.enabled && run && (run.status === 'PENDING' || run.status === 'RUNNING')
          ? h('button', { class: 'btn danger', onclick: function () { void cancelRun(run.id) } }, t('batch.cancel'))
          : null
      ),
      h('div', { class: 'muted', style: 'margin-top:8px' }, t('batch.autoHint')),
      h('div', { class: 'muted', style: 'margin-top:6px' },
        t('batch.plan') + ': ' + auto.questionCount + ' × ' + auto.usablePlatforms.length + ' = ' + auto.plannedPerRun + ' ' + t('unit.items')
        + ' · ' + t('batch.window') + ': ' + (auto.windowStart ? new Date(auto.windowStart).toLocaleString() : t('common.none'))
      ),
      auto.usablePlatforms.length
        ? h('div', { class: 'muted' }, t('batch.usable', { value: auto.usablePlatforms.join(' / ') }) + (auto.skippedPlatforms.length ? ' · ' + t('batch.skipped', { value: auto.skippedPlatforms.join('、') }) : ''))
        : h('div', { class: 'notice warn', style: 'margin-top:8px' }, t('batch.needBind')),
      run ? h('div', { class: 'progress' },
        badge(t('batch.currentRun') + ': ' + run.periodLabel, run.status === 'RUNNING' ? 'sky' : 'gray'),
        badge(t('batch.plan') + ' ' + run.planned, 'gray'),
        badge(t('batch.done') + ' ' + run.done, 'green'),
        badge(t('batch.failed') + ' ' + run.failed, 'red'),
        badge(t('batch.pending') + ' ' + run.pending, 'orange'),
        run.lastError ? h('span', { class: 'muted' }, run.lastError) : null
      ) : null
    )
  }

  async function toggleAuto (enabled) {
    if (enabled && !(await confirmDialog(t('batch.autoEnable'), t('batch.startConfirm')))) return
    try {
      S.auto = await api('project/auto', { id: S.projectId, enabled: enabled })
      await loadProject()
      toast(t('common.saved'), 'ok')
      render()
    } catch (error) { reportError(t('error.collect', { message: error.message || String(error) }), error) }
  }

  async function collectNow () {
    if (!(await confirmDialog(t('batch.collectNow'), t('batch.collectConfirm')))) return
    try {
      S.auto = await api('project/collect', { id: S.projectId })
      toast(t('common.saved'), 'ok')
      render()
      setTimeout(function () { void loadProject().then(render) }, 2500)
    } catch (error) { reportError(t('error.collect', { message: error.message || String(error) }), error) }
  }

  async function cancelRun (runId) {
    try {
      await api('collect/cancel', { runId: runId })
      await loadProject()
      toast(t('common.saved'), 'ok')
      render()
    } catch (error) { reportError(t('error.collect', { message: error.message || String(error) }), error) }
  }

  function batchesView () {
    var data = S.projectData
    var rows = data.batches || []
    return h('div', null,
      autoCard(),
      h('div', { class: 'toolbar', style: 'margin-top:12px' },
        h('button', { class: 'btn primary', onclick: function () { openBatchForm(null) } }, '＋ ' + t('batch.add')),
        h('span', { class: 'muted' }, t('batch.count', { count: rows.length }))
      ),
      table([
        { title: t('batch.period'), key: 'periodLabel', class: 'cell-strong' },
        { title: t('batch.channel'), render: function (row) { return badge(row.channel === 'C' ? t('batch.channelC') : row.channel === 'B' ? t('batch.channelB') : t('batch.channelA'), row.channel === 'C' ? 'sky' : 'gray') } },
        { title: t('batch.nature'), render: function (row) { return badge(row.dataNature === 'real' ? t('batch.real') : t('batch.simulated'), row.dataNature === 'real' ? 'green' : 'orange') } },
        { title: t('batch.platforms'), render: function (row) { return (row.platforms || []).join(' / ') } },
        { title: t('batch.observations'), key: 'observationCount' },
        { title: t('batch.note'), key: 'note', class: 'cell-wrap' },
        {
          title: t('common.actions'),
          class: 'actions-cell',
          render: function (row) {
            return h('div', { class: 'toolbar', style: 'margin:0' },
              h('button', { class: 'btn small primary', onclick: function () { enterBatch(row) } }, t('batch.record')),
              h('button', { class: 'btn small', onclick: function () { openBatchForm(row) } }, t('common.edit')),
              h('button', { class: 'btn small danger', onclick: function () { void deleteBatch(row) } }, t('common.delete'))
            )
          }
        }
      ], rows)
    )
  }

  function openBatchForm (batch) {
    var meta = S.state.meta || {}
    openForm({
      title: batch ? t('common.edit') : t('batch.add'),
      submitText: t('common.save'),
      fields: [
        { name: 'period_label', label: t('batch.period') + ' *', value: batch ? batch.periodLabel : '', placeholder: t('batch.periodPlaceholder'), required: true },
        { name: 'channel', label: t('batch.channel'), type: 'select', value: batch ? batch.channel : 'A', options: [{ value: 'A', label: t('batch.channelA') }, { value: 'B', label: t('batch.channelB') }, { value: 'C', label: t('batch.channelC') }] },
        { name: 'data_nature', label: t('batch.nature'), type: 'select', value: batch ? batch.dataNature : 'simulated', options: [{ value: 'simulated', label: t('batch.simulated') }, { value: 'real', label: t('batch.real') }] },
        { name: 'platforms', label: t('batch.platforms'), type: 'multiselect', value: batch ? batch.platforms : (meta.platforms || []), options: (meta.platforms || []).map(function (item) { return { value: item, label: item } }) },
        { name: 'note', label: t('batch.note'), type: 'textarea', value: batch ? batch.note : '' }
      ],
      onSubmit: async function (values) {
        if (batch) await api('batch/update', Object.assign({ id: batch.id }, values))
        else await api('batch/create', Object.assign({ projectId: S.projectId }, values))
        await loadProject()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function deleteBatch (batch) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('batch.deleteConfirm', { period: batch.periodLabel, count: batch.observationCount || 0 })))) return
    try {
      await api('batch/delete', { id: batch.id })
      await loadProject()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function enterBatch (batch) {
    S.batchId = batch.id
    S.geoView = 'batchDetail'
    void loadObservations(batch.id)
  }

  function batchDetailView () {
    var data = S.projectData
    var batch = (data.batches || []).find(function (item) { return item.id === S.batchId })
    if (!batch) { S.geoView = 'batches'; return batchesView() }
    var questions = data.questions || []
    var active = questions.filter(function (item) { return item.status === 'ACTIVE' })
    var platforms = batch.platforms.length ? batch.platforms : ((S.state.meta && S.state.meta.platforms) || [])
    var coveredQuestions = new Set(S.observations.map(function (row) { return row.questionId })).size
    var coveredPlatforms = new Set(S.observations.map(function (row) { return row.platform })).size
    var recorded = new Set(S.observations.map(function (row) { return row.questionId + '|' + row.platform }))
    var pending = 0
    active.forEach(function (question) {
      platforms.forEach(function (platform) { if (!recorded.has(question.id + '|' + platform)) pending += 1 })
    })
    return h('div', null,
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn', onclick: function () { S.geoView = 'batches'; render() } }, '← ' + t('common.back')),
        badge(batch.periodLabel, 'gray'),
        badge(batch.dataNature === 'real' ? t('batch.real') : t('batch.simulated'), batch.dataNature === 'real' ? 'green' : 'orange'),
        h('button', { class: 'btn primary', onclick: function () { openObservationForm(batch, null) } }, '＋ ' + t('batch.addObservation')),
        h('span', { class: 'muted' }, t('batch.coverage', { rows: S.observations.length, questions: coveredQuestions + '/' + active.length, platforms: coveredPlatforms + '/' + platforms.length })),
        pending ? h('span', { class: 'muted' }, t('batch.pendingGroups', { count: pending })) : h('span', { class: 'muted' }, t('batch.fullyCovered'))
      ),
      table([
        { title: t('observation.question'), key: 'questionText', class: 'cell-wrap' },
        { title: t('observation.platform'), key: 'platform' },
        { title: t('observation.mentioned'), render: function (row) { return row.brandMentioned ? badge(t('observation.mentionedYes'), 'green') : badge(t('observation.mentionedNo'), 'gray') } },
        { title: t('observation.rank'), render: function (row) { return row.rankPosition ? '#' + row.rankPosition : '—' } },
        { title: t('observation.sentiment'), key: 'sentiment' },
        { title: t('observation.citationGenre'), key: 'citationGenre' },
        { title: t('observation.citationDomains'), key: 'citationDomains' },
        { title: t('observation.modelVersion'), key: 'modelVersion' },
        {
          title: t('observation.excerpt'),
          class: 'cell-wrap',
          render: function (row) {
            if (!row.answerExcerpt) return '—'
            return h('details', null, h('summary', { class: 'muted' }, '查看'), h('div', { class: 'excerpt' }, row.answerExcerpt))
          }
        },
        {
          title: t('common.actions'),
          class: 'actions-cell',
          render: function (row) {
            return h('div', { class: 'toolbar', style: 'margin:0' },
              h('button', { class: 'btn small', onclick: function () { openObservationForm(batch, row) } }, t('common.edit')),
              h('button', { class: 'btn small danger', onclick: function () { void deleteObservation(row) } }, t('common.delete'))
            )
          }
        }
      ], S.observations)
    )
  }

  function observationFormFields (batch, row) {
    var meta = S.state.meta || {}
    var questions = (S.projectData.questions || []).filter(function (item) { return item.status === 'ACTIVE' || (row && item.id === row.questionId) })
    var platforms = batch.platforms.length ? batch.platforms : (meta.platforms || [])
    return [
      { name: 'question_id', label: t('observation.question') + ' *', type: 'select', value: row ? row.questionId : '', required: true, options: questions.map(function (item) { return { value: item.id, label: item.type + '｜' + item.text } }) },
      { name: 'platform', label: t('observation.platform') + ' *', type: 'select', value: row ? row.platform : '', required: true, options: platforms.map(function (item) { return { value: item, label: item } }) },
      { name: 'brand_mentioned', label: t('observation.mentioned'), type: 'select', value: row ? String(row.brandMentioned) : '0', options: [{ value: '1', label: t('observation.mentionedYes') }, { value: '0', label: t('observation.mentionedNo') }] },
      { name: 'rank_position', label: t('observation.rank'), type: 'number', value: row && row.rankPosition ? row.rankPosition : '', min: 1 },
      { name: 'sentiment', label: t('observation.sentiment'), type: 'select', value: row ? row.sentiment : '中性', options: (meta.sentiments || []).map(function (item) { return { value: item, label: item } }) },
      { name: 'citation_genre', label: t('observation.citationGenre'), type: 'select', value: row ? row.citationGenre : '无', options: (meta.citationGenres || []).map(function (item) { return { value: item, label: item } }) },
      { name: 'citation_domains', label: t('observation.citationDomains'), value: row ? row.citationDomains : '' },
      { name: 'model_version', label: t('observation.modelVersion'), value: row ? row.modelVersion : '' },
      { name: 'answer_excerpt', label: t('observation.excerpt'), type: 'textarea', value: row ? row.answerExcerpt : '', full: true }
    ]
  }

  function openObservationForm (batch, row) {
    openForm({
      title: row ? t('observation.edit') : t('observation.add'),
      submitText: t('common.save'),
      fields: observationFormFields(batch, row),
      onSubmit: async function (values) {
        if (row) await api('observation/update', Object.assign({ id: row.id }, values))
        else await api('observation/create', Object.assign({ batchId: batch.id }, values))
        await loadProject()
        await loadObservations(batch.id)
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function deleteObservation (row) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('observation.deleteConfirm', { question: row.questionText, platform: row.platform })))) return
    try {
      await api('observation/delete', { id: row.id })
      await loadProject()
      await loadObservations(S.batchId)
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function addTopicFromGap (gap) {
    S.geoView = 'topics'
    render()
    setTimeout(function () {
      openTopicForm({
        title: gap.text,
        gapType: gap.gapType,
        questionId: gap.questionId,
        platformCount: (gap.platforms || []).length,
        gapScore: gap.gapType === '引用真空点' || gap.gapType === '品牌被错误描述点' ? 9 : gap.gapType === '竞品覆盖点' ? 7 : gap.gapType === '名次缺口' ? 5 : 4,
        citableScore: 8,
        businessScore: gap.type === '品牌词' ? 4 : gap.type === '竞品对比词' ? 7 : 9,
        supplyScore: 6,
        styleBonus: 0,
        status: 'CANDIDATE',
        blacklisted: false,
        note: '由「' + gap.gapType + '」缺口生成：' + gap.detail + '（涉及 ' + (gap.platforms || []).join(' / ') + '）'
      }, true)
    }, 0)
  }

  function topicsView () {
    var rows = S.projectData.topics || []
    var questions = S.projectData.questions || []
    return h('div', null,
      h('div', { class: 'notice' }, t('topic.formula')),
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn primary', onclick: function () { openTopicForm(null, false) } }, '＋ ' + t('topic.add')),
        h('span', { class: 'muted' }, t('topic.count', { count: rows.length }))
      ),
      table([
        { title: t('topic.title'), key: 'title', class: 'cell-wrap cell-strong' },
        { title: t('topic.gapType'), key: 'gapType' },
        {
          title: t('topic.questionLink'),
          render: function (row) {
            var question = questions.find(function (item) { return item.id === row.questionId })
            return question ? question.text : '—'
          }
        },
        { title: t('topic.platformCount'), key: 'platformCount' },
        { title: t('topic.scores'), render: function (row) { return row.gapScore + ' / ' + row.citableScore + ' / ' + row.businessScore + ' / ' + row.supplyScore } },
        { title: t('topic.styleBonus'), key: 'styleBonus' },
        { title: t('topic.total'), render: function (row) { return row.blacklisted ? badge('0', 'red') : h('strong', null, score(row.totalScore)) } },
        {
          title: t('topic.status'),
          render: function (row) {
            var tone = row.status === 'SELECTED' ? 'green' : row.status === 'REJECTED' ? 'red' : 'gray'
            var label = row.status === 'SELECTED' ? t('topic.selected') : row.status === 'REJECTED' ? t('topic.rejected') : t('topic.candidate')
            return badge(label, tone)
          }
        },
        {
          title: t('common.actions'),
          class: 'actions-cell',
          render: function (row) {
            return h('div', { class: 'toolbar', style: 'margin:0' },
              h('button', { class: 'btn small', onclick: function () { openTopicForm(row, false) } }, t('common.edit')),
              h('button', { class: 'btn small danger', onclick: function () { void deleteTopic(row) } }, t('common.delete'))
            )
          }
        }
      ], rows)
    )
  }

  function openTopicForm (source, preset) {
    var meta = S.state.meta || {}
    var row = source && source.id ? source : null
    var value = source || {}
    var questions = S.projectData.questions || []
    openForm({
      title: row ? t('common.edit') : t('topic.add'),
      submitText: t('common.save'),
      notice: preset ? t('topic.presetNotice') : '',
      fields: [
        { name: 'title', label: t('topic.title') + ' *', value: value.title || '', required: true, full: true },
        { name: 'gap_type', label: t('topic.gapType'), type: 'select', value: value.gapType || '引用真空点', options: (meta.gapTypes || []).map(function (item) { return { value: item, label: item } }) },
        { name: 'question_id', label: t('topic.questionLink') + '（' + t('topic.questionOptional') + '）', type: 'select', value: value.questionId || '', options: [{ value: '', label: t('common.none') }].concat(questions.map(function (item) { return { value: item.id, label: item.type + '｜' + item.text } })) },
        { name: 'gap_score', label: t('topic.gapScore'), type: 'number', value: value.gapScore || 0, min: 0, max: 10 },
        { name: 'citable_score', label: t('topic.citableScore'), type: 'number', value: value.citableScore || 0, min: 0, max: 10 },
        { name: 'business_score', label: t('topic.businessScore'), type: 'number', value: value.businessScore || 0, min: 0, max: 10 },
        { name: 'supply_score', label: t('topic.supplyScore'), type: 'number', value: value.supplyScore || 0, min: 0, max: 10 },
        { name: 'platform_count', label: t('topic.platformCount'), type: 'number', value: value.platformCount || 0, min: 0 },
        { name: 'style_bonus', label: t('topic.styleBonus'), type: 'number', value: value.styleBonus || 0, min: 0, max: 2 },
        { name: 'status', label: t('topic.status'), type: 'select', value: value.status || 'CANDIDATE', options: [{ value: 'CANDIDATE', label: t('topic.candidate') }, { value: 'SELECTED', label: t('topic.selected') }, { value: 'REJECTED', label: t('topic.rejected') }] },
        { name: 'blacklisted', label: t('topic.blacklist'), type: 'checkbox', value: Boolean(value.blacklisted) },
        { name: 'note', label: t('topic.note'), type: 'textarea', value: value.note || '', full: true }
      ],
      onSubmit: async function (values) {
        values.blacklisted = values.blacklisted ? 1 : 0
        if (row) await api('topic/update', Object.assign({ id: row.id }, values))
        else await api('topic/create', Object.assign({ projectId: S.projectId }, values))
        await loadProject()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function deleteTopic (row) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('topic.deleteConfirm', { title: row.title })))) return
    try {
      await api('topic/delete', { id: row.id })
      await loadProject()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function pressView () {
    var meta = S.state.meta || {}
    var filters = S.pressFilters || (S.pressFilters = { pricing: 'all', language: 'all' })
    var labels = {}
    ;(meta.pressLanguages || []).forEach(function (item) { labels[item.value] = item.label })
    var rows = (meta.pressPlatforms || []).filter(function (item) {
      return (filters.pricing === 'all' || item.pricing === filters.pricing)
        && (filters.language === 'all' || (item.languages || []).indexOf(filters.language) >= 0)
    })
    return h('div', null,
      h('div', { class: 'notice' }, t('press.desc')),
      h('div', { class: 'toolbar' },
        h('select', {
          value: filters.pricing,
          onchange: function (event) { filters.pricing = event.target.value; render() }
        }, [{ value: 'all', label: t('common.all') }].concat((meta.pressPricing || []).map(function (item) { return { value: item.value, label: item.label } })).map(function (item) {
          return h('option', { value: item.value, selected: item.value === filters.pricing }, item.label)
        })),
        h('select', {
          value: filters.language,
          onchange: function (event) { filters.language = event.target.value; render() }
        }, [{ value: 'all', label: t('common.all') }].concat(meta.pressLanguages || []).map(function (item) {
          return h('option', { value: item.value, selected: item.value === filters.language }, item.label)
        })),
        h('span', { class: 'muted' }, t('press.count', { count: rows.length }))
      ),
      table([
        { title: t('press.name'), key: 'name', class: 'cell-strong' },
        { title: t('press.type'), render: function (row) { return badge(row.pricing === 'paid' ? t('press.paid') : t('press.free'), row.pricing === 'paid' ? 'orange' : 'green') } },
        { title: t('press.languages'), render: function (row) { return (row.languages || []).map(function (key) { return labels[key] || key }).join(' / ') } },
        { title: t('press.intro'), key: 'intro', class: 'cell-wrap' },
        { title: t('press.url'), render: function (row) { return h('a', { href: row.url, target: '_blank', rel: 'noreferrer', class: 'muted' }, row.url) } }
      ], rows)
    )
  }

  function ensureBindingDraft () {
    if (S.bindingDraft) return
    var settings = (S.state && S.state.settings) || {}
    S.bindingDraft = {}
    Object.keys(settings.modelBindings || {}).forEach(function (platform) {
      S.bindingDraft[platform] = { provider: settings.modelBindings[platform].provider, model: settings.modelBindings[platform].model }
    })
    S.parserValue = settings.parserSelection ? settings.parserSelection.provider + '::' + settings.parserSelection.model : ''
  }

  function resetBindingDraft () { S.bindingDraft = null; S.parserValue = '' }

  function providerOptions () {
    var catalog = (S.state && S.state.modelCatalog) || {}
    return (catalog.providers || [])
      .filter(function (provider) { return provider.source === 'platform' })
      .map(function (provider) { return { value: provider.id, label: provider.name || provider.id } })
  }

  function platformProviders () {
    var catalog = (S.state && S.state.modelCatalog) || {}
    return (catalog.providers || []).filter(function (provider) { return provider.source === 'platform' })
  }

  function modelOptions (providerId) {
    var catalog = (S.state && S.state.modelCatalog) || {}
    var provider = (catalog.providers || []).find(function (item) { return item.id === providerId })
    return (provider && provider.models ? provider.models : []).map(function (model) { return { value: model.id, label: model.name || model.id } })
  }

  function settingsView () {
    ensureBindingDraft()
    var meta = S.state.meta || {}
    var catalog = S.state.modelCatalog || {}
    var providers = platformProviders()
    var platforms = meta.platforms || []
    var sync = S.state.platformSync || {}
    var parserOptions = [{ value: '', label: t('settings.followDefault') }]
    providers.forEach(function (provider) {
      ;(provider.models || []).forEach(function (model) {
        parserOptions.push({ value: provider.id + '::' + model.id, label: provider.name + ' / ' + (model.name || model.id) })
      })
    })
    return h('div', null,
      h('h3', { class: 'section-title' }, t('settings.title')),
      h('div', { class: 'panel' },
        h('h3', null, t('settings.appearance')),
        h('div', { class: 'form-grid' },
          h('div', { class: 'field full' },
            h('label', null, t('settings.appearance')),
            h('select', { id: 'set-appearance', onchange: function (event) {
              S.appearance = event.target.value
              applyTheme()
            } }, ['follow', 'light', 'dark'].map(function (value) {
              return h('option', { value: value, selected: ((S.state.settings || {}).appearance || 'follow') === value }, t('appearance.' + value))
            })),
            h('div', { class: 'muted' }, t('settings.appearanceHint'))))
      ),
      h('div', { class: 'notice' }, t('settings.bindHint')),
      sync.error
        ? h('div', { class: 'notice error' }, t('settings.syncError', { message: sync.error }))
        : providers.length
          ? h('div', { class: 'notice' }, t('settings.syncOk', { count: (sync.providers || []).length, time: sync.syncedAt }))
          : h('div', { class: 'notice warn' }, t('settings.syncMissing')),
      h('div', { class: 'panel' },
        h('h3', null, t('settings.parser')),
        h('p', { class: 'muted' }, t('settings.parserHint')),
        h('div', { class: 'form-grid' },
          h('div', { class: 'field full' },
            h('label', null, t('settings.parser')),
            singleSelect(parserOptions, S.parserValue, function (value) { S.parserValue = value })
          )
        )
      ),
      h('div', { class: 'panel' },
        h('div', { class: 'toolbar' },
          h('h3', { style: 'margin:0' }, t('settings.bindings')),
          h('div', { class: 'spacer' }),
          h('button', { class: 'btn', onclick: function () { void syncPlatformModels() } }, t('settings.sync')),
          h('button', { class: 'btn', onclick: function () { autoMatchBindings() } }, t('settings.autoMatch')),
          h('button', { class: 'btn primary', onclick: function () { void saveBindings() } }, t('settings.save'))
        ),
        h('div', { class: 'bind-grid' }, platforms.map(function (platform) {
          var binding = S.bindingDraft[platform] || { provider: '', model: '' }
          return h('div', { class: 'bind-row' },
            h('div', { class: 'name' }, platform),
            singleSelect([{ value: '', label: t('settings.unbound') }].concat(providerOptions()), binding.provider, function (value) {
              S.bindingDraft[platform] = { provider: value, model: value ? ((modelOptions(value)[0] || {}).value || '') : '' }
              render()
            }),
            singleSelect(modelOptions(binding.provider), binding.model, function (value) {
              S.bindingDraft[platform] = { provider: binding.provider, model: value }
            })
          )
        }))
      ),
      h('div', { class: 'notice', style: 'margin-top:14px' },
        t('settings.dataDir') + ': ' + ((meta.dataDir) || '—')
      ),
      serpSettingsPanel()
    )
  }

  function serpSettingsPanel () {
    var serp = (S.state && S.state.serpKey) || {}
    return h('div', { class: 'panel' },
      h('h3', null, t('settings.serp')),
      h('p', { class: 'muted' }, t('settings.serpHint')),
      h('div', { class: serp.configured ? 'notice' : 'notice warn' },
        serp.configured ? t('settings.serpReady', { masked: serp.masked || '' }) : t('settings.serpMissing')),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field full' },
          h('label', null, t('settings.serpKey')),
          h('input', {
            type: 'password',
            autocomplete: 'off',
            placeholder: t('settings.serpPlaceholder'),
            value: S.serpKeyInput,
            oninput: function (event) { S.serpKeyInput = event.target.value }
          })),
        h('div', { class: 'field full' },
          h('div', { class: 'toolbar', style: 'margin:0' },
            h('button', { class: 'btn primary', disabled: S.serpSaving, onclick: function () { void saveSerpKey(false) } }, t('common.save')),
            h('button', { class: 'btn', disabled: S.serpSaving || !serp.configured, onclick: function () { void saveSerpKey(true) } }, t('settings.serpClear')),
            h('a', { class: 'btn', href: 'https://serpapi.com/manage-api-key', target: '_blank', rel: 'noreferrer' }, t('growth.serpOpenSite'))))
      )
    )
  }

  async function saveSerpKey (clear) {
    S.serpSaving = true
    try {
      await api('serp/key', clear ? { clear: true } : { key: S.serpKeyInput })
      S.serpKeyInput = ''
      setState(await api('state'))
      toast(t('settings.serpSaved'), 'ok')
      render()
    } catch (error) {
      reportError(t('error.save', { message: error.message || String(error) }), error)
    } finally {
      S.serpSaving = false
    }
  }

  function autoMatchBindings () {
    ensureBindingDraft()
    var providers = platformProviders()
    var rules = [
      ['DeepSeek', /deepseek/i],
      ['豆包', /doubao|volc|ark/i],
      ['元宝', /hunyuan|yuanbao|tencent/i],
      ['Kimi', /kimi|moonshot/i],
      ['千问', /qwen|dashscope|tongyi|aliyun/i],
      ['GLM', /glm|zhipu|bigmodel/i],
      ['MiMo', /mimo|xiaomi/i],
      ['MiniMax', /minimax/i],
      ['GPT', /openai|gpt/i],
      ['Claude', /anthropic|claude/i],
      ['Gemini', /google|gemini/i],
      ['Grok', /xai|grok/i]
    ]
    var count = 0
    rules.forEach(function (rule) {
      var provider = providers.find(function (item) { return rule[1].test(item.id + ' ' + item.name) })
      if (!provider || !(provider.models || []).length) return
      S.bindingDraft[rule[0]] = { provider: provider.id, model: provider.models[0].id }
      count += 1
    })
    toast(t('settings.autoMatched', { count: count }), 'ok')
    render()
  }

  async function syncPlatformModels () {
    try {
      await api('models/sync', {})
      setState(await api('state'))
      resetBindingDraft()
      var count = ((S.state.platformSync && S.state.platformSync.providers) || []).length
      toast(t('settings.synced', { count: count }), 'ok')
      render()
    } catch (error) { reportError(t('error.save', { message: error.message || String(error) }), error) }
  }

  async function saveBindings () {
    ensureBindingDraft()
    var bindings = {}
    Object.keys(S.bindingDraft).forEach(function (platform) {
      var binding = S.bindingDraft[platform]
      if (binding && binding.provider && binding.model) bindings[platform] = { provider: binding.provider, model: binding.model }
    })
    var parserSelection = null
    if (S.parserValue) {
      var parts = S.parserValue.split('::')
      if (parts[0] && parts[1]) parserSelection = { provider: parts[0], model: parts[1] }
    }
    try {
      var appearanceSelect = document.getElementById('set-appearance')
      var appearance = appearanceSelect ? appearanceSelect.value : S.appearance
      await api('settings', { appearance: appearance, modelBindings: bindings, parserSelection: parserSelection })
      setState(await api('state'))
      resetBindingDraft()
      if (S.projectId) await loadProject()
      toast(t('settings.saved'), 'ok')
      render()
    } catch (error) { reportError(t('error.save', { message: error.message || String(error) }), error) }
  }

  function singleSelect (options, value, onChange) {
    var select = h('select', onChange ? { onchange: function (event) { onChange(event.target.value) } } : {})
    ;(options || []).forEach(function (option) {
      select.appendChild(h('option', { value: option.value }, option.label))
    })
    var target = value === undefined || value === null ? '' : String(value)
    select.value = target
    if (select.value !== target && options && options.length) select.selectedIndex = 0
    return select
  }

  function openForm (options) {
    var root = document.getElementById('modal-root')
    clear(root)
    var getters = {}
    var grid = h('div', { class: 'form-grid' })
    var errorBox = h('div', { class: 'notice error', style: 'display:none' })

    ;(options.fields || []).forEach(function (field) {
      var wrap = h('div', { class: 'field' + (field.full ? ' full' : '') })
      wrap.appendChild(h('label', null, field.label))
      var input
      var getter
      if (field.type === 'textarea') {
        input = h('textarea', { placeholder: field.placeholder || '' })
        input.value = field.value === undefined || field.value === null ? '' : String(field.value)
        getter = function () { return input.value }
      } else if (field.type === 'number') {
        input = h('input', { type: 'number', placeholder: field.placeholder || '' })
        if (field.min !== undefined) input.setAttribute('min', String(field.min))
        if (field.max !== undefined) input.setAttribute('max', String(field.max))
        input.value = field.value === undefined || field.value === null ? '' : String(field.value)
        getter = function () { return input.value === '' ? null : Number(input.value) }
      } else if (field.type === 'select') {
        input = singleSelect(field.options || [], field.value, null)
        getter = function () { return input.value }
      } else if (field.type === 'multiselect') {
        var selected = Array.isArray(field.value) ? field.value.map(String) : []
        var boxes = {}
        input = h('div', { class: 'check-list' }, (field.options || []).map(function (option) {
          var box = h('input', { type: 'checkbox', checked: selected.indexOf(option.value) >= 0 })
          boxes[option.value] = box
          return h('label', { class: 'check' }, box, option.label)
        }))
        getter = function () {
          return Object.keys(boxes).filter(function (value) { return boxes[value].checked })
        }
      } else if (field.type === 'checkbox') {
        input = h('input', { type: 'checkbox', checked: Boolean(field.value) })
        getter = function () { return input.checked }
        wrap.appendChild(h('label', { class: 'check' }, input, field.placeholder || ''))
        grid.appendChild(wrap)
        getters[field.name] = getter
        return
      } else {
        input = h('input', { type: 'text', placeholder: field.placeholder || '' })
        input.value = field.value === undefined || field.value === null ? '' : String(field.value)
        getter = function () { return input.value }
      }
      wrap.appendChild(input)
      if (field.hint) wrap.appendChild(h('div', { class: 'hint' }, field.hint))
      grid.appendChild(wrap)
      getters[field.name] = getter
    })

    var submit = h('button', { class: 'btn primary' }, options.submitText || t('common.save'))
    var cancel = h('button', { class: 'btn' }, t('common.cancel'))
    var backdrop = h('div', { class: 'modal-backdrop' },
      h('div', { class: 'modal' },
        h('h3', null, options.title || ''),
        options.notice ? h('div', { class: 'notice' }, options.notice) : null,
        errorBox,
        grid,
        h('div', { class: 'modal-actions' }, cancel, submit)
      )
    )
    backdrop.addEventListener('click', function (event) {
      if (event.target === backdrop) close()
    })
    cancel.addEventListener('click', close)
    submit.addEventListener('click', function () {
      var values = {}
      var missing = false
      ;(options.fields || []).forEach(function (field) {
        var value = getters[field.name] ? getters[field.name]() : ''
        if (field.required && (value === null || value === undefined || String(value).trim() === '')) missing = true
        values[field.name] = value
      })
      if (missing) {
        errorBox.textContent = t('modal.required')
        errorBox.style.display = ''
        return
      }
      submit.disabled = true
      cancel.disabled = true
      Promise.resolve(options.onSubmit(values)).then(function () {
        close()
      }).catch(function (error) {
        errorBox.textContent = error && error.message ? error.message : String(error)
        errorBox.style.display = ''
        submit.disabled = false
        cancel.disabled = false
      })
    })
    function close () { clear(root) }
    root.appendChild(backdrop)
    var first = grid.querySelector('input, textarea, select')
    if (first) first.focus()
  }

  function confirmDialog (title, message) {
    return new Promise(function (resolve) {
      var root = document.getElementById('modal-root')
      clear(root)
      var done = function (value) {
        clear(root)
        resolve(value)
      }
      var cancel = h('button', { class: 'btn' }, t('common.cancel'))
      var ok = h('button', { class: 'btn primary' }, t('common.confirm'))
      var backdrop = h('div', { class: 'modal-backdrop' },
        h('div', { class: 'modal', style: 'max-width:520px' },
          h('h3', null, title),
          h('div', { class: 'confirm-body' }, message),
          h('div', { class: 'modal-actions' }, cancel, ok)
        )
      )
      backdrop.addEventListener('click', function (event) { if (event.target === backdrop) done(false) })
      cancel.addEventListener('click', function () { done(false) })
      ok.addEventListener('click', function () { done(true) })
      root.appendChild(backdrop)
      ok.focus()
    })
  }

  function skillCategoryLabel (key) {
    var categories = (S.skillsData && S.skillsData.categories) || []
    var hit = categories.find(function (item) { return item.key === key })
    return hit ? hit.label : key
  }

  function skillsShell () {
    if (!S.skillsData) {
      if (!S.busy) {
        S.busy = true
        void loadSkills().then(function () { S.busy = false; render() })
      }
      return h('main', { class: 'page' }, h('div', { class: 'notice' }, t('common.loading')))
    }
    var tabs = [
      ['library', t('skills.library')],
      ['artifacts', t('skills.artifacts')],
      ['context', t('skills.context')]
    ]
    return h('main', { class: 'page' },
      S.skillsData.loadError ? h('div', { class: 'notice error' }, t('common.error')) : null,
      h('section', { class: 'hero' },
        h('h2', { text: t('skills.title') }),
        h('p', { text: t('skills.libraryHint') })
      ),
      h('div', { class: 'tabs' }, tabs.map(function (item) {
        return h('button', {
          class: 'tab' + (S.skillsView === item[0] ? ' active' : ''),
          onclick: function () { S.skillsView = item[0]; render() }
        }, item[1])
      })),
      S.skillsView === 'artifacts'
        ? skillsArtifactsView()
        : S.skillsView === 'context'
          ? skillsContextView()
          : skillsLibraryView()
    )
  }

  function skillsLibraryView () {
    var data = S.skillsData
    var groups = (data.categories || []).map(function (category) {
      return {
        category: category,
        rows: (data.skills || []).filter(function (skill) { return skill.category === category.key })
      }
    }).filter(function (group) { return group.rows.length })
    return h('div', null,
      h('div', { class: 'toolbar' },
        h('span', { class: 'muted' }, t('skills.libraryHint')),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: function () { openCustomSkillForm(null) } }, '＋ ' + t('skills.customAdd'))
      ),
      groups.length ? groups.map(function (group) {
        return h('div', { key: group.category.key },
          h('h3', { class: 'section-title' }, group.category.label),
          h('div', { class: 'feature-grid' }, group.rows.map(function (skill) {
            return h('article', { class: 'feature-card' },
              h('div', { class: 'tagline' }, skill.channel || skillCategoryLabel(skill.category)),
              h('h3', null, skill.name + ' ',
                badge(skill.builtin ? t('skills.builtin') : t('skills.custom'), skill.builtin ? 'sky' : 'green')),
              h('p', { text: skill.description }),
              h('div', { class: 'tags' },
                h('span', { class: 'pill' }, t('skills.runs', { count: skill.runCount || 0 })),
                skill.outputFormat ? h('span', { class: 'pill' }, skill.outputFormat) : null
              ),
              h('div', { class: 'actions' },
                h('button', { class: 'btn primary', onclick: function () { openSkillRun(skill) } }, t('skills.run')),
                skill.builtin
                  ? null
                  : h('button', { class: 'btn small', onclick: function () { openCustomSkillForm(skill) } }, t('common.edit')),
                skill.builtin
                  ? null
                  : h('button', { class: 'btn small danger', onclick: function () { void deleteCustomSkill(skill) } }, t('common.delete'))
              )
            )
          }))
        )
      }) : h('div', { class: 'notice' }, t('skills.noSkills'))
    )
  }

  function openSkillRun (skill) {
    var fields = (skill.inputs || []).map(function (field) {
      var type = field.type === 'TEXTAREA'
        ? 'textarea'
        : field.type === 'NUMBER'
          ? 'number'
          : field.type === 'SELECT'
            ? 'select'
            : 'text'
      return {
        name: field.key,
        label: field.label + (field.required ? ' *' : ''),
        type: type,
        required: Boolean(field.required),
        placeholder: field.placeholder || '',
        options: (field.options || []).map(function (option) { return { value: option, label: option } }),
        full: field.type === 'TEXTAREA'
      }
    })
    openForm({
      title: skill.name,
      submitText: t('skills.run'),
      notice: t('skills.runningHint'),
      fields: fields.concat([modelField()]),
      onSubmit: async function (values) {
        var model = pickedModel(values)
        var inputs = Object.assign({}, values)
        delete inputs.model
        var result = await api('skill/run', { skillKey: skill.skillKey, inputs: inputs, model: model })
        await loadSkills()
        S.skillsView = 'artifacts'
        toast(t('common.saved'), 'ok')
        render()
        if (result && result.artifact) setTimeout(function () { openArtifactModal(result.artifact) }, 0)
      }
    })
  }

  function openArtifactModal (artifact) {
    var root = document.getElementById('modal-root')
    clear(root)
    var close = function () { clear(root) }
    var copy = h('button', {
      class: 'btn',
      onclick: async function () {
        try {
          await navigator.clipboard.writeText(artifact.body || '')
          toast(t('skills.copied'), 'ok')
        } catch (error) { toast(t('report.copyFailed'), 'error') }
      }
    }, t('skills.copy'))
    var backdrop = h('div', { class: 'modal-backdrop' },
      h('div', { class: 'modal' },
        h('h3', null, artifact.title || ''),
        h('div', { class: 'muted', style: 'margin-bottom:8px' }, (artifact.kind || '') + ' · ' + (artifact.createdAt || '')),
        h('div', { class: 'excerpt', style: 'white-space:pre-wrap;max-height:60vh;overflow:auto' }, artifact.body || ''),
        h('div', { class: 'modal-actions' }, copy, h('button', { class: 'btn primary', onclick: close }, t('common.close')))
      )
    )
    backdrop.addEventListener('click', function (event) { if (event.target === backdrop) close() })
    root.appendChild(backdrop)
  }

  function skillsArtifactsView () {
    var rows = S.skillsData.artifacts || []
    return h('div', null,
      h('div', { class: 'notice' }, t('skills.artifactsHint')),
      rows.length ? table([
        { title: t('skills.artifactTitle'), key: 'title', class: 'cell-wrap cell-strong' },
        { title: t('skills.kind'), key: 'kind' },
        { title: t('skills.createdAt'), render: function (row) { return row.createdAt ? new Date(row.createdAt).toLocaleString() : '—' } },
        {
          title: t('common.actions'),
          class: 'actions-cell',
          render: function (row) {
            return h('div', { class: 'toolbar', style: 'margin:0' },
              h('button', { class: 'btn small', onclick: function () { openArtifactModal(row) } }, t('skills.view')),
              h('button', { class: 'btn small danger', onclick: function () { void deleteArtifact(row) } }, t('common.delete'))
            )
          }
        }
      ], rows) : h('div', { class: 'notice' }, t('skills.noArtifacts'))
    )
  }

  async function deleteArtifact (row) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('topic.deleteConfirm', { title: row.title })))) return
    try {
      await api('artifact/delete', { id: row.id })
      await loadSkills()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function skillsContextView () {
    var context = S.skillsData.context || {}
    return h('div', null,
      h('div', { class: 'notice' }, t('skills.contextHint')),
      h('div', { class: 'panel' },
        h('div', { class: 'form-grid' },
          contextField(t('skills.brandName'), 'brandName', context.brandName),
          contextField(t('skills.industry'), 'industry', context.industry),
          contextField(t('skills.tone'), 'tone', context.tone),
          contextField(t('skills.positioning'), 'positioning', context.positioning, true),
          contextField(t('skills.audiences'), 'audiences', (context.audiences || []).join(',')),
          contextField(t('skills.keywords'), 'keywords', (context.keywords || []).join(',')),
          contextField(t('skills.competitors'), 'competitors', (context.competitors || []).join(','))
        ),
        h('div', { class: 'toolbar', style: 'margin-top:12px' },
          h('button', {
            class: 'btn primary',
            onclick: async function () {
              var values = {}
              Array.prototype.forEach.call(document.querySelectorAll('[data-context-field]'), function (input) {
                values[input.getAttribute('data-context-field')] = input.value
              })
              try {
                await api('skill/context', values)
                await loadSkills()
                toast(t('skills.contextSaved'), 'ok')
                render()
              } catch (error) { reportError(t('common.error'), error) }
            }
          }, t('common.save'))
        )
      )
    )
  }

  function contextField (label, name, value, textarea) {
    var input = textarea
      ? h('textarea', { 'data-context-field': name })
      : h('input', { type: 'text', 'data-context-field': name })
    input.value = value || ''
    return h('div', { class: 'field' + (textarea ? ' full' : '') }, h('label', null, label), input)
  }

  function openCustomSkillForm (skill) {
    var data = S.skillsData
    var categories = (data.categories || []).map(function (item) { return { value: item.key, label: item.label } })
    openForm({
      title: skill ? t('common.edit') : t('skills.customTitle'),
      submitText: t('common.save'),
      fields: [
        { name: 'name', label: t('skills.customName'), value: skill ? skill.name : '', required: true },
        { name: 'category', label: t('skills.customCategory'), type: 'select', value: skill ? skill.category : 'CONTENT', options: categories },
        { name: 'description', label: t('skills.customDesc'), value: skill ? skill.description : '' },
        { name: 'channel', label: t('skills.customChannel'), value: skill ? skill.channel : '' },
        { name: 'outputFormat', label: t('skills.customFormat'), type: 'select', value: skill ? skill.outputFormat : 'MARKDOWN', options: [{ value: 'MARKDOWN', label: 'MARKDOWN' }, { value: 'BRIEF', label: 'BRIEF' }, { value: 'TEXT', label: 'TEXT' }] },
        { name: 'promptTemplate', label: t('skills.customPrompt'), type: 'textarea', value: skill ? skill.promptTemplate : '', required: true, full: true },
        { name: 'inputs', label: t('skills.customInputs'), type: 'textarea', value: skill ? JSON.stringify(skill.inputs || [], null, 2) : '[]', hint: t('skills.customInputsHint'), full: true }
      ],
      onSubmit: async function (values) {
        var inputs
        try {
          inputs = JSON.parse(values.inputs || '[]')
        } catch (error) {
          throw new Error(t('skills.customInvalidJson'))
        }
        if (!Array.isArray(inputs)) throw new Error(t('skills.customInvalidJson'))
        await api('skill/save', {
          id: skill && skill.id > 0 ? skill.id : 0,
          name: values.name,
          category: values.category,
          description: values.description,
          channel: values.channel,
          outputFormat: values.outputFormat,
          promptTemplate: values.promptTemplate,
          inputs: inputs
        })
        await loadSkills()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function deleteCustomSkill (skill) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('skills.deleteConfirm', { name: skill.name })))) return
    try {
      await api('skill/delete', { id: skill.id })
      await loadSkills()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function navShell () {
    if (!S.navData) {
      if (!S.busy) {
        S.busy = true
        void loadNav().then(function () { S.busy = false; render() })
      }
      return h('main', { class: 'page' }, h('div', { class: 'notice' }, t('common.loading')))
    }
    var data = S.navData
    var categories = (data.categories || []).slice().sort(function (left, right) {
      return left.sortOrder - right.sortOrder || left.id - right.id
    })
    var byId = {}
    categories.forEach(function (category) { byId[category.id] = category })
    var query = S.navQuery.toLowerCase()
    var items = (data.items || []).filter(function (item) {
      if (!S.navManage && !item.visible) return false
      if (!query) return true
      return (item.title + ' ' + item.description).toLowerCase().indexOf(query) >= 0
    })
    var sections = categories.filter(function (category) { return category.parentId === null }).map(function (category) {
      var children = categories.filter(function (item) { return item.parentId === category.id }).map(function (child) {
        return { category: child, rows: items.filter(function (item) { return item.categoryId === child.id }) }
      })
      return {
        category: category,
        rows: items.filter(function (item) { return item.categoryId === category.id }),
        children: children
      }
    }).filter(function (section) {
      return S.navManage || section.rows.length || section.children.some(function (child) { return child.rows.length })
    })
    return h('main', { class: 'page' },
      data.loadError ? h('div', { class: 'notice error' }, t('common.error')) : null,
      h('section', { class: 'hero' },
        h('h2', { text: t('nav.title') }),
        h('p', { text: t('nav.hint') })
      ),
      h('div', { class: 'toolbar' },
        h('input', {
          type: 'search',
          placeholder: t('nav.searchPlaceholder'),
          value: S.navQuery,
          style: 'min-width:240px',
          onchange: function (event) { S.navQuery = event.target.value.trim(); render() }
        }),
        h('button', { class: 'btn', onclick: function () { S.navQuery = ''; render() } }, t('common.all')),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: function () { exportNav() } }, t('nav.export')),
        h('button', { class: 'btn', onclick: function () { openNavImport() } }, t('nav.import')),
        h('button', { class: 'btn', onclick: function () { openNavCategoryForm(null) } }, '＋ ' + t('nav.addCategory')),
        h('button', {
          class: 'btn',
          disabled: !categories.length,
          onclick: function () { openNavItemForm(null) }
        }, '＋ ' + t('nav.addItem')),
        h('button', {
          class: 'btn' + (S.navManage ? ' primary' : ''),
          onclick: function () { S.navManage = !S.navManage; render() }
        }, S.navManage ? t('nav.done') : t('nav.manage'))
      ),
      S.navManage ? h('div', { class: 'notice' }, t('nav.manageHint')) : null,
      sections.length ? sections.map(function (section) {
        var total = section.rows.length + section.children.reduce(function (sum, child) { return sum + child.rows.length }, 0)
        return h('div', { key: section.category.id },
          h('div', { class: 'toolbar', style: 'margin-top:12px' },
            h('h3', { style: 'margin:0' }, section.category.name),
            h('span', { class: 'muted' }, t('nav.itemCount', { count: total })),
            S.navManage ? h('div', { class: 'spacer' }) : null,
            S.navManage ? h('button', { class: 'btn small', onclick: function () { openNavCategoryForm(section.category) } }, t('common.edit')) : null,
            S.navManage ? h('button', { class: 'btn small danger', onclick: function () { void deleteNavCategory(section.category) } }, t('common.delete')) : null
          ),
          navItemGrid(section.rows),
          section.children.map(function (child) {
            return h('div', { key: child.category.id },
              h('div', { class: 'toolbar', style: 'margin-top:10px' },
                h('h4', { style: 'margin:0' }, child.category.name),
                h('span', { class: 'muted' }, t('nav.itemCount', { count: child.rows.length })),
                S.navManage ? h('div', { class: 'spacer' }) : null,
                S.navManage ? h('button', { class: 'btn small', onclick: function () { openNavCategoryForm(child.category) } }, t('common.edit')) : null,
                S.navManage ? h('button', { class: 'btn small danger', onclick: function () { void deleteNavCategory(child.category) } }, t('common.delete')) : null
              ),
              navItemGrid(child.rows)
            )
          })
        )
      }) : h('div', { class: 'notice' }, t('nav.empty'))
    )
  }

  function navItemGrid (rows) {
    return h('div', { class: 'feature-grid' }, rows.map(function (item) {
      var categories = (S.navData && S.navData.categories) || []
      var category = categories.find(function (row) { return row.id === item.categoryId })
      return h('article', { class: 'feature-card', key: item.id },
        h('div', { class: 'tagline' },
          item.logoUrl ? h('img', { src: safeHref(item.logoUrl), alt: item.title, style: 'width:18px;height:18px;object-fit:contain;vertical-align:-3px;margin-right:5px' }) : null,
          category ? category.name : ''
        ),
        h('h3', null, item.title),
        h('p', { text: item.description || '—' }),
        h('div', { class: 'actions' },
          h('a', { class: 'btn primary', href: item.url, target: '_blank', rel: 'noreferrer' }, t('nav.open')),
          S.navManage ? h('button', { class: 'btn small', onclick: function () { openNavItemForm(item) } }, t('common.edit')) : null,
          S.navManage ? h('button', { class: 'btn small danger', onclick: function () { void deleteNavItem(item) } }, t('common.delete')) : null
        )
      )
    }))
  }

  function exportNav () {
    var json = JSON.stringify({ categories: S.navData.categories || [], items: S.navData.items || [] }, null, 2)
    var blob = new Blob([json], { type: 'application/json' })
    var url = URL.createObjectURL(blob)
    var link = document.createElement('a')
    link.href = url
    link.download = 'awbotdsh-nav.json'
    link.click()
    setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
  }

  function openNavImport () {
    openForm({
      title: t('nav.import'),
      submitText: t('nav.import'),
      fields: [
        { name: 'json', label: t('nav.importHint'), type: 'textarea', value: '', full: true }
      ],
      onSubmit: async function (values) {
        var parsed
        try {
          parsed = JSON.parse(values.json || '{}')
        } catch (error) {
          throw new Error(t('nav.importHint'))
        }
        if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.categories) && !Array.isArray(parsed.items))) {
          throw new Error(t('nav.importHint'))
        }
        var result = await api('nav/import', parsed)
        await loadNav()
        toast(t('nav.imported', { categories: result.categories || 0, items: result.items || 0 }), 'ok')
        render()
      }
    })
  }

  function navCategoryOptions (excludeId) {
    var categories = (S.navData && S.navData.categories) || []
    var byId = {}
    categories.forEach(function (item) { byId[item.id] = item })
    return categories
      .filter(function (item) { return item.id !== excludeId })
      .map(function (item) {
        var parent = item.parentId ? byId[item.parentId] : null
        return { value: item.id, label: parent ? parent.name + ' / ' + item.name : item.name }
      })
  }

  function openNavCategoryForm (category) {
    var parents = (S.navData.categories || []).filter(function (item) {
      return item.parentId === null && (!category || item.id !== category.id)
    }).map(function (item) { return { value: item.id, label: item.name } })
    openForm({
      title: category ? t('common.edit') : t('nav.addCategory'),
      submitText: t('common.save'),
      fields: [
        { name: 'name', label: t('nav.category') + ' *', value: category ? category.name : '', required: true },
        { name: 'parentId', label: t('nav.parentCategory'), type: 'select', value: category && category.parentId ? category.parentId : '', options: [{ value: '', label: t('nav.noneParent') }].concat(parents) },
        { name: 'sortOrder', label: t('nav.sort'), type: 'number', value: category ? category.sortOrder : 0, min: 0 },
        { name: 'visible', label: t('nav.visible'), type: 'checkbox', value: category ? category.visible : true }
      ],
      onSubmit: async function (values) {
        await api('nav/category', {
          id: category ? category.id : 0,
          name: values.name,
          parentId: values.parentId === '' ? null : values.parentId,
          sortOrder: values.sortOrder,
          visible: Boolean(values.visible)
        })
        await loadNav()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  function openNavItemForm (item) {
    var options = navCategoryOptions(0)
    if (!options.length) {
      toast(t('nav.empty'), 'error')
      return
    }
    openForm({
      title: item ? t('common.edit') : t('nav.addItem'),
      submitText: t('common.save'),
      fields: [
        { name: 'categoryId', label: t('nav.category'), type: 'select', value: item ? item.categoryId : options[0].value, options: options },
        { name: 'title', label: t('nav.site'), value: item ? item.title : '', required: true },
        { name: 'url', label: t('nav.url'), value: item ? item.url : '', required: true, placeholder: 'https://' },
        { name: 'description', label: t('nav.description'), type: 'textarea', value: item ? item.description : '', full: true },
        { name: 'sortOrder', label: t('nav.sort'), type: 'number', value: item ? item.sortOrder : 0, min: 0 },
        { name: 'visible', label: t('nav.visible'), type: 'checkbox', value: item ? item.visible : true }
      ],
      onSubmit: async function (values) {
        await api('nav/item', {
          id: item ? item.id : 0,
          categoryId: values.categoryId,
          title: values.title,
          url: values.url,
          description: values.description,
          sortOrder: values.sortOrder,
          visible: Boolean(values.visible)
        })
        await loadNav()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function deleteNavCategory (category) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('nav.deleteCategoryConfirm', { name: category.name })))) return
    try {
      await api('nav/category/delete', { id: category.id })
      await loadNav()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  async function deleteNavItem (item) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('nav.deleteItemConfirm', { name: item.title })))) return
    try {
      await api('nav/item/delete', { id: item.id })
      await loadNav()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function distributionPlatform (code) {
    var platforms = (S.distributionData && S.distributionData.meta && S.distributionData.meta.platforms) || []
    return platforms.find(function (item) { return item.code === code }) || { code: code, name: code, mediaType: 'MOMENT', publishUrl: '', homepage: '' }
  }

  function distributionStatus (row) {
    return row.status === 'DISTRIBUTED'
      ? badge(t('dist.distributed'), 'green')
      : badge(t('dist.draft'), 'gray')
  }

  function distributionShell () {
    if (!S.distributionData) {
      if (!S.busy) {
        S.busy = true
        void loadDistribution().then(function () { S.busy = false; render() })
      }
      return h('main', { class: 'page' }, h('div', { class: 'notice' }, t('common.loading')))
    }
    var meta = S.distributionData.meta || {}
    var query = S.distributionQuery.toLowerCase()
    var rows = (S.distributionData.contents || []).filter(function (row) {
      if (S.distributionMedia && row.mediaType !== S.distributionMedia) return false
      if (S.distributionStatus && row.status !== S.distributionStatus) return false
      if (!query) return true
      return (row.title + ' ' + row.tags).toLowerCase().indexOf(query) >= 0
    })
    return h('main', { class: 'page' },
      S.distributionData.loadError ? h('div', { class: 'notice error' }, t('common.error')) : null,
      h('section', { class: 'hero' },
        h('h2', { text: t('dist.title') }),
        h('p', { text: t('dist.hint') })
      ),
      h('div', { class: 'toolbar' },
        h('input', {
          type: 'search',
          placeholder: t('dist.search'),
          value: S.distributionQuery,
          style: 'min-width:200px',
          onchange: function (event) { S.distributionQuery = event.target.value.trim(); render() }
        }),
        singleSelect([{ value: '', label: t('dist.allTypes') }].concat((meta.mediaTypes || []).map(function (item) {
          return { value: item.value, label: item.label }
        })), S.distributionMedia, function (value) { S.distributionMedia = value; render() }),
        singleSelect([{ value: '', label: t('dist.allStatuses') }].concat((meta.contentStatuses || [])), S.distributionStatus, function (value) {
          S.distributionStatus = value
          render()
        }),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: function () { openDistributionForm(null) } }, '＋ ' + t('dist.add'))
      ),
      rows.length ? table([
        { title: t('dist.contentTitle').replace(' *', ''), key: 'title', class: 'cell-wrap cell-strong' },
        { title: t('dist.mediaType'), render: function (row) { return row.mediaType === 'ARTICLE' ? '文章' : '动态/图文' } },
        { title: t('dist.platforms'), render: function (row) { return (row.platformNames || []).join(' / ') } },
        { title: t('dist.status'), render: function (row) { return distributionStatus(row) } },
        { title: t('dist.metrics'), render: function (row) { return (row.totalViews || 0) + ' / ' + (row.totalLikes || 0) + ' / ' + (row.totalComments || 0) } },
        { title: t('dist.lastDistributed'), render: function (row) { return row.lastDistributedAt ? new Date(row.lastDistributedAt).toLocaleString() : '—' } },
        {
          title: t('common.actions'),
          class: 'actions-cell',
          render: function (row) {
            return h('div', { class: 'toolbar', style: 'margin:0' },
              h('button', { class: 'btn small primary', onclick: function () { void openDistributionDetail(row.id) } }, t('dist.dispatch')),
              h('button', { class: 'btn small', onclick: function () { openDistributionForm(row) } }, t('common.edit')),
              h('button', { class: 'btn small danger', onclick: function () { void deleteDistribution(row) } }, t('common.delete'))
            )
          }
        }
      ], rows) : h('div', { class: 'notice' }, t('nav.empty'))
    )
  }

  function openDistributionForm (row) {
    var meta = S.distributionData.meta || {}
    var platformOptions = (meta.platforms || []).map(function (item) {
      return { value: item.code, label: item.name + '（' + (item.mediaType === 'ARTICLE' ? '文章' : '动态/图文') + '）' }
    })
    openForm({
      title: row ? t('dist.edit') : t('dist.add'),
      submitText: t('common.save'),
      fields: [
        { name: 'title', label: t('dist.contentTitle'), value: row ? row.title : '', required: true, placeholder: t('dist.titlePlaceholder') },
        { name: 'mediaType', label: t('dist.mediaType'), type: 'select', value: row ? row.mediaType : 'MOMENT', options: (meta.mediaTypes || []).map(function (item) { return { value: item.value, label: item.label } }) },
        { name: 'tags', label: t('dist.tags'), value: row ? row.tags : '' },
        { name: 'platformCodes', label: t('dist.platforms'), type: 'multiselect', value: row ? row.platformCodes : [], options: platformOptions },
        { name: 'content', label: t('dist.content'), type: 'textarea', value: row ? row.content : '', required: true, full: true, placeholder: t('dist.contentPlaceholder') },
        {
          name: 'images',
          label: t('dist.images'),
          type: 'textarea',
          value: row ? (row.images || []).map(function (item) { return item.url }).join('\n') : '',
          hint: t('dist.imagesHint'),
          full: true
        },
        { name: 'autoPublish', label: t('dist.autoPublish'), type: 'checkbox', value: row ? row.autoPublish : false, hint: t('dist.autoPublishHint') }
      ],
      onSubmit: async function (values) {
        var images = String(values.images || '').split(/\n+/).map(function (url) { return url.trim() }).filter(Boolean).map(function (url) {
          return { name: url.split('/').pop() || 'image', url: url }
        })
        await api('distribution/save', {
          id: row ? row.id : 0,
          title: values.title,
          mediaType: values.mediaType,
          tags: values.tags,
          platformCodes: values.platformCodes,
          content: values.content,
          images: images,
          autoPublish: Boolean(values.autoPublish)
        })
        await loadDistribution()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function deleteDistribution (row) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('dist.deleteConfirm', { title: row.title })))) return
    try {
      await api('distribution/delete', { id: row.id })
      await loadDistribution()
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  async function openDistributionDetail (id) {
    try {
      var detail = await api('distribution/detail?id=' + id)
      renderDistributionDetail(detail)
    } catch (error) { reportError(t('common.error'), error) }
  }

  function renderDistributionDetail (detail) {
    var content = detail.content
    var logs = detail.logs || []
    var meta = S.distributionData.meta || {}
    var root = document.getElementById('modal-root')
    clear(root)
    var close = function () { clear(root) }
    var regenModel = singleSelect(aiModelOptions(), S.aiModel, function (value) { S.aiModel = value })
    var generate = h('button', {
      class: 'btn',
      onclick: async function () {
        if (generate.disabled) return
        generate.disabled = true
        var old = generate.textContent
        generate.textContent = t('dist.regenerating')
        try {
          await api('distribution/variants', { id: content.id, platformCodes: content.platformCodes, model: regenModel.value })
          toast(t('dist.generated'), 'ok')
          await loadDistribution()
          await openDistributionDetail(content.id)
        } catch (error) {
          reportError(t('common.error'), error)
          generate.disabled = false
          generate.textContent = old
        }
      }
    }, t('dist.generate'))
    var mark = h('button', {
      class: 'btn primary',
      onclick: async function () {
        try {
          await api('distribution/mark', { id: content.id })
          await loadDistribution()
          toast(t('dist.marked'), 'ok')
          await openDistributionDetail(content.id)
        } catch (error) { reportError(t('common.error'), error) }
      }
    }, t('dist.markDistributed'))
    var cards = (content.platformCodes || []).map(function (code) {
      var platform = distributionPlatform(code)
      var variant = content.variants && content.variants[code]
      var log = logs.find(function (item) { return item.platformCode === code })
      var tone = !log ? 'gray' : log.status === 'SUCCESS' ? 'green' : log.status === 'FILLED' ? 'sky' : 'red'
      var label = !log ? '—' : log.status === 'SUCCESS' ? t('dist.success') : log.status === 'FILLED' ? t('dist.filled') : t('dist.failed')
      return h('article', { class: 'feature-card', key: code },
        h('div', { class: 'tagline' }, platform.mediaType === 'ARTICLE' ? '文章' : '动态/图文'),
        h('h3', null, platform.name + ' ', badge(label, tone)),
        h('p', { class: 'muted' }, variant ? variant.title : (content.title + ' · ' + t('dist.baseContent'))),
        h('div', { class: 'excerpt', style: 'max-height:120px' }, (variant ? variant.content : content.content).slice(0, 600)),
        (content.images || []).length ? h('div', { class: 'muted', style: 'margin-top:4px' }, t('dist.imagesLabel') + '：', (content.images || []).map(function (image) { return image.url }).join(' ')) : null,
        h('div', { class: 'actions' },
          h('button', {
            class: 'btn small',
            onclick: function () { if (platform.publishUrl) window.open(platform.publishUrl, '_blank', 'noopener,noreferrer') }
          }, t('dist.open')),
          h('button', {
            class: 'btn small',
            onclick: async function () {
              try {
                var text = (variant ? variant.title : content.title) + '\n\n' + (variant ? variant.content : content.content)
                if ((content.images || []).length) text += '\n\n' + content.images.map(function (image) { return image.url }).join('\n')
                await navigator.clipboard.writeText(text)
                toast(t('dist.copied'), 'ok')
              } catch (error) { toast(t('report.copyFailed'), 'error') }
            }
          }, t('dist.copy')),
          h('button', {
            class: 'btn small primary',
            onclick: function () { openDistributionLogForm(content, code, log || null) }
          }, t('dist.record')),
          log && log.publishedUrl && mediaPlatforms().indexOf(code) >= 0 ? h('button', {
            class: 'btn small',
            onclick: function () { void refreshDistributionPerformance(log, content.id) }
          }, t('dist.refresh')) : null,
          log ? h('button', {
            class: 'btn small danger',
            onclick: function () { void deleteDistributionLog(log, content.id) }
          }, t('dist.deleteLog')) : null
        )
      )
    })
    var logTable = logs.length ? table([
      { title: t('dist.platform'), render: function (row) { return distributionPlatform(row.platformCode).name } },
      { title: t('dist.logStatus'), render: function (row) { return badge(row.status === 'SUCCESS' ? t('dist.success') : row.status === 'FILLED' ? t('dist.filled') : t('dist.failed'), row.status === 'SUCCESS' ? 'green' : row.status === 'FILLED' ? 'sky' : 'red') } },
      { title: t('dist.publishedUrl'), render: function (row) { return row.publishedUrl || '—' } },
      { title: t('dist.metrics'), render: function (row) { return row.views + ' / ' + row.likes + ' / ' + row.comments } },
      { title: t('dist.errorMsg'), render: function (row) { return row.errorMsg || '—' } }
    ], logs) : h('div', { class: 'notice' }, t('dist.noLogs'))
    var backdrop = h('div', { class: 'modal-backdrop' },
      h('div', { class: 'modal', style: 'width:min(1100px,96vw)' },
        h('div', { class: 'toolbar' },
          h('h3', { style: 'margin:0' }, content.title),
          distributionStatus(content),
          h('div', { class: 'spacer' }),
          regenModel,
          generate,
          mark,
          h('button', { class: 'btn', onclick: close }, t('common.close'))
        ),
        h('div', { class: 'notice' }, t('dist.manualHint')),
        h('div', { class: 'feature-grid' }, cards),
        h('h3', { class: 'section-title' }, t('dist.logs')),
        logTable
      )
    )
    backdrop.addEventListener('click', function (event) { if (event.target === backdrop) close() })
    root.appendChild(backdrop)
  }

  function openDistributionLogForm (content, code, log) {
    var platform = distributionPlatform(code)
    openForm({
      title: t('dist.record') + ' · ' + platform.name,
      submitText: t('dist.saveLog'),
      fields: [
        { name: 'status', label: t('dist.logStatus'), type: 'select', value: log ? log.status : 'SUCCESS', options: [
          { value: 'FILLED', label: t('dist.filled') },
          { value: 'SUCCESS', label: t('dist.success') },
          { value: 'FAILED', label: t('dist.failed') }
        ] },
        { name: 'publishedUrl', label: t('dist.publishedUrl'), value: log ? log.publishedUrl : '' },
        { name: 'views', label: t('dist.views'), type: 'number', value: log ? log.views : 0, min: 0 },
        { name: 'likes', label: t('dist.likes'), type: 'number', value: log ? log.likes : 0, min: 0 },
        { name: 'comments', label: t('dist.comments'), type: 'number', value: log ? log.comments : 0, min: 0 },
        { name: 'errorMsg', label: t('dist.errorMsg'), type: 'textarea', value: log ? log.errorMsg : '', full: true }
      ],
      onSubmit: async function (values) {
        await api('distribution/log', {
          contentId: content.id,
          platformCode: code,
          status: values.status,
          publishedUrl: values.publishedUrl,
          errorMsg: values.errorMsg,
          views: values.views,
          likes: values.likes,
          comments: values.comments
        })
        await loadDistribution()
        toast(t('dist.logSaved'), 'ok')
        await openDistributionDetail(content.id)
      }
    })
  }

  async function deleteDistributionLog (log, contentId) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('dist.deleteLogConfirm')))) return
    try {
      await api('distribution/log/delete', { id: log.id })
      await loadDistribution()
      toast(t('common.deleted'), 'ok')
      await openDistributionDetail(contentId)
    } catch (error) { reportError(t('common.error'), error) }
  }

  function mediaPlatforms () {
    return (S.distributionData && S.distributionData.meta && S.distributionData.meta.mediaPlatforms) || []
  }

  async function refreshDistributionPerformance (log, contentId) {
    if (!(await confirmDialog(t('dist.refresh'), t('dist.refreshConfirm')))) return
    try {
      var result = await api('distribution/refresh', { contentId: contentId, platformCode: log.platformCode })
      var updated = result.updated || {}
      var message = t('dist.refreshed')
        .replace('{views}', String(updated.views))
        .replace('{likes}', String(updated.likes))
        .replace('{comments}', String(updated.comments))
      if (result.costNote) message += ' · ' + result.costNote
      if (result.warning) message += ' · ' + result.warning
      toast(message, result.warning ? 'error' : 'ok')
      await loadDistribution()
      await openDistributionDetail(contentId)
    } catch (error) { reportError(t('common.error'), error) }
  }

  /* ------------------------------------------------------------ 公众号内容 */

  async function loadWechat () {
    S.wechat.loading = true
    S.wechat.error = ''
    render()
    try {
      S.wechat.data = await api('wechat')
    } catch (error) {
      S.wechat.error = error.message || String(error)
      S.wechat.data = null
    } finally {
      S.wechat.loading = false
      render()
    }
  }

  function wechatFeature () {
    return ((S.state && S.state.features) || []).find(function (item) { return item.id === 'wechat-mp' }) || { name: t('wechat.title'), description: t('wechat.desc') }
  }

  function wechatShell () {
    var feature = wechatFeature()
    var data = S.wechat.data
    return h('main', { class: 'page' },
      h('section', { class: 'hero' },
        h('h2', { text: feature.name }),
        h('p', { text: feature.description })),
      S.wechat.error ? h('div', { class: 'notice error' }, S.wechat.error) : null,
      !data && S.wechat.loading ? h('div', { class: 'notice' }, t('common.loading')) : null,
      data ? wechatConfigPanel(data) : null,
      data ? wechatCreatePanel() : null,
      data ? wechatArticleList(data) : null
    )
  }

  function wechatConfigPanel (data) {
    var config = data.config || {}
    var secret = data.secret || {}
    return h('div', { class: 'panel' },
      h('h3', null, t('wechat.config')),
      h('p', { class: 'muted' }, t('wechat.configHint')),
      h('div', { class: secret.configured ? 'notice' : 'notice warn' },
        secret.configured ? t('wechat.secretReady', { masked: secret.masked || '' }) : t('wechat.secretMissing')),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', null, t('wechat.appId')), h('input', { id: 'wx-appid', type: 'text', value: config.appId || '', placeholder: 'wx...' })),
        h('div', { class: 'field' }, h('label', null, t('wechat.secret')), h('input', { id: 'wx-secret', type: 'password', autocomplete: 'off', placeholder: secret.configured ? t('wechat.secretKeep') : t('wechat.secretPlaceholder') })),
        h('div', { class: 'field' }, h('label', null, t('wechat.author')), h('input', { id: 'wx-author', type: 'text', value: config.author || '', placeholder: t('wechat.authorPlaceholder') })),
        h('div', { class: 'field' }, h('label', null, t('wechat.thumb')), h('input', { id: 'wx-thumb', type: 'text', value: config.thumbMediaId || '', placeholder: t('wechat.thumbPlaceholder') })),
        h('div', { class: 'field full' },
          h('div', { class: 'toolbar', style: 'margin:0' },
            h('button', { class: 'btn primary', disabled: S.wechat.busy, onclick: function () { void saveWechatConfig() } }, t('wechat.saveConfig')),
            h('button', { class: 'btn', disabled: S.wechat.busy, onclick: function () { void testWechat() } }, t('wechat.test')),
            h('label', { class: 'check' }, h('input', { id: 'wx-clear-secret', type: 'checkbox' }), t('wechat.clearSecret')))))
    )
  }

  function wechatCreatePanel () {
    return h('div', { class: 'panel' },
      h('h3', null, t('wechat.create')),
      h('p', { class: 'muted' }, t('wechat.createHint')),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field full' }, h('label', null, t('ai.model')), inlineModelSelect()),
        h('div', { class: 'field full' }, h('label', null, t('wechat.topic')), h('input', { id: 'wx-topic', type: 'text', placeholder: t('wechat.topicPlaceholder') })),
        h('div', { class: 'field' }, h('label', null, t('wechat.audience')), h('input', { id: 'wx-audience', type: 'text', placeholder: t('wechat.audiencePlaceholder') })),
        h('div', { class: 'field' }, h('label', null, t('wechat.tone')), h('input', { id: 'wx-tone', type: 'text', placeholder: t('wechat.tonePlaceholder') })),
        h('div', { class: 'field' }, h('label', null, t('wechat.words')), h('input', { id: 'wx-words', type: 'number', min: 300, max: 4000, value: '800' })),
        h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', disabled: S.wechat.busy, onclick: function () { void runWechatCreate() } }, S.wechat.busy ? t('wechat.generating') : t('wechat.generate'))))
    )
  }

  function wechatStatusLabel (data, status) {
    var hit = (data.statuses || []).find(function (item) { return item.value === status })
    return hit ? hit.label : status
  }

  function wechatStatusBadge (data, status) {
    var tone = status === 'PUBLISHED' ? 'green' : status === 'SENT' ? 'sky' : status === 'FAILED' ? 'red' : 'gray'
    return badge(wechatStatusLabel(data, status), tone)
  }

  function wechatArticleList (data) {
    var rows = data.articles || []
    return h('div', { class: 'panel' },
      h('div', { class: 'toolbar' },
        h('h3', { style: 'margin:0' }, t('wechat.articles')),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: function () { void loadWechat() } }, t('common.refresh'))),
      rows.length ? table([
        { title: t('wechat.articleTitle'), key: 'title', class: 'cell-wrap cell-strong' },
        { title: t('wechat.status'), render: function (row) { return wechatStatusBadge(data, row.status) } },
        { title: t('wechat.updatedAt'), render: function (row) { return row.updatedAt ? new Date(row.updatedAt).toLocaleString() : '—' } },
        { title: t('wechat.error'), render: function (row) { return row.error || '—' }, class: 'cell-wrap' },
        {
          title: t('common.actions'),
          class: 'actions-cell',
          render: function (row) {
            return h('div', { class: 'toolbar', style: 'margin:0' },
              h('button', { class: 'btn small', onclick: function () { openWechatArticleForm(row) } }, t('common.edit')),
              h('button', { class: 'btn small primary', disabled: S.wechat.busyId === row.id, onclick: function () { void sendWechat(row, false) } }, t('wechat.sendDraft')),
              h('button', { class: 'btn small', disabled: S.wechat.busyId === row.id, onclick: function () { void sendWechat(row, true) } }, t('wechat.publish')),
              h('button', { class: 'btn small danger', onclick: function () { void deleteWechatArticle(row) } }, t('common.delete')))
          }
        }
      ], rows) : h('div', { class: 'notice' }, t('wechat.empty'))
    )
  }

  async function saveWechatConfig () {
    var value = function (id) {
      var node = document.getElementById(id)
      return node ? node.value : ''
    }
    var clear = document.getElementById('wx-clear-secret')
    S.wechat.busy = true
    render()
    try {
      await api('wechat/config', {
        appId: value('wx-appid'),
        author: value('wx-author'),
        thumbMediaId: value('wx-thumb'),
        secret: value('wx-secret'),
        clearSecret: Boolean(clear && clear.checked)
      })
      toast(t('wechat.configSaved'), 'ok')
      await loadWechat()
    } catch (error) {
      reportError(t('common.error'), error)
    } finally {
      S.wechat.busy = false
      render()
    }
  }

  async function testWechat () {
    S.wechat.busy = true
    render()
    try {
      await api('wechat/test', {})
      toast(t('wechat.testOk'), 'ok')
    } catch (error) {
      reportError(t('common.error'), error)
    } finally {
      S.wechat.busy = false
      render()
    }
  }

  async function runWechatCreate () {
    var value = function (id) {
      var node = document.getElementById(id)
      return node ? node.value : ''
    }
    var topic = value('wx-topic').trim()
    if (!topic) { toast(t('modal.required'), 'error'); return }
    if (!S.aiModel) { toast(t('ai.modelMissing'), 'error'); return }
    S.wechat.busy = true
    render()
    try {
      var article = await api('wechat/create', {
        model: S.aiModel,
        topic: topic,
        audience: value('wx-audience'),
        tone: value('wx-tone'),
        words: Number(value('wx-words')) || 800
      })
      await loadWechat()
      openWechatArticleForm(article)
    } catch (error) {
      reportError(t('common.error'), error)
    } finally {
      S.wechat.busy = false
      render()
    }
  }

  function openWechatArticleForm (row) {
    openForm({
      title: row ? t('wechat.editArticle') : t('wechat.newArticle'),
      submitText: t('common.save'),
      fields: [
        { name: 'title', label: t('wechat.articleTitle'), value: row ? row.title : '', required: true, full: true },
        { name: 'digest', label: t('wechat.digest'), value: row ? row.digest : '', full: true },
        { name: 'author', label: t('wechat.author'), value: row ? row.author : '' },
        { name: 'thumbMediaId', label: t('wechat.thumb'), value: row ? row.thumbMediaId : '' },
        { name: 'content', label: t('wechat.content'), type: 'textarea', value: row ? row.content : '', required: true, full: true }
      ],
      onSubmit: async function (values) {
        await api('wechat/article', Object.assign({ id: row ? row.id : 0 }, values))
        await loadWechat()
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  async function sendWechat (row, publish) {
    if (S.wechat.busyId) return
    var ok = await confirmDialog(publish ? t('wechat.publishConfirmTitle') : t('wechat.sendConfirmTitle'), publish ? t('wechat.publishConfirm', { title: row.title }) : t('wechat.sendConfirm', { title: row.title }))
    if (!ok) return
    S.wechat.busyId = row.id
    render()
    try {
      await api('wechat/send', { id: row.id, publish: publish })
      toast(publish ? t('wechat.published') : t('wechat.sent'), 'ok')
    } catch (error) {
      reportError(t('common.error'), error)
    } finally {
      S.wechat.busyId = 0
      await loadWechat()
      render()
    }
  }

  async function deleteWechatArticle (row) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('wechat.deleteConfirm', { title: row.title })))) return
    try {
      await api('wechat/article/delete', { id: row.id })
      await loadWechat()
      toast(t('common.deleted'), 'ok')
    } catch (error) { reportError(t('common.error'), error) }
  }

  function growthFeature (type) {
    var key = type === 'KOL' ? 'kol' : 'google-leads'
    return ((S.state && S.state.features) || []).find(function (item) { return item.id === key }) || { name: '', description: '' }
  }

  function growthLabel (data, group, value) {
    var hit = ((data.meta && data.meta[group]) || []).find(function (item) { return item.value === value })
    return hit ? hit.label : value
  }

  function growthLevelBadge (level) {
    return badge(level === 'HOT' ? t('growth.hotLevel') : level === 'WARM' ? t('growth.warmLevel') : t('growth.coldLevel'), level === 'HOT' ? 'green' : level === 'WARM' ? 'orange' : 'gray')
  }

  function growthStatusBadge (data, status) {
    var tone = status === 'QUALIFIED' ? 'green' : status === 'REPLIED' ? 'sky' : status === 'CONTACTED' ? 'orange' : status === 'IGNORED' ? 'gray' : 'gray'
    return badge(growthLabel(data, 'statuses', status), tone)
  }

  function growthShell (type) {
    var data = S.growth[type]
    if (!data) {
      if (!S.busy) {
        S.busy = true
        void loadGrowth(type).then(function () { S.busy = false; render() })
      }
      return h('main', { class: 'page' }, h('div', { class: 'notice' }, t('common.loading')))
    }
    var feature = growthFeature(type)
    var query = S.growthQuery.toLowerCase()
    var leads = (data.leads || []).filter(function (lead) {
      if (S.growthLevel && lead.level !== S.growthLevel) return false
      if (S.growthStatus && lead.status !== S.growthStatus) return false
      if (S.growthPlatform && lead.platform !== S.growthPlatform) return false
      if (S.growthCategory && lead.category !== S.growthCategory) return false
      if (!query) return true
      return (lead.name + ' ' + lead.company + ' ' + lead.notes).toLowerCase().indexOf(query) >= 0
    })
    var platforms = Array.from(new Set((data.leads || []).map(function (lead) { return lead.platform }).filter(Boolean)))
    var categories = Array.from(new Set((data.leads || []).map(function (lead) { return lead.category }).filter(Boolean)))
    var stat = data.stats || {}
    return h('main', { class: 'page' },
      data.loadError ? h('div', { class: 'notice error' }, t('common.error')) : null,
      h('section', { class: 'hero' },
        h('h2', { text: feature.name }),
        h('p', { text: type === 'KOL' ? t('growth.kolHint') : t('growth.googleHint') })
      ),
      type === 'GOOGLE' ? googleProspectPanel() : type === 'KOL' ? connectionsPanel() : null,
      h('div', { class: 'stat-grid' },
        statCard(t('growth.total'), stat.total || 0),
        statCard(t('growth.hot'), stat.hot || 0),
        statCard(t('growth.contacted'), stat.contacted || 0),
        statCard(t('growth.qualified'), stat.qualified || 0),
        statCard(t('growth.pendingFollowUps'), stat.pendingFollowUps || 0)
      ),
      h('div', { class: 'toolbar' },
        h('input', {
          type: 'search',
          placeholder: t('growth.search'),
          value: S.growthQuery,
          style: 'min-width:200px',
          onchange: function (event) { S.growthQuery = event.target.value.trim(); render() }
        }),
        singleSelect([{ value: '', label: t('growth.allLevels') }].concat((data.meta.levels || []).map(function (item) {
          return { value: item.value, label: item.label }
        })), S.growthLevel, function (value) { S.growthLevel = value; render() }),
        singleSelect([{ value: '', label: t('growth.allStatuses') }].concat((data.meta.statuses || []).map(function (item) {
          return { value: item.value, label: item.label }
        })), S.growthStatus, function (value) { S.growthStatus = value; render() }),
        platforms.length ? singleSelect([{ value: '', label: t('growth.allPlatforms') }].concat(platforms.map(function (value) {
          return { value: value, label: value }
        })), S.growthPlatform, function (value) { S.growthPlatform = value; render() }) : null,
        categories.length ? singleSelect([{ value: '', label: t('growth.allCategories') }].concat(categories.map(function (value) {
          return { value: value, label: value }
        })), S.growthCategory, function (value) { S.growthCategory = value; render() }) : null,
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: function () { openLeadImport(type) } }, '＋ ' + t('growth.import')),
        h('button', { class: 'btn', onclick: function () { exportLeadsCsv(type, leads) } }, t('growth.export')),
        h('button', { class: 'btn primary', onclick: function () { openLeadForm(null, type) } }, '＋ ' + t('growth.add'))
      ),
      leads.length ? table([
        {
          title: t('growth.name'),
          class: 'cell-wrap',
          render: function (row) {
            return h('div', null,
              h('div', { class: 'cell-strong' }, row.name),
              h('div', { class: 'muted' }, row.company || row.profileUrl || '—')
            )
          }
        },
        {
          title: type === 'KOL' ? t('growth.category') : t('growth.source'),
          render: function (row) {
            return type === 'KOL'
              ? ((row.platform || '—') + (row.followers ? ' · ' + row.followers : '') + (row.category ? ' · ' + row.category : ''))
              : (row.source || '—')
          }
        },
        { title: t('growth.score'), render: function (row) { return h('div', null, h('strong', null, String(row.score || 0) + ' '), growthLevelBadge(row.level)) } },
        { title: t('growth.status'), render: function (row) { return growthStatusBadge(data, row.status) } },
        {
          title: t('growth.followUps'),
          render: function (row) {
            var rows = (data.followUps || []).filter(function (item) { return item.leadId === row.id && item.status === 'PENDING' })
            return String(rows.length)
          }
        },
        {
          title: t('common.actions'),
          class: 'actions-cell',
          render: function (row) {
            return h('div', { class: 'toolbar', style: 'margin:0' },
              h('button', { class: 'btn small primary', onclick: function () { openLeadDetail(row.id, type) } }, t('growth.detail')),
              h('button', { class: 'btn small', onclick: function () { openLeadForm(row, type) } }, t('common.edit')),
              h('button', { class: 'btn small danger', onclick: function () { void deleteLead(row, type) } }, t('common.delete'))
            )
          }
        }
      ], leads) : h('div', { class: 'notice' }, t('growth.noResults'))
    )
  }

  function statCard (label, value) {
    return h('div', { class: 'stat' },
      h('div', { class: 'label' }, label),
      h('div', { class: 'value' }, String(value))
    )
  }

  function exportLeadsCsv (type, leads) {
    var rows = [[
      t('growth.name'), t('growth.company'), t('growth.title'), t('growth.platform'), t('growth.category'),
      t('growth.followers'), t('growth.contact'), t('growth.email'), t('growth.phone'), t('growth.score'),
      t('growth.level'), t('growth.status'), t('growth.tags'), t('growth.notes'), t('growth.profileUrl'), t('growth.source')
    ]]
    ;(leads || []).forEach(function (lead) {
      rows.push([
        lead.name, lead.company, lead.title, lead.platform, lead.category, lead.followers,
        lead.contact, lead.email, lead.phone, lead.score, lead.level, lead.status,
        (lead.tags || []).join(' / '), lead.notes, lead.profileUrl, lead.source
      ])
    })
    downloadText('leads-' + type + '.csv', csvText(rows), 'text/csv;charset=utf-8')
  }

  function openLeadForm (lead, type) {
    openForm({
      title: lead ? t('growth.edit') : t('growth.add'),
      submitText: t('common.save'),
      fields: [
        { name: 'name', label: t('growth.name'), value: lead ? lead.name : '', required: true },
        { name: 'company', label: t('growth.company'), value: lead ? lead.company : '' },
        { name: 'title', label: t('growth.title'), value: lead ? lead.title : '' },
        { name: 'platform', label: t('growth.platform'), value: lead ? lead.platform : '' },
        { name: 'profileUrl', label: t('growth.profileUrl'), value: lead ? lead.profileUrl : '' },
        { name: 'contact', label: t('growth.contact'), value: lead ? lead.contact : '' },
        { name: 'email', label: t('growth.email'), value: lead ? lead.email : '' },
        { name: 'phone', label: t('growth.phone'), value: lead ? lead.phone : '' },
        { name: 'category', label: t('growth.category'), value: lead ? lead.category : '' },
        { name: 'followers', label: t('growth.followers'), type: 'number', value: lead ? lead.followers : 0, min: 0 },
        { name: 'tags', label: t('growth.tags'), value: lead ? (lead.tags || []).join(',') : '' },
        { name: 'source', label: t('growth.source'), value: lead ? lead.source : '' },
        { name: 'status', label: t('growth.status'), type: 'select', value: lead ? lead.status : 'NEW', options: ((S.growth[type] && S.growth[type].meta.statuses) || []).map(function (item) { return { value: item.value, label: item.label } }) },
        { name: 'notes', label: t('growth.notes'), type: 'textarea', value: lead ? lead.notes : '', full: true }
      ],
      onSubmit: async function (values) {
        await api('lead/save', Object.assign({ id: lead ? lead.id : 0, type: type }, values))
        await loadGrowth(type)
        toast(t('common.saved'), 'ok')
        render()
      }
    })
  }

  function openLeadImport (type) {
    openForm({
      title: t('growth.import'),
      submitText: t('growth.import'),
      fields: [
        { name: 'text', label: t('growth.importHint'), type: 'textarea', value: '', placeholder: t('growth.importPlaceholder'), full: true }
      ],
      onSubmit: async function (values) {
        var rows = String(values.text || '').split(/\n+/).map(function (line) {
          var parts = line.split(',').map(function (item) { return item.trim() })
          if (!parts[0]) return null
          return {
            name: parts[0],
            company: parts[1] || '',
            contact: parts[2] || '',
            notes: parts.slice(3).join(',')
          }
        }).filter(Boolean)
        if (!rows.length) throw new Error(t('modal.required'))
        var result = await api('lead/import', { type: type, leads: rows })
        await loadGrowth(type)
        toast(t('growth.imported', { created: result.created || 0, skipped: result.skipped || 0 }), 'ok')
        render()
      }
    })
  }

  async function deleteLead (lead, type) {
    if (!(await confirmDialog(t('confirm.deleteTitle'), t('growth.deleteConfirm', { name: lead.name })))) return
    try {
      await api('lead/delete', { id: lead.id })
      await loadGrowth(type)
      toast(t('common.deleted'), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function safeHref (url) {
    return /^https?:\/\//i.test(String(url || '')) ? String(url) : ''
  }

  function openLeadDetail (id, type) {
    var data = S.growth[type]
    var lead = ((data && data.leads) || []).find(function (item) { return item.id === id })
    if (!lead) return
    var outreach = ((data.outreach) || []).filter(function (item) { return item.leadId === id })
    var followUps = ((data.followUps) || []).filter(function (item) { return item.leadId === id })
    var root = document.getElementById('modal-root')
    clear(root)
    var close = function () { clear(root) }
    var scoreModel = singleSelect(aiModelOptions(), S.aiModel, function (value) { S.aiModel = value })
    var scoreButton = h('button', {
      class: 'btn',
      onclick: async function () {
        if (scoreButton.disabled) return
        scoreButton.disabled = true
        scoreButton.textContent = t('growth.scoring')
        try {
          await api('lead/score', { id: lead.id, model: scoreModel.value })
          await loadGrowth(type)
          toast(t('common.saved'), 'ok')
          openLeadDetail(id, type)
        } catch (error) {
          reportError(t('common.error'), error)
          scoreButton.disabled = false
          scoreButton.textContent = t('growth.scoreNow')
        }
      }
    }, t('growth.scoreNow'))
    var info = h('div', { class: 'form-grid' },
      infoField(t('growth.company'), lead.company),
      infoField(t('growth.title'), lead.title),
      infoField(t('growth.platform'), lead.platform),
      infoField(t('growth.category'), lead.category),
      infoField(t('growth.followers'), lead.followers ? String(lead.followers) : ''),
      infoField(t('growth.contact'), lead.contact),
      infoField(t('growth.email'), lead.email),
      infoField(t('growth.phone'), lead.phone),
      infoField(t('growth.source'), lead.source),
      infoField(t('growth.tags'), (lead.tags || []).join(' / ')),
      h('div', { class: 'field full' },
        h('label', null, t('growth.profileUrl')),
        lead.profileUrl ? h('a', { href: safeHref(lead.profileUrl), target: '_blank', rel: 'noreferrer', class: 'muted' }, lead.profileUrl) : h('div', { class: 'muted' }, '—')
      ),
      h('div', { class: 'field full' }, h('label', null, t('growth.notes')), h('div', { class: 'muted' }, lead.notes || '—'))
    )
    var evidence = (lead.evidence || []).length
      ? h('div', { class: 'notice' },
        h('strong', null, t('growth.sources')),
        h('ul', { class: 'summary-list' }, lead.evidence.map(function (item) {
          return h('li', null, h('a', { href: safeHref(item.url), target: '_blank', rel: 'noreferrer' }, item.title || item.url), ' ', item.snippet || '')
        }))
      )
      : null
    var outreachCards = outreach.length ? outreach.map(function (record) {
      var text = record.finalText || record.draft
      return h('div', { class: 'feature-card', key: record.id },
        h('div', { class: 'tagline' }, growthLabel(data, 'channels', record.channel) + ' · ' + growthLabel(data, 'outreachStatuses', record.status)),
        h('div', { class: 'excerpt', style: 'max-height:120px' }, text || '—'),
        h('div', { class: 'actions' },
          h('button', {
            class: 'btn small',
            onclick: async function () {
              try { await navigator.clipboard.writeText(text || ''); toast(t('growth.copied'), 'ok') } catch (error) { toast(t('report.copyFailed'), 'error') }
            }
          }, t('growth.copy')),
          h('button', { class: 'btn small', onclick: function () { void setOutreachStatus(lead, type, record, 'SENT') } }, t('growth.markSent')),
          h('button', { class: 'btn small', onclick: function () { void setOutreachStatus(lead, type, record, 'REPLIED') } }, t('growth.markReplied')),
          h('button', { class: 'btn small', onclick: function () { void setOutreachStatus(lead, type, record, 'FAILED') } }, t('growth.markFailed')),
          h('button', { class: 'btn small danger', onclick: function () { void deleteOutreach(lead, type, record) } }, t('common.delete'))
        )
      )
    }) : [h('div', { class: 'notice' }, t('growth.noOutreach'))]
    var followRows = followUps.length ? table([
      { title: t('growth.dueAt'), render: function (row) { return row.dueAt ? new Date(row.dueAt).toLocaleString() : '—' } },
      { title: t('growth.followUpNote'), key: 'note', class: 'cell-wrap' },
      { title: t('growth.status'), render: function (row) { return badge(t('growth.follow.' + row.status), row.status === 'DONE' ? 'green' : row.status === 'CANCELLED' ? 'gray' : 'orange') } },
      {
        title: t('common.actions'),
        class: 'actions-cell',
        render: function (row) {
          return h('div', { class: 'toolbar', style: 'margin:0' },
            row.status === 'PENDING' ? h('button', { class: 'btn small', onclick: function () { void completeFollowUp(lead, type, row) } }, t('growth.markDone')) : null,
            h('button', { class: 'btn small danger', onclick: function () { void deleteFollowUp(lead, type, row) } }, t('common.delete'))
          )
        }
      }
    ], followUps) : h('div', { class: 'notice' }, t('growth.noFollowUps'))
    var backdrop = h('div', { class: 'modal-backdrop' },
      h('div', { class: 'modal', style: 'width:min(1000px,96vw)' },
        h('div', { class: 'toolbar' },
          h('h3', { style: 'margin:0' }, lead.name),
          growthLevelBadge(lead.level),
          growthStatusBadge(data, lead.status),
          h('div', { class: 'spacer' }),
          scoreModel,
          scoreButton,
          h('button', { class: 'btn', onclick: close }, t('common.close'))
        ),
        info,
        lead.scoreReason ? h('div', { class: 'notice' }, h('strong', null, t('growth.scoreReason')), h('div', null, lead.scoreReason), lead.opening ? h('div', { style: 'margin-top:6px' }, h('strong', null, t('growth.opening')), ' ', lead.opening) : null, lead.risk ? h('div', { class: 'muted', style: 'margin-top:6px' }, h('strong', null, t('growth.risk')), ' ', lead.risk) : null) : null,
        evidence,
        h('div', { class: 'toolbar', style: 'margin-top:16px' },
          h('h3', { style: 'margin:0' }, t('growth.outreach')),
          h('div', { class: 'spacer' }),
          h('button', { class: 'btn primary', onclick: function () { openOutreachForm(lead, type) } }, t('growth.generateOutreach'))
        ),
        h('div', { class: 'feature-grid' }, outreachCards),
        h('div', { class: 'toolbar', style: 'margin-top:16px' },
          h('h3', { style: 'margin:0' }, t('growth.followUps')),
          h('div', { class: 'spacer' }),
          h('button', { class: 'btn', onclick: function () { openFollowUpForm(lead, type) } }, t('growth.addFollowUp'))
        ),
        followRows
      )
    )
    backdrop.addEventListener('click', function (event) { if (event.target === backdrop) close() })
    root.appendChild(backdrop)
  }

  function infoField (label, value) {
    return h('div', { class: 'field' }, h('label', null, label), h('div', { class: 'muted' }, value || '—'))
  }

  function openOutreachForm (lead, type) {
    var data = S.growth[type]
    openForm({
      title: t('growth.generateOutreach') + ' · ' + lead.name,
      submitText: t('growth.generate'),
      fields: [
        { name: 'channel', label: t('growth.channel'), type: 'select', value: 'WECHAT', options: (data.meta.channels || []).map(function (item) { return { value: item.value, label: item.label } }) },
        { name: 'goal', label: t('growth.goal'), value: '', full: true },
        modelField()
      ],
      onSubmit: async function (values) {
        await api('outreach/generate', { leadId: lead.id, channel: values.channel, goal: values.goal, model: pickedModel(values) })
        await loadGrowth(type)
        toast(t('common.saved'), 'ok')
        openLeadDetail(lead.id, type)
      }
    })
  }

  async function setOutreachStatus (lead, type, record, status) {
    try {
      await api('outreach/save', {
        id: record.id,
        leadId: lead.id,
        channel: record.channel,
        draft: record.draft,
        finalText: record.finalText,
        status: status
      })
      await loadGrowth(type)
      toast(t('common.saved'), 'ok')
      openLeadDetail(lead.id, type)
    } catch (error) { reportError(t('common.error'), error) }
  }

  async function deleteOutreach (lead, type, record) {
    try {
      await api('outreach/delete', { id: record.id })
      await loadGrowth(type)
      toast(t('common.deleted'), 'ok')
      openLeadDetail(lead.id, type)
    } catch (error) { reportError(t('common.error'), error) }
  }

  function openFollowUpForm (lead, type) {
    var due = new Date(Date.now() + 86400000)
    openForm({
      title: t('growth.addFollowUp') + ' · ' + lead.name,
      submitText: t('common.save'),
      fields: [
        { name: 'dueAt', label: t('growth.dueAt'), value: due.toISOString().slice(0, 16) },
        { name: 'note', label: t('growth.followUpNote'), type: 'textarea', value: '', full: true }
      ],
      onSubmit: async function (values) {
        await api('followup/save', { leadId: lead.id, dueAt: values.dueAt, note: values.note, status: 'PENDING' })
        await loadGrowth(type)
        toast(t('common.saved'), 'ok')
        openLeadDetail(lead.id, type)
      }
    })
  }

  async function completeFollowUp (lead, type, record) {
    try {
      await api('followup/save', {
        id: record.id,
        leadId: lead.id,
        dueAt: record.dueAt,
        note: record.note,
        status: 'DONE'
      })
      await loadGrowth(type)
      toast(t('common.saved'), 'ok')
      openLeadDetail(lead.id, type)
    } catch (error) { reportError(t('common.error'), error) }
  }

  async function deleteFollowUp (lead, type, record) {
    try {
      await api('followup/delete', { id: record.id })
      await loadGrowth(type)
      toast(t('common.deleted'), 'ok')
      openLeadDetail(lead.id, type)
    } catch (error) { reportError(t('common.error'), error) }
  }

  function googleProspectPanel () {
    var serp = (S.state && S.state.serpKey) || {}
    return h('div', { class: 'panel' },
      h('h3', { style: 'margin:0 0 6px' }, t('growth.googleQuery')),
      h('p', { class: 'muted', style: 'margin:0 0 10px' }, t('growth.googleHint')),
      serp.configured
        ? h('div', { class: 'notice' }, t('growth.serpReady', { masked: serp.masked || '' }))
        : h('div', { class: 'notice warn' },
          h('div', null, t('growth.serpNeedKey')),
          h('div', { class: 'toolbar', style: 'margin:8px 0 0' },
            h('button', { class: 'btn', onclick: openSettingsView }, t('growth.serpGoSettings')),
            h('a', { class: 'btn', href: 'https://serpapi.com/manage-api-key', target: '_blank', rel: 'noreferrer' }, t('growth.serpOpenSite')))),
      h('div', { class: 'toolbar' },
        h('input', {
          type: 'search',
          placeholder: t('growth.googleQueryPlaceholder'),
          value: S.googleQuery,
          style: 'flex:1;min-width:240px',
          onchange: function (event) { S.googleQuery = event.target.value.trim() }
        }),
        h('input', {
          type: 'number',
          min: 1,
          max: 20,
          value: S.googleMax,
          style: 'width:84px',
          onchange: function (event) { S.googleMax = Math.max(1, Math.min(20, Number(event.target.value) || 10)) }
        }),
        inlineModelSelect(),
        h('button', {
          class: 'btn primary',
          disabled: S.googleLoading,
          onclick: function () { void runGoogleProspect() }
        }, S.googleLoading ? t('growth.googleSearching') : t('growth.googleSearch'))
      ),
      S.googleResults ? googleResultsView() : null
    )
  }

  function openSettingsView () {
    S.view = 'feature'
    S.feature = 'geo'
    S.geoView = 'settings'
    S.conn.detail = null
    render()
  }

  async function runGoogleProspect () {
    if (!S.googleQuery.trim()) { toast(t('modal.required'), 'error'); return }
    if (!S.aiModel) { toast(t('ai.modelMissing'), 'error'); return }
    S.googleLoading = true
    render()
    try {
      S.googleResults = await api('google/prospect', { query: S.googleQuery, maxResults: S.googleMax, model: S.aiModel })
    } catch (error) {
      reportError(t('common.error'), error)
      S.googleResults = null
    } finally {
      S.googleLoading = false
      render()
    }
  }

  function googleResultsView () {
    var result = S.googleResults
    var candidates = result.candidates || []
    var sources = result.sources || []
    return h('div', null,
      result.warning ? h('div', { class: 'notice warn' }, t('growth.googleWarning', { message: result.warning })) : null,
      result.answer ? h('div', { class: 'notice' }, h('strong', null, t('growth.answer')), h('div', null, result.answer)) : null,
      candidates.length ? h('div', null,
        h('div', { class: 'toolbar' },
          h('h3', { style: 'margin:0' }, t('growth.googleCandidates')),
          h('div', { class: 'spacer' }),
          h('button', { class: 'btn primary', onclick: function () { void importGoogleLeads(candidates) } }, t('growth.importAll'))
        ),
        table([
          { title: t('growth.name'), render: function (row) { return (row.name || '') + (row.company ? ' · ' + row.company : '') } },
          { title: t('growth.category'), key: 'category' },
          { title: t('growth.contact'), key: 'contact' },
          { title: t('growth.notes'), key: 'notes', class: 'cell-wrap' },
          {
            title: t('common.actions'),
            render: function (row) {
              return h('button', { class: 'btn small', onclick: function () { void importGoogleLeads([row]) } }, t('growth.importOne'))
            }
          }
        ], candidates)
      ) : h('div', { class: 'notice' }, t('growth.noResults')),
      sources.length ? h('div', null,
        h('h3', { class: 'section-title' }, t('growth.sources')),
        table([
          { title: t('growth.name'), render: function (row) { return h('a', { href: safeHref(row.url), target: '_blank', rel: 'noreferrer' }, row.title || row.url) } },
          { title: t('growth.notes'), key: 'snippet', class: 'cell-wrap' },
          {
            title: t('common.actions'),
            render: function (row) {
              return h('button', {
                class: 'btn small',
                onclick: function () {
                  void importGoogleLeads([{
                    name: row.title || row.url,
                    profileUrl: row.url,
                    notes: row.snippet || ''
                  }])
                }
              }, t('growth.importOne'))
            }
          }
        ], sources)
      ) : null
    )
  }

  function connectionsPanel () {
    var meta = S.conn.meta
    if (!meta) return h('div', { class: 'panel' }, h('div', { class: 'notice' }, t('conn.loadingMeta')))
    var platformKey = meta.platformKey || {}
    if (meta.error) {
      return h('div', { class: 'panel' },
        h('h3', null, t('conn.title')),
        h('div', { class: 'notice error' }, meta.error),
        h('div', { class: 'toolbar' }, h('button', { class: 'btn', onclick: function () { void reloadConnectionsMeta() } }, t('common.refresh'))))
    }
    if (!platformKey.configured) {
      return h('div', { class: 'panel' },
        h('h3', null, t('conn.title')),
        h('div', { class: 'notice warn' }, t('conn.needKey')),
        h('div', { class: 'toolbar' }, h('button', { class: 'btn', onclick: function () { void reloadConnectionsMeta() } }, t('common.refresh'))))
    }
    var categories = meta.categories || []
    var dictionaryIssues = (meta.dictionaries && meta.dictionaries.issues) || []
    return h('div', { class: 'panel' },
      h('div', { class: 'toolbar' },
        h('h3', { style: 'margin:0' }, t('conn.title')),
        h('div', { class: 'spacer' }),
        h('span', { class: 'muted' }, t('conn.total', { count: S.conn.total || 0 }))),
      h('div', { class: 'tabs' }, categories.map(function (item) {
        return h('button', {
          class: 'tab ' + (S.conn.category === item.value ? 'active' : ''),
          onclick: function () { void switchConnectionCategory(item.value) }
        }, item.label)
      })),
      dictionaryIssues.length ? h('div', { class: 'notice warn' }, dictionaryIssues.map(function (issue) { return issue.message }).join('；')) : null,
      h('div', { class: 'toolbar' },
        h('input', {
          type: 'search',
          placeholder: t('conn.searchPlaceholder'),
          value: S.conn.keyword,
          style: 'flex:1;min-width:220px',
          onchange: function (event) { S.conn.keyword = event.target.value.trim() }
        }),
        h('button', { class: 'btn primary', disabled: S.conn.loading, onclick: function () { S.conn.page = 1; void loadConnections() } }, S.conn.loading ? t('conn.loading') : t('conn.search')),
        h('button', { class: 'btn', onclick: function () { S.conn.filtersOpen = !S.conn.filtersOpen; render() } }, S.conn.filtersOpen ? t('conn.hideFilters') : t('conn.moreFilters'))),
      S.conn.filtersOpen ? connectionFilters(meta) : null,
      S.conn.error ? h('div', { class: 'notice error' }, S.conn.error) : null,
      S.conn.loading ? h('div', { class: 'notice' }, t('conn.loading')) : connectionResults(),
      connectionPager()
    )
  }

  function connectionFilters (meta) {
    var dictionaries = (meta.dictionaries && meta.dictionaries.options) || {}
    var locations = meta.locations || []
    var cities = ((locations.filter(function (row) { return row.value === S.conn.province })[0] || {}).children) || []
    var isMarketing = S.conn.category === 'marketing'
    return h('div', { class: 'form-grid', style: 'margin:12px 0' },
      h('div', { class: 'field' },
        h('label', null, t('conn.province')),
        singleSelect([{ value: '', label: t('conn.allProvinces') }].concat(locations.map(function (row) { return { value: row.value, label: row.label } })), S.conn.province, function (value) {
          S.conn.province = value
          S.conn.city = ''
          S.conn.page = 1
          void loadConnections()
        })),
      h('div', { class: 'field' },
        h('label', null, t('conn.city')),
        singleSelect([{ value: '', label: t('conn.allCities') }].concat(cities.map(function (row) { return { value: row.value, label: row.label } })), S.conn.city, function (value) {
          S.conn.city = value
          S.conn.page = 1
          void loadConnections()
        })),
      isMarketing ? multiField(t('conn.platform'), dictionaryOptions(dictionaries.channels), S.conn.filters.channels, function (values) { S.conn.filters.channels = values; S.conn.page = 1; void loadConnections() }) : null,
      isMarketing ? multiField(t('conn.talentCategory'), dictionaryOptions(dictionaries.talentCategories), S.conn.filters.talentCategories, function (values) { S.conn.filters.talentCategories = values; S.conn.page = 1; void loadConnections() }) : null,
      isMarketing ? multiField(t('conn.talentType'), dictionaryOptions(dictionaries.talentTypes), S.conn.filters.talentTypes, function (values) { S.conn.filters.talentTypes = values; S.conn.page = 1; void loadConnections() }) : null,
      isMarketing ? multiField(t('conn.serviceScenario'), dictionaryOptions(dictionaries.serviceScenarios), S.conn.filters.serviceScenarios, function (values) { S.conn.filters.serviceScenarios = values; S.conn.page = 1; void loadConnections() }) : null,
      isMarketing ? multiField(t('conn.identityType'), dictionaryOptions(dictionaries.identityTypes), S.conn.filters.identityTypes, function (values) { S.conn.filters.identityTypes = values; S.conn.page = 1; void loadConnections() }) : null,
      isMarketing ? connectionNumberField(t('conn.followersRange'), S.conn.filters.minFollowers, S.conn.filters.maxFollowers, function (min, max) {
        S.conn.filters.minFollowers = min; S.conn.filters.maxFollowers = max; S.conn.page = 1; void loadConnections()
      }) : null,
      isMarketing ? h('div', { class: 'field' },
        h('label', null, t('conn.minScore')),
        singleSelect([{ value: '', label: t('conn.anyScore') }, { value: '3', label: '3.0+' }, { value: '4', label: '4.0+' }, { value: '4.5', label: '4.5+' }], S.conn.filters.minScore, function (value) {
          S.conn.filters.minScore = value; S.conn.page = 1; void loadConnections()
        })) : null,
      S.conn.category === 'community' ? multiField(t('conn.associationType'), dictionaryOptions(dictionaries.associationTypes), S.conn.filters.associationTypes, function (values) { S.conn.filters.associationTypes = values; S.conn.page = 1; void loadConnections() }) : null,
      S.conn.category === 'community' ? multiField(t('conn.businessCategory'), dictionaryOptions(dictionaries.marketCategories), S.conn.filters.categoryKeys, function (values) { S.conn.filters.categoryKeys = values; S.conn.page = 1; void loadConnections() }) : null,
      S.conn.category === 'community' ? connectionNumberField(t('conn.membersRange'), S.conn.filters.minMembers, S.conn.filters.maxMembers, function (min, max) {
        S.conn.filters.minMembers = min; S.conn.filters.maxMembers = max; S.conn.page = 1; void loadConnections()
      }) : null,
      h('div', { class: 'field' },
        h('label', null, t('conn.sort')),
        singleSelect([
          { value: 'latest', label: t('conn.sortLatest') },
          { value: 'followers', label: t('conn.sortFollowers') },
          { value: 'score', label: t('conn.sortScore') },
          { value: 'members', label: t('conn.sortMembers') }
        ], S.conn.filters.sort, function (value) {
          S.conn.filters.sort = value; S.conn.page = 1; void loadConnections()
        })),
      h('div', { class: 'field full' },
        h('div', { class: 'toolbar', style: 'margin:0' },
          h('button', { class: 'btn', onclick: clearConnectionFilters }, t('conn.clearFilters')))))
  }

  function dictionaryOptions (items) {
    return (items || []).map(function (item) { return { value: item.key, label: item.label } })
  }

  function multiField (label, options, value, onChange) {
    var select = h('select', {
      multiple: true,
      size: 4,
      onchange: function (event) {
        onChange(Array.from(event.target.selectedOptions).map(function (option) { return option.value }))
      }
    })
    ;(options || []).forEach(function (option) {
      var node = h('option', { value: option.value }, option.label)
      if ((value || []).indexOf(option.value) >= 0) node.selected = true
      select.appendChild(node)
    })
    return h('div', { class: 'field' }, h('label', null, label), select)
  }

  function connectionNumberField (label, minValue, maxValue, onChange) {
    var minInput = h('input', { type: 'number', min: 0, value: minValue, placeholder: t('conn.min'), onchange: function (event) { onChange(event.target.value, maxValue) } })
    var maxInput = h('input', { type: 'number', min: 0, value: maxValue, placeholder: t('conn.max'), onchange: function (event) { onChange(minValue, event.target.value) } })
    return h('div', { class: 'field' }, h('label', null, label), h('div', { class: 'toolbar', style: 'margin:0' }, minInput, maxInput))
  }

  function connectionResults () {
    var rows = S.conn.list || []
    if (!rows.length) return h('div', { class: 'notice' }, t('conn.noResults'))
    return table([
      {
        title: t('growth.name'),
        class: 'cell-wrap',
        render: function (row) {
          return h('div', null,
            h('div', { class: 'cell-strong' }, row.name),
            h('div', { class: 'muted' }, row.headline || row.description || row.category))
        }
      },
      { title: t('growth.platform'), render: function (row) { return row.channel || '—' } },
      {
        title: t('conn.metric'),
        render: function (row) {
          if (row.category === 'community' && row.memberCount) return t('conn.members', { count: row.memberCount })
          return row.followers ? t('conn.followers', { count: row.followers }) : '—'
        }
      },
      { title: t('conn.region'), render: function (row) { return [row.province, row.city].filter(Boolean).join(' · ') || '—' } },
      {
        title: t('common.actions'),
        class: 'actions-cell',
        render: function (row) {
          return h('div', { class: 'toolbar', style: 'margin:0' },
            h('button', { class: 'btn small primary', onclick: function () { void addConnectionCreator(row) } }, t('conn.add')),
            h('button', { class: 'btn small', onclick: function () { void openConnectionDetail(row) } }, t('growth.detail')))
        }
      }
    ], rows)
  }

  function connectionPager () {
    var pageSize = S.conn.pageSize || 9
    var pages = Math.max(1, Math.ceil((S.conn.total || 0) / pageSize))
    return h('div', { class: 'toolbar', style: 'margin-top:12px' },
      h('button', { class: 'btn', disabled: S.conn.loading || S.conn.page <= 1, onclick: function () { S.conn.page -= 1; void loadConnections() } }, t('conn.prev')),
      h('span', { class: 'muted' }, S.conn.page + ' / ' + pages),
      h('button', { class: 'btn', disabled: S.conn.loading || S.conn.page >= pages, onclick: function () { S.conn.page += 1; void loadConnections() } }, t('conn.next')),
      h('div', { class: 'spacer' }),
      h('span', { class: 'muted' }, t('conn.perPage')),
      singleSelect([{ value: '9', label: '9' }, { value: '18', label: '18' }, { value: '36', label: '36' }], String(pageSize), function (value) {
        S.conn.pageSize = Number(value) || 9
        S.conn.page = 1
        void loadConnections()
      }))
  }

  async function reloadConnectionsMeta () {
    await loadConnectionsMeta()
    await loadConnections()
  }

  async function switchConnectionCategory (category) {
    if (S.conn.category === category) return
    S.conn.category = category
    S.conn.page = 1
    S.conn.list = null
    S.conn.total = 0
    await loadConnections()
  }

  function clearConnectionFilters () {
    S.conn.keyword = ''
    S.conn.province = ''
    S.conn.city = ''
    S.conn.filters = {
      channels: [], talentCategories: [], talentTypes: [], serviceScenarios: [], identityTypes: [],
      associationTypes: [], categoryKeys: [], minFollowers: '', maxFollowers: '', minScore: '', minMembers: '', maxMembers: '', sort: 'latest'
    }
    S.conn.page = 1
    void loadConnections()
  }

  async function loadConnectionsMeta () {
    try {
      S.conn.meta = await api('connections/meta')
    } catch (error) {
      S.conn.meta = { categories: [], dictionaries: { options: {}, issues: [] }, locations: [], platformKey: { configured: false }, error: error.message || String(error) }
    }
    render()
  }

  async function loadConnections () {
    if (!S.conn.meta || !(S.conn.meta.platformKey && S.conn.meta.platformKey.configured)) return
    S.conn.loading = true
    S.conn.error = ''
    render()
    var params = new URLSearchParams()
    params.set('category', S.conn.category)
    params.set('page', String(S.conn.page))
    params.set('pageSize', String(S.conn.pageSize))
    ;[['keyword', S.conn.keyword], ['province', S.conn.province], ['city', S.conn.city], ['sort', S.conn.filters.sort]].forEach(function (pair) {
      if (pair[1]) params.set(pair[0], pair[1])
    })
    var filters = S.conn.filters
    var arrays = S.conn.category === 'marketing'
      ? [['channel', filters.channels], ['talentCategory', filters.talentCategories], ['talentType', filters.talentTypes], ['serviceScenario', filters.serviceScenarios], ['identityType', filters.identityTypes]]
      : [['associationType', filters.associationTypes], ['categoryKey', filters.categoryKeys]]
    arrays.forEach(function (pair) {
      (pair[1] || []).forEach(function (value) { params.append(pair[0], value) })
    })
    var numbers = S.conn.category === 'marketing'
      ? [['minFollowers', filters.minFollowers], ['maxFollowers', filters.maxFollowers], ['minScore', filters.minScore]]
      : [['minMembers', filters.minMembers], ['maxMembers', filters.maxMembers]]
    numbers.forEach(function (pair) {
      if (pair[1] !== '' && pair[1] !== undefined && pair[1] !== null) params.set(pair[0], String(pair[1]))
    })
    try {
      var result = await api('connections?' + params.toString())
      S.conn.list = result.list || []
      S.conn.total = result.total || 0
    } catch (error) {
      S.conn.error = error.message || String(error)
      S.conn.list = []
      S.conn.total = 0
    } finally {
      S.conn.loading = false
      render()
    }
  }

  async function addConnectionCreator (row) {
    try {
      var result = await api('connections/add', {
        resourceId: row.id,
        sourceType: row.sourceType,
        name: row.name,
        company: row.headline,
        channel: row.channel,
        category: (row.tags || [])[0] || '',
        followers: row.followers || 0,
        tags: (row.tags || []).join(','),
        description: row.description,
        headline: row.headline
      })
      await loadGrowth('KOL')
      if (result.warning) toast(t('conn.addedWithWarning', { message: result.warning }), 'warn')
      else toast(t('conn.added', { name: row.name }), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  async function openConnectionDetail (row) {
    var root = document.getElementById('modal-root')
    clear(root)
    var body = h('div', null, h('div', { class: 'notice' }, t('conn.contactLoading')))
    var backdrop = h('div', { class: 'modal-backdrop' },
      h('div', { class: 'modal', style: 'width:min(720px,96vw)' },
        h('div', { class: 'toolbar' },
          h('h3', { style: 'margin:0' }, row.name),
          h('div', { class: 'spacer' }),
          h('button', { class: 'btn', onclick: function () { clear(root) } }, t('common.close'))),
        h('div', { class: 'form-grid' },
          infoField(t('growth.platform'), row.channel),
          infoField(t('growth.category'), (row.tags || []).join(' / ')),
          infoField(t('conn.region'), [row.province, row.city].filter(Boolean).join(' · ')),
          h('div', { class: 'field full' }, h('label', null, t('growth.notes')), h('div', { class: 'muted' }, row.description || row.headline || '—'))),
        body,
        h('div', { class: 'toolbar', style: 'margin-top:12px' },
          h('button', { class: 'btn primary', onclick: function () { void addConnectionCreator(row) } }, t('conn.add'))))
    )
    backdrop.addEventListener('click', function (event) { if (event.target === backdrop) clear(root) })
    root.appendChild(backdrop)
    try {
      var contact = await api('connections/contact?sourceType=' + encodeURIComponent(row.sourceType) + '&resourceId=' + encodeURIComponent(row.id))
      clear(body)
      body.appendChild(h('div', { class: 'form-grid' },
        infoField('微信', contact.wechat),
        infoField(t('growth.phone'), contact.phone),
        infoField(t('growth.email'), contact.email)))
      if (!contact.wechat && !contact.phone && !contact.email) body.appendChild(h('div', { class: 'notice' }, t('conn.noContact')))
    } catch (error) {
      clear(body)
      body.appendChild(h('div', { class: 'notice warn' }, error.message || String(error)))
    }
  }

  async function importGoogleLeads (rows, type) {
    if (!rows || !rows.length) return
    var target = type || 'GOOGLE'
    try {
      var result = await api('lead/import', { type: target, leads: rows })
      await loadGrowth(target)
      toast(t('growth.imported', { created: result.created || 0, skipped: result.skipped || 0 }), 'ok')
      render()
    } catch (error) { reportError(t('common.error'), error) }
  }

  function render () {
    applyTheme()
    document.title = t('title')
    clear(app)
    app.appendChild(header())
    app.appendChild(S.view === 'feature' ? featureShell() : overview())
  }

  function poll () {
    if (document.hidden || S.view !== 'geo') return
    var run = S.auto && S.auto.currentRun
    if (!run || (run.status !== 'PENDING' && run.status !== 'RUNNING')) return
    loadProject().then(function () {
      if (S.geoView === 'batchDetail') return loadObservations(S.batchId)
      return null
    }).then(function () { render() }).catch(function () {})
  }

  /** 插件外观：follow 跟随客户端，或由本插件设置强制浅/深。 */
  function applyTheme () {
    var effective = S.appearance === 'light' || S.appearance === 'dark'
      ? S.appearance
      : (S.hostTheme === 'light' ? 'light' : 'dark')
    document.documentElement.dataset.theme = effective
  }

  function aiModelOptions () {
    var catalog = (S.state && S.state.modelCatalog) || { providers: [] }
    var options = []
    ;(catalog.providers || []).forEach(function (provider) {
      ;(provider.models || []).forEach(function (model) {
        options.push({ value: provider.id + '::' + model.id, label: (provider.name || provider.id) + ' / ' + (model.name || model.id) })
      })
    })
    return options
  }

  /** 表单内模型选择字段：每个用到 AI 的工具在自己的提交表单里选模型。 */
  function modelField () {
    var options = aiModelOptions()
    return {
      name: 'model',
      label: t('ai.model'),
      type: 'select',
      value: S.aiModel,
      options: options.length ? options : [{ value: '', label: t('ai.modelMissing') }],
      hint: options.length ? t('ai.modelHint') : t('ai.modelMissing'),
      required: options.length > 0,
      full: true
    }
  }

  /** 记住本次选择的模型，作为下一个表单的默认值。 */
  function pickedModel (values) {
    if (values && values.model) S.aiModel = values.model
    return S.aiModel
  }

  /** 非表单面板（列表页、详情弹层）里的内联模型选择器。 */
  function inlineModelSelect () {
    var options = aiModelOptions()
    if (!options.length) return h('span', { class: 'muted' }, t('ai.modelMissing'))
    return h('select', {
      onchange: function (event) { S.aiModel = event.target.value }
    }, options.map(function (option) {
      return h('option', { value: option.value, selected: option.value === S.aiModel }, option.label)
    }))
  }

  function ensureAiModel () {
    if (S.aiModel) return
    var settings = (S.state && S.state.settings) || {}
    var catalog = (S.state && S.state.modelCatalog) || {}
    var pick = settings.parserSelection || catalog.defaultSelection || null
    var options = aiModelOptions()
    if (pick && pick.provider && pick.model) {
      var value = pick.provider + '::' + pick.model
      if (options.some(function (option) { return option.value === value })) {
        S.aiModel = value
        return
      }
    }
    if (options[0]) S.aiModel = options[0].value
  }

  function setState (next) {
    S.state = next
    var settings = (next && next.settings) || {}
    S.appearance = settings.appearance === 'light' || settings.appearance === 'dark' ? settings.appearance : 'follow'
    ensureAiModel()
    applyTheme()
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin || event.source !== window.parent) return
    var data = event.data
    if (!data || typeof data !== 'object') return
    if (data.type === 'awbotdsh-marketing:locale') {
      S.locale = data.locale === 'en' ? 'en' : 'zh'
      render()
      return
    }
    if (data.type === 'awbotdsh:theme' && (data.appearance === 'light' || data.appearance === 'dark')) {
      S.hostTheme = data.appearance
      applyTheme()
    }
  })

  try {
    window.parent.postMessage({ type: 'awbotdsh-marketing:ready' }, window.location.origin)
  } catch (error) {
    // 独立打开面板时没有父窗口
  }

  if (IS_SETTINGS) {
    S.view = 'feature'
    S.feature = 'geo'
    S.geoView = 'settings'
  }
  render()
  void loadState()
  setInterval(poll, 30000)
})()
