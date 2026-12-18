import { useEffect, useRef, useState } from "react";
import { request } from "../lib/api";
import { Button } from "./ui/primitives";

type Status = {running?: boolean; message?: string; done?: boolean; error?: string; ready?: boolean};

export function useSpeakerAnalysis(jobId: string, onReady: () => Promise<void>) {
  const [status, setStatus] = useState<Status>({});
  const [run, setRun] = useState(0);
  const current = useRef(jobId);
  current.current = jobId;
  const refresh = useRef(onReady);
  const seenRunning = useRef("");
  refresh.current = onReady;
  const url = "/api/jobs/" + jobId + "/speakers";
  useEffect(() => {
    if (!jobId) { setStatus({}); return; }
    let active = true;
    let timer = 0;
    const poll = async () => {
      try {
        const result = await request<Status>(url);
        if (!active) return;
        setStatus(result);
        if (result.running) {
          seenRunning.current = jobId;
          timer = window.setTimeout(poll, 1200);
        } else if (result.done && seenRunning.current === jobId) {
          seenRunning.current = "";
          await refresh.current();
        }
      } catch (err) {
        if (active) setStatus({error: err instanceof Error ? err.message : "分析状态读取失败"});
      }
    };
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [jobId, url, run]);
  const start = async (count: number) => {
    seenRunning.current = jobId;
    setStatus({running: true, message: "准备模型…"});
    try {
      await request(url + "?count=" + count, {method:"POST", headers:{"x-echonote":"speakers"}});
      if (current.current === jobId) setRun(x => x + 1);
    } catch (err) {
      if (current.current === jobId) setStatus({error: err instanceof Error ? err.message : "无法分析发言人"});
    }
  };
  return {status, start};
}

export function SpeakerAnalysis({analysis, dirty, done}: {
  analysis: ReturnType<typeof useSpeakerAnalysis>; dirty: boolean; done: boolean;
}) {
  const [count, setCount] = useState("");
  const {status, start} = analysis;
  const invalid = !!count && (!Number.isSafeInteger(Number(count)) || Number(count) < 1);
  return <section className="space-y-2.5 text-[12px] text-[var(--ink-secondary)]">
    <label className="flex items-center justify-between gap-2">
      <span className="font-medium text-[var(--ink-primary)]">发言人数</span>
      <input type="number" min={1} step={1} placeholder="自动估计" disabled={status.running}
        className="w-28 h-7 rounded-[6px] px-2 border border-[var(--hairline)] bg-[var(--surface-canvas)]"
        value={count} onChange={event => setCount(event.target.value)} />
    </label>
    <Button variant="primary" size="sm" className="w-full" disabled={status.running || invalid || dirty}
      onClick={() => void start(Number(count))}>
      {status.running ? "正在分析…" : done ? "重新区分发言人" : "区分发言人并对齐时间"}
    </Button>
    <div role="status" className="leading-relaxed">
      {status.error ? <span className="text-[var(--danger)]">{status.error}</span> :
        status.running ? status.message : invalid ? "请输入正整数，留空自动估计。" :
        dirty ? "请先保存手动标记。" : status.ready === false ? "首次使用将下载约 1.9 GB 模型。音频留在本机。" :
        done ? "已按声纹分组，编号不代表真实身份。重算后请核对姓名。" :
        "本地分析。人数留空时自动估计，填入已知人数可减少误分。"}
    </div>
  </section>;
}

