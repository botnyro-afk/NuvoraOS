import { useLayoutEffect, useRef, useState } from "react";

interface Props {
  progress: number;
  topRadius: number;
  flare: number;
  bottomRadius: number;
  paused: boolean;
  finished: boolean;
  title?: string;
  variant?: "timer" | "pomo-focus" | "pomo-break";
}

// Match SurfaceShape.tsx's INSET (0.5) so the progress stroke sits directly on
// the same centerline as `.edge-outline` without a 0.5px inward step.
const INSET = 0.5;

export function NotchProgressBorder({ progress, topRadius, flare, bottomRadius, paused, finished, title, variant = "timer" }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let rafId = 0;
    const measure = (w?: number, h?: number) => {
      const nextW = w && w > 0 ? w : el.clientWidth;
      const nextH = h && h > 0 ? h : el.clientHeight;
      setSize((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }));
    };
    measure();
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.borderBoxSize?.[0];
      measure(box?.inlineSize, box?.blockSize);
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          measure();
        });
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const { w, h } = size;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));
  const rb = w > 0 && h > 0 ? clamp(bottomRadius, Math.min(w / 2, h)) : 0;
  const rt = w > 0 && h > 0 ? clamp(topRadius, Math.min(w / 2, h)) : 0;
  const arc = Math.max(0, rb - INSET);
  const sides = flare > 0 ? flare : rt;
  const start = flare > 0 ? `M ${-flare} 0 A ${flare} ${flare} 0 0 1 ${INSET} ${flare}` : `M ${INSET} ${rt}`;
  const end = flare > 0 ? ` A ${flare} ${flare} 0 0 1 ${w + flare} 0` : "";
  const path = w > 0 && h > 0
    ? `${start} V ${h - rb} A ${arc} ${arc} 0 0 0 ${rb} ${h - INSET} H ${w - rb} A ${arc} ${arc} 0 0 0 ${w - INSET} ${h - rb} V ${sides}${end}`
    : "";

  return (
    <svg ref={ref} className={`notch-progress variant-${variant}${paused ? " paused" : ""}${finished ? " finished" : ""}`} aria-hidden>
      {title && <title>{title}</title>}
      {path && (
        <>
          <path d={path} className="notch-progress-track" />
          <path d={path} className="notch-progress-fill" pathLength={100} strokeDasharray={`${Math.max(0, Math.min(100, progress))} 100`} />
        </>
      )}
    </svg>
  );
}
