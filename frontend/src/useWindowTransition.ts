import { useEffect } from "react";
import { flushSync } from "react-dom";
import { invokeDesktop } from "./desktop";
import { isMacPlatform } from "./lib/api";

type Presentation = { generation: number; instant: boolean };

// The native window is already ordered when this runs. Wait for a WebKit paint
// opportunity before fading out the other window, even with reduced motion.
export function useWindowTransition(recorder: boolean) {
  useEffect(() => {
    if (!isMacPlatform() || !("__TAURI__" in window)) return;
    const command = recorder ? "recorder_window_action" : "main_window_action";
    const root = document.documentElement;
    let last = -1;
    let frame = 0;
    let entrance: Animation | undefined;
    const present = (event: Event) => {
      const { generation, instant } = (event as CustomEvent<Presentation>).detail;
      if (last === generation) return;
      last = generation;
      cancelAnimationFrame(frame);
      entrance?.cancel();
      const reduced = instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (recorder) {
        // Reset a previously expanded panel without playing its collapse on screen.
        root.dataset.preparing = "true";
        flushSync(() => window.dispatchEvent(new Event("meeting-recorder-show")));
      }
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (recorder) {
            const target = document.querySelector<HTMLElement>(".en-dock, .float-surface");
            delete root.dataset.preparing;
            if (target && !reduced) {
              const island = target.classList.contains("en-dock");
              const anchor = island ? "translateX(-50%)" : "";
              entrance = target.animate([
                { transform: anchor + " translateY(-6px) scale(.88, .72)" },
                { transform: anchor + " translateY(0) scale(1)" },
              ], { duration: 220, easing: getComputedStyle(root).getPropertyValue("--ease-drawer").trim() });
            }
          }
          void invokeDesktop(command, { action: "painted", generation, reduced })
            .catch(error => console.warn("无法确认窗口已绘制", error));
        });
      });
    };
    window.addEventListener("echo-present", present);
    if (recorder) {
      void invokeDesktop(command, { action: "mounted" })
        .catch(error => console.warn("无法通知主窗口胶囊已就绪", error));
    }
    return () => {
      window.removeEventListener("echo-present", present);
      cancelAnimationFrame(frame);
      entrance?.cancel();
      delete root.dataset.preparing;
    };
  }, [recorder]);
}
