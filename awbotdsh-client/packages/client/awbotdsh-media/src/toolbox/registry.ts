import type { ToolExecutor } from './fields.js'
import { articleVideoExecutor } from './impl/article-video.js'
import { channelShortVideoExecutor } from './impl/channel-short-video.js'
import { explainerVideoExecutor } from './impl/explainer-video.js'
import { faceSwapLiveExecutor } from './impl/face-swap-live.js'
import { imageEditExecutor } from './impl/image-edit.js'
import { imageGenerateExecutor } from './impl/image-generate.js'
import { imageWatermarkExecutor } from './impl/image-watermark.js'
import { mediaCopywriteExecutor } from './impl/media-copywrite.js'
import { motionBlockbusterExecutor } from './impl/motion-blockbuster.js'
import { musicCreateExecutor } from './impl/music-create.js'
import { narrationSmartEditExecutor } from './impl/narration-smart-edit.js'
import { oralScriptExecutor } from './impl/oral-script.js'
import { videoCloneExecutor } from './impl/video-clone.js'
import { videoDubbingExecutor } from './impl/video-dubbing.js'
import { videoIdeaExecutor } from './impl/video-idea.js'
import { videoMixExecutor } from './impl/video-mix.js'
import { lipSyncExecutor, replacePersonExecutor, replaceProductExecutor } from './impl/video-omni.js'
import { videoReverseScriptExecutor } from './impl/video-reverse-script.js'
import { videoWatermarkExecutor } from './impl/video-watermark.js'
import { voiceCloneExecutor } from './impl/voice-clone.js'
import { whiteboardAnimationExecutor } from './impl/whiteboard-animation.js'
import type { ToolKind } from './spec.js'

/** Native executors keyed by tool kind; a kind without an executor stays unavailable. */
export const EXECUTORS: Partial<Record<ToolKind, ToolExecutor>> = {
  'image-generate': imageGenerateExecutor,
  'image-edit': imageEditExecutor,
  'oral-script': oralScriptExecutor,
  'media-copywrite': mediaCopywriteExecutor,
  'image-watermark': imageWatermarkExecutor,
  'video-reverse-script': videoReverseScriptExecutor,
  'voice-clone': voiceCloneExecutor,
  'video-dubbing': videoDubbingExecutor,
  'video-watermark': videoWatermarkExecutor,
  'video-clone': videoCloneExecutor,
  'video-idea': videoIdeaExecutor,
  'video-mix': videoMixExecutor,
  'lip-sync': lipSyncExecutor,
  'replace-person': replacePersonExecutor,
  'replace-product': replaceProductExecutor,
  'motion-blockbuster': motionBlockbusterExecutor,
  'music-create': musicCreateExecutor,
  'narration-smart-edit': narrationSmartEditExecutor,
  'explainer-video': explainerVideoExecutor,
  'whiteboard-animation': whiteboardAnimationExecutor,
  'article-video': articleVideoExecutor,
  'channel-short-video': channelShortVideoExecutor,
  'face-swap-live': faceSwapLiveExecutor,
}
