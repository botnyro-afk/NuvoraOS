export interface FrostCorners {
  tl: number;
  tr: number;
  br: number;
  bl: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function noise(i: number, seed: number): number {
  const s = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function clipRoundedRect(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  c: FrostCorners
): void {
  const maxR = Math.min(w, h) * 0.5;
  const tl = clamp(c.tl, 0, maxR);
  const tr = clamp(c.tr, 0, maxR);
  const br = clamp(c.br, 0, maxR);
  const bl = clamp(c.bl, 0, maxR);

  ctx.beginPath();
  ctx.moveTo(tl, 0);
  ctx.lineTo(w - tr, 0);
  if (tr > 0) ctx.arcTo(w, 0, w, tr, tr);
  else ctx.lineTo(w, 0);
  ctx.lineTo(w, h - br);
  if (br > 0) ctx.arcTo(w, h, w - br, h, br);
  else ctx.lineTo(w, h);
  ctx.lineTo(bl, h);
  if (bl > 0) ctx.arcTo(0, h, 0, h - bl, bl);
  else ctx.lineTo(0, h);
  ctx.lineTo(0, tl);
  if (tl > 0) ctx.arcTo(0, 0, tl, 0, tl);
  else ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.clip();
}

/**
 * Draws icy corner/edge frost mist, branching dendritic ice crystals, and
 * hoarfrost micro-speckles spreading inward from the corners and edges.
 */
export function drawFrostSpread(
  canvas: HTMLCanvasElement | null,
  w: number,
  h: number,
  corners: FrostCorners,
  ridgeEdge: "top" | "bottom",
  openBottom: boolean
): void {
  if (!canvas || w < 12 || h < 12) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  clipRoundedRect(ctx, w, h, corners);

  const minDim = Math.min(w, h);
  const maxDim = Math.max(w, h);
  const isCompact = w < 90 || h < 54;
  const spreadR = clamp(minDim * 0.65, 24, 118);

  // Corner anchors: (x, y, inwardAngle, weight)
  // On a top-attached notch, bottom corners are the free rounded corners;
  // top corners still get subtle frost if rounded or on wide panels.
  const topBezel = ridgeEdge === "bottom" && !openBottom;
  const cornerDefs: Array<{ x: number; y: number; ang: number; weight: number }> = [
    { x: 0, y: 0, ang: Math.PI * 0.25, weight: topBezel ? 0.55 : 0.95 },
    { x: w, y: 0, ang: Math.PI * 0.75, weight: topBezel ? 0.55 : 1.0 },
    { x: w, y: h, ang: -Math.PI * 0.75, weight: openBottom ? 0.45 : 1.0 },
    { x: 0, y: h, ang: -Math.PI * 0.25, weight: openBottom ? 0.45 : 0.95 },
  ];

  // 1. Soft icy corner mist gradients
  for (const cd of cornerDefs) {
    const r = spreadR * (0.75 + cd.weight * 0.35);
    const g = ctx.createRadialGradient(cd.x, cd.y, 0, cd.x, cd.y, r);
    const baseA = (isCompact ? 0.12 : 0.16) * cd.weight;
    g.addColorStop(0, `rgba(220, 240, 255, ${baseA.toFixed(3)})`);
    g.addColorStop(0.42, `rgba(195, 228, 255, ${(baseA * 0.45).toFixed(3)})`);
    g.addColorStop(1, "rgba(180, 220, 255, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  // 2. Subtle frosted edge sheen along the outer sides
  const edgeDepth = clamp(minDim * 0.22, 10, 26);
  const sideA = isCompact ? 0.05 : 0.085;

  const leftGrad = ctx.createLinearGradient(0, 0, edgeDepth, 0);
  leftGrad.addColorStop(0, `rgba(218, 240, 255, ${sideA})`);
  leftGrad.addColorStop(1, "rgba(218, 240, 255, 0)");
  ctx.fillStyle = leftGrad;
  ctx.fillRect(0, 0, edgeDepth, h);

  const rightGrad = ctx.createLinearGradient(w, 0, w - edgeDepth, 0);
  rightGrad.addColorStop(0, `rgba(218, 240, 255, ${sideA})`);
  rightGrad.addColorStop(1, "rgba(218, 240, 255, 0)");
  ctx.fillStyle = rightGrad;
  ctx.fillRect(w - edgeDepth, 0, edgeDepth, h);

  if (ridgeEdge === "bottom") {
    const botGrad = ctx.createLinearGradient(0, h, 0, h - edgeDepth);
    botGrad.addColorStop(0, `rgba(225, 244, 255, ${(sideA * 1.15).toFixed(3)})`);
    botGrad.addColorStop(1, "rgba(225, 244, 255, 0)");
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, h - edgeDepth, w, edgeDepth);
  } else {
    const topGrad = ctx.createLinearGradient(0, 0, 0, edgeDepth);
    topGrad.addColorStop(0, `rgba(225, 244, 255, ${(sideA * 1.15).toFixed(3)})`);
    topGrad.addColorStop(1, "rgba(225, 244, 255, 0)");
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, w, edgeDepth);
  }

  // 3. Dendritic frost crystal veins branching inward from corners & outer edges
  const raysPerCorner = isCompact ? 4 : clamp(Math.round(minDim / 18), 5, 10);
  ctx.lineCap = "round";

  for (let ci = 0; ci < cornerDefs.length; ci++) {
    const cd = cornerDefs[ci];
    const cornerRadius =
      ci === 0 ? corners.tl : ci === 1 ? corners.tr : ci === 2 ? corners.br : corners.bl;
    const rays = Math.max(2, Math.round(raysPerCorner * (0.55 + cd.weight * 0.45)));

    for (let ri = 0; ri < rays; ri++) {
      const seed = ci * 97 + ri * 13;
      const spreadAngle = (noise(ri, seed + 1) - 0.5) * 1.15;
      const angle = cd.ang + spreadAngle;
      const edgeOffset = cornerRadius * 0.28 + noise(ri, seed + 2) * 8;
      const sx = cd.x + Math.cos(angle) * edgeOffset;
      const sy = cd.y + Math.sin(angle) * edgeOffset;

      const len =
        clamp(minDim * (0.2 + noise(ri, seed + 3) * 0.28), 10, 62) *
        (0.65 + cd.weight * 0.4);
      const ex = sx + Math.cos(angle) * len;
      const ey = sy + Math.sin(angle) * len;

      const alpha = (0.16 + noise(ri, seed + 4) * 0.24) * cd.weight;
      const rayGrad = ctx.createLinearGradient(sx, sy, ex, ey);
      rayGrad.addColorStop(0, `rgba(242, 250, 255, ${alpha.toFixed(3)})`);
      rayGrad.addColorStop(0.55, `rgba(210, 236, 255, ${(alpha * 0.55).toFixed(3)})`);
      rayGrad.addColorStop(1, "rgba(195, 228, 255, 0)");

      ctx.strokeStyle = rayGrad;
      ctx.lineWidth = 0.6 + noise(ri, seed + 5) * 0.55;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // Side-branches (fern-like crystalline needles)
      const twigs = isCompact ? 2 : 2 + Math.floor(noise(ri, seed + 6) * 3);
      for (let ti = 0; ti < twigs; ti++) {
        const t = 0.2 + (ti / Math.max(1, twigs)) * 0.62;
        const bx = sx + (ex - sx) * t;
        const by = sy + (ey - sy) * t;
        const side = ti % 2 === 0 ? 1 : -1;
        const twigAngle = angle + side * (0.58 + noise(ti, seed + 11) * 0.35);
        const twigLen = len * (1 - t * 0.65) * (0.24 + noise(ti, seed + 17) * 0.2);
        const tx = bx + Math.cos(twigAngle) * twigLen;
        const ty = by + Math.sin(twigAngle) * twigLen;

        const twigAlpha = alpha * (1 - t * 0.72) * 0.85;
        ctx.strokeStyle = `rgba(225, 243, 255, ${twigAlpha.toFixed(3)})`;
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    }
  }

  // Extra edge crystal needles along the top/bottom outer thirds on wide panels
  if (w > 140) {
    const edgeNeedles = clamp(Math.round(w / 48), 4, 14);
    for (let i = 0; i < edgeNeedles; i++) {
      const onLeft = i % 2 === 0;
      const u = noise(i, 701) * 0.28;
      const x = onLeft ? w * u : w * (1 - u);
      const fromTop = noise(i, 703) > 0.5;
      const y = fromTop ? 0 : h;
      const baseAng = fromTop ? Math.PI * 0.5 : -Math.PI * 0.5;
      const ang = baseAng + (onLeft ? 0.22 : -0.22) + (noise(i, 705) - 0.5) * 0.45;
      const len = 10 + noise(i, 707) * clamp(minDim * 0.22, 12, 26);
      const ex = x + Math.cos(ang) * len;
      const ey = y + Math.sin(ang) * len;

      const a = 0.16 + noise(i, 709) * 0.16;
      const g = ctx.createLinearGradient(x, y, ex, ey);
      g.addColorStop(0, `rgba(235, 248, 255, ${a.toFixed(3)})`);
      g.addColorStop(1, "rgba(205, 234, 255, 0)");
      ctx.strokeStyle = g;
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }
  }

  // 4. Hoarfrost micro-speckles: dense near corners & edges, fading inward
  const speckleCount = clamp(Math.round((w * h) / 220), 42, 360);
  const cornerReach = clamp(maxDim * 0.34, 34, 150);

  for (let i = 0; i < speckleCount; i++) {
    const mode = noise(i, 901);
    let px = 0;
    let py = 0;
    let fade = 1;

    if (mode < 0.68) {
      // Corner-anchored radial spread
      const ci = Math.floor(noise(i, 903) * 4) % 4;
      const cd = cornerDefs[ci];
      const distNorm = Math.pow(noise(i, 907), 1.65);
      const dist = distNorm * cornerReach;
      const spreadA = (noise(i, 911) - 0.5) * (Math.PI * 0.56);
      const ang = cd.ang + spreadA;
      px = cd.x + Math.cos(ang) * dist;
      py = cd.y + Math.sin(ang) * dist;
      fade = (1 - distNorm) * cd.weight;
    } else {
      // Edge-anchored inward spread
      const side = Math.floor(noise(i, 919) * 4) % 4;
      const along = noise(i, 923);
      const distNorm = Math.pow(noise(i, 929), 2.1);
      const depth = distNorm * clamp(minDim * 0.36, 14, 48);
      if (side === 0) {
        px = along * w;
        py = depth;
      } else if (side === 1) {
        px = w - depth;
        py = along * h;
      } else if (side === 2) {
        px = along * w;
        py = h - depth;
      } else {
        px = depth;
        py = along * h;
      }
      fade = (1 - distNorm) * 0.85;
    }

    if (px < 0 || px > w || py < 0 || py > h) continue;
    const alpha = clamp(fade * (0.22 + noise(i, 937) * 0.52), 0.04, 0.72);
    const radius = 0.42 + noise(i, 941) * 0.92;
    const isPureWhite = noise(i, 947) > 0.42;

    ctx.fillStyle = isPureWhite
      ? `rgba(255, 255, 255, ${alpha.toFixed(3)})`
      : `rgba(202, 232, 255, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
