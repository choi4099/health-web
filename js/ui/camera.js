// 카메라 화면: 실시간 자세 인식 + 기준 자세 겹쳐 보기 + 5초 측정 (안드로이드 CameraScreen.kt 이식)
import { BODY_PARTS } from "../pose/model.js";
import { MIN_CONF, ScoreSmoother, evaluate } from "../pose/scorer.js";
import { detect, loadDetector } from "../pose/detector.js";
import { Bad, Icons, Prefs, RefAligner, drawSkeleton, esc, fitCanvas, partColors, scoreColor, toast } from "./common.js";

/** 측정 결과를 결과 화면으로 넘기는 저장소 */
export const SessionStore = { last: null };

const RECORD_MS = 5000;
const UI_INTERVAL_MS = 120; // 글자 영역은 초당 약 8번만 갱신 (깜빡임 방지)

export function CameraScreen(root, ex, nav) {
  const template = ex.template;
  let useFront = true;
  let stream = null;
  let landmarker = null;
  let raf = 0;
  let lastVideoTime = -1;
  let phase = "IDLE"; // IDLE · COUNTDOWN · RECORDING
  let collected = [];
  let timers = [];
  let destroyed = false;
  let wakeLock = null;
  let lastUi = 0;
  let frame = null, ev = null;
  const smoother = new ScoreSmoother();

  root.innerHTML = `
    <div class="cam">
      <video class="cam-video mirror" playsinline muted autoplay></video>
      <canvas class="cam-overlay"></canvas>
      <div class="cam-top">
        <div class="cam-bar">
          <button class="icon-btn light" data-act="back" aria-label="뒤로">${Icons.back}</button>
          <div class="cam-title">
            <div class="cam-name">${esc(ex.name)}</div>
            <div class="cam-guide">${esc(template.view.guide)} · ${esc(template.keyPosition)}</div>
          </div>
          <button class="icon-btn light" data-act="switch" aria-label="카메라 전환">${Icons.switchCam}</button>
        </div>
        <div class="live" data-el="live"></div>
      </div>
      <div class="cam-center" data-el="center"></div>
      <div class="cam-bottom">
        <div class="feedback" data-el="feedback">카메라와 자세 인식 모델을 준비하고 있어요…</div>
        <button class="btn primary big" data-act="start" disabled>준비 중…</button>
      </div>
    </div>`;

  const $ = (sel) => root.querySelector(sel);
  const video = $(".cam-video");
  const canvas = $(".cam-overlay");
  const liveEl = $('[data-el="live"]');
  const centerEl = $('[data-el="center"]');
  const feedbackEl = $('[data-el="feedback"]');
  const startBtn = $('[data-act="start"]');

  renderLive({});

  root.querySelector('[data-act="back"]').onclick = () => nav.back(`#/ex/${ex.id}`);
  root.querySelector('[data-act="switch"]').onclick = () => {
    if (phase !== "IDLE") return;
    useFront = !useFront;
    smoother.reset();
    startCamera();
  };
  startBtn.onclick = () => { if (phase === "IDLE" && isReady()) startCountdown(); };

  const isReady = () => !!(stream && landmarker);

  function updateStartButton() {
    startBtn.disabled = !isReady() || phase !== "IDLE";
    startBtn.textContent = phase !== "IDLE" ? "측정 중…" : isReady() ? "측정 시작 (5초)" : "준비 중…";
  }

  function showCenter(html, cls = "") {
    centerEl.className = `cam-center ${cls}`;
    centerEl.innerHTML = html;
  }

  // ---------- 카메라 ----------
  function stopStream() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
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
        video: { facingMode: useFront ? "user" : "environment", width: { ideal: 1280 }, height: { ideal: 960 } },
      });
      if (destroyed) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      video.srcObject = s;
      video.classList.toggle("mirror", useFront);
      await video.play().catch(() => {});
      if (!landmarker) showCenter(`<div class="cam-msg"><span class="spinner"></span>자세 인식 모델을 불러오는 중…<br><small>처음 한 번은 몇 초 걸려요</small></div>`);
      else showCenter("");
    } catch (e) {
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

  // ---------- 화면 꺼짐 방지 ----------
  async function keepAwake() {
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* 지원하지 않으면 무시 */ }
  }
  const onVisibility = () => { if (document.visibilityState === "visible" && !destroyed) keepAwake(); };
  document.addEventListener("visibilitychange", onVisibility);

  // ---------- 인식 루프 ----------
  function tick() {
    if (destroyed) return;
    raf = requestAnimationFrame(tick);
    if (!landmarker || !stream || video.readyState < 2 || video.videoWidth === 0) return;
    if (video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    let f;
    try { f = detect(landmarker, video); } catch (e) { console.error(e); return; }
    onFrame(f);
  }

  function onFrame(f) {
    const e = evaluate(template, f.skeleton);
    frame = f; ev = e;
    const live = { total: smoother.smooth("total", e.total) };
    for (const p of BODY_PARTS) live[p.key] = smoother.smooth(p.key, e.parts[p.key]);
    if (phase === "RECORDING" && e.total != null) collected.push(e);
    drawOverlay();
    const now = performance.now();
    if (now - lastUi > UI_INTERVAL_MS) {
      lastUi = now;
      renderLive(live);
      renderFeedback();
    }
  }

  function drawOverlay() {
    const { ctx, w, h } = fitCanvas(canvas);
    const f = frame;
    if (!f || !f.imageWidth || !f.imageHeight) return;
    // 비디오는 화면을 꽉 채우도록(cover) 그려지므로 같은 비율로 좌표를 맞춘다
    const scale = Math.max(w / f.imageWidth, h / f.imageHeight);
    const ox = (w - f.imageWidth * scale) / 2;
    const oy = (h - f.imageHeight * scale) / 2;
    const user = {};
    for (const [j, p] of Object.entries(f.skeleton)) {
      if (p.conf < MIN_CONF) continue;
      const x = p.x * scale + ox;
      user[j] = { x: useFront ? w - x : x, y: p.y * scale + oy };
    }
    const ref = RefAligner.align(template, user);
    if (ref) drawSkeleton(ctx, ref, 7, () => "rgba(255,255,255,0.45)");
    drawSkeleton(ctx, user, 3.5, partColors(ev), "#FFFFFF");
  }

  function renderLive(live) {
    const total = live.total ?? null;
    liveEl.innerHTML =
      `<div class="live-total" style="background:${scoreColor(total)}"><span>종합</span><b>${total ?? "–"}</b></div>` +
      BODY_PARTS.map((p) => {
        const v = live[p.key] ?? null;
        return `<div class="live-part"><span>${p.label}</span><b style="color:${scoreColor(v)}">${v ?? "–"}</b></div>`;
      }).join("");
  }

  function renderFeedback() {
    const issues = (ev?.issues || []).slice(0, 2);
    const hidden = ev?.notVisible?.length || 0;
    let html;
    if (!frame || ev?.total == null) html = `<div>사람을 찾는 중… 몸 전체가 보이게 서 주세요.</div>`;
    else if (!issues.length) html = `<div class="fb-good">좋아요! 기준 자세와 잘 맞아요.</div>`;
    else html = issues.map((r) => `<div class="fb-issue">⚠ ${esc(r.issue)}</div><div>→ ${esc(r.advice)}</div>`).join("");
    if (hidden > 0 && ev?.total != null) html += `<div class="fb-hidden">일부 관절이 화면에 잘 안 보여요 (${hidden} 항목 제외)</div>`;
    feedbackEl.innerHTML = html;
  }

  // ---------- 측정: 3초 카운트다운 → 5초 기록 → 가장 좋은 순간을 결과로 ----------
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }

  function startCountdown() {
    phase = "COUNTDOWN";
    updateStartButton();
    [3, 2, 1].forEach((n, i) => later(() => showCenter(`<div class="countdown">${n}</div>`), i * 1000));
    later(startRecording, 3000);
  }

  function startRecording() {
    collected = [];
    phase = "RECORDING";
    showCenter(`<div class="recording" style="color:${Bad}">● 측정 중 – 기준 자세를 유지하세요</div>`);
    later(finishRecording, RECORD_MS);
  }

  function finishRecording() {
    const frames = collected;
    collected = [];
    phase = "IDLE";
    showCenter("");
    updateStartButton();
    if (!frames.length) {
      toast("몸이 인식되지 않았어요. 몸 전체가 화면에 들어오게 해 주세요.");
      return;
    }
    const best = frames.reduce((b, x) => (x.total > b.total ? x : b));
    const averageTotal = Math.round(frames.reduce((a, x) => a + x.total, 0) / frames.length);
    SessionStore.last = { exerciseId: ex.id, best, averageTotal, frames: frames.length };
    nav.go(`#/result/${ex.id}`, { replace: true });
  }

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
    document.removeEventListener("visibilitychange", onVisibility);
    wakeLock?.release?.().catch(() => {});
    smoother.reset();
  };
}
