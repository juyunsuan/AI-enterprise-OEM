(function () {
  'use strict'

  var DP = window.DramaPanel
  var state = DP.state

  function readValue(id) {
    var node = document.getElementById(id)
    return node ? String(node.value || '') : ''
  }

  function numberValue(id) {
    var value = Number(readValue(id))
    return Number.isFinite(value) && value > 0 ? Math.round(value) : undefined
  }

  function doImport(autoIngest) {
    var text = readValue('import-source')
    if (!text.trim()) { DP.notify('error', 'message.sourceRequired'); return }
    DP.api('/saveSource', { projectId: state.currentId, text: text }).then(function () {
      state.importOpen = false
      if (autoIngest) return DP.api('/ingest', { projectId: state.currentId })
      return null
    }).then(function (data) {
      DP.notify('ok', data && data.job ? 'message.sourceSavedWithJob' : 'message.sourceSaved', data && data.job ? { id: data.job.id } : {})
      DP.refresh()
    }).catch(function (error) {
      DP.setMessage('error', error.message)
    })
  }

  DP.app.addEventListener('change', function (event) {
    var target = event.target
    if (!target) return
    if ((target.id === 'new-file' || target.id === 'import-file') && target.files && target.files[0]) {
      var file = target.files[0]
      file.text().then(function (text) {
        var area = document.getElementById(target.id === 'new-file' ? 'new-source' : 'import-source')
        if (area) area.value = text
        if (target.id === 'new-file') {
          var title = document.getElementById('new-title')
          if (title && !title.value) title.value = file.name.replace(/\.[^.]+$/, '')
        }
      }).catch(function (error) { DP.setMessage('error', error.message) })
    }
  })

  function maybeStartBackend() {
    var backend = (state.data && state.data.backend) || {}
    if (!backend.enabled || backend.autoStart === false || backend.running || state.backendStarting) return
    state.backendStarting = true
    DP.act('backend', { action: 'start' }, 'message.backendStarted').finally(function () { state.backendStarting = false })
  }

  DP.app.addEventListener('click', function (event) {
    var button = event.target.closest('[data-act]')
    if (!button) return
    var action = button.getAttribute('data-act')
    var id = button.getAttribute('data-id') || state.currentId
    var episode = Number(button.getAttribute('data-episode') || 0)
    var kind = button.getAttribute('data-kind') || ''
    var job = button.getAttribute('data-job') || ''

    if (action === 'close-import') {
      if (event.target.closest('[data-no-close]') && event.target !== button) return
      state.importOpen = false
      DP.render()
      return
    }
    if (action === 'nav') {
      state.view = button.getAttribute('data-view') || 'projects'
      state.currentId = ''
      state.detail = null
      state.message = null
      DP.render()
      return
    }
    if (action === 'new') { state.showCreate = true; state.createMode = 'simple'; DP.render(); return }
    if (action === 'cancel-new') { state.showCreate = false; DP.render(); return }
    if (action === 'create-mode') { state.createMode = button.getAttribute('data-mode') || 'simple'; DP.render(); return }
    if (action === 'create') {
      var simple = state.createMode !== 'novel'
      var source = simple ? '' : readValue('new-source')
      if (!simple && !source.trim()) return DP.notify('error', 'message.sourceRequired')
      DP.api('/create', {
        title: readValue('new-title'),
        projectId: readValue('new-id'),
        source: source,
        aspectRatio: readValue('new-aspect') || undefined,
        targetEpisodes: numberValue('new-episodes')
      }).then(function (data) {
        state.showCreate = false
        state.currentId = data.project.id
        state.loadedFor = ''
        state.projectTab = 'canvas'
        DP.notify('ok', 'message.projectCreated')
        DP.refresh()
      }).catch(function (error) { DP.setMessage('error', error.message) })
      return
    }
    if (action === 'open') {
      state.currentId = id
      state.loadedFor = ''
      state.projectTab = 'canvas'
      state.openEpisode = 0
      state.message = null
      DP.refresh()
      return
    }
    if (action === 'back') {
      state.currentId = ''
      state.detail = null
      state.view = 'projects'
      state.projectTab = 'canvas'
      state.selectedNode = ''
      state.addPanel = false
      DP.render()
      return
    }
    if (action === 'export') { DP.act('export', { projectId: id }, 'message.exported'); return }
    if (action === 'delete') {
      if (!window.confirm(DP.t('confirm.deleteProject'))) return
      DP.act('delete', { projectId: id, confirm: true }, 'message.projectDeleted').then(function (data) {
        if (data) { state.currentId = ''; state.detail = null; state.view = 'projects'; DP.refresh() }
      })
      return
    }
    if (action === 'tab') {
      state.projectTab = button.getAttribute('data-tab') || 'canvas'
      DP.render()
      if (state.projectTab === 'tools') maybeStartBackend()
      return
    }
    if (action === 'open-import') { state.importOpen = true; DP.render(); return }
    if (action === 'import-save') { doImport(false); return }
    if (action === 'import-parse') { doImport(true); return }
    if (action === 'ingest') { state.projectTab = 'canvas'; DP.act('ingest', { projectId: id }); return }
    if (action === 'episodes') { state.projectTab = 'canvas'; DP.act('episodes', { projectId: id }); return }
    if (action === 'story-all') { state.projectTab = 'canvas'; DP.act('story', { projectId: id }); return }
    if (action === 'script-all') { state.projectTab = 'canvas'; DP.act('script', { projectId: id }); return }
    if (action === 'prompts') { DP.act('prompts', { projectId: id }); return }
    if (action === 'media') {
      state.projectTab = 'canvas'
      DP.act('media', {
        projectId: id,
        kind: button.getAttribute('data-kind') || '',
        ...(episode ? { episode: episode } : {}),
        ...(button.getAttribute('data-force') === 'true' ? { force: true } : {}),
        ...(button.getAttribute('data-resolution') ? { resolution: button.getAttribute('data-resolution') } : {})
      })
      return
    }
    if (action === 'story-gen') { DP.act('story', { projectId: id, episode: episode }); return }
    if (action === 'story-opt') { DP.act('story', { projectId: id, episode: episode, notes: readValue('opt-notes-' + episode) }); return }
    if (action === 'script-gen') { DP.act('script', { projectId: id, episode: episode }); return }
    if (action === 'save-story') { DP.act('saveStory', { projectId: id, episode: episode, story: readValue('story-' + episode) }, 'message.storySaved'); return }
    if (action === 'plan' || action === 'plan-characters' || action === 'plan-scenes') {
      var planKind = action === 'plan-characters' ? 'characters' : action === 'plan-scenes' ? 'scenes' : kind
      state.projectTab = 'canvas'
      DP.act('plan', { projectId: id, kind: planKind })
      return
    }
    if (action === 'toggle-ep') { state.openEpisode = state.openEpisode === episode ? 0 : episode; DP.render(); return }
    if (action === 'tab-episodes') { state.projectTab = 'episodes'; DP.render(); return }
    if (action === 'toggle-add') { state.addPanel = !state.addPanel; DP.render(); return }
    if (action === 'add-node') {
      var nodeId = button.getAttribute('data-node') || ''
      state.addPanel = false
      state.selectedNode = nodeId
      DP.render()
      setTimeout(function () { DP.centerNode(nodeId) }, 0)
      return
    }
    if (action === 'zoom-in') { DP.zoomBy(1.15); return }
    if (action === 'zoom-out') { DP.zoomBy(0.87); return }
    if (action === 'fit') { DP.fitView(); return }
    if (action === 'organize') { DP.organize(); return }
    if (action === 'toggle-lock') { state.locked = !state.locked; DP.render(); return }
    if (action === 'cancel-job') { DP.act('cancel', { jobId: job }); return }
    if (action === 'save-tos') {
      DP.act('tos', {
        tosEnabled: readValue('set-tos-enabled') === '1',
        tosRegion: readValue('set-tos-region'),
        tosBucket: readValue('set-tos-bucket'),
        tosEndpoint: readValue('set-tos-endpoint'),
        tosPrefix: readValue('set-tos-prefix'),
        tosPublicBaseUrl: readValue('set-tos-public'),
        tosUseForVideoFrame: readValue('set-tos-frame') === '1',
        accessKeyId: readValue('set-tos-ak'),
        secretAccessKey: readValue('set-tos-sk'),
        sessionToken: readValue('set-tos-token')
      }, 'message.tosSaved')
      return
    }
    if (action === 'test-tos') { DP.act('tos-test', {}, 'message.tosTested'); return }
    if (action === 'clear-tos') {
      if (!window.confirm(DP.t('confirm.clearTos'))) return
      DP.act('tos', { clearSecrets: true }, 'message.tosCleared')
      return
    }
    if (action === 'save-backend') {
      DP.act('backend-save', {
        backendEnabled: readValue('set-backend-enabled') === '1',
        backendAutoStart: readValue('set-backend-autostart') === '1',
        backendUrl: readValue('set-backend-url'),
        backendRepo: readValue('set-backend-repo'),
        backendFrontendDist: readValue('set-backend-dist'),
        backendProjectPrefix: readValue('set-backend-prefix'),
        apiKey: readValue('set-backend-key')
      }, 'message.backendConfigSaved')
      return
    }
    if (action === 'backend-start') {
      state.backendStarting = true
      DP.act('backend', { action: 'start' }, 'message.backendStarted').finally(function () { state.backendStarting = false })
      return
    }
    if (action === 'backend-stop') { DP.act('backend', { action: 'stop' }, 'message.backendStopped'); return }
    if (action === 'backend-refresh-tools') {
      DP.act('backend-tools', {}, 'message.backendToolsRefreshed')
      return
    }
    if (action === 'backend-map') {
      var backendProjectId = readValue('backend-project-id')
      DP.act('backend-map', {
        projectId: id,
        ...(backendProjectId.trim() ? { backendProjectId: backendProjectId.trim() } : {})
      }, 'message.backendProjectMapped')
      return
    }
    if (action === 'save-settings') {
      var picked = readValue('set-model')
      var selection = null
      if (picked && picked !== 'auto') {
        var parts = picked.split('|')
        selection = { provider: parts[0], model: parts.slice(1).join('|') }
      }
      DP.act('settings', {
        workspaceDir: readValue('set-workspace'),
        textSelection: selection,
        aspectRatio: readValue('set-aspect'),
        targetEpisodes: numberValue('set-episodes'),
        targetBeats: numberValue('set-beats'),
        embedUrl: readValue('set-embed'),
        imageModel: readValue('set-image-model'),
        videoModel: readValue('set-video-model'),
        ttsModel: readValue('set-tts-model'),
        ttsVoice: readValue('set-tts-voice'),
        mediaConcurrency: numberValue('set-media-concurrency')
      }, 'message.settingsSaved')
    }
  })

  setInterval(function () {
    if (document.hidden) return
    if (!state.data) return
    if (state.drag || state.pan) return
    var active = (state.data.jobs || []).some(function (job) { return job.status === 'running' })
    if (!active) return
    var focused = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)
    if (focused) return
    DP.refresh()
  }, 2000)

  DP.refresh()
})()
