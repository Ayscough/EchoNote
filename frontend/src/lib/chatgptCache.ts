// The backend supplies a display-only snapshot before the first live check.
export type Model = {
  id: string; name?: string; efforts?: string[]; context_window?: number | null;
  size?: number; cloud?: boolean;
};
type Session = { active: string; accounts: { id: string; label: string }[] };
type Quota = {
  observed?: number; workspace?: string;
  windows: { minutes: number | null; remaining: number; reset: number | null }[];
};
export type ChatGPTPreview = { client: string; models?: Model[]; quota?: Quota };
type Snapshot = {
  restored?: boolean;
  session?: Session;
  models?: Model[];
  quota?: Quota;
  auth?: "login" | "logout";
  sessionError?: string;
  modelError?: string;
  quotaError?: string;
};
type Service = <T>(action: string, client?: string) => Promise<T>;
const message = (error: unknown) => error instanceof Error && error.message ? error.message : "请求失败，请稍后再试。";

export function createChatGPTCache(service: Service, now = Date.now) {
  const listeners = new Set<() => void>();
  let state: Snapshot = {};
  let verifiedUntil = 0;
  let modelsUntil = 0;
  let quotaUntil = 0;
  let activity = 0;
  let sessionRequest: Promise<void> | undefined;
  let modelRequest: Promise<void> | undefined;
  let quotaRequest: Promise<void> | undefined;
  let generation = 0;

  function publish(next: Snapshot) {
    state = next;
    listeners.forEach(notify => notify());
  }

  // Invalidate late responses even when the same account signs back in.
  function reset(next: Snapshot) {
    generation++;
    sessionRequest = modelRequest = quotaRequest = undefined;
    verifiedUntil = modelsUntil = quotaUntil = 0;
    publish(next);
  }

  function failed(error: unknown, field: "modelError" | "quotaError") {
    const detail = message(error);
    if (/请先登录 ChatGPT|账号或工作区已变更/.test(detail)) {
      reset({ session: { active: "", accounts: [] }, sessionError: detail });
    } else {
      publish({ ...state, [field]: detail });
    }
  }

  function loadModels(force = false) {
    const client = state.session?.active;
    if (!client || state.auth || (!force && now() < modelsUntil)) return;
    if (modelRequest) return modelRequest;
    const token = generation;
    modelRequest = service<{ models: Model[] }>("models", client).then(({ models }) => {
      if (token !== generation) return;
      modelsUntil = now() + 300_000;
      publish({ ...state, models, modelError: models.length ? undefined : "当前账号没有可用的纪要模型。" });
    }).catch(e => {
      if (token === generation) failed(e, "modelError");
    }).finally(() => {
      if (token === generation) modelRequest = undefined;
    });
    return modelRequest;
  }

  function loadQuota(force = false) {
    const client = state.session?.active;
    if (!client || state.auth || (!force && now() < quotaUntil)) return;
    if (quotaRequest) return quotaRequest;
    const token = generation;
    const atStart = activity;
    quotaRequest = service<Quota>("quota-read", client).then(quota => {
      if (token !== generation) return;
      const resets = quota.windows.flatMap(w => w.reset ? [w.reset * 1000] : []);
      quotaUntil = Math.min(now() + 60_000, ...resets);
      publish({ ...state, quota, quotaError: undefined });
    }).catch(e => {
      if (token === generation) failed(e, "quotaError");
    }).finally(() => {
      if (token !== generation) return;
      quotaRequest = undefined;
      if (activity !== atStart) void loadQuota(true);
    });
    return quotaRequest;
  }

  function restore(preview: ChatGPTPreview | null) {
    if (!preview?.client || generation || state.session || sessionRequest || state.auth) return;
    const { client, models, quota } = preview;
    // Keep every TTL expired so the first visit always revalidates silently.
    publish({
      restored: true, models, quota,
      session: { active: client, accounts: [{ id: client, label: "" }] },
    });
  }

  function accept(session: Session) {
    if (session.active !== state.session?.active) reset({ session });
    else publish({ ...state, session, restored: false, sessionError: undefined, auth: undefined });
    verifiedUntil = now() + 60_000;
  }

  function verify(force: boolean) {
    if (state.auth || (!force && now() < verifiedUntil)) return;
    if (sessionRequest) return sessionRequest;
    const token = generation;
    sessionRequest = service<Session>("status").then(session => {
      if (token === generation) accept(session);
    }).catch(e => {
      if (token === generation) publish({ ...state, sessionError: message(e) });
    }).finally(() => {
      if (token === generation) sessionRequest = undefined;
    });
    return sessionRequest;
  }

  async function refresh(force = false) {
    await verify(force);
    if (!state.sessionError && !state.auth) await loadModels(force);
  }

  async function authenticate(action: "login" | "logout") {
    if (state.auth) return;
    const client = state.session?.active ?? "";
    reset({ ...state, auth: action, sessionError: undefined });
    try {
      const session = await service<Session>(action, client);
      reset({ session });
      verifiedUntil = now() + 60_000;
      await loadModels();
    } catch (e) {
      publish({ ...state, auth: undefined, sessionError: message(e) });
    }
  }

  return {
    snapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    restore, refresh, authenticate, loadQuota,
    invalidateQuota() { activity++; quotaUntil = 0; },
  };
}

