import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { isMacPlatform, request } from "./api";
import type { AISummary, AISummaryActionItem } from "../types";

export type Todo = AISummaryActionItem & {
  due: string;
  planned_for: string;
  job_id: string;
  source: string;
  anchor: string;
  version: string;
};
type TodoData = {items: Todo[]; meeting_actions: Todo[]; reminders: boolean};
export type Fields = Pick<Todo, "task" | "owner" | "deadline">;
type Mutation = Partial<Fields> & { todo_state?: Todo["todo_state"]; planned_for?: string; done?: boolean; remove?: boolean };
export type TodoModel = ReturnType<typeof useTodos>;

export function localDay(offset = 0, at = new Date()) {
  const d = new Date(at);
  d.setDate(d.getDate() + offset);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
}

const post = {method:"POST", headers: {"X-EchoNote":"todos", "Content-Type":"application/json"}};

export function useTodos(desktop: boolean, sync: (id: string, summary: AISummary) => void) {
  const [data, setData] = useState<TodoData>({items:[], meeting_actions:[], reminders:false});
  const [error, setError] = useState("");
  const [today, setToday] = useState(() => localDay());
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++revision.current;
    setToday(localDay());
    try {
      const result = await request<TodoData>("/api/todos");
      if (n === revision.current) {
        // A stale sidecar used to return every meeting action in items.
        if (!Array.isArray(result.meeting_actions)) {
          setError("请更新并重启 EchoNote，再点击重试");
          return;
        }
        setData(result);
        setError("");
      }
    } catch {
      if (n === revision.current) setError("待办读取失败，点击重试");
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (today !== localDay()) void refresh();
    }, 30000);
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    return () => { clearInterval(timer); window.removeEventListener("focus", focus); };
  }, [today,refresh]);

  const syncRef = useRef(sync);
  syncRef.current = sync;
  const updates = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const c = new BroadcastChannel("echonote-todo-updates");
    updates.current = c;
    c.onmessage = ({data}) => {
      if (data?.jobId && data.summary) syncRef.current(data.jobId, data.summary);
      void refresh();
    };
    return () => { updates.current = null; c.close(); };
  }, [refresh]);

  const mac = desktop && isMacPlatform();
  useEffect(() => {
    if (!mac || !data.reminders) return;
    let warned = false;
    const check = () => {
      void request("/api/todos/reminders", post).catch(() => {
        if (!warned) toast.error("待办提醒发送失败，请检查系统通知权限");
        warned = true;
      });
    };
    check();
    const timer = window.setInterval(check, 5 * 60000);
    return () => clearInterval(timer);
  }, [mac, data.reminders, today]);

  const reminders = async (enabled: boolean) => {
    try {
      await request("/api/todos/reminders?enabled=" + enabled, post);
      await refresh();
    } catch { toast.error("无法保存提醒设置"); }
  };

  const change = async (row: Todo | null, patch: Mutation) => {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    try {
      const body = JSON.stringify({job_id: row?.job_id, id: row?.id, version: row?.version, ...patch});
      const {summary} = await request<{summary: AISummary | null}>("/api/todos", {...post, body});
      updates.current?.postMessage({jobId:row?.job_id, summary});
      if (row?.job_id && summary) sync(row.job_id, summary);
      await refresh();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "待办保存失败");
      await refresh();
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const suggestions = data.meeting_actions.filter(row => row.todo_state === "pending" && !row.done);
  return { ...data, suggestions, error, today, busy, mac, change, refresh, setReminders: reminders };
}
