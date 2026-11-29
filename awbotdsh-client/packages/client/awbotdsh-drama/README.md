# 视频/短剧（AWBotDSH 默认插件）

AWBotDSH / DeepSeek Harness 的短剧生产插件。侧边栏入口「视频/短剧」，把小说做成：

**小说 → 设定集 → 分集 → 故事 → 剧本/分镜 → 人物卡/场景 → 首帧 → 视频 → 配音/字幕 → 成片**

## 当前阶段

- Agent 主入口：17 个 `drama_*` 工具 + `aipdd-drama` Skill，可从空项目或小说开始，一路跑到成片；开启当前系统工具页后还会把当前 AIPDD 系统里的 110 个 `aipdd_drama_*` 工具直接暴露给 Agent。
- 已实现：**先建空项目 → 进画布 → 从小说导入或直接编排**；核心画布（暗色、点阵背景、浮动工具栏、节点卡片、贝塞尔连线、缩放/平移/小地图、节点位置持久化）；小说解析、分集、故事、剧本、人物/场景/道具、首帧与视频提示词、人物定妆照、场景图、首帧、逐镜视频、配音+字幕、本机 ffmpeg 合成、Markdown 导出、后台任务与进度。
- 文本走 DSH 模型网关；图片 / 视频 / 语音走 **AWBotDSH AIPDD 多模态插件**（`dsh-awbotdsh-aipdd`）网关。本插件不保存模型 Key、不自建模型网关。
- 所有图片、视频、配音、字幕、成片都下载/写入本地项目目录；项目里只保存本地相对路径。
- 可选火山 TOS：需要公网 URL 的场景（如视频首帧）可自动上传并回传预签名 URL；也可以让 Agent 调 `drama_tos` 上传任意产物。
- 预留「原样画布」：设置页填写当前 AIPDD 画布地址后，项目页会出现「原样画布」tab，直接 iframe 嵌入当前系统的画布；留空则使用内置核心画布。

## 界面语言

- 复用宿主的「设置 → 语言」，不另加语言开关。侧栏「视频/短剧」、设置项、工作台、画布、工具页和操作提示均提供中文 / English；宿主选用其他语言时，本插件界面回退英文。
- 切换语言只改变界面文案，不翻译用户的小说、故事、剧本或提示词；未保存的输入内容、焦点和选区保持不变。
- 嵌入的原生 AIPDD 页面仍使用其自身的语言能力，由被嵌入页面负责。

## 模型

- 文本：走宿主 `ctx.llm`。默认跟随 Harness 的默认模型；也可以在「设置 → 视频/短剧」里固定 provider/model。
- 媒体：通过 Host 服务 `ctx.aipddMedia.api` 复用 AIPDD 网关客户端与 `AIPDD_API_KEY`；图片生成/编辑、`/videos`、`/audio/speech` 都由 AIPDD 多模态插件负责。没有 Key 时媒体阶段会明确提示配置位置，不伪造产物。
- 成片增强：通过 `ctx.aipddMedia.volc` 复用 MediaKit 客户端与 `VOLCENGINE_MEDIAKIT_API_KEY` / `VOLCENGINE_API_KEY`；`drama_media(kind='enhance', engine='auto')` 有 MediaKit 凭据时走云端，否则用本机 ffmpeg 放大并轻度锐化。`engine='local'` 强制本机，`engine='volc'` 强制 MediaKit；MediaKit 是独立付费能力，调用前需用户确认。
- OSS：可选火山 TOS，使用其 S3 兼容虚拟主机端点（`bucket.tos-s3-<region>.volces.com`，SigV4）。AK/SK 只存 DSH 凭据服务（`VOLC_TOS_ACCESS_KEY_ID` / `VOLC_TOS_SECRET_ACCESS_KEY` / `VOLC_TOS_SESSION_TOKEN`），不写 `settings.json`、不回显。

## 画布与当前 AIPDD 画布的关系

- 视觉：复用当前 AIPDD 画布的暗色 token（`#0a0c12` 画布、`#242426` 节点、`#5ba0ff` 强调色、14px 节点圆角、20px 点阵）和浮动工具栏/节点卡片/连线的交互习惯。
- 逻辑：按当前主链编排核心节点（小说 → 剧本 → 分镜 → 分镜板 → 图片 → 视频 → 配音 → 合成），节点操作直接调用本插件工具。
- 不在这一版复刻的高级节点（3D、技能节点、分组、导演台、视频操作面板等）后续按需补，或直接切到「原样画布」嵌入当前系统。

## 工具

| 工具 | 作用 |
| --- | --- |
| `drama_check` | 检查文本模型、AIPDD 媒体网关、TOS、工作区、项目数 |
| `drama_projects` | 列表 / 新建空项目 / 从本机 txt/md 导入 |
| `drama_project` | 详情 / 原文 / 保存原文 / 导出 / 删除（需 confirm） |
| `drama_ingest` | 解析小说，产设定集、人物、章节 |
| `drama_episodes` | 规划分集 |
| `drama_story` | 生成 / 优化 / 保存分集故事 |
| `drama_script` | 生成 beat 剧本与分镜 |
| `drama_plan` | 人物卡 / 场景 / 道具规划 |
| `drama_prompts` | 补齐首帧与视频提示词 |
| `drama_media` | 人物定妆照 / 场景图 / 首帧 / 逐镜视频 / 配音+字幕 / 合成 / 成片增强 |
| `drama_run` | 一键生产：`through=text/media/final`，自动补齐整条链路 |
| `drama_assets` | 列出项目本地文本与媒体产物路径 |
| `drama_models` | 列出 DSH 文本模型与 AIPDD 图片/视频/语音模型 |
| `drama_tos` | TOS 状态 / 测试 / 上传项目产物 |
| `drama_backend` | 当前系统后端状态 / 启停 / 项目列表 / 绑定项目与工具页 URL / 重新注册系统 Agent 工具 |
| `drama_status` | 任务状态 |
| `drama_cancel` | 取消任务 |

`drama_run` 默认只跑文本主链；`through=media/final` 会消耗 AIPDD 图片/视频/语音额度，执行前应先向用户确认。

另注册 `aipdd-drama` Skill，告诉模型按主链顺序调用。

## 完整工具页：接当前 AIPDD 后端

「设置 → 视频/短剧 → 当前系统工具页」按**本机源码 / uv 启动**落地（开发态口径）：

- 源码目录自动探测（含 `src/novelvideo` 的仓库，可用 `backendRepo` 指定）；启动优先 `<repo>/.venv/Scripts/novelvideo.exe api --port`，没有 venv 时退回 `uv run novelvideo api --port`，日志写 `$DSH_HOME/awbotdsh-drama/logs/backend.log`。
- 项目页「工具」tab 直接 iframe 当前系统的 `/projects/<id>/tools`，插件项目通过 `drama_backend(map)` 绑定到当前系统项目（默认前缀 `dsh_`）。
- 同一份配置还会拉起当前系统自带的 stdio MCP server（`python -m novelvideo.chat.aipdd_drama_mcp`），把 **110 个 `aipdd_drama_*`** 工具注册成同名 DSH Agent 工具（`deferLoading`，超时 300s），Agent 不用进页面就能调当前系统的图片/视频/音频/文案/发布工具。注册在后台进行，不阻塞宿主启动；失败可在设置页点「重新注册 Agent 工具」或调 `drama_backend(refresh-tools)`。
- API Key 只存 DSH 凭据服务（`AIPDD_DRAMA_API_KEY`）；当前系统是本地免登录模式时留空也能用。

## 与 AIPDD-VectCut 插件的分工

剪辑不在本插件里重做：默认插件 **AIPDD-VectCut**（`@aipdd/dsh-awbotdsh-vectcut`）已经提供 13 个纯本地 `vectcut_*` 工具（建项目、探测素材、加片段/文字/字幕、保存并安装剪映 / CapCut 草稿）。

- 因此本插件的 MCP 桥接只注册 `aipdd_drama_*` 前缀，**故意不桥接后端同名 `vectcut_*`**（如 `vectcut_add_text`、`vectcut_save_draft`），避免与默认插件重名互相覆盖。
- 本插件的 `drama_media(compose)` 只做本机 ffmpeg 直连合成或写 `compose.json` 清单；需要可继续编辑的草稿时，用 `drama_assets` 取本地绝对路径后交给 `vectcut_*`。

## 数据

全部落 `$DSH_HOME/awbotdsh-drama/`：

```text
awbotdsh-drama/
  settings.json
  jobs.json
  projects/<id>/
    project.json
    canvas.json
    source.txt
    characters/*-portrait.png
    scenes/*.png
    ep001/
      story.md
      script.json
      script.md
      frames/beat_001.png
      videos/beat_001.mp4
      audio/beat_001.mp3
      subtitles.srt
      final.mp4
      final.enhanced.mp4
      compose.json
    export/
      README.md
      ep001.md
      project.json
```

## 开发

```bash
# 在 deepseek-harness 仓库根目录
pnpm install
pnpm --filter @aipdd/dsh-awbotdsh-drama check
pnpm --filter @aipdd/dsh-awbotdsh-drama bundle
pnpm exec vitest run packages/client/awbotdsh-drama/tests
pnpm --filter @aipdd/dsh-awbotdsh-drama smoke
```

插件是 AWBotDSH 默认插件：已登记到 `DEFAULT_PROFILE_PLUGINS`、`@deepseek-ai/dsh-web-app` 依赖与 AIPDD 插件市场目录。新建的 `web` / `desktop` profile 会自动带上「视频/短剧」，无需手动安装。

## 边界

- 核心链路纯 Node，不依赖 Python、ComfyUI；ffmpeg 可选，仅用于合成成片，没有 ffmpeg 时写 `compose.json` 并保留逐段视频。只有开启「当前系统工具页」才会用到当前 AIPDD 的 Python 后端（本机源码 / uv）。
- 文本模型调用消耗宿主模型额度；图片 / 视频 / 语音消耗 AIPDD 额度；执行 `drama_run(through=media|final)` 前先向用户确认。
- 删除项目会等待该项目任务取消并落为 `cancelled` 后再删除本地产物，必须显式确认。
- 插件卸载会取消并等待在途任务，关闭本插件启动的 MCP / 后端子进程，并撤回工具、路由、Skill 与 Client 槽位注册。
- TOS 只用于需要公网 URL 的场景；默认返回预签名 URL，桶无需公开读。使用自定义域名时再填「公有访问基础 URL」。
- 内置画布是核心主链复刻；要做到与当前 AIPDD 画布 100% 一致，使用设置页的「原样画布」地址嵌入当前系统。
