# EchoNote Design System (`DESIGN.md`)

**Surface Mode**: Operate + Read (Native macOS Desktop Audio & Transcription Studio)  
**Benchmark References**: Granola, Apple Notes / Voice Memos, Raycast, Linear  
**Core Principle**: *The tool recedes into the recording and the manuscript.* Zero web-template fluff, zero nested cards, zero decorative chrome. Every surface layer, hairline ring, spacing value, and motion curve serves calm focus and tactile macOS native familiarity.

---

## 1. Visual World & Palette (Independent Light & Dark Modes — Never Inverted)

### Light Mode (Warm Editorial Studio Paper)
| Token | Value | Role |
| --- | --- | --- |
| `--surface-canvas` | `#FFFFFF` | Main manuscript reading surface (solid, crisp contrast) |
| `--surface-sidebar` | `#F5F5F7` | macOS sidebar & structural chrome (subtle neutral warmth) |
| `--surface-subtle` | `#F0F0F3` | Input wells, segmented control tracks, hover pills |
| `--surface-elevated` | `#FFFFFF` | Popovers, dialogs, floating audio dock |
| `--surface-hover` | `rgba(0, 0, 0, 0.045)` | Sidebar row / icon button hover |
| `--surface-active` | `rgba(0, 0, 0, 0.08)` | Active pressed / selected state |
| `--ink-primary` | `#18181B` | Primary body & headings (≥ 14:1 on `#FFF`) |
| `--ink-secondary` | `#57575F` | Metadata, timestamps, secondary labels (≥ 6.8:1) |
| `--ink-tertiary` | `#8E8E96` | Placeholders, shortcut hints, disabled labels |
| `--hairline` | `rgba(0, 0, 0, 0.08)` | Structural dividers (`0.5px` / `1px` subtle) |
| `--hairline-strong` | `rgba(0, 0, 0, 0.14)` | Inputs, control outlines |

### Dark Mode (Deep Layered Charcoal — Never Pure Black)
| Token | Value | Role |
| --- | --- | --- |
| `--surface-canvas` | `#141416` | Main manuscript reading surface |
| `--surface-sidebar` | `#1B1B1E` | Sidebar structural plane (clearly separated from canvas) |
| `--surface-subtle` | `#242428` | Input wells, segmented tracks, chips |
| `--surface-elevated` | `#222226` | Popovers, modals, docked audio transport |
| `--surface-hover` | `rgba(255, 255, 255, 0.06)` | Row / icon hover |
| `--surface-active` | `rgba(255, 255, 255, 0.11)` | Selected / pressed state |
| `--ink-primary` | `#F4F4F6` | Crisp off-white text (avoids halation) |
| `--ink-secondary` | `#9A9AA3` | Secondary text, timestamps |
| `--ink-tertiary` | `#63636C` | Placeholders, muted badges |
| `--hairline` | `rgba(255, 255, 255, 0.08)` | Subtle separator lines |
| `--hairline-strong` | `rgba(255, 255, 255, 0.15)` | Elevated borders & ring definition |

### Semantic & Brand Accents
- **User-Selectable Accent (`--accent`)**: Default `#0A66C2` / `#356885` (6 curated presets + custom picker). Used ONLY for primary actions, active selections, focus rings, and playback progress — never decorative backgrounds.
- **Recording Live Signal (`--rec`)**: `#DC2626` (light) / `#EF4444` (dark). Reserved strictly for active recording & stop controls.
- **Status Semantics**: Ready/Completed (`#16A34A` / `#22C55E`), Running (`#D97706` / `#F59E0B`), Failed (`#DC2626` / `#EF4444`).

---

## 2. Typography (macOS Optical Scale)

- **UI & Manuscript Sans**: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", sans-serif`
- **Timestamps, Telemetry & Code**: `"SF Mono", ui-monospace, Menlo, Monaco, monospace` with `font-variant-numeric: tabular-nums` on every timer, duration, and segment timestamp.
- **Scale** (macOS native density):
  - Document Title: `19px` / `600` / `-0.02em` / `lh 1.3`
  - Page Heading (Settings/Engines): `20px` / `600` / `-0.02em`
  - Manuscript Body: `14.5px` / `400` / `lh 1.75` / max measure `68ch`
  - Sidebar Row / Controls: `13px` / `500` (titles) & `11.5px` (metadata)
  - Section Labels: `11px` / `600` / `+0.02em` / `--ink-tertiary` (never eyebrows above headings)

---

## 3. Native macOS Window & Layout Architecture

- **Titlebar Integration**: Tauri `TitleBarStyle::Overlay` with `hidden_title(true)` on macOS. Top `48px` is a clean draggable window header (`data-tauri-drag-region`); left sidebar reserves top-left `78px` clearance for native macOS traffic lights (`● ● ●`).
- **2-Pane Studio Layout**:
  1. **Collapsible Resizable Sidebar** (`240px–360px`, default `272px`, toggle `⌘\`): Capture trigger + Quick Search + Smart Filters + Bilibili Collections + Custom Drag-Drop Folders + Document List + Engine Pill & Settings footer.
  2. **Content Stage (`1fr`)**:
     - *Studio Capture Home* (`⌘N` / no selection): Real-time 60fps audio level meter, Audio Input device selector, one-click Record / Drop File / Link / Collection capture, and recent sessions quick-jump.
     - *Manuscript Reader*: Sticky 52px translucent toolbar (`backdrop-filter: blur(20px) saturate(180%)`), inline rename, Radix Export Popover, slide-over Speaker Inspector drawer, highlighted `⌘F` transcript search, and a floating/docked macOS Audio Transport bar (`Space` play/pause, `±10s`, Radix Slider scrubber, playback speed).
- **Floating Recorder Capsule**: Frameless translucent Dynamic-Island-inspired pill (`⌘⇧Space`), 5-band live FFT metering, symmetric enter/exit states.

---

## 4. Motion, Feedback & Craft Floor (`impeccable` + `emil-design-eng` + `apple-design`)

- **Curves**: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`. Never `ease-in`, never `transition: all`, never `scale(0)` entrances (start from `scale(0.96)` + `opacity: 0`).
- **Frequency Gate**:
  - `⌘K` Command Palette & keyboard navigation: **0ms animation** (instant like Raycast).
  - Pressable buttons: `active:scale-[0.97]` (`120ms var(--ease-out)`).
  - Popovers/Dropdowns: `150ms var(--ease-out)`, origin-aware via Radix `--radix-popover-content-transform-origin`.
  - Drawers/Modals: `200–260ms var(--ease-drawer)`.
- **Browser Surfaces**: Custom hairline scrollbars, themed `::selection`, `caret-color: var(--accent)`, `:focus-visible` accent rings, `tabular-nums`, and full `@media (prefers-reduced-motion: reduce)` support.
- **No Slop Bans**: No nested cards, no left accent bars on rounded boxes, no gradient text, no generic emoji icons, no `window.confirm()`, no clipped overflow dropdowns.
