// Single import point for generated bindings. UI code imports services and
// types from here, never from "@bindings/..." directly, so regenerating
// bindings only ever touches this file if paths move.

export {
  DepsService,
  DesktopService,
  FilesService,
  JobsService,
  LibraryService,
  MediaService,
  ModulesService,
  PacksService,
  SearchService,
  SettingsService,
} from "@bindings/api";

export * as LabelsService from "@bindings/core/arrange/labels/service";
export * as DownloaderService from "@bindings/modules/downloader/service";
export * as StemsService from "@bindings/modules/stems/service";
export * as BpmKeyService from "@bindings/modules/bpmkey/service";
export * as MidiService from "@bindings/modules/midi/service";
export * as ConverterService from "@bindings/modules/converter/service";
export * as ClipboardService from "@bindings/modules/clipboard/service";
export * as TranscribeService from "@bindings/modules/transcribe/service";
export * as ExifService from "@bindings/modules/exif/service";
export * as BgRemoveService from "@bindings/modules/bgremove/service";
export * as UpscaleService from "@bindings/modules/upscale/service";
export * as PdfService from "@bindings/modules/pdf/service";
export * as ChatService from "@bindings/modules/chat/service";
export * as OcrService from "@bindings/modules/ocr/service";
export * as VaultService from "@bindings/modules/vault/service";
export * as TrimmerService from "@bindings/modules/trimmer/service";
export * as SubtitlesService from "@bindings/modules/subtitles/service";
export * as AudioCleanupService from "@bindings/modules/audiocleanup/service";
export * as LyricVideoService from "@bindings/modules/lyricvideo/service";
export * as RedactService from "@bindings/modules/redact/service";
export * as EraserService from "@bindings/modules/eraser/service";
export * as VisualizerService from "@bindings/modules/visualizer/service";
export * as DevUtilsService from "@bindings/modules/devutils/service";
export * as DocumentsService from "@bindings/modules/documents/service";
export * as OrganizeService from "@bindings/modules/organize/service";
export * as CrateService from "@bindings/modules/crate/service";
// --- Phase 13: Local File Transfer ---
export * as LanShareService from "@bindings/modules/lanshare/service";
export { FromMode as LanFromMode, PromptKind as LanPromptKind, ReceiveMode as LanReceiveMode } from "@bindings/core/lan/models";
export type {
  Activity as LanActivity,
  Device as LanDevice,
  DevicesChanged as LanDevicesChanged,
  Message as LanMessage,
  Prompt as LanPrompt,
  PromptClosed as LanPromptClosed,
  PromptFile as LanPromptFile,
  State as LanState,
} from "@bindings/core/lan/models";
export type { LanSettings, LanSettingsInput, SendInput as LanSendInput, StepOptions as LanShareStepOptions } from "@bindings/modules/lanshare/models";
export * as ArchiverService from "@bindings/modules/archiver/service";

export {
  Category,
  ChatBackend,
  ChatMessageStatus,
  ChatRole,
  ChatServerState,
  ClipKind,
  DepSource,
  DepState,
  ErrorCode,
  JobStatus,
  LogStream,
  ModuleStatus,
  OutputKind,
  PackComponentKind,
  PackComponentState,
  PackState,
  Theme,
} from "@bindings/core/models";

export type {
  Accepts,
  AppInfo,
  ChatConversation,
  ChatConversationPatch,
  ChatDelta,
  ChatDone,
  ChatMessage,
  ChatPage,
  ChatSettings,
  ChatStatus,
  DiskInfo,
  PackComponentStatus,
  PackInstallResult,
  PackKept,
  PackRemovePreview,
  PackStatus,
  PackUnlock,
  PacksChanged,
  SetupSettings,
  ToolsDirInfo,
  VaultSettings,
  VaultState,
  ClipItem,
  ClipPage,
  ClipQuery,
  ClipboardSettings,
  ClipboardState,
  ClipsRemoved,
  DepStatus,
  DepsChanged,
  Descriptor,
  FileInfo,
  FilesDropped,
  HotkeyStatus,
  PopOutRequest,
  WindowHandoff,
  WindowRelay,
  WindowsChanged,
  HotkeysChanged,
  Job,
  JobFilter,
  JobLogBatch,
  JobProgress,
  JobsRemoved,
  LogLine,
  MatchResult,
  ModuleMatch,
  Navigate,
  Output,
  OutputPage,
  OutputQuery,
  OutputsRemoved,
  PresetInfo,
  Settings,
  SettingsPatch,
  ShowView,
  Size,
} from "@bindings/core/models";

export {
  AudioFormat,
  AudioQuality,
  MaxResolution,
  Mode as DownloadMode,
} from "@bindings/modules/downloader/models";
export type { Options as DownloaderOptions } from "@bindings/modules/downloader/models";

export { Format as StemsFormat, Preset as StemsPreset } from "@bindings/modules/stems/models";
export type { Options as StemsOptions } from "@bindings/modules/stems/models";
export type { Result as BpmKeyResult, KeyCandidate } from "@bindings/modules/bpmkey/models";
export { Range as MidiRange } from "@bindings/modules/midi/models";
export type { Options as MidiOptions, Result as MidiResult } from "@bindings/modules/midi/models";
export { MaxHeight } from "@bindings/modules/converter/models";
export type { Options as ConverterOptions } from "@bindings/modules/converter/models";
export { Model as TranscribeModel, Task as TranscribeTask } from "@bindings/modules/transcribe/models";
export type {
  Language,
  Options as TranscribeOptions,
  Result as TranscribeResult,
} from "@bindings/modules/transcribe/models";
export { Action as ExifAction } from "@bindings/modules/exif/models";
export type {
  GeoPoint,
  MetaField,
  MetaGroup,
  MetadataView,
  Options as ExifOptions,
  Result as ExifResult,
} from "@bindings/modules/exif/models";
export { Model as BgModel, Output as BgOutput } from "@bindings/modules/bgremove/models";
export type { Options as BgRemoveOptions, Result as BgRemoveResult } from "@bindings/modules/bgremove/models";
export {
  Device as UpscaleDevice,
  Format as UpscaleFormat,
  Model as UpscaleModel,
} from "@bindings/modules/upscale/models";
export type {
  Limits as UpscaleLimits,
  ModelInfo as UpscaleModelInfo,
  Options as UpscaleOptions,
  Result as UpscaleResult,
} from "@bindings/modules/upscale/models";
export { Action as PdfAction } from "@bindings/modules/pdf/models";
export type {
  Info as PdfInfo,
  Options as PdfOptions,
  PageEdit as PdfPageEdit,
  PageSize as PdfPageSize,
  Result as PdfResult,
} from "@bindings/modules/pdf/models";

export type { ConversationView, ModelInfo as ChatModelInfo, SendResult as ChatSendResult } from "@bindings/modules/chat/models";
export { ImageOutput as OcrImageOutput, Language as OcrLanguage, PDFOutput as OcrPdfOutput } from "@bindings/modules/ocr/models";
export type { LanguageInfo as OcrLanguageInfo, Options as OcrOptions, Result as OcrResult } from "@bindings/modules/ocr/models";
export type { Entry as VaultEntry } from "@bindings/modules/vault/models";

// Phase 6
export type { MediaSource } from "@bindings/api/models";
export type {
  AudioStream as MediaAudioStream,
  Info as MediaInfo,
  SubtitleStream as MediaSubtitleStream,
  VideoStream as MediaVideoStream,
} from "@bindings/core/media/models";
export { Aspect as TrimAspect, Join as TrimJoin, Mode as TrimMode } from "@bindings/modules/trimmer/models";
export type { Options as TrimmerOptions, Result as TrimmerResult, Segment as TrimSegment } from "@bindings/modules/trimmer/models";
export { Action as SubtitlesAction, Style as SubtitleStyle } from "@bindings/modules/subtitles/models";
export type {
  Cue,
  Language as SubtitleLanguage,
  Options as SubtitlesOptions,
  Result as SubtitlesResult,
  StyleInfo as SubtitleStyleInfo,
  TranslatorStatus,
} from "@bindings/modules/subtitles/models";
export {
  Denoise as CleanupDenoise,
  Format as CleanupFormat,
  Hum as CleanupHum,
  Loudness as CleanupLoudness,
} from "@bindings/modules/audiocleanup/models";
export type {
  FileResult as CleanupFileResult,
  Options as AudioCleanupOptions,
  Result as AudioCleanupResult,
} from "@bindings/modules/audiocleanup/models";
export { Action as LyricAction, Source as LyricSource } from "@bindings/modules/lyricvideo/models";
export type {
  Look as LyricLook,
  LyricLine,
  Options as LyricVideoOptions,
  Result as LyricVideoResult,
} from "@bindings/modules/lyricvideo/models";
export type { Line as TimedLine, Word as LyricWord } from "@bindings/core/lyrics/models";
export {
  Action as RedactAction,
  Sensitivity as RedactSensitivity,
  Style as RedactStyle,
} from "@bindings/modules/redact/models";
export type {
  Box as RedactBox,
  ImageDetections,
  Options as RedactOptions,
  Result as RedactResult,
  TimedBox,
  Track as RedactTrack,
  TrackSample,
  VideoDetections,
} from "@bindings/modules/redact/models";
export { Model as EraserModel } from "@bindings/modules/eraser/models";
export type {
  ModelInfo as EraserModelInfo,
  Options as EraserOptions,
  Result as EraserResult,
} from "@bindings/modules/eraser/models";
export type {
  FileHashes,
  HashResult,
  Options as DevUtilsOptions,
  Result as DevUtilsResult,
} from "@bindings/modules/devutils/models";
export { Format as DocumentFormat } from "@bindings/modules/documents/models";
export type { Options as DocumentsOptions } from "@bindings/modules/documents/models";
export { DupAction as OrganizeDupAction, DupMode as OrganizeDupMode, GroupBy as OrganizeGroupBy } from "@bindings/modules/organize/models";
export type { DuplicateGroup as OrganizeDuplicateGroup, Options as OrganizeOptions, Preview as OrganizePreview, PreviewFile as OrganizePreviewFile, PreviewFolder as OrganizePreviewFolder } from "@bindings/modules/organize/models";
export { Action as CrateAction, Dest as CrateDest, PackFormat as CratePackFormat } from "@bindings/modules/crate/models";
export type { Entry as CrateEntry, Listing as CrateListing, Options as CrateOptions } from "@bindings/modules/crate/models";
export type { BrowserInfo as ArchiverBrowserInfo, Options as ArchiverOptions } from "@bindings/modules/archiver/models";
export { Action as VisualizerAction, Mode as VisualizerMode } from "@bindings/modules/visualizer/models";
export type {
  ChatStatus as VisualizerChatStatus,
  Design as VisualizerDesign,
  Options as VisualizerOptions,
  Result as VisualizerResult,
} from "@bindings/modules/visualizer/models";
export { WordsSource } from "@bindings/core/viz/models";
export type {
  AnalysisRef,
  AnalysisSummary,
  AnalyzeOptions,
  RenderAck,
  RenderCancel,
  RenderStart,
  VisualsSpec,
} from "@bindings/core/viz/models";
export type { CueWord } from "@bindings/modules/subtitles/models";

// --- Phase 8: Pipelines ---
export * as PipelinesService from "@bindings/modules/pipelines/service";
export { CellStatus, RunStatus, ValueType, WaitKind } from "@bindings/core/models";
export type {
  ContinueRequest,
  Pipeline,
  PipelineCheck,
  PipelineEntry,
  PipelineParam,
  PipelineRun,
  PipelineStep,
  PipelineTemplate,
  PipelinesChanged,
  RunBrief,
  RunCell,
  RunFile,
  RunFilter,
  RunItem,
  RunRequest,
  RunsRemoved,
  SecretAsk,
  StepBind,
  StepCheck,
  StepFilter,
  StepInfo,
  StepProduct,
  StepSecret,
  StepType,
  StepVar,
  WatchConfig,
  WatchState,
  ScheduleTrigger,
  ScheduleState,
} from "@bindings/core/models";
export type {
  ChatField as PipelineChatField,
  ChatStep as PipelineChatStep,
  CopyStep as PipelineCopyStep,
  OpenStep as PipelineOpenStep,
  WaitStep as PipelineWaitStep,
  RenameStep as PipelineRenameStep,
  TableColumn as PipelineTableColumn,
  TableStep as PipelineTableStep,
  ZipStep as PipelineZipStep,
} from "@bindings/modules/pipelines/models";
export { StepKeep as TrimStepKeep } from "@bindings/modules/trimmer/models";
export type { StepOptions as TrimmerStepOptions } from "@bindings/modules/trimmer/models";
export type { StepOptions as SubtitlesStepOptions } from "@bindings/modules/subtitles/models";
export type { StepOptions as AudioCleanupStepOptions } from "@bindings/modules/audiocleanup/models";
export type { StepOptions as LyricVideoStepOptions } from "@bindings/modules/lyricvideo/models";
export type { StepOptions as VisualizerStepOptions } from "@bindings/modules/visualizer/models";
export type { StepOptions as RedactStepOptions } from "@bindings/modules/redact/models";
export type { StepOptions as PdfStepOptions } from "@bindings/modules/pdf/models";
export type { StepOptions as VaultStepOptions } from "@bindings/modules/vault/models";

// --- Phase 29: the music tools. Types are namespaced (Horizon.Document, Arrange.Block). ---
export * as Arrange from "@bindings/core/arrange/models";
export * as ArrangeService from "@bindings/modules/arrangework/service";
export * as LooseService from "@bindings/modules/arrangework/looseservice";
export * as HorizonService from "@bindings/modules/horizon/service";
export * as Horizon from "@bindings/modules/horizon/models";
export * as OverprintService from "@bindings/modules/overprint/service";
export * as Overprint from "@bindings/modules/overprint/models";
export * as JamService from "@bindings/modules/jam/service";
export * as Jam from "@bindings/modules/jam/models";
export * as CabinetService from "@bindings/modules/cabinet/service";
export * as Cabinet from "@bindings/modules/cabinet/models";

// --- Phase 28 Part B: Boards ---
export * as BoardsService from "@bindings/modules/boards/service";
export type {
  Arrow as BoardArrow,
  Board,
  NotePreview as BoardNotePreview,
  Options as BoardsOptions,
  Tile as BoardTile,
  View as BoardView,
} from "@bindings/modules/boards/models";

// --- Phase 8 Part B: creator tools ---
export * as ComposerService from "@bindings/modules/composer/service";
export * as VideoEditorService from "@bindings/modules/videoeditor/service";
export * as PostsService from "@bindings/modules/posts/service";
export { ProjectKind } from "@bindings/core/models";
export type { ProjectInfo } from "@bindings/core/models";
export type {
  AspectInfo as ComposerAspect,
  Background as ComposerBackground,
  Composition,
  ImageLayer as ComposerImageLayer,
  ImageRef as ComposerImageRef,
  Layer as ComposerLayer,
  Look as ComposerLook,
  Outline as ComposerOutline,
  Rect as ComposerRect,
  Shadow as ComposerShadow,
  TextLayer as ComposerTextLayer,
} from "@bindings/modules/composer/models";
export type {
  Clip as VideoClip,
  ClipInfo as VideoClipInfo,
  Music as VideoMusic,
  PlanRequest as VlogPlanRequest,
  PlanResult as VlogPlanResult,
  Title as VideoTitle,
  Transition as VideoTransition,
  VideoProject,
} from "@bindings/modules/videoeditor/models";
export type {
  ExportResult as PostExportResult,
  Issue as PostIssue,
  Limits as PostLimits,
  Post,
  Slide as PostSlide,
  SlideSource as PostSlideSource,
  SourceFile as PostSourceFile,
} from "@bindings/modules/posts/models";

// --- Phase 9: Edit Studio ---
export * as EditStudioService from "@bindings/modules/editstudio/service";
export { Action as EditAction } from "@bindings/modules/editstudio/models";
export type {
  AnalyzeRequest as EditAnalyzeRequest,
  Captions as EditCaptions,
  Clip as EditClip,
  CustomMarker as EditCustomMarker,
  EditProject,
  EditStream,
  InterpRequest as EditInterpRequest,
  LaneSettings as EditLaneSettings,
  MarkerRow as EditMarkerRow,
  MarkerState as EditMarkerState,
  Matte as EditMatte,
  MatteClick as EditMatteClick,
  MatteGlow as EditMatteGlow,
  MatteModels as EditMatteModels,
  MatteRequest as EditMatteRequest,
  MatteState as EditMatteState,
  MatteStroke as EditMatteStroke,
  RecipeRun as EditRecipeRun,
  Result as EditResult,
  Song as EditSong,
  Source as EditSource,
  SourceState as EditSourceState,
  Moment as EditMoment,
  StreamIndex as EditStreamIndex,
  TextRequest as EditTextRequest,
  Track as EditTrack,
  DepthRef as EditDepthRef,
  ExportSettings as EditExportSettings,
  Size as EditSize,
} from "@bindings/modules/editstudio/models";

// --- Phase 14: step options of the tools that became pipeline steps ---
export type { SavedMask as EraserSavedMask, StepOptions as EraserStepOptions } from "@bindings/modules/eraser/models";
export type { SlotInfo as ComposerSlotInfo, StepOptions as ComposerStepOptions } from "@bindings/modules/composer/models";
export type { RunStep as PipelineRunStep } from "@bindings/modules/pipelines/models";
export type { AssembleRequest as EditAssembleRequest, BeatRequest as EditBeatRequest } from "@bindings/modules/editstudio/models";
export type { ClipTrigger } from "@bindings/core/models";

// Scene Splitter and GIF & Contact Sheet (Phase 15, T2)
export * as ScenesService from "@bindings/modules/scenes/service";
export * as GifService from "@bindings/modules/gif/service";
export { Output as SceneOutput, Keep as SceneKeep } from "@bindings/modules/scenes/models";
export type { Options as ScenesOptions, Result as ScenesResult, Scene as SceneInfo, StepOptions as ScenesStepOptions } from "@bindings/modules/scenes/models";
export { Mode as GifMode } from "@bindings/modules/gif/models";
export type { Options as GifOptions, Result as GifResult, StepOptions as GifStepOptions } from "@bindings/modules/gif/models";

// Silence Cutter and Image Batch (Phase 15, T3).
export * as SilenceService from "@bindings/modules/silence/service";
export * as ImageBatchService from "@bindings/modules/imagebatch/service";
export type {
  Analysis as SilenceAnalysis,
  Options as SilenceOptions,
  Range as SilenceRange,
  Result as SilenceResult,
  StepOptions as SilenceStepOptions,
} from "@bindings/modules/silence/models";
export {
  Corner as BatchCorner,
  Fit as BatchFit,
  Format as BatchFormat,
  ResizeMode as BatchResize,
  WatermarkKind as BatchWatermarkKind,
} from "@bindings/modules/imagebatch/models";
export type {
  FileResult as ImageBatchFile,
  Options as ImageBatchOptions,
  Result as ImageBatchResult,
  StepOptions as ImageBatchStepOptions,
  Watermark as ImageBatchWatermark,
} from "@bindings/modules/imagebatch/models";

// Compress to Size (Phase 17).
export * as CompressService from "@bindings/modules/compress/service";
export {
  Grade as CompressGrade,
  ImageFormat as CompressImageFormat,
  Kind as CompressKind,
  TooSmall as CompressTooSmall,
  VideoCodec as CompressVideoCodec,
} from "@bindings/modules/compress/models";
export type {
  Estimate as CompressEstimate,
  Options as CompressOptions,
  Result as CompressResult,
  Target as CompressTarget,
} from "@bindings/modules/compress/models";

// Focus Lock (Phase 18).
export * as FocusService from "@bindings/modules/focus/service";
export { Strength as FocusStrength, Weaken as FocusWeaken } from "@bindings/core/focus/models";
export type {
  AllowRule as FocusAllowRule,
  BlockEvent as FocusBlockEvent,
  BlockedApp as FocusBlockedApp,
  Friction as FocusFriction,
  LearnEntry as FocusLearnEntry,
  OpenApp as FocusOpenApp,
  Profile as FocusProfile,
  Session as FocusSession,
  Settings as FocusSettings,
  StartRequest as FocusStartRequest,
  State as FocusState,
} from "@bindings/core/focus/models";
export type { App as FocusApp, StepOptions as FocusStepOptions } from "@bindings/modules/focus/models";

// Text to Speech (Phase 15, T1).
export * as TtsService from "@bindings/modules/tts/service";
export { Format as TtsFormat, Split as TtsSplit } from "@bindings/modules/tts/models";
export type {
  FileResult as TtsFileResult,
  Options as TtsOptions,
  Result as TtsResult,
  StepOptions as TtsStepOptions,
  VoiceInfo as TtsVoiceInfo,
} from "@bindings/modules/tts/models";

// --- Phase 19: Paint+ and the Library browser ---
export * as PaintService from "@bindings/modules/paint/service";
export { AIOp as PaintAIOp, ExportFormat as PaintExportFormat, StepAction as PaintStepAction } from "@bindings/modules/paint/models";
export type {
  AIModelInfo as PaintAIModelInfo,
  AIPoint as PaintAIPoint,
  AIRequest as PaintAIRequest,
  AIResultInfo as PaintAIResultInfo,
  BrushImportResult,
  BrushInfo,
  BrushSet,
  ExportOptions as PaintExportOptions,
  Origin as PaintOrigin,
  PaintDoc,
  PaintLayer,
  StepOptions as PaintStepOptions,
} from "@bindings/modules/paint/models";
export { LibrarySort } from "@bindings/core/models";
export type {
  LibraryEntry,
  LibraryFolder,
  LibraryListing,
  LibraryPlaces,
  LibraryProject,
  LibraryQuery,
  LibrarySavedMask,
  OutputDetail,
  TrashResult,
} from "@bindings/core/models";

// --- Phase 20: Smart search and Caption Writer ---
export type {
  LabelCount,
  MediaLabel,
  MediaText,
  SearchFailure,
  SearchHit,
  SearchIndexed,
  SearchPage,
  SearchQuery,
  SearchReady,
  SearchSettings,
  SearchStatus,
} from "@bindings/core/models";
export * as CaptionService from "@bindings/modules/captions/service";
export {
  Action as CaptionAction,
  Field as CaptionField,
  Length as CaptionLength,
  NamePattern as CaptionNamePattern,
  Preset as CaptionPreset,
  Then as CaptionThen,
  Tone as CaptionTone,
} from "@bindings/modules/captions/models";
export type {
  Batch as CaptionBatch,
  BatchInfo as CaptionBatchInfo,
  Fields as CaptionFields,
  Item as CaptionItem,
  ItemEvent as CaptionItemEvent,
  Options as CaptionOptions,
  Status as CaptionStatus,
  WriteOptions as CaptionWriteOptions,
} from "@bindings/modules/captions/models";

// --- Phase 21: workspaces and Color Grader ---
export * as WorkspacesService from "@bindings/api/workspacesservice";
export { Kind as WorkspaceKind } from "@bindings/core/workspace/models";
export type {
  CreateRequest as WorkspaceCreateRequest,
  Info as WorkspaceInfo,
  Presenter as WorkspacePresenter,
  TidyPlan as WorkspaceTidyPlan,
} from "@bindings/core/workspace/models";
export * as GradeService from "@bindings/modules/grade/service";
export { Tier as GradeServiceTier } from "@bindings/modules/grade/models";
export type {
  MapInfo as GradeMapInfo,
  MapState as GradeMapState,
  Options as GradeOptions,
  Recipe as GradeServiceRecipe,
  SelectiveStepOptions as SelectiveStepOptions,
  KeepColor as SelectiveKeepColor,
  SpotSet as GradeSpotSet,
  StepOptions as GradeStepOptions,
  Suggestion as GradeSuggestion,
  VibeRequest as GradeVibeRequest,
} from "@bindings/modules/grade/models";

// ── Phase 23: Proofs to picks ──
export { CaptionSource as SheetCaptionSource, SplitMode as SheetSplitMode } from "@bindings/core/contactsheet/models";
export type { Rect as SheetRect } from "@bindings/core/contactsheet/models";
export * as SheetSplitService from "@bindings/modules/sheetsplit/service";
export { CaptionPlace as SheetCaptionPlace, NameMode as SheetNameMode, OutFormat as SheetOutFormat } from "@bindings/modules/sheetsplit/models";
export type {
  CellEdit as SheetCellEdit,
  Grid as SheetGrid,
  Options as SheetSplitOptions,
  PagePlan as SheetPagePlan,
  PlanCell as SheetPlanCell,
  Result as SheetSplitResult,
  SheetPlan,
  StepOptions as SheetSplitStepOptions,
} from "@bindings/modules/sheetsplit/models";
export * as UnwatermarkService from "@bindings/modules/unwatermark/service";
export { Anchor as WatermarkAnchor, Method as UnwatermarkMethod, ScaleRule as WatermarkScaleRule } from "@bindings/modules/unwatermark/models";
export type {
  EstimateOptions as UnwatermarkEstimateOptions,
  EstimateResult as UnwatermarkEstimateResult,
  FileResult as UnwatermarkFileResult,
  Options as UnwatermarkOptions,
  PreviewResult as UnwatermarkPreviewResult,
  Result as UnwatermarkResult,
  StepOptions as UnwatermarkStepOptions,
  Watermark,
  WatermarkRef,
} from "@bindings/modules/unwatermark/models";
export * as PicksService from "@bindings/modules/picks/service";
export { ElimKind as PicksElimKind, PickState, StepMode as PicksStepMode } from "@bindings/modules/picks/models";
// TEMPORARY SHIM (project history): PicksService.Versions/RestoreVersion and these types come from the
// bindings once the architect regenerates them. Then delete this block and export
// `VersionInfo as PicksVersionInfo, VersionSummary as PicksVersionSummary` from the models list above,
// and remove the cast in tools/picks/actions.ts (`picksVersionsApi`).
export interface PicksVersionSummary {
  liked1: number;
  goodEnough: number;
  survive: number;
  picked: number;
  round: number;
  votes: number;
  elimHeats: number;
  elimDone: boolean;
  ranked: number;
  pickedStates: number;
  rejected: number;
}
export interface PicksVersionInfo {
  id: string;
  time: number;
  reason: string;
  bytes: number;
  summary: PicksVersionSummary;
}
export type {
  Doc as PicksDoc,
  ElimEntry as PicksElimEntry,
  Elimination as PicksElimination,
  ExportOptions as PicksExportOptions,
  ExportResult as PicksExportResult,
  Funnel as PicksFunnel,
  FunnelEvent as PicksFunnelEvent,
  FunnelReport as PicksFunnelReport,
  Group as PicksGroup,
  Item as PicksItem,
  Label as PicksLabel,
  PairResult as PicksPairResult,
  PipelineLink as PicksPipelineLink,
  Ranking as PicksRanking,
  Round as PicksRound,
  SetReport as PicksSetReport,
  StepOptions as PicksStepOptions,
} from "@bindings/modules/picks/models";

// ── Phase 22: Flipbook ──
export * as FlipbookService from "@bindings/modules/flipbook/flipbookservice";
export type {
  ExportOptions as FlipExportOptions,
  FlipCue,
  FlipDoc,
  FlipFrame,
  FlipLayer,
  FlipMusic,
  FlipSound,
  ImportPhotoOptions as FlipImportPhotoOptions,
  ImportResult as FlipImportResult,
  ImportVideoOptions as FlipImportVideoOptions,
  ImportedFrame as FlipImportedFrame,
  SkippedFile as FlipSkippedFile,
  StepOptions as FlipStepOptions,
  UserStamp as FlipUserStamp,
} from "@bindings/modules/flipbook/models";

// ── Phase 24: Outside tools ──
export * as OutsideService from "@bindings/modules/outside/service";
export type { AddRequest as OutsideAddRequest } from "@bindings/modules/outside/models";
export type {
  Candidate as OutsideCandidate,
  CheckResult as OutsideCheckResult,
  Column as OutsideColumn,
  Result as OutsideResult,
  Table as OutsideTable,
  ToolInfo as OutsideToolInfo,
} from "@bindings/core/outside/models";
export type { ModulesChanged, OutsideChoice, OutsideInfo, OutsideOption } from "@bindings/core/models";

// ── Phase 25: Glam ──
export * as GlamService from "@bindings/modules/glam/service";
export { Action as GlamAction } from "@bindings/modules/glam/models";
export type {
  Compare as GlamCompare,
  FacePick as GlamFacePick,
  FaceState as GlamFaceState,
  Grid as GlamGrid,
  ModelURLs as GlamModelURLs,
  MoodInfo as GlamMoodInfo,
  Move as GlamMove,
  Options as GlamOptions,
  SavedLook as GlamSavedLook,
  StepOptions as GlamStepOptions,
  Strip as GlamStrip,
} from "@bindings/modules/glam/models";

// ── Phase 26: Foundry ──
export * as FoundryService from "@bindings/modules/foundry/service";
export { Stage as FoundryStage } from "@bindings/core/foundry/models";
export { Kind as FoundryRunKind } from "@bindings/core/foundry/agent/models";
export { Split as FoundrySplit, WaitUntil as FoundryWaitUntil } from "@bindings/modules/foundry/models";
export type {
  DeployOptions as FoundryDeployOptions,
  JobOptions as FoundryQueueOptions,
  PlaybookState as FoundryPlaybookState,
} from "@bindings/modules/foundry/models";
export type {
  AbandonOptions as FoundryAbandonOptions,
  Change as FoundryChange,
  CommitInfo as FoundryCommitInfo,
  Cost as FoundryCost,
  Criterion as FoundryCriterion,
  Doc as FoundryDoc,
  FileDiff as FoundryFileDiff,
  Finding as FoundryFinding,
  Item as FoundryItem,
  ItemFilter as FoundryItemFilter,
  ItemsChanged as FoundryItemsChanged,
  Ledger as FoundryLedger,
  LedgerQuery as FoundryLedgerQuery,
  LedgerRow as FoundryLedgerRow,
  Lesson as FoundryLesson,
  ManualTest as FoundryManualTest,
  NewItem as FoundryNewItem,
  PlaybookFile as FoundryPlaybookFile,
  PlaybookVersion as FoundryPlaybookVersion,
  Project as FoundryProject,
  ProjectsChanged as FoundryProjectsChanged,
  Proposal as FoundryProposal,
  PtyChunk as FoundryPtyChunk,
  ReviewNote as FoundryReviewNote,
  RunRecord as FoundryRunRecord,
  Scan as FoundryScan,
  Settings as FoundrySettings,
  Source as FoundrySource,
  Spec as FoundrySpec,
  StageModels as FoundryStageModels,
  Status as FoundryStatus,
  TermBacklog as FoundryTermBacklog,
  TermChunk as FoundryTermChunk,
  TranscriptPage as FoundryTranscriptPage,
} from "@bindings/core/foundry/models";

// --- Phase 28 Part B: Workbench and Later ---
export * as WorkbenchService from "@bindings/modules/workbench/service";
export {
  Attach as WorkbenchAttach,
  SessionSource as WorkbenchSessionSource,
  Status as WorkbenchStatus,
  TimelapseFormat as WorkbenchTimelapseFormat,
} from "@bindings/modules/workbench/models";
export type {
  Action as WorkbenchAction,
  Card as WorkbenchCard,
  Doc as WorkbenchDoc,
  FileRef as WorkbenchFileRef,
  LogEntry as WorkbenchLogEntry,
  Metric as WorkbenchMetric,
  NextAction as WorkbenchNextAction,
  Picture as WorkbenchPicture,
  Point as WorkbenchPoint,
  Project as WorkbenchProject,
  Session as WorkbenchSession,
  StepOptions as WorkbenchStepOptions,
  TimelapseOptions as WorkbenchTimelapseOptions,
} from "@bindings/modules/workbench/models";
export * as LaterService from "@bindings/modules/later/service";
export type { AddResult as LaterAddResult, NewItem as LaterNewItem, StepOptions as LaterStepOptions } from "@bindings/modules/later/models";
export type { LaterItem } from "@bindings/core/store/models";
// ── Phase 28 Part B: Inbox ──
export * as InboxService from "@bindings/modules/inbox/service";
export { CaptureKind as InboxCaptureKind, DestKind as InboxDestKind, LinkAction as InboxLinkAction } from "@bindings/modules/inbox/models";
export type {
  CaptureRequest as InboxCaptureRequest,
  CaptureResult as InboxCaptureResult,
  Changed as InboxChanged,
  Destination as InboxDestination,
  Item as InboxItem,
  Options as InboxOptions,
  RouteResult as InboxRouteResult,
} from "@bindings/modules/inbox/models";
export { InboxKind } from "@bindings/core/store/models";
// --- Phase 28 Part B: Notebook ---
export * as NotesService from "@bindings/modules/notes/service";
export type {
  Backlink as NoteBacklink,
  Changed as NotesChanged,
  Doc as NoteDoc,
  Embed as NoteEmbed,
  Listing as NoteListing,
  RenameResult as NoteRenameResult,
  Row as NoteRow,
  SaveResult as NoteSaveResult,
  TagCount as NoteTagCount,
  Template as NoteTemplate,
  Version as NoteVersion,
} from "@bindings/core/notes/models";
export type { AppendOptions as NotesAppendOptions, LinkTarget as NotesLinkTarget, MakeOptions as NotesMakeOptions } from "@bindings/modules/notes/models";
// --- Phase 28 Part B: Atlas and Recall ---
export * as AtlasService from "@bindings/modules/atlas/service";
export { EdgeKind as AtlasEdgeKind, NodeKind as AtlasNodeKind } from "@bindings/modules/atlas/models";
export type {
  Edge as AtlasEdge,
  Graph as AtlasGraph,
  Node as AtlasNode,
  Options as AtlasOptions,
  RelatedItem as AtlasRelatedItem,
} from "@bindings/modules/atlas/models";
export * as RecallService from "@bindings/modules/recall/service";
export { ScopeKind as RecallScopeKind, SourceKind as RecallSourceKind } from "@bindings/modules/recall/models";
export type {
  Answer as RecallAnswer,
  AskRequest as RecallAskRequest,
  Options as RecallOptions,
  ProjectChip as RecallProjectChip,
  Scope as RecallScope,
  Source as RecallSource,
  Status as RecallStatus,
} from "@bindings/modules/recall/models";
