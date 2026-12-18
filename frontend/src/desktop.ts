type DesktopWindow = Window & { __TAURI__?: { core: { invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T> } } };
export function invokeDesktop<T = void>(command: string, args?: Record<string, unknown>): Promise<T> {
  const api = (window as DesktopWindow).__TAURI__;
  if (!api) return Promise.reject(new Error("桌面窗口不可用"));
  return api.core.invoke<T>(command, args);
}
