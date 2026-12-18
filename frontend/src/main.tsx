import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import FloatingRecorder from "./FloatingRecorder";
import QuickRecorder from "./QuickRecorder";
import "./styles.css";

// Synchronously hydrate theme & accent before first paint to prevent light/dark flash
(() => {
  // Consume the native preference once. A reload must use the latest selection.
  const url = new URL(window.location.href);
  const minimize = url.searchParams.get("capsule");
  if (url.searchParams.has("desktop") && (minimize === "true" || minimize === "false")) {
    localStorage.setItem("echonote-minimize-recorder", minimize);
    url.searchParams.delete("capsule");
  }
  const saved = url.searchParams.get("appearance");
  if (url.searchParams.has("desktop") && (saved === "dark" || saved === "light" || saved === "system")) {
    localStorage.setItem("meeting-asr-theme-pref", saved);
    url.searchParams.delete("appearance");
  }
  if (url.href !== location.href) history.replaceState(history.state, "", url);
  const pref = localStorage.getItem("meeting-asr-theme-pref");
  const legacy = localStorage.getItem("meeting-asr-theme");
  const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const resolved =
    pref === "dark" || pref === "light"
      ? pref
      : pref === "system"
        ? systemDark
          ? "dark"
          : "light"
        : legacy === "dark" || legacy === "light"
          ? legacy
          : systemDark
            ? "dark"
            : "light";
  document.documentElement.dataset.theme = resolved;
  const accent = localStorage.getItem("meeting-asr-accent") || "#0a66c2";
  document.documentElement.style.setProperty("--user-accent", accent);
})();

if (new URLSearchParams(window.location.search).get("view") === "recorder") {
  document.documentElement.classList.add("floating-window");
}

document.addEventListener("keydown", () => { document.documentElement.dataset.input = "keyboard"; }, true);
document.addEventListener("pointerdown", () => { document.documentElement.dataset.input = "pointer"; }, true);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).get("view") === "recorder" ? (
      <FloatingRecorder />
    ) : (
      <>
        <App />
        <QuickRecorder owner />
      </>
    )}
  </StrictMode>,
);
