#!/usr/bin/env python3
"""Check text/background pairs used by the isolated theme prototype."""
import json
from pathlib import Path

TOKENS = Path(__file__).resolve().parents[1] / "docs/theme-preview/tokens.json"
def luminance(color):
    c = [int(color[i:i+2], 16) / 255 for i in (1, 3, 5)]
    linear = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]
    return sum(x*y for x, y in zip(linear, (0.2126, 0.7152, 0.0722)))
def ratio(a, b):
    light, dark = sorted((luminance(a), luminance(b)), reverse=True)
    return (light + .05) / (dark + .05)
pairs = [("text", bg) for bg in ("bg", "sidebar", "panel", "raised", "hover", "selected")] + [("muted", bg) for bg in ("bg", "sidebar", "panel", "raised")] + [("buttonText", "button"), ("buttonText", "buttonHover")] + [(state, bg) for state in ("record", "process", "success", "warning", "error") for bg in ("bg", "panel")]
failed = False
for theme, variants in json.loads(TOKENS.read_text()).items():
    for mode in ("light", "dark"):
        colors = variants[mode]
        checked = [(fg, bg, ratio(colors[fg], colors[bg])) for fg, bg in pairs]
        lowest = min(checked, key=lambda item: item[2])
        errors = [item for item in checked if item[2] < 4.5]
        print(f"{theme}/{mode}: {len(checked)} pairs, minimum {lowest[2]:.2f}:1 ({lowest[0]} on {lowest[1]}); " + ("PASS" if not errors else "FAIL: " + ", ".join(f"{a}/{b} {v:.2f}" for a,b,v in errors)))
        failed |= bool(errors)
raise SystemExit(1 if failed else 0)
