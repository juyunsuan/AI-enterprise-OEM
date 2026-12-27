// AI-FDE / 企业咨询的面板视图：表单字段来自 /api/intelligent-work/state 的 meta.analysis；
// 点「AI 分析」后把填写内容拼成提示词，交给三栏工作台 Agent 执行。
// 以 window 命名空间挂到 app.js，保持原面板的单文件 IIFE 结构。
(function () {
  'use strict'

  function install (kit: import('./types/kit.ts').PanelKit) {
    type PanelKit = import('./types/kit.ts').PanelKit
    var h = kit.h
    var t = kit.t
    var toast = kit.toast

    var DRAFT: any = { fde: {}, consulting: {}, frameworks: {} }

    function catalog () {
      var meta = kit.state?.() && kit.state?.().meta && kit.state?.().meta.analysis
      return meta || { fdeFields: [], fdeGroups: [], consultingFields: [], consultingGroups: [], frameworks: [], frameworkGroups: [] }
    }

    function selectOf (options: any, value: any, onChange: any, placeholder?: any) {
      var node = h('select', { onchange: function () { onChange(node.value) } })
      if (placeholder) node.appendChild(h('option', { value: '' }, placeholder))
      options.forEach(function (option) {
        node.appendChild(h('option', { value: option.value, selected: option.value === value }, option.label))
      })
      return node
    }

    function fieldInput (field, value, onChange) {
      if (field.control === 'select') return selectOf(field.options, value || '', onChange)
      if (field.control === 'textarea') {
        var area = h('textarea', { rows: field.rows || 3, maxlength: field.maxLength || undefined, placeholder: field.placeholder || '' })
        area.value = value || ''
        area.addEventListener('input', function () { onChange(area.value) })
        return area
      }
      var input = h('input', { type: 'text', maxlength: field.maxLength || undefined, placeholder: field.placeholder || '' })
      input.value = value || ''
      input.addEventListener('input', function () { onChange(input.value) })
      return input
    }

    function fieldBlock (field, draft) {
      return h('div', { class: 'field' },
        h('label', null, field.label + (field.required ? ' *' : '')),
        fieldInput(field, draft[field.key], function (value) { draft[field.key] = value }),
        field.hint ? h('div', { class: 'hint' }, field.hint) : null)
    }

    function groupedFields (fields, groups, draft) {
      return (groups.length ? groups.map(function (group) { return group.key }) : ['']).map(function (groupKey) {
        var rows = fields.filter(function (field) { return !groupKey || field.group === groupKey })
        var group = groups.filter(function (item) { return item.key === groupKey })[0]
        return h('fieldset', { class: 'panel' },
          group ? h('legend', null, group.label) : null,
          group && group.desc ? h('p', { class: 'muted' }, group.desc) : null,
          rows.map(function (field) { return fieldBlock(field, draft) }))
      })
    }

    // 一行提示词 + 提交：页面最后一步。
    // 不在这里选模型：点「AI 分析」后拼成提示词交给三栏 AI Agent（中间对话栏）并自动发送，
    // 由 Agent 调用 MCP 工具（insight_admin 的 analysis_fde / analysis_consulting）执行。
    function promptBox (draft, placeholder, onSubmit) {
      var area = h('textarea', { id: 'analysis-prompt', rows: 6, maxlength: 8000, placeholder: placeholder })
      area.value = draft.prompt || ''
      area.addEventListener('input', function () { draft.prompt = area.value })
      return h('div', { class: 'panel' },
        h('h3', null, t('analysis.promptTitle')),
        h('p', { class: 'muted' }, t('analysis.promptHint')),
        h('div', { class: 'field full' }, area),
        h('div', { class: 'toolbar' },
          h('button', { class: 'btn primary', disabled: kit.busy?.()?.(), onclick: onSubmit }, t('analysis.run'))))
    }

    /**
     * 把表单字段和提示词拼成交给 Agent 的一段话：
     * 标题说明任务，字段按「标签：值」列出（枚举取显示名），最后附用户自己写的一句话。
     * 顺序与界面一致：先咨询框架（咨询页），再补充信息，最后是任务描述。
     */
    function composePrompt (kind, fields, draft, groups) {
      var lines: string[] = []
      lines.push(kind === 'fde' ? t('analysis.agentFdeTitle') : t('analysis.agentConsultingTitle'))
      if (kind === 'consulting') {
        var picked = Object.keys(DRAFT.frameworks).filter(function (key) { return DRAFT.frameworks[key] })
        if (picked.length) {
          var labels = picked.map(function (key) {
            var item = (catalog().frameworks || []).filter(function (row) { return row.key === key })[0]
            return item ? item.label : key
          })
          lines.push('', '【' + t('consulting.frameworks') + '】', '- ' + labels.join('、'), '- ' + t('analysis.agentFrameworkKeys') + '：' + picked.join(', '))
        }
      }
      var groupList = groups && groups.length ? groups : [{ key: '', label: '' }]
      groupList.forEach(function (group) {
        var rows = (fields || []).filter(function (field) { return !group.key || field.group === group.key })
        var filled = rows.map(function (field) {
          var raw = draft[field.key]
          var value = raw === undefined || raw === null ? '' : String(raw).trim()
          if (!value) return null
          if (field.control === 'select' && field.options) {
            var found = field.options.filter(function (option) { return option.value === value })[0]
            if (found) value = found.label
          }
          return '- ' + field.label + '：' + value
        }).filter(Boolean)
        if (filled.length) {
          if (group.label) lines.push('', '【' + group.label + '】')
          lines.push.apply(lines, filled)
        }
      })
      var prompt = String(draft.prompt || '').trim()
      if (prompt) lines.push('', t('analysis.agentPromptLabel') + '：', prompt)
      lines.push('', t('analysis.agentToolsHint', { tool: 'insight_admin', action: kind === 'fde' ? 'analysis_fde' : 'analysis_consulting' }))
      return lines.join('\n')
    }

    /**
     * 把提示词交给三栏 AI Agent：宿主打开当前功能页的 AI 处理面（中间是对话、右栏是本页），
     * 把提示词填进对话并自动发送，由 Agent 调用 MCP 工具执行；
     * 面板单独打开（没有宿主）时给出提示，不吞掉用户的输入。
     */
    function sendToAgent (kind, fields, groups, draft) {
      var text = composePrompt(kind, fields, draft, groups)
      if (!text) { toast(t('analysis.agentEmpty'), 'error'); return }
      var sent = kit.askAiAgent
        ? kit.askAiAgent({
          kind: kind === 'fde' ? 'insight-fde' : 'insight-consulting',
          title: kind === 'fde' ? t('fde.title') : t('consulting.title'),
          prompt: text,
          autoSend: true,
        })
        : false
      if (!sent) { toast(t('analysis.agentNoHost'), 'error'); return }
      toast(t('analysis.agentSent'), 'ok')
    }

    // 专业字段收在折叠区里：不展开也不影响用提示词完成分析。
    function detailFold (fields, groups, draft) {
      return h('details', { class: 'panel analysis-details' },
        h('summary', null, t('analysis.detailsTitle')),
        h('p', { class: 'muted' }, t('analysis.detailsHint')),
        groupedFields(fields, groups, draft))
    }

    function fdePage () {
      var meta = catalog()
      var draft = DRAFT.fde
      return h('div', { class: 'page' },
        h('div', { class: 'panel' },
          h('h2', null, t('fde.title')),
          h('p', { class: 'muted' }, t('fde.desc'))),
        // 先把补充信息填好，最后写任务描述再点「AI 分析」。
        detailFold(meta.fdeFields || [], meta.fdeGroups || [], draft),
        promptBox(draft, t('analysis.fdePlaceholder'), function () {
          sendToAgent('fde', meta.fdeFields || [], meta.fdeGroups || [], draft)
        }))
    }

    function toggleFramework (key, checked) {
      DRAFT.frameworks[key] = checked
    }

    function consultingPage () {
      var meta = catalog()
      var draft = DRAFT.consulting
      var frameworks = meta.frameworks || []
      var groups = meta.frameworkGroups || []
      return h('div', { class: 'page' },
        h('div', { class: 'panel' },
          h('h2', null, t('consulting.title')),
          h('p', { class: 'muted' }, t('consulting.desc'))),
        // 先选咨询框架，再填补充信息，最后写任务描述并点「AI 分析」。
        h('fieldset', { class: 'panel' },
          h('legend', null, t('consulting.frameworks')),
          h('p', { class: 'muted' }, t('analysis.frameworksHint')),
          groups.map(function (group) {
            return h('div', { class: 'panel' },
              h('h4', null, group.label),
              h('p', { class: 'muted' }, group.desc),
              frameworks.filter(function (item) { return item.group === group.key }).map(function (item) {
                var box = h('input', { type: 'checkbox', checked: !!DRAFT.frameworks[item.key], onchange: function (event) { toggleFramework(item.key, event.target.checked) } })
                return h('label', { class: 'check-row' }, box, h('span', null, item.label), h('span', { class: 'muted' }, ' ' + item.desc))
              }))
          })),
        detailFold(meta.consultingFields || [], meta.consultingGroups || [], draft),
        promptBox(draft, t('analysis.consultingPlaceholder'), function () {
          var keys = Object.keys(DRAFT.frameworks).filter(function (key) { return DRAFT.frameworks[key] })
          if (!keys.length) { toast(t('analysis.frameworksRequired'), 'error'); return }
          sendToAgent('consulting', meta.consultingFields || [], meta.consultingGroups || [], draft)
        }))
    }

    return { fdePage: fdePage, consultingPage: consultingPage }
  }

  ;(window as any).AwbotdshInsightAnalysisViews = { install: install }
})()
