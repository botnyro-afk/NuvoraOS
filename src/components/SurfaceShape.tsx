import { useLayoutEffect, useRef, type CSSProperties } from "react";

export type SurfaceEdge = "top" | "bottom" | "left" | "right";

interface Props {
  edge: SurfaceEdge;
  // Radius of the concave flares where the surface meets the screen edge, 0 when it has none
  flare: number;
  // Radius of the corners that point away from the screen edge
  radius: number;
  // Radius of the corners on the screen-edge side when there is no flare (a floating surface)
  edgeRadius?: number;
}

const INSET = 0.5;

// The surface's whole silhouette, flares included, as one path. It is both the clip of the fill
// layer (glass, texture, wallpaper) and the line drawn around it, so the flares can never differ
// from the body. Coordinates are the surface's own box; (ox, oy) shifts them into the fill layer,
// which reaches `flare` px past the box on the flare sides.
function silhouette(edge: SurfaceEdge, w: number, h: number, f: number, r: number, er: number, i: number, ox: number, oy: number): { d: string; closed: boolean } {
  const X = (x: number) => x + ox;
  const Y = (y: number) => y + oy;
  const P = (x: number, y: number) => `${X(x)} ${Y(y)}`;
  const arc = (rad: number, sweep: number, x: number, y: number) => `A ${rad} ${rad} 0 0 ${sweep} ${P(x, y)}`;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));

  if (edge === "top") {
    const rr = clamp(r, Math.min(w / 2, h));
    const a = Math.max(0, rr - i);
    if (f > 0) {
      return { closed: false, d: `M ${P(-f, 0)} ${arc(f, 1, i, f)} V ${Y(h - rr)} ${arc(a, 0, rr, h - i)} H ${X(w - rr)} ${arc(a, 0, w - i, h - rr)} V ${Y(f)} ${arc(f, 1, w + f, 0)}` };
    }
    const te = clamp(er, Math.min(w / 2, h));
    const ta = Math.max(0, te - i);
    return { closed: true, d: `M ${P(i, h - rr)} V ${Y(te)} ${arc(ta, 1, te, i)} H ${X(w - te)} ${arc(ta, 1, w - i, te)} V ${Y(h - rr)} ${arc(a, 1, w - rr, h - i)} H ${X(rr)} ${arc(a, 1, i, h - rr)} Z` };
  }

  if (edge === "bottom") {
    const rr = clamp(r, Math.min(w / 2, h));
    const a = Math.max(0, rr - i);
    if (f > 0) {
      return { closed: false, d: `M ${P(-f, h)} ${arc(f, 0, i, h - f)} V ${Y(rr)} ${arc(a, 1, rr, i)} H ${X(w - rr)} ${arc(a, 1, w - i, rr)} V ${Y(h - f)} ${arc(f, 0, w + f, h)}` };
    }
    const be = clamp(er, Math.min(w / 2, h));
    if (be > 0) {
      const ba = Math.max(0, be - i);
      return { closed: true, d: `M ${P(i, h - be)} V ${Y(rr)} ${arc(a, 1, rr, i)} H ${X(w - rr)} ${arc(a, 1, w - i, rr)} V ${Y(h - be)} ${arc(ba, 1, w - be, h - i)} H ${X(be)} ${arc(ba, 1, i, h - be)} Z` };
    }
    return { closed: false, d: `M ${P(i, h)} V ${Y(rr)} ${arc(a, 1, rr, i)} H ${X(w - rr)} ${arc(a, 1, w - i, rr)} V ${Y(h)}` };
  }

  const rr = clamp(r, Math.min(w, h / 2));
  const a = Math.max(0, rr - i);
  if (edge === "left") {
    return { closed: false, d: `M ${P(0, -f)} ${arc(f, 0, f, i)} H ${X(w - rr)} ${arc(a, 1, w - i, rr)} V ${Y(h - rr)} ${arc(a, 1, w - rr, h - i)} H ${X(f)} ${arc(f, 0, 0, h + f)}` };
  }
  return { closed: false, d: `M ${P(w, -f)} ${arc(f, 1, w - f, i)} H ${X(rr)} ${arc(a, 0, i, rr)} V ${Y(h - rr)} ${arc(a, 0, rr, h - i)} H ${X(w - f)} ${arc(f, 1, w, h + f)}` };
}

export function SurfaceShape({ edge, flare, radius, edgeRadius = 0 }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<SVGPathElement>(null);

  const isPureRect = flare === 0 && (edge === "top" || (edge === "bottom" && edgeRadius > 0));
  const horizontal = edge === "top" || edge === "bottom";
  const ox = horizontal ? flare : 0;
  const oy = horizontal ? 0 : flare;

  const paramsRef = useRef({ edge, flare, radius, edgeRadius, ox, oy, isPureRect, lastW: -1, lastH: -1 });
  paramsRef.current.edge = edge;
  paramsRef.current.flare = flare;
  paramsRef.current.radius = radius;
  paramsRef.current.edgeRadius = edgeRadius;
  paramsRef.current.ox = ox;
  paramsRef.current.oy = oy;
  paramsRef.current.isPureRect = isPureRect;

  const paintShape = (force = false, measuredW?: number, measuredH?: number) => {
    const p = paramsRef.current;
    const fillEl = fillRef.current;
    const pathEl = pathRef.current;

    if (p.isPureRect) {
      p.lastW = -1;
      p.lastH = -1;
      if (fillEl) {
        fillEl.style.clipPath = "none";
        fillEl.style.borderRadius = "inherit";
      }
      if (pathEl) pathEl.removeAttribute("d");
      return;
    }

    const el = ref.current;
    if (!el) return;
    const w = measuredW && measuredW > 0 ? measuredW : el.clientWidth;
    const h = measuredH && measuredH > 0 ? measuredH : el.clientHeight;
    if (!force && w === p.lastW && h === p.lastH) return;
    p.lastW = w;
    p.lastH = h;
    const fill = w > 0 && h > 0 ? silhouette(p.edge, w, h, p.flare, p.radius, p.edgeRadius, 0, p.ox, p.oy) : null;
    const line = w > 0 && h > 0 ? silhouette(p.edge, w, h, p.flare, p.radius, p.edgeRadius, INSET, 0, 0) : null;
    if (fillEl) {
      fillEl.style.borderRadius = "";
      fillEl.style.clipPath = fill ? `path('${fill.d}${fill.closed ? "" : " Z"}')` : "inset(0 0 100% 0)";
    }
    if (pathEl) {
      if (line) pathEl.setAttribute("d", line.d);
      else pathEl.removeAttribute("d");
    }
  };

  // Single persistent ResizeObserver — uses sub-pixel borderBoxSize and a 1-frame
  // rAF follow-up so flared outlines stay locked to springs with zero right-edge lag.
  useLayoutEffect(() => {
    const host = fillRef.current?.parentElement;
    if (!host) return;
    let rafId = 0;
    paintShape(true);
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.borderBoxSize?.[0];
      paintShape(false, box?.inlineSize, box?.blockSize);
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          paintShape(false);
        });
      }
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Re-apply in-place when flare/radius/edge props change without resetting clipPath.
  useLayoutEffect(() => {
    paintShape(true);
  }, [edge, flare, radius, edgeRadius, ox, oy, isPureRect]);

  const fillStyle: CSSProperties = isPureRect
    ? { left: 0, right: 0, top: 0, bottom: 0, borderRadius: "inherit", clipPath: "none" }
    : {
        left: horizontal ? -flare : 0,
        right: horizontal ? -flare : 0,
        top: horizontal ? 0 : -flare,
        bottom: horizontal ? 0 : -flare,
      };

  return (
    <>
      <div ref={fillRef} className="surface-fill" style={fillStyle} aria-hidden="true" />
      {isPureRect ? (
        <div className="edge-outline edge-outline-rect" aria-hidden="true" />
      ) : (
        <svg ref={ref} className="edge-outline" aria-hidden>
          <path ref={pathRef} />
        </svg>
      )}
    </>
  );
}
