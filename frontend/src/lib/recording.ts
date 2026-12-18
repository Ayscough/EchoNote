import { API, request, wait } from "./api";
import type { Bundle, Job } from "../types";

export function isLive(job: Job) {
  return job.status === "running" || job.status === "queued";
}

// /data already contains the current public job. A completed history item only
// needs that one request. Retry if a just-finished result isn't readable yet.
export async function readRecording(id: string, signal: AbortSignal, known?: Job) {
  const path = "/api/jobs/" + id;
  const job = known ?? await request<Job>(path, {signal});
  if (!job.has_result) return {job, bundle: null};

  const attempts = job.status === "completed" ? 3 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal.throwIfAborted();
    try {
      const bundle = await request<Bundle>(path + "/data", {signal});
      return {job: bundle.job ?? job, bundle};
    } catch (error) {
      if (signal.aborted) throw error;
      if (attempt + 1 < attempts) await wait(700);
    }
  }
  return {job, bundle: null};
}

// The stream replays its backlog on connect. Coalesce progress events and
// reconcile the terminal state once, without navigating or resetting playback.
export function watchRunningJob(
  id: string,
  onProgress: (job: Job) => void,
  onFinish: (job: Job, bundle: Bundle | null) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const path = "/api/jobs/" + id;
  const stream = new EventSource(API + path + "/events");
  let timer = 0;
  let fetching = false;
  let pending = false;
  let disconnected = false;

  function stop() {
    controller.abort();
    stream.close();
    window.clearTimeout(timer);
  }
  function schedule(delay: number) {
    if (signal.aborted) return;
    if (fetching) {
      pending = true;
      return;
    }
    if (timer && delay > 0) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(update, delay);
  }
  async function update() {
    timer = 0;
    fetching = true;
    pending = false;
    try {
      const job = await request<Job>(path, {signal});
      if (signal.aborted) return;
      if (isLive(job)) {
        onProgress(job);
      } else {
        const snapshot = await readRecording(id, signal, job);
        if (signal.aborted) return;
        stop();
        onFinish(snapshot.job, snapshot.bundle);
      }
    } catch {
      // A temporary network error may also close an SSE connection.
      if (!signal.aborted) scheduleRetry();
    } finally {
      fetching = false;
      if (pending || disconnected) schedule(pending ? 150 : 2500);
    }
  }
  function scheduleRetry() {
    disconnected = true;
    stream.close();
  }
  stream.onmessage = (message) => {
    try {
      const {kind} = JSON.parse(message.data);
      schedule(kind === "complete" || kind === "error" ? 0 : 180);
    } catch {
      // Ignore malformed events.
    }
  };
  stream.onerror = () => {
    scheduleRetry();
    schedule(0);
  };
  return stop;
}
