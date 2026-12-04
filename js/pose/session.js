// 측정 세션: 전신 인식 → 기준선 고정(보정) → 반복 횟수 세기 → 회차별 점수·감점
import { BODY_PARTS, CameraView, Geo, SIDES, Side, jointOf } from "./model.js";
import { MIN_CONF, evaluate, visibleSide } from "./scorer.js";

const TORSO_CM = 50;            // 어깨~골반 길이를 약 50cm 로 보고 cm 로 환산 (안내용 근사값)
const FRAME_MARGIN = 0.8;       // 위치 테두리 여유 (몸통 길이 대비). 엉덩이를 뒤로 빼는 동작도 들어가는 크기
const MAX_TRACK_DED = 20;       // 경로 이탈 감점 최대
const MAX_FRAME_DED = 15;       // 테두리 이탈 감점 최대
const ARM_AT = 0.6;             // 동작 진행도가 이 값을 넘으면 '내려감'
const RELEASE_AT = 0.3;         // 이 값 아래로 돌아오면 1회 완료
const MIN_REP_MS = 500;

const get = (s, j) => { const p = s[j]; return p && p.conf >= MIN_CONF ? p : null; };
const isSide = (view) => view === CameraView.SIDE;

/** 관절 위치: 옆면이면 잘 보이는 쪽, 정면/뒷면이면 양쪽 중앙 */
function resolve(gj, s, view, side) {
  if (isSide(view)) return get(s, jointOf(gj, side));
  return Geo.mid(get(s, gj.left), get(s, gj.right));
}
const center = (gj, s) => Geo.mid(get(s, gj.left), get(s, gj.right));

// ==================== 전신 인식 ====================
const BODY_CHECK = [
  ["머리", (s) => [get(s, "NOSE")]],
  ["어깨", (s, side) => side ? [get(s, jointOf({ left: "L_SHOULDER", right: "R_SHOULDER" }, side))] : [get(s, "L_SHOULDER"), get(s, "R_SHOULDER")]],
  ["골반", (s, side) => side ? [get(s, side === Side.LEFT ? "L_HIP" : "R_HIP")] : [get(s, "L_HIP"), get(s, "R_HIP")]],
  ["무릎", (s, side) => side ? [get(s, side === Side.LEFT ? "L_KNEE" : "R_KNEE")] : [get(s, "L_KNEE"), get(s, "R_KNEE")]],
  ["발목", (s, side) => side ? [get(s, side === Side.LEFT ? "L_ANKLE" : "R_ANKLE")] : [get(s, "L_ANKLE"), get(s, "R_ANKLE")]],
];

/** 몸 전체(머리~발목)가 화면 안에 보이는지. 반환: { ok, missing: ['발목', ...] } */
export function checkFullBody(template, s, w, h) {
  const side = isSide(template.view) ? visibleSide(s) : null;
  const mx = w * 0.01, my = h * 0.01;
  const inside = (p) => p && p.x >= mx && p.x <= w - mx && p.y >= my && p.y <= h - my;
  const missing = [];
  for (const [name, pick] of BODY_CHECK) {
    if (!pick(s, side).every(inside)) missing.push(name);
  }
  return { ok: missing.length === 0, missing };
}

// ==================== 기준선 고정 (보정) ====================
/** 측정 시작 순간의 몸으로 위치 테두리·동작 경로를 고정 */
export function calibrate(template, motion, s, w, h) {
  const view = template.view;
  const side = isSide(view) ? visibleSide(s) : null;
  const shoC = center({ left: "L_SHOULDER", right: "R_SHOULDER" }, s);
  const hipC = center({ left: "L_HIP", right: "R_HIP" }, s);
  if (!shoC || !hipC) return null;
  const torso = Math.hypot(shoC.x - hipC.x, shoC.y - hipC.y);
  if (torso < 10) return null;

  // 앞쪽 방향 (옆면): 코가 어깨보다 어느 쪽에 있는지 (원본 영상 좌표 기준)
  const nose = get(s, "NOSE");
  const sho = resolve({ left: "L_SHOULDER", right: "R_SHOULDER" }, s, view, side) || shoC;
  const facing = nose && Math.abs(nose.x - sho.x) > 1 ? Math.sign(nose.x - sho.x) : 1;

  // 위치 테두리: 몸통·다리 관절을 감싸는 사각형 + 여유
  const core = ["L_SHOULDER", "R_SHOULDER", "L_HIP", "R_HIP", "L_KNEE", "R_KNEE", "L_ANKLE", "R_ANKLE", "NOSE"]
    .map((j) => get(s, j)).filter(Boolean);
  const m = torso * FRAME_MARGIN;
  const box = {
    x1: Math.max(0, Math.min(...core.map((p) => p.x)) - m),
    y1: Math.max(0, Math.min(...core.map((p) => p.y)) - m),
    x2: Math.min(w, Math.max(...core.map((p) => p.x)) + m),
    y2: Math.min(h, Math.max(...core.map((p) => p.y)) + m),
  };

  const tracks = motion.track.map((t) => {
    const p = resolve(t.joint, s, view, side);
    const g = { ...t };
    if (t.type === "vertical") {
      let ref = p;
      if (t.ref === "foot") ref = Geo.mid(resolve({ left: "L_ANKLE", right: "R_ANKLE" }, s, view, side), resolve({ left: "L_FOOT", right: "R_FOOT" }, s, view, side));
      else if (t.ref === "hip") ref = resolve({ left: "L_HIP", right: "R_HIP" }, s, view, side);
      g.x0 = ref ? ref.x : p?.x;
    } else if (t.type === "anchor") {
      g.p0 = p ? { x: p.x, y: p.y } : null;
    }
    return g;
  }).filter((t) => t.type === "inline" || (t.type === "vertical" ? t.x0 != null : t.p0 != null));

  return {
    view, side, torso, facing, box, tracks, w, h,
    frameMode: motion.frame,
    y0: hipC.y,
  };
}

// ==================== 경로·테두리 검사 ====================
function dirWord(view, facing, dx, dy, preferVertical = false) {
  if (preferVertical || Math.abs(dy) > Math.abs(dx)) return dy < 0 ? "위쪽" : "아래쪽";
  if (isSide(view)) return dx * facing > 0 ? "앞쪽" : "뒤쪽";
  // 정면: 영상의 +x = 사람의 왼쪽, 뒷면: 영상의 +x = 사람의 오른쪽
  const leftward = view === CameraView.BACK ? dx < 0 : dx > 0;
  return leftward ? "왼쪽" : "오른쪽";
}

/** 현재 프레임에서 각 경로의 이탈 정도. dev 는 몸통 길이 대비 비율 */
export function checkTracks(guide, s) {
  return guide.tracks.map((t) => {
    const p = resolve(t.joint, s, guide.view, guide.side);
    if (!p) return { track: t, dev: null };
    let dev, dir, line = null;
    const pos = { x: p.x, y: p.y };
    if (t.type === "vertical") {
      const dx = p.x - t.x0;
      dev = Math.abs(dx) / guide.torso;
      dir = dirWord(guide.view, guide.facing, dx, 0);
    } else if (t.type === "anchor") {
      const dx = p.x - t.p0.x, dy = p.y - t.p0.y;
      dev = Math.hypot(dx, dy) / guide.torso;
      dir = dirWord(guide.view, guide.facing, dx, dy);
    } else {
      const a = resolve(t.a, s, guide.view, guide.side), b = resolve(t.b, s, guide.view, guide.side);
      if (!a || !b) return { track: t, dev: null };
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      // 직선까지의 수직 거리. 부호로 선보다 화면 아래(처짐)/위(들림) 구분
      const cross = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
      const below = cross * (b.x - a.x) > 0;
      dev = Math.abs(cross) / guide.torso;
      dir = below ? "아래로 처졌어요" : "위로 들렸어요";
      line = { a, b };
    }
    return { track: t, dev, dir, ok: dev <= t.tol, pos, line };
  });
}

/** 위치 테두리 / 화면 안 여부 */
export function checkFrame(guide, s) {
  const pts = [
    center({ left: "L_SHOULDER", right: "R_SHOULDER" }, s),
    center({ left: "L_HIP", right: "R_HIP" }, s),
    center({ left: "L_ANKLE", right: "R_ANKLE" }, s),
  ];
  const { w, h, box } = guide;
  const inView = pts.every((p) => p && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h);
  if (!inView) return { ok: false, reason: "view" };
  if (guide.frameMode === "box") {
    const inBox = pts.every((p) => p.x >= box.x1 && p.x <= box.x2 && p.y >= box.y1 && p.y <= box.y2);
    if (!inBox) return { ok: false, reason: "box" };
  }
  return { ok: true };
}

// ==================== 반복 신호 ====================
function signalValues(motion, guide, s) {
  const sig = motion.signal;
  const { view, side, torso } = guide;
  if (sig.kind === "angle") {
    const on = (sd) => {
      const a = get(s, jointOf(sig.a, sd)), b = get(s, jointOf(sig.b, sd)), c = get(s, jointOf(sig.c, sd));
      return a && b && c ? Geo.angleAt(a, b, c) : null;
    };
    if (motion.best) return SIDES.map(on);
    if (isSide(view)) return [on(side)];
    const v = SIDES.map(on).filter((x) => x != null);
    return [v.length ? v.reduce((x, y) => x + y, 0) / v.length : null];
  }
  if (sig.kind === "tilt") {
    const f = center({ left: "L_HIP", right: "R_HIP" }, s), t = center({ left: "L_SHOULDER", right: "R_SHOULDER" }, s);
    return [f && t ? Geo.tiltFromUp(f, t) : null];
  }
  if (sig.kind === "rise") {
    const hc = center({ left: "L_HIP", right: "R_HIP" }, s);
    return [hc ? (guide.y0 - hc.y) / torso : null];
  }
  if (sig.kind === "spread") {
    const l = get(s, "L_KNEE"), r = get(s, "R_KNEE");
    return [l && r ? Math.hypot(l.x - r.x, l.y - r.y) / torso : null];
  }
  return [null];
}

/** 진행도 0(시작 자세) ~ 1(핵심 순간) */
const progressOf = (motion, v) => (v == null ? null : (v - motion.start) / (motion.key - motion.start));

class RepCounter {
  constructor() { this.armed = false; this.smooth = null; this.peak = -Infinity; this.armedAt = 0; }
  update(p, t) {
    if (p == null) return null;
    this.smooth = this.smooth == null ? p : this.smooth + (p - this.smooth) * 0.5;
    const v = this.smooth;
    if (!this.armed) {
      if (v > ARM_AT) { this.armed = true; this.armedAt = t; this.peak = v; return { armed: true }; }
      return null;
    }
    if (v > this.peak) { this.peak = v; return { peak: true }; }
    if (v < RELEASE_AT && t - this.armedAt >= MIN_REP_MS) {
      this.armed = false;
      const peak = this.peak;
      this.peak = -Infinity;
      return { rep: true, peak };
    }
    return null;
  }
}

// ==================== 점수·감점 ====================
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const p90 = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * 0.9))]; };
const cm = (dev) => Math.max(1, Math.round(dev * TORSO_CM));

function trackDeductions(guide, devLog) {
  const out = [];
  guide.tracks.forEach((t, i) => {
    const log = devLog[i].filter((x) => x.dev != null);
    if (log.length < 3) return;
    const d = p90(log.map((x) => x.dev));
    if (d <= t.tol) return;
    const worst = log.reduce((a, b) => (b.dev > a.dev ? b : a));
    const amount = Math.min(MAX_TRACK_DED, Math.max(3, Math.round(((d - t.tol) / t.tol) * 15)));
    const what = t.type === "inline" ? `${t.label}: 골반이 ${worst.dir} (약 ${cm(d)}cm)`
      : t.type === "anchor" ? `${t.label}: 처음 위치에서 ${worst.dir}으로 약 ${cm(d)}cm 움직였어요`
      : `${t.label}: 기준선에서 ${worst.dir}으로 약 ${cm(d)}cm 벗어났어요`;
    out.push({ kind: "track", key: `track:${t.label}`, label: t.label, amount, issue: `${what} (허용 ${cm(t.tol)}cm)`, advice: t.advice });
  });
  return out;
}

function frameDeduction(frameLog) {
  if (frameLog.length < 3) return null;
  const outs = frameLog.filter((x) => !x.ok);
  const f = outs.length / frameLog.length;
  if (f <= 0.05) return null;
  const viewOut = outs.filter((x) => x.reason === "view").length >= outs.length / 2;
  return {
    kind: "frame", key: viewOut ? "frame:view" : "frame:box",
    label: viewOut ? "화면 이탈" : "위치 테두리",
    amount: Math.min(MAX_FRAME_DED, Math.round(5 + f * 20)),
    issue: viewOut ? `몸 일부가 화면 밖으로 나갔어요 (측정 시간의 ${Math.round(f * 100)}%)`
      : `몸이 위치 테두리를 벗어났어요 (측정 시간의 ${Math.round(f * 100)}%)`,
    advice: viewOut ? "카메라에서 조금 더 멀리 떨어져 몸 전체가 화면에 들어오게 하세요."
      : "처음 선 자리에서 벗어나지 않게 제자리에서 동작하세요.",
  };
}

function scoreRep(form, deductions) {
  if (form?.total == null) return null;
  const ded = deductions.reduce((a, d) => a + d.amount, 0);
  return Math.max(0, Math.min(100, form.total - ded));
}

// ==================== 세션 ====================
export class MeasureSession {
  constructor(template, motion, guide, { reps = 3, maxMs = 60000, idleMs = 20000 } = {}) {
    this.template = template;
    this.motion = motion;
    this.guide = guide;
    this.target = motion.mode === "hold" ? 1 : reps;
    this.maxMs = motion.mode === "hold" ? motion.seconds * 1000 : maxMs;
    this.idleMs = idleMs;
    this.t0 = null;
    this.reps = [];
    this.counters = (motion.best ? SIDES : [null]).map(() => new RepCounter());
    this.trail = [];
    this.resetWindow();
    this.holdFrames = [];
    this.done = false;
  }

  resetWindow() {
    this.devLog = this.guide.tracks.map(() => []);
    this.frameLog = [];
    this.peakFrame = null;   // { p, eval }
    this.bestFrame = null;   // 창 안에서 점수가 가장 높은 프레임 (핵심 순간이 안 보일 때 대신 사용)
  }

  /** 프레임 하나 넣기. 반환: 화면 표시용 상태 */
  push(s, ev, t) {
    if (this.done) return this.status([], { ok: true }, 0);
    if (this.t0 == null) this.t0 = t;
    const tc = checkTracks(this.guide, s);
    const fc = checkFrame(this.guide, s);
    tc.forEach((r, i) => { if (r.dev != null) this.devLog[i].push({ dev: r.dev, dir: r.dir }); });
    this.frameLog.push(fc);
    for (const r of tc) if (r.pos) this.trail.push({ x: r.pos.x, y: r.pos.y, ok: r.ok, i: this.guide.tracks.indexOf(r.track) });
    if (this.trail.length > 90) this.trail.splice(0, this.trail.length - 90);
    if (ev.total != null && (!this.bestFrame || ev.total > this.bestFrame.eval.total)) this.bestFrame = { eval: ev };

    let progress = 0;
    if (this.motion.mode === "hold") {
      if (ev.total != null) this.holdFrames.push(ev);
      if (t - this.t0 >= this.maxMs) this.finishHold();
    } else {
      const vals = signalValues(this.motion, this.guide, s);
      vals.forEach((v, ci) => {
        const p = progressOf(this.motion, v);
        if (p != null) progress = Math.max(progress, p);
        const evn = this.counters[ci].update(p, t);
        if (!evn) return;
        if ((evn.armed || evn.peak) && (!this.peakFrame || p >= this.peakFrame.p)) this.peakFrame = { p, eval: ev.total != null ? ev : this.peakFrame?.eval ?? ev };
        if (evn.rep) this.completeRep();
      });
      const elapsed = t - this.t0;
      if (this.reps.length >= this.target || elapsed >= this.maxMs || (this.reps.length === 0 && elapsed >= this.idleMs)) this.done = true;
    }
    return this.status(tc, fc, Math.max(0, Math.min(1, progress)), t);
  }

  completeRep() {
    let form = this.peakFrame?.eval;
    if (!form || form.total == null) form = this.bestFrame?.eval || form;
    const deductions = trackDeductions(this.guide, this.devLog);
    const fd = frameDeduction(this.frameLog);
    if (fd) deductions.push(fd);
    this.reps.push({ index: this.reps.length + 1, form, deductions, score: scoreRep(form, deductions) });
    this.counters.forEach((c) => { c.armed = false; c.peak = -Infinity; });
    this.resetWindow();
  }

  finishHold() {
    const frames = this.holdFrames;
    if (frames.length) {
      // 대표 프레임 = 점수가 중간값인 프레임, 점수 = 평균
      const sorted = [...frames].sort((a, b) => a.total - b.total);
      const rep = sorted[Math.floor(sorted.length / 2)];
      const parts = {};
      for (const p of BODY_PARTS) {
        const v = frames.map((f) => f.parts[p.key]).filter((x) => x != null);
        parts[p.key] = v.length ? Math.round(avg(v)) : null;
      }
      const form = { ...rep, total: Math.round(avg(frames.map((f) => f.total))), parts };
      const deductions = trackDeductions(this.guide, this.devLog);
      const fd = frameDeduction(this.frameLog);
      if (fd) deductions.push(fd);
      this.reps.push({ index: 1, form, deductions, score: scoreRep(form, deductions), frames: frames.length });
    }
    this.done = true;
  }

  status(tc, fc, progress, t = this.t0) {
    const elapsed = this.t0 == null ? 0 : t - this.t0;
    return {
      mode: this.motion.mode,
      reps: this.reps.length,
      target: this.target,
      progress,
      remainingSec: this.motion.mode === "hold" ? Math.max(0, Math.ceil((this.maxMs - elapsed) / 1000)) : null,
      tracks: tc,
      frame: fc,
      lastRep: this.reps[this.reps.length - 1] || null,
      done: this.done,
    };
  }

  /** 결과 화면용 요약 */
  result(exerciseId) {
    const reps = this.reps.filter((r) => r.score != null);
    if (!reps.length) return null;
    const parts = {};
    for (const p of BODY_PARTS) {
      const v = reps.map((r) => r.form.parts[p.key]).filter((x) => x != null);
      parts[p.key] = v.length ? Math.round(avg(v)) : null;
    }
    const scores = reps.map((r) => r.score);
    return {
      exerciseId,
      mode: this.motion.mode,
      seconds: this.motion.seconds,
      reps,
      target: this.target,
      total: Math.round(avg(scores)),
      best: Math.max(...scores),
      worst: Math.min(...scores),
      parts,
    };
  }
}
