import { fileURLToPath } from 'node:url';
export {
  JobManager,
  TaskFailure,
  type TaskRun,
  type TaskResources,
  type TaskSubmission,
  type HostedJob,
  type HostedJobControl,
  type FileJobObserver,
  type FileJobOutput,
  type FileTranscribeRequest,
  type GenerateImageSubmission,
  type ResolvedImageEntry,
  type StandaloneTranscribeRequest,
  type JobAssetSource,
  type JobManagerOptions,
  type JobManagerPaths,
  type JobVideos,
  type LiveSegmentsUpdate,
  type TranscribeRouter,
} from './job-manager.ts';
export { LocalEmbeddingProvider, type LocalEmbeddingProviderOptions } from './local-embedding-provider.ts';
export { LocalMusicProvider, type LocalMusicProviderOptions } from './local-music-provider.ts';
export {
  LocalAudioCppSeparator,
  routeLocalSeparation,
  type LocalAudioCppSeparatorOptions,
  type LocalSeparator,
} from './local-audio-cpp-separator.ts';
export {
  LocalAudioCppTranscriber,
  routeLocalTranscribe,
  type LocalAudioCppTranscriberOptions,
} from './local-audio-cpp-transcriber.ts';
export { audioToWav, type AudioToWavRequest, type AudioToWavTool } from './audio-to-wav.ts';
export {
  LocalSpeechProvider,
  type LocalSpeechProviderOptions,
  type SpeechFfmpeg,
  type SpeechResources,
} from './local-speech-provider.ts';
export {
  LocalTranscribeProvider,
  type LocalDiarizeOutcome,
  type LocalDiarizeRun,
  type LocalEmbedOptions,
  type LocalEmbedResult,
  type LocalListenInput,
  type LocalListenResult,
  type LocalProviderOptions,
  type LocalSeparateOutcome,
  type LocalSeparateRun,
  type LocalUpscaleOutcome,
  type LocalUpscaleRun,
  type ProcessResources,
} from './local-provider.ts';
export { localDubSeparator, type LocalDubSeparatorOptions } from './pipelines/dub-separator.ts';
export {
  speakersApplyLabel,
  SPEAKERS_PIPELINE,
  SPEAKER_PROPOSAL_SCHEMA,
  readSpeakerProposal,
  speakerApplyOperations,
  speakersPipeline,
  type FrozenSpeakersParams,
  type SpeakerProposalFile,
  type SpeakersDeps,
  type SpeakersVideos,
} from './pipelines/speakers.ts';
export {
  ResourceExceedsCapacity,
  ResourceScheduler,
  type ResourceLease,
  type ResourceRequest,
  type ResourceSchedulerOptions,
} from './resource-scheduler.ts';
export { MachineCapacity, unifiedGpuEstimate, type CapacitySource, type MachineCapacityOptions } from './machine-capacity.ts';
export {
  audioExportDemand,
  localImageResources,
  localMusicResources,
  localSeparateResources,
  localTranscribeResources,
  localEngineTranscribeResources,
  modelDownloadDemand,
  modelWorkerDemand,
  modelWorkerHolder,
  transcodeDemand,
  upscaleImageDemand,
  videoExportDemand,
} from './resource-profiles.ts';
export { isJobError, type JobAdmission, type JobAdmissionRequest, type JobGrantHint } from './job-admission.ts';
export { JobLedger, isTerminal, type HostedJobSpec, type PublishIntent, type StoredJob } from './job-ledger.ts';
export { ApplicationLedger, type StoredApplication, type VideoPlace } from './application-ledger.ts';
export {
  APPLY_ATTEMPTS,
  SimulatedCrash,
  StaleInput,
  taskStopped,
  type AppliedReceipt,
  type ApplicationRun,
  type JobFaultPoint,
  type JobFaults,
} from './job-application.ts';
export {
  cancellationFacts,
  isExternalProvider,
  recoveryAction,
  type RecoveryAction,
  type RemoteTaskQuery,
  type RemoteTaskStatus,
} from './job-recovery.ts';
export { RECONCILE_DECISIONS, reconcileChoices } from './job-reconcile.ts';
export { libraryVoice, localLibraryVoice, transcribeGlossaries, type JobLibrary } from './job-library.ts';
export { emptySelection, readSelection, selectionBody, selectionDocument, videoSelection } from './library-selection.ts';
export {
  ArtifactStore,
  ARTIFACT_EXTENSIONS,
  ARTIFACT_SWEEP_GRACE_MS,
  artifactIdOf,
  collectArtifactIds,
  locateArtifact,
  publishedOutputFile,
  type ArtifactExtension,
  type ArtifactSweepResult,
} from './artifact-store.ts';
export { generatedImportOperation } from './generated-import.ts';
export {
  ffprobeMediaProbe,
  sniffMediaType,
  unavailableProbe,
  type MediaFacts,
  type MediaProbe,
  type MediaProbeResult,
  type ProbeToolResolver,
} from './media-probe.ts';
export {
  canonicalJson,
  generationInputHash,
  sha256Hex,
  transcribeInputHash,
  type GenerationInputSpec,
  type TaskInputSpec,
  type TranscribeInputSpec,
} from './input-hash.ts';
export { speechDocumentOperation, speechWords, type SpeechDocumentContext, type SpeechWord } from './speech-document.ts';
export { silentLog, type JobsLogger } from './jobs-logger.ts';
export {
  CallCounter,
  PipelineStepError,
  type PipelineDefinition,
  type PipelinePlan,
  type PipelineStep,
  type StepResources,
  type PipelineStepContext,
  type StepOutput,
  type StepOutputs,
  type StepResult,
} from './pipelines/pipeline.ts';
export { PIPELINE_ACTOR_ID, PipelineRunner, jobErrorOf, type PipelineRunnerOptions } from './pipelines/pipeline-runner.ts';
export { TRANSCODE_PIPELINE, digestFile, transcodePipeline, type TranscodeDeps } from './pipelines/transcode.ts';
export {
  MAX_OUTPUT_SIDE as UPSCALE_MAX_OUTPUT_SIDE,
  UPSCALE_IMAGE_PIPELINE,
  defaultUpscaleModel,
  upscaleImagePipeline,
  upscaleModelSize,
  type ImageUpscaler,
  type LocalUpscaler,
  type UpscaleImageDeps,
  type UpscaleTool,
} from './pipelines/upscale-image.ts';
export {
  REALESRGAN_TOOL,
  RIFE_TOOL,
  footageExecutorLabel,
  footagePipeline,
  footageStabilizer,
  footageTools,
  inspectFootageInput,
  type FootageDeps,
} from './pipelines/footage.ts';
export { SEPARATE_AUDIO_PIPELINE, separateAudioPipeline, type SeparateAudioDeps } from './pipelines/separate-audio.ts';
export { parseImageHeader, readImageHeader, type ImageHeader } from './pipelines/image-header.ts';
export {
  EDIT_IMAGE_PIPELINES,
  editImagePipeline,
  type EditImageDeps,
  type EditImagePipelineName,
  type ImageEditor,
} from './pipelines/edit-image.ts';
export { TRANSLATE_PIPELINE, translatePipeline, type PipelineVideos, type TranslateDeps } from './pipelines/translate.ts';
export type { TranslationMemory, TranslationMemoryLookup } from './pipelines/translation-memory.ts';
export {
  MAX_SUBTITLE_BYTES,
  SubtitleFileError,
  decodeSubtitleBytes,
  subtitleFormatOf,
  subtitleText,
} from './pipelines/subtitle-file.ts';
export { TRANSLATE_SUBTITLES_PIPELINE, translateSubtitlesPipeline, type TranslateSubtitlesDeps } from './pipelines/translate-subtitles.ts';
export {
  SPEECH_WORKER_PROTOCOL,
  resolveSpeechWorkerCommand,
  runSpeechTranslate,
  type SpeechTranslateInput,
  type SpeechTranslateOptions,
  type SpeechTranslateResult,
  type SpeechWorkerCue,
  type SpeechWorkerCues,
  type SpeechWorkerTranslation,
} from './pipelines/speech-worker.ts';
export {
  DUB_EXTENSION,
  DUB_PIPELINE,
  DUBBING_PLAN_SCHEMA,
  dubPipeline,
  type DubDeps,
  type DubSeparator,
  type DubSpeech,
  type DubVideos,
  type DubVoice,
  type FrozenDubParams,
} from './pipelines/dub.ts';
export { MAX_DUB_TEMPO, alignDub, type DubAlignment, type DubFit, type DubSlot } from './pipelines/dub-alignment.ts';
export { EditorWasmUnavailable, editorWasmAvailable } from '@baocut/editor-wasm';
export {
  TRANSLATION_SCHEMA,
  isTranslationBrief,
  sourceSentences,
  translationProblems,
  translationShapeProblems,
  type FrozenSource,
  type SourceSentence,
  type TranslationBrief,
} from './pipelines/translation-document.ts';
export { refreshPlan, refreshableTranslation, type RefreshPlan } from './pipelines/translation-refresh.ts';
export { TOOL_CATALOGUE, TRANSCRIBE_PIPELINE, toolDefinition } from './tool-catalogue.ts';
export {
  LINK_IMPORT_PIPELINE,
  linkImportAssetOperation,
  linkImportPipeline,
  type FrozenLinkImportParams,
  type LinkImportDeps,
  type LinkImportTool,
} from './pipelines/link-import.ts';
export { FileLinkSources, type LinkSources } from './pipelines/link-sources.ts';
export {
  classifyFailure as classifyYtDlpFailure,
  cookieAttemptsFailure,
  runYtDlp,
  sanitizeFileName,
  searchArgs as ytDlpSearchArgs,
  worthAnotherCookieBrowser,
  youtubeSearchUrl,
  type YtDlpTool,
} from './pipelines/yt-dlp.ts';
export { COOKIE_BROWSER_LABELS, detectCookieBrowsers, type CookieHost } from './pipelines/cookie-browsers.ts';
export {
  OUTPUT_DESTINATION_UNAVAILABLE,
  ensureSaveDirectory,
  readableStem,
  writableDirectoryProblem,
} from './pipelines/save-location.ts';
export {
  transcribePipeline,
  parseTranscribeParams,
  mainTrackAssets,
  type CheckedTranscribeParams,
  type FrozenTranscribeParams,
  type TranscribeDeps,
} from './pipelines/transcribe.ts';
export {
  createHeldVideo,
  importMedia,
  transcribeInVideo,
  type MediaImport,
  type MediaVideos,
  type PipelineTranscriber,
} from './pipelines/video-create.ts';
export {
  CAPTION_DOCUMENT_REF,
  DEFAULT_CAPTION_STYLE_BODY,
  ORIGINAL_CAPTION_DOCUMENT_REF,
  SPEECH_CAPTION_EXTENSION,
  TRANSLATION_CAPTION_EXTENSION,
  captionPlacement,
  captionsStep,
  derivedFrom,
  existingCaptionLayer,
  planCaptionLayer,
  type CaptionDocumentReader,
  type CaptionLayerOutput,
  type CaptionLayerPlan,
  type CaptionSource,
  type CaptionVideos,
} from './pipelines/caption-layer.ts';
export {
  CUE_PARAMS,
  blockTiming,
  hanInteriorGaps,
  readSpeechWords,
  retextCaption,
  rewordSpeechCaption,
  translationCues,
  type CueTranslationUnit,
  type RewordedCaption,
} from './pipelines/caption-cues.ts';
export {
  TARGET_STEP,
  createScopeOf,
  readVideoTarget,
  targetStep,
  type PipelineTargetSupport,
  type PipelineTargets,
  type VideoLease,
} from './pipelines/video-target.ts';
export { checkLink, isPrivateAddress, redactUrl, redactUrlsInText, type HostLookup } from './pipelines/link-url.ts';

/** 测试用的假 Model Worker 脚本的绝对路径（`node <path>` 运行）。 */
export const FAKE_MODEL_WORKER = fileURLToPath(new URL('./testing/fake-model-worker.ts', import.meta.url));
export {
  FAKE_AUDIOCPP_CLI,
  FAKE_AUDIOCPP_SERVER,
  FAKE_YT_DLP,
  writeFakeAudioCpp,
  writeFakeYtDlp,
  type FakeAudioCpp,
  type FakeAudioCppControl,
  type FakeAudioCppRecord,
  type FakeYtDlp,
} from './testing/fake-tools.ts';
/** 测试用：Speech Worker 发给文本模型的请求的假答案（翻译与翻译配音的测试共用）。 */
export { fakeSpeechAnswer, requestedSentences, speechRequestKind } from './testing/fake-speech-model.ts';
