// 규칙 평가 → 부위/종합 점수, 문제점, 개선 방법 (안드로이드 PoseScorer.kt 이식)
import { BODY_PARTS, CameraView, G_ALL, Geo, SIDES, Side, jointOf } from "./model.js";

/**
 * 좌/우 측정 방식
 * AUTO : 옆면 촬영이면 더 잘 보이는 쪽, 정면/뒷면이면 양쪽 평균
 * BOTH : 양쪽 평균
 * EACH : 양쪽을 각각 평가 (런지처럼 두 다리 모두 중요할 때)
 * BEST : 점수가 더 좋은 쪽 (한 팔/한 다리 동작)
 */
export const SideMode = { AUTO: "AUTO", BOTH: "BOTH", EACH: "EACH", BEST: "BEST" };

export const Rule = {
  /** 세 관절 a-b-c 가 b 에서 이루는 각도 */
  Angle: (part, label, a, b, c, target, tol, lowAdvice, highAdvice, mode = SideMode.AUTO) =>
    ({ kind: "angle", part, label, a, b, c, target, tol, lowAdvice, highAdvice, mode }),
  /** from→to 선분(좌우 중심)이 수직 위에서 기울어진 각도 */
  Tilt: (part, label, from, to, target, tol, lowAdvice, highAdvice) =>
    ({ kind: "tilt", part, label, from, to, target, tol, lowAdvice, highAdvice }),
  /** 좌우 각도 차이 */
  Symmetry: (part, label, a, b, c, tol, advice) =>
    ({ kind: "sym", part, label, a, b, c, tol, advice }),
};

export const ruleGoal = (r) => (r.kind === "sym" ? 0 : r.target);

export function describeRule(r) {
  if (r.kind === "sym") return `${r.part.label} · ${r.label}: 좌우 차이 ${Math.round(r.tol)}° 이내`;
  return `${r.part.label} · ${r.label}: ${Math.round(r.target)}° ± ${Math.round(r.tol)}°`;
}

export const MIN_CONF = 0.5;
const ISSUE_BELOW = 85;

/** 허용 오차 안이면 100점, 오차의 3배에서 0점 */
export function scoreFor(err, tol) {
  if (err <= tol) return 100;
  const s = 100 - ((err - tol) / (tol * 2)) * 100;
  return Math.round(Math.min(100, Math.max(0, s)));
}

const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

function get(s, j) {
  const p = s[j];
  return p && p.conf >= MIN_CONF ? p : null;
}

export function visibleSide(s) {
  const mean = (side) => avg(G_ALL.map((gj) => s[jointOf(gj, side)]?.conf ?? 0));
  return mean(Side.LEFT) >= mean(Side.RIGHT) ? Side.LEFT : Side.RIGHT;
}

function angleOn(r, s, side) {
  const a = get(s, jointOf(r.a, side));
  const b = get(s, jointOf(r.b, side));
  const c = get(s, jointOf(r.c, side));
  if (!a || !b || !c) return null;
  return Geo.angleAt(a, b, c);
}

function build(rule, m, side, low, high) {
  const sideLabel = side ? side.label : null;
  if (m == null) return { rule, measured: null, score: null, sideLabel, issue: null, advice: null };
  const goal = ruleGoal(rule);
  const sc = scoreFor(Math.abs(m - goal), rule.tol);
  if (sc >= ISSUE_BELOW) return { rule, measured: m, score: sc, sideLabel, issue: null, advice: null };
  const isLow = m < goal;
  const where = side ? `(${side.label}) ` : "";
  const issue = rule.kind === "sym"
    ? `${rule.part.label} · ${rule.label}: 좌우 차이 ${Math.round(m)}°`
    : `${rule.part.label} · ${rule.label} ${where}${Math.round(m)}° → 목표 ${Math.round(goal)}°±${Math.round(rule.tol)}° (${isLow ? "부족" : "과함"})`;
  let advice = isLow ? low : high;
  if (!advice || !advice.trim()) advice = `${rule.label}을(를) 목표 각도에 맞춰 주세요.`;
  return { rule, measured: m, score: sc, sideLabel, issue, advice };
}

function evalAngle(r, s, autoSide) {
  const mode = r.mode === SideMode.AUTO ? (autoSide ? null : SideMode.BOTH) : r.mode;
  if (mode === null) return build(r, angleOn(r, s, autoSide), null, r.lowAdvice, r.highAdvice);
  if (mode === SideMode.BOTH || mode === SideMode.AUTO) {
    const v = SIDES.map((side) => angleOn(r, s, side)).filter((x) => x != null);
    return build(r, v.length ? avg(v) : null, null, r.lowAdvice, r.highAdvice);
  }
  const per = SIDES.map((side) => build(r, angleOn(r, s, side), side, r.lowAdvice, r.highAdvice));
  const ok = per.filter((x) => x.score != null);
  if (mode === SideMode.EACH) {
    if (!ok.length) return per[0];
    const worst = ok.reduce((w, x) => (x.score < w.score ? x : w));
    return { ...worst, score: Math.round(avg(ok.map((x) => x.score))) };
  }
  // BEST
  if (!ok.length) return per[0];
  return ok.reduce((b, x) => (x.score > b.score ? x : b));
}

function evalTilt(r, s) {
  const f = Geo.mid(get(s, r.from.left), get(s, r.from.right));
  const t = Geo.mid(get(s, r.to.left), get(s, r.to.right));
  const m = f && t ? Geo.tiltFromUp(f, t) : null;
  return build(r, m, null, r.lowAdvice, r.highAdvice);
}

function evalSym(r, s) {
  const ang = (side) => {
    const a = get(s, jointOf(r.a, side));
    const b = get(s, jointOf(r.b, side));
    const c = get(s, jointOf(r.c, side));
    return a && b && c ? Geo.angleAt(a, b, c) : null;
  };
  const l = ang(Side.LEFT), rr = ang(Side.RIGHT);
  const m = l != null && rr != null ? Math.abs(l - rr) : null;
  return build(r, m, null, "", r.advice);
}

/**
 * 기준 자세 규칙으로 한 프레임을 평가.
 * 반환: { total, parts: {HAND, ARM, LEG, BODY}, results, issues, notVisible }
 */
export function evaluate(template, skeleton) {
  const autoSide = template.view === CameraView.SIDE ? visibleSide(skeleton) : null;
  const results = template.rules.map((rule) => {
    if (rule.kind === "angle") return evalAngle(rule, skeleton, autoSide);
    if (rule.kind === "tilt") return evalTilt(rule, skeleton);
    return evalSym(rule, skeleton);
  });
  const parts = {};
  for (const part of BODY_PARTS) {
    const sc = results.filter((x) => x.rule.part === part && x.score != null).map((x) => x.score);
    parts[part.key] = sc.length ? Math.round(avg(sc)) : null;
  }
  const avail = BODY_PARTS.filter((p) => parts[p.key] != null);
  let total = null;
  if (avail.length) {
    const wSum = avail.reduce((a, p) => a + p.weight, 0);
    total = Math.round(avail.reduce((a, p) => a + p.weight * parts[p.key], 0) / wSum);
  }
  const issues = results.filter((x) => x.issue != null).sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
  const notVisible = results.filter((x) => x.measured == null);
  return { total, parts, results, issues, notVisible };
}

/** 실시간 점수 흔들림을 줄이는 지수 이동 평균 */
export class ScoreSmoother {
  constructor(alpha = 0.3) { this.alpha = alpha; this.state = new Map(); }
  smooth(key, v) {
    if (v == null) { this.state.delete(key); return null; }
    const prev = this.state.get(key);
    const next = prev == null ? v : prev + (v - prev) * this.alpha;
    this.state.set(key, next);
    return Math.round(next);
  }
  reset() { this.state.clear(); }
}
