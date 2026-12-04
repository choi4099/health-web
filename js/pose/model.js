// 관절, 부위, 촬영 방향, 각도 계산 (안드로이드 PoseModel.kt 이식)

/** 분석에 사용하는 관절 (포즈 인식 33개 랜드마크 중 17개) */
export const JOINTS = [
  "NOSE",
  "L_SHOULDER", "R_SHOULDER", "L_ELBOW", "R_ELBOW", "L_WRIST", "R_WRIST", "L_INDEX", "R_INDEX",
  "L_HIP", "R_HIP", "L_KNEE", "R_KNEE", "L_ANKLE", "R_ANKLE", "L_FOOT", "R_FOOT",
];

/** MediaPipe Pose Landmarker 랜드마크 번호 (ML Kit 과 같은 BlazePose 33점 순서) */
export const LANDMARK_INDEX = {
  NOSE: 0,
  L_SHOULDER: 11, R_SHOULDER: 12, L_ELBOW: 13, R_ELBOW: 14, L_WRIST: 15, R_WRIST: 16,
  L_INDEX: 19, R_INDEX: 20, L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26,
  L_ANKLE: 27, R_ANKLE: 28, L_FOOT: 31, R_FOOT: 32,
};

export const Side = {
  LEFT: { key: "LEFT", label: "왼쪽" },
  RIGHT: { key: "RIGHT", label: "오른쪽" },
};
export const SIDES = [Side.LEFT, Side.RIGHT];

/** 좌/우 구분 없는 관절 이름 (규칙 정의용) */
const g = (left, right) => ({ left, right });
export const G = {
  SHOULDER: g("L_SHOULDER", "R_SHOULDER"),
  ELBOW: g("L_ELBOW", "R_ELBOW"),
  WRIST: g("L_WRIST", "R_WRIST"),
  INDEX: g("L_INDEX", "R_INDEX"),
  HIP: g("L_HIP", "R_HIP"),
  KNEE: g("L_KNEE", "R_KNEE"),
  ANKLE: g("L_ANKLE", "R_ANKLE"),
  FOOT: g("L_FOOT", "R_FOOT"),
};
export const G_ALL = Object.values(G);
export const jointOf = (gj, side) => (side === Side.LEFT ? gj.left : gj.right);

/** 평가 부위 */
export const BodyPart = {
  HAND: { key: "HAND", label: "손", weight: 0.10 },
  ARM: { key: "ARM", label: "팔", weight: 0.30 },
  LEG: { key: "LEG", label: "다리", weight: 0.30 },
  BODY: { key: "BODY", label: "몸", weight: 0.30 },
};
export const BODY_PARTS = Object.values(BodyPart);

/** 촬영 방향 */
export const CameraView = {
  FRONT: { key: "FRONT", label: "정면", guide: "카메라를 정면으로 바라보고 서 주세요" },
  SIDE: { key: "SIDE", label: "옆면", guide: "몸의 옆면이 카메라를 향하게 서 주세요" },
  BACK: { key: "BACK", label: "뒷면", guide: "카메라에 등을 보이고 서 주세요" },
};

/** 점 (x, y, 신뢰도). 신뢰도 = 화면 안에 보일 확률 */
export const P = (x, y, conf = 1) => ({ x, y, conf });

/** 그리기용 뼈대 연결선과 소속 부위 */
export const BONES = [
  ["L_SHOULDER", "R_SHOULDER", BodyPart.BODY],
  ["L_HIP", "R_HIP", BodyPart.BODY],
  ["L_SHOULDER", "L_HIP", BodyPart.BODY],
  ["R_SHOULDER", "R_HIP", BodyPart.BODY],
  ["L_SHOULDER", "L_ELBOW", BodyPart.ARM],
  ["L_ELBOW", "L_WRIST", BodyPart.ARM],
  ["R_SHOULDER", "R_ELBOW", BodyPart.ARM],
  ["R_ELBOW", "R_WRIST", BodyPart.ARM],
  ["L_WRIST", "L_INDEX", BodyPart.HAND],
  ["R_WRIST", "R_INDEX", BodyPart.HAND],
  ["L_HIP", "L_KNEE", BodyPart.LEG],
  ["L_KNEE", "L_ANKLE", BodyPart.LEG],
  ["R_HIP", "R_KNEE", BodyPart.LEG],
  ["R_KNEE", "R_ANKLE", BodyPart.LEG],
  ["L_ANKLE", "L_FOOT", BodyPart.LEG],
  ["R_ANKLE", "R_FOOT", BodyPart.LEG],
];

const DEG = 180 / Math.PI;

export const Geo = {
  /** b 에서의 사이각 (0~180°) */
  angleAt(a, b, c) {
    const x1 = a.x - b.x, y1 = a.y - b.y;
    const x2 = c.x - b.x, y2 = c.y - b.y;
    const dot = x1 * x2 + y1 * y2;
    const cross = x1 * y2 - y1 * x2;
    return Math.abs(Math.atan2(cross, dot) * DEG);
  },

  /** from→to 방향이 '수직 위'에서 벌어진 각도 (0 = 위, 90 = 수평, 180 = 아래) */
  tiltFromUp(from, to) {
    const dx = to.x - from.x, dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return 0;
    const cos = Math.min(1, Math.max(-1, -dy / len));
    return Math.acos(cos) * DEG;
  },

  mid(a, b) {
    if (a && b) return P((a.x + b.x) / 2, (a.y + b.y) / 2, Math.min(a.conf, b.conf));
    return a || b || null;
  },
};
