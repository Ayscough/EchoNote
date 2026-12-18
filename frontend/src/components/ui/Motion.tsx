import { useLayoutEffect, useRef, type ReactNode } from "react";

function animatePointerChange() {
  return document.documentElement.dataset.input !== "keyboard" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Only animate deliberate switches. Never restart on a recording tick or streamed token.
export function useContentChange(value: string, selector?: string, enabled = true) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef(value);
  useLayoutEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    const node = selector ? ref.current?.querySelector<HTMLElement>(selector) : ref.current;
    if (!enabled || !node || !animatePointerChange()) return;
    const animation = node.animate(
      [{opacity: 0.5, transform: "translateY(5px)"}, {opacity: 1, transform: "translateY(0)"}],
      {duration: 180, easing: getComputedStyle(node).getPropertyValue("--ease-out").trim()},
    );
    return () => animation.cancel();
  }, [value, selector, enabled]);
  return ref;
}

// The indicator moves independently of the label, including when a tab wraps.
export function Segments({value, children, className, role, label}: {
  value:string; children:ReactNode; className:string; role?: "tablist" | "group"; label:string;
}) {
  const group = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = group.current!, mark = cursor.current!;
    const active = root.querySelector<HTMLElement>('[aria-selected="true"],[aria-pressed="true"]');
    if (!active) {
      mark.hidden = true;
      return;
    }
    const measure = () => {
      const x = active.offsetLeft, y = active.offsetTop;
      const w = active.offsetWidth, h = active.offsetHeight;
      if (!w || !h) return;
      const target = 'translate(' + x + 'px,' + y + 'px) scaleX(' + w / 100 + ')';
      const rect = [x,y,w,h].join(",");
      if (!mark.hidden && mark.dataset.rect === rect) return;
      mark.dataset.rect = rect;
      const from = getComputedStyle(mark).transform;
      const move = !mark.hidden && from !== "none" && animatePointerChange();
      mark.getAnimations().forEach(animation => animation.cancel());
      mark.hidden = false;
      mark.style.height = h + "px";
      mark.style.transform = target;
      if (move) mark.animate([{transform: from}, {transform: target}],
        {duration: 220, easing: getComputedStyle(root).getPropertyValue("--ease-drawer").trim()});
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const child of root.querySelectorAll("button")) observer.observe(child);
    return () => observer.disconnect();
  }, [value]);
  return <div ref={group} role={role ?? "group"} aria-label={label} className={"en-segments " + className}>
    <span ref={cursor} aria-hidden hidden className="en-highlight" />
    {children}
  </div>;
}
