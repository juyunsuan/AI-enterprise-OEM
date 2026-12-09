# 创作（AWBotDSH 默认插件）

AWBotDSH / DeepSeek Harness 的短剧生产插件。侧边栏入口「创作」，把小说做成：

**小说 → 设定集 → 分集 → 故事 → 剧本/分镜 → 人物卡/场景 → 首帧 → 视频 → 配音/字幕 → 成片**

## 界面入口

首页是卡片式入口，与智慧分析保持一致：

- **工具**：直接打开插件内置的原生工具箱（21 个工具），不需要先建项目。
- **影视画布**：只有画布需要先建 / 选择项目；进入项目后包含「画布 / 剧集 / 提示词预设」。
- **ComfyUI**：直接打开插件内置的 ComfyUI 工作台（节点编辑、AI 操作、改动历史、图片库、任务队列）；连接地址在面板的「连接设置」里配置。

## 当前阶段

- Agent 主入口：16 个 `drama_*` 工具 + `aipdd-drama` Skill，可从空项目或小说开始，一路跑到成片；首页「工具」卡片进入插件内置的原生工具箱（21 个工具），不依赖 Python 后端或外部项目。
- 已实现：**先建空项目 → 进画布 → 从小说导入或直接编排**；核心画布（暗色、点阵背景、浮动工具栏、节点卡片、贝塞尔连线、缩放/平移/小地图、节点位置持久化）；小说解析、分集、故事、剧本、人物/场景/道具、首帧与视频提示词、人物定妆照、场景图、首帧、逐镜视频、配音+字幕、本机 ffmpeg 合成、Markdown 导出、后台任务与进度。
- 项目级「提示词预设」：故事文风、分镜约束、首帧 / 人物 / 场景 / 视频画面风格可查看、编辑、恢复默认，保存在项目的 `project.json`，生成链路即时使用。
- 文本走 DSH 模型网关；图片 / 视频 / 语音**可选**走 AWBotDSH AIPDD 多模态插件（`dsh-awbotdsh-aipdd`）网关。未安装该插件时，面板、项目存储、本地后端与文本链路照常工作，只有媒体阶段提示接入。本插件不保存模型 Key、不自建模型网关。
- 所有图片、视频、配音、字幕、成片都下载/写入本地项目目录；项目里只保存本地相对路径。
- 可选火山 TOS：需要公网 URL 的场景（如视频首帧）可自动上传并回传预签名 URL；也可以让 Agent 调 `drama_tos` 上传任意产物。
- 预留「原样画布」：设置页填写当前 AIPDD 画布地址后，项目页会出现「原样画布」tab，直接 iframe 嵌入当前系统的画布；留空则使用内置核心画布。

## 界面语言

- 复用宿主的「设置 → 语言」，不另加语言开关。侧栏「创作」、设置项、工作台、画布、工具页和操作提示均提供中文 / English；宿主选用其他语言时，本插件界面回退英文。
- 切换语言只改变界面文案，不翻译用户的小说、故事、剧本或提示词；未保存的输入内容、焦点和选区保持不变。
- 嵌入的原生 AIPDD 页面仍使用其自身的语言能力，由被嵌入页面负责。

## 模型

- 文本：走宿主 `ctx.llm`。默认跟随 Harness 的默认模型；也可以在「设置 → 创作」里固定 provider/model。
- 媒体（可选）：通过 `ctx.get('aipddMedia')?.api` 复用 AIPDD 网关客户端与 `AIPDD_API_KEY`；该服务来自其它插件，未接入时媒体能力明确不可用，不阻塞插件启动；图片生成/编辑、`/videos`、`/audio/speech` 都由 AIPDD 多模态插件负责。没有 Key 时媒体阶段会明确提示配置位置，不伪造产物。
- 成片增强（可选）：通过 `ctx.get('aipddMedia')?.volc` 复用 MediaKit 客户端与 `VOLCENGINE_MEDIAKIT_API_KEY` / `VOLCENGINE_API_KEY`；`drama_media(kind='enhance', engine='auto')` 有 MediaKit 凭据时走云端，否则用本机 ffmpeg 放大并轻度锐化。`engine='local'` 强制本机，`engine='volc'` 强制 MediaKit；MediaKit 是独立付费能力，调用前需用户确认。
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
| `drama_research` | 按关键词搜索小红书/抖音/公众号公开内容做选题调研；只读、按次计费，不下载素材、不判断版权 |
| `drama_status` | 任务状态 |
| `drama_cancel` | 取消任务 |

`drama_run` 默认只跑文本主链；`through=media/final` 会消耗 AIPDD 图片/视频/语音额度，执行前应先向用户确认。

另注册 `aipdd-drama` Skill，告诉模型按主链顺序调用。

## 原生工具箱（21 个工具）

首页「工具」卡片打开插件内置的原生工具箱，不需要先建画布项目；没有项目时自动使用隐藏的「工具空间」保存上传与产物，该空间不会出现在影视画布项目列表。工具箱全部 TypeScript 实现，不依赖 Python 源码目录、uv 或外部系统：

- 文本类：短视频口播稿、公众号文章、渠道短视频、音视频提取文案、视频反推剧本。
- 图片/视频类：视频复刻、混剪、口播智能剪辑、一句话生成、对口型、换人、换产品、视频/图片去水印。
- 音频/音乐：人声复刻、视频配音、音乐创作。
- 本地渲染：白板动画、科普讲解、动效大片（随包 Chromium 逐帧截图 + ffmpeg 编码）。
- 换脸直播：本机引擎控制面板（引擎未安装时在 设置 → 环境检测 中提示）。

文本走 DSH 模型网关；图片/视频/语音/ASR/音乐走 AIPDD 多模态与算力网关；本地成片用 ffmpeg 和随包 Chromium。参考视频/音频等需要公网地址的云端能力会使用火山 TOS（在设置里配置）。同一套实现同时注册为 Agent 工具 `aipdd_drama_<kind>`，上传字段传本机绝对路径。

## 提示词预设

项目页「提示词预设」tab 管理本项目生成链路使用的提示词片段：

- 文本生成：`story.style`（故事文风）、`script.style`（分镜约束）追加到对应系统提示词。
- 图片生成：`firstFrame.style`（首帧）、`portrait.style`（人物定妆照）、`scene.style`（场景图）追加到图片提示词。
- 视频生成：`video.style`（视频运动风格）追加到逐镜视频提示词。

覆盖值保存在项目 `project.json` 的 `prompts`；恢复默认即删除对应覆盖，不会改写内置默认文本。

## ComfyUI

首页「ComfyUI」卡片直接打开插件内置的 ComfyUI 工作台，不再依赖另装 `dsh-comfyui-web`：

- 内嵌 ComfyUI Web（默认 `http://127.0.0.1:8188`），支持改动历史、图片库、任务队列、连接设置与本机启动入口。
- 面板通过 `mcp__comfyui__*` 工具让 Agent 读取/修改/运行当前工作流；桥接资源随包分发在 `assets/comfyui/`。
- 宿主端注册 `/dsh-comfyui/api`、`/dsh-comfyui/events`、`/dsh-comfyui/media` 路由，配置与任务数据落在 `$DSH_HOME/comfyui/`。
- 需要先在本机启动 ComfyUI；首次使用按面板提示配置 ComfyUI 前端目录或 `custom_nodes`。
- ComfyUI 未在 DSH 启动时运行也没关系：从面板启动或打开面板后，宿主会重试连接并自动注册 `mcp__comfyui__*` 工具。
- 主工作台的 ComfyUI 面板使用独立的本地会话；图片库和画布写租约与对话右侧的 ComfyUI 面板相互隔离。需要和某次对话共享任务/图片库时，从该对话右侧的 ComfyUI 面板操作。
- 本集成移植自 MIT 许可的 [dsh-comfyui-web](https://github.com/mangfufu/dsh-comfyui-web) 0.5.19，源码与桥接资源保留在其原始许可下。
- 如果之前单独安装过 `dsh-comfyui-web`，请卸载后再启用新版「创作」插件，避免两边注册同一组 `/dsh-comfyui/*` 路由和 `mcp__comfyui__*` 工具。

## 与 AIPDD-VectCut 插件的分工

剪辑不在本插件里重做：默认插件 **AIPDD-VectCut**（`@aipdd/dsh-awbotdsh-vectcut`）已经提供 13 个纯本地 `vectcut_*` 工具（建项目、探测素材、加片段/文字/字幕、保存并安装剪映 / CapCut 草稿）。

- 因此本插件的 MCP 桥接只注册 `aipdd_drama_*` 前缀，**故意不桥接后端同名 `vectcut_*`**（如 `vectcut_add_text`、`vectcut_save_draft`），避免与默认插件重名互相覆盖。
- 本插件的 `drama_media(compose)` 只做本机 ffmpeg 直连合成或写 `compose.json` 清单；需要可继续编辑的草稿时，用 `drama_assets` 取本地绝对路径后交给 `vectcut_*`。

## 数据

默认全部落 `$DSH_HOME/awbotdsh-media/`；项目目录可在「应用设置 → 目录设置」里改为本机任意绝对路径（`settings.json` 的 `workspaceDir`），改完即时生效：

```text
awbotdsh-media/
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
pnpm --filter @aipdd/dsh-awbotdsh-media check
pnpm --filter @aipdd/dsh-awbotdsh-media bundle
pnpm exec vitest run packages/client/awbotdsh-media/tests
pnpm --filter @aipdd/dsh-awbotdsh-media smoke
```

插件是 AWBotDSH 默认插件：已登记到 `DEFAULT_PROFILE_PLUGINS`、`@deepseek-ai/dsh-web-app` 依赖与 AIPDD 插件市场目录。新建的 `web` / `desktop` profile 会自动带上「创作」，无需手动安装。

## 边界

- 核心短剧链路纯 Node，不依赖 Python；ComfyUI 面板作为内置可选工作台，未启动 ComfyUI 时不影响短剧主链；ffmpeg 用于本地成片，随包 Chromium 用于白板/讲解/动效渲染。工具箱与 Agent 工具都不再引用任何外部源码目录或 Python 后端。
- 文本模型调用消耗宿主模型额度；图片 / 视频 / 语音消耗 AIPDD 额度；执行 `drama_run(through=media|final)` 前先向用户确认。
- 删除项目会等待该项目任务取消并落为 `cancelled` 后再删除本地产物，必须显式确认。
- 插件卸载会取消并等待在途任务，关闭本插件启动的 MCP / 后端子进程，并撤回工具、路由、Skill 与 Client 槽位注册。
- TOS 只用于需要公网 URL 的场景；默认返回预签名 URL，桶无需公开读。使用自定义域名时再填「公有访问基础 URL」。
- 内置画布是核心主链复刻；要做到与当前 AIPDD 画布 100% 一致，使用设置页的「原样画布」地址嵌入当前系统。
