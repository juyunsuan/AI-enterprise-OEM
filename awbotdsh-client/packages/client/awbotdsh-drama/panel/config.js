/**
 * 画布节点参数配置层。
 *
 * 为什么它在 #app 之外：面板主渲染是整页 `DP.app.innerHTML = ...`，
 * 配置区若落在重绘区域内，用户每敲一个字符都会被下一次重绘抹掉输入焦点与滚动位置。
 * 本层只在自己的容器里增量更新：节点与字段集合不变时绝不重建 DOM。
 *
 * 画布节点是固定的 9 个 NODE_DEFS（按 id 区分，没有 type 字段），
 * 字段表直接内置在面板里：只有后端真正兑现的参数才暴露（出图与出视频）。
 * 参数一律展开显示，不折叠进下拉；值随 /project 带回、经 /configs 落盘。
 */
(function () {
  'use strict'

  var DP = window.DramaPanel
  if (!DP) return

  /** 保存去抖：连续输入只落一次盘。 */
  var SAVE_DEBOUNCE_MS = 400
  /** 当前配置层渲染的签名，用于判断能否复用 DOM。 */
  var mounted = null
  var saveTimer = null

  /**
   * 节点 id → 字段表。
   * label/hint/placeholder 是 locale 键，文案归 locales.js；
   * key 与 mediaParamsOf 的白名单一一对应，写多了也会被后端丢弃。
   */
  var NODE_FIELDS = {
    image: [
      { key: 'prompt', type: 'textarea', label: 'canvas.fieldPrompt', hint: 'canvas.fieldPromptHint' },
      {
        key: 'ratio',
        type: 'choice',
        label: 'canvas.fieldRatio',
        options: ['16:9', '9:16', '1:1', '4:3', '3:4'],
      },
      { key: 'size', type: 'text', label: 'canvas.fieldSize', placeholder: 'canvas.fieldSizeHint' },
    ],
    video: [
      { key: 'prompt', type: 'textarea', label: 'canvas.fieldPrompt', hint: 'canvas.fieldPromptHint' },
      {
        key: 'resolution',
        type: 'choice',
        label: 'canvas.fieldResolution',
        options: [
          { value: '720p', text: '720P' },
          { value: '1080p', text: '1080P' },
        ],
      },
      {
        key: 'ratio',
        type: 'choice',
        label: 'canvas.fieldRatio',
        options: ['16:9', '9:16', '1:1', '4:3', '3:4'],
      },
      { key: 'durationSec', type: 'number', label: 'canvas.fieldDuration', min: 2, max: 30 },
    ],
  }

  function fieldsOf(nodeId) {
    return NODE_FIELDS[nodeId] || []
  }

  function selectedDef() {
    var defs = DP.NODE_DEFS || []
    return defs.filter(function (def) { return def.id === DP.state.selectedNode })[0]
  }

  /** 该节点该节点 id 的已存配置（结构：configs[id][id]）。 */
  function configOf(nodeId) {
    var all = DP.state.configs || {}
    var bag = all[nodeId] || {}
    return bag[nodeId] || {}
  }

  function optionParts(option) {
    if (typeof option === 'string') return { value: option, text: option }
    return { value: String(option.value), text: option.text || String(option.value) }
  }

  function fieldNode(field, value) {
    var wrap = document.createElement('div')
    wrap.className = 'dp-field'
    var name = document.createElement('div')
    name.className = 'dp-field-label'
    name.textContent = DP.t(field.label)
    wrap.appendChild(name)

    if (field.type === 'choice') {
      // 展开成一组可选项，不用下拉：参数要一眼看全。
      var group = document.createElement('div')
      group.className = 'dp-field-choices'
      ;(field.options || []).forEach(function (option) {
        var parts = optionParts(option)
        var chip = document.createElement('button')
        chip.type = 'button'
        chip.className = 'dp-choice' + (parts.value === String(value) ? ' is-on' : '')
        chip.textContent = parts.text
        chip.dataset.key = field.key
        chip.dataset.value = parts.value
        group.appendChild(chip)
      })
      wrap.appendChild(group)
      return wrap
    }

    var input
    if (field.type === 'textarea') {
      input = document.createElement('textarea')
      input.rows = 3
    } else if (field.type === 'number') {
      input = document.createElement('input')
      input.type = 'number'
      if (field.min !== undefined) input.min = String(field.min)
      if (field.max !== undefined) input.max = String(field.max)
    } else {
      input = document.createElement('input')
      input.type = 'text'
      var hint = field.placeholder ? DP.t(field.placeholder) : ''
      if (hint) input.placeholder = hint
    }
    input.value = value === undefined || value === null ? '' : String(value)
    input.className = 'dp-field-input'
    input.dataset.key = field.key
    wrap.appendChild(input)

    var note = field.hint ? DP.t(field.hint) : ''
    if (note) {
      var tip = document.createElement('div')
      tip.className = 'dp-field-hint'
      tip.textContent = note
      wrap.appendChild(tip)
    }
    return wrap
  }

  function build(def, fields) {
    var layer = DP.configLayer
    layer.innerHTML = ''
    var head = document.createElement('div')
    head.className = 'dp-config-head'
    var title = document.createElement('strong')
    title.textContent = DP.t('canvas.configTitle') + ' · ' + DP.t(def.titleKey)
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
    var saved = configOf(def.id)
    fields.forEach(function (field) {
      body.appendChild(fieldNode(field, saved[field.key]))
    })
    layer.appendChild(body)
  }

  /** 渲染选中节点的配置层；没有字段表的节点（剧本、分镜等）直接收起。 */
  DP.renderConfig = function () {
    var layer = DP.configLayer
    if (!layer) return
    var def = selectedDef()
    var fields = def ? fieldsOf(def.id) : []
    if (!def || fields.length === 0) {
      layer.classList.remove('is-on')
      layer.innerHTML = ''
      mounted = null
      return
    }
    var signature = def.id + ':' + fields.map(function (field) { return field.key }).join(',')
    if (mounted !== signature) {
      build(def, fields)
      mounted = signature
    }
    layer.classList.add('is-on')
  }

  /** 收起配置层并清掉复用签名，下次选中节点时重新构建。 */
  DP.hideConfig = function () {
    var layer = DP.configLayer
    mounted = null
    if (!layer) return
    layer.classList.remove('is-on')
    layer.innerHTML = ''
  }

  /** 写入配置并去抖保存到 /configs。 */
  function store(nodeId, key, value) {
    if (!nodeId || !key) return
    var configs = DP.state.configs || (DP.state.configs = {})
    var bag = configs[nodeId] || (configs[nodeId] = {})
    var fields = bag[nodeId] || (bag[nodeId] = {})
    fields[key] = value
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveTimer = setTimeout(function () {
      saveTimer = null
      DP.api('/configs', { projectId: DP.state.currentId, configs: configs }).catch(function () {})
    }, SAVE_DEBOUNCE_MS)
  }

  // 事件委托：配置层内部的输入不触发整页重绘。
  document.addEventListener('input', function (event) {
    var layer = DP.configLayer
    var target = event.target
    if (!layer || !layer.contains(target)) return
    var key = target.dataset && target.dataset.key
    if (!key) return
    store(DP.state.selectedNode, key, target.value)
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
    store(DP.state.selectedNode, chip.dataset.key, chip.dataset.value)
    Array.prototype.forEach.call(chip.parentNode.children, function (row) {
      row.classList.toggle('is-on', row === chip)
    })
  })
})()