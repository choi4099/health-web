// 공통 UI: 색, 아이콘, 배지, 토스트, 뼈대 그리기, 기준 자세 겹치기 (안드로이드 Common.kt 이식)
import { BONES, BodyPart } from "../pose/model.js";

export const Brand = "#1F6F5C";
export const Good = "#2E9E5B";
export const Warn = "#E0A100";
export const Bad = "#D9483B";
const NONE = "#B0B0B0";

export function scoreColor(score) {
  if (score == null) return NONE;
  if (score >= 85) return Good;
  if (score >= 60) return Warn;
  return Bad;
}

/** HTML 특수문자 이스케이프 */
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function difficultyBadge(d) {
  const c = d.key === "BEGINNER" ? "good" : d.key === "INTERMEDIATE" ? "warn" : "bad";
  return `<span class="badge badge-${c}">${esc(d.label)} ${"★".repeat(d.stars)}</span>`;
}

const svg = (path, extra = "") =>
  `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" ${extra}><path fill="currentColor" d="${path}"/></svg>`;

export const Icons = {
  back: svg("M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"),
  settings: svg("M19.14 12.94c.04-.31.06-.63.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87a.47.47 0 0 0 .12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.47.47 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z"),
  chevron: svg("M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"),
  search: svg("M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"),
  camera: svg("M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2 7.17 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3.17L15 2H9zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10z"),
  switchCam: svg("M20 4h-3.17L15 2H9L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-5 11.5V13H9v2.5L5.5 12 9 8.5V11h6V8.5l3.5 3.5-3.5 3.5z"),
  // 앞/뒤 카메라 바꾸기: 카메라 렌즈를 둘러싼 두 개의 회전 화살표
  flipCam: `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M19.5 9.5A8 8 0 0 0 5.2 7.2"/><path d="M4.6 3.6v3.9h3.9"/>
    <path d="M4.5 14.5a8 8 0 0 0 14.3 2.3"/><path d="M19.4 20.4v-3.9h-3.9"/>
    <rect x="8" y="9.2" width="8" height="5.8" rx="1.4"/><circle cx="12" cy="12.1" r="1.5"/><path d="M10.4 9.2l.6-1h2l.6 1"/></svg>`,
  install: svg("M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"),
  trash: svg("M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"),
};

let toastTimer = 0;
export function toast(msg, ms = 3500) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

/** 뼈대 그리기. pts: {관절: {x, y}}, colorOf(부위) 로 부위별 색 지정 (단위: CSS px) */
export function drawSkeleton(ctx, pts, width, colorOf, jointColor = null) {
  ctx.lineCap = "round";
  ctx.lineWidth = width;
  for (const [a, b, part] of BONES) {
    const p1 = pts[a], p2 = pts[b];
    if (!p1 || !p2) continue;
    ctx.strokeStyle = colorOf(part);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }
  if (jointColor) {
    ctx.fillStyle = jointColor;
    for (const p of Object.values(pts)) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, width * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const n = pts.NOSE;
  if (n) {
    const sl = pts.L_SHOULDER, sr = pts.R_SHOULDER;
    const r = sl && sr ? Math.max(Math.hypot(sl.x - sr.x, sl.y - sr.y) * 0.35, width * 2) : width * 2.5;
    ctx.strokeStyle = colorOf(BodyPart.BODY);
    ctx.lineWidth = width * 0.8;
    ctx.beginPath();
    ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** 부위 점수 → 색 */
export const partColors = (e) => (part) => scoreColor(e?.parts?.[part.key] ?? null);

/** 캔버스를 화면 크기 × 기기 픽셀 비율로 맞추고 CSS px 기준 좌표계로 설정 */
export function fitCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/** 기준 자세 미리보기 (상세 화면용) */
export function drawReferencePreview(canvas, template) {
  const { ctx, w, h } = fitCanvas(canvas);
  const ref = Object.values(template.reference);
  const minX = Math.min(...ref.map((p) => p.x)), maxX = Math.max(...ref.map((p) => p.x));
  const minY = Math.min(...ref.map((p) => p.y)) - 0.25, maxY = Math.max(...ref.map((p) => p.y)) + 0.1;
  const s = Math.min(w / (maxX - minX + 0.4), h / (maxY - minY + 0.2));
  const ox = (w - (maxX - minX) * s) / 2 - minX * s;
  const oy = (h - (maxY - minY) * s) / 2 - minY * s;
  const pts = {};
  for (const [j, p] of Object.entries(template.reference)) pts[j] = { x: p.x * s + ox, y: p.y * s + oy };
  drawSkeleton(ctx, pts, 4, () => Brand, Brand);
}

/**
 * 기준 자세(정규화 좌표)를 화면 속 사람 위에 겹치기.
 * 골반 중심과 몸통 길이로 위치·크기를 맞추고, 좌우 반전 중 더 잘 맞는 쪽을 고른다.
 */
export const RefAligner = (() => {
  const center = (m, a, b) => {
    const p = m[a], q = m[b];
    if (p && q) return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    return p || q || null;
  };
  const PAIRS = [
    ["L_SHOULDER", "R_SHOULDER"], ["L_ELBOW", "R_ELBOW"], ["L_WRIST", "R_WRIST"],
    ["L_KNEE", "R_KNEE"], ["L_ANKLE", "R_ANKLE"],
  ];
  const d2 = (u, r) => (u.x - r.x) ** 2 + (u.y - r.y) ** 2;

  function align(template, user, minTorso = 20) {
    const hip = center(user, "L_HIP", "R_HIP");
    const sho = center(user, "L_SHOULDER", "R_SHOULDER");
    if (!hip || !sho) return null;
    const torso = Math.hypot(hip.x - sho.x, hip.y - sho.y);
    if (torso < minTorso) return null;
    let best = null, bestCost = Infinity;
    for (const flip of [1, -1]) {
      const cand = {};
      for (const [j, p] of Object.entries(template.reference)) {
        cand[j] = { x: hip.x + flip * p.x * torso, y: hip.y + p.y * torso };
      }
      let cost = 0;
      for (const [a, b] of PAIRS) {
        const u = center(user, a, b), r = center(cand, a, b);
        if (u && r) cost += d2(u, r);
      }
      if (user.NOSE && cand.NOSE) cost += d2(user.NOSE, cand.NOSE);
      if (cost < bestCost) { bestCost = cost; best = cand; }
    }
    return best;
  }
  return { align };
})();

/** 인식 모델 선택 (설정 화면) */
export const MODEL_OPTIONS = {
  full: { label: "정확", desc: "기본 모델 (약 9MB). 대부분의 기기에 추천" },
  lite: { label: "빠름", desc: "가벼운 모델 (약 6MB). 화면이 끊기는 오래된 휴대폰에 추천" },
};

export const Prefs = {
  get model() {
    try { const v = localStorage.getItem("health.model"); return v in MODEL_OPTIONS ? v : "full"; } catch { return "full"; }
  },
  set model(v) {
    try { localStorage.setItem("health.model", v); } catch { /* 저장 불가 환경은 무시 */ }
  },
  /** 반복 동작 측정 횟수 */
  get reps() {
    try { const v = Number(localStorage.getItem("health.reps")); return REP_OPTIONS.includes(v) ? v : 3; } catch { return 3; }
  },
  set reps(v) {
    try { localStorage.setItem("health.reps", String(v)); } catch { /* 무시 */ }
  },
};

export const REP_OPTIONS = [3, 5, 10];

/** 관절 떨림 줄이기 (지수 이동 평균). 잠깐 안 보인 관절은 바로 다시 따라감 */
export class LandmarkSmoother {
  constructor(alpha = 0.55) { this.alpha = alpha; this.prev = {}; }
  smooth(skeleton) {
    const out = {};
    for (const [j, p] of Object.entries(skeleton)) {
      const q = this.prev[j];
      out[j] = q && p.conf >= 0.5 && q.conf >= 0.5
        ? { x: q.x + (p.x - q.x) * this.alpha, y: q.y + (p.y - q.y) * this.alpha, conf: p.conf }
        : { ...p };
    }
    this.prev = out;
    return out;
  }
  reset() { this.prev = {}; }
}
