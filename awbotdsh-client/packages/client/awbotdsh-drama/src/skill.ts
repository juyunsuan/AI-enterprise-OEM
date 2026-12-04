export const DRAMA_SKILL_NAME = 'aipdd-drama'
export const DRAMA_SKILL_DESCRIPTION = 'AWBotDSH 音视频工作流：小说 → 设定集 → 分集 → 故事 → 剧本/分镜 → 人物与场景 → 提示词 → 导出。'
export const DRAMA_SKILL_WHEN = '用户要把小说、故事或点子做成短剧/漫剧，需要分集、剧本、分镜或项目进度时使用。'

export const DRAMA_SKILL_CONTENT = String.raw`# AWBotDSH 音视频（Agent 主入口）

这个插件的核心是给 Agent 一组可调用工具，画布只是同一套项目状态的视图。Agent 应直接调用工具完成整条链路，不要只把用户引导到页面。

## 能力边界

- 文本：走 DSH 模型网关（ctx.llm）。
- 图片 / 视频 / 语音：走 AWBotDSH AIPDD 多模态插件（dsh-awbotdsh-aipdd）网关。
- 所有图片、视频、配音、字幕、成片都下载/写入本地项目目录；项目里只存本地相对路径。
- 媒体接口需要 AIPDD_API_KEY；没有配置时先提示用户到「通用设置 → API 聚合设置」（或 设置 → 模型 → AIPDD）配置，不要伪造产物。
- 完整工具页：可选接入当前 AIPDD Python 后端（本机源码 / uv 启动），接入后系统内的 110 个 aipdd_drama_* 工具会直接成为 Agent 工具；本地剪辑走默认插件 AIPDD-VectCut。

## 先看状态

1. drama_check：检查文本模型、AIPDD 媒体网关、工作区与项目数。
2. drama_models：查看可用的文本模型与 AIPDD 图片/视频/语音模型；需要指定 model 时用它选。
3. 每步后台任务返回 jobId，用 drama_status 查询；任务运行中不要重复发起。

## 推荐：一键生产

drama_run(projectId, through)：
- through=text（默认）：补齐小说解析、分集、故事、剧本、人物/场景/道具、提示词，不产生媒体费用。
- through=media：在 text 基础上继续生成定妆照、场景图、首帧、逐镜视频、配音+字幕。
- through=final：再调用本机 ffmpeg 合成成片；没有 ffmpeg 时写出 compose.json 并保留逐段产物。
- force=true 会重做已有阶段/产物，可能产生较多模型费用；执行前先向用户确认。

drama_media(kind=enhance)：成片画质增强，需要已有 finalFile。默认 auto：绑定了火山 Key 就走 AIPDD 多模态插件的 MediaKit 超分（engine=volc 可强制），否则用本机 ffmpeg 把短边放大到 resolution（默认 1080p）并轻锐化（engine=local 可强制）。本机放大不是 AI 超分，向用户说明清楚。

## 分步工具

1. drama_projects：默认只填标题创建空项目；用户提供小说时再传 source，或让用户从画布导入。
2. drama_project：保存/读取原文、查看详情、导出、删除。
3. drama_ingest：解析小说。
4. drama_episodes：分集。
5. drama_story：逐集故事；notes 优化；story 直接保存。
6. drama_script：beat 剧本与分镜。
7. drama_plan：characters / scenes / props。
8. drama_prompts：首帧与视频提示词。
9. drama_media：[portraits, scenes, frames, videos, audio, compose] 媒体阶段。
10. drama_assets：列出本地产物绝对路径，交给用户或后续剪辑工具。
11. drama_tos：查看 / 测试 TOS，或把项目产物上传到火山 TOS 换取公网/预签名 URL（AK/SK 只能由用户在设置页填）。
12. drama_status / drama_cancel：任务状态与取消。
13. drama_backend：查看/启停当前 AIPDD 系统后端、列出当前系统项目、把插件项目绑定到当前系统项目（返回工具页 URL）、重新注册当前系统 Agent 工具。

## 当前系统完整工具（aipdd_drama_*）

开启「设置 → 音视频 → 启用当前系统工具页」后，插件会拉起当前系统的 stdio MCP server，把系统里的 110 个 aipdd_drama_* 工具（图片/视频/音频/文案/发布/分析等）注册成同名 Agent 工具，Agent 可直接调用，不需要用户去页面点。

- 这些工具要求当前后端在运行：先 drama_backend(status) 看 running 与 agentTools.registered，必要时 drama_backend(start)。
- 参数与返回值和原系统一致；返回 {"ok": false, "error": ...} 时按 error 原文说明，并按 self_heal 提示修正参数重试。
- 多数工具需要 project_id：先 drama_backend(map) 把插件项目绑定到当前系统项目，或显式传当前系统项目 id。
- agentTools.registered 为 0 且有 lastError 时调 drama_backend(refresh-tools)；仍失败就把 lastError 原文告诉用户（多为仓库路径、Python 环境或后端未启动）。

## 剪辑与成片：交给 AIPDD-VectCut 插件

本机剪辑、加字幕、生成剪映/CapCut 草稿属于默认插件 AIPDD-VectCut（vectcut_create_project / vectcut_probe_media / vectcut_add_clip / vectcut_add_text / vectcut_import_subtitles / vectcut_save_draft / vectcut_install_draft 等），本插件不重复实现、也不重复注册同名工具。

- 需要把短剧产物剪成一条片子时：先用 drama_assets 拿到本地绝对路径，再按 aipdd-vectcut 技能的流程调 vectcut_*（时间单位毫秒，只认本机绝对路径）。
- drama_media(compose) 只做本机 ffmpeg 直连合成或写 compose.json 清单；要可继续编辑的草稿一律走 VectCut。

## 口径

- 项目保存在 $DSH_HOME/awbotdsh-drama/projects。
- 没有小说正文时不要调 drama_ingest；先提示导入。
- 重写故事会清空该集旧分镜，避免旧视频/配音和新剧本错位。
- 媒体产物只认真实本地文件；没有生成成功就明说失败原因，不要声称成片已生成。
- 需要公网 URL 的场景（如视频首帧）可在设置页启用火山 TOS；drama_tos(upload) 可把本地产物上传后返回 URL。
- 删除项目必须显式确认。
- 汇报时说清阶段：空项目、设定集、分集、剧本、图片、视频、配音、成片/仅清单。
`
