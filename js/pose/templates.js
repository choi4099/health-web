// 동작 패턴별 기준 자세 + 평가 규칙 (안드로이드 PoseTemplates.kt 이식)
//
// 기준 각도 조정: 아래 목록에서 knee(목표, 허용오차, "부족할 때 조언", "과할 때 조언") 등의 숫자를 고치면 됩니다.
// 기준 자세 그림: Ref.side({...}) / Ref.front({...}) 의 마디 방향 각도 (0°=위, 90°=앞, 180°=아래)
import { BodyPart, CameraView, G, P } from "./model.js";
import { Rule, SideMode } from "./scorer.js";

/**
 * 기준 자세 생성기.
 * 각 마디의 '절대 방향'을 각도로 받아 관절 좌표를 만든다.
 * 0° = 위, 90° = 앞(화면 오른쪽), 180° = 아래, 270° = 뒤(화면 왼쪽)
 * 정규화 좌표: 골반 중심 (0,0), 몸통 길이 1, y 는 아래가 +
 */
export const Ref = (() => {
  const TORSO = 1.0;
  const UPPER_ARM = 0.55;
  const FOREARM = 0.5;
  const THIGH = 0.9;
  const SHIN = 0.85;

  const dir = (deg, sign = 1) => {
    const r = (deg * Math.PI) / 180;
    return [sign * Math.sin(r), -Math.cos(r)];
  };
  const go = (p, deg, len, sign = 1) => {
    const [dx, dy] = dir(deg, sign);
    return P(p.x + dx * len, p.y + dy * len);
  };

  /** 옆면 기준 자세 (사람이 화면 오른쪽을 바라봄). '2' 값은 반대쪽 팔·다리 */
  function side({
    torso, ua, fa, th, sh,
    ua2 = ua, fa2 = fa, th2 = th, sh2 = sh,
    foot = 90, foot2 = foot,
    hand = null,
  }) {
    const hip = P(0, 0);
    const sho = go(hip, torso, TORSO);
    const m = {};
    m.NOSE = go(go(sho, torso, 0.32), torso + 90, 0.12);
    const arm = (s, e, w, i, a, f) => {
      m[s] = sho;
      const el = go(sho, a, UPPER_ARM); m[e] = el;
      const wr = go(el, f, FOREARM); m[w] = wr;
      m[i] = go(wr, hand ?? f, 0.12);
    };
    const leg = (h, k, an, fo, t, s, ft) => {
      m[h] = hip;
      const kn = go(hip, t, THIGH); m[k] = kn;
      const ak = go(kn, s, SHIN); m[an] = ak;
      m[fo] = go(ak, ft, 0.25);
    };
    arm("L_SHOULDER", "L_ELBOW", "L_WRIST", "L_INDEX", ua, fa);
    arm("R_SHOULDER", "R_ELBOW", "R_WRIST", "R_INDEX", ua2, fa2);
    leg("L_HIP", "L_KNEE", "L_ANKLE", "L_FOOT", th, sh, foot);
    leg("R_HIP", "R_KNEE", "R_ANKLE", "R_FOOT", th2, sh2, foot2);
    return m;
  }

  /**
   * 정면/뒷면 기준 자세. 팔·다리 각도는 '바깥쪽 = 90°' 기준 (양쪽 동일 규칙)
   * 사람의 왼쪽이 화면 +x 쪽.
   */
  function front({
    torso = 0,
    lua = 180, lfa = 180, rua = lua, rfa = lfa,
    lth = 180, lsh = 180, rth = lth, rsh = lsh,
  } = {}) {
    const [px, py] = dir(torso + 90);
    const hipC = P(0, 0);
    const shoC = go(hipC, torso, TORSO);
    const m = {};
    m.NOSE = go(shoC, torso, 0.35);
    const limbs = (sign, s, e, w, i, h, k, a, f, ua, fa, th, sh) => {
      const sho = P(shoC.x + sign * px * 0.4, shoC.y + sign * py * 0.4); m[s] = sho;
      const el = go(sho, ua, UPPER_ARM, sign); m[e] = el;
      const wr = go(el, fa, FOREARM, sign); m[w] = wr;
      m[i] = go(wr, fa, 0.12, sign);
      const hp = P(hipC.x + sign * px * 0.22, hipC.y + sign * py * 0.22); m[h] = hp;
      const kn = go(hp, th, THIGH, sign); m[k] = kn;
      const an = go(kn, sh, SHIN, sign); m[a] = an;
      m[f] = P(an.x + sign * 0.08, an.y + 0.06);
    };
    limbs(1, "L_SHOULDER", "L_ELBOW", "L_WRIST", "L_INDEX", "L_HIP", "L_KNEE", "L_ANKLE", "L_FOOT", lua, lfa, lth, lsh);
    limbs(-1, "R_SHOULDER", "R_ELBOW", "R_WRIST", "R_INDEX", "R_HIP", "R_KNEE", "R_ANKLE", "R_FOOT", rua, rfa, rth, rsh);
    return m;
  }

  return { side, front };
})();

const A = SideMode.AUTO;
const BOTH = SideMode.BOTH;
const EACH = SideMode.EACH;
const BEST = SideMode.BEST;

// ---- 공통 규칙 헬퍼 ----
const knee = (t, tol, low, high, m = A) =>
  Rule.Angle(BodyPart.LEG, "무릎 각도", G.HIP, G.KNEE, G.ANKLE, t, tol, low, high, m);
const ankle = (t, tol, low, high) =>
  Rule.Angle(BodyPart.LEG, "발목 각도", G.KNEE, G.ANKLE, G.FOOT, t, tol, low, high);
const hip = (t, tol, low, high, m = A) =>
  Rule.Angle(BodyPart.BODY, "고관절 각도", G.SHOULDER, G.HIP, G.KNEE, t, tol, low, high, m);
const line = (low, { t = 177, tol = 8, m = A } = {}) =>
  Rule.Angle(BodyPart.BODY, "몸 일직선", G.SHOULDER, G.HIP, G.ANKLE, t, tol, low, "", m);
const torso = (t, tol, low, high) =>
  Rule.Tilt(BodyPart.BODY, "상체 기울기", G.HIP, G.SHOULDER, t, tol, low, high);
const elbow = (t, tol, low, high, m = A) =>
  Rule.Angle(BodyPart.ARM, "팔꿈치 각도", G.SHOULDER, G.ELBOW, G.WRIST, t, tol, low, high, m);
const shoulder = (t, tol, low, high, m = A) =>
  Rule.Angle(BodyPart.ARM, "어깨 각도", G.HIP, G.SHOULDER, G.ELBOW, t, tol, low, high, m);
const wrist = (t = 168, tol = 15) =>
  Rule.Angle(BodyPart.HAND, "손목 정렬", G.ELBOW, G.WRIST, G.INDEX, t, tol,
    "손목이 꺾였어요. 손등과 전완이 일직선이 되도록 손목을 세우세요.", "");
const forearm = (t, tol, low, high) =>
  Rule.Tilt(BodyPart.HAND, "손 위치", G.ELBOW, G.WRIST, t, tol, low, high);
const handUnderShoulder = (adv, tol = 15) =>
  Rule.Tilt(BodyPart.HAND, "손 위치", G.SHOULDER, G.WRIST, 180, tol, adv, adv);
const sym = (part, label, a, b, c, tol, adv) => Rule.Symmetry(part, label, a, b, c, tol, adv);
const symArm = (adv = "양팔 높이와 속도를 똑같이 맞추세요.") =>
  sym(BodyPart.ARM, "양팔 균형", G.HIP, G.SHOULDER, G.ELBOW, 12, adv);
const symElbow = (adv = "양쪽 팔꿈치를 같은 각도로 움직이세요.") =>
  sym(BodyPart.ARM, "양팔 균형", G.SHOULDER, G.ELBOW, G.WRIST, 12, adv);

const TOO_UPRIGHT = "엉덩이를 뒤로 빼면서 상체를 조금 더 숙이세요.";
const TOO_LEAN = "상체가 너무 숙여졌어요. 가슴을 펴고 시선을 정면으로 두세요.";
const NO_SWING = "반동으로 몸을 흔들지 말고 상체를 고정하세요.";
const BRACE = "복부와 엉덩이에 힘을 주어 머리-골반-발목이 일직선이 되게 하세요.";

const listOf = (...items) => items;
/** id, 촬영 방향, 평가하는 순간, 기준 자세, 규칙 목록 */
const PoseTemplate = (id, view, keyPosition, reference, rules) => ({ id, view, keyPosition, reference, rules });

const list = listOf(
    // ======================= 하체 =======================
    PoseTemplate("SQUAT", CameraView.SIDE, "가장 깊이 앉은 자세",
        Ref.side({torso: 40, ua: 215, fa: 350, th: 100, sh: 200}),
        listOf(
            knee(85, 15, "너무 깊게 앉았어요. 허벅지가 바닥과 평행한 지점에서 멈추세요.", "더 깊이 앉으세요. 허벅지가 바닥과 평행해질 때까지 내려가세요."),
            hip(70, 15, TOO_LEAN, "엉덩이를 뒤로 더 빼며 앉으세요."),
            torso(40, 15, TOO_UPRIGHT, TOO_LEAN),
            ankle(75, 20, "무릎이 발끝보다 과하게 나갔어요. 체중을 발 중앙에 두세요.", "발목이 굳어 있어요. 무릎을 발끝 방향으로 조금 더 보내세요.")
        )),
    PoseTemplate("FRONT_SQUAT", CameraView.SIDE, "가장 깊이 앉은 자세",
        Ref.side({torso: 20, ua: 90, fa: 315, th: 100, sh: 210}),
        listOf(
            knee(80, 15, "너무 깊게 앉았어요.", "더 깊이 앉으세요. 엉덩이가 무릎 높이까지 내려가게 하세요."),
            hip(80, 15, TOO_LEAN, "엉덩이를 수직으로 더 내리세요."),
            torso(20, 12, "상체가 너무 뒤로 서 있어요. 무게중심을 발 중앙에 두세요.", "상체를 더 세우세요. 바(덤벨)가 앞으로 쏠려요."),
            shoulder(100, 20, "팔꿈치를 너무 높이 들었어요. 편하게 가슴 앞에 고정하세요.", "팔꿈치가 처졌어요. 팔꿈치를 앞으로 높이 들어 가슴을 세우세요.")
        )),
    PoseTemplate("LUNGE", CameraView.SIDE, "가장 낮게 내려간 자세",
        Ref.side({torso: 5, ua: 180, fa: 180, th: 90, sh: 180, th2: 200, sh2: 290}),
        listOf(
            knee(90, 15, "무릎을 너무 많이 굽혔어요. 90° 근처에서 멈추세요.", "더 깊이 내려가 양쪽 무릎이 90°가 되게 하세요.", EACH),
            torso(5, 10, "", "상체를 곧게 세우세요. 앞으로 숙이면 허리에 부담이 가요.")
        )),
    PoseTemplate("HINGE", CameraView.SIDE, "가장 깊이 숙인 자세",
        Ref.side({torso: 75, ua: 180, fa: 180, th: 165, sh: 180}),
        listOf(
            knee(160, 10, "무릎을 너무 굽혔어요. 살짝만 굽힌 상태를 유지하세요.", "무릎을 완전히 잠그지 말고 살짝 굽히세요."),
            hip(90, 15, "너무 깊이 숙였어요. 햄스트링이 당기는 지점에서 멈추세요.", "엉덩이를 뒤로 더 빼면서 숙이세요."),
            torso(70, 15, "상체를 더 숙이세요. 등은 곧게 유지합니다.", "너무 숙였어요. 허리가 말리기 전에 멈추세요."),
            elbow(172, 8, "팔을 곧게 펴고 바를 다리에 붙여 내리세요.", ""),
            handUnderShoulder("바(덤벨)가 어깨 바로 아래로 지나가도록 몸에 붙이세요.")
        )),
    PoseTemplate("DEADLIFT", CameraView.SIDE, "바를 들기 직전 시작 자세",
        Ref.side({torso: 60, ua: 180, fa: 180, th: 120, sh: 200}),
        listOf(
            knee(110, 15, "엉덩이가 너무 낮아요. 스쿼트처럼 앉지 마세요.", "무릎을 조금 더 굽혀 정강이를 바에 붙이세요."),
            hip(65, 15, "상체가 너무 숙여졌어요. 가슴을 들고 등을 펴세요.", "엉덩이를 조금 더 뒤로 빼세요."),
            torso(55, 15, "엉덩이가 너무 낮아 상체가 서 있어요.", "엉덩이가 너무 높아요. 등이 말리지 않게 가슴을 드세요."),
            elbow(172, 8, "팔꿈치를 굽히지 말고 팔로 당기지 마세요.", ""),
            handUnderShoulder("바가 어깨 바로 아래, 발 중앙 위에 오도록 맞추세요.")
        )),
    PoseTemplate("SUMO_DEADLIFT", CameraView.SIDE, "바를 들기 직전 시작 자세",
        Ref.side({torso: 40, ua: 180, fa: 180, th: 115, sh: 190}),
        listOf(
            knee(110, 15, "너무 낮게 앉았어요.", "무릎을 바깥으로 밀며 더 굽히세요."),
            hip(80, 15, "상체가 숙여졌어요. 가슴을 드세요.", "엉덩이를 조금 더 뒤로 빼세요."),
            torso(40, 15, "", "상체를 더 세우세요. 스모는 등이 더 서 있어야 해요."),
            elbow(172, 8, "팔을 곧게 펴세요.", ""),
            handUnderShoulder("바가 어깨 바로 아래에 오게 하세요.")
        )),
    PoseTemplate("HIP_THRUST", CameraView.SIDE, "엉덩이를 끝까지 올린 자세",
        Ref.side({torso: 270, ua: 200, fa: 90, th: 90, sh: 180}),
        listOf(
            hip(175, 10, "엉덩이를 끝까지 들어 몸통과 허벅지가 일직선이 되게 하세요.", ""),
            knee(90, 12, "발을 몸에서 조금 더 멀리 두세요.", "발을 엉덩이 쪽으로 당기세요. 정강이가 수직이 되게 합니다.")
        )),
    PoseTemplate("GLUTE_KICKBACK", CameraView.SIDE, "다리를 뒤로 끝까지 찬 자세",
        Ref.side({torso: 30, ua: 120, fa: 100, th: 180, sh: 180, th2: 220, sh2: 210}),
        listOf(
            hip(165, 12, "다리를 뒤로 더 차 올리세요.", "허리가 꺾일 만큼 과하게 차지 마세요.", BEST),
            torso(30, 15, "상체를 조금 숙여 고정하세요.", "상체를 너무 숙였어요.")
        )),
    PoseTemplate("LEG_PRESS", CameraView.SIDE, "발판을 가장 깊이 내린 자세",
        Ref.side({torso: 315, ua: 180, fa: 120, th: 45, sh: 135}),
        listOf(
            knee(90, 15, "너무 깊이 내렸어요. 엉덩이가 들리기 전에 멈추세요.", "발판을 더 깊이 내려 무릎을 90°까지 굽히세요."),
            hip(90, 20, "엉덩이가 패드에서 떨어질 수 있어요. 가동범위를 줄이세요.", "조금 더 깊이 내리세요.")
        )),
    PoseTemplate("LEG_EXTENSION", CameraView.SIDE, "다리를 끝까지 편 자세",
        Ref.side({torso: 350, ua: 170, fa: 150, th: 90, sh: 90}),
        listOf(
            knee(172, 8, "다리를 끝까지 펴서 허벅지 앞쪽을 수축하세요.", ""),
            hip(95, 20, "", "엉덩이를 시트 안쪽까지 붙이세요.")
        )),
    PoseTemplate("LYING_LEG_CURL", CameraView.SIDE, "발꿈치를 끝까지 당긴 자세",
        Ref.side({torso: 270, ua: 180, fa: 270, th: 90, sh: 330}),
        listOf(
            knee(60, 15, "", "발꿈치를 엉덩이 쪽으로 더 당기세요."),
            hip(175, 10, "엉덩이가 들렸어요. 골반을 패드에 붙이세요.", "")
        )),
    PoseTemplate("SEATED_LEG_CURL", CameraView.SIDE, "다리를 끝까지 굽힌 자세",
        Ref.side({torso: 0, ua: 180, fa: 150, th: 90, sh: 210}),
        listOf(
            knee(70, 15, "", "다리를 더 깊이 굽혀 햄스트링을 수축하세요."),
            torso(0, 12, "", "등을 등받이에 붙이고 상체를 세우세요.")
        )),
    PoseTemplate("NORDIC", CameraView.SIDE, "몸을 앞으로 기울인 자세",
        Ref.side({torso: 30, ua: 150, fa: 150, th: 210, sh: 270}),
        listOf(
            hip(172, 10, "엉덩이를 접지 말고 무릎부터 어깨까지 일직선을 유지하세요.", ""),
            knee(120, 25, "너무 깊어요. 버틸 수 있는 범위까지만 내려가세요.", "천천히 더 내려가며 햄스트링으로 버티세요.")
        )),
    PoseTemplate("SISSY", CameraView.SIDE, "가장 낮게 내려간 자세",
        Ref.side({torso: 330, ua: 90, fa: 90, th: 150, sh: 260}),
        listOf(
            knee(75, 15, "너무 깊어요. 무릎 부담을 줄이세요.", "무릎을 앞으로 더 보내며 내려가세요."),
            hip(170, 12, "엉덩이를 빼지 말고 무릎-골반-어깨를 일직선으로 유지하세요.", "")
        )),
    PoseTemplate("STEP_UP", CameraView.SIDE, "박스 위에 완전히 선 자세",
        Ref.side({torso: 5, ua: 180, fa: 180, th: 180, sh: 180, th2: 110, sh2: 180}),
        listOf(
            knee(172, 8, "디딘 다리로 끝까지 일어서세요.", "", BEST),
            torso(5, 10, "", "상체를 숙이지 말고 다리 힘으로 올라가세요.")
        )),
    PoseTemplate("CALF_RAISE", CameraView.SIDE, "발뒤꿈치를 가장 높이 든 자세",
        Ref.side({torso: 0, ua: 180, fa: 180, th: 180, sh: 180, foot: 140}),
        listOf(
            ankle(140, 12, "발뒤꿈치를 최대한 높이 들어 올리세요.", ""),
            knee(172, 8, "무릎을 펴고 종아리로만 올리세요.", ""),
            torso(0, 8, "", "몸을 앞으로 기울이지 말고 수직으로 올라가세요.")
        )),
    PoseTemplate("SEATED_CALF", CameraView.SIDE, "발뒤꿈치를 가장 높이 든 자세",
        Ref.side({torso: 0, ua: 160, fa: 120, th: 90, sh: 180, foot: 140}),
        listOf(
            ankle(140, 12, "발뒤꿈치를 끝까지 들어 올리세요.", ""),
            knee(90, 15, "무릎 각도를 90°로 맞춰 앉으세요.", "무릎 각도를 90°로 맞춰 앉으세요.")
        )),
    PoseTemplate("SEATED_MACHINE_LEG", CameraView.FRONT, "다리를 끝까지 벌리거나 모은 자세",
        Ref.front({lua: 175, lfa: 160, lth: 160, lsh: 180}),
        listOf(
            torso(0, 10, "", "등을 등받이에 붙이고 상체가 한쪽으로 기울지 않게 하세요."),
            sym(BodyPart.LEG, "양다리 균형", G.HIP, G.KNEE, G.ANKLE, 15, "양다리를 같은 속도와 범위로 움직이세요.")
        )),

    // ======================= 가슴 / 등 =======================
    PoseTemplate("BENCH_PRESS", CameraView.SIDE, "팔을 끝까지 편 자세 (락아웃)",
        Ref.side({torso: 270, ua: 0, fa: 0, th: 90, sh: 180}),
        listOf(
            elbow(170, 10, "팔을 끝까지 펴서 마무리하세요.", ""),
            shoulder(88, 15, "바가 배 쪽으로 내려가 있어요. 어깨 바로 위로 미세요.", "바가 얼굴 쪽으로 넘어갔어요. 어깨 바로 위에서 멈추세요."),
            forearm(0, 12, "", "손목이 팔꿈치 바로 위에 오도록 그립 위치를 맞추세요."),
            wrist()
        )),
    PoseTemplate("MACHINE_PRESS", CameraView.SIDE, "팔을 끝까지 민 자세",
        Ref.side({torso: 0, ua: 90, fa: 90, th: 90, sh: 180}),
        listOf(
            elbow(170, 10, "팔을 끝까지 미세요(팔꿈치는 잠그지 않을 정도).", ""),
            shoulder(85, 15, "시트 높이를 낮춰 손잡이가 가슴 높이에 오게 하세요.", "시트 높이를 높여 손잡이가 가슴 높이에 오게 하세요."),
            torso(0, 10, "", "등을 등받이에 붙이세요."),
            wrist()
        )),
    PoseTemplate("PUSH_UP", CameraView.SIDE, "가장 낮게 내려간 자세",
        Ref.side({torso: 270, ua: 120, fa: 205, th: 90, sh: 90}),
        listOf(
            elbow(90, 15, "너무 깊어요. 가슴이 바닥 바로 위에서 멈추세요.", "가슴이 바닥 가까이 오도록 더 내려가세요."),
            line(BRACE),
            shoulder(40, 15, "팔꿈치를 너무 붙였어요. 몸과 45° 정도로 벌리세요.", "팔꿈치가 너무 벌어졌어요. 몸과 45° 정도로 붙이세요."),
            handUnderShoulder("손을 어깨 바로 아래(살짝 바깥)에 두세요.", 25)
        )),
    PoseTemplate("INVERTED_ROW", CameraView.SIDE, "가슴을 바에 붙인 자세",
        Ref.side({torso: 270, ua: 120, fa: 20, th: 90, sh: 90}),
        listOf(
            line(BRACE),
            elbow(80, 20, "", "가슴이 바에 닿을 때까지 더 당기세요."),
            wrist()
        )),
    PoseTemplate("DIPS", CameraView.SIDE, "가장 낮게 내려간 자세",
        Ref.side({torso: 20, ua: 210, fa: 120, th: 175, sh: 200}),
        listOf(
            elbow(90, 15, "너무 깊어요. 어깨 부담을 줄이려면 90°에서 멈추세요.", "팔꿈치가 90°가 될 때까지 더 내려가세요."),
            torso(20, 12, "상체를 살짝 앞으로 기울이면 가슴 자극이 커져요.", "상체를 너무 숙였어요."),
            wrist()
        )),
    PoseTemplate("FLY", CameraView.FRONT, "팔을 가장 넓게 벌린 자세",
        Ref.front({lua: 105, lfa: 85}),
        listOf(
            shoulder(85, 15, "팔을 어깨 높이까지 벌리세요.", "팔이 어깨보다 높아요. 가슴 높이로 낮추세요.", BOTH),
            elbow(160, 12, "팔꿈치를 너무 굽혔어요. 살짝만 굽히세요.", "팔꿈치를 완전히 펴지 말고 살짝 굽혀 관절을 보호하세요.", BOTH),
            symArm(),
            torso(0, 10, "", "몸이 한쪽으로 기울었어요.")
        )),
    PoseTemplate("PULLOVER", CameraView.SIDE, "팔을 머리 뒤로 가장 멀리 넘긴 자세",
        Ref.side({torso: 270, ua: 300, fa: 290, th: 90, sh: 180}),
        listOf(
            shoulder(150, 15, "팔을 머리 뒤로 더 넘겨 늘려 주세요.", "너무 넘겼어요. 허리가 뜨지 않는 범위에서 멈추세요."),
            elbow(160, 12, "팔꿈치를 너무 굽혔어요.", "팔꿈치를 살짝 굽힌 상태로 고정하세요.")
        )),
    PoseTemplate("PULL_VERTICAL", CameraView.BACK, "끝까지 당긴 자세",
        Ref.front({lua: 140, lfa: 15}),
        listOf(
            elbow(65, 20, "", "더 당기세요. 바가 턱(쇄골) 높이까지 오게 합니다.", BOTH),
            shoulder(50, 20, "", "팔꿈치를 옆구리 쪽으로 끌어내리세요.", BOTH),
            symElbow(),
            forearm(0, 15, "", "손이 팔꿈치 바로 위에 오도록 그립 너비를 조정하세요."),
            torso(0, 12, "", NO_SWING)
        )),
    PoseTemplate("BENT_ROW", CameraView.SIDE, "끝까지 당긴 자세",
        Ref.side({torso: 50, ua: 250, fa: 180, th: 165, sh: 190}),
        listOf(
            torso(50, 15, "상체를 조금 더 숙이세요(45° 내외).", "상체를 조금 세우세요. 허리 부담이 커요."),
            knee(155, 15, "무릎을 너무 굽혔어요.", "무릎을 살짝 굽혀 허리를 보호하세요."),
            elbow(100, 20, "", "팔꿈치를 몸 뒤로 끝까지 당기세요."),
            forearm(180, 20, "전완이 바닥과 수직이 되게 당기세요.", "전완이 바닥과 수직이 되게 당기세요.")
        )),
    PoseTemplate("SEATED_ROW", CameraView.SIDE, "끝까지 당긴 자세",
        Ref.side({torso: 0, ua: 195, fa: 90, th: 80, sh: 100}),
        listOf(
            torso(5, 12, "", NO_SWING),
            elbow(80, 20, "", "손잡이를 배꼽 쪽으로 더 당기고 견갑을 모으세요."),
            knee(160, 15, "무릎을 너무 굽혔어요.", "무릎을 살짝 굽히세요."),
            wrist()
        )),
    PoseTemplate("STRAIGHT_ARM", CameraView.SIDE, "바를 허벅지까지 내린 자세",
        Ref.side({torso: 20, ua: 175, fa: 160, th: 180, sh: 180}),
        listOf(
            elbow(165, 12, "팔꿈치를 굽히지 말고 각도를 고정하세요.", ""),
            shoulder(25, 15, "", "바를 허벅지까지 끝까지 끌어내리세요."),
            torso(20, 12, "상체를 살짝 숙이세요.", "상체를 너무 숙였어요.")
        )),
    PoseTemplate("BACK_EXTENSION", CameraView.SIDE, "상체를 끝까지 올린 자세",
        Ref.side({torso: 45, ua: 180, fa: 60, th: 225, sh: 225}),
        listOf(
            hip(175, 10, "상체를 다리와 일직선이 될 때까지 올리세요.", "")
        )),

    // ======================= 어깨 =======================
    PoseTemplate("OVERHEAD_PRESS", CameraView.FRONT, "머리 위로 끝까지 민 자세",
        Ref.front({lua: 10, lfa: 5}),
        listOf(
            elbow(170, 10, "팔을 머리 위로 끝까지 펴세요.", "", BOTH),
            shoulder(168, 12, "팔이 앞으로 기울었어요. 머리 바로 위로 미세요.", "", BOTH),
            symElbow(),
            forearm(0, 12, "", "손목이 팔꿈치 바로 위에 오게 하세요."),
            torso(0, 8, "", "몸이 한쪽으로 기울었어요. 복부에 힘을 주세요."),
            wrist()
        )),
    PoseTemplate("LATERAL_RAISE", CameraView.FRONT, "팔을 가장 높이 든 자세",
        Ref.front({lua: 102, lfa: 92}),
        listOf(
            shoulder(88, 12, "팔을 어깨 높이까지 올리세요.", "어깨보다 높이 들면 승모근이 개입해요. 어깨 높이에서 멈추세요.", BOTH),
            elbow(165, 12, "팔꿈치를 너무 굽혔어요.", "", BOTH),
            symArm(),
            torso(0, 8, "", NO_SWING)
        )),
    PoseTemplate("FRONT_RAISE", CameraView.SIDE, "팔을 가장 높이 든 자세",
        Ref.side({torso: 0, ua: 90, fa: 90, th: 180, sh: 180}),
        listOf(
            shoulder(90, 12, "팔을 어깨 높이까지 올리세요.", "어깨 높이에서 멈추세요."),
            elbow(170, 10, "팔을 곧게 펴세요.", ""),
            torso(0, 8, "", "반동으로 몸을 뒤로 젖히지 마세요.")
        )),
    PoseTemplate("REAR_DELT", CameraView.BACK, "팔을 가장 넓게 벌린 자세",
        Ref.front({lua: 95, lfa: 90}),
        listOf(
            shoulder(85, 15, "팔을 옆으로 더 벌려 어깨 높이까지 올리세요.", "너무 높이 들었어요.", BOTH),
            elbow(160, 15, "팔꿈치를 너무 굽혔어요.", "", BOTH),
            symArm()
        )),
    PoseTemplate("FACE_PULL", CameraView.FRONT, "끝까지 당긴 자세",
        Ref.front({lua: 90, lfa: 10}),
        listOf(
            shoulder(90, 15, "팔꿈치를 어깨 높이까지 올리세요.", "팔꿈치가 너무 높아요.", BOTH),
            elbow(90, 20, "", "로프를 얼굴 쪽으로 더 당기세요.", BOTH),
            forearm(0, 20, "", "손이 팔꿈치보다 위에 오도록 어깨를 바깥으로 돌리세요."),
            symArm()
        )),
    PoseTemplate("UPRIGHT_ROW", CameraView.FRONT, "바를 가장 높이 당긴 자세",
        Ref.front({lua: 110, lfa: 230}),
        listOf(
            shoulder(80, 12, "팔꿈치를 어깨 높이 가까이 올리세요.", "어깨보다 높이 올리면 어깨 충돌 위험이 있어요.", BOTH),
            elbow(60, 20, "", "바를 가슴 위쪽까지 더 당기세요.", BOTH),
            symArm()
        )),
    PoseTemplate("SHRUG", CameraView.FRONT, "어깨를 가장 높이 올린 자세",
        Ref.front({}),
        listOf(
            elbow(172, 8, "팔은 편 채로 어깨만 으쓱 올리세요.", "", BOTH),
            torso(0, 6, "", "몸이 한쪽으로 기울었어요."),
            symArm("양쪽 어깨를 같은 높이로 올리세요.")
        )),

    // ======================= 팔 =======================
    PoseTemplate("CURL", CameraView.SIDE, "끝까지 말아 올린 자세",
        Ref.side({torso: 0, ua: 175, fa: 30, th: 180, sh: 180}),
        listOf(
            elbow(45, 15, "", "끝까지 말아 올려 이두근을 수축하세요."),
            shoulder(15, 12, "", "팔꿈치가 앞으로 나왔어요. 옆구리에 고정하세요."),
            torso(0, 8, "", NO_SWING),
            wrist()
        )),
    PoseTemplate("WRIST_CURL", CameraView.SIDE, "손목을 끝까지 말아 올린 자세",
        Ref.side({torso: 10, ua: 160, fa: 90, th: 90, sh: 180, hand: 50}),
        listOf(
            Rule.Angle(BodyPart.HAND, "손목 굽힘", G.ELBOW, G.WRIST, G.INDEX, 140, 25,
                "손목을 너무 꺾었어요.", "손목을 끝까지 말아 올리세요."),
            elbow(100, 20, "전완을 허벅지 위에 편하게 올리세요.", "전완을 허벅지 위에 편하게 올리세요.")
        )),
    PoseTemplate("TRICEP_PUSHDOWN", CameraView.SIDE, "팔을 끝까지 편 자세",
        Ref.side({torso: 10, ua: 175, fa: 180, th: 180, sh: 180}),
        listOf(
            elbow(170, 10, "팔을 끝까지 펴서 삼두를 수축하세요.", ""),
            shoulder(15, 12, "", "팔꿈치를 옆구리에 고정하세요."),
            torso(10, 12, "", "상체를 너무 숙이면 체중으로 누르게 돼요."),
            wrist()
        )),
    PoseTemplate("OVERHEAD_EXTENSION", CameraView.SIDE, "팔을 머리 위로 편 자세",
        Ref.side({torso: 0, ua: 10, fa: 5, th: 180, sh: 180}),
        listOf(
            elbow(170, 10, "팔을 머리 위로 끝까지 펴세요.", ""),
            shoulder(165, 15, "팔꿈치가 앞으로 벌어졌어요. 머리 옆에 고정하세요.", ""),
            torso(0, 10, "", "허리가 젖혀졌어요. 복부에 힘을 주세요.")
        )),
    PoseTemplate("SKULL_CRUSHER", CameraView.SIDE, "가장 낮게 내린 자세",
        Ref.side({torso: 270, ua: 340, fa: 250, th: 90, sh: 180}),
        listOf(
            elbow(80, 20, "너무 깊어요.", "이마 근처까지 더 내리세요."),
            shoulder(105, 15, "상완을 수직보다 살짝 머리 쪽으로 기울여 고정하세요.", "팔꿈치가 머리 쪽으로 너무 넘어갔어요.")
        )),
    PoseTemplate("KICKBACK_ARM", CameraView.SIDE, "팔을 뒤로 끝까지 편 자세",
        Ref.side({torso: 70, ua: 250, fa: 250, th: 150, sh: 190}),
        listOf(
            elbow(170, 10, "팔을 뒤로 끝까지 펴세요.", ""),
            shoulder(10, 15, "", "상완을 몸통과 평행하게 고정하세요."),
            torso(70, 15, "상체를 더 숙여 바닥과 거의 평행하게 하세요.", "")
        )),

    // ======================= 코어 =======================
    PoseTemplate("PLANK", CameraView.SIDE, "버티는 자세",
        Ref.side({torso: 270, ua: 180, fa: 270, th: 90, sh: 90}),
        listOf(
            line(BRACE),
            hip(175, 8, "엉덩이가 들렸어요. 골반을 내려 일직선을 만드세요.", ""),
            elbow(90, 12, "팔꿈치를 어깨 바로 아래에 두세요.", "팔꿈치를 어깨 바로 아래에 두세요."),
            shoulder(90, 12, "어깨가 팔꿈치보다 뒤에 있어요.", "어깨가 팔꿈치보다 앞으로 나갔어요.")
        )),
    PoseTemplate("HIGH_PLANK", CameraView.SIDE, "팔을 편 플랭크 자세",
        Ref.side({torso: 270, ua: 180, fa: 180, th: 90, sh: 90, th2: 130, sh2: 220}),
        listOf(
            line(BRACE, {m: BEST, tol: 10}),
            elbow(170, 10, "팔을 곧게 펴세요.", ""),
            shoulder(85, 15, "어깨를 손목 바로 위로 옮기세요.", "어깨를 손목 바로 위로 옮기세요.")
        )),
    PoseTemplate("SIDE_PLANK", CameraView.FRONT, "옆으로 버티는 자세",
        Ref.front({torso: 290, lua: 180, lfa: 200, rua: 160, rfa: 160, lth: 110, lsh: 110, rth: 250, rsh: 250}),
        listOf(
            line("골반이 처졌어요. 엉덩이를 들어 머리부터 발까지 일직선을 만드세요.", {m: BEST}),
            hip(175, 8, "골반을 앞으로 밀어 몸이 접히지 않게 하세요.", "", BEST)
        )),
    PoseTemplate("CRUNCH", CameraView.SIDE, "상체를 가장 높이 말아 올린 자세",
        Ref.side({torso: 300, ua: 330, fa: 200, th: 45, sh: 135}),
        listOf(
            hip(110, 15, "상체를 너무 올렸어요. 복근 긴장이 풀려요.", "어깨를 바닥에서 더 말아 올리세요."),
            knee(90, 15, "무릎을 90°로 세우세요.", "무릎을 90°로 세우세요.")
        )),
    PoseTemplate("CABLE_CRUNCH", CameraView.SIDE, "몸을 가장 깊이 말아 내린 자세",
        Ref.side({torso: 120, ua: 140, fa: 20, th: 180, sh: 270}),
        listOf(
            hip(65, 15, "너무 깊어요.", "골반은 고정하고 상체를 더 둥글게 말아 내리세요."),
            knee(90, 15, "무릎을 90°로 꿇고 엉덩이를 고정하세요.", "무릎을 90°로 꿇고 엉덩이를 고정하세요.")
        )),
    PoseTemplate("LEG_RAISE", CameraView.SIDE, "다리를 가장 높이 든 자세",
        Ref.side({torso: 270, ua: 90, fa: 90, th: 0, sh: 0}),
        listOf(
            hip(90, 15, "너무 넘겼어요. 수직에서 멈추세요.", "다리를 수직까지 더 들어 올리세요."),
            knee(170, 10, "무릎을 펴세요.", "")
        )),
    PoseTemplate("HANGING_LEG_RAISE", CameraView.SIDE, "다리를 가장 높이 든 자세",
        Ref.side({torso: 0, ua: 0, fa: 0, th: 90, sh: 90}),
        listOf(
            hip(90, 15, "", "다리를 수평 이상으로 들어 올리세요."),
            knee(165, 15, "무릎을 펴세요(어려우면 굽혀도 됩니다).", ""),
            elbow(170, 10, "팔을 곧게 펴고 매달리세요.", ""),
            torso(0, 12, "", "몸이 흔들려요. 반동 없이 천천히 올리세요.")
        )),
    PoseTemplate("V_UP", CameraView.SIDE, "몸을 V자로 접은 자세",
        Ref.side({torso: 330, ua: 30, fa: 30, th: 30, sh: 30}),
        listOf(
            hip(65, 15, "", "상체와 다리를 동시에 더 접어 V자를 만드세요."),
            knee(170, 10, "무릎을 펴세요.", ""),
            elbow(165, 15, "팔을 펴서 발끝으로 뻗으세요.", "")
        )),
    PoseTemplate("RUSSIAN_TWIST", CameraView.SIDE, "몸을 뒤로 기울인 자세",
        Ref.side({torso: 320, ua: 120, fa: 60, th: 60, sh: 150}),
        listOf(
            torso(40, 12, "상체를 조금 더 뒤로 기울이세요.", "너무 기울였어요. 허리가 말리지 않게 하세요."),
            hip(100, 15, "", ""),
            knee(90, 15, "무릎을 90°로 굽히세요.", "무릎을 90°로 굽히세요.")
        )),
    PoseTemplate("ROLLOUT", CameraView.SIDE, "가장 멀리 굴려 나간 자세",
        Ref.side({torso: 60, ua: 85, fa: 85, th: 225, sh: 270}),
        listOf(
            hip(165, 12, "엉덩이가 접혔어요. 골반을 앞으로 밀어 일직선을 만드세요.", ""),
            shoulder(155, 15, "팔을 머리 앞으로 더 뻗으세요.", "너무 멀리 나갔어요. 허리가 처지기 전에 멈추세요."),
            elbow(170, 10, "팔을 곧게 펴세요.", "")
        )),
    PoseTemplate("DEAD_BUG", CameraView.SIDE, "테이블탑 자세 (팔·다리 90°)",
        Ref.side({torso: 270, ua: 0, fa: 0, th: 0, sh: 90, ua2: 290, fa2: 290, th2: 70, sh2: 75}),
        listOf(
            hip(90, 15, "다리를 몸 쪽으로 너무 당겼어요.", "허벅지를 수직으로 세우세요.", BEST),
            knee(90, 15, "무릎을 90°로 굽히세요.", "무릎을 90°로 굽히세요.", BEST),
            shoulder(90, 15, "팔을 천장으로 수직으로 뻗으세요.", "팔을 천장으로 수직으로 뻗으세요.", BEST)
        )),
    PoseTemplate("BIRD_DOG", CameraView.SIDE, "팔과 다리를 뻗은 자세",
        Ref.side({torso: 270, ua: 180, fa: 180, th: 180, sh: 90, ua2: 270, fa2: 270, th2: 90, sh2: 90}),
        listOf(
            hip(175, 10, "다리를 몸통과 일직선이 되게 뒤로 뻗으세요.", "", BEST),
            shoulder(170, 12, "팔을 머리 앞으로 일직선이 되게 뻗으세요.", "", BEST),
            torso(90, 10, "등이 수평이 되도록 하세요.", "등이 수평이 되도록 하세요.")
        )),
    PoseTemplate("PALLOF", CameraView.FRONT, "팔을 앞으로 민 자세",
        Ref.front({lua: 190, lfa: 250, lth: 175, lsh: 185}),
        listOf(
            torso(0, 6, "", "케이블에 끌려 몸이 기울었어요. 코어로 버티세요."),
            knee(165, 12, "무릎을 살짝만 굽히세요.", "", BOTH),
            sym(BodyPart.LEG, "양다리 균형", G.HIP, G.KNEE, G.ANKLE, 12, "체중을 양발에 고르게 실으세요.")
        )),
    PoseTemplate("HOLLOW", CameraView.SIDE, "버티는 자세",
        Ref.side({torso: 285, ua: 285, fa: 285, th: 75, sh: 75}),
        listOf(
            hip(150, 12, "다리를 너무 들었어요. 더 낮추세요.", "다리와 어깨를 바닥에서 더 띄우세요."),
            knee(170, 10, "무릎을 펴세요.", ""),
            shoulder(165, 15, "팔을 귀 옆으로 뻗으세요.", "")
        )),

    // ======================= 전신 =======================
    PoseTemplate("OVERHEAD_LOCKOUT", CameraView.FRONT, "머리 위로 완전히 고정한 자세",
        Ref.front({lua: 25, lfa: 25}),
        listOf(
            elbow(172, 8, "팔꿈치를 완전히 잠그세요.", "", BOTH),
            shoulder(160, 15, "바를 머리 바로 위로 더 밀어 올리세요.", "", BOTH),
            knee(172, 10, "완전히 일어서서 마무리하세요.", "", BOTH),
            symElbow(),
            torso(0, 8, "", "몸이 한쪽으로 기울었어요.")
        )),
    PoseTemplate("ONE_ARM_LOCKOUT", CameraView.FRONT, "한 팔을 머리 위로 고정한 자세",
        Ref.front({lua: 10, lfa: 5, rua: 180, rfa: 180}),
        listOf(
            elbow(172, 8, "팔꿈치를 완전히 잠그세요.", "", BEST),
            shoulder(165, 15, "팔을 머리 바로 위로 수직으로 세우세요.", "", BEST),
            knee(170, 12, "완전히 일어서세요.", "", BOTH),
            torso(0, 10, "", "몸이 한쪽으로 기울었어요.")
        )),
    PoseTemplate("FRONT_RACK", CameraView.SIDE, "바를 받는 캐치 자세",
        Ref.side({torso: 15, ua: 90, fa: 330, th: 130, sh: 200}),
        listOf(
            knee(120, 20, "너무 깊이 받았어요.", "무릎을 굽혀 충격을 흡수하며 받으세요."),
            torso(15, 12, "", "상체를 세우세요. 바가 앞으로 쏠려요."),
            shoulder(100, 20, "", "팔꿈치를 빠르게 앞으로 높이 들어 바를 받치세요.")
        )),
    PoseTemplate("KB_SWING", CameraView.SIDE, "케틀벨이 가슴 높이에 온 자세",
        Ref.side({torso: 0, ua: 90, fa: 90, th: 180, sh: 180}),
        listOf(
            hip(175, 8, "엉덩이를 끝까지 앞으로 밀어 몸을 일직선으로 세우세요.", ""),
            knee(172, 8, "무릎을 펴서 마무리하세요.", ""),
            shoulder(90, 15, "힙의 힘으로 가슴 높이까지 보내세요.", "팔로 들어 올리지 말고 가슴 높이에서 멈추세요."),
            elbow(170, 10, "팔은 힘을 빼고 곧게 두세요.", "")
        )),
    PoseTemplate("FARMER", CameraView.FRONT, "걷는 자세",
        Ref.front({}),
        listOf(
            torso(0, 5, "", "한쪽으로 기울지 않게 몸통을 세우세요."),
            elbow(172, 8, "팔을 곧게 펴고 들고 가세요.", "", BOTH),
            symArm("양쪽 어깨 높이를 같게 유지하세요."),
            knee(170, 12, "무릎을 너무 굽히지 마세요.", "", BOTH)
        )),
    PoseTemplate("SLED_PUSH", CameraView.SIDE, "미는 자세",
        Ref.side({torso: 50, ua: 80, fa: 70, th: 130, sh: 200, th2: 200, sh2: 210}),
        listOf(
            torso(50, 15, "몸을 45° 정도로 더 기울여 미세요.", "너무 숙였어요."),
            elbow(150, 20, "팔을 조금 더 펴세요.", "")
        )),
    PoseTemplate("BATTLE_ROPE", CameraView.SIDE, "하프 스쿼트 자세",
        Ref.side({torso: 20, ua: 135, fa: 110, th: 130, sh: 200}),
        listOf(
            knee(120, 20, "너무 낮게 앉았어요.", "무릎을 살짝 굽혀 하프 스쿼트 자세를 만드세요."),
            torso(20, 12, "상체를 살짝 숙이세요.", "상체를 너무 숙였어요."),
            elbow(140, 25, "", "")
        )),
    PoseTemplate("BOX_JUMP_LAND", CameraView.SIDE, "박스 위 착지 자세",
        Ref.side({torso: 35, ua: 130, fa: 110, th: 125, sh: 200}),
        listOf(
            knee(110, 20, "너무 깊이 앉았어요.", "착지할 때 무릎을 부드럽게 굽혀 충격을 흡수하세요."),
            hip(95, 20, TOO_LEAN, "엉덩이를 뒤로 빼며 착지하세요."),
            torso(35, 15, "", TOO_LEAN)
        )),
    PoseTemplate("ROWER", CameraView.SIDE, "끝까지 당긴 피니시 자세",
        Ref.side({torso: 345, ua: 200, fa: 90, th: 90, sh: 90}),
        listOf(
            knee(170, 10, "다리를 끝까지 미세요.", ""),
            torso(15, 10, "", "상체를 너무 많이 젖혔어요."),
            elbow(75, 20, "", "손잡이를 명치 아래까지 당기세요.")
        )),
    PoseTemplate("BIKE", CameraView.SIDE, "페달을 밟는 자세",
        Ref.side({torso: 30, ua: 110, fa: 90, th: 120, sh: 180}),
        listOf(
            torso(30, 15, "", "상체를 너무 숙였어요."),
            elbow(155, 20, "", "")
        ))

);

const map = new Map(list.map((t) => [t.id, t]));

export const Templates = {
  get(id) {
    const t = map.get(id);
    if (!t) throw new Error(`템플릿 없음: ${id}`);
    return t;
  },
  all: list,
};
