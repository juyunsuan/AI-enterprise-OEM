(function () {
  'use strict'

  var LOCALES = window.InsightLocales || { zh: {}, en: {} }
  var IS_SETTINGS = window.location.pathname === '/insight/settings'
  var app = document.getElementById('app')

  var S = {
    locale: 'zh',
    scope: 'hotspot',
    tab: { hotspot: 'board', trend: 'board' },
    days: { hotspot: 7, trend: 30 },
    state: null,
    loading: true,
    busy: false,
    error: '',
    items: null,
    itemQuery: '',
    itemSource: '',
    settingsDraft: null
  }

  var TABS = {
    hotspot: [
      ['board', 'tab.board'],
      ['list', 'tab.list'],
      ['sources', 'tab.sources'],
      ['subscriptions', 'tab.subscriptions'],
      ['runs', 'tab.runs'],
      ['items', 'tab.items'],
      ['report', 'tab.report']
    ],
    trend: [
      ['board', 'tab.board'],
      ['elements', 'tab.elements'],
      ['colors', 'tab.colors'],
      ['commercial', 'tab.commercial'],
      ['quadrant', 'tab.quadrant'],
      ['sources', 'tab.sources'],
      ['subscriptions', 'tab.subscriptions'],
      ['runs', 'tab.runs'],
      ['items', 'tab.items'],
      ['report', 'tab.report']
    ]
  }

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
        else if (key === 'value') node.value = value
        else if (key === 'checked') node.checked = Boolean(value)
        else if (key === 'disabled') node.disabled = Boolean(value)
        else if (key === 'selected') node.selected = Boolean(value)
        else if (key.indexOf('on') === 0 && typeof value === 'function') node.addEventListener(key.slice(2), value)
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

  function svgEl (tag, attrs, text) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, String(attrs[key])) })
    if (text !== undefined) node.textContent = text
    return node
  }

  function badge (text, tone) { return h('span', { class: 'badge ' + (tone || 'gray') }, text) }

  function api (action, body) {
    var options = body === undefined
      ? {}
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    return fetch('/api/insight/' + action, options).then(function (response) {
      return response.json().catch(function () { return null }).then(function (data) {
        if (!response.ok) throw new Error((data && data.error) || ('HTTP ' + response.status))
        return data
      })
    })
  }

  function apiGet (action, params) {
    var search = new URLSearchParams()
    Object.keys(params || {}).forEach(function (key) {
      var value = params[key]
      if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
    })
    var query = search.toString()
    return fetch('/api/insight/' + action + (query ? '?' + query : '')).then(function (response) {
      return response.json().catch(function () { return null }).then(function (data) {
        if (!response.ok) throw new Error((data && data.error) || ('HTTP ' + response.status))
        return data
      })
    })
  }

  function toast (message, kind) {
    var root = document.getElementById('toast-root')
    var item = h('div', { class: 'toast ' + (kind || '') }, message)
    root.appendChild(item)
    setTimeout(function () { item.remove() }, 4600)
  }

  function reportError (error) {
    toast(t('common.error') + ': ' + (error && error.message ? error.message : String(error)), 'error')
  }

  function showModal (title, body, actions, wide) {
    var root = document.getElementById('modal-root')
    clear(root)
    var close = function () { clear(root) }
    var actionNodes = (actions || []).map(function (action) {
      return h('button', {
        class: 'btn ' + (action.kind || ''),
        disabled: action.disabled,
        onclick: function () {
          if (action.onClick) action.onClick(close)
          else close()
        }
      }, action.label)
    })
    var modal = h('div', { class: 'modal' + (wide ? ' wide' : '') },
      h('h3', null, title),
      body,
      h('div', { class: 'modal-actions' }, actionNodes.length ? actionNodes : h('button', { class: 'btn', onclick: close }, t('common.close'))))
    var backdrop = h('div', {
      class: 'modal-backdrop',
      onclick: function (event) { if (event.target === event.currentTarget) close() }
    }, modal)
    root.appendChild(backdrop)
    return { close: close }
  }

  function formatTime (value) {
    if (!value) return t('common.none')
    var time = Date.parse(value)
    return Number.isFinite(time) ? new Date(time).toLocaleString() : String(value)
  }

  function safeHref (value) {
    return /^https?:\/\//i.test(value || '') ? value : '#'
  }

  function platformLabel (key) {
    var labels = (S.state && S.state.meta && S.state.meta.platforms) || {}
    return labels[key] || key || t('common.none')
  }

  function kindLabel (key) {
    var labels = (S.state && S.state.meta && S.state.meta.kindLabels) || {}
    return labels[key] || key
  }

  function pageObjectLabel (key) {
    var labels = (S.state && S.state.meta && S.state.meta.pageObjectLabels) || {}
    return labels[key] || key
  }

  function purposeLabel (key) {
    var list = (S.state && S.state.meta && S.state.meta.purposes) || []
    var found = list.filter(function (item) { return item.key === key })[0]
    return found ? found.label : key
  }

  function modeLabel (mode) {
    return mode === 'auto' ? (S.locale === 'en' ? 'Scheduled' : '定时') : mode === 'import' ? (S.locale === 'en' ? 'Import' : '导入') : (S.locale === 'en' ? 'Manual' : '手动')
  }

  function statusBadge (status) {
    return status === 'active' ? badge(t('common.enabled'), 'green') : badge(t('common.paused'), 'orange')
  }

  function runBadge (status) {
    var tone = status === 'SUCCESS' ? 'green' : status === 'PARTIAL' ? 'orange' : status === 'FAILED' ? 'red' : status === 'SKIPPED' ? 'gray' : 'sky'
    return badge(status || t('common.none'), tone)
  }

  function stageTone (stage) {
    return stage === '萌芽' ? 'sky' : stage === '上升' ? 'green' : stage === '峰值' ? 'orange' : stage === '衰退' ? 'red' : 'gray'
  }

  function barList (rows, labelOf, valueOf, maxValue, formatValue) {
    if (!rows.length) return h('div', { class: 'muted' }, t('common.none'))
    var max = maxValue || Math.max.apply(null, rows.map(valueOf).concat([1]))
    return h('div', null, rows.map(function (row) {
      return h('div', { class: 'bar-row' },
        h('span', { class: 'muted' }, labelOf(row)),
        h('div', { class: 'bar' }, h('span', { style: 'width:' + Math.max(2, Math.round((valueOf(row) / max) * 100)) + '%' })),
        h('span', { class: 'muted' }, formatValue ? formatValue(row) : String(valueOf(row))))
    }))
  }

  function statCard (label, value, hint) {
    return h('div', { class: 'stat' },
      h('div', { class: 'label' }, label),
      h('div', { class: 'value' }, String(value)),
      hint ? h('div', { class: 'hint' }, hint) : null)
  }

  function table (columns, rows, emptyText) {
    if (!rows.length) return h('div', { class: 'table-wrap' }, h('div', { class: 'empty' }, emptyText || t('common.none')))
    return h('div', { class: 'table-wrap' },
      h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, columns.map(function (column) { return h('th', null, column.title) }))),
        h('tbody', null, rows.map(function (row) {
          return h('tr', { class: row.__rowClass || '' }, columns.map(function (column) {
            var content = column.render ? column.render(row) : row[column.key]
            return h('td', { class: column.class || '' }, content === undefined || content === null || content === '' ? t('common.none') : content)
          }))
        }))))
  }

  function hero (title, desc, pills, actions) {
    return h('section', { class: 'hero' },
      h('h2', null, title),
      h('p', null, desc),
      h('div', { class: 'meta' }, (pills || []).map(function (pill) { return h('span', { class: 'pill' }, pill) })),
      actions ? h('div', { class: 'toolbar', style: 'margin:16px 0 0' }, actions) : null)
  }

  function header () {
    var nav = []
    if (!IS_SETTINGS) {
      nav.push(h('button', { class: 'nav-btn ' + (S.scope === 'hotspot' ? 'active' : ''), onclick: function () { switchScope('hotspot') } }, t('nav.hotspot')))
      nav.push(h('button', { class: 'nav-btn ' + (S.scope === 'trend' ? 'active' : ''), onclick: function () { switchScope('trend') } }, t('nav.trend')))
      nav.push(h('button', { class: 'nav-btn', onclick: function () { window.location.assign('/insight/settings') } }, t('nav.settings')))
      nav.push(h('button', { class: 'btn small', disabled: S.busy, onclick: function () { loadState(false) } }, t('common.refresh')))
    } else {
      nav.push(h('button', { class: 'nav-btn', onclick: function () { window.location.assign('/insight') } }, t('nav.hotspot')))
    }
    return h('div', { class: 'topbar' },
      h('div', { class: 'brand' },
        h('div', { class: 'logo', 'aria-hidden': 'true' }, 'AI'),
        h('div', null,
          h('h1', null, t('title')),
          h('p', null, IS_SETTINGS ? t('settings.title') : t('subtitle')))),
      h('div', { class: 'topnav' }, nav))
  }

  function switchScope (scope) {
    if (S.scope === scope) return
    S.scope = scope
    S.items = null
    S.error = ''
    loadState(false)
  }

  function boot () {
    render()
    return loadState(false)
  }

  function loadState (silent) {
    if (!silent) {
      S.loading = true
      render()
    }
    return apiGet('state', { scope: S.scope, days: S.days[S.scope] }).then(function (state) {
      S.state = state
      S.error = ''
      S.loading = false
      if (!IS_SETTINGS && S.tab[S.scope] === 'items') {
        return loadItems(true).then(function () { render() })
      }
      render()
    }).catch(function (error) {
      S.error = t('error.load', { message: error && error.message ? error.message : String(error) })
      S.loading = false
      render()
    })
  }

  function loadItems (silent) {
    return apiGet('items', {
      scope: S.scope,
      search: S.itemQuery,
      sourceId: S.itemSource,
      limit: 200
    }).then(function (data) {
      S.items = data
      if (!silent) render()
    }).catch(function (error) {
      S.items = null
      reportError(error)
      if (!silent) render()
    })
  }

  function render () {
    document.title = t('title')
    clear(app)
    app.appendChild(header())
    if (IS_SETTINGS) app.appendChild(settingsPage())
    else app.appendChild(page())
  }

  function page () {
    if (S.loading) return h('div', { class: 'page' }, h('div', { class: 'panel' }, t('common.loading')))
    if (!S.state) return h('div', { class: 'page' }, h('div', { class: 'panel' }, S.error || t('common.error')))
    var content = []
    if (S.error) content.push(h('div', { class: 'notice error' }, S.error))
    var tabs = TABS[S.scope]
    content.push(h('div', { class: 'tabs' }, tabs.map(function (tab) {
      return h('button', {
        class: 'tab ' + (S.tab[S.scope] === tab[0] ? 'active' : ''),
        onclick: function () { openTab(tab[0]) }
      }, t(tab[1]))
    })))
    content.push(tabContent())
    return h('div', { class: 'page' }, heroForScope(), content)
  }

  function openTab (tab) {
    S.tab[S.scope] = tab
    if (tab === 'items' && !S.items) {
      loadItems(false)
      return
    }
    render()
  }

  function heroForScope () {
    var isHotspot = S.scope === 'hotspot'
    var counts = S.state.counts || {}
    var pills = [
      (isHotspot ? counts.contents : counts.products) + ' ' + (isHotspot ? t('board.contents') : t('board.products')),
      counts.activeSources + ' ' + t('board.activeSources'),
      t('subtitle')
    ]
    var actions = [
      h('button', { class: 'btn primary', disabled: S.busy, onclick: collectNow }, S.busy ? t('common.loading') : t('common.collect')),
      h('button', { class: 'btn', disabled: S.busy, onclick: openImport }, t('items.import')),
      h('button', { class: 'btn ghost', disabled: S.busy, onclick: openImportUrl }, t('items.importUrl'))
    ]
    return hero(isHotspot ? t('hotspot.title') : t('trend.title'), isHotspot ? t('hotspot.desc') : t('trend.desc'), pills, actions)
  }

  function tabContent () {
    var tab = S.tab[S.scope]
    if (tab === 'board') return boardTab()
    if (tab === 'list' && S.scope === 'hotspot') return hotspotListTab()
    if (tab === 'elements' && S.scope === 'trend') return elementsTab()
    if (tab === 'colors' && S.scope === 'trend') return colorsTab()
    if (tab === 'commercial' && S.scope === 'trend') return commercialTab()
    if (tab === 'quadrant' && S.scope === 'trend') return quadrantTab()
    if (tab === 'sources') return sourcesTab()
    if (tab === 'subscriptions') return subscriptionsTab()
    if (tab === 'runs') return runsTab()
    if (tab === 'items') return itemsTab()
    if (tab === 'report') return reportTab()
    return h('div', { class: 'panel' }, t('common.none'))
  }

  function boardTab () {
    var analysis = S.state.analysis || {}
    return S.scope === 'hotspot' ? hotspotBoard(analysis) : trendBoard(analysis)
  }

  function hotspotBoard (analysis) {
    var hotspots = analysis.hotspots || []
    if (!analysis.contents) {
      return h('div', { class: 'panel' },
        h('div', { class: 'empty-state' },
          h('h3', null, t('board.emptyHotspot')),
          h('div', { class: 'toolbar', style: 'justify-content:center;margin-top:16px' },
            h('button', { class: 'btn primary', onclick: function () { openSourceForm(null) } }, t('sources.add')),
            h('button', { class: 'btn', onclick: openImport }, t('items.import')))))
    }
    var stages = (analysis.stageDistribution || []).filter(function (row) { return row.count > 0 })
    var platforms = analysis.platformDistribution || []
    return h('div', null,
      h('div', { class: 'stat-grid' },
        statCard(t('board.contents'), analysis.contents, t('board.window', { days: analysis.days })),
        statCard(t('board.new24h'), analysis.newContent24h),
        statCard(t('board.hotspots'), hotspots.length),
        statCard(t('board.activeSources'), S.state.counts.activeSources)),
      h('div', { class: 'panel' },
        h('h3', null, t('board.stageDist')),
        barList(stages, function (row) { return row.stage }, function (row) { return row.count })),
      h('div', { class: 'panel' },
        h('h3', null, t('board.platformDist')),
        barList(platforms, function (row) { return row.platform }, function (row) { return row.count })),
      h('div', { class: 'panel' },
        h('h3', null, t('board.topHotspots')),
        table([
          { title: t('modal.stage'), render: function (row) { return badge(row.stage, stageTone(row.stage)) } },
          { title: t('sources.name'), render: function (row) { return h('span', { class: 'cell-strong' }, row.name) } },
          { title: t('modal.score'), key: 'hotScore' },
          { title: t('modal.growth'), render: function (row) { return Math.round(row.growthRate * 100) + '%' } },
          { title: t('modal.platforms'), render: function (row) { return row.platforms.map(platformLabel).join('、') } },
          { title: t('board.contents'), key: 'contentCount' },
          { title: t('common.actions'), render: function (row) { return h('button', { class: 'btn small', onclick: function () { openHotspot(row.name) } }, t('report.open')) } }
        ], hotspots.slice(0, 8), t('common.none'))))
  }

  function trendBoard (analysis) {
    var elements = analysis.elements || []
    var colors = analysis.colors || []
    var bands = (analysis.priceBands || []).filter(function (row) { return row.count > 0 })
    if (!analysis.products) {
      return h('div', { class: 'panel' },
        h('div', { class: 'empty-state' },
          h('h3', null, t('board.emptyTrend')),
          h('div', { class: 'toolbar', style: 'justify-content:center;margin-top:16px' },
            h('button', { class: 'btn primary', onclick: function () { openSourceForm(null) } }, t('sources.add')),
            h('button', { class: 'btn', onclick: openImport }, t('items.import')))))
    }
    return h('div', null,
      h('div', { class: 'stat-grid' },
        statCard(t('board.products'), analysis.products, t('board.window', { days: analysis.days })),
        statCard(t('board.avgPrice'), analysis.avgPrice || t('common.none')),
        statCard(t('board.elements'), elements.length),
        statCard(t('board.topColors'), colors.length)),
      h('div', { class: 'panel' },
        h('h3', null, t('board.topElements')),
        barList(elements.slice(0, 10), function (row) { return row.tag }, function (row) { return row.count })),
      h('div', { class: 'panel' },
        h('h3', null, t('board.topColors')),
        colorGrid(colors.slice(0, 8))),
      h('div', { class: 'panel' },
        h('h3', null, t('board.priceBands')),
        priceTable(bands)),
      h('div', { class: 'panel' },
        h('h3', null, t('board.topProducts')),
        productTable((analysis.topProducts || []).slice(0, 10))))
  }

  function colorGrid (colors) {
    if (!colors.length) return h('div', { class: 'muted' }, t('colors.empty'))
    return h('div', { class: 'color-grid' }, colors.map(function (row) {
      return h('div', { class: 'color-card' },
        h('div', { class: 'color-chip', style: 'background:' + row.hex }),
        h('div', { class: 'color-meta' },
          h('strong', null, row.hex),
          row.count + ' · ' + row.share + '% · ' + Math.round(row.growthRate * 100) + '%'))
    }))
  }

  function priceTable (bands) {
    return table([
      { title: t('commercial.band'), key: 'band' },
      { title: t('commercial.count'), key: 'count' },
      { title: t('commercial.share'), render: function (row) { return row.share + '%' } },
      { title: t('commercial.avgPrice'), key: 'avgPrice' },
      { title: t('commercial.avgSales'), key: 'avgSales' },
      { title: t('commercial.newRatio'), render: function (row) { return row.newRatio + '%' } },
      { title: t('commercial.hotScore'), key: 'hotScore' }
    ], bands, t('common.none'))
  }

  function productTable (products) {
    return table([
      { title: t('items.titleField'), render: function (row) { return h('a', { class: 'link cell-strong', href: safeHref(row.url), target: '_blank', rel: 'noreferrer' }, row.title) } },
      { title: t('items.author'), key: 'shop' },
      { title: t('commercial.price'), render: function (row) { return row.price === null ? t('common.none') : row.price } },
      { title: t('commercial.sales'), render: function (row) { return row.sales === null ? t('common.none') : row.sales } },
      { title: t('commercial.reviews'), render: function (row) { return row.reviews === null ? t('common.none') : row.reviews } },
      { title: t('elements.tag'), render: function (row) { return row.elementTags.join('、') } }
    ], products, t('common.none'))
  }

  function hotspotListTab () {
    var hotspots = (S.state.analysis && S.state.analysis.hotspots) || []
    return h('div', { class: 'panel' },
      h('h3', null, t('tab.list')),
      table([
        { title: t('sources.name'), render: function (row) { return h('span', { class: 'cell-strong' }, row.name) } },
        { title: t('modal.stage'), render: function (row) { return badge(row.stage, stageTone(row.stage)) } },
        { title: t('modal.score'), key: 'hotScore' },
        { title: t('modal.growth'), render: function (row) { return Math.round(row.growthRate * 100) + '%' } },
        { title: t('modal.platforms'), render: function (row) { return row.platforms.map(platformLabel).join('、') } },
        { title: t('board.contents'), key: 'contentCount' },
        { title: t('modal.keywords'), render: function (row) { return row.keywords.join('、') } },
        { title: t('common.actions'), render: function (row) { return h('button', { class: 'btn small', onclick: function () { openHotspot(row.name) } }, t('report.open')) } }
      ], hotspots, t('board.emptyHotspot')))
  }

  function openHotspot (name) {
    apiGet('hotspot', { name: name, days: S.days.hotspot }).then(function (hotspot) {
      var body = h('div', null,
        h('div', { class: 'stat-grid' },
          statCard(t('modal.score'), hotspot.hotScore),
          statCard(t('modal.stage'), hotspot.stage),
          statCard(t('modal.growth'), Math.round(hotspot.growthRate * 100) + '%'),
          statCard(t('modal.platforms'), hotspot.platforms.map(platformLabel).join('、'))),
        h('div', { class: 'panel' },
          h('h3', null, t('modal.keywords')),
          h('div', null, hotspot.keywords.map(function (keyword) { return h('span', { class: 'pill', style: 'margin:0 6px 6px 0;display:inline-block' }, keyword) }))),
        h('div', { class: 'panel' },
          h('h3', null, t('modal.members')),
          table([
            { title: t('items.titleField'), render: function (row) { return h('a', { class: 'link', href: safeHref(row.url), target: '_blank', rel: 'noreferrer' }, row.title) } },
            { title: t('items.author'), key: 'author' },
            { title: t('items.platform'), render: function (row) { return platformLabel(row.platform) } },
            { title: t('items.metrics'), render: function (row) { return row.likes + ' / ' + row.comments + ' / ' + row.shares + ' / ' + row.views } },
            { title: t('items.time'), render: function (row) { return formatTime(row.publishedAt) } }
          ], hotspot.members, t('common.none'))))
      showModal(t('modal.hotspot') + ' · ' + hotspot.name, body, [], true)
    }).catch(reportError)
  }

  function elementsTab () {
    var elements = (S.state.analysis && S.state.analysis.elements) || []
    return h('div', { class: 'panel' },
      h('h3', null, t('tab.elements')),
      barList(elements.slice(0, 20), function (row) { return row.tag }, function (row) { return row.count }),
      h('div', { style: 'height:14px' }),
      table([
        { title: t('elements.tag'), render: function (row) { return h('span', { class: 'cell-strong' }, row.tag) } },
        { title: t('elements.count'), key: 'count' },
        { title: t('elements.growth'), render: function (row) { return Math.round(row.growthRate * 100) + '%' } }
      ], elements, t('elements.empty')))
  }

  function colorsTab () {
    var colors = (S.state.analysis && S.state.analysis.colors) || []
    return h('div', { class: 'panel' },
      h('h3', null, t('tab.colors')),
      colorGrid(colors),
      h('div', { style: 'height:14px' }),
      table([
        { title: t('colors.hex'), render: function (row) { return h('span', { class: 'cell-strong' }, row.hex) } },
        { title: t('elements.count'), key: 'count' },
        { title: t('colors.share'), render: function (row) { return row.share + '%' } },
        { title: t('colors.growth'), render: function (row) { return Math.round(row.growthRate * 100) + '%' } }
      ], colors, t('colors.empty')))
  }

  function commercialTab () {
    var analysis = S.state.analysis || {}
    var bands = (analysis.priceBands || []).filter(function (row) { return row.count > 0 })
    return h('div', null,
      h('div', { class: 'panel' }, h('h3', null, t('commercial.band')), priceTable(bands)),
      h('div', { class: 'panel' }, h('h3', null, t('commercial.topProducts')), productTable((analysis.topProducts || []).slice(0, 10))))
  }

  function quadrantTab () {
    var points = (S.state.analysis && S.state.analysis.quadrant) || []
    return h('div', { class: 'panel' },
      h('h3', null, t('tab.quadrant')),
      h('div', { class: 'notice' }, t('quadrant.hint')),
      points.length ? quadrantSvg(points) : h('div', { class: 'muted' }, t('quadrant.empty')))
  }

  function quadrantSvg (points) {
    var width = 680
    var height = 360
    var pad = 52
    var maxX = Math.max.apply(null, points.map(function (point) { return point.interaction }).concat([1]))
    var maxY = Math.max.apply(null, points.map(function (point) { return point.commercial }).concat([1]))
    var svg = svgEl('svg', { class: 'quad-svg', viewBox: '0 0 ' + width + ' ' + height, role: 'img' })
    svg.appendChild(svgEl('line', { x1: pad, y1: height - pad, x2: width - pad, y2: height - pad, stroke: '#2a3f3a', 'stroke-width': 1 }))
    svg.appendChild(svgEl('line', { x1: pad, y1: height - pad, x2: pad, y2: pad, stroke: '#2a3f3a', 'stroke-width': 1 }))
    svg.appendChild(svgEl('line', { x1: width / 2, y1: pad, x2: width / 2, y2: height - pad, stroke: '#1a2724', 'stroke-dasharray': '4 5' }))
    svg.appendChild(svgEl('line', { x1: pad, y1: height / 2, x2: width - pad, y2: height / 2, stroke: '#1a2724', 'stroke-dasharray': '4 5' }))
    svg.appendChild(svgEl('text', { x: width - pad, y: height - pad + 22, class: 'quad-label', 'text-anchor': 'end' }, t('quadrant.x')))
    svg.appendChild(svgEl('text', { x: pad - 30, y: pad - 14, class: 'quad-label' }, t('quadrant.y')))
    points.forEach(function (point) {
      var x = pad + (point.interaction / maxX) * (width - pad * 2)
      var y = height - pad - (point.commercial / maxY) * (height - pad * 2)
      var circle = svgEl('circle', { cx: x, cy: y, r: 5, class: 'quad-point' })
      circle.appendChild(svgEl('title', {}, point.concept + ' · 内容 ' + point.interaction + ' / 商业 ' + point.commercial))
      svg.appendChild(circle)
      svg.appendChild(svgEl('text', { x: x + 7, y: y + 3, class: 'quad-text' }, point.concept.slice(0, 10)))
    })
    return h('div', { class: 'quad-wrap' }, svg)
  }

  function options (items, selected, labelOf, valueOf) {
    return items.map(function (item) {
      var value = valueOf ? valueOf(item) : item
      var label = labelOf ? labelOf(item) : item
      return h('option', { value: value, selected: String(selected) === String(value) }, label)
    })
  }

  function latestRunBySource () {
    var map = {}
    ;(S.state.runs || []).forEach(function (run) {
      if (run.sourceId > 0 && !map[run.sourceId]) map[run.sourceId] = run
    })
    return map
  }

  function sourcesTab () {
    var sources = S.state.sources || []
    var lastRuns = latestRunBySource()
    return h('div', { class: 'panel' },
      h('div', { class: 'toolbar' },
        h('h3', { style: 'margin:0' }, t('sources.title')),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: function () { openSourceForm(null) } }, t('sources.add'))),
      table([
        { title: t('sources.name'), render: function (row) { return h('div', null, h('div', { class: 'cell-strong' }, row.name), statusBadge(row.status)) } },
        { title: t('sources.kind'), render: function (row) { return kindLabel(row.kind) + ' · ' + purposeLabel(row.purpose) } },
        { title: t('sources.platform'), render: function (row) { return platformLabel(row.platform) + ' · ' + pageObjectLabel(row.pageObject) } },
        { title: t('sources.keyword') + ' / URL', render: function (row) { return h('div', { class: 'cell-wrap' }, row.keyword || t('common.none'), h('div', { class: 'muted' }, row.urlTemplate || row.siteUrl || t('sources.noUrl'))) } },
        { title: t('sources.lastRun'), render: function (row) {
          var run = lastRuns[row.id]
          if (!run) return t('common.none')
          return h('div', null, runBadge(run.status), h('div', { class: 'muted' }, formatTime(run.startedAt) + ' · +' + run.inserted))
        } },
        { title: t('common.actions'), class: 'actions-cell', render: function (row) {
          return [
            h('button', { class: 'btn small', disabled: S.busy, onclick: function () { collectSource(row.id) } }, t('common.collect')),
            h('button', { class: 'btn small', onclick: function () { openSourceForm(row) } }, t('common.edit')),
            h('button', { class: 'btn small', onclick: function () { toggleSource(row) } }, row.status === 'active' ? t('common.paused') : t('common.enabled')),
            h('button', { class: 'btn small danger', onclick: function () { removeSource(row) } }, t('common.delete'))
          ]
        } }
      ], sources, t('sources.empty')))
  }

  function toggleSource (row) {
    var payload = Object.assign({}, row, { status: row.status === 'active' ? 'paused' : 'active' })
    api('source/save', payload).then(function () {
      toast(t('msg.updated'), 'ok')
      return loadState(true)
    }).catch(reportError)
  }

  function removeSource (row) {
    if (!window.confirm(t('sources.deleteConfirm', { name: row.name }))) return
    api('source/remove', { scope: S.scope, id: row.id }).then(function () {
      toast(t('msg.deleted'), 'ok')
      S.items = null
      return loadState(true)
    }).catch(reportError)
  }

  function collectSource (sourceId) {
    if (S.busy) return
    S.busy = true
    render()
    toast(t('msg.collectStarted'))
    api('collect', { scope: S.scope, sourceId: sourceId }).then(function (result) {
      toast(t('msg.collectDone', { inserted: result.inserted, failed: result.failed }), result.failed ? 'error' : 'ok')
      S.items = null
      return loadState(true)
    }).catch(reportError).then(function () {
      S.busy = false
      render()
    })
  }

  function defaultKind (scope) {
    return scope === 'hotspot' ? 'platformSearch' : 'ecomList'
  }

  function defaultPurpose (kind, scope) {
    if (kind === 'ecomList' || kind === 'shopPage') return 'trend-element'
    if (kind === 'customSite') return scope === 'trend' ? 'trend-element' : 'hotspot'
    return 'hotspot'
  }

  function defaultPlatform (kind) {
    if (kind === 'customSite') return 'custom'
    if (kind === 'ecomList' || kind === 'shopPage') return 'taobao'
    return 'xiaohongshu'
  }

  function defaultPageObject (kind) {
    return kind === 'topic' ? 'topic' : kind === 'creator' ? 'creator' : kind === 'ecomList' ? 'list' : kind === 'shopPage' ? 'shop' : kind === 'customSite' ? 'custom' : 'search'
  }

  function platformOptions (kind) {
    var meta = S.state.meta
    if (kind === 'customSite') return [{ key: 'custom', label: platformLabel('custom') }]
    if (kind === 'ecomList' || kind === 'shopPage') {
      return meta.ecomPlatforms.map(function (key) { return { key: key, label: platformLabel(key) } })
    }
    return meta.socialPlatforms.map(function (key) { return { key: key, label: platformLabel(key) } })
  }

  function openSourceForm (existing) {
    var kind = existing ? existing.kind : defaultKind(S.scope)
    var draft = {
      id: existing ? existing.id : 0,
      scope: S.scope,
      name: existing ? existing.name : '',
      kind: kind,
      purpose: existing ? existing.purpose : defaultPurpose(kind, S.scope),
      platform: existing ? existing.platform : defaultPlatform(kind),
      keyword: existing ? existing.keyword : '',
      urlTemplate: existing ? existing.urlTemplate : '',
      siteUrl: existing ? existing.siteUrl : '',
      pageObject: existing ? existing.pageObject : defaultPageObject(kind),
      loginRequired: existing ? existing.loginRequired : false,
      note: existing ? existing.note : '',
      status: existing ? existing.status : 'active'
    }
    var container = h('div', { class: 'form-grid' })
    var modal = null
    function sync () {
      ;['name', 'keyword', 'urlTemplate', 'siteUrl', 'note'].forEach(function (key) {
        var input = document.getElementById('src-' + key)
        if (input) draft[key] = input.value
      })
    }
    function build () {
      sync()
      clear(container)
      var purposeList = (S.state.meta.purposes || []).filter(function (item) {
        return S.scope === 'hotspot' ? item.key === 'hotspot' : item.key !== 'hotspot'
      })
      var platforms = platformOptions(draft.kind)
      var pageObjects = S.state.meta.pageObjects || []
      append(container, [
        h('div', { class: 'field' }, h('label', null, t('sources.name')), h('input', { id: 'src-name', value: draft.name, placeholder: t('sources.name') })),
        h('div', { class: 'field' }, h('label', null, t('sources.kind')), h('select', { id: 'src-kind', onchange: function (event) {
          draft.kind = event.target.value
          draft.purpose = defaultPurpose(draft.kind, S.scope)
          draft.platform = defaultPlatform(draft.kind)
          draft.pageObject = defaultPageObject(draft.kind)
          build()
        } }, options((S.state.kinds || []).map(function (item) { return item.key }), draft.kind, kindLabel))),
        h('div', { class: 'field' }, h('label', null, t('sources.purpose')), h('select', { id: 'src-purpose' },
          options(purposeList, draft.purpose, function (item) { return item.label }, function (item) { return item.key }))),
        h('div', { class: 'field' }, h('label', null, t('sources.platform')), h('select', { id: 'src-platform' },
          options(platforms, draft.platform, function (item) { return item.label }, function (item) { return item.key }))),
        h('div', { class: 'field' }, h('label', null, t('sources.keyword')), h('input', { id: 'src-keyword', value: draft.keyword, placeholder: '护肤' })),
        h('div', { class: 'field' }, h('label', null, t('sources.urlTemplate')), h('input', { id: 'src-urlTemplate', value: draft.urlTemplate, placeholder: 'https://example.com/search?q={keyword}' })),
        h('div', { class: 'field' }, h('label', null, t('sources.siteUrl')), h('input', { id: 'src-siteUrl', value: draft.siteUrl, placeholder: 'https://example.com/list' })),
        h('div', { class: 'field' }, h('label', null, t('sources.pageObject')), h('select', { id: 'src-pageObject' },
          options(pageObjects, draft.pageObject, pageObjectLabel))),
        h('div', { class: 'field' }, h('label', null, t('sources.status')), h('select', { id: 'src-status' },
          options(['active', 'paused'], draft.status, function (key) { return key === 'active' ? t('common.enabled') : t('common.paused') }))),
        h('div', { class: 'field' }, h('label', null, t('sources.loginRequired')),
          h('div', { class: 'check' }, h('input', { id: 'src-loginRequired', type: 'checkbox', checked: draft.loginRequired }))),
        h('div', { class: 'field full' }, h('label', null, t('sources.note')), h('textarea', { id: 'src-note' }, draft.note)),
        h('div', { class: 'field full' }, h('div', { class: 'hint' }, t('sources.empty')))
      ])
    }
    build()
    var actions = [
      { label: t('common.cancel') },
      { label: t('common.save'), kind: 'primary', onClick: function (close) {
        sync()
        var payload = {
          id: draft.id,
          scope: S.scope,
          name: document.getElementById('src-name').value,
          kind: document.getElementById('src-kind').value,
          purpose: document.getElementById('src-purpose').value,
          platform: document.getElementById('src-platform').value,
          keyword: document.getElementById('src-keyword').value,
          urlTemplate: document.getElementById('src-urlTemplate').value,
          siteUrl: document.getElementById('src-siteUrl').value,
          pageObject: document.getElementById('src-pageObject').value,
          loginRequired: document.getElementById('src-loginRequired').checked,
          status: document.getElementById('src-status').value,
          note: document.getElementById('src-note').value
        }
        api('source/save', payload).then(function () {
          toast(existing ? t('msg.updated') : t('msg.created'), 'ok')
          close()
          return loadState(true)
        }).catch(reportError)
      } }
    ]
    modal = showModal(existing ? t('common.edit') : t('sources.add'), container, actions)
    return modal
  }

  function subscriptionsTab () {
    var subscriptions = S.state.subscriptions || []
    var sourceNames = {}
    ;(S.state.sources || []).forEach(function (source) { sourceNames[source.id] = source.name })
    return h('div', { class: 'panel' },
      h('div', { class: 'toolbar' },
        h('h3', { style: 'margin:0' }, t('subscriptions.title')),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: function () { openSubscriptionForm(null) } }, t('subscriptions.add'))),
      table([
        { title: t('subscriptions.name'), render: function (row) { return h('div', null, h('div', { class: 'cell-strong' }, row.name), statusBadge(row.status)) } },
        { title: t('subscriptions.purpose'), render: function (row) { return purposeLabel(row.purpose) } },
        { title: t('subscriptions.sources'), render: function (row) { return row.sourceIds.map(function (id) { return sourceNames[id] || ('#' + id) }).join('、') } },
        { title: t('subscriptions.frequency'), render: function (row) { var list = S.state.meta.frequencies || []; var found = list.filter(function (item) { return item.key === row.frequency })[0]; return found ? found.label : row.frequency } },
        { title: t('subscriptions.lastRun'), render: function (row) { return formatTime(row.lastRunAt) } },
        { title: t('subscriptions.nextRun'), render: function (row) { return nextRunLabel(row) } },
        { title: t('common.actions'), class: 'actions-cell', render: function (row) {
          return [
            h('button', { class: 'btn small', disabled: S.busy, onclick: function () { collectSubscription(row.id) } }, t('common.collect')),
            h('button', { class: 'btn small', onclick: function () { toggleSubscription(row) } }, row.status === 'active' ? t('common.paused') : t('common.enabled')),
            h('button', { class: 'btn small', onclick: function () { openSubscriptionForm(row) } }, t('common.edit')),
            h('button', { class: 'btn small danger', onclick: function () { removeSubscription(row) } }, t('common.delete'))
          ]
        } }
      ], subscriptions, t('subscriptions.empty')))
  }

  function collectSubscription (id) {
    if (S.busy) return
    S.busy = true
    render()
    toast(t('msg.collectStarted'))
    api('collect', { scope: S.scope, subscriptionId: id }).then(function (result) {
      toast(t('msg.collectDone', { inserted: result.inserted, failed: result.failed }), result.failed ? 'error' : 'ok')
      S.items = null
      return loadState(true)
    }).catch(reportError).then(function () {
      S.busy = false
      render()
    })
  }

  function nextRunLabel (row) {
    if (row.frequency === 'manual' || row.status !== 'active') return t('common.none')
    var last = Date.parse(row.lastRunAt || '')
    if (!Number.isFinite(last)) return t('subscriptions.pending')
    var interval = row.frequency === 'daily' ? 86_400_000 : 7 * 86_400_000
    var next = last + interval
    return next <= Date.now() ? t('subscriptions.pending') : formatTime(new Date(next).toISOString())
  }

  function toggleSubscription (row) {
    api('subscription/toggle', { scope: S.scope, id: row.id, enabled: row.status !== 'active' }).then(function () {
      toast(t('msg.updated'), 'ok')
      return loadState(true)
    }).catch(reportError)
  }

  function removeSubscription (row) {
    if (!window.confirm(t('subscriptions.deleteConfirm', { name: row.name }))) return
    api('subscription/remove', { scope: S.scope, id: row.id }).then(function () {
      toast(t('msg.deleted'), 'ok')
      return loadState(true)
    }).catch(reportError)
  }

  function openSubscriptionForm (existing) {
    var sources = S.state.sources || []
    var purposeList = (S.state.meta.purposes || []).filter(function (item) {
      return S.scope === 'hotspot' ? item.key === 'hotspot' : item.key !== 'hotspot'
    })
    var initialPurpose = existing ? existing.purpose : (purposeList[0] && purposeList[0].key)
    var selected = existing
      ? existing.sourceIds.slice()
      : sources.filter(function (source) { return source.purpose === initialPurpose || source.kind === 'customSite' }).map(function (source) { return source.id })
    var body = h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', null, t('subscriptions.name')),
        h('input', { id: 'sub-name', value: existing ? existing.name : '', placeholder: t('subscriptions.name') })),
      h('div', { class: 'field' }, h('label', null, t('subscriptions.purpose')),
        h('select', { id: 'sub-purpose' }, options(purposeList, existing ? existing.purpose : purposeList[0] && purposeList[0].key, function (item) { return item.label }, function (item) { return item.key }))),
      h('div', { class: 'field' }, h('label', null, t('subscriptions.frequency')),
        h('select', { id: 'sub-frequency' }, options((S.state.meta.frequencies || []).map(function (item) { return item.key }), existing ? existing.frequency : 'manual', function (key) {
          var found = (S.state.meta.frequencies || []).filter(function (item) { return item.key === key })[0]
          return found ? found.label : key
        }))),
      h('div', { class: 'field' }, h('label', null, t('sources.status')),
        h('select', { id: 'sub-status' }, options(['active', 'paused'], existing ? existing.status : 'active', function (key) { return key === 'active' ? t('common.enabled') : t('common.paused') }))),
      h('div', { class: 'field full' }, h('label', null, t('subscriptions.sources')),
        sources.length ? h('div', { class: 'check-list' }, sources.map(function (source) {
          var checked = selected.indexOf(source.id) >= 0
          return h('label', null,
            h('input', { type: 'checkbox', value: String(source.id), checked: checked, onchange: function (event) {
              if (event.target.checked) { if (selected.indexOf(source.id) < 0) selected.push(source.id) } else { selected = selected.filter(function (id) { return id !== source.id }) }
            } }),
            source.name + ' · ' + kindLabel(source.kind) + ' · ' + purposeLabel(source.purpose))
        })) : h('div', { class: 'notice warn' }, t('sources.empty'))))
    var actions = [
      { label: t('common.cancel') },
      { label: t('common.save'), kind: 'primary', onClick: function (close) {
        api('subscription/save', {
          id: existing ? existing.id : 0,
          scope: S.scope,
          name: document.getElementById('sub-name').value,
          purpose: document.getElementById('sub-purpose').value,
          frequency: document.getElementById('sub-frequency').value,
          status: document.getElementById('sub-status').value,
          sourceIds: selected
        }).then(function () {
          toast(existing ? t('msg.updated') : t('msg.created'), 'ok')
          close()
          return loadState(true)
        }).catch(reportError)
      } }
    ]
    showModal(existing ? t('common.edit') : t('subscriptions.add'), body, actions)
  }

  function runsTab () {
    var runs = S.state.runs || []
    var sourceNames = {}
    ;(S.state.sources || []).forEach(function (source) { sourceNames[source.id] = source.name })
    return h('div', { class: 'panel' },
      h('h3', null, t('runs.title')),
      table([
        { title: t('runs.time'), render: function (row) { return formatTime(row.startedAt) } },
        { title: t('runs.source'), render: function (row) { return row.sourceId > 0 ? (sourceNames[row.sourceId] || ('#' + row.sourceId)) : t('items.import') } },
        { title: t('runs.mode'), render: function (row) { return modeLabel(row.mode) } },
        { title: t('runs.status'), render: function (row) { return runBadge(row.status) } },
        { title: t('runs.items'), key: 'itemCount' },
        { title: t('runs.inserted'), key: 'inserted' },
        { title: t('runs.skipped'), key: 'skipped' },
        { title: t('runs.error'), render: function (row) { return row.error ? h('div', { class: 'excerpt' }, row.error) : t('common.none') } }
      ], runs, t('runs.empty')))
  }

  function itemsTab () {
    var sources = S.state.sources || []
    var data = S.items
    var rows = data && data.items ? data.items : []
    var toolbar = h('div', { class: 'toolbar' },
      h('input', {
        id: 'items-search',
        value: S.itemQuery,
        placeholder: t('items.searchPlaceholder'),
        style: 'min-width:260px;flex:1;border:1px solid var(--in-border);background:var(--in-field);border-radius:10px;padding:7px 10px',
        onkeydown: function (event) { if (event.key === 'Enter') applyItemFilters() }
      }),
      h('select', {
        id: 'items-source',
        style: 'border:1px solid var(--in-border);background:var(--in-field);border-radius:10px;padding:7px 10px',
        onchange: function (event) { S.itemSource = event.target.value; loadItems(false) }
      }, h('option', { value: '' }, t('common.all')), sources.map(function (source) {
        return h('option', { value: String(source.id), selected: String(S.itemSource) === String(source.id) }, source.name)
      })),
      h('button', { class: 'btn', onclick: applyItemFilters }, t('common.search')),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: openImport }, t('items.import')),
      h('button', { class: 'btn', onclick: openImportUrl }, t('items.importUrl')),
      h('a', { class: 'btn', href: '/api/insight/export?scope=' + S.scope + '&format=csv', target: '_blank', rel: 'noreferrer' }, t('items.exportCsv')),
      h('a', { class: 'btn', href: '/api/insight/export?scope=' + S.scope + '&format=json', target: '_blank', rel: 'noreferrer' }, t('items.exportJson')))
    var columns = S.scope === 'hotspot'
      ? [
          { title: t('items.titleField'), render: function (row) { return h('a', { class: 'link cell-strong', href: safeHref(row.url), target: '_blank', rel: 'noreferrer' }, row.title) } },
          { title: t('items.platform'), render: function (row) { return platformLabel(row.platform) } },
          { title: t('items.author'), key: 'author' },
          { title: t('items.metrics'), render: function (row) { return row.likes + ' / ' + row.comments + ' / ' + row.shares + ' / ' + row.views } },
          { title: t('modal.keywords'), render: function (row) { return row.keywords.join('、') } },
          { title: t('items.time'), render: function (row) { return h('div', null, h('div', null, formatTime(row.publishedAt)), h('div', { class: 'muted' }, formatTime(row.collectedAt))) } },
          { title: t('items.source'), key: 'sourceName' }
        ]
      : [
          { title: t('items.titleField'), render: function (row) { return h('a', { class: 'link cell-strong', href: safeHref(row.url), target: '_blank', rel: 'noreferrer' }, row.title) } },
          { title: t('items.author'), key: 'shop' },
          { title: t('commercial.price'), render: function (row) { return row.price === null ? t('common.none') : row.price } },
          { title: t('commercial.sales') + ' / ' + t('commercial.reviews'), render: function (row) { return (row.sales === null ? t('common.none') : row.sales) + ' / ' + (row.reviews === null ? t('common.none') : row.reviews) } },
          { title: t('elements.tag'), render: function (row) { return row.elementTags.join('、') } },
          { title: t('colors.hex'), render: function (row) { return row.colors.join('、') } },
          { title: t('items.time'), render: function (row) { return h('div', null, h('div', null, formatTime(row.listedAt)), h('div', { class: 'muted' }, formatTime(row.collectedAt))) } },
          { title: t('items.source'), key: 'sourceName' }
        ]
    return h('div', { class: 'panel' },
      h('h3', null, t('items.title')),
      toolbar,
      data ? h('div', { class: 'muted', style: 'margin-bottom:10px' }, t('items.total', { total: data.total })) : h('div', { class: 'muted' }, t('common.loading')),
      data ? table(columns, rows, t('items.empty')) : null)
  }

  function applyItemFilters () {
    var search = document.getElementById('items-search')
    var source = document.getElementById('items-source')
    if (search) S.itemQuery = search.value
    if (source) S.itemSource = source.value
    loadItems(false)
  }

  function openImport () {
    var sources = S.state.sources || []
    var purposeList = (S.state.meta.purposes || []).filter(function (item) {
      return S.scope === 'hotspot' ? item.key === 'hotspot' : item.key !== 'hotspot'
    })
    var body = h('div', { class: 'form-grid' },
      h('div', { class: 'field full' }, h('label', null, t('import.content')),
        h('textarea', { id: 'imp-content', placeholder: t('import.placeholder'), style: 'min-height:220px' })),
      h('div', { class: 'field' }, h('label', null, t('import.format')),
        h('select', { id: 'imp-format' }, options(['auto', 'csv', 'json'], 'auto'))),
      h('div', { class: 'field' }, h('label', null, t('import.source')),
        h('select', { id: 'imp-source' }, h('option', { value: '0' }, t('items.import')), sources.map(function (source) {
          return h('option', { value: String(source.id) }, source.name + ' · ' + purposeLabel(source.purpose))
        }))),
      h('div', { class: 'field full' }, h('label', null, t('sources.purpose')),
        h('select', { id: 'imp-purpose' }, options(purposeList, purposeList[0] && purposeList[0].key, function (item) { return item.label }, function (item) { return item.key }))))
    var actions = [
      { label: t('common.cancel') },
      { label: t('items.import'), kind: 'primary', onClick: function (close) {
        var content = document.getElementById('imp-content').value
        if (!content.trim()) { toast(t('common.error'), 'error'); return }
        api('import', {
          scope: S.scope,
          content: content,
          format: document.getElementById('imp-format').value,
          sourceId: Number(document.getElementById('imp-source').value) || 0,
          purpose: document.getElementById('imp-purpose').value
        }).then(function (run) {
          toast(t('msg.importDone', { inserted: run.inserted, skipped: run.skipped }), 'ok')
          close()
          S.items = null
          return loadState(true)
        }).catch(reportError)
      } }
    ]
    showModal(t('import.title'), body, actions, true)
  }

  function openImportUrl () {
    var sources = S.state.sources || []
    var purposeList = (S.state.meta.purposes || []).filter(function (item) {
      return S.scope === 'hotspot' ? item.key === 'hotspot' : item.key !== 'hotspot'
    })
    var body = h('div', { class: 'form-grid' },
      h('div', { class: 'field full' }, h('label', null, t('items.url')),
        h('input', { id: 'imp-url', placeholder: t('import.urlPlaceholder') })),
      h('div', { class: 'field' }, h('label', null, t('import.source')),
        h('select', { id: 'imp-url-source' }, h('option', { value: '0' }, t('items.import')), sources.map(function (source) {
          return h('option', { value: String(source.id) }, source.name + ' · ' + purposeLabel(source.purpose))
        }))),
      h('div', { class: 'field' }, h('label', null, t('sources.purpose')),
        h('select', { id: 'imp-url-purpose' }, options(purposeList, purposeList[0] && purposeList[0].key, function (item) { return item.label }, function (item) { return item.key }))),
      h('div', { class: 'field full' }, h('div', { class: 'hint' }, t('import.urlHint'))))
    var actions = [
      { label: t('common.cancel') },
      { label: t('items.importUrl'), kind: 'primary', onClick: function (close) {
        var url = document.getElementById('imp-url').value.trim()
        if (!url) { toast(t('common.error'), 'error'); return }
        api('import-url', {
          scope: S.scope,
          url: url,
          sourceId: Number(document.getElementById('imp-url-source').value) || 0,
          purpose: document.getElementById('imp-url-purpose').value
        }).then(function (run) {
          toast(run.status === 'FAILED' ? (run.error || t('common.error')) : t('msg.urlImportDone', { inserted: run.inserted }), run.status === 'FAILED' ? 'error' : 'ok')
          close()
          S.items = null
          return loadState(true)
        }).catch(reportError)
      } }
    ]
    showModal(t('import.urlTitle'), body, actions)
  }

  function collectNow () {
    if (S.busy) return
    S.busy = true
    render()
    toast(t('msg.collectStarted'))
    api('collect', { scope: S.scope }).then(function (result) {
      toast(t('msg.collectDone', { inserted: result.inserted, failed: result.failed }), result.failed ? 'error' : 'ok')
      S.items = null
      return loadState(true)
    }).catch(reportError).then(function () {
      S.busy = false
      render()
    })
  }

  function reportTab () {
    var reports = S.state.reports || []
    var dayOptions = S.scope === 'hotspot' ? [1, 7, 30] : [7, 30, 90]
    return h('div', { class: 'panel' },
      h('div', { class: 'toolbar' },
        h('h3', { style: 'margin:0' }, t('tab.report')),
        h('span', { class: 'spacer' }),
        h('select', { id: 'report-days', style: 'border:1px solid var(--in-border);background:var(--in-field);border-radius:10px;padding:7px 10px' },
          dayOptions.map(function (days) { return h('option', { value: String(days), selected: days === S.days[S.scope] }, t('report.days') + ' · ' + days + (S.locale === 'en' ? 'd' : '天')) })),
        h('button', { class: 'btn primary', disabled: S.busy, onclick: generateReport }, t('report.generate'))),
      h('div', { class: 'notice' }, t('report.empty')),
      table([
        { title: t('report.title'), render: function (row) { return h('span', { class: 'cell-strong' }, row.title) } },
        { title: t('report.period'), render: function (row) { return row.periodDays + (S.locale === 'en' ? 'd' : '天') } },
        { title: t('report.model'), render: function (row) { return row.model === 'rules' ? badge(t('common.rules'), 'orange') : badge(t('common.host'), 'green') } },
        { title: t('report.createdAt'), render: function (row) { return formatTime(row.createdAt) } },
        { title: t('common.actions'), render: function (row) { return h('button', { class: 'btn small', onclick: function () { openReport(row.id) } }, t('report.open')) } }
      ], reports, t('report.empty')))
  }

  function generateReport () {
    if (S.busy) return
    var daysSelect = document.getElementById('report-days')
    var days = daysSelect ? Number(daysSelect.value) : S.days[S.scope]
    S.busy = true
    render()
    toast(t('report.generating'))
    api('report/generate', { scope: S.scope, days: days }).then(function (report) {
      toast(t('msg.reportDone'), 'ok')
      return loadState(true).then(function () { openReport(report.id) })
    }).catch(reportError).then(function () {
      S.busy = false
      render()
    })
  }

  function openReport (id) {
    apiGet('report', { id: id }).then(function (report) {
      var pre = h('pre', { class: 'report' }, report.content)
      var body = h('div', null,
        h('div', { class: 'toolbar' },
          badge(report.model === 'rules' ? t('common.rules') : t('common.host'), report.model === 'rules' ? 'orange' : 'green'),
          h('span', { class: 'muted' }, formatTime(report.createdAt)),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn small', onclick: function () {
            navigator.clipboard.writeText(report.content).then(function () { toast(t('common.copied'), 'ok') }).catch(reportError)
          } }, t('common.copy')),
          h('button', { class: 'btn small', onclick: function () { downloadReport(report) } }, t('report.downloadMd'))),
        pre)
      showModal(report.title, body, [], true)
    }).catch(reportError)
  }

  function downloadReport (report) {
    var blob = new Blob([report.content], { type: 'text/markdown;charset=utf-8' })
    var url = URL.createObjectURL(blob)
    var link = h('a', { href: url, download: 'insight-' + report.scope + '-' + report.id + '.md' })
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
  }

  function settingsPage () {
    if (S.loading || !S.state) {
      return h('div', { class: 'page' }, h('div', { class: 'panel' }, S.error || t('common.loading')))
    }
    var settings = S.state.settings || {}
    var meta = S.state.meta || {}
    var catalog = S.state.modelCatalog || { providers: [], defaultSelection: null }
    var providers = catalog.providers || []
    var selection = settings.parserSelection || catalog.defaultSelection || { provider: '', model: '' }
    var providerIds = providers.map(function (provider) { return provider.id })
    var selectedProvider = providers.filter(function (provider) { return provider.id === selection.provider })[0]
    var models = selectedProvider ? selectedProvider.models : []
    var modelPanel = h('div', { class: 'panel' },
      h('h3', null, t('settings.model')),
      h('div', { class: 'notice' }, t('settings.modelHint')),
      providers.length ? null : h('div', { class: 'notice warn' }, t('settings.noModels')),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', null, t('settings.provider')),
          h('select', { id: 'set-provider', onchange: function (event) {
            var provider = providers.filter(function (item) { return item.id === event.target.value })[0]
            var modelSelect = document.getElementById('set-model')
            if (!modelSelect) return
            clear(modelSelect)
            modelSelect.appendChild(h('option', { value: '' }, t('common.none')))
            ;(provider ? provider.models : []).forEach(function (model) {
              modelSelect.appendChild(h('option', { value: model.id }, model.name))
            })
          } }, h('option', { value: '' }, t('common.none')), providers.map(function (provider) {
            return h('option', { value: provider.id, selected: provider.id === selection.provider }, provider.name)
          }))),
        h('div', { class: 'field' }, h('label', null, t('settings.modelName')),
          h('select', { id: 'set-model' }, h('option', { value: '' }, t('common.none')), models.map(function (model) {
            return h('option', { value: model.id, selected: model.id === selection.model }, model.name)
          }))),
        h('div', { class: 'field full' },
          h('button', { class: 'btn primary', onclick: saveSettings }, t('common.save')))))
    var collectionPanel = h('div', { class: 'panel' },
      h('h3', null, t('settings.collection')),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', null, t('settings.collectionEnabled')),
          h('div', { class: 'check' }, h('input', { id: 'set-collection', type: 'checkbox', checked: settings.collectionEnabled !== false }))),
        h('div', { class: 'field' }, h('label', null, t('settings.autoCollect')),
          h('div', { class: 'check' }, h('input', { id: 'set-auto', type: 'checkbox', checked: settings.autoCollectEnabled !== false }))),
        h('div', { class: 'field' }, h('label', null, t('settings.maxItems')),
          h('input', { id: 'set-max', type: 'number', min: '1', max: String((meta.limits && meta.limits.maxItemsPerRunLimit) || 50), value: String(settings.maxItemsPerRun || 10) })),
        h('div', { class: 'field' }, h('button', { class: 'btn primary', onclick: saveSettings }, t('common.save')))))
    var dataPanel = h('div', { class: 'panel' },
      h('h3', null, t('settings.dataDir')),
      h('div', { class: 'kv' },
        h('div', { class: 'k' }, t('settings.dataDir')), h('div', { class: 'v' }, meta.dataDir || t('common.none')),
        h('div', { class: 'k' }, 'store.json'), h('div', { class: 'v' }, meta.storeFile || t('common.none')),
        h('div', { class: 'k' }, t('settings.version')), h('div', { class: 'v' }, '0.1.0')))
    var agentPanel = h('div', { class: 'panel' },
      h('h3', null, t('settings.agent')),
      h('div', { class: 'notice' }, t('settings.agentHint')),
      h('div', { class: 'muted' }, 'insight_overview · insight_list_sources · insight_save_source · insight_remove_source · insight_list_subscriptions · insight_save_subscription · insight_remove_subscription · insight_list_runs · insight_collect · insight_import_items · insight_import_url · insight_list_hotspots · insight_get_hotspot · insight_search_contents · insight_trend_metrics · insight_generate_report'),
      h('div', { style: 'height:10px' }),
      h('div', null, badge('awbotdsh-insight', 'sky')))
    return h('div', { class: 'page' },
      h('div', { class: 'settings-grid' }, modelPanel, collectionPanel),
      h('div', { class: 'settings-grid' }, dataPanel, agentPanel))
  }

  function saveSettings () {
    var provider = document.getElementById('set-provider').value
    var model = document.getElementById('set-model').value
    var payload = {
      parserSelection: provider && model ? { provider: provider, model: model } : null,
      collectionEnabled: document.getElementById('set-collection').checked,
      autoCollectEnabled: document.getElementById('set-auto').checked,
      maxItemsPerRun: Number(document.getElementById('set-max').value) || 10
    }
    api('settings', payload).then(function () {
      toast(t('msg.saved'), 'ok')
      return loadState(true)
    }).catch(reportError)
  }

  // __APPEND_END__

  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin) return
    var data = event.data
    if (!data || typeof data !== 'object') return
    if (data.type === 'awbotdsh-insight:locale') {
      S.locale = data.locale === 'en' ? 'en' : 'zh'
      render()
    }
  })

  try {
    window.parent.postMessage({ type: 'awbotdsh-insight:ready' }, window.location.origin)
  } catch (error) {
    // 独立打开面板时没有父窗口
  }

  setInterval(function () {
    if (document.hidden || S.loading || S.busy) return
    if (S.tab[S.scope] !== 'runs') return
    if (document.getElementById('modal-root').childElementCount > 0) return
    void loadState(true)
  }, 30_000)

  void boot()
})()
