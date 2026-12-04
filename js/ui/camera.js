// 카메라 화면: 전신 인식 → 기준선(동작 경로·위치 테두리) 고정 → 반복 횟수 측정
import { BODY_PARTS } from "../pose/model.js";
import { MIN_CONF, ScoreSmoother, evaluate } from "../pose/scorer.js";
import { detect, loadDetector } from "../pose/detector.js";
import { motionOf } from "../pose/motion.js";
import { MeasureSession, calibrate, checkFullBody } from "../pose/session.js";
import {
  Bad, Good, Icons, LandmarkSmoother, Prefs, RefAligner, drawSkeleton, esc, fitCanvas, partColors, scoreColor, toast,
} from "./common.js";

/** 측정 결과를 결과 화면으로 넘기는 저장소 */
export const SessionStore = { last: null };

const UI_INTERVAL_MS = 120;     // 글자 영역은 초당 약 8번만 갱신 (깜빡임 방지)
const BODY_STEADY_MS = 500;     // 몸 전체가 이 시간 동안 보이면 기준선 고정
const WAIT_BODY_MS = 15000;     // 카운트다운 뒤 몸 전체를 기다리는 최대 시간
const GUIDE = "rgba(255,255,255,0.9)";
const GUIDE_FILL = "rgba(255,255,255,0.13)";
const OUT = "rgba(217,72,59,0.95)";
const OUT_FILL = "rgba(217,72,59,0.18)";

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
        <div class="cam-status" data-el="status"></div>
      </div>
      <div class="rep-flash" data-el="flash"></div>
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
  const statusEl = $('[data-el="status"]');
  const flashEl = $('[data-el="flash"]');
  const centerEl = $('[data-el="center"]');
  const feedbackEl = $('[data-el="feedback"]');
  const startBtn = $('[data-act="start"]');

  renderLive({});

  $('[data-act="back"]').onclick = () => nav.back(`#/ex/${ex.id}`);
  $('[data-act="switch"]').onclick = () => {
    if (phase !== "IDLE") return;
    useFront = !useFront;
    smoother.reset();
    lm.reset();
    startCamera();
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
    } else {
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

  // ---------- 그리기 ----------
  function drawOverlay() {
    const { ctx, w, h } = fitCanvas(canvas);
    const f = frame;
    if (!f || !f.imageWidth || !f.imageHeight) return;
    // 비디오는 화면을 꽉 채우도록(cover) 그려지므로 같은 비율로 좌표를 맞춘다
    const scale = Math.max(w / f.imageWidth, h / f.imageHeight);
    const ox = (w - f.imageWidth * scale) / 2;
    const oy = (h - f.imageHeight * scale) / 2;
    const toScreen = (p) => {
      const x = p.x * scale + ox;
      return { x: useFront ? w - x : x, y: p.y * scale + oy };
    };
    const user = {};
    for (const [j, p] of Object.entries(f.skeleton)) if (p.conf >= MIN_CONF) user[j] = toScreen(p);

    if (phase === "RECORDING" && guide) drawGuides(ctx, toScreen, scale);
    const ref = RefAligner.align(template, user);
    if (ref) drawSkeleton(ctx, ref, 7, () => (phase === "RECORDING" ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.45)"));
    drawSkeleton(ctx, user, 3.5, partColors(ev), "#FFFFFF");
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
    statusEl.innerHTML = body?.ok
      ? `<div class="body-chip ok">✓ 몸 전체 인식됨</div>`
      : `<div class="body-chip">몸 전체가 보이게 서 주세요 · 안 보임: ${esc(body?.missing.join(", ") || "")}</div>`;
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
