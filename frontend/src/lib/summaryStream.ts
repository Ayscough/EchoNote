import { API } from "./api";
import type { AISummary } from "../types";

export type SummaryProgress = {
  jobId: string;
  stage: string;
  phase: string;
  elapsed: number;
  preview: string;
  count?: number;
  speed?: number;
  exact?: boolean;
};
type Saved = {summary: AISummary; notes: string};
type Event = Partial<SummaryProgress> & { delta?: string; result?: Saved; error?: string; finished?: boolean; duration?: number };

export async function generateLive(jobId: string, body: string, report: (state: SummaryProgress) => void) {
  let state: SummaryProgress = { jobId, stage: "准备文稿", phase: "等待模型", elapsed: 0, preview: "" };
  report(state);
  const response = await fetch(API + "/api/jobs/" + jobId + "/summary/stream", {
    method: "POST", headers: { "Content-Type": "application/json" }, body,
  });
  if (!response.ok || !response.body) throw new Error("无法连接纪要服务，请重新启动 EchoNote。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let tokens = 0, seconds = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, {stream: !chunk.done});
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      if (chunk.done && buffer) lines.push(buffer);
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as Event;
        if (event.error) throw new Error(event.error);
        if (event.stage) {
          state = {jobId, stage: event.stage, phase: "等待模型", elapsed: 0, preview: ""};
        }
        state = {...state, elapsed: event.elapsed ?? state.elapsed};
        if (event.phase) {
          state.phase = event.phase;
          state.preview += event.delta || "";
          state.count = event.count;
          state.speed = event.speed;
          state.exact = event.exact;
          if (event.finished && event.exact && event.count && event.duration) {
            tokens += event.count;
            seconds += event.duration;
          }
        }
        if (event.result) {
          report({...state, stage: "已生成", phase: "", preview: "", count: tokens,
            speed: seconds ? tokens / seconds : 0, exact: true});
          return event.result;
        }
        report(state);
      }
      if (chunk.done) throw new Error("生成流中断，请重新打开文稿查看结果。");
    }
  } finally {
    reader.releaseLock();
  }
}

