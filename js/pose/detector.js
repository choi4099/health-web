// 카메라 프레임 → 포즈 인식 (안드로이드 PoseAnalyzer.kt 의 웹 버전)
// Google MediaPipe Pose Landmarker 를 브라우저 안에서 실행합니다. 영상은 서버로 보내지 않습니다.
// 관절 위치와 함께 '사람 영역(몸 윤곽)' 마스크도 받아 화면에 사람 형체를 그립니다.
import { JOINTS, LANDMARK_INDEX, P } from "./model.js";

const MP_VERSION = "0.10.14";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODEL_URL = (kind) =>
  `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${kind}/float16/1/pose_landmarker_${kind}.task`;

const INPUT_MAX = 640;   // 인식에 넣는 영상 크기(긴 변). 모델 내부 입력(256)보다 충분히 크고 몸 윤곽 계산이 가벼워짐
const GRID_MAX = 128;    // 몸 윤곽 격자 크기(긴 변)
const SLOW_MASK_MS = 18; // 윤곽 계산이 이보다 오래 걸리면 몇 프레임에 한 번만 계산
const HELPER_INPUT = 256; // 보조 윤곽 계산용 입력 크기
const HELPER_SLOW_MS = 70; // 보조 계산이 이보다 느리면 포기하고 관절로 만든 몸 모양 사용
// 입력 크기는 4의 배수로 (홀수 폭이면 MediaPipe CPU 계산이 멈춤)
const even4 = (v) => Math.max(4, Math.round(v / 4) * 4);

const cache = new Map(); // 모델 종류별로 한 번만 만든다

let filesetP = null;
async function fileset() {
  filesetP ??= (async () => {
    const vision = await import(`${MP_BASE}/vision_bundle.mjs`);
    return { vision, fs: await vision.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`) };
  })();
  filesetP.catch(() => { filesetP = null; });
  return filesetP;
}

async function create(kind) {
  const { vision: { PoseLandmarker }, fs } = await fileset();
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL(kind), delegate },
    runningMode: "VIDEO",
    numPoses: 1,
    outputSegmentationMasks: true,
  });
  try {
    return await PoseLandmarker.createFromOptions(fs, opts("GPU"));
  } catch (e) {
    console.warn("GPU 로 시작하지 못해 CPU 로 실행합니다:", e);
    return await PoseLandmarker.createFromOptions(fs, opts("CPU"));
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
let work = null;               // 작게 줄인 입력 영상
let maskCost = 0, frameNo = 0; // 윤곽 계산 시간(평균)과 프레임 번호

// 일부 기기·브라우저는 GPU 로 계산한 몸 윤곽이 비어서(전부 0) 나온다.
// 그러면 CPU 로 작은 영상에서 윤곽만 따로 계산하는 '보조 인식기'를 쓰고, 그것도 느리면 윤곽 없이(관절 몸 모양) 동작한다.
const maskState = { good: false, empty: 0, broken: false };
const helper = { state: "off", lm: null, cost: 0, canvas: null, ts: 0, calls: 0 }; // off · loading · on · failed

async function startHelper() {
  helper.state = "loading";
  try {
    const { vision: { PoseLandmarker }, fs } = await fileset();
    helper.lm = await PoseLandmarker.createFromOptions(fs, {
      baseOptions: { modelAssetPath: MODEL_URL("lite"), delegate: "CPU" },
      runningMode: "VIDEO", numPoses: 1, outputSegmentationMasks: true,
    });
    helper.state = "on";
  } catch (e) {
    console.warn("보조 윤곽 인식기를 시작하지 못했어요:", e);
    helper.state = "failed";
  }
}

function helperMask(source, w, h) {
  const k = HELPER_INPUT / Math.max(w, h);
  helper.canvas ??= document.createElement("canvas");
  const c = helper.canvas, iw = even4(w * k), ih = even4(h * k);
  if (c.width !== iw || c.height !== ih) { c.width = iw; c.height = ih; }
  c.getContext("2d").drawImage(source, 0, 0, iw, ih);
  const t0 = performance.now();
  let out = null;
  helper.ts = Math.max(helper.ts + 1, Math.round(t0));
  helper.lm.detectForVideo(c, helper.ts, (res) => {
    const m = res.segmentationMasks?.[0];
    if (m) out = shrinkMask(m, w, h);
  });
  // 처음 몇 번은 준비 시간이 섞여 느리므로 빼고 잰다
  const dt = performance.now() - t0;
  if (++helper.calls > 3) helper.cost = helper.calls === 4 ? dt : helper.cost * 0.7 + dt * 0.3;
  if (helper.calls > 6 && helper.cost > HELPER_SLOW_MS) {
    console.warn(`보조 윤곽 계산이 느려(${Math.round(helper.cost)}ms) 관절 몸 모양으로 바꿉니다`);
    helper.state = "failed";
    try { helper.lm.close(); } catch { /* 무시 */ }
    helper.lm = null;
  }
  return out;
}

/** 윤곽 격자가 비었는지 (사람이 있는데 전부 0 이면 GPU 윤곽이 고장난 것) */
function isEmpty(m) {
  for (let i = 0; i < m.grid.length; i++) if (m.grid[i] > 0.3) return false;
  return true;
}

/** 마스크(사람일 확률 0~1)를 작은 격자로 줄인다. 반환 좌표 단위는 원본 영상 픽셀 */
function shrinkMask(m, w, h) {
  const mw = m.width, mh = m.height;
  const data = m.getAsFloat32Array();
  const c = Math.max(mw, mh) / GRID_MAX;
  const gw = Math.max(2, Math.round(mw / c)), gh = Math.max(2, Math.round(mh / c));
  const grid = new Float32Array(gw * gh);
  const sx = mw / gw, sy = mh / gh;
  for (let j = 0; j < gh; j++) {
    const y0 = Math.min(mh - 1, Math.floor((j + 0.25) * sy)), y1 = Math.min(mh - 1, Math.floor((j + 0.75) * sy));
    for (let i = 0; i < gw; i++) {
      const x0 = Math.min(mw - 1, Math.floor((i + 0.25) * sx)), x1 = Math.min(mw - 1, Math.floor((i + 0.75) * sx));
      grid[j * gw + i] = (data[y0 * mw + x0] + data[y0 * mw + x1] + data[y1 * mw + x0] + data[y1 * mw + x1]) / 4;
    }
  }
  return { grid, gw, gh, cellX: w / gw, cellY: h / gh };
}

/**
 * 비디오 한 프레임에서 관절과 몸 윤곽을 찾는다.
 * 반환: { skeleton: {관절: P(x, y, 신뢰도)}, mask: 격자|null, imageWidth, imageHeight } — 좌표는 비디오 원본 픽셀 기준
 */
export function detect(landmarker, video) {
  const w = video.videoWidth || video.naturalWidth || video.width;
  const h = video.videoHeight || video.naturalHeight || video.height;
  let ts = performance.now();
  if (ts <= lastTs) ts = lastTs + 1; // MediaPipe 는 시간이 늘어나야 함
  lastTs = ts;

  // 입력을 줄여서 넣기 (관절 좌표는 0~1 비율로 나오므로 원본 크기로 되돌리면 됨)
  const k = Math.min(1, INPUT_MAX / Math.max(w, h));
  let src = video;
  if (k < 1) {
    work ??= document.createElement("canvas");
    const iw = even4(w * k), ih = even4(h * k);
    if (work.width !== iw || work.height !== ih) { work.width = iw; work.height = ih; }
    work.getContext("2d").drawImage(video, 0, 0, iw, ih);
    src = work;
  }

  frameNo++;
  const every = maskCost > SLOW_MASK_MS * 2 ? 3 : maskCost > SLOW_MASK_MS ? 2 : 1;
  const wantMask = !maskState.broken && frameNo % every === 0;
  let out = { skeleton: {}, mask: null, imageWidth: w, imageHeight: h };

  // 콜백 안에서만 결과(특히 마스크)가 유효하므로 그 자리에서 꺼내 쓴다
  landmarker.detectForVideo(src, ts, (res) => {
    const lm = res.landmarks?.[0];
    if (!lm) return;
    for (const j of JOINTS) {
      const p = lm[LANDMARK_INDEX[j]];
      if (p) out.skeleton[j] = P(p.x * w, p.y * h, p.visibility ?? 0);
    }
    const m = res.segmentationMasks?.[0];
    if (wantMask && m) {
      const t0 = performance.now();
      try { out.mask = shrinkMask(m, w, h); } catch (e) { console.warn("몸 윤곽 계산 실패:", e); }
      maskCost = maskCost * 0.8 + (performance.now() - t0) * 0.2;
      if (out.mask && !maskState.good) {
        if (isEmpty(out.mask)) {
          out.mask = null;
          if (++maskState.empty >= 3) { maskState.broken = true; console.warn("GPU 몸 윤곽이 비어 있어 보조 인식기로 바꿉니다"); }
        } else maskState.good = true;
      }
    }
  });

  // 보조 인식기 (GPU 윤곽이 고장난 기기만): 3프레임에 한 번
  if (maskState.broken && Object.keys(out.skeleton).length) {
    if (helper.state === "off") startHelper();
    else if (helper.state === "on" && frameNo % (helper.cost < 25 ? 2 : helper.cost < 45 ? 3 : 4) === 0) {
      try { out.mask = helperMask(video, w, h); } catch (e) { console.warn(e); helper.state = "failed"; }
    }
  }
  return out;
}
