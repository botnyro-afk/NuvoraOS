import { memo, useEffect, useRef } from "react";
import { useSeason } from "../season";

type Props = {
  radius?: number;
  /** "top" = dock, "bottom" = ekranın üstündeki çentik (SeasonLayer ile aynı). */
  edge?: "top" | "bottom";
  openBottom?: boolean;
  paused?: boolean;
  className?: string;
  /** Host içeriği değişince yeniden ölçmek için artır. */
  revision?: number;
  /** İsteğe bağlı ses seviyesi (0..1). */
  energy?: () => number;
};

const PINK = "#ff3f9e";
const ORANGE = "#ffac5a";
const CYAN = "#46e8e0";
const VIOLET = "#b28bff";

type IdleState = {
  rafOrig?: (cb: FrameRequestCallback) => number;
  rafCaf?: (id: number) => void;
};
const idle = () => (window as Window & { __nuvoraosIdleState?: IdleState }).__nuvoraosIdleState;
// Boşta dondurma, tema animasyonunu durdurmasın.
const raf = (cb: FrameRequestCallback) => idle()?.rafOrig?.(cb) ?? window.requestAnimationFrame(cb);
const caf = (id: number) => {
  const s = idle();
  if (s?.rafCaf) s.rafCaf(id);
  else window.cancelAnimationFrame(id);
};

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Host konturu. Dock şekli çizilir; çentikte dikey olarak çevrilir. */
function contour(w: number, h: number, r: number, flip: boolean, open: boolean): Path2D {
  const y = (v: number) => (flip ? h - v : v);
  const k = Math.min(r, w / 2, h);
  const p = new Path2D();
  p.moveTo(0, y(h));
  p.arcTo(0, y(0), w, y(0), k);
  p.arcTo(w, y(0), w, y(h), k);
  p.lineTo(w, y(h));
  if (!open) p.closePath();
  return p;
}

/**
 * Katmanlı palmiye: halkalı gövde, iki kat yaprak ve parlayan uçlar. Boyut host
 * ölçüsünden gelir, yani küçük çentikte küçük, açılmış panelde büyük çizilir.
 */
function palm(
  c: CanvasRenderingContext2D,
  x: number,
  base: number,
  size: number,
  dir: number,
  sway: number,
  t: number
) {
  const tipX = x + dir * size * 0.2 + sway;
  const tipY = base - size;
  c.save();
  c.lineCap = "round";

  // Gövde
  c.strokeStyle = "#7a2456";
  c.lineWidth = Math.max(1.6, size * 0.075);
  c.beginPath();
  c.moveTo(x, base);
  c.quadraticCurveTo(x - dir * size * 0.1, base - size * 0.55, tipX, tipY);
  c.stroke();

  // Gövde halkaları
  c.strokeStyle = "rgba(255,170,215,0.45)";
  c.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const k = i / 5;
    const px = x + (tipX - x) * k * k;
    const py = base - size * k;
    c.beginPath();
    c.moveTo(px - 1.4, py);
    c.lineTo(px + 1.4, py);
    c.stroke();
  }

  // İki kat yaprak: arka kat pembe, ön kat cyan
  for (const layer of [0, 1]) {
    const count = layer === 0 ? 5 : 4;
    for (let i = 0; i < count; i++) {
      const spread = (i / (count - 1) - 0.5) * 2;
      const ang = spread * (layer === 0 ? 1.15 : 0.78) + Math.sin(t * 0.9 + i) * 0.05;
      const len = size * (layer === 0 ? 0.82 : 0.58);
      const ex = tipX + Math.sin(ang) * len + sway;
      const ey = tipY + Math.cos(ang) * len * 0.5 - len * 0.16;
      c.strokeStyle = layer === 0 ? PINK : CYAN;
      c.shadowColor = c.strokeStyle;
      c.shadowBlur = layer === 0 ? 8 : 6;
      c.lineWidth = layer === 0 ? 2 : 1.3;
      c.beginPath();
      c.moveTo(tipX, tipY);
      c.quadraticCurveTo(tipX + Math.sin(ang) * len * 0.55, tipY - len * 0.3, ex, ey);
      c.stroke();
      // Yaprakçıklar
      c.shadowBlur = 0;
      c.lineWidth = 0.7;
      c.globalAlpha = 0.75;
      for (let f = 1; f <= 3; f++) {
        const ft = f / 4;
        const fx = tipX + (ex - tipX) * ft;
        const fy = tipY + (ey - tipY) * ft;
        c.beginPath();
        c.moveTo(fx, fy);
        c.lineTo(fx + Math.sin(ang) * 2.2, fy + 1.6);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
  }

  // Parlayan uç
  c.fillStyle = "#fff3d9";
  c.shadowColor = ORANGE;
  c.shadowBlur = 8;
  c.beginPath();
  c.arc(tipX, tipY, Math.max(0.9, size * 0.035), 0, Math.PI * 2);
  c.fill();
  c.restore();
}

/** Çizgili gün batımı güneşi: yarım daire, kalın ufuk çizgileri ve hale. */
function sun(c: CanvasRenderingContext2D, x: number, base: number, r: number, level: number) {
  c.save();
  const halo = c.createRadialGradient(x, base, r * 0.2, x, base, r * 2.4);
  halo.addColorStop(0, "rgba(255,63,158,0.35)");
  halo.addColorStop(0.55, "rgba(255,172,90,0.14)");
  halo.addColorStop(1, "rgba(255,172,90,0)");
  c.fillStyle = halo;
  c.beginPath();
  c.arc(x, base, r * 2.4, Math.PI, 0);
  c.fill();

  const g = c.createLinearGradient(0, base - r, 0, base);
  g.addColorStop(0, "#ffe27a");
  g.addColorStop(0.55, ORANGE);
  g.addColorStop(1, PINK);
  c.fillStyle = g;
  c.shadowColor = ORANGE;
  c.shadowBlur = 18 + level * 14;
  c.beginPath();
  c.arc(x, base, r, Math.PI, 0);
  c.fill();
  c.shadowBlur = 0;

  // Ufuk çizgileri (synthwave güneşi)
  c.globalCompositeOperation = "destination-out";
  const bands = 4;
  for (let i = 1; i <= bands; i++) {
    const bh = clamp(r * 0.055 * (i - 1) + 1, 1, 3.2);
    c.fillRect(x - r, base - (i / bands) * r * 0.82, r * 2, bh);
  }
  c.restore();
}

/** Küçük uçuşan kuş: iki kanat çırpışı. */
function bird(c: CanvasRenderingContext2D, x: number, y: number, size: number, t: number, phase: number) {
  const flap = Math.sin(t * 3 + phase) * size * 0.35;
  c.save();
  c.strokeStyle = "rgba(20,8,26,0.75)";
  c.lineWidth = 1;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(x - size, y - flap);
  c.quadraticCurveTo(x - size * 0.4, y - size * 0.3, x, y);
  c.quadraticCurveTo(x + size * 0.4, y - size * 0.3, x + size, y - flap);
  c.stroke();
  c.restore();
}

function NeonCoastLayer({
  radius = 22,
  edge = "bottom",
  openBottom = false,
  paused = false,
  className = "",
  revision = 0,
  energy,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const energyRef = useRef(energy);
  energyRef.current = energy;

  useEffect(() => {
    const canvas = ref.current;
    const host = canvas?.parentElement;
    const c = canvas?.getContext("2d");
    if (!canvas || !host || !c) return;

    const notch = edge === "bottom";
    const still = paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sparks = Array.from({ length: 36 }, () => ({
      x: Math.random(),
      t: Math.random(),
      s: 0.08 + Math.random() * 0.18,
      r: 0.6 + Math.random() * 1.4,
      color: [PINK, ORANGE, CYAN, VIOLET][Math.floor(Math.random() * 4)],
    }));
    const stars = Array.from({ length: 16 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.4 + Math.random() * 0.9,
      p: Math.random() * Math.PI * 2,
    }));
    let w = 0;
    let h = 0;
    let margin = 44;
    let id = 0;
    let level = 0;

    const draw = (now: number) => {
      const t = still ? 0 : now / 1000;
      const target = clamp(energyRef.current?.() ?? 0, 0, 1);
      level += (target - level) * 0.18;

      const dpr = window.devicePixelRatio || 1;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w + margin * 2, h + margin * 2);
      c.save();
      c.translate(margin, margin);

      // Ölçüler çentiğin kendisinden: küçük çubukta küçük, açılmış panelde büyük.
      const minSide = Math.min(w, h);
      const palmSize = clamp(minSide * 0.72, 16, 54);
      const sunR = clamp(minSide * 0.24, 7, 22);
      const edgeInset = clamp(radius * 0.6, 4, 16);

      // Akan neon kontur: geniş hale + ince çekirdek
      const g = c.createLinearGradient(0, 0, w, h);
      const shift = (Math.sin(t * 0.7) + 1) / 8;
      g.addColorStop(0, CYAN);
      g.addColorStop(0.25 + shift, PINK);
      g.addColorStop(0.6 + shift, ORANGE);
      g.addColorStop(1, VIOLET);
      const path = contour(w, h, radius, notch, openBottom || notch);
      c.strokeStyle = g;
      c.shadowColor = PINK;
      c.shadowBlur = 16 + level * 26;
      c.lineWidth = 2.5 + level * 2;
      c.stroke(path);

      // İçte ince ikinci çizgi: camgöbeği kenar
      c.shadowBlur = 6;
      c.shadowColor = CYAN;
      c.strokeStyle = "rgba(70,232,224,0.55)";
      c.lineWidth = 0.8;
      c.stroke(path);

      // Kontur boyunca dolaşan ışık
      c.shadowBlur = 10;
      c.shadowColor = "#ffffff";
      c.strokeStyle = "#ffffff";
      c.lineWidth = 1.6;
      c.setLineDash([30, 190]);
      c.lineDashOffset = -t * 110;
      c.stroke(path);
      c.setLineDash([]);
      c.shadowBlur = 0;

      // Yıldızlar: gökyüzü tarafında (serbest kenardan içeri)
      const skyDir = notch ? -1 : 1;
      const horizon = notch ? h : 0;
      for (const s of stars) {
        const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(t * 1.2 + s.p));
        const sx = s.x * w;
        const sy = horizon + skyDir * (minSide * 0.18 + s.y * Math.max(0, h - minSide * 0.3));
        c.globalAlpha = twinkle * 0.9;
        c.fillStyle = s.r > 1 ? "#fff3d9" : "#dff6ff";
        c.beginPath();
        c.arc(sx, sy, s.r, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;

      // Serbest kenar: dock'ta üst, çentikte alt
      const base = notch ? h : 0;
      const sway = Math.sin(t * 1.3) * 2 + level * 3;
      if (w > minSide * 1.2) {
        sun(c, w / 2, base, sunR + level * 5, level);
        palm(c, edgeInset + radius, base, palmSize, -1, sway, t);
        palm(c, w - edgeInset - radius, base, palmSize, 1, sway, t);
      } else {
        sun(c, w / 2, base, sunR * 0.8 + level * 4, level);
        palm(c, radius + 6, base, palmSize * 0.8, -1, sway, t);
        palm(c, w - radius - 6, base, palmSize * 0.8, 1, sway, t);
      }

      // Uçuşan kuşlar
      if (!still && w > 160) {
        bird(c, w * 0.42 + Math.sin(t * 0.4) * 10, base + skyDir * minSide * 0.5, 2.2, t, 0);
        bird(c, w * 0.58 + Math.cos(t * 0.33) * 12, base + skyDir * minSide * 0.62, 1.7, t, 2);
      }

      // Kıvılcımlar serbest kenardan uzaklaşır
      const dir = notch ? -1 : 1;
      for (const p of sparks) {
        const life = (p.t + t * p.s) % 1;
        c.globalAlpha = (1 - life) * 0.9;
        c.fillStyle = p.color;
        c.beginPath();
        c.arc(p.x * w + Math.sin(t + p.t * 9) * 5, horizon + dir * life * (margin - 6), p.r + level, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
      c.restore();

      if (!still) id = raf(draw);
    };

    const measure = () => {
      const dpr = window.devicePixelRatio || 1;
      w = host.offsetWidth;
      h = host.offsetHeight;
      margin = Math.round(clamp(Math.max(w, h) * 0.12, 26, 64));
      canvas.width = (w + margin * 2) * dpr;
      canvas.height = (h + margin * 2) * dpr;
      canvas.style.width = `${w + margin * 2}px`;
      canvas.style.height = `${h + margin * 2}px`;
      canvas.style.left = `${-margin}px`;
      canvas.style.top = `${-margin}px`;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      caf(id);
      draw(performance.now());
    };

    const observer = new ResizeObserver(measure);
    observer.observe(host);
    measure();
    return () => {
      observer.disconnect();
      caf(id);
    };
  }, [radius, edge, openBottom, paused, revision]);

  return (
    <canvas
      ref={ref}
      aria-hidden
      className={className}
      style={{ position: "absolute", left: -44, top: -44, pointerEvents: "none" }}
    />
  );
}

export default memo(NeonCoastLayer);

/**
 * The Vice Neon layer, mounted permanently next to SeasonLayer: it draws only
 * while that theme is selected, so no caller has to know about it.
 */
export function ViceCoast(props: Omit<Props, "className" | "revision" | "energy">) {
  const season = useSeason();
  if (season !== "vice") return null;
  return <NeonCoastLayer {...props} />;
}
