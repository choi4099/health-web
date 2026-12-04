// 카메라 화면: 전신 인식 → 기준선(동작 경로·위치 테두리) 고정 → 반복 횟수 측정
import { BODY_PARTS } from "../pose/model.js";
import { MIN_CONF, ScoreSmoother, evaluate } from "../pose/scorer.js";
import { detect, loadDetector } from "../pose/detector.js";
import { motionOf } from "../pose/motion.js";
import { MeasureSession, calibrate, checkFullBody } from "../pose/session.js";
import {
  Bad, Good, Icons, LandmarkSmoother, Prefs, RefAligner, drawSkeleton, esc, fitCanvas, partColors, scoreColor, toast,
} from "./common.js";
import { MaskSmoother, bodyField, contour, drawSilhouette } from "./silhouette.js";

/** 측정 결과를 결과 화면으로 넘기는 저장소 */
export const SessionStore = { last: null };

const UI_INTERVAL_MS = 120;     // 글자 영역은 초당 약 8번만 갱신 (깜빡임 방지)
const BODY_STEADY_MS = 500;     // 몸 전체가 이 시간 동안 보이면 기준선 고정
const WAIT_BODY_MS = 15000;     // 카운트다운 뒤 몸 전체를 기다리는 최대 시간
const GUIDE = "rgba(255,255,255,0.9)";
const GUIDE_FILL = "rgba(255,255,255,0.13)";
const OUT = "rgba(217,72,59,0.95)";
const OUT_FILL = "rgba(217,72,59,0.18)";
// 몸 형체 색 (파랑 = 정상, 빨강 = 기준선 벗어남)
const BODY_OK = { color: "#4C8DFF", glow: "rgba(76,141,255,0.35)", rgb: [76, 141, 255], fill: 0.16, width: 3.5 };
const BODY_OUT = { color: "#FF5A4E", glow: "rgba(255,90,78,0.4)", rgb: [255, 90, 78], fill: 0.2, width: 3.5 };
const REF_STYLE = { color: "rgba(255,255,255,0.75)", glow: null, rgb: [255, 255, 255], fill: 0.1, width: 2 };
// 거리: 화면 높이 대비 몸 높이
const DIST_NEAR = 0.9, DIST_FAR = 0.5;      // 이 범위면 '거리 좋음'
const ZOOM_IN_BELOW = 0.6, ZOOM_STEP = 1.12, ZOOM_EVERY_MS = 450;
const DZ_MAX = 2;                            // 화면 확대 최대 (카메라 확대 기능이 없을 때)
const ULTRA_WIDE = /ultra|울트라|초광각|광각|0\.5/i;   // 초광각 렌즈 이름

export function CameraScreen(root, ex, nav) {
  const template = ex.template;
  const motion = motionOf(template.id);
  const repTarget = Prefs.reps;
  const goalText = motion.mode === "hold" ? `${motion.seconds}초 버티기` : `${repTarget}회`;

  let useFront = true;
  let stream = null;
  let landmarker = null;
  let raf = 0;
  let lastVideoTime = -1;
  let phase = "IDLE"; // IDLE · COUNTDOWN · WAIT_BODY · RECORDING
  let timers = [];
  let destroyed = false;
  let wakeLock = null;
  let lastUi = 0;
  let frame = null, ev = null, body = null, status = null;
  let session = null, guide = null;
  let bodySince = 0, waitStart = 0, shownReps = 0;
  const smoother = new ScoreSmoother();
  const lm = new LandmarkSmoother();
  const maskSm = new MaskSmoother();
  let userImg = {}, sil = null, shape = null, distance = null;
  // 카메라 확대/축소 (지원하는 기기만: 주로 안드로이드 후면 카메라)
  let zoomCap = null, zoom = 1, autoZoom = true, zoomBusy = false, lastZoomAt = 0;
  // 화면 배율 dz: 1 = 화면 꽉 채우기(가장자리 잘림), 1 미만 = 카메라에 찍힌 전체를 넓게 보기(줌 아웃)
  let dz = 1, pendingWidest = true;
  const EPS = 0.01;
  // 후면 렌즈 (초광각 등 여러 개인 기기)
  let backCams = [], lensId = null, lensAutoTried = false;

  root.innerHTML = `
    <div class="cam">
      <video class="cam-video cam-bg mirror" playsinline muted autoplay aria-hidden="true"></video>
      <video class="cam-video cam-main mirror" playsinline muted autoplay></video>
      <canvas class="cam-overlay"></canvas>
      <div class="cam-top">
        <div class="cam-bar">
          <button class="icon-btn light" data-act="back" aria-label="뒤로">${Icons.back}</button>
          <div class="cam-title">
            <div class="cam-name">${esc(ex.name)}</div>
            <div class="cam-guide">${esc(template.view.guide)} · ${esc(template.keyPosition)}</div>
          </div>
        </div>
        <div class="live" data-el="live"></div>
        <div class="cam-status" data-el="status"></div>
      </div>
      <div class="rep-flash" data-el="flash"></div>
      <div class="cam-center" data-el="center"></div>
      <div class="cam-zoom" data-el="zoom" hidden>
        <button data-zoom="in" aria-label="확대 (가까이)">＋</button>
        <div class="zoom-val" data-el="zoom-val">1.0×</div>
        <button data-zoom="out" aria-label="축소 (멀리)">－</button>
        <button data-zoom="widest" class="zoom-txt" aria-label="가장 넓게 보기">최대<br>멀리</button>
        <button data-zoom="auto" class="zoom-txt zoom-auto on" aria-pressed="true">자동<br>거리</button>
        <button data-zoom="lens" class="zoom-txt" data-el="lens" hidden aria-label="후면 렌즈 바꾸기">렌즈</button>
      </div>
      <div class="cam-bottom">
        <div class="feedback" data-el="feedback">카메라와 자세 인식 모델을 준비하고 있어요…</div>
        <div class="cam-controls">
          <button class="btn primary big" data-act="start" disabled>준비 중…</button>
          <button class="flip-btn" data-act="switch" aria-label="앞/뒤 카메라 바꾸기">
            <span class="flip-ico">${Icons.flipCam}</span><span class="flip-label" data-el="flip-label">전면</span>
          </button>
        </div>
      </div>
    </div>`;

  const $ = (sel) => root.querySelector(sel);
  const video = $(".cam-main");
  const bgVideo = $(".cam-bg"); // 가로 화면에서 좌우 빈 곳을 흐린 영상으로 채움
  const canvas = $(".cam-overlay");
  const liveEl = $('[data-el="live"]');
  const statusEl = $('[data-el="status"]');
  const flashEl = $('[data-el="flash"]');
  const centerEl = $('[data-el="center"]');
  const feedbackEl = $('[data-el="feedback"]');
  const startBtn = $('[data-act="start"]');
  const switchBtn = $('[data-act="switch"]');
  const flipLabel = $('[data-el="flip-label"]');
  const zoomEl = $('[data-el="zoom"]');
  const zoomVal = $('[data-el="zoom-val"]');

  renderLive({});

  $('[data-act="back"]').onclick = () => nav.back(`#/ex/${ex.id}`);
  switchBtn.onclick = () => {
    if (phase !== "IDLE") return;
    useFront = !useFront;
    switchBtn.classList.remove("spin");
    void switchBtn.offsetWidth; // 회전 애니메이션 다시 시작
    switchBtn.classList.add("spin");
    smoother.reset();
    lm.reset();
    maskSm.reset();
    startCamera();
  };
  zoomEl.onclick = (e) => {
    const b = e.target.closest("[data-zoom]");
    if (!b) return;
    const k = b.dataset.zoom;
    if (k === "auto") { autoZoom = !autoZoom; renderZoom(); return; }
    if (phase !== "IDLE") { toast("측정 중에는 확대/축소를 바꿀 수 없어요."); return; }
    if (k === "lens") { nextLens(); return; }
    autoZoom = false;
    if (k === "widest") { goWidest(); toast("가장 넓게 보는 중이에요"); return; }
    if (!stepZoom(k === "in" ? 1 : -1)) toast(k === "in" ? "더 이상 확대할 수 없어요" : "가장 넓게 보는 중이에요. 더 멀리 보려면 뒤로 물러나세요");
  };
  startBtn.onclick = () => {
    if (phase === "IDLE") { if (isReady()) startCountdown(); }
    else stopMeasuring(true);
  };

  const isReady = () => !!(stream && landmarker) || !!window.__healthTestFeed;

  function updateStartButton() {
    if (phase === "IDLE") {
      startBtn.disabled = !isReady();
      startBtn.textContent = isReady() ? `측정 시작 (${goalText})` : "준비 중…";
      startBtn.classList.remove("stop");
      switchBtn.disabled = false;
    } else {
      switchBtn.disabled = true;
      startBtn.disabled = false;
      startBtn.textContent = phase === "RECORDING" ? "측정 끝내기" : "취소";
      startBtn.classList.add("stop");
    }
  }

  function showCenter(html, cls = "") {
    centerEl.className = `cam-center ${cls}`;
    centerEl.innerHTML = html;
  }

  // ---------- 카메라 ----------
  function stopStream() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    bgVideo.srcObject = null;
    zoomCap = null;
    renderZoom();
  }

  // ---------- 확대/축소 (거리 맞추기) ----------
  // 카메라 화면은 항상 휴대폰 화면 전체를 채운다 (작아지지 않음).
  // 줌 아웃(멀리 보기)은 ① 카메라 자체 축소(초광각을 지원하면 1배 미만) ② 센서 전체 화각 사용(잘림 없는 원본 영상)
  // ③ 가로 화면일 때만 머리~발이 다 들어오게 맞춤(좌우 빈 곳은 흐린 영상으로 채움) 으로 한다.
  function setupZoom() {
    const track = stream?.getVideoTracks?.()[0];
    let caps = {};
    try { caps = track?.getCapabilities?.() || {}; } catch { /* 지원 안 함 */ }
    if (caps.zoom && caps.zoom.max > caps.zoom.min) {
      zoomCap = caps.zoom;
      zoom = track.getSettings?.().zoom ?? caps.zoom.min;
    } else { zoomCap = null; zoom = 1; }
    renderZoom();
  }

  /** 카메라 영상 크기 (인식 결과가 있으면 그 크기) */
  function imageSize() {
    if (frame?.imageWidth) return [frame.imageWidth, frame.imageHeight];
    return [video.videoWidth, video.videoHeight];
  }

  /**
   * 가장 넓게 볼 때의 화면 배율.
   * 세로 화면은 이미 영상의 위아래 전체가 보이므로 1 (줄여도 더 보이는 것 없이 작아지기만 함).
   * 가로 화면은 위아래가 잘리므로 머리~발이 다 들어오는 배율까지 줄인다.
   */
  function dzMin() {
    const [iw, ih] = imageSize();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!iw || !ih || !w || !h) return 1;
    return Math.min(1, (h / ih) / Math.max(w / iw, h / ih));
  }

  function applyVideoTransform() {
    const m = useFront ? "scaleX(-1) " : "";
    video.style.transform = `${m}scale(${dz})`;
    bgVideo.style.transform = `${m}scale(1.08)`;
    bgVideo.hidden = dz >= 1 - EPS;
  }

  function setDz(v) {
    dz = Math.min(DZ_MAX, Math.max(dzMin(), v));
    applyVideoTransform();
    renderZoom();
  }

  const atWidest = () => (!zoomCap || zoom <= zoomCap.min + EPS) && dz <= dzMin() + EPS;

  /** 한 단계 확대(+1)/축소(-1). 바뀌었으면 true */
  function stepZoom(dir, auto = false) {
    if (dir < 0) {
      if (zoomCap && zoom > zoomCap.min + EPS) { applyZoom(zoom / ZOOM_STEP); return true; }
      if (dz > dzMin() + EPS) { setDz(dz / ZOOM_STEP); return true; }
      return false;
    }
    if (dz < 1 - EPS) { setDz(Math.min(1, dz * ZOOM_STEP)); return true; }
    if (zoomCap && zoom < zoomCap.max - EPS) { applyZoom(zoom * ZOOM_STEP); return true; }
    if (!auto && !zoomCap && dz < DZ_MAX - EPS) { setDz(dz * ZOOM_STEP); return true; }
    return false;
  }

  /** 최대한 멀리 보기 */
  function goWidest() {
    if (zoomCap) applyZoom(zoomCap.min);
    setDz(dzMin());
  }

  async function applyZoom(z) {
    const track = stream?.getVideoTracks?.()[0];
    if (!zoomCap || !track || zoomBusy) return;
    const step = zoomCap.step || 0.1;
    z = Math.min(zoomCap.max, Math.max(zoomCap.min, Math.round(z / step) * step));
    if (Math.abs(z - zoom) < step / 2) return;
    zoomBusy = true;
    try {
      await track.applyConstraints({ advanced: [{ zoom: z }] });
      zoom = z;
      lm.reset();
      maskSm.reset();
    } catch (e) {
      console.warn("확대/축소 실패:", e);
      zoomCap = null;
      zoom = 1;
    } finally {
      zoomBusy = false;
      renderZoom();
    }
  }

  /** 몸 크기에 맞춰 자동으로 확대/축소 (측정 중에는 고정) */
  function autoAdjustZoom(now) {
    if (!autoZoom || zoomBusy || phase !== "IDLE" && phase !== "COUNTDOWN" || !distance) return;
    if (now - lastZoomAt < ZOOM_EVERY_MS) return;
    if (distance.state === "near") { if (stepZoom(-1, true)) lastZoomAt = now; }
    else if (distance.span < ZOOM_IN_BELOW) { if (stepZoom(1, true)) lastZoomAt = now; }
  }

  function renderZoom() {
    zoomEl.hidden = !stream && !window.__healthTestFeed;
    zoomVal.textContent = `${(zoom * dz).toFixed(1)}×`;
    const a = zoomEl.querySelector('[data-zoom="auto"]');
    a.classList.toggle("on", autoZoom);
    a.setAttribute("aria-pressed", String(autoZoom));
    zoomEl.querySelector('[data-zoom="widest"]').classList.toggle("on", atWidest());
    const lens = zoomEl.querySelector('[data-el="lens"]');
    lens.hidden = useFront || backCams.length < 2;
    if (!lens.hidden) {
      const i = Math.max(0, backCams.findIndex((d) => d.deviceId === lensId));
      lens.innerHTML = `렌즈<br>${i + 1}/${backCams.length}`;
    }
  }

  // ---------- 후면 렌즈 (초광각 고르기) ----------
  async function refreshLenses() {
    if (useFront || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      backCams = all.filter((d) => /back|rear|environment|후면|후방/i.test(d.label));
      const cur = stream?.getVideoTracks?.()[0]?.getSettings?.().deviceId;
      if (!lensId && cur) lensId = cur;
      // 처음 후면 카메라를 켤 때 초광각 렌즈가 있으면 그것으로 (가장 넓게 보이도록)
      if (!lensAutoTried) {
        lensAutoTried = true;
        const ultra = backCams.find((d) => ULTRA_WIDE.test(d.label));
        if (ultra && ultra.deviceId !== cur) { lensId = ultra.deviceId; startCamera(); return; }
      }
    } catch { /* 목록을 못 받으면 렌즈 버튼 없음 */ }
    renderZoom();
  }

  function nextLens() {
    if (backCams.length < 2) return;
    const i = backCams.findIndex((d) => d.deviceId === lensId);
    const next = backCams[(i + 1) % backCams.length];
    lensId = next.deviceId;
    toast(`렌즈 ${(i + 1) % backCams.length + 1}/${backCams.length}${ULTRA_WIDE.test(next.label) ? " (초광각)" : ""}`);
    pendingWidest = true;
    startCamera();
  }

  async function startCamera() {
    stopStream();
    updateStartButton();
    if (!navigator.mediaDevices?.getUserMedia) {
      showCenter(`<div class="cam-msg">이 브라우저에서는 카메라를 쓸 수 없어요.<br>
        <small>https:// 주소(GitHub Pages)에서 Chrome 또는 Safari 로 열어 주세요.</small></div>`);
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        // zoom: true → 확대/축소를 지원하는 카메라면 그 기능도 쓰겠다고 요청 (지원 안 하면 무시됨)
        // 4:3 비율 = 카메라 센서 전체를 쓰는 비율 (16:9 보다 위아래가 넓게 찍힘)
        video: {
          ...(!useFront && lensId ? { deviceId: { exact: lensId } } : { facingMode: useFront ? "user" : "environment" }),
          width: { ideal: 1280 }, height: { ideal: 960 }, aspectRatio: { ideal: 4 / 3 }, zoom: true,
          // 브라우저가 영상을 잘라 비율을 맞추지 않게 (카메라 센서가 찍는 화각 그대로 = 더 넓게)
          resizeMode: { ideal: "none" },
        },
      });
      if (destroyed) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      video.srcObject = s;
      bgVideo.srcObject = s;
      bgVideo.play().catch(() => {});
      video.classList.toggle("mirror", useFront);
      flipLabel.textContent = useFront ? "전면" : "후면";
      await video.play().catch(() => {});
      setupZoom();
      pendingWidest = true; // 처음에는 최대한 넓게(멀리) 보기
      applyVideoTransform();
      refreshLenses();
      if (!landmarker) showCenter(`<div class="cam-msg"><span class="spinner"></span>자세 인식 모델을 불러오는 중…<br><small>처음 한 번은 몇 초 걸려요</small></div>`);
      else showCenter("");
    } catch (e) {
      if (!useFront && lensId && e?.name === "OverconstrainedError") { lensId = null; startCamera(); return; }
      console.error(e);
      const denied = e?.name === "NotAllowedError" || e?.name === "SecurityError";
      const missing = e?.name === "NotFoundError" || e?.name === "OverconstrainedError";
      const msg = denied
        ? "자세를 분석하려면 카메라 권한이 필요해요.<br><small>주소창의 자물쇠(🔒) 또는 브라우저 설정에서 카메라를 허용해 주세요.</small>"
        : missing ? "사용할 수 있는 카메라를 찾지 못했어요." : `카메라를 열 수 없어요.<br><small>${esc(e?.message || e)}</small>`;
      feedbackEl.textContent = "카메라가 켜지면 자세 분석을 시작해요.";
      showCenter(`<div class="cam-msg">${msg}<br><button class="btn primary" data-act="retry">다시 시도</button></div>`);
      centerEl.querySelector('[data-act="retry"]').onclick = () => startCamera();
    }
    updateStartButton();
  }

  async function startModel() {
    try {
      landmarker = await loadDetector(Prefs.model);
      if (destroyed) return;
      if (stream) showCenter("");
    } catch (e) {
      console.error(e);
      if (destroyed) return;
      showCenter(`<div class="cam-msg">자세 인식 모델을 불러오지 못했어요.<br><small>인터넷 연결을 확인해 주세요.</small><br>
        <button class="btn primary" data-act="retry-model">다시 시도</button></div>`);
      centerEl.querySelector('[data-act="retry-model"]').onclick = () => {
        showCenter(`<div class="cam-msg"><span class="spinner"></span>자세 인식 모델을 불러오는 중…</div>`);
        startModel();
      };
    }
    updateStartButton();
  }

  // ---------- 화면 꺼짐 방지 / 다른 앱으로 전환 ----------
  async function keepAwake() {
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* 지원하지 않으면 무시 */ }
  }
  const onVisibility = () => {
    if (destroyed) return;
    if (document.visibilityState === "hidden" && phase !== "IDLE") {
      stopMeasuring(false);
      toast("화면을 벗어나서 측정을 멈췄어요. 다시 시작해 주세요.");
    }
    if (document.visibilityState === "visible") keepAwake();
  };
  document.addEventListener("visibilitychange", onVisibility);

  // ---------- 인식 루프 ----------
  function tick() {
    if (destroyed) return;
    raf = requestAnimationFrame(tick);
    // 개발용 시험 입력: window.__healthTestFeed 가 있으면 카메라 대신 그 관절 데이터를 사용 (일반 사용 시 없음)
    if (window.__healthTestFeed) { onFrame(window.__healthTestFeed()); return; }
    if (!landmarker || !stream || video.readyState < 2 || video.videoWidth === 0) return;
    if (video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    let f;
    try { f = detect(landmarker, video); } catch (e) { console.error(e); return; }
    f.skeleton = lm.smooth(f.skeleton);
    onFrame(f);
  }

  function onFrame(f) {
    const now = performance.now();
    const e = evaluate(template, f.skeleton);
    frame = f; ev = e;
    body = checkFullBody(template, f.skeleton, f.imageWidth, f.imageHeight);
    if (pendingWidest && f.imageWidth) { pendingWidest = false; goWidest(); }
    else if (dz < dzMin() - EPS) setDz(dz); // 화면 회전 등으로 범위가 바뀌면 맞춤
    updateShape(f);
    autoAdjustZoom(now);
    const live = { total: smoother.smooth("total", e.total) };
    for (const p of BODY_PARTS) live[p.key] = smoother.smooth(p.key, e.parts[p.key]);

    if (phase === "WAIT_BODY") {
      if (body.ok) {
        if (!bodySince) bodySince = now;
        if (now - bodySince >= BODY_STEADY_MS) beginRecording(f);
      } else bodySince = 0;
      if (phase === "WAIT_BODY" && now - waitStart > WAIT_BODY_MS) {
        stopMeasuring(false);
        toast(`몸 전체가 인식되지 않았어요. 빠진 부분: ${body.missing.join(", ")}`);
      }
    } else if (phase === "RECORDING" && session) {
      status = session.push(f.skeleton, e, now);
      if (status.reps > shownReps) { shownReps = status.reps; flashRep(status.lastRep); }
      if (status.done) finishMeasuring();
    }

    drawOverlay();
    if (now - lastUi > UI_INTERVAL_MS) {
      lastUi = now;
      renderLive(live);
      renderStatus();
      renderFeedback();
    }
  }

  // ---------- 몸 형체 · 거리 ----------
  /** 영상 → 화면 변환 (비디오는 화면을 꽉 채우도록(cover) 그려지므로 같은 비율로 맞춘다) */
  function viewOf(f) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const scale = Math.max(w / f.imageWidth, h / f.imageHeight) * dz;
    return { w, h, scale, ox: (w - f.imageWidth * scale) / 2, oy: (h - f.imageHeight * scale) / 2, mirror: useFront };
  }

  function updateShape(f) {
    userImg = {};
    for (const [j, p] of Object.entries(f.skeleton)) if (p.conf >= MIN_CONF) userImg[j] = p;
    if (!Object.keys(userImg).length) { maskSm.reset(); sil = null; shape = null; distance = null; return; }
    // 실제 몸 윤곽(마스크)이 있으면 그것을, 없으면 관절로 만든 몸 모양을 쓴다
    sil = maskSm.smooth(f.mask) || bodyField(userImg, f.imageWidth, f.imageHeight);
    shape = sil ? contour(sil) : null;
    distance = measureDistance(f);
  }

  /** 화면 속 몸 크기로 거리 판단: near(너무 가까움) · far(너무 멂) · ok */
  function measureDistance(f) {
    const box = shape?.box;
    if (!box) return null;
    const v = viewOf(f);
    const top = box.y1 * v.scale + v.oy, bot = box.y2 * v.scale + v.oy;
    const span = (bot - top) / v.h;
    let cx = ((box.x1 + box.x2) / 2) * v.scale + v.ox;
    if (v.mirror) cx = v.w - cx;
    const offset = (cx - v.w / 2) / v.w; // 음수 = 화면 왼쪽에 치우침
    const cut = top < v.h * 0.015 || bot > v.h * 0.985;
    const state = cut || span > DIST_NEAR ? "near" : span < DIST_FAR ? "far" : "ok";
    return { state, span, offset, cut };
  }

  function distanceChip() {
    const d = distance;
    if (!d) return "";
    let text, cls = d.state;
    if (d.state === "near") {
      text = d.cut ? "몸이 화면 밖으로 나갔어요 · 뒤로 물러나세요" : "조금 뒤로 물러나세요";
      if (atWidest()) text += " (가장 넓게 보는 중)";
    }
    else if (d.state === "far") text = d.span < 0.35 ? "한두 걸음 가까이 오세요" : "조금 더 가까이 오세요";
    else if (Math.abs(d.offset) > 0.22) { text = d.offset < 0 ? "화면 가운데로 → 이동" : "← 화면 가운데로 이동"; cls = "far"; }
    else text = "거리 좋아요";
    const meter = Math.round(Math.max(0, Math.min(1, d.span)) * 100);
    return `<div class="dist-chip ${cls}"><span class="dist-meter"><i style="height:${meter}%"></i></span>${esc(text)}${
      autoZoom && phase === "IDLE" && d.state !== "ok" && !(d.state === "near" && atWidest()) ? " · 자동 조절 중" : ""}</div>`;
  }

  // ---------- 그리기 ----------
  function drawOverlay() {
    const { ctx, w, h } = fitCanvas(canvas);
    const f = frame;
    if (!f || !f.imageWidth || !f.imageHeight) return;
    // 비디오는 화면을 꽉 채우도록(cover) 그려지므로 같은 비율로 좌표를 맞춘다
    const view = viewOf(f);
    const { scale, ox, oy } = view;
    const toScreen = (p) => {
      const x = p.x * scale + ox;
      return { x: useFront ? w - x : x, y: p.y * scale + oy };
    };
    const user = {};
    for (const [j, p] of Object.entries(f.skeleton)) if (p.conf >= MIN_CONF) user[j] = toScreen(p);

    if (phase === "RECORDING" && guide) drawGuides(ctx, toScreen, scale);

    // 기준 자세 형체 (흰색): 사람 위치·크기에 맞춰 겹쳐 보여 줌
    const ref = RefAligner.align(template, userImg);
    if (ref) {
      const rf = bodyField(ref, f.imageWidth, f.imageHeight, 80);
      if (rf) {
        ctx.globalAlpha = phase === "RECORDING" ? 0.45 : 0.85;
        drawSilhouette(ctx, rf, contour(rf), view, REF_STYLE);
        ctx.globalAlpha = 1;
      }
    }

    // 사용자 형체 (파랑, 기준선을 벗어나면 빨강) + 관절 위치(부위 점수 색)
    if (sil && shape) {
      const out = phase === "RECORDING" && status && (!status.frame.ok || status.tracks.some((r) => r.dev != null && !r.ok));
      drawSilhouette(ctx, sil, shape, view, out ? BODY_OUT : BODY_OK);
    }
    ctx.globalAlpha = 0.85;
    drawSkeleton(ctx, user, 2, partColors(ev), "rgba(255,255,255,0.9)");
    ctx.globalAlpha = 1;
  }

  function drawGuides(ctx, toScreen, scale) {
    const g = guide;
    const live = status?.tracks || [];
    ctx.save();
    ctx.setLineDash([10, 8]);

    // 위치 테두리
    const outFrame = status && !status.frame.ok;
    const a = toScreen({ x: g.box.x1, y: g.box.y1 }), b = toScreen({ x: g.box.x2, y: g.box.y2 });
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = outFrame ? OUT : "rgba(255,255,255,0.7)";
    ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));

    // 동작 경로
    g.tracks.forEach((t, i) => {
      const r = live[i];
      const bad = r && r.dev != null && !r.ok;
      const tolPx = t.tol * g.torso * scale;
      ctx.lineWidth = 3;
      ctx.strokeStyle = bad ? OUT : GUIDE;
      ctx.fillStyle = bad ? OUT_FILL : GUIDE_FILL;
      if (t.type === "vertical") {
        const top = toScreen({ x: t.x0, y: g.box.y1 }), bot = toScreen({ x: t.x0, y: g.box.y2 });
        ctx.fillRect(top.x - tolPx, top.y, tolPx * 2, bot.y - top.y);
        ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(bot.x, bot.y); ctx.stroke();
      } else if (t.type === "anchor") {
        const c = toScreen(t.p0);
        ctx.beginPath(); ctx.arc(c.x, c.y, Math.max(tolPx, 8), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      } else if (r?.line) {
        const p1 = toScreen(r.line.a), p2 = toScreen(r.line.b);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      }
    });

    // 지나온 자취 (초록 = 기준선 안, 빨강 = 벗어남)
    ctx.setLineDash([]);
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    const trail = session?.trail || [];
    for (let k = 1; k < trail.length; k++) {
      const p = trail[k - 1], q = trail[k];
      if (p.i !== q.i) continue;
      const s1 = toScreen(p), s2 = toScreen(q);
      ctx.strokeStyle = q.ok ? Good : Bad;
      ctx.globalAlpha = 0.35 + 0.65 * (k / trail.length);
      ctx.beginPath(); ctx.moveTo(s1.x, s1.y); ctx.lineTo(s2.x, s2.y); ctx.stroke();
    }
    ctx.restore();
  }

  // ---------- 글자 영역 ----------
  function renderLive(live) {
    const total = live.total ?? null;
    liveEl.innerHTML =
      `<div class="live-total" style="background:${scoreColor(total)}"><span>종합</span><b>${total ?? "–"}</b></div>` +
      BODY_PARTS.map((p) => {
        const v = live[p.key] ?? null;
        return `<div class="live-part"><span>${p.label}</span><b style="color:${scoreColor(v)}">${v ?? "–"}</b></div>`;
      }).join("");
  }

  function renderStatus() {
    if (phase === "RECORDING" && status) {
      const head = status.mode === "hold"
        ? `<b>버티기 ${status.remainingSec}초</b> 남음`
        : `<b>${status.reps} / ${status.target}회</b>`;
      const bar = status.mode === "hold" ? 1 - status.remainingSec / motion.seconds : status.progress;
      statusEl.innerHTML = `<div class="rec-chip"><span class="rec-dot"></span>${head}
        <div class="rec-bar"><div style="width:${Math.round(Math.max(0, Math.min(1, bar)) * 100)}%"></div></div></div>`;
      return;
    }
    if (!frame) { statusEl.innerHTML = ""; return; }
    statusEl.innerHTML = (body?.ok
      ? `<div class="body-chip ok">✓ 몸 전체 인식됨</div>`
      : `<div class="body-chip">몸 전체가 보이게 서 주세요 · 안 보임: ${esc(body?.missing.join(", ") || "")}</div>`) + distanceChip();
  }

  function renderFeedback() {
    let html = "";
    if (phase === "WAIT_BODY") {
      html = `<div>몸 전체(머리~발목)가 화면에 들어오면 기준선을 고정하고 측정을 시작해요.</div>`;
      if (body && !body.ok) html += `<div class="fb-issue">안 보이는 부분: ${esc(body.missing.join(", "))} → 카메라에서 조금 더 떨어지세요.</div>`;
      feedbackEl.innerHTML = html;
      return;
    }
    if (phase === "RECORDING" && status) {
      const warns = [];
      if (!status.frame.ok) {
        warns.push(status.frame.reason === "view"
          ? ["몸 일부가 화면 밖으로 나갔어요", "카메라에서 조금 더 떨어지세요."]
          : ["위치 테두리를 벗어났어요", "처음 선 자리로 돌아와 제자리에서 동작하세요."]);
      }
      for (const r of status.tracks) {
        if (r.dev != null && !r.ok) warns.push([`${r.track.label}: ${r.dir}${r.track.type === "inline" ? "" : "으로 벗어났어요"}`, r.track.advice]);
      }
      if (warns.length) {
        html = warns.slice(0, 2).map(([w, a]) => `<div class="fb-issue">⚠ ${esc(w)} (감점)</div><div>→ ${esc(a)}</div>`).join("");
      } else if (guide.tracks.length) {
        html = `<div class="fb-good">기준선 안에서 움직이고 있어요 👍</div>`;
      }
      const issue = ev?.issues?.[0];
      if (issue && warns.length < 2) html += `<div class="fb-issue">⚠ ${esc(issue.issue)}</div><div>→ ${esc(issue.advice)}</div>`;
      if (!html) html = `<div class="fb-good">좋아요! 기준 자세와 잘 맞아요.</div>`;
      feedbackEl.innerHTML = html;
      return;
    }
    const issues = (ev?.issues || []).slice(0, 2);
    const hidden = ev?.notVisible?.length || 0;
    if (!frame || ev?.total == null) html = `<div>사람을 찾는 중… 몸 전체가 보이게 서 주세요.</div>`;
    else if (!issues.length) html = `<div class="fb-good">좋아요! 기준 자세와 잘 맞아요.</div>`;
    else html = issues.map((r) => `<div class="fb-issue">⚠ ${esc(r.issue)}</div><div>→ ${esc(r.advice)}</div>`).join("");
    if (hidden > 0 && ev?.total != null) html += `<div class="fb-hidden">일부 관절이 화면에 잘 안 보여요 (${hidden} 항목 제외)</div>`;
    feedbackEl.innerHTML = html;
  }

  function flashRep(rep) {
    if (!rep) return;
    const ded = rep.deductions.reduce((a, d) => a + d.amount, 0);
    flashEl.innerHTML = `<span style="background:${scoreColor(rep.score)}">✓ ${rep.index}회 · ${rep.score ?? "–"}점${ded ? ` (감점 -${ded})` : ""}</span>`;
    flashEl.classList.add("show");
    later(() => flashEl.classList.remove("show"), 1400);
  }

  // ---------- 측정: 카운트다운 → 전신 인식 → 기준선 고정 → 반복 측정 ----------
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }

  function startCountdown() {
    phase = "COUNTDOWN";
    updateStartButton();
    [3, 2, 1].forEach((n, i) => later(() => showCenter(`<div class="countdown">${n}</div>`), i * 1000));
    later(() => {
      showCenter("");
      phase = "WAIT_BODY";
      waitStart = performance.now();
      bodySince = 0;
      updateStartButton();
    }, 3000);
  }

  function beginRecording(f) {
    guide = calibrate(template, motion, f.skeleton, f.imageWidth, f.imageHeight);
    if (!guide) return;
    session = new MeasureSession(template, motion, guide, { reps: repTarget });
    shownReps = 0;
    status = null;
    phase = "RECORDING";
    updateStartButton();
    flashEl.innerHTML = `<span style="background:#1F6F5C">기준선 고정 · 측정 시작!</span>`;
    flashEl.classList.add("show");
    later(() => flashEl.classList.remove("show"), 1200);
    if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(80);
  }

  function finishMeasuring() {
    const res = session?.result(ex.id);
    resetPhase();
    if (!res) {
      toast(motion.mode === "hold"
        ? "자세가 인식되지 않았어요. 몸 전체가 화면에 들어오게 해 주세요."
        : "동작이 감지되지 않았어요. 안내된 방향으로 서서 끝까지 내려갔다 올라와 주세요.");
      return;
    }
    SessionStore.last = res;
    nav.go(`#/result/${ex.id}`, { replace: true });
  }

  /** 측정 멈추기. keepResult = 이미 센 회차가 있으면 결과로 보여 주기 */
  function stopMeasuring(keepResult) {
    if (phase === "RECORDING" && keepResult && session?.reps.length) { finishMeasuring(); return; }
    resetPhase();
  }

  function resetPhase() {
    timers.forEach(clearTimeout);
    timers = [];
    phase = "IDLE";
    session = null;
    guide = null;
    status = null;
    showCenter("");
    flashEl.classList.remove("show");
    updateStartButton();
  }

  // ---------- 화면 고정: 확대/스크롤/당겨서 새로고침 막기 ----------
  const vpMeta = document.querySelector('meta[name="viewport"]');
  const vpOld = vpMeta?.getAttribute("content");
  vpMeta?.setAttribute("content", "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover");
  const blockGesture = (e) => e.preventDefault();
  const blockMultiTouch = (e) => { if (e.touches.length > 1) e.preventDefault(); };
  document.addEventListener("gesturestart", blockGesture, { passive: false });   // 아이폰 두 손가락 확대
  document.addEventListener("touchmove", blockMultiTouch, { passive: false });
  const onResize = () => { if (!destroyed && dz < dzMin() - EPS) setDz(dz); };
  window.addEventListener("resize", onResize);

  // ---------- 시작 ----------
  startCamera();
  startModel();
  keepAwake();
  raf = requestAnimationFrame(tick);

  return function destroy() {
    destroyed = true;
    cancelAnimationFrame(raf);
    timers.forEach(clearTimeout);
    stopStream();
    video.srcObject = null;
    bgVideo.srcObject = null;
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("gesturestart", blockGesture);
    document.removeEventListener("touchmove", blockMultiTouch);
    window.removeEventListener("resize", onResize);
    if (vpOld) vpMeta.setAttribute("content", vpOld);
    wakeLock?.release?.().catch(() => {});
    smoother.reset();
  };
}
