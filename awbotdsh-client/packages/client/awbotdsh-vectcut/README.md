# AIPDD-VectCut

AWBotDSH 的默认本地剪辑插件。它把本机视频、图片、音频和 SRT/VTT 字幕组织成时间线，并写出剪映专业版或 CapCut 可打开的草稿目录。

插件不登录 VectCut，不上传素材，不调用云渲染、AI 生成、配音、ASR、平台抓取、OSS、MCP 或任何 HTTP 接口。运行期只访问本机文件。

## 能力

- 视频/图片/音频导入、时间线定位、裁剪、变速、音量、淡入淡出、缩放、位移和旋转。
- 标题/普通文字、字号、颜色、粗体、背景色和位置。
- SRT/VTT 字幕文件导入。
- 同轨重叠时自动分配下一条同类轨道。
- 保存剪映 10、剪映旧版或 CapCut 旧版草稿，并可复制到本机编辑器草稿目录。
- 运行时注册 `aipdd-vectcut` Skill，模型可用 `vectcut_*` 工具完成整条本地剪辑流程。

## 工具

`vectcut_create_project`、`vectcut_list_projects`、`vectcut_inspect_project`、`vectcut_probe_media`、`vectcut_add_clip`、`vectcut_add_text`、`vectcut_import_subtitles`、`vectcut_update_clip`、`vectcut_update_text`、`vectcut_remove_item`、`vectcut_save_draft`、`vectcut_list_editors`、`vectcut_install_draft`。

## Model Experience

The Skill teaches the model to use local absolute paths, probe media first, build a timeline, save a draft, and optionally install it into a detected local editor. Tool results are JSON strings with stable ids and millisecond times. The plugin adds no network cost and no background job by default; saving copies local assets, so its latency tracks the size of those files. It never claims an MP4 was exported.

## Local storage

The storage root is configurable in 应用设置 → 目录设置 (the plugin's `root` Config field); it defaults to `$DSH_HOME/awbotdsh-vectcut` and applies immediately.

- Projects: `<root>/projects/<id>/project.json`
- Default drafts: `<root>/drafts/<name>/`

## Known Limitations and Deferred Work

- Final MP4 export stays in 剪映/CapCut; this plugin writes editable drafts only.
- Audio extraction from a video file, ASR, TTS, AI generation, cloud render and platform downloads are intentionally absent.
- Advanced 剪映 effects, transitions, masks, stickers, keyframes and templates are not exposed by the local tool surface yet.
- Draft compatibility follows the bundled template generations; a future editor format change requires a new template profile.
