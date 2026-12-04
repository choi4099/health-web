// 동작 따라가기: 반복 신호(회차 세기)와 동작 경로(기준선) 정의
//
// 각 동작 패턴마다
//  - 반복 신호: 어떤 각도가 '시작 자세 값 → 핵심 순간 값'으로 바뀌는지 (예: 스쿼트 무릎 175° → 85°)
//  - 동작 경로: 측정을 시작할 때 몸 위치를 기준으로 고정하는 선. 벗어나면 감점
//      V  (수직선)  : 관절이 기준 x 위치에서 좌우(앞뒤)로 벗어나지 않아야 함 (예: 바 경로)
//      AN (고정점)  : 관절이 처음 위치에서 움직이지 않아야 함 (예: 컬 할 때 팔꿈치)
//      IN (일직선)  : 관절이 두 관절을 잇는 선 위에 있어야 함 (예: 푸시업 골반)
//  - 위치 테두리: 'box' = 처음 선 자리에서 벗어나면 감점, 'view' = 화면 안에만 있으면 됨 (걷기·점프 동작)
//
// 허용 오차(tol)는 몸통 길이(어깨~골반) 대비 비율입니다. 0.1 ≈ 약 5cm
import { G } from "./model.js";

const KNEE = { kind: "angle", a: G.HIP, b: G.KNEE, c: G.ANKLE, label: "무릎" };
const HIP = { kind: "angle", a: G.SHOULDER, b: G.HIP, c: G.KNEE, label: "고관절" };
const ELBOW = { kind: "angle", a: G.SHOULDER, b: G.ELBOW, c: G.WRIST, label: "팔꿈치" };
const SHO = { kind: "angle", a: G.HIP, b: G.SHOULDER, c: G.ELBOW, label: "어깨" };
const ANK = { kind: "angle", a: G.KNEE, b: G.ANKLE, c: G.FOOT, label: "발목" };
const WR = { kind: "angle", a: G.ELBOW, b: G.WRIST, c: G.INDEX, label: "손목" };
const TILT = { kind: "tilt", label: "상체 기울기" };
const RISE = { kind: "rise", label: "몸 높이" };
const SPREAD = { kind: "spread", label: "다리 벌림" };

/** 수직 경로. ref: 'foot' = 발 중앙, 'self' = 시작할 때 그 관절 위치, 'hip' = 시작할 때 골반 위치 */
const V = (joint, ref, tol, label, advice) => ({ type: "vertical", joint, ref, tol, label, advice });
/** 고정점 */
const AN = (joint, tol, label, advice) => ({ type: "anchor", joint, tol, label, advice });
/** a-b 직선 위에 joint 유지 */
const IN = (joint, a, b, tol, label, advice) => ({ type: "inline", joint, a, b, tol, label, advice });

/** 반복 동작 */
const M = (signal, start, key, { best = false, track = [], frame = "box" } = {}) =>
  ({ mode: "reps", signal, start, key, best, track, frame });
/** 버티기 동작 */
const H = (seconds, { track = [], frame = "box" } = {}) => ({ mode: "hold", seconds, track, frame });

const BAR_FOOT = "체중을 발 중앙에 두고, 바가 발 중앙 위에서 수직으로 움직이게 하세요.";
const BAR_LEG = "바를 다리에 붙여 발 중앙 위로 수직으로 내리고 올리세요.";
const NO_SWING = "반동으로 몸을 흔들지 말고 몸통을 고정하세요.";
const BRACE = "복부와 엉덩이에 힘을 주어 머리-골반-발목 일직선을 유지하세요.";
const ELBOW_FIX = "팔꿈치를 고정하고 전완만 움직이세요.";

export const MOTIONS = {
  // ---------- 하체 ----------
  SQUAT: M(KNEE, 175, 85, { track: [V(G.SHOULDER, "foot", 0.15, "바 경로", BAR_FOOT)] }),
  FRONT_SQUAT: M(KNEE, 175, 80, { track: [V(G.SHOULDER, "foot", 0.13, "바 경로", BAR_FOOT)] }),
  LUNGE: M(KNEE, 170, 90, { frame: "view", track: [V(G.HIP, "self", 0.25, "골반 경로", "상체를 세운 채 골반을 수직으로 내렸다 올리세요.")] }),
  HINGE: M(HIP, 170, 90, { track: [V(G.WRIST, "foot", 0.15, "바 경로", BAR_LEG)] }),
  DEADLIFT: M(HIP, 170, 65, { track: [V(G.WRIST, "foot", 0.15, "바 경로", BAR_LEG)] }),
  SUMO_DEADLIFT: M(HIP, 170, 80, { track: [V(G.WRIST, "foot", 0.15, "바 경로", BAR_LEG)] }),
  HIP_THRUST: M(HIP, 100, 175, { track: [AN(G.SHOULDER, 0.15, "등 위치", "등(어깨)을 벤치에 고정하고 엉덩이만 들어 올리세요.")] }),
  GLUTE_KICKBACK: M(HIP, 140, 170, { best: true, track: [AN(G.SHOULDER, 0.15, "상체 고정", "상체와 골반이 흔들리지 않게 고정하고 다리만 뒤로 차세요.")] }),
  LEG_PRESS: M(KNEE, 165, 90, { track: [AN(G.HIP, 0.1, "엉덩이 위치", "엉덩이가 시트에서 들리지 않게 고정하세요.")] }),
  LEG_EXTENSION: M(KNEE, 90, 172, { track: [AN(G.HIP, 0.1, "엉덩이 위치", "엉덩이를 시트에 붙이고 반동을 쓰지 마세요.")] }),
  LYING_LEG_CURL: M(KNEE, 170, 60, { track: [AN(G.HIP, 0.1, "골반 위치", "골반이 패드에서 들리지 않게 하세요.")] }),
  SEATED_LEG_CURL: M(KNEE, 160, 70, { track: [AN(G.HIP, 0.1, "엉덩이 위치", "엉덩이와 등을 시트에 붙이세요.")] }),
  NORDIC: M(TILT, 5, 35, { track: [AN(G.KNEE, 0.1, "무릎 위치", "무릎을 고정하고 몸을 천천히 기울이세요.")] }),
  SISSY: M(KNEE, 170, 75, { track: [AN(G.ANKLE, 0.12, "발 위치", "발을 고정한 채 무릎을 앞으로 보내세요.")] }),
  STEP_UP: M(RISE, 0, 0.45, { frame: "view" }),
  CALF_RAISE: M(ANK, 95, 140, { track: [V(G.SHOULDER, "foot", 0.1, "몸 중심선", "몸이 앞뒤로 흔들리지 않게 수직으로 올라가세요.")] }),
  SEATED_CALF: M(ANK, 95, 140, { track: [AN(G.HIP, 0.12, "엉덩이 위치", "엉덩이를 고정하고 발목만 움직이세요.")] }),
  SEATED_MACHINE_LEG: M(SPREAD, 0.35, 0.8, { track: [AN(G.HIP, 0.1, "골반 위치", "등을 등받이에 붙이고 골반이 흔들리지 않게 하세요.")] }),

  // ---------- 가슴 / 등 ----------
  BENCH_PRESS: M(ELBOW, 80, 170, { track: [V(G.WRIST, "self", 0.15, "바 경로", "바가 어깨 위에서 수직에 가깝게 오르내리게 하세요.")] }),
  MACHINE_PRESS: M(ELBOW, 80, 170, { track: [AN(G.SHOULDER, 0.12, "등 위치", "등과 어깨를 등받이에 붙인 채 밀어 주세요.")] }),
  PUSH_UP: M(ELBOW, 170, 90, { track: [IN(G.HIP, G.SHOULDER, G.ANKLE, 0.1, "몸 일직선", BRACE)] }),
  INVERTED_ROW: M(ELBOW, 170, 80, { track: [IN(G.HIP, G.SHOULDER, G.ANKLE, 0.1, "몸 일직선", BRACE)] }),
  DIPS: M(ELBOW, 170, 90, { track: [V(G.SHOULDER, "self", 0.2, "몸 경로", "몸을 앞뒤로 흔들지 말고 수직으로 내려가세요.")] }),
  FLY: M(SHO, 20, 85, { track: [AN(G.HIP, 0.1, "몸 고정", "몸통을 고정하고 팔만 움직이세요.")] }),
  PULLOVER: M(SHO, 90, 150, { track: [AN(G.HIP, 0.12, "골반 위치", "엉덩이가 들리지 않게 고정하세요.")] }),
  PULL_VERTICAL: M(ELBOW, 170, 65, { frame: "view", track: [V(G.HIP, "self", 0.2, "몸 흔들림", "반동 없이 몸을 수직으로 끌어올리세요.")] }),
  BENT_ROW: M(ELBOW, 170, 100, { track: [AN(G.SHOULDER, 0.15, "상체 고정", "상체 각도를 고정하고 팔꿈치만 당기세요.")] }),
  SEATED_ROW: M(ELBOW, 170, 80, { track: [AN(G.SHOULDER, 0.15, "상체 고정", "상체를 앞뒤로 흔들지 말고 고정하세요.")] }),
  STRAIGHT_ARM: M(SHO, 100, 25, { track: [AN(G.HIP, 0.1, "골반 위치", "골반과 상체를 고정하고 팔만 움직이세요.")] }),
  BACK_EXTENSION: M(HIP, 100, 175, { track: [AN(G.KNEE, 0.12, "하체 고정", "다리를 패드에 고정하세요.")] }),

  // ---------- 어깨 ----------
  OVERHEAD_PRESS: M(ELBOW, 80, 170, { track: [AN(G.HIP, 0.1, "몸 고정", NO_SWING)] }),
  LATERAL_RAISE: M(SHO, 15, 88, { track: [AN(G.HIP, 0.08, "몸 고정", NO_SWING)] }),
  FRONT_RAISE: M(SHO, 10, 90, { track: [AN(G.SHOULDER, 0.1, "몸 고정", "반동으로 몸을 젖히지 말고 고정하세요.")] }),
  REAR_DELT: M(SHO, 15, 85, { track: [AN(G.HIP, 0.1, "몸 고정", "상체를 숙인 각도를 유지하세요.")] }),
  FACE_PULL: M(ELBOW, 170, 90, { track: [AN(G.HIP, 0.1, "몸 고정", NO_SWING)] }),
  UPRIGHT_ROW: M(ELBOW, 170, 60, { track: [V(G.WRIST, "hip", 0.12, "바 경로", "바를 몸 가까이 붙여 몸 중심선을 따라 올리세요.")] }),
  SHRUG: H(10, { track: [AN(G.HIP, 0.08, "몸 고정", "몸이 흔들리지 않게 서서 어깨만 올리세요.")] }),

  // ---------- 팔 ----------
  CURL: M(ELBOW, 170, 45, { track: [AN(G.ELBOW, 0.12, "팔꿈치 위치", "팔꿈치를 옆구리에 고정하고 전완만 움직이세요.")] }),
  WRIST_CURL: M(WR, 175, 140, { track: [AN(G.ELBOW, 0.1, "팔꿈치 위치", "전완을 허벅지에 고정하고 손목만 움직이세요.")] }),
  TRICEP_PUSHDOWN: M(ELBOW, 70, 170, { track: [AN(G.ELBOW, 0.12, "팔꿈치 위치", "팔꿈치를 옆구리에 고정하세요.")] }),
  OVERHEAD_EXTENSION: M(ELBOW, 60, 170, { track: [AN(G.ELBOW, 0.15, "팔꿈치 위치", "팔꿈치를 머리 옆에 고정하세요.")] }),
  SKULL_CRUSHER: M(ELBOW, 170, 80, { track: [AN(G.ELBOW, 0.12, "팔꿈치 위치", ELBOW_FIX)] }),
  KICKBACK_ARM: M(ELBOW, 90, 170, { track: [AN(G.ELBOW, 0.12, "팔꿈치 위치", "상완을 몸통 옆에 고정하고 전완만 뒤로 펴세요.")] }),

  // ---------- 코어 ----------
  PLANK: H(10, { track: [IN(G.HIP, G.SHOULDER, G.ANKLE, 0.08, "몸 일직선", BRACE)] }),
  HIGH_PLANK: H(10, { track: [IN(G.HIP, G.SHOULDER, G.ANKLE, 0.1, "몸 일직선", BRACE)] }),
  SIDE_PLANK: H(10, { track: [IN(G.HIP, G.SHOULDER, G.ANKLE, 0.1, "몸 일직선", "엉덩이를 들어 머리부터 발까지 일직선을 유지하세요.")] }),
  CRUNCH: M(HIP, 135, 110, { track: [AN(G.HIP, 0.1, "골반 위치", "허리와 골반을 바닥에 붙인 채 상체만 말아 올리세요.")] }),
  CABLE_CRUNCH: M(HIP, 150, 65, { track: [AN(G.HIP, 0.12, "골반 위치", "엉덩이를 고정하고 상체만 둥글게 말아 내리세요.")] }),
  LEG_RAISE: M(HIP, 175, 90, { track: [AN(G.SHOULDER, 0.1, "상체 고정", "상체를 바닥에 붙이고 다리만 움직이세요.")] }),
  HANGING_LEG_RAISE: M(HIP, 175, 90, { frame: "view", track: [AN(G.SHOULDER, 0.15, "몸 흔들림", "몸이 흔들리지 않게 반동 없이 다리를 올리세요.")] }),
  V_UP: M(HIP, 170, 65, { track: [AN(G.HIP, 0.12, "골반 위치", "엉덩이로 균형을 잡고 중심을 유지하세요.")] }),
  RUSSIAN_TWIST: H(10, { track: [AN(G.HIP, 0.1, "골반 고정", "골반을 고정하고 상체만 돌리세요.")] }),
  ROLLOUT: M(SHO, 80, 155, { track: [AN(G.KNEE, 0.1, "무릎 위치", "무릎을 고정하고 복근으로 버티며 굴리세요.")] }),
  DEAD_BUG: H(10, { track: [AN(G.HIP, 0.08, "허리 고정", "허리를 바닥에 붙인 채 팔다리만 움직이세요.")] }),
  BIRD_DOG: H(10, { track: [AN(G.HIP, 0.08, "골반 고정", "골반이 기울거나 흔들리지 않게 고정하세요.")] }),
  PALLOF: M(ELBOW, 70, 170, { track: [AN(G.HIP, 0.06, "몸 고정", "케이블에 끌려가지 않게 몸통을 고정하세요.")] }),
  HOLLOW: H(10, { track: [AN(G.HIP, 0.1, "허리 고정", "허리를 바닥에 붙이고 버티세요.")] }),

  // ---------- 전신 ----------
  OVERHEAD_LOCKOUT: M(SHO, 30, 160, { frame: "view", track: [V(G.WRIST, "hip", 0.15, "바 경로", "바가 몸 중심선 위로 곧게 올라가게 하세요.")] }),
  ONE_ARM_LOCKOUT: M(SHO, 20, 165, { best: true, frame: "view" }),
  FRONT_RACK: M(ELBOW, 170, 40, { track: [V(G.SHOULDER, "foot", 0.2, "바 경로", "바를 몸 가까이 붙여 수직으로 끌어올리세요.")] }),
  KB_SWING: M(SHO, 10, 90, { track: [AN(G.ANKLE, 0.1, "발 위치", "발을 바닥에 고정하고 엉덩이 힘으로 스윙하세요.")] }),
  FARMER: H(10, { frame: "view" }),
  SLED_PUSH: H(10, { frame: "view" }),
  BATTLE_ROPE: H(10, { track: [AN(G.HIP, 0.1, "하체 고정", "하프 스쿼트 자세를 유지하고 팔만 움직이세요.")] }),
  BOX_JUMP_LAND: M(KNEE, 170, 110, { frame: "view" }),
  ROWER: M(ELBOW, 170, 75, { frame: "view" }),
  BIKE: H(10, { track: [AN(G.HIP, 0.1, "엉덩이 위치", "안장에 엉덩이를 고정하고 상체를 흔들지 마세요.")] }),
};

export function motionOf(templateId) {
  const m = MOTIONS[templateId];
  if (!m) throw new Error(`동작 정의 없음: ${templateId}`);
  return m;
}

/** 상세 화면용 설명 */
export function describeMotion(m, reps) {
  let how;
  if (m.mode === "hold") how = `${m.seconds}초 버티기`;
  else if (m.signal.kind === "angle" || m.signal.kind === "tilt") how = `${reps}회 반복 (${m.signal.label} ${m.start}° ↔ ${m.key}°)`;
  else how = `${reps}회 반복 (${m.signal.label} 변화로 횟수 세기)`;
  const lines = m.track.map((t) => `${t.label}: ${t.advice}`);
  const frame = m.frame === "box" ? "처음 선 자리(위치 테두리)를 벗어나지 않기" : "몸 전체가 화면 안에 있기";
  return { how, lines, frame };
}
