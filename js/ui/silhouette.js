// 사람 형체(몸 윤곽) 그리기
// - 카메라 인식 결과의 '사람 영역' 마스크가 있으면 그 경계선을 그린다 (실제 몸 모양)
// - 마스크가 없으면 관절 위치로 몸 모양(팔·다리 굵기, 몸통, 머리)을 만들어 그린다 (기준 자세 윤곽에도 사용)
// 격자 값은 0~1 (0.5 = 경계). 좌표 단위는 영상 원본 픽셀.

const TH = 0.5;

/** 몸 윤곽 떨림 줄이기 (격자 지수 이동 평균) */
export class MaskSmoother {
  constructor(alpha = 0.6) { this.alpha = alpha; this.prev = null; }
  smooth(m) {
    const p = this.prev;
    if (!m) return p;
    m = blur(m);
    if (!p || p.gw !== m.gw || p.gh !== m.gh) { this.prev = m; return m; }
    const a = this.alpha, g = new Float32Array(m.grid.length);
    for (let i = 0; i < g.length; i++) g[i] = p.grid[i] + (m.grid[i] - p.grid[i]) * a;
    this.prev = { ...m, grid: g };
    return this.prev;
  }
  reset() { this.prev = null; }
}

/** 3×3 평균으로 경계의 계단·떨림을 부드럽게 */
function blur(m) {
  const { grid, gw, gh } = m;
  const out = new Float32Array(grid.length);
  for (let j = 0; j < gh; j++) {
    const j0 = j > 0 ? j - 1 : j, j1 = j < gh - 1 ? j + 1 : j;
    for (let i = 0; i < gw; i++) {
      const i0 = i > 0 ? i - 1 : i, i1 = i < gw - 1 ? i + 1 : i;
      out[j * gw + i] = (
        grid[j0 * gw + i0] + grid[j0 * gw + i] + grid[j0 * gw + i1] +
        grid[j * gw + i0] + grid[j * gw + i] * 2 + grid[j * gw + i1] +
        grid[j1 * gw + i0] + grid[j1 * gw + i] + grid[j1 * gw + i1]) / 10;
    }
  }
  return { ...m, grid: out };
}

// ---------- 관절 → 몸 모양 ----------
// [관절1, 관절2, 굵기(몸통 길이 비율)]
const CAPSULES = [
  ["L_SHOULDER", "L_ELBOW", 0.12], ["L_ELBOW", "L_WRIST", 0.095], ["L_WRIST", "L_INDEX", 0.075],
  ["R_SHOULDER", "R_ELBOW", 0.12], ["R_ELBOW", "R_WRIST", 0.095], ["R_WRIST", "R_INDEX", 0.075],
  ["L_HIP", "L_KNEE", 0.17], ["L_KNEE", "L_ANKLE", 0.12], ["L_ANKLE", "L_FOOT", 0.07],
  ["R_HIP", "R_KNEE", 0.17], ["R_KNEE", "R_ANKLE", 0.12], ["R_ANKLE", "R_FOOT", 0.07],
  ["L_SHOULDER", "R_SHOULDER", 0.13], ["L_HIP", "R_HIP", 0.15],
  ["L_SHOULDER", "L_HIP", 0.13], ["R_SHOULDER", "R_HIP", 0.13],
];

const mid = (a, b) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a || b || null);

function segDist(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - a.x) * dx + (py - a.y) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = a.x + dx * t - px, y = a.y + dy * t - py;
  return Math.sqrt(x * x + y * y);
}

/**
 * 관절(영상 픽셀 좌표, 보이는 관절만)로 몸 모양 격자를 만든다.
 * w, h: 영상 크기. 반환은 마스크 격자와 같은 형식, 몸통이 안 보이면 null
 */
export function bodyField(pts, w, h, gridMax = 112) {
  const sho = mid(pts.L_SHOULDER, pts.R_SHOULDER), hip = mid(pts.L_HIP, pts.R_HIP);
  if (!sho || !hip) return null;
  const T = Math.hypot(sho.x - hip.x, sho.y - hip.y);
  if (T < 8) return null;

  const prims = [];
  for (const [a, b, r] of CAPSULES) if (pts[a] && pts[b]) prims.push([pts[a], pts[b], r * T]);
  prims.push([sho, hip, 0.2 * T]);
  // 머리: 코가 안 보이면(뒷모습 등) 어깨 위 몸통 방향으로 추정
  const head = pts.NOSE || { x: sho.x + (sho.x - hip.x) * 0.36, y: sho.y + (sho.y - hip.y) * 0.36 };
  prims.push([sho, head, 0.08 * T]);
  prims.push([head, head, 0.18 * T]);

  const c = Math.max(w, h) / gridMax;
  const gw = Math.max(2, Math.round(w / c)), gh = Math.max(2, Math.round(h / c));
  const cellX = w / gw, cellY = h / gh;
  const grid = new Float32Array(gw * gh);

  // 계산 범위: 관절 범위 + 여유
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of Object.values(pts)) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
  const pad = 0.35 * T;
  const i1 = Math.max(0, Math.floor((x1 - pad) / cellX)), i2 = Math.min(gw - 1, Math.ceil((x2 + pad) / cellX));
  const j1 = Math.max(0, Math.floor((y1 - pad) / cellY)), j2 = Math.min(gh - 1, Math.ceil((y2 + pad) / cellY));

  const k = 0.1 * T;               // 이음매를 부드럽게 (smooth min)
  const soft = 1.5 * Math.max(cellX, cellY);
  for (let j = j1; j <= j2; j++) {
    const py = (j + 0.5) * cellY;
    for (let i = i1; i <= i2; i++) {
      const px = (i + 0.5) * cellX;
      let d = Infinity;
      for (const [a, b, r] of prims) {
        const e = segDist(px, py, a, b) - r;
        if (d === Infinity) { d = e; continue; }
        const q = Math.max(k - Math.abs(d - e), 0) / k;
        d = Math.min(d, e) - q * q * k * 0.25;
      }
      const v = 0.5 - d / (2 * soft);
      grid[j * gw + i] = v < 0 ? 0 : v > 1 ? 1 : v;
    }
  }
  return { grid, gw, gh, cellX, cellY };
}

// ---------- 경계선 찾기 (marching squares) ----------
/** 반환: { segs: [x1,y1,x2,y2,...] (영상 픽셀), box: {x1,y1,x2,y2}|null } */
export function contour(m) {
  const { grid, gw, gh, cellX, cellY } = m;
  const segs = [];
  let bx1 = Infinity, by1 = Infinity, bx2 = -Infinity, by2 = -Infinity;
  const X = (i) => (i + 0.5) * cellX, Y = (j) => (j + 0.5) * cellY;
  const lerp = (a, b) => (TH - a) / (b - a || 1e-6);

  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      if (grid[j * gw + i] >= TH) {
        if (i < bx1) bx1 = i; if (i > bx2) bx2 = i; if (j < by1) by1 = j; if (j > by2) by2 = j;
      }
    }
  }
  if (bx1 === Infinity) return { segs, box: null };

  // 화면 가장자리에서도 선이 닫히도록 격자 바깥을 0 으로 본다
  const v = (i, j) => (i < 0 || j < 0 || i >= gw || j >= gh ? 0 : grid[j * gw + i]);
  for (let j = Math.max(-1, by1 - 1); j <= Math.min(gh - 1, by2); j++) {
    for (let i = Math.max(-1, bx1 - 1); i <= Math.min(gw - 1, bx2); i++) {
      const a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
      const idx = (a >= TH ? 8 : 0) | (b >= TH ? 4 : 0) | (c >= TH ? 2 : 0) | (d >= TH ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const top = () => [X(i + lerp(a, b)), Y(j)];
      const right = () => [X(i + 1), Y(j + lerp(b, c))];
      const bottom = () => [X(i + lerp(d, c)), Y(j + 1)];
      const left = () => [X(i), Y(j + lerp(a, d))];
      const add = (p, q) => segs.push(p[0], p[1], q[0], q[1]);
      switch (idx) {
        case 1: case 14: add(left(), bottom()); break;
        case 2: case 13: add(bottom(), right()); break;
        case 3: case 12: add(left(), right()); break;
        case 4: case 11: add(top(), right()); break;
        case 6: case 9: add(top(), bottom()); break;
        case 7: case 8: add(left(), top()); break;
        case 5: add(left(), top()); add(bottom(), right()); break;
        case 10: add(top(), right()); add(left(), bottom()); break;
      }
    }
  }
  return {
    segs,
    box: { x1: bx1 * cellX, y1: by1 * cellY, x2: (bx2 + 1) * cellX, y2: (by2 + 1) * cellY },
  };
}

// ---------- 그리기 ----------
let fillCanvas = null;

/**
 * 몸 형체 그리기.
 * view: { scale, ox, oy, mirror, w } — 영상 → 화면 변환 (camera.js 의 toScreen 과 같은 규칙)
 * style: { color, fill(0~1 투명도), width, dash, glow }
 */
export function drawSilhouette(ctx, m, shape, view, style) {
  const { scale, ox, oy, mirror, w } = view;
  ctx.save();
  if (mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }

  // 안쪽 반투명 채우기 (작은 격자 그림을 부드럽게 늘려서)
  if (style.fill > 0) {
    fillCanvas ??= document.createElement("canvas");
    if (fillCanvas.width !== m.gw || fillCanvas.height !== m.gh) { fillCanvas.width = m.gw; fillCanvas.height = m.gh; }
    const fctx = fillCanvas.getContext("2d");
    const img = fctx.createImageData(m.gw, m.gh);
    const [r, g, b] = style.rgb;
    for (let i = 0; i < m.grid.length; i++) {
      const a = m.grid[i] >= TH ? 1 : m.grid[i] / TH * 0.4;
      img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = a * style.fill * 255;
    }
    fctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(fillCanvas, ox, oy, m.gw * m.cellX * scale, m.gh * m.cellY * scale);
  }

  // 경계선
  const s = shape.segs;
  if (s.length) {
    ctx.beginPath();
    for (let k = 0; k < s.length; k += 4) {
      ctx.moveTo(s[k] * scale + ox, s[k + 1] * scale + oy);
      ctx.lineTo(s[k + 2] * scale + ox, s[k + 3] * scale + oy);
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (style.dash) ctx.setLineDash(style.dash);
    if (style.glow) {
      ctx.strokeStyle = style.glow;
      ctx.lineWidth = style.width * 3;
      ctx.stroke();
    }
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.stroke();
  }
  ctx.restore();
}
