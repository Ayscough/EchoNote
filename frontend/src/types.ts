export type Stage = {
  name: string;
  label: string;
  status: "pending" | "running" | "completed" | "failed";
  progress: number;
  message: string;
};

export type CaptureMode = "mic" | "system" | "dual";

export type NativeAudioCapabilities = {
  supported: boolean;
  platform: string;
  os_version?: string;
  modes: CaptureMode[];
  per_app?: boolean;
  reason?: string;
};

export type AudioAppTarget = {
  bundle_id: string;
  name: string;
  pid: number;
  playing: boolean;
  is_browser: boolean;
};

export type AISummaryActionItem = {
  todo_state?: "accepted" | "pending" | "dismissed";
  id: string;
  task: string;
  owner: string;
  deadline: string;
  done: boolean;
};

export type AISummaryTopic = {
  title: string;
  timestamp: string;
  summary: string;
};

export type GPTUsage = {
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number | null;
  total_tokens: number;
  peak_tokens: number;
  context_window: number | null;
  calls: number;
  reported_calls: number;
};

export type GPTActivity = {
  client: string;
  model: string;
  label: string;
  usage: GPTUsage | null;
};

export type AISummary = {
  reasoning_effort?: string;
  usage?: GPTUsage | null;
  template: string;
  provider: string;
  model: string;
  generated_at: string;
  overview: string;
  key_points: string[];
  decisions: string[];
  action_items: AISummaryActionItem[];
  topics: AISummaryTopic[];
  markdown: string;
};

export type AISummaryProviderId = "chatgpt" | "openai" | "deepseek" | "qwen" | "ollama" | "custom";

export type AISummaryProviderPreset = {
  reasoning_effort?: string;
  id: AISummaryProviderId;
  label: string;
  base_url: string;
  default_model: string;
  model: string;
  requires_key: boolean;
  local: boolean;
  hint: string;
  has_key: boolean;
  uses_asr_key: boolean;
};

export type AISummaryTemplate = {
  id: string;
  label: string;
  description: string;
};

export type AISummaryConfig = {
  chatgpt_client?: string;
  provider: AISummaryProviderId;
  base_url: string;
  model: string;
  has_key: boolean;
  uses_asr_key: boolean;
  configured: boolean;
  default_template: string;
  providers: Record<AISummaryProviderId, AISummaryProviderPreset>;
  templates: AISummaryTemplate[];
};

export type Job = {
  id: string;
  audio_filename: string;
  task_name?: string;
  notes?: string;
  capture_mode?: CaptureMode;
  media_kind?: "audio" | "video";
  job_type?: "job" | "collection";
  collection_id?: string | null;
  project_id?: string | null;
  collection_index?: number | null;
  collection_total?: number | null;
  collection_children?: string[];
  collection_completed?: number;
  collection_failed?: number;
  collection_current?: string;
  source_url?: string | null;
  source_deleted?: boolean;
  status: string;
  error?: string | null;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  stages: Record<string, Stage>;
  logs: string[];
  has_result: boolean;
};

export type Segment = {
  parent_id?: string | number;
  id: number | string;
  start: number;
  end: number;
  text: string;
  speaker: string;
  speaker_confidence: number;
  timestamp_quality?: string;
  effective_speaker?: string;
  display_speaker?: string;
  original_speaker?: string;
};

export type ReviewItem = {
  timestamp: [number, number];
  speaker: string;
  confidence: number;
  text: string;
  reasons: string[];
};

export type Bundle = {
  job?: Job;
  meeting: { metadata: Record<string, unknown>; segments: Segment[] };
  segments: Segment[];
  review: { segments?: ReviewItem[] };
  aliases: Record<string, string>;
  corrections: Record<string, string>;
  notes?: string;
  summary?: AISummary | null;
  external_id?: string;
};

export type Project = {
  id: string;
  name: string;
  job_count?: number;
  created_at: string;
  updated_at: string;
};

export type LegacyMeeting = {
  id: string;
  name: string;
  duration_seconds?: number;
  segment_count?: number;
};

export type ModelInfo = {
  id: string;
  name: string;
  repo: string;
  size: string;
  source?: string;
  path?: string;
  selected: boolean;
  installed: boolean;
  status: string;
  message: string;
};

export type ModelCatalog = {
  models: ModelInfo[];
  selected: string;
  platform_supported: boolean;
  environment_override: boolean;
};

export type CloudProvider = "deepgram" | "openai" | "groq" | "qwen";

export type NamedKey = {
  id: string;
  name: string;
  active: boolean;
};

export type CloudStatus = {
  provider: "local" | CloudProvider;
  providers: Record<CloudProvider, boolean>;
  supported: boolean;
  qwen_workspace: string;
};

export type Selection = {
  kind: "job" | "meeting";
  id: string;
};

export type Surface = "todos" | "library" | "engines" | "settings";

export type ThemePreference = "light" | "dark" | "system";

export type FloatingState = {
  status: string;
  elapsed: number;
  message: string;
};

export type AudioInputDevice = {
  deviceId: string;
  label: string;
};
