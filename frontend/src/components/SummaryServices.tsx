import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AISummaryConfig, GPTActivity, GPTUsage } from "../types";
import { Check, ExternalLink, RefreshCw } from "lucide-react";
import { request, wait } from "../lib/api";
import { Button } from "./ui/primitives";

import { createChatGPTCache, type ChatGPTPreview, type Model } from "../lib/chatgptCache";

type Server = { url: string; version: string; models: Model[] };
type Inputs = { model: string; setModel: (value: string) => void };

const field = "h-8 w-full min-w-0 rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--surface-canvas)] px-2 text-[12px] text-[var(--ink-primary)] focus:outline-[var(--accent)]";
const layout = "space-y-3 px-4 py-3 text-[12px] text-[var(--ink-secondary)]";
const row = "flex flex-wrap items-center gap-2";
const errorMessage = (reason: unknown) => reason instanceof Error ? reason.message : "请求失败，请稍后再试。";

function service<T>(action: string, client = "", address = "") {
  return request<T>("/api/ai-summary/service", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-EchoNote": "summary" },
    body: JSON.stringify({ action, client, address }),
  });
}

export const chatGPT = createChatGPTCache(service);

export function readSummaryStartup() {
  return service<{ config: AISummaryConfig; preview: ChatGPTPreview | null }>("startup");
}

function useChatGPT() {
  return useSyncExternalStore(chatGPT.subscribe, chatGPT.snapshot);
}

function ModelMenu({ list, model, setModel }: Inputs & { list: Model[] }) {
  return <label className="block space-y-1">
    <span>纪要模型</span>
    <select className={field} value={model} onChange={e => setModel(e.target.value)}>
      <option value="" disabled>选择模型</option>
      {list.map(m => <option key={m.id} value={m.id}>
        {m.name || m.id}{m.cloud ? " · 云端" : m.size ? " · " + (m.size/1e9).toFixed(1) + " GB" : ""}
      </option>)}
    </select>
  </label>;
}

export function OllamaSettings({ url, setUrl, model, setModel }: Inputs & {
  url: string; setUrl: (url: string) => void;
}) {
  const [servers, setServers] = useState<Server[]>([]);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState(false);
  const sequence = useRef(0);
  const selected = servers.find(s => s.url === url);
  async function discover(start = false, address = "", initial = false) {
    const id = ++sequence.current;
    setMessage("");
    setBusy(true);
    try {
      let result = await service<{ installed: boolean; servers: Server[] }>(start ? "start-ollama" : "ollama", "", address);
      for (let i = 0; start && !result.servers.length && i < 8 && id === sequence.current; i++) {
        await wait(850);
        result = await service("ollama");
      }
      if (id !== sequence.current) return;
      setInstalled(result.installed);
      setServers(result.servers);
      const matched = result.servers.find(s => s.url === url);
      if (initial && url && !matched && url !== "http://127.0.0.1:11434/v1") {
        setMessage("保留已保存的地址，可手动读取此端口或重新检测。");
        setManual(true);
        return;
      }
      const current = matched || result.servers[0];
      if (!current) {
        setMessage("未连接到 Ollama。请启动应用，或手动填写本机地址和端口。");
        setManual(true);
        return;
      }
      setUrl(current.url);
      setModel(current.models.find(m => m.id === model)?.id || current.models.find(m => !m.cloud)?.id || "");
      setManual(false);
    } catch (e) {
      if (id === sequence.current) setMessage(errorMessage(e));
    } finally {
      if (id === sequence.current) setBusy(false);
    }
  }
  useEffect(() => { void discover(false, "", true); return () => { sequence.current++; }; }, []);
  return <div className={layout}>
    <div className={row}>
      <span role="status" className="mr-auto">{busy ? "正在读取本机服务…" : selected ?
        "已连接 · Ollama " + selected.version + " · " + selected.models.length + " 个模型" : message}</span>
      {!busy && !selected && installed && <Button size="sm" onClick={() => void discover(true)}>启动 Ollama</Button>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void discover()}>
        <RefreshCw size={12} className={busy ? "animate-spin" : ""}/>重新检测
      </Button>
    </div>
    <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <label className="block min-w-0 space-y-1">
        <span>服务地址与端口</span>
        {manual ? <input className={field} disabled={busy} value={url} onChange={e => setUrl(e.target.value)}/> :
          <select className={field} disabled={busy} value={url} onChange={e => {
            setUrl(e.target.value);
            setModel(servers.find(s => s.url === e.target.value)?.models.find(m => !m.cloud)?.id || "");
          }}>
            {servers.map(s => <option key={s.url} value={s.url}>{s.url}</option>)}
          </select>}
      </label>
      {manual ? <label className="block space-y-1"><span>模型名称</span>
        <input className={field} value={model} disabled={busy} onChange={e => setModel(e.target.value)}/></label> :
        <ModelMenu list={selected?.models || []} model={model} setModel={setModel}/>}
    </div>
    <div className={row}>
      {manual ? <Button size="xs" disabled={busy} onClick={() => void discover(false, url)}>读取此端口的模型</Button> :
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setManual(true)}>手动设置</Button>}
      {selected && !selected.models.length && <span>尚未安装模型，请在 Ollama 下载后重新检测。</span>}
      {selected && message && <span role="alert">{message}</span>}
    </div>
  </div>;
}

const effortLabels: Record<string, string> = {
  none: "关闭", minimal: "极低", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高",
};

type EffortProps = { effort: string; setEffort: (value: string) => void };

function EffortSelect({ effort, setEffort, model, disabled }: EffortProps & {model?: Model; disabled: boolean}) {
  const levels = model?.efforts ?? [];
  return <label className="block space-y-1">
    <span>思考强度</span>
    <select className={field} aria-label="思考强度" value={effort} disabled={disabled || (!levels.length && !effort)}
      onChange={e => setEffort(e.target.value)}>
      <option value="">自动</option>
      {effort && !levels.includes(effort) && <option disabled value={effort}>{effortLabels[effort] || effort} · 待验证</option>}
      {levels.map(level => <option key={level} value={level}>{effortLabels[level] || level}</option>)}
    </select>
  </label>;
}

const count = (n: number) => n.toLocaleString("zh-CN");

export function GPTMeter({ usage, label, capacity, effort }: {
  usage?: GPTUsage | null; label: string; capacity?: number | null; effort?: string;
}) {
  const windowSize = usage?.context_window ?? capacity;
  const percent = usage && windowSize ? usage.peak_tokens / windowSize * 100 : null;
  const partial = usage && usage.reported_calls < usage.calls;
  return <div className="space-y-1.5 text-[11.5px] tabular-nums text-[var(--ink-secondary)]">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="break-all font-medium">{label}{effort !== undefined && " · 思考 " + (effortLabels[effort] || "自动")}</span>
      {windowSize ? <span>
        {usage && usage.calls > 1 ? "单次峰值" : "上下文"} {usage && count(usage.peak_tokens) + " / "}{count(windowSize)}
        {percent !== null && " · " + (percent > 0 && percent < 0.1 ? "<0.1" : percent.toFixed(1)) + "%"}
      </span> : null}
    </div>
    {percent !== null && <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-active)]"
      role="meter" aria-label="上下文占用" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,percent)}>
      <div className="h-full rounded-full transition-[width] motion-reduce:transition-none"
        style={{width: Math.min(percent,100) + "%", backgroundColor: percent >= 90 ? "var(--warn)" : "var(--accent)"}}/>
    </div>}
    {usage ? <div className="flex flex-wrap gap-x-3 gap-y-1">
      <span>{partial ? "部分统计" : "合计"} {count(usage.total_tokens)} tokens</span>
      <span>输入 {count(usage.input_tokens)}</span>
      <span>输出 {count(usage.output_tokens)}{usage.reasoning_tokens != null && "（含推理 " + count(usage.reasoning_tokens) + "）"}</span>
      {usage.calls > 1 && <span>{usage.reported_calls}/{usage.calls} 次请求已统计</span>}
    </div> : <p>{usage === null ? "本次未返回用量数据" : "测试连接或生成纪要后显示实际占用"}</p>}
  </div>;
}

export function GPTControls({ client, model, disabled, effort, setEffort }: EffortProps & {
  client?: string; model: string; disabled: boolean;
}) {
  const { session, models, sessionError, modelError } = useChatGPT();
  const [usageError, setError] = useState("");
  useEffect(() => { void chatGPT.refresh(); }, [client, model]);
  const sameAccount = !!client && client === session?.active;
  const info = sameAccount ? models?.find(m => m.id === model) : undefined;
  const error = usageError || sessionError || modelError ||
    (session && (!sameAccount || (models && !info)) ? "请在识别引擎中重新选择模型" : "");
  return <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--ink-secondary)]">
    <div className="min-w-0 flex-[1_1_220px] space-y-1">
      <div className={row}>
        <span className="font-medium text-[var(--ink-primary)]">ChatGPT · {model}</span>
        <Button size="xs" variant="ghost" onClick={() => void service("usage").catch(e => setError(errorMessage(e)))}>
          查看套餐用量 <ExternalLink size={11}/>
        </Button>
      </div>
      <p>生成时发送标题、文稿和笔记至 OpenAI，录音保留在本机。</p>
      {error && <button className="cursor-pointer text-[var(--danger)]" onClick={() => { setError(""); void chatGPT.refresh(true); }}>{error} · 重试</button>}
    </div>
    <div className="w-[118px]" title="仅调整当前文稿，默认强度可在识别引擎中设置">
      <EffortSelect effort={effort} setEffort={setEffort} model={info} disabled={disabled}/>
    </div>
  </div>;
}

function windowName(minutes: number | null, index: number) {
  if (!minutes) return index ? "次要窗口" : "主要窗口";
  if (minutes % 1440 === 0) return minutes / 1440 + " 天";
  if (minutes % 60 === 0) return minutes / 60 + " 小时";
  return minutes + " 分钟";
}

function PlanQuota({ client, activity }: {client: string; activity?: GPTActivity}) {
  const { quota: data, quotaError } = useChatGPT();
  const [usageError, setError] = useState("");
  const [manual, setManual] = useState(false);
  useEffect(() => { void chatGPT.loadQuota(); }, [client, activity]);
  useEffect(() => {
    const recheck = () => {
      if (document.visibilityState !== "visible") return;
      void chatGPT.refresh().then(() => {
        if (chatGPT.snapshot().session?.active === client) void chatGPT.loadQuota();
      });
    };
    const timer = window.setInterval(recheck, 60_000);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [client]);
  async function reload() {
    setManual(true);
    setError("");
    try { await chatGPT.loadQuota(true); }
    finally { setManual(false); }
  }
  return <section className="space-y-2 border-t border-[var(--hairline)] pt-2">
    <div className={row}>
      <span className="mr-auto font-medium text-[var(--ink-primary)]">Codex 剩余额度{data?.workspace && " · " + data.workspace}</span>
      {data?.observed && <span>更新于 {new Date(data.observed * 1000).toLocaleString("zh-CN", {
        month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
      })}</span>}
      <Button size="xs" variant="ghost" disabled={manual} onClick={() => void reload()}>{manual ? "刷新中…" : "刷新额度"}</Button>
      <Button size="xs" variant="ghost" onClick={() => void service("usage").catch(e => setError(errorMessage(e)))}>
        套餐用量 <ExternalLink size={11}/>
      </Button>
    </div>
    {usageError && <p role="alert">{usageError}</p>}
    {quotaError && <p title={quotaError}>{data ? "暂未更新，显示上次额度" : quotaError}</p>}
    {data && <div className="grid grid-cols-[repeat(auto-fit,minmax(185px,1fr))] gap-4 tabular-nums">
      {data.windows.map(({minutes,remaining,reset},i) => {
        const name = windowName(minutes,i);
        return <div key={i} className="space-y-1.5">
          <div className="flex justify-between"><span>{name}</span><strong>{remaining}%</strong></div>
          <div role="meter" aria-label={name + "剩余额度"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={remaining}
            className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-active)]">
            <div className="h-full rounded-full" style={{width: remaining + "%", background: remaining <= 10 ? "var(--warn)" : "var(--ok)"}}/>
          </div>
          {reset && <div className="text-[11px]">{new Date(reset * 1000).toLocaleString("zh-CN", {
            month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false
          })} 重置</div>}
        </div>;
      })}
    </div>}
  </section>;
}

export function ChatGPTSettings({ model, setModel, effort, setEffort, activity, savedClient }: Inputs & EffortProps & {
  activity?: GPTActivity; savedClient?: string;
}) {
  const { session, models, restored, auth, sessionError, modelError } = useChatGPT();
  const [manual, setManual] = useState(false);
  const previousClient = useRef(savedClient ?? "");
  const modelRow = useRef<HTMLDivElement>(null);
  const revealModels = useRef(false);
  const active = session?.accounts.find(a => a.id === session.active);
  const selected = models?.find(m => m.id === model);
  const latest = activity && activity.client === active?.id && activity.model === model ? activity : undefined;
  const loggingIn = auth === "login";
  const error = sessionError || modelError;

  useEffect(() => { void chatGPT.refresh(); }, []);
  useEffect(() => {
    if (!session) return;
    if (!session.active || (previousClient.current !== session.active && !models)) {
      setModel("");
      setEffort("");
    } else if (models && !selected) {
      setModel(models[0]?.id ?? "");
      setEffort("");
    } else if (selected && effort && !selected.efforts?.includes(effort)) {
      setEffort("");
    }
  }, [session, models, selected, effort, setModel, setEffort]);

  useEffect(() => {
    if (!session || previousClient.current === session.active) return;
    previousClient.current = session.active;
    setEffort("");
  }, [session, setEffort]);

  async function reload() {
    setManual(true);
    try { await chatGPT.refresh(true); }
    finally { setManual(false); }
  }
  useEffect(() => {
    if (!models || !active || !revealModels.current) return;
    revealModels.current = false;
    modelRow.current?.scrollIntoView({block: "nearest"});
  }, [models, active]);

  return <div className={layout}>
      {!active && <div className={row}>
        <img src="/chatgpt.png" width={32} height={32} alt="" />
        {(session || loggingIn || error) && <Button variant="record" disabled={!!auth}
          onClick={() => { revealModels.current = true; void chatGPT.authenticate("login"); }}>
          {loggingIn ? "等待授权…" : "登录 ChatGPT"}
        </Button>}
        {!session && !loggingIn && !error && <span className="font-medium">ChatGPT</span>}
        {loggingIn && <span role="status">请在浏览器完成授权，登录后自动读取模型和额度。</span>}
      </div>}
      {active && <div className={row}>
        <div className={`mr-auto flex min-w-0 items-center gap-3${revealModels.current ? " en-connected" : ""}`} role="status">
          <img src="/chatgpt.png" width={38} height={38} className="shrink-0" alt="" />
          <div className="min-w-0">
            <strong className="flex items-center gap-1.5 text-[13px] text-[var(--ink-primary)]">
              {restored || sessionError ? "ChatGPT · 上次连接" : "ChatGPT 已连接"}
              {!restored && !sessionError && <span className="grid size-3.5 place-items-center rounded-full bg-[var(--ok)] text-[var(--surface-canvas)]">
                <Check size={10} strokeWidth={3} aria-hidden />
              </span>}
            </strong>
            <span className="block min-h-[1.5em] break-all">{active.label}</span>
          </div>
        </div>
        <Button variant="ghost" size="xs" disabled={manual || !!auth} onClick={() => void reload()}>{manual ? "刷新中…" : "刷新模型"}</Button>
        <Button variant="ghost" size="xs" disabled={!!auth} onClick={() => void chatGPT.authenticate("logout")}>{auth === "logout" ? "正在退出…" : "退出登录"}</Button>
      </div>}
      {active && <>
        <div ref={modelRow} className="grid grid-cols-[minmax(0,1fr)_minmax(100px,30%)] gap-3">
          <ModelMenu list={models ?? (model ? [{id: model}] : [])} model={model} setModel={id => { setModel(id); setEffort(""); }} />
          <EffortSelect model={selected} effort={effort} setEffort={setEffort} disabled={!!auth}/>
        </div>
        {selected && <GPTMeter label={latest?.label ?? "模型上下文"} usage={latest?.usage} capacity={selected.context_window}/>}
        <PlanQuota key={active.id} client={active.id} activity={latest}/>
      </>}
    {error && <div role="alert" title={error} className="text-[var(--ink-secondary)]">
      {active && models?.length ? "暂未更新，显示上次的连接信息" : error}
      {!active && <Button variant="ghost" size="xs" disabled={manual || !!auth} onClick={() => void reload()}>重试</Button>}
    </div>}
  </div>;
}
