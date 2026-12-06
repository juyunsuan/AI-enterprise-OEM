/**
 * 画布节点的参数配置层。
 *
 * 为什么它在 #app 之外：面板主渲染是整页 `DP.app.innerHTML = ...`，
 * 配置区若落在重绘区域内，用户每敲一个字符都会被下一次重绘抹掉输入焦点与滚动位置。
 * 本层只在自己的容器里增量更新：节点与字段集合不变时绝不重建 DOM。
 *
 * 参数一律展开显示，不折叠进下拉；长文本用省略号截断，容器尺寸固定。
 * 字段表沿用工具箱目录（/tools/catalog），不在画布侧另写一份。
 */
(function () {
  'use strict'

  var DP = window.DP
  if (!DP) return

  /** 节点类型 → 工具箱 kind；不在表内的类型（如剧本）不出配置层。 */
  var KIND_BY_TYPE = { video: 'video', image: 'image' }
  /** 保存去抖：连续输入只落一次盘。 */
  var SAVE_DEBOUNCE_MS = 400
  /** 目录缓存：选中节点反复切换时不重复拉取。 */
  var catalogPromise = null
  /** 当前配置层渲染的节点与字段签名，用于判断能否复用 DOM。 */
  var mounted = null
  var saveTimer = null

  function catalog() {
    if (catalogPromise === null) {
      catalogPromise = DP.api('/tools/catalog').catch(function () { return null })
    }
    return catalogPromise
  }

  function selectedNode() {
    var nodes = (DP.state.detail && DP.state.detail.nodes) || []
    return nodes.filter(function (row) { return row.id === DP.state.selectedNode })[0]
  }

  function label(pair) {
    if (!pair) return ''
    var locale = DP.locale === 'en' ? 'en' : 'zh'
    return pair[locale] || pair.zh || pair.en || ''
  }

  /** 节点已存配置：视频取 configs.video，图片取 configs.image。 */
  function configOf(node, kind) {
    var configs = (node && node.configs) || {}
    return configs[kind] || {}
  }

  /** 上传类字段属于工具箱流程，画布配置层不重复提供文件选择。 */
  function fieldsFor(entry) {
    if (!entry || !Array.isArray(entry.fields)) return []
    return entry.fields.filter(function (field) { return field && field.key && field.type !== 'upload' })
  }

  function fieldNode(field, value) {
    var wrap = document.createElement('div')
    wrap.className = 'dp-field'
    var name = document.createElement('div')
    name.className = 'dp-field-label'
    name.textContent = label(field.label)
    wrap.appendChild(name)

    if (field.type === 'select' && Array.isArray(field.options)) {
      // 展开成一组可选项，不用下拉：参数要一眼看全。
      var group = document.createElement('div')
      group.className = 'dp-field-choices'
      field.options.forEach(function (option) {
        var chip = document.createElement('button')
        chip.type = 'button'
        chip.className = 'dp-choice' + (String(option.value) === String(value) ? ' is-on' : '')
        chip.textContent = label(option.label)
        chip.dataset.key = field.key
        chip.dataset.value = String(option.value)
        group.appendChild(chip)
      })
      wrap.appendChild(group)
      return wrap
    }

    var input
    if (field.type === 'textarea' || field.type === 'prompt') {
      input = document.createElement('textarea')
      input.rows = 3
    } else if (field.type === 'number') {
      input = document.createElement('input')
      input.type = 'number'
      if (field.min !== undefined) input.min = String(field.min)
      if (field.max !== undefined) input.max = String(field.max)
    } else if (field.type === 'boolean') {
      input = document.createElement('input')
      input.type = 'checkbox'
      input.checked = value === true || value === 'true'
    } else {
      input = document.createElement('input')
      input.type = 'text'
      var hint = label(field.placeholder)
      if (hint) input.placeholder = hint
    }
    if (input.tagName !== 'TEXTAREA' && input.type !== 'checkbox') {
      input.value = value === undefined || value === null ? '' : String(value)
    } else if (input.tagName === 'TEXTAREA') {
      input.value = value === undefined || value === null ? '' : String(value)
    }
    input.className = 'dp-field-input'
    input.dataset.key = field.key
    wrap.appendChild(input)

    var note = label(field.hint)
    if (note) {
      var tip = document.createElement('div')
      tip.className = 'dp-field-hint'
      tip.textContent = note
      wrap.appendChild(tip)
    }
    return wrap
  }

  function build(node, kind, fields) {
    var layer = DP.configLayer
    layer.innerHTML = ''
    var head = document.createElement('div')
    head.className = 'dp-config-head'
    var title = document.createElement('strong')
    title.textContent = DP.t('canvas.configTitle') + ' · ' + (node.name || node.id)
    head.appendChild(title)
    var close = document.createElement('button')
    close.type = 'button'
    close.className = 'dp-config-close'
    close.dataset.close = '1'
    close.textContent = '×'
    head.appendChild(close)
    layer.appendChild(head)

    var body = document.createElement('div')
    body.className = 'dp-config-body'
    if (fields.length === 0) {
      var empty = document.createElement('div')
      empty.className = 'dp-config-empty'
      empty.textContent = DP.t('canvas.configNone')
      body.appendChild(empty)
    }
    fields.forEach(function (field) {
      body.appendChild(fieldNode(field, configOf(node, kind)[field.key]))
    })
    layer.appendChild(body)
  }

  /**
   * 渲染选中节点的配置层；非视频/图片节点直接收起。
   * @param project - 当前项目详情。
   */
  DP.renderConfig = function (project) {
    var layer = DP.configLayer
    if (!layer) return
    var node = project && selectedNode()
    var kind = node && KIND_BY_TYPE[node.type]
    if (!node || !kind) {
      layer.classList.remove('is-on')
      layer.innerHTML = ''
      mounted = null
      return
    }
    catalog().then(function (rows) {
      // 异步回来时可能已经切走选中项：只渲染仍然有效的那一次。
      if (DP.state.selectedNode !== node.id) return
      var tools = (rows && rows.tools) || rows || []
      var entry = tools.filter(function (row) { return row && row.kind === kind })[0]
      var fields = fieldsFor(entry)
      var signature = node.id + ':' + kind + ':' + fields.map(function (field) { return field.key }).join(',')
      if (mounted !== signature) {
        build(node, kind, fields)
        mounted = signature
      }
      layer.classList.add('is-on')
    })
  }

  /** 写入节点配置并去抖保存。 */
  function store(key, value, kind) {
    var node = selectedNode()
    if (!node || !kind) return
    var configs = node.configs || (node.configs = {})
    var bag = configs[kind] || (configs[kind] = {})
    bag[key] = value
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveTimer = setTimeout(function () {
      saveTimer = null
      DP.api('/canvas', { projectId: DP.state.currentId, positions: DP.state.positions }).catch(function () {})
    }, SAVE_DEBOUNCE_MS)
  }

  // 事件委托：配置层内部的输入不触发整页重绘。
  document.addEventListener('input', function (event) {
    var layer = DP.configLayer
    var target = event.target
    if (!layer || !layer.contains(target)) return
    var key = target.dataset && target.dataset.key
    if (!key) return
    var node = selectedNode()
    if (!node) return
    store(key, target.type === 'checkbox' ? target.checked : target.value, KIND_BY_TYPE[node.type])
  })

  document.addEventListener('click', function (event) {
    var layer = DP.configLayer
    var node = event.target
    if (!layer || !layer.contains(node)) return
    if (node.dataset && node.dataset.close) {
      DP.state.selectedNode = ''
      layer.classList.remove('is-on')
      layer.innerHTML = ''
      mounted = null
      return
    }
    var chip = node.closest ? node.closest('.dp-choice') : null
    if (!chip) return
    var selected = selectedNode()
    if (!selected) return
    store(chip.dataset.key, chip.dataset.value, KIND_BY_TYPE[selected.type])
    Array.prototype.forEach.call(chip.parentNode.children, function (row) {
      row.classList.toggle('is-on', row === chip)
    })
  })
})()
