# AIPDD 多模态与算力（AWBotDSH 默认插件）

该插件把 AIPDD、火山 AI MediaKit、方舟 Seedance/Seedream、**本系统算力广场**与 **NewAPI** 统一暴露给所有模型。AIPDD 部分只要配置 `AIPDD_API_KEY` 即可使用：

- 文本 LLM：`/chat/completions`
- 图片生成：`/images/generations`
- 图生图 / 图片编辑：`/images/edits`
- 视频生成：`/videos`
- 语音合成：`/audio/speech`
- 向量嵌入：`/embeddings`
- 决策模型：`/systemone`
- 语音识别 / ASR：`/audio/transcriptions`

默认地址是 `https://app.aipdd.work/api/v1`，测试/私有部署可用 `AIPDD_BASE_URL` 覆盖。

## 给其他插件的媒体服务

本插件在 Host 激活期间提供 `ctx.aipddMedia`，包含 `api`（AIPDD 网关）与 `volc`（MediaKit / 方舟）两组客户端。其他插件声明 `inject: ['aipddMedia']` 后即可直接调用，不需要动态导入本插件，也不会各存一份网关状态；服务与工具、Skill 注册一起随插件卸载而撤回。

## 工具

`aipdd_capabilities`、`aipdd_chat`、`aipdd_image_generate`、`aipdd_image_edit`、`aipdd_video_generate`、`aipdd_audio_speech`、`aipdd_embeddings`、`aipdd_systemone`、`aipdd_transcribe`、`aipdd_task_status`。

**火山 AI MediaKit 画质增强（可选独立 Key）**

- `volc_mediakit_capabilities`
- `volc_mediakit_upload`
- `volc_video_enhance`：标准版 / 专业版
- `volc_video_enhance_generative`：Diffusion 大模型版
- `volc_mediakit_task`
- `volc_mediakit_cancel`

这组工具读取 `VOLCENGINE_MEDIAKIT_API_KEY`（兼容 `VOLCENGINE_API_KEY`），与 AIPDD Key 分开。可自动把本机视频上传为 `mediakit://` 地址，再提交异步增强任务。

**AI MediaKit 全量媒体编辑**

- `volc_mediakit_catalog`：内置 98 个 MediaKit 端点目录
- `volc_mediakit_call`：按目录 slug 通用调用，自动上传本机视频/音频/图片
- 命名工具：字幕擦除、OCR 字幕、场景切分、语义切片、微短剧/影视高光、人像/绿幕抠图、故事线、剧本还原、解说视频、极智超清、口型对齐、动作捕捉、智能擦除
- `volc_maas_proxy`、`volc_doubao_audio_generate`、`volc_doubao_asr`：MediaKit Key 下的豆包语音能力

**火山方舟 Seedance / Seedream（独立 ARK_API_KEY）**

- `volc_ark_capabilities`
- `volc_seedance_generate`：直连 `/api/v3/contents/generations/tasks`，支持文生视频、首尾帧、参考图/视频/音频、编辑与延长
- `volc_seedream_generate`：直连 `/api/v3/images/generations`
- `volc_ark_video_task`：查询 Seedance 任务

Seedance/Seedream 使用 `ARK_API_KEY`（兼容 `VOLCENGINE_ARK_API_KEY`），**不能使用 MediaKit Key**。

**本系统算力广场（source=plaza）**

- `compute_sources`：查看平台算力广场和 NewAPI 是否已配置、Base URL、已授权模型、鉴权方式与模型数量
- `compute_models`：按关键词和能力列出模型；广场模型带 `endpoints`、`billing_unit`、`discount_rate`
- `compute_chat`、`compute_image_generate`、`compute_image_edit`、`compute_audio_speech`、`compute_transcribe`、`compute_embeddings`、`compute_video_generate`
- `compute_request`：直调任意 OpenAI 兼容端点，例如 `/rerank`、`/systemone`、`/videos/{id}`

插件优先复用 `awbotdsh-link` 已登录的平台地址和模型授权：站内 LocalAPI 的 `lk_` 会改走平台站点 `/v1`，不依赖 localhost；也可用 `AWBOTDSH_PLATFORM_KEY` 配 `ek_`。算力广场需要 `ek_` 或 `lk_`，AIPDD 的 `sk-` 不能用于广场。

**NewAPI 算力（source=newapi）**

- 同一组 `compute_*` 工具可切换 `source=newapi`
- 配置 `NEWAPI_BASE_URL`（可填 `https://host` 或 `https://host/v1`）与 `NEWAPI_API_KEY`（兼容 `NEWAPI_KEY` / `NEW_API_KEY`）
- 支持模型发现、对话、生图/改图、TTS、ASR、向量、`/v1/videos` 异步视频与任意 OpenAI 兼容端点

## Model Experience

模型先调用 `aipdd_capabilities` 可看到当前 Key 解锁的模型。算力广场与 NewAPI 先调用 `compute_sources`，再用 `compute_models` 选模型。其它工具会优先使用显式 `model`，否则从 `/models` 自动挑选对应模态；广场模型还会校验 `endpoints` 是否支持目标接口。图片、音频和 ASR 的本机输入必须使用绝对路径；生成的 URL 原样返回，base64 或二进制产物保存到 `$DSH_HOME/awbotdsh-aipdd/outputs/`。

## 自愈

只读请求遇到网络抖动、408、425、429、500、502、503、504 时最多自动重试 2 次，并遵守 `Retry-After`（上限 2 秒）。生成类 POST 仅在明确收到 429 时重试；5xx 或网络中断不重复提交，避免重复生成和计费。400、401、403、402、404、422 不重试，已有 `taskId` 时只重试查询。

## 边界

- API Key 只从凭据服务、进程环境或本机 `awbotdsh-link` 授权文件读取，不写入日志、工具输出或模型上下文。
- 算力广场 Base URL 优先复用 `awbotdsh-link` 的平台登录地址；`/v1` 请求只发往该固定站点。
- NewAPI Base URL 由 `NEWAPI_BASE_URL` 指定；`compute_request` 只接受相对路径，不能改成任意主机。
- 图片编辑与 ASR 使用本机文件，单图上限 20 MB，音视频上限 100 MB。
- 长任务会返回 `taskId`，AIPDD 用 `aipdd_task_status`、MediaKit 用 `volc_mediakit_task`、方舟用 `volc_ark_video_task`、算力广场/NewAPI 用 `compute_request` 的 GET 或 `compute_video_generate` 的 `waitMs` 继续查询。
