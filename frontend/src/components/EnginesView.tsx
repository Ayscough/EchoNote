import { Segments, useContentChange } from "./ui/Motion";
import { ChatGPTSettings, OllamaSettings } from "./SummaryServices";
import { Check, ChevronLeft, KeyRound, PanelLeftOpen, Plus, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import {
  CLOUD_NAMES,
  CLOUD_TAGS,
  isMacPlatform,
  startMainWindowDrag,
  toggleMainWindowMaximize,
} from "../lib/api";
import { cn } from "../lib/utils";
import type {
  AISummaryConfig,
  GPTActivity,
  AISummaryProviderId,
  CloudProvider,
  CloudStatus,
  ModelCatalog,
  NamedKey,
} from "../types";
import { CloudKeyDialog } from "./CloudKeyDialog";
import { LocalModelDialog } from "./LocalModelDialog";
import { Button, MacTooltip, StatusDot } from "./ui/primitives";

type Props = {
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onBack: () => void;
  isDesktop: boolean;
  activeEngineLabel: string;
  activeEngineIsCloud: boolean;
  modelCatalog: ModelCatalog | null;
  modelError: string;
  onModelAction: (id: string, action: "select" | "download" | "verify") => void;
  onAddLocalModel: (
    name: string,
    source: "local" | "huggingface",
    location: string,
  ) => Promise<boolean>;
  localModelBusy: boolean;
  localModelError: string;
  onClearLocalModelError: () => void;
  cloudStatus: CloudStatus | null;
  cloudProvider: CloudProvider;
  onSelectCloudProviderTab: (provider: CloudProvider) => void;
  cloudKeys: NamedKey[];
  cloudKeyName: string;
  onCloudKeyNameChange: (v: string) => void;
  cloudKey: string;
  onCloudKeyChange: (v: string) => void;
  qwenWorkspace: string;
  onQwenWorkspaceChange: (v: string) => void;
  cloudError: string;
  onClearCloudError: () => void;
  cloudBusy: boolean;
  onCloudAction: (
    action: "save" | "local" | "select" | "workspace" | "selectKey" | "rename" | "delete",
    keyId?: string,
    renameVal?: string,
  ) => Promise<boolean>;
  aiSummaryConfig: AISummaryConfig | null;
  aiSummaryBusy: boolean;
  gptActivity?: GPTActivity;
  onSaveAISummaryConfig: (payload: {
    provider: AISummaryProviderId;
    base_url?: string;
    model?: string;
    api_key?: string;
    clear_api_key?: boolean;
    default_template?: string;
    reasoning_effort?: string;
  }) => Promise<boolean>;
  onTestAISummaryConnection: () => Promise<boolean>;
  onAskConfirm: (message: string) => Promise<boolean>;
};

export function EnginesView({
  sidebarCollapsed,
  onExpandSidebar,
  onBack,
  isDesktop,
  activeEngineLabel,
  activeEngineIsCloud,
  modelCatalog,
  modelError,
  onModelAction,
  onAddLocalModel,
  localModelBusy,
  localModelError,
  onClearLocalModelError,
  cloudStatus,
  cloudProvider,
  onSelectCloudProviderTab,
  cloudKeys,
  cloudKeyName,
  onCloudKeyNameChange,
  cloudKey,
  onCloudKeyChange,
  qwenWorkspace,
  onQwenWorkspaceChange,
  cloudError,
  onClearCloudError,
  cloudBusy,
  onCloudAction,
  aiSummaryConfig,
  aiSummaryBusy,
  onSaveAISummaryConfig,
  gptActivity,
  onTestAISummaryConnection,
  onAskConfirm,
}: Props) {
  const [localDialogOpen, setLocalDialogOpen] = useState(false);
  const [keyDialogOpen, setKeyDialogOpen] = useState(false);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editingKeyName, setEditingKeyName] = useState("");
  const initialPreset = aiSummaryConfig?.providers[aiSummaryConfig.provider];
  const [aiTab, setAiTab] = useState<AISummaryProviderId>(aiSummaryConfig?.provider ?? "openai");
  const providerRef = useContentChange(aiTab);
  const [aiBaseUrl, setAiBaseUrl] = useState(initialPreset?.base_url ?? "");
  const [aiModel, setAiModel] = useState(initialPreset?.model ?? "");
  const [aiEffort, setAiEffort] = useState(initialPreset?.reasoning_effort ?? "");
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiDefaultTemplate, setAiDefaultTemplate] = useState("meeting");
  const isMacDesktop = isDesktop && isMacPlatform();

  useEffect(() => {
    if (!aiSummaryConfig) return;
    setAiTab(aiSummaryConfig.provider);
    setAiDefaultTemplate(aiSummaryConfig.default_template || "meeting");
    const active = aiSummaryConfig.providers[aiSummaryConfig.provider];
    if (active) {
      setAiBaseUrl(active.base_url);
      setAiModel(active.model);
      setAiEffort(active.reasoning_effort || "");
    }
  }, [aiSummaryConfig?.provider]);

  const selectAiTab = (pid: AISummaryProviderId) => {
    setAiTab(pid);
    setAiApiKey("");
    const preset = aiSummaryConfig?.providers[pid];
    if (preset) {
      setAiBaseUrl(preset.base_url);
      setAiModel(preset.model);
      setAiEffort(preset.reasoning_effort || "");
    }
  };

  const activeAiPreset = aiSummaryConfig?.providers[aiTab];

  return (
    <main className="flex h-full flex-1 min-w-0 flex-col bg-[var(--surface-canvas)]">
      <header
        onMouseDown={startMainWindowDrag}
        onDoubleClick={toggleMainWindowMaximize}
        className={cn(
          "flex h-[48px] shrink-0 items-center justify-between border-b border-[var(--hairline)] px-5",
          sidebarCollapsed && isMacDesktop && "pl-[82px]",
        )}
      >
        <div className="flex items-center gap-2">
          {sidebarCollapsed && (
            <MacTooltip content="展开侧栏" shortcut="⌘\">
              <Button variant="ghost" size="icon" onClick={onExpandSidebar} aria-label="展开侧栏">
                <PanelLeftOpen size={15} />
              </Button>
            </MacTooltip>
          )}
          <Button variant="ghost" size="sm" onClick={onBack} className="-ml-1 text-[var(--ink-secondary)]">
            <ChevronLeft size={14} /> 返回
          </Button>
          <span className="h-3.5 w-px bg-[var(--hairline-strong)]" aria-hidden="true" />
          <h1 className="text-[14.5px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)]">
            识别引擎
          </h1>
        </div>
        <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--surface-subtle)] px-3 text-[12px] font-medium text-[var(--ink-primary)]">
          <StatusDot status={activeEngineIsCloud ? "cloud" : "local"} />
          <span>{activeEngineLabel}</span>
        </span>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-[740px] space-y-8">
          {/* Local Apple Silicon MLX Models */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[12px] font-semibold text-[var(--ink-secondary)]">
                本地模型 · Apple Silicon MLX
              </h2>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => {
                  onClearLocalModelError();
                  setLocalDialogOpen(true);
                }}
                disabled={!modelCatalog?.platform_supported}
              >
                <Plus size={12} /> 添加模型
              </Button>
            </div>

            {modelError && (
              <div className="rounded-[8px] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
                {modelError}
              </div>
            )}

            <div className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[10px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40">
              {modelCatalog?.models.map((model) => {
                const isActiveLocal =
                  model.selected && (!cloudStatus || cloudStatus.provider === "local");
                const busyModel = model.status === "downloading" || model.status === "verifying";

                return (
                  <div
                    key={model.id}
                    className={cn(
                      "flex items-center justify-between gap-4 px-4 py-3 transition-colors",
                      isActiveLocal && "bg-[var(--surface-selected)]/60",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <strong className="truncate text-[13.5px] font-semibold text-[var(--ink-primary)]">
                          {model.name}
                        </strong>
                        {isActiveLocal && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ok-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ok)]">
                            <Check size={10} /> 使用中
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[12px] text-[var(--ink-tertiary)] font-mono">
                        {model.source === "huggingface"
                          ? model.repo
                          : model.source === "local"
                            ? model.path
                            : model.size}
                        {model.message ? ` · ${model.message}` : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!model.installed && (
                        <Button
                          variant="primary"
                          size="xs"
                          onClick={() => onModelAction(model.id, "download")}
                          disabled={!modelCatalog.platform_supported || busyModel}
                        >
                          {model.status === "downloading" ? "下载中…" : "下载"}
                        </Button>
                      )}
                      {model.installed && (
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => onModelAction(model.id, "verify")}
                          disabled={!modelCatalog.platform_supported || busyModel}
                        >
                          {model.status === "verifying" ? "验证中…" : "验证"}
                        </Button>
                      )}
                      {model.installed &&
                        (!model.selected || cloudStatus?.provider !== "local") && (
                          <Button
                            variant="primary"
                            size="xs"
                            onClick={() => onModelAction(model.id, "select")}
                            disabled={
                              !modelCatalog.platform_supported ||
                              modelCatalog.environment_override ||
                              (model.source !== "builtin" && model.status !== "verified")
                            }
                          >
                            启用
                          </Button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Cloud ASR Providers */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[12px] font-semibold text-[var(--ink-secondary)]">
                云端语音识别 API
              </h2>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => {
                  onClearCloudError();
                  setKeyDialogOpen(true);
                }}
                disabled={cloudBusy || !cloudStatus?.supported}
              >
                <Plus size={12} /> 添加密钥
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(["qwen", "deepgram", "openai", "groq"] as CloudProvider[]).map((prov) => {
                const inUse = cloudStatus?.provider === prov;
                const focused = cloudProvider === prov;
                return (
                  <button
                    key={prov}
                    type="button"
                    disabled={cloudBusy}
                    onClick={() => {
                      setEditingKeyId(null);
                      onSelectCloudProviderTab(prov);
                    }}
                    className={cn(
                      "flex flex-col items-start gap-1 rounded-[9px] border px-3 py-2.5 text-left transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] cursor-pointer",
                      focused
                        ? "border-[var(--accent)] bg-[var(--surface-selected)]"
                        : "border-[var(--hairline)] bg-[var(--surface-sidebar)]/40 hover:border-[var(--hairline-strong)] hover:bg-[var(--surface-hover)]",
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span className="truncate text-[12.5px] font-semibold text-[var(--ink-primary)]">
                        {CLOUD_NAMES[prov]}
                      </span>
                      {inUse && <StatusDot status="cloud" />}
                    </div>
                    <span className="truncate text-[11px] text-[var(--ink-tertiary)]">
                      {CLOUD_TAGS[prov]}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[10px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40">
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-2">
                  <strong className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    {CLOUD_NAMES[cloudProvider]}
                  </strong>
                  {cloudStatus?.provider === cloudProvider && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)]">
                      <Check size={10} /> 当前引擎
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {cloudKeys.length > 0 && cloudStatus?.provider !== cloudProvider && (
                    <Button
                      variant="primary"
                      size="xs"
                      onClick={() => void onCloudAction("select")}
                      disabled={cloudBusy}
                    >
                      启用服务
                    </Button>
                  )}
                  {cloudStatus?.provider === cloudProvider && (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => void onCloudAction("local")}
                      disabled={cloudBusy}
                    >
                      切回本地模型
                    </Button>
                  )}
                </div>
              </div>

              {cloudProvider === "qwen" && (
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="text-[12.5px] font-medium text-[var(--ink-secondary)]">
                    Workspace ID
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={qwenWorkspace}
                      onChange={(e) => onQwenWorkspaceChange(e.target.value)}
                      placeholder="llm-xxxxxxxx"
                      disabled={cloudBusy}
                      className="h-7 w-[200px] rounded-[6px] bg-[var(--surface-canvas)] border border-[var(--hairline)] px-2.5 text-[12px] font-mono text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <Button
                      variant="secondary"
                      size="xs"
                      className="h-7"
                      onClick={() => void onCloudAction("workspace")}
                      disabled={cloudBusy || !qwenWorkspace.trim()}
                    >
                      保存
                    </Button>
                  </div>
                </div>
              )}

              {cloudKeys.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-6 text-[12.5px] text-[var(--ink-tertiary)]">
                  <KeyRound size={14} /> 尚未添加密钥
                </div>
              ) : (
                cloudKeys.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    {editingKeyId === item.id ? (
                      <div className="flex w-full items-center gap-2">
                        <input
                          autoFocus
                          value={editingKeyName}
                          onChange={(e) => setEditingKeyName(e.target.value)}
                          maxLength={60}
                          className="h-7 flex-1 rounded-[6px] bg-[var(--surface-canvas)] border border-[var(--accent)] px-2 text-[12.5px] focus:outline-none"
                        />
                        <Button
                          variant="primary"
                          size="xs"
                          onClick={() =>
                            void onCloudAction("rename", item.id, editingKeyName).then((ok) => {
                              if (ok) setEditingKeyId(null);
                            })
                          }
                          disabled={cloudBusy || !editingKeyName.trim()}
                        >
                          保存
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => setEditingKeyId(null)}
                        >
                          取消
                        </Button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 min-w-0">
                          <KeyRound size={13} className="text-[var(--ink-tertiary)] shrink-0" />
                          <span className="truncate text-[13px] font-medium text-[var(--ink-primary)]">
                            {item.name}
                          </span>
                          {item.active && (
                            <span className="rounded-full bg-[var(--ok-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ok)]">
                              活动
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {!item.active && (
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => void onCloudAction("selectKey", item.id)}
                              disabled={cloudBusy}
                            >
                              启用
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setEditingKeyId(item.id);
                              setEditingKeyName(item.name);
                            }}
                            disabled={cloudBusy}
                          >
                            重命名
                          </Button>
                          <Button
                            variant="danger-ghost"
                            size="xs"
                            onClick={() => {
                              void onAskConfirm(`删除密钥“${item.name}”？`).then((ok) => {
                                if (ok) void onCloudAction("delete", item.id);
                              });
                            }}
                            disabled={cloudBusy}
                          >
                            删除
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                ))
              )}
            </div>

            {cloudError && !keyDialogOpen && (
              <div className="rounded-[8px] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
                {cloudError}
              </div>
            )}
          </section>

          {/* AI Meeting Summary & Action Items Model */}
          <section className="space-y-3 pb-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
                <Sparkles size={12.5} className="opacity-75" />
                <span>AI 会议纪要与总结模型</span>
              </h2>
              {aiSummaryConfig && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                    aiSummaryConfig.configured
                      ? "bg-[var(--ok-soft)] text-[var(--ok)]"
                      : "bg-[var(--surface-subtle)] text-[var(--ink-tertiary)]",
                  )}
                >
                  {aiSummaryConfig.configured
                    ? `已启用 · ${aiSummaryConfig.providers[aiSummaryConfig.provider]?.label} (${aiSummaryConfig.model})`
                    : "尚未配置"}
                </span>
              )}
            </div>

            {aiSummaryConfig && (
              <div className="space-y-3">
                {/* Provider Tabs */}
                <Segments value={aiTab} label="纪要服务" className="flex flex-wrap gap-1 rounded-[9px] bg-[var(--surface-subtle)] p-1">
                  {(["chatgpt", "ollama", "openai", "deepseek", "qwen", "custom"] as AISummaryProviderId[]).map(
                    (pid) => {
                      const item = aiSummaryConfig.providers[pid];
                      if (!item) return null;
                      const isTab = aiTab === pid;
                      const isCurrent = aiSummaryConfig.provider === pid && aiSummaryConfig.configured;
                      return (
                        <button
                          key={pid} aria-pressed={isTab}
                          type="button"
                          onClick={() => selectAiTab(pid)}
                          className={cn(
                            "flex h-7 flex-1 min-w-[84px] items-center justify-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-120 cursor-pointer",
                            isTab
                              ? "text-[var(--ink-primary)]"
                              : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                          )}
                        >
                          <span>{item.label}</span>
                          {isCurrent && <StatusDot status="completed" />}
                        </button>
                      );
                    },
                  )}
                </Segments>

                {/* Config Card */}
                <div ref={providerRef} className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[10px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40">
                  <div className="px-4 py-2.5 text-[12px] text-[var(--ink-secondary)]">
                    {activeAiPreset?.hint}
                  </div>

                  {aiTab === "chatgpt" ? (
                    <ChatGPTSettings effort={aiEffort} setEffort={setAiEffort} activity={gptActivity}
                      savedClient={aiSummaryConfig.chatgpt_client} model={aiModel} setModel={setAiModel} />
                  ) : aiTab === "ollama" ? (
                    <OllamaSettings url={aiBaseUrl} setUrl={setAiBaseUrl} model={aiModel} setModel={setAiModel} />
                  ) : (
                  <div className="grid grid-cols-1 gap-3 px-4 py-3 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                        Base URL（OpenAI 兼容）
                      </span>
                      <input
                        value={aiBaseUrl}
                        onChange={(e) => setAiBaseUrl(e.target.value)}
                        placeholder="https://api.openai.com/v1"
                        disabled={aiSummaryBusy}
                        className="h-8 w-full rounded-[7px] bg-[var(--surface-canvas)] border border-[var(--hairline-strong)] px-2.5 font-mono text-[12px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-medium text-[var(--ink-secondary)]">
                        模型名称
                      </span>
                      <input
                        value={aiModel}
                        onChange={(e) => setAiModel(e.target.value)}
                        placeholder={activeAiPreset?.default_model || "gpt-4o-mini / qwen2.5:7b"}
                        disabled={aiSummaryBusy}
                        className="h-8 w-full rounded-[7px] bg-[var(--surface-canvas)] border border-[var(--hairline-strong)] px-2.5 font-mono text-[12px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>
                  </div>

                  )}

                  {aiTab !== "chatgpt" && !activeAiPreset?.local && (
                    <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-3">
                      <label className="flex-1 min-w-[220px] space-y-1">
                        <span className="flex items-center gap-2 text-[11.5px] font-medium text-[var(--ink-secondary)]">
                          <span>API Key（存入 macOS 钥匙串）</span>
                          {activeAiPreset?.has_key && (
                            <span className="rounded-full bg-[var(--ok-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ok)]">
                              {activeAiPreset.uses_asr_key ? "已自动复用识别密钥" : "已保存"}
                            </span>
                          )}
                        </span>
                        <input
                          type="password"
                          value={aiApiKey}
                          onChange={(e) => setAiApiKey(e.target.value)}
                          placeholder={
                            activeAiPreset?.has_key
                              ? "留空则继续使用已保存密钥，或输入新密钥覆盖"
                              : "输入 API Key"
                          }
                          disabled={aiSummaryBusy}
                          className="h-8 w-full rounded-[7px] bg-[var(--surface-canvas)] border border-[var(--hairline-strong)] px-2.5 font-mono text-[12px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </label>
                      {activeAiPreset?.has_key && !activeAiPreset.uses_asr_key && (
                        <Button
                          variant="danger-ghost"
                          size="sm"
                          disabled={aiSummaryBusy}
                          onClick={() =>
                            void onSaveAISummaryConfig({
                              provider: aiTab,
                              base_url: aiBaseUrl,
                              model: aiModel,
                              clear_api_key: true,
                              default_template: aiDefaultTemplate,
                            })
                          }
                        >
                          清除密钥
                        </Button>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <label className="flex items-center gap-2 text-[12px] text-[var(--ink-secondary)]">
                      <span>默认纪要模板</span>
                      <select
                        value={aiDefaultTemplate}
                        onChange={(e) => setAiDefaultTemplate(e.target.value)}
                        disabled={aiSummaryBusy}
                        className="h-7 rounded-[6px] bg-[var(--surface-canvas)] border border-[var(--hairline-strong)] px-2 text-[12px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        {aiSummaryConfig.templates.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        title="保存并启用后测试当前配置"
                        disabled={aiSummaryBusy || !aiSummaryConfig.configured || aiSummaryConfig.provider !== aiTab ||
                          (aiTab === "chatgpt" && aiEffort !== (activeAiPreset?.reasoning_effort || "")) ||
                          aiModel !== aiSummaryConfig.model || aiBaseUrl !== aiSummaryConfig.base_url || !!aiApiKey}
                        onClick={() => void onTestAISummaryConnection()}
                      >
                        测试连接
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={aiSummaryBusy || !aiBaseUrl.trim() || !aiModel.trim()}
                        onClick={() =>
                          void onSaveAISummaryConfig({
                            provider: aiTab,
                            base_url: aiBaseUrl.trim(),
                            model: aiModel.trim(),
                            api_key: aiApiKey.trim() || undefined,
                            default_template: aiDefaultTemplate,
                            reasoning_effort: aiTab === "chatgpt" ? aiEffort : undefined,
                          }).then((ok) => {
                            if (ok) setAiApiKey("");
                          })
                        }
                      >
                        {aiSummaryBusy ? "保存中…" : "保存并启用"}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      <LocalModelDialog
        open={localDialogOpen}
        busy={localModelBusy}
        error={localModelError}
        onClose={() => {
          setLocalDialogOpen(false);
          onClearLocalModelError();
        }}
        onAdd={onAddLocalModel}
      />

      <CloudKeyDialog
        open={keyDialogOpen}
        provider={CLOUD_NAMES[cloudProvider]}
        name={cloudKeyName}
        apiKey={cloudKey}
        busy={cloudBusy}
        error={cloudError}
        onNameChange={onCloudKeyNameChange}
        onKeyChange={onCloudKeyChange}
        onClose={() => {
          setKeyDialogOpen(false);
          onCloudKeyChange("");
          onCloudKeyNameChange("");
          onClearCloudError();
        }}
        onSave={() => onCloudAction("save")}
      />
    </main>
  );
}
