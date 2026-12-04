// 카메라 프레임 → 포즈 인식 (안드로이드 PoseAnalyzer.kt 의 웹 버전)
// Google MediaPipe Pose Landmarker 를 브라우저 안에서 실행합니다. 영상은 서버로 보내지 않습니다.
import { JOINTS, LANDMARK_INDEX, P } from "./model.js";

const MP_VERSION = "0.10.14";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODEL_URL = (kind) =>
  `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${kind}/float16/1/pose_landmarker_${kind}.task`;

const cache = new Map(); // 모델 종류별로 한 번만 만든다

async function create(kind) {
  const { FilesetResolver, PoseLandmarker } = await import(`${MP_BASE}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL(kind), delegate },
    runningMode: "VIDEO",
    numPoses: 1,
  });
  try {
    return await PoseLandmarker.createFromOptions(fileset, opts("GPU"));
  } catch (e) {
    console.warn("GPU 로 시작하지 못해 CPU 로 실행합니다:", e);
    return await PoseLandmarker.createFromOptions(fileset, opts("CPU"));
  }
}

export function loadDetector(kind) {
  if (!cache.has(kind)) {
    const p = create(kind);
    p.catch(() => cache.delete(kind)); // 실패하면 다음에 다시 시도
    cache.set(kind, p);
  }
  return cache.get(kind);
}

let lastTs = 0;

/**
 * 비디오 한 프레임에서 관절을 찾는다.
 * 반환: { skeleton: {관절: P(x, y, 신뢰도)}, imageWidth, imageHeight } — 좌표는 비디오 원본 픽셀 기준
 */
export function detect(landmarker, video) {
  const w = video.videoWidth, h = video.videoHeight;
  let ts = performance.now();
  if (ts <= lastTs) ts = lastTs + 1; // MediaPipe 는 시간이 늘어나야 함
  lastTs = ts;
  const res = landmarker.detectForVideo(video, ts);
  const lm = res.landmarks?.[0];
  const skeleton = {};
  if (lm) {
    for (const j of JOINTS) {
      const p = lm[LANDMARK_INDEX[j]];
      if (p) skeleton[j] = P(p.x * w, p.y * h, p.visibility ?? 0);
    }
  }
  return { skeleton, imageWidth: w, imageHeight: h };
}
