(function () {
  'use strict'

  var DP = window.DramaPanel
  var state = DP.state
  // Keep generated dialogue punctuation unchanged across UI locales.
  var SPEAKER_SEPARATOR = String.fromCharCode(0xFF1A)

  function pageTop() {
    return '<div class="topbar"><div class="brand"><div class="logo">AV</div><div class="title"><h1>' + DP.t('app.name') + '</h1>' +
      '<p>' + DP.t('app.intro') + '</p></div></div>' +
      '<div class="nav"><button class="btn ' + (state.view === 'projects' ? 'primary' : '') + '" data-act="nav" data-view="projects">' + DP.t('nav.projects') + '</button>' +
      '<button class="btn ' + (state.view === 'settings' ? 'primary' : '') + '" data-act="nav" data-view="settings">' + DP.t('nav.settings') + '</button></div></div>'
  }

  function statusBar() {
    var data = state.data || {}
    var settings = data.settings || {}
    var model = settings.textSelection
      ? settings.textSelection.provider + ' / ' + settings.textSelection.model
      : data.defaultSelection ? DP.t('status.defaultModel', { model: data.defaultSelection.provider + ' / ' + data.defaultSelection.model }) : DP.t('status.noTextModel')
    var media = data.media || { available: false }
    return '<div class="statusbar"><div class="status-item"><span class="dot ' + (settings.textSelection || data.defaultSelection ? 'ok' : 'bad') + '"></span>' + DP.t('status.textModel', { model: DP.esc(model) }) + '</div>' +
      '<div class="status-item"><span class="dot ' + (media.available ? 'ok' : 'warn') + '"></span>' + DP.t('status.mediaGateway', { gateway: DP.esc(media.available ? DP.runtimeText(media.backend) || DP.t('status.gatewayConnected') : DP.t('status.gatewayDisconnected')) }) + '</div>' +
      '<div class="status-item">' + DP.t('status.workspace', { path: DP.esc(data.workspaceDir || '') }) + '</div></div>'
  }

  function messageHtml() {
    if (!state.message) return ''
    return '<div class="message ' + DP.esc(state.message.kind) + '">' + DP.esc(DP.messageText(state.message)) + '</div>'
  }

  function page(body) {
    return '<div class="page-shell">' + pageTop() + '<div class="page">' + statusBar() + messageHtml() + body + '</div></div>'
  }

  function createForm() {
    var settings = (state.data && state.data.settings) || {}
    var simple = state.createMode !== 'novel'
    return '<div class="panel" style="margin-bottom:14px;background:#0f1117"><h3>' + DP.t('create.heading') + '</h3>' +
      '<div class="view-toggle" style="margin-bottom:14px"><button class="' + (simple ? 'active' : '') + '" data-act="create-mode" data-mode="simple">' + DP.t('create.simple') + '</button>' +
      '<button class="' + (!simple ? 'active' : '') + '" data-act="create-mode" data-mode="novel">' + DP.t('create.novel') + '</button></div>' +
      '<div class="form"><div class="row2"><div class="field"><label>' + DP.t('create.title') + '</label><input id="new-title" placeholder="' + DP.esc(DP.t('create.titlePlaceholder')) + '" /></div>' +
      '<div class="field"><label>' + DP.t('create.id') + '</label><input id="new-id" placeholder="' + DP.esc(DP.t('create.idPlaceholder')) + '" /></div></div>' +
      '<div class="row2"><div class="field"><label>' + DP.t('create.episodes') + '</label><input id="new-episodes" type="number" min="1" max="200" value="' + DP.esc(settings.targetEpisodes || 12) + '" /></div>' +
      (simple ? '<div class="field"><label>' + DP.t('create.aspect') + '</label><select id="new-aspect">' + ['9:16', '16:9', '1:1', '4:3', '3:4', '4:5', '21:9'].map(function (value) {
        return '<option value="' + value + '"' + ((settings.aspectRatio || '9:16') === value ? ' selected' : '') + '>' + value + '</option>'
      }).join('') + '</select></div>'
        : '<div class="field"><label>' + DP.t('create.file') + '</label><input id="new-file" type="file" accept=".txt,.md,text/plain,text/markdown" /></div>') + '</div>' +
      (simple ? '' : '<div class="field"><label>' + DP.t('create.source') + '</label><textarea id="new-source" class="tall" placeholder="' + DP.esc(DP.t('create.sourcePlaceholder')) + '"></textarea></div>') +
      '<div class="actions"><button class="btn primary" data-act="create">' + DP.t(simple ? 'create.submitEmpty' : 'create.submitNovel') + '</button>' +
      '<button class="btn" data-act="cancel-new">' + DP.t('action.cancel') + '</button><span class="muted">' +
      DP.t(simple ? 'create.simpleHint' : 'create.novelHint') + '</span></div></div></div>'
  }

  function renderProjects() {
    var projects = (state.data && state.data.projects) || []
    var cards = projects.length === 0
      ? '<div class="empty">' + DP.t('projects.empty') + '</div>'
      : '<div class="grid">' + projects.map(function (project) {
        return '<div class="card"><div class="card-title">' + DP.esc(project.title) + '</div>' +
          '<div class="card-meta">' + DP.esc(project.id) + ' · ' + (project.hasSource ? DP.t('projects.sourceCharsUnit', { count: DP.esc(project.sourceChars) }) : DP.t('projects.noSource')) + ' · ' + DP.t('projects.updated', { date: DP.esc(DP.fmtDate(project.updatedAt)) }) + '</div>' +
          '<div class="chips">' + DP.stageChips(project.stages) + '</div>' +
          '<div class="card-meta">' + DP.t('projects.counts', { characters: DP.esc(project.characters), scenes: DP.esc(project.scenes), episodes: DP.esc((project.episodes || []).length), beats: DP.esc(project.beats || 0) }) + '</div>' +
          '<div class="card-actions"><button class="btn primary small" data-act="open" data-id="' + DP.esc(project.id) + '">' + DP.t('projects.open') + '</button>' +
          '<button class="btn small" data-act="export" data-id="' + DP.esc(project.id) + '">' + DP.t('action.export') + '</button>' +
          '<button class="btn small danger" data-act="delete" data-id="' + DP.esc(project.id) + '">' + DP.t('action.delete') + '</button></div></div>'
      }).join('') + '</div>'
    return '<div class="panel"><div class="toolbar"><div><h2>' + DP.t('projects.heading') + '</h2><div class="hint">' + DP.t('projects.hint') + '</div></div>' +
      '<button class="btn primary" data-act="new">' + DP.t('projects.new') + '</button></div>' + (state.showCreate ? createForm() : '') + cards + '</div>'
  }

  function projectTop(project) {
    var embed = (state.data && state.data.settings && state.data.settings.embedUrl) || ''
    return '<div class="project-top"><button class="back" data-act="back" title="' + DP.esc(DP.t('project.back')) + '">←</button>' +
      '<div class="p-title"><strong>' + DP.esc(project.title) + '</strong><span>' + DP.esc(project.id) + ' · ' +
      (project.sourceChars > 0 ? DP.t('projects.sourceCharsUnit', { count: DP.esc(project.sourceChars) }) : DP.t('projects.emptyProject')) + ' · ' + DP.esc(project.style.aspectRatio) + '</span></div>' +
      '<div class="project-tabs"><button class="' + (state.projectTab === 'canvas' ? 'active' : '') + '" data-act="tab" data-tab="canvas">' + DP.t('project.canvas') + '</button>' +
      '<button class="' + (state.projectTab === 'episodes' ? 'active' : '') + '" data-act="tab" data-tab="episodes">' + DP.t('project.episodes') + '</button>' +
      '<button class="' + (state.projectTab === 'tools' ? 'active' : '') + '" data-act="tab" data-tab="tools">' + DP.t('project.tools') + '</button>' +
      (embed ? '<button class="' + (state.projectTab === 'embed' ? 'active' : '') + '" data-act="tab" data-tab="embed">' + DP.t('project.embed') + '</button>' : '') + '</div>' +
      '<div class="spacer"></div>' +
      '<button class="btn small" data-act="open-import">' + DP.t('project.import') + '</button>' +
      '<button class="btn small" data-act="export" data-id="' + DP.esc(project.id) + '">' + DP.t('action.export') + '</button>' +
      '<button class="btn small danger" data-act="delete" data-id="' + DP.esc(project.id) + '">' + DP.t('action.delete') + '</button></div>'
  }

  function jobHtml(job) {
    var total = Math.max(1, Number(job.progress && job.progress.total) || 1)
    var done = Math.max(0, Number(job.progress && job.progress.done) || 0)
    var percent = Math.min(100, Math.round(done * 100 / total))
    return '<div class="job"><div class="job-top"><strong>' + DP.esc(DP.runtimeText(job.type)) + ' · ' + DP.esc(DP.runtimeText((job.progress && job.progress.label) || DP.t('job.running'))) + '</strong><span>' + DP.t('job.count', { done: done, total: total, id: DP.esc(job.id) }) + '</span></div>' +
      '<div class="progress"><span style="width:' + percent + '%"></span></div>' +
      '<div class="actions" style="margin-top:8px"><button class="btn small" data-act="cancel-job" data-job="' + DP.esc(job.id) + '">' + DP.t('job.cancel') + '</button></div></div>'
  }

  function beatHtml(beat) {
    var dialogue = (beat.dialogue || []).map(function (line) {
      return DP.esc(line.speaker ? line.speaker + SPEAKER_SEPARATOR + line.text : line.text)
    }).join('<br/>')
    return '<div class="beat"><div class="beat-head"><span class="beat-title">' + DP.t('beat.label', { index: DP.esc(beat.index), title: DP.esc(beat.title) }) + '</span><span>' + DP.t('beat.duration', { scene: DP.esc(beat.scene), seconds: DP.esc(beat.durationSec) }) + '</span></div>' +
      '<div class="beat-action">' + DP.esc(beat.action) + '</div>' +
      (dialogue ? '<div class="beat-dialogue">' + dialogue + '</div>' : '') +
      (beat.narration ? '<div class="beat-dialogue">' + DP.t('beat.narration', { text: DP.esc(beat.narration) }) + '</div>' : '') +
      (beat.imagePrompt ? '<div class="beat-dialogue"><code>' + DP.t('beat.firstFrame', { text: DP.esc(beat.imagePrompt) }) + '</code></div>' : '') +
      (beat.videoPrompt ? '<div class="beat-dialogue"><code>' + DP.t('beat.video', { text: DP.esc(beat.videoPrompt) }) + '</code></div>' : '') + '</div>'
  }

  function episodeHtml(project, episode) {
    var open = state.openEpisode === episode.index
    var body = ''
    if (open) {
      body = '<div class="episode-body">' +
        '<div class="field"><label>' + DP.t('episode.storyLabel') + '</label><textarea id="story-' + DP.esc(episode.index) + '" class="tall" placeholder="' + DP.esc(DP.t('episode.storyPlaceholder')) + '">' + DP.esc(episode.story || '') + '</textarea></div>' +
        '<div class="row2"><div class="field"><label>' + DP.t('episode.notes') + '</label><input id="opt-notes-' + DP.esc(episode.index) + '" placeholder="' + DP.esc(DP.t('episode.notesPlaceholder')) + '" /></div>' +
        '<div class="actions" style="align-self:end">' +
        '<button class="btn small" data-act="save-story" data-id="' + DP.esc(project.id) + '" data-episode="' + DP.esc(episode.index) + '">' + DP.t('episode.saveStory') + '</button>' +
        '<button class="btn small" data-act="story-opt" data-id="' + DP.esc(project.id) + '" data-episode="' + DP.esc(episode.index) + '">' + DP.t('episode.optimize') + '</button>' +
        '<button class="btn small" data-act="script-gen" data-id="' + DP.esc(project.id) + '" data-episode="' + DP.esc(episode.index) + '">' + DP.t('episode.generateScript') + '</button></div></div>' +
        ((episode.beats || []).length === 0 ? '<div class="empty">' + DP.t('episode.noScript') + '</div>' : '<div class="beats">' + episode.beats.map(beatHtml).join('') + '</div>') + '</div>'
    }
    return '<div class="episode"><div class="episode-head"><div><div class="name">' + DP.t('episode.name', { index: DP.esc(episode.index), title: DP.esc(episode.title) }) + '</div>' +
      '<div class="summary">' + DP.esc(episode.summary || '') + '</div></div><div class="actions">' +
      '<button class="btn small" data-act="toggle-ep" data-episode="' + DP.esc(episode.index) + '">' + DP.t(open ? 'episode.collapse' : 'episode.edit') + '</button>' +
      '<button class="btn small" data-act="story-gen" data-id="' + DP.esc(project.id) + '" data-episode="' + DP.esc(episode.index) + '">' + DP.t('episode.generateStory') + '</button>' +
      '<button class="btn small" data-act="script-gen" data-id="' + DP.esc(project.id) + '" data-episode="' + DP.esc(episode.index) + '">' + DP.t('episode.generateScript') + '</button></div></div>' +
      '<div class="chips" style="margin-top:8px">' + Object.keys(DP.EPISODE_LABELS).map(function (key) {
        return DP.chip(DP.t('episodeStage.' + key), (episode.stages || {})[key] || 'pending')
      }).join('') + '</div>' + body + '</div>'
  }

  function renderEpisodes(project) {
    var hasSource = project.sourceChars > 0
    var episodes = project.episodes || []
    var bible = project.bible
      ? '<div class="kv" style="margin-top:12px"><div class="k">' + DP.t('episodes.bible') + '</div><div>' + DP.esc(project.bible.title) + ' · ' + DP.esc(project.bible.genre || DP.t('episodes.unknownGenre')) + '</div>' +
        '<div class="k">' + DP.t('episodes.logline') + '</div><div>' + DP.esc(project.bible.logline || DP.t('episodes.empty')) + '</div>' +
        '<div class="k">' + DP.t('episodes.setting') + '</div><div>' + DP.esc(project.bible.setting || DP.t('episodes.empty')) + '</div>' +
        '<div class="k">' + DP.t('episodes.chapters') + '</div><div>' + DP.t('episodes.chapterCount', { count: DP.esc((project.chapters || []).length) }) + '</div></div>' : ''
    var cast = project.characters.length > 0
      ? '<div class="chips" style="margin-top:10px">' + project.characters.map(function (item) {
        return '<span class="chip">' + DP.esc(item.name) + (item.role ? ' · ' + DP.esc(item.role) : '') + '</span>'
      }).join('') + '</div>' : ''
    var scenes = project.scenes.length > 0
      ? '<div class="chips" style="margin-top:8px">' + project.scenes.map(function (item) {
        return '<span class="chip">' + DP.esc(item.name) + '</span>'
      }).join('') + '</div>' : ''
    var jobs = (state.detail && state.detail.jobs) || []
    var running = jobs.find(function (job) { return job.status === 'running' })
    var failed = jobs.find(function (job) { return job.status === 'failed' })
    return '<div class="episode-wrap">' +
      (running ? jobHtml(running) : '') +
      (failed && !running ? '<div class="message error" style="margin-bottom:12px">' + DP.t('episodes.lastFailure', { error: DP.esc(DP.runtimeText(failed.error || failed.type)) }) + '</div>' : '') +
      (!hasSource ? '<div class="media-note" style="margin-bottom:14px">' + DP.t('episodes.noSource') + '</div>' : '') +
      '<div class="panel"><div class="section-title"><strong>' + DP.t('episodes.mainPipeline') + '</strong><span class="muted">' + DP.t('episodes.mainPipelineHint') + '</span></div>' +
      '<div class="actions"><button class="btn" data-act="open-import">' + DP.t('project.import') + '</button>' +
      (hasSource ? '<button class="btn" data-act="ingest">' + DP.t('episodes.ingest') + '</button>' : '') +
      '<button class="btn" data-act="episodes">' + DP.t('episodes.planEpisodes') + '</button>' +
      '<button class="btn" data-act="story-all">' + DP.t('episodes.allStories') + '</button>' +
      '<button class="btn" data-act="script-all">' + DP.t('episodes.allScripts') + '</button>' +
      '<button class="btn" data-act="prompts">' + DP.t('episodes.prompts') + '</button></div>' + bible + '</div>' +
      '<div class="panel"><div class="section-title"><strong>' + DP.t('episodes.assets') + '</strong><span class="muted">' + DP.t('episodes.assetCounts', { characters: DP.esc(project.characters.length), scenes: DP.esc(project.scenes.length), props: DP.esc(project.props.length) }) + '</span></div>' +
      '<div class="actions"><button class="btn small" data-act="plan" data-kind="characters">' + DP.t('episodes.characters') + '</button>' +
      '<button class="btn small" data-act="plan" data-kind="scenes">' + DP.t('episodes.scenes') + '</button>' +
      '<button class="btn small" data-act="plan" data-kind="props">' + DP.t('episodes.props') + '</button></div>' + cast + scenes + '</div>' +
      '<div class="panel"><div class="section-title"><strong>' + DP.t('episodes.heading') + '</strong><span class="muted">' + DP.t('episodes.total', { count: DP.esc(episodes.length) }) + '</span></div>' +
      (episodes.length === 0 ? '<div class="empty">' + DP.t('episodes.none') + '</div>' : episodes.map(function (episode) { return episodeHtml(project, episode) }).join('')) + '</div></div>'
  }

  function renderEmbed() {
    var url = (state.data && state.data.settings && state.data.settings.embedUrl) || ''
    if (!url) return '<div class="episode-wrap"><div class="empty">' + DP.t('embed.empty') + '</div></div>'
    return '<iframe src="' + DP.esc(url) + '" title="' + DP.esc(DP.t('embed.title')) + '" style="border:0;width:100%;height:100%;background:#0a0c12"></iframe>'
  }

  function jobPill(job) {
    var total = Math.max(1, Number(job.progress && job.progress.total) || 1)
    var done = Math.max(0, Number(job.progress && job.progress.done) || 0)
    var percent = Math.min(100, Math.round(done * 100 / total))
    return '<div class="cv-job"><div class="cv-job-top"><strong>' + DP.esc(DP.runtimeText(job.type)) + '</strong><span>' + DP.esc(DP.runtimeText((job.progress && job.progress.label) || DP.t('job.running'))) + ' · ' + done + '/' + total + '</span></div>' +
      '<div class="progress"><span style="width:' + percent + '%"></span></div>' +
      '<button class="btn small" data-act="cancel-job" data-job="' + DP.esc(job.id) + '">' + DP.t('jobPill.cancel') + '</button></div>'
  }

  function renderTools() {
    var backend = (state.detail && state.detail.backend) || {}
    var status = backend.status || (state.data && state.data.backend) || {}
    var toolsUrl = backend.toolsUrl || ''
    var home = status.homeUrl || (status.url ? status.url + '/' : '')
    if (!status.enabled) {
      return '<div class="episode-wrap"><div class="empty">' + DP.t('tools.disabled') + '<div class="actions" style="justify-content:center;margin-top:12px"><button class="btn primary" data-act="nav" data-view="settings">' + DP.t('action.goToSettings') + '</button></div></div></div>'
    }
    if (!status.running) {
      return '<div class="episode-wrap"><div class="panel"><h2>' + DP.t('tools.heading') + '</h2><div class="hint">' + DP.esc(DP.runtimeText(status.detail || '')) + '</div>' +
        '<div class="kv" style="margin-top:12px"><div class="k">' + DP.t('tools.backendUrl') + '</div><div>' + DP.esc(status.url || '') + '</div>' +
        '<div class="k">' + DP.t('tools.repo') + '</div><div>' + DP.esc(status.repo || DP.t('tools.repoMissing')) + '</div>' +
        '<div class="k">' + DP.t('tools.frontendDist') + '</div><div>' + DP.esc(status.frontendDist || '') + DP.t(status.frontendExists ? 'tools.found' : 'tools.notFound') + '</div>' +
        '<div class="k">' + DP.t('tools.log') + '</div><div>' + DP.esc(status.logFile || '') + '</div></div>' +
        '<div class="actions" style="margin-top:14px"><button class="btn primary" data-act="backend-start">' + DP.t('tools.start') + '</button>' +
        '<button class="btn" data-act="nav" data-view="settings">' + DP.t('nav.settings') + '</button>' +
        (home ? '<a class="btn" href="' + DP.esc(home) + '" target="_blank" rel="noreferrer">' + DP.t('action.openInNewWindow') + '</a>' : '') + '</div></div></div>'
    }
    if (!toolsUrl) {
      return '<div class="episode-wrap"><div class="panel"><h2>' + DP.t('tools.started') + '</h2><div class="hint">' + DP.esc(DP.runtimeText(status.detail || '')) + '</div>' +
        '<div class="field" style="margin-top:12px;max-width:520px"><label>' + DP.t('tools.existingProject') + '</label><input id="backend-project-id" placeholder="' + DP.esc(DP.t('tools.projectPlaceholder')) + '" /></div>' +
        '<div class="actions" style="margin-top:12px"><button class="btn primary" data-act="backend-map">' + DP.t('tools.mapProject') + '</button>' +
        '<a class="btn" href="' + DP.esc(home) + '" target="_blank" rel="noreferrer">' + DP.t('tools.open') + '</a>' +
        '<button class="btn" data-act="backend-stop">' + DP.t('tools.stop') + '</button></div></div></div>'
    }
    return '<div class="tools-shell">' +
      '<div class="tools-bar"><strong>' + DP.t('tools.heading') + '</strong><span class="muted">' + DP.t('tools.loginHint') + '</span>' +
      '<a class="btn small" href="' + DP.esc(toolsUrl) + '" target="_blank" rel="noreferrer">' + DP.t('action.openInNewWindow') + '</a>' +
      '<button class="btn small" data-act="backend-stop">' + DP.t('tools.stop') + '</button></div>' +
      '<iframe class="tools-frame" src="' + DP.esc(toolsUrl) + '" title="' + DP.esc(DP.t('tools.heading')) + '"></iframe></div>'
  }

  function renderProject() {
    var project = DP.projectOf()
    if (!project) return '<div class="page"><div class="panel"><div class="empty">' + DP.t('loading.project') + '</div></div></div>'
    var jobs = (state.detail && state.detail.jobs) || []
    var running = jobs.find(function (job) { return job.status === 'running' })
    var body = state.projectTab === 'episodes'
      ? renderEpisodes(project)
      : state.projectTab === 'tools'
        ? renderTools(project)
        : state.projectTab === 'embed'
          ? renderEmbed()
          : DP.renderCanvas(project)
    return '<div class="project-shell">' + projectTop(project) + '<div class="project-body">' + body +
      (running ? jobPill(running) : '') +
      (state.message ? '<div class="project-toast"><div class="message ' + DP.esc(state.message.kind) + '">' + DP.esc(DP.messageText(state.message)) + '</div></div>' : '') + '</div></div>'
  }

  function renderSettings() {
    var data = state.data || {}
    var settings = data.settings || {}
    var tos = data.tos || {}
    var backend = data.backend || {}
    var models = state.models || { providers: [] }
    var selected = settings.textSelection ? settings.textSelection.provider + '|' + settings.textSelection.model : 'auto'
    var options = ['<option value="auto">' + DP.t('settings.followDefault') + (data.defaultSelection ? DP.t('settings.defaultSelection', { model: DP.esc(data.defaultSelection.provider + ' / ' + data.defaultSelection.model) }) : '') + '</option>']
    ;(models.providers || []).forEach(function (provider) {
      ;(provider.models || []).forEach(function (model) {
        var value = provider.id + '|' + model.id
        options.push('<option value="' + DP.esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + DP.esc(provider.name) + ' / ' + DP.esc(model.name) + '</option>')
      })
    })
    var media = data.media || { available: false, detail: DP.t('runtime.error.mediaNotConnected') }
    var lastError = backend.agentTools && backend.agentTools.lastError
      ? DP.t('backend.lastError', { error: DP.esc(DP.runtimeText(backend.agentTools.lastError)) })
      : ''
    return '<div class="panel"><h2>' + DP.t('settings.heading') + '</h2><div class="form">' +
      '<div class="row2"><div class="field"><label>' + DP.t('settings.textModel') + '</label><select id="set-model">' + options.join('') + '</select></div>' +
      '<div class="field"><label>' + DP.t('settings.aspect') + '</label><select id="set-aspect">' + ['9:16', '16:9', '1:1', '4:3', '3:4', '4:5', '21:9'].map(function (value) {
        return '<option value="' + value + '"' + (settings.aspectRatio === value ? ' selected' : '') + '>' + value + '</option>'
      }).join('') + '</select></div></div>' +
      '<div class="row2"><div class="field"><label>' + DP.t('settings.episodes') + '</label><input id="set-episodes" type="number" min="1" max="200" value="' + DP.esc(settings.targetEpisodes || 12) + '" /></div>' +
      '<div class="field"><label>' + DP.t('settings.beats') + '</label><input id="set-beats" type="number" min="4" max="80" value="' + DP.esc(settings.targetBeats || 18) + '" /></div></div>' +
      '<div class="row3"><div class="field"><label>' + DP.t('settings.imageModel') + '</label><input id="set-image-model" value="' + DP.esc(settings.imageModel || '') + '" placeholder="' + DP.esc(DP.t('settings.imageModelPlaceholder')) + '" /></div>' +
      '<div class="field"><label>' + DP.t('settings.videoModel') + '</label><input id="set-video-model" value="' + DP.esc(settings.videoModel || '') + '" placeholder="' + DP.esc(DP.t('settings.videoModelPlaceholder')) + '" /></div>' +
      '<div class="field"><label>' + DP.t('settings.ttsModel') + '</label><input id="set-tts-model" value="' + DP.esc(settings.ttsModel || '') + '" placeholder="' + DP.esc(DP.t('settings.ttsModelPlaceholder')) + '" /></div></div>' +
      '<div class="row2"><div class="field"><label>' + DP.t('settings.ttsVoice') + '</label><input id="set-tts-voice" value="' + DP.esc(settings.ttsVoice || 'alloy') + '" /></div>' +
      '<div class="field"><label>' + DP.t('settings.mediaConcurrency') + '</label><input id="set-media-concurrency" type="number" min="1" max="8" value="' + DP.esc(settings.mediaConcurrency || 2) + '" /></div></div>' +
      '<div class="field"><label>' + DP.t('settings.workspace') + '</label><input id="set-workspace" value="' + DP.esc(settings.workspaceDir || data.workspaceDir || '') + '" /></div>' +
      '<div class="field"><label>' + DP.t('settings.embed') + '</label><input id="set-embed" value="' + DP.esc(settings.embedUrl || '') + '" placeholder="' + DP.esc(DP.t('settings.embedPlaceholder')) + '" /><div class="hint">' + DP.t('settings.embedHint') + '</div></div>' +
      '<div class="actions"><button class="btn primary" data-act="save-settings">' + DP.t('settings.save') + '</button></div></div></div>' +
      '<div class="panel"><h2>' + DP.t('gateway.heading') + '</h2><div class="kv">' +
      '<div class="k">' + DP.t('settings.textModel') + '</div><div>' + (settings.textSelection ? DP.esc(settings.textSelection.provider + ' / ' + settings.textSelection.model) : DP.t('gateway.harnessDefault')) + '</div>' +
      '<div class="k">' + DP.t('gateway.media') + '</div><div><span class="dot ' + (media.available ? 'ok' : 'warn') + '"></span> ' + DP.esc(DP.runtimeText(media.detail || (media.available ? DP.t('gateway.connected') : DP.t('gateway.disconnected')))) + '</div>' +
      '<div class="k">' + DP.t('gateway.ownershipLabel') + '</div><div>' + DP.t('gateway.ownership') + '</div>' +
      '<div class="k">' + DP.t('settings.dataDirectory') + '</div><div>' + DP.esc(data.workspaceDir || '') + '</div></div>' +
      '<div class="media-note" style="margin-top:12px">' + DP.t('gateway.localFiles') + '</div></div>' +
      '<div class="panel"><h2>' + DP.t('tos.heading') + '</h2>' +
      '<div class="hint" style="margin-bottom:12px">' + DP.t('tos.hint') + '</div>' +
      '<div class="form">' +
      '<div class="row2"><div class="field"><label>' + DP.t('tos.enabled') + '</label><select id="set-tos-enabled"><option value="0"' + (!tos.enabled ? ' selected' : '') + '>' + DP.t('option.disabled') + '</option><option value="1"' + (tos.enabled ? ' selected' : '') + '>' + DP.t('option.enabled') + '</option></select></div>' +
      '<div class="field"><label>' + DP.t('tos.region') + '</label><input id="set-tos-region" value="' + DP.esc(tos.region || 'cn-beijing') + '" placeholder="cn-beijing" /></div></div>' +
      '<div class="row2"><div class="field"><label>' + DP.t('tos.bucket') + '</label><input id="set-tos-bucket" value="' + DP.esc(tos.bucket || '') + '" placeholder="my-bucket" /></div>' +
      '<div class="field"><label>' + DP.t('tos.endpoint') + '</label><input id="set-tos-endpoint" value="' + DP.esc(tos.endpoint || '') + '" placeholder="' + DP.esc(DP.t('tos.endpointPlaceholder')) + '" /></div></div>' +
      '<div class="row3"><div class="field"><label>' + DP.t('tos.prefix') + '</label><input id="set-tos-prefix" value="' + DP.esc(tos.prefix || 'drama/') + '" /></div>' +
      '<div class="field"><label>' + DP.t('tos.publicUrl') + '</label><input id="set-tos-public" value="' + DP.esc(tos.publicBaseUrl || '') + '" placeholder="https://cdn.example.com" /></div>' +
      '<div class="field"><label>' + DP.t('tos.frame') + '</label><select id="set-tos-frame"><option value="0"' + (tos.useForVideoFrame === false ? ' selected' : '') + '>' + DP.t('option.disabled') + '</option><option value="1"' + (tos.useForVideoFrame !== false ? ' selected' : '') + '>' + DP.t('option.enabled') + '</option></select></div></div>' +
      '<div class="row3"><div class="field"><label>' + DP.t('tos.accessKey') + '</label><input id="set-tos-ak" type="password" placeholder="' + DP.esc(DP.t(tos.hasAccessKey ? 'settings.secretSaved' : 'settings.secretMissing')) + '" autocomplete="off" /></div>' +
      '<div class="field"><label>' + DP.t('tos.secretKey') + '</label><input id="set-tos-sk" type="password" placeholder="' + DP.esc(DP.t(tos.hasSecretKey ? 'settings.secretSaved' : 'settings.secretMissing')) + '" autocomplete="off" /></div>' +
      '<div class="field"><label>' + DP.t('tos.sessionToken') + '</label><input id="set-tos-token" type="password" placeholder="' + DP.esc(DP.t(tos.hasSessionToken ? 'settings.secretSaved' : 'settings.secretMissing')) + '" autocomplete="off" /></div></div>' +
      '<div class="actions"><button class="btn primary" data-act="save-tos">' + DP.t('tos.save') + '</button>' +
      '<button class="btn" data-act="test-tos">' + DP.t('tos.test') + '</button>' +
      '<button class="btn danger" data-act="clear-tos">' + DP.t('tos.clear') + '</button></div>' +
      '<div class="hint">' + DP.t('settings.status', { detail: DP.esc(DP.runtimeText(tos.detail || DP.t('option.disabled'))) }) + DP.t('tos.credentialHint') + '</div>' +
      '</div></div>' +
      '<div class="panel"><h2>' + DP.t('backend.heading') + '</h2>' +
      '<div class="hint" style="margin-bottom:12px">' + DP.t('backend.hint') + '</div>' +
      '<div class="form">' +
      '<div class="row2"><div class="field"><label>' + DP.t('backend.enabled') + '</label><select id="set-backend-enabled"><option value="0"' + (!backend.enabled ? ' selected' : '') + '>' + DP.t('option.disabled') + '</option><option value="1"' + (backend.enabled ? ' selected' : '') + '>' + DP.t('option.enabled') + '</option></select></div>' +
      '<div class="field"><label>' + DP.t('backend.autoStart') + '</label><select id="set-backend-autostart"><option value="0"' + (backend.autoStart === false ? ' selected' : '') + '>' + DP.t('option.noAutoStart') + '</option><option value="1"' + (backend.autoStart !== false ? ' selected' : '') + '>' + DP.t('option.autoStart') + '</option></select></div></div>' +
      '<div class="row2"><div class="field"><label>' + DP.t('backend.url') + '</label><input id="set-backend-url" value="' + DP.esc(backend.url || 'http://127.0.0.1:8780') + '" /></div>' +
      '<div class="field"><label>' + DP.t('backend.repo') + '</label><input id="set-backend-repo" value="' + DP.esc(backend.repo || '') + '" placeholder="' + DP.esc(DP.t('backend.repoPlaceholder')) + '" /></div></div>' +
      '<div class="row2"><div class="field"><label>' + DP.t('backend.dist') + '</label><input id="set-backend-dist" value="' + DP.esc(backend.frontendDist || '') + '" placeholder="' + DP.esc(DP.t('backend.distPlaceholder')) + '" /></div>' +
      '<div class="field"><label>' + DP.t('backend.prefix') + '</label><input id="set-backend-prefix" value="' + DP.esc(backend.prefix || 'dsh_') + '" /></div></div>' +
      '<div class="field"><label>' + DP.t('backend.apiKey') + '</label><input id="set-backend-key" type="password" placeholder="' + DP.esc(DP.t(backend.hasApiKey ? 'settings.secretSaved' : 'settings.backendKeyMissing')) + '" autocomplete="off" /></div>' +
      '<div class="actions"><button class="btn primary" data-act="save-backend">' + DP.t('backend.save') + '</button>' +
      '<button class="btn" data-act="backend-start">' + DP.t('backend.start') + '</button>' +
      '<button class="btn" data-act="backend-stop">' + DP.t('backend.stop') + '</button>' +
      '<button class="btn" data-act="backend-refresh-tools">' + DP.t('backend.refreshTools') + '</button>' +
      '<a class="btn" href="' + DP.esc(backend.homeUrl || 'http://127.0.0.1:8780/') + '" target="_blank" rel="noreferrer">' + DP.t('backend.open') + '</a></div>' +
      '<div class="hint">' + DP.t('backend.toolsHint', { count: DP.esc(String((backend.agentTools && backend.agentTools.registered) || 0)), error: lastError }) + '</div>' +
      '<div class="hint">' + DP.t('settings.status', { detail: DP.esc(DP.runtimeText(backend.detail || '')) }) + DP.t('backend.statusHint') + '</div>' +
      '</div></div>'
  }

  function renderImport() {
    return '<div class="modal-mask" data-act="close-import"><div class="modal" data-no-close="true"><h2>' + DP.t('import.heading') + '</h2>' +
      '<div class="hint">' + DP.t('import.hint') + '</div>' +
      '<div class="form"><div class="field"><label>' + DP.t('import.file') + '</label><input id="import-file" type="file" accept=".txt,.md,text/plain,text/markdown" /></div>' +
      '<div class="field"><label>' + DP.t('import.source') + '</label><textarea id="import-source" class="tall" placeholder="' + DP.esc(DP.t('import.sourcePlaceholder')) + '"></textarea></div>' +
      '<div class="actions"><button class="btn primary" data-act="import-parse">' + DP.t('import.parse') + '</button>' +
      '<button class="btn" data-act="import-save">' + DP.t('import.save') + '</button><button class="btn" data-act="close-import">' + DP.t('action.cancel') + '</button></div></div></div></div>'
  }

  function render() {
    if (!state.data) {
      DP.app.innerHTML = '<div class="page"><div class="panel"><div class="empty">' + DP.t('loading.app') + '</div></div></div>'
      return
    }
    var html
    if (state.view === 'settings') html = page(renderSettings())
    else if (!state.currentId) html = page(renderProjects())
    else html = renderProject()
    DP.app.innerHTML = html + (state.importOpen ? renderImport() : '')
    if (state.currentId && state.projectTab === 'canvas' && state.view !== 'settings') {
      setTimeout(function () { DP.renderCanvasAfter() }, 0)
    }
  }

  DP.render = render
  DP.pageTop = pageTop
  DP.statusBar = statusBar
  DP.renderImport = renderImport
  DP.renderSettings = renderSettings
  DP.renderProjects = renderProjects
  DP.renderEpisodes = renderEpisodes
})()
