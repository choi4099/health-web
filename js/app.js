// 화면 이동(목록 → 상세 → 카메라 → 결과, 설정) — 안드로이드 MainActivity.kt + 화면들 이식
import { BODY_PARTS } from "./pose/model.js";
import { describeRule } from "./pose/scorer.js";
import { describeMotion, motionOf } from "./pose/motion.js";
import { CATEGORIES, DIFFICULTIES, Exercises } from "./data/exercises.js";
import { CameraScreen, SessionStore } from "./ui/camera.js";
import {
  Good, Bad, Brand, Icons, MODEL_OPTIONS, Prefs, REP_OPTIONS, difficultyBadge, drawReferencePreview, esc, scoreColor, toast,
} from "./ui/common.js";

export const APP_VERSION = "1.4.1";
const app = document.getElementById("app");

// ==================== 라우터 (주소 뒤의 #/... 로 화면 구분) ====================
const nav = {
  depth: () => history.state?.d ?? 0,
  go(hash, { replace = false } = {}) {
    if (replace) history.replaceState({ d: nav.depth() }, "", hash);
    else history.pushState({ d: nav.depth() + 1 }, "", hash);
    render();
  },
  /** 앱 안에서 이동해 온 경우 브라우저 뒤로가기, 아니면 상위 화면으로 */
  back(fallback = "#/") {
    if (nav.depth() > 0) history.back();
    else nav.go(fallback, { replace: true });
  },
  /** 목록으로 돌아가기 */
  home() {
    const d = nav.depth();
    if (d > 0 && sessionStorage.getItem("health.root") === "list") history.go(-d);
    else nav.go("#/", { replace: true });
  },
};

let cleanup = null;
let pendingReload = false;

function applyUpdate() {
  try { sessionStorage.setItem("health.updated", "1"); } catch { /* 무시 */ }
  location.reload();
}

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, "");
  const [name, id] = h.split("/");
  return { name: name || "list", id: id ? Number(id) : null };
}

function render() {
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  const { name, id } = parseRoute();
  if (pendingReload && !["camera", "result"].includes(name)) return applyUpdate();
  const ex = id ? Exercises.byId(id) : null;
  document.body.classList.toggle("dark-screen", name === "camera");
  window.scrollTo(0, 0);
  if ((name === "ex" || name === "camera" || name === "result") && !ex) return renderList();
  switch (name) {
    case "ex": return renderDetail(ex);
    case "camera": cleanup = CameraScreen(app, ex, nav); return;
    case "result": return renderResult(ex);
    case "settings": return renderSettings();
    default: return renderList();
  }
}

window.addEventListener("popstate", render);

const topBar = (title, { back = null, actions = "" } = {}) => `
  <header class="topbar ${back ? "" : "brand"}">
    ${back ? `<button class="icon-btn" data-act="back" aria-label="뒤로">${Icons.back}</button>` : ""}
    <h1>${esc(title)}</h1>
    <div class="actions">${actions}</div>
  </header>`;

function bindBack(fallback) {
  app.querySelector('[data-act="back"]')?.addEventListener("click", () => nav.back(fallback));
}

// ==================== 동작 목록 ====================
const listState = { cat: null, diff: null, query: "", scrollY: 0 };

function renderList() {
  const s = listState;
  const chip = (active, label, act, val) =>
    `<button class="chip ${active ? "on" : ""}" data-${act}="${val}">${esc(label)}</button>`;
  app.innerHTML = `
    ${topBar("헬스", { actions: `<button class="icon-btn" data-act="settings" aria-label="설정">${Icons.settings}</button>` })}
    <main class="list-page">
      <div class="stats">
        <div class="stat"><span>전체</span><b>${Exercises.all.length}</b></div>
        ${CATEGORIES.map((c) => `<div class="stat"><span>${c.label}</span><b>${Exercises.count(c)}</b></div>`).join("")}
      </div>
      <div class="filters">
        <div class="chips">
          ${chip(s.cat == null, "전체", "cat", "")}
          ${CATEGORIES.map((c) => chip(s.cat === c.key, c.label, "cat", c.key)).join("")}
        </div>
        <div class="chips">
          ${chip(s.diff == null, "모든 난이도", "diff", "")}
          ${DIFFICULTIES.map((d) => chip(s.diff === d.key, d.label, "diff", d.key)).join("")}
        </div>
        <label class="search">
          ${Icons.search}
          <input type="search" placeholder="동작 또는 근육 이름 (예: 스쿼트, 광배근)" value="${esc(s.query)}" aria-label="검색">
        </label>
      </div>
      <div data-el="results"></div>
    </main>`;

  const resultsEl = app.querySelector('[data-el="results"]');
  const drawResults = () => {
    const q = s.query.trim();
    const filtered = Exercises.all.filter((e) =>
      (s.cat == null || e.category.key === s.cat) &&
      (s.diff == null || e.difficulty.key === s.diff) &&
      (!q || e.name.includes(q) || e.primaryMuscles.includes(q)));
    const groups = new Map();
    for (const e of filtered) {
      const k = `${e.category.label} · ${e.subGroup}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    let html = `<div class="count">${filtered.length}개 동작</div>`;
    if (!filtered.length) html += `<p class="empty">조건에 맞는 동작이 없어요. 필터를 바꿔 보세요.</p>`;
    for (const [k, group] of groups) {
      html += `<h2 class="group">${esc(k)}  (${group.length})</h2>`;
      html += group.map((e) => `
        <a class="row" href="#/ex/${e.id}" data-id="${e.id}">
          <div class="row-main">
            <div class="row-title">${esc(e.name)} ${difficultyBadge(e.difficulty)}</div>
            <div class="row-sub">주동근: ${esc(e.primaryMuscles)}  ·  촬영: ${e.template.view.label}</div>
          </div>
          <span class="chev">${Icons.chevron}</span>
        </a>`).join("");
    }
    resultsEl.innerHTML = html;
  };
  drawResults();

  app.querySelector('[data-act="settings"]').onclick = () => nav.go("#/settings");
  app.querySelectorAll("[data-cat]").forEach((b) => b.onclick = () => {
    const v = b.dataset.cat || null;
    s.cat = v && s.cat === v ? null : v;
    s.scrollY = window.scrollY;
    renderList();
  });
  app.querySelectorAll("[data-diff]").forEach((b) => b.onclick = () => {
    const v = b.dataset.diff || null;
    s.diff = v && s.diff === v ? null : v;
    s.scrollY = window.scrollY;
    renderList();
  });
  app.querySelector(".search input").addEventListener("input", (e) => { s.query = e.target.value; drawResults(); });
  resultsEl.addEventListener("click", (e) => {
    const a = e.target.closest("a.row");
    if (!a) return;
    e.preventDefault();
    s.scrollY = window.scrollY;
    nav.go(`#/ex/${a.dataset.id}`);
  });
  requestAnimationFrame(() => window.scrollTo(0, s.scrollY));
}

// ==================== 동작 상세 ====================
function section(title, body) {
  return `<section class="card"><h3>${title}</h3>${body}</section>`;
}

function renderDetail(ex) {
  const t = ex.template;
  const md = describeMotion(motionOf(t.id), Prefs.reps);
  app.innerHTML = `
    ${topBar(ex.name, { back: true })}
    <main class="page with-bottom">
      <div class="meta"><span class="meta-cat">${ex.category.label} · ${esc(ex.subGroup)}</span> ${difficultyBadge(ex.difficulty)}</div>
      ${section("발달 근육", `<p><b>주동근: ${esc(ex.primaryMuscles)}</b></p><p class="muted">보조근: ${esc(ex.secondaryMuscles)}</p>`)}
      ${section("운동 효과", `<p class="desc">${esc(ex.description)}</p>`)}
      ${section(`기준 자세 (${t.view.label} 촬영 · ${esc(t.keyPosition)})`, `
        <canvas class="ref-preview" aria-label="기준 자세 그림"></canvas>
        <p class="small muted">촬영 방법: ${esc(t.view.guide)}. 몸 전체가 화면에 들어오게 2~3m 떨어지세요.</p>`)}
      ${section("평가 항목", `<ul class="rules">${t.rules.map((r) => `<li>${esc(describeRule(r))}</li>`).join("")}</ul>`)}
      ${section("측정 방법", `
        <p><b>${esc(md.how)}</b></p>
        <ul class="rules">
          <li>몸 전체가 인식되면 그 위치를 기준으로 선을 고정합니다.</li>
          ${md.lines.map((l) => `<li>동작 경로 – ${esc(l)}</li>`).join("")}
          <li>위치 – ${esc(md.frame)}</li>
          <li>선을 벗어나면 그 회차 점수에서 감점돼요.</li>
        </ul>`)}
    </main>
    <div class="bottom-bar">
      <button class="btn primary big" data-act="start">${Icons.camera}<span>카메라로 자세 체크</span></button>
    </div>`;
  bindBack("#/");
  app.querySelector('[data-act="start"]').onclick = () => nav.go(`#/camera/${ex.id}`);
  const canvas = app.querySelector(".ref-preview");
  const draw = () => drawReferencePreview(canvas, t);
  draw();
  window.addEventListener("resize", draw);
  cleanup = () => window.removeEventListener("resize", draw);
}

// ==================== 결과 ====================
function grade(total) {
  if (total == null) return "측정 불가";
  if (total >= 90) return "아주 좋아요";
  if (total >= 75) return "좋아요";
  if (total >= 60) return "조금만 다듬어요";
  return "자세 교정이 필요해요";
}

function renderResult(ex) {
  const result = SessionStore.last?.exerciseId === ex.id ? SessionStore.last : null;
  if (!result) {
    app.innerHTML = `${topBar(`${ex.name} 결과`, { back: true })}
      <main class="page center-msg"><p>측정 결과가 없어요.</p>
      <button class="btn primary" data-act="retry">측정하러 가기</button></main>`;
    bindBack(`#/ex/${ex.id}`);
    app.querySelector('[data-act="retry"]').onclick = () => nav.go(`#/camera/${ex.id}`, { replace: true });
    return;
  }
  const reps = result.reps;
  const isHold = result.mode === "hold";
  const sub = isHold
    ? `${result.seconds}초 버티기 평균 점수`
    : `${reps.length}회 측정${reps.length < result.target ? ` (목표 ${result.target}회)` : ""} · 최고 ${result.best}점 · 최저 ${result.worst}점`;

  // 문제점 모으기: 같은 문제는 한 번만, 몇 회차에서 나왔는지 함께 표시
  const groups = new Map();
  const add = (key, item, rep) => {
    const g = groups.get(key) || { ...item, reps: [], dedSum: 0 };
    g.reps.push(rep);
    if (item.amount) {
      g.dedSum += item.amount;
      if (item.amount > (g.worstAmount ?? 0)) { g.worstAmount = item.amount; g.issue = item.issue; }
    } else if ((item.score ?? 101) < (g.worstScore ?? 101)) { g.worstScore = item.score; g.issue = item.issue; }
    groups.set(key, g);
  };
  for (const r of reps) {
    for (const d of r.deductions) add(d.key, { kind: "ded", issue: d.issue, advice: d.advice, amount: d.amount }, r.index);
    for (const x of r.form.issues || []) add(`rule:${x.rule.label}:${x.sideLabel || ""}`, { kind: "rule", issue: x.issue, advice: x.advice, score: x.score }, r.index);
  }
  const issues = [...groups.values()].sort((a, b) =>
    (b.dedSum - a.dedSum) || (b.reps.length - a.reps.length) || ((a.worstScore ?? 101) - (b.worstScore ?? 101)));
  const when = (g) => isHold ? "" : ` · ${reps.length}회 중 ${g.reps.length}회 (${g.reps.join("·")}회차)`;

  // 세부 측정값: 회차 평균
  const base = reps[0].form.results;
  const detailRows = base.map((r0, i) => {
    const ms = reps.map((r) => r.form.results[i]?.measured).filter((x) => x != null);
    const ss = reps.map((r) => r.form.results[i]?.score).filter((x) => x != null);
    const m = ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null;
    const s = ss.length ? Math.round(ss.reduce((a, b) => a + b, 0) / ss.length) : null;
    return `<tr><td>${r0.rule.part.label} · ${esc(r0.rule.label)}${r0.sideLabel && reps.length === 1 ? ` (${r0.sideLabel})` : ""}</td>
      <td>${m != null ? `${m}°` : "–"}</td><td style="color:${scoreColor(s)}">${s != null ? `${s}점` : "제외"}</td></tr>`;
  }).join("");
  const hidden = [...new Set(reps.flatMap((r) => (r.form.notVisible || []).map((x) => x.rule.label)))];

  app.innerHTML = `
    ${topBar(`${ex.name} 결과`, { back: true })}
    <main class="page">
      <div class="score-head">
        <div class="score-circle" style="background:${scoreColor(result.total)}"><b>${result.total}</b><span>종합 점수</span></div>
        <div>
          <div class="grade">${grade(result.total)}</div>
          <div class="small muted">${sub}</div>
          <div class="small muted">자세 점수 − 경로·위치 감점</div>
        </div>
      </div>
      ${isHold ? "" : section("회차별 점수", reps.map((r) => {
        const ded = r.deductions.reduce((a, d) => a + d.amount, 0);
        return `<div class="bar-row"><span class="bar-label">${r.index}회</span>
          <div class="bar"><div style="width:${r.score}%;background:${scoreColor(r.score)}"></div></div>
          <span class="bar-val">${r.score}점</span></div>
          ${ded ? `<div class="rep-ded">자세 ${r.form.total}점 · 감점 -${ded} (${esc(r.deductions.map((d) => `${d.label} -${d.amount}`).join(", "))})</div>` : ""}`;
      }).join(""))}
      ${section("부위별 점수", BODY_PARTS.map((p) => {
        const v = result.parts[p.key];
        return `<div class="bar-row"><span class="bar-label">${p.label}</span>
          <div class="bar"><div style="width:${v ?? 0}%;background:${scoreColor(v)}"></div></div>
          <span class="bar-val">${v ?? "해당 없음"}</span></div>`;
      }).join(""))}
      ${section("문제점과 개선 방법", (issues.length
        ? issues.map((g, i) => `<div class="issue">
            <div class="issue-h" style="color:${Bad}">${i + 1}. ${g.kind === "ded" ? `선 이탈 · 감점 -${g.dedSum}` : "자세 문제"}${when(g)}</div>
            <div>${esc(g.issue)}</div>
            <div class="issue-h" style="color:${Brand}">개선 방법</div><div>${esc(g.advice)}</div></div>`).join("")
        : `<p style="color:${Good}">문제점이 발견되지 않았어요. 지금 자세를 유지하세요! 👍</p>`) +
        (hidden.length ? `<p class="small muted">화면에 잘 안 보여 평가하지 못한 항목: ${esc(hidden.join(", "))}</p>` : ""))}
      ${section(`세부 측정값${isHold ? "" : " (회차 평균)"}`, `<table class="detail-table">${detailRows}</table>`)}
      <div class="btn-row">
        <button class="btn outline big" data-act="list">목록으로</button>
        <button class="btn primary big" data-act="retry">다시 측정</button>
      </div>
    </main>`;
  bindBack(`#/ex/${ex.id}`);
  app.querySelector('[data-act="list"]').onclick = () => nav.home();
  app.querySelector('[data-act="retry"]').onclick = () => nav.go(`#/camera/${ex.id}`, { replace: true });
}

// ==================== 설정 ====================
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });
window.addEventListener("appinstalled", () => { installPrompt = null; toast("홈 화면에 헬스 앱이 추가됐어요."); });

const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

function renderSettings() {
  const current = Prefs.model;
  const installBody = isStandalone()
    ? `<p>지금 홈 화면 앱으로 실행 중이에요.</p>`
    : `${installPrompt ? `<button class="btn primary full" data-act="install">${Icons.install}<span>홈 화면에 추가</span></button>` : ""}
       <ul class="small muted tips">
         <li><b>안드로이드 (Chrome)</b>: 오른쪽 위 ⋮ 메뉴 → <b>홈 화면에 추가</b> 또는 <b>앱 설치</b></li>
         <li><b>아이폰 (Safari)</b>: 아래 공유 버튼(□↑) → <b>홈 화면에 추가</b></li>
       </ul>`;
  app.innerHTML = `
    ${topBar("설정", { back: true })}
    <main class="page">
      ${section("앱 정보", `<p>이름: 헬스</p><p>버전: 웹 ${APP_VERSION}</p><p class="small muted">동작 ${Exercises.all.length}개 · 자세 인식: Google MediaPipe (브라우저 안에서 처리, 영상은 서버로 보내지 않아요)</p>`)}
      ${section("자세 인식 모델", Object.entries(MODEL_OPTIONS).map(([k, o]) => `
        <label class="radio"><input type="radio" name="model" value="${k}" ${k === current ? "checked" : ""}>
          <span><b>${o.label}</b><br><small class="muted">${o.desc}</small></span></label>`).join(""))}
      ${section("측정 반복 횟수", `<div class="chips">${REP_OPTIONS.map((n) =>
        `<button class="chip ${n === Prefs.reps ? "on" : ""}" data-reps="${n}">${n}회</button>`).join("")}</div>
        <p class="small muted">반복 동작을 몇 번 측정할지 정합니다. 플랭크 같은 버티기 동작은 시간으로 측정해요.</p>`)}
      ${section("홈 화면에 추가 (앱처럼 쓰기)", installBody)}
      ${section("저장된 데이터 삭제", `
        <p class="small">이 기기에 저장된 모델 파일과 설정을 지웁니다. 다음에 열 때 다시 내려받아요.</p>
        <button class="btn danger full" data-act="clear">${Icons.trash}<span>저장된 데이터 삭제</span></button>
        <p class="small muted">홈 화면 아이콘은 아이콘을 길게 눌러 <b>삭제</b>(또는 <b>제거</b>)하면 됩니다.</p>`)}
    </main>`;
  bindBack("#/");
  app.querySelectorAll('input[name="model"]').forEach((r) => r.onchange = () => {
    Prefs.model = r.value;
    toast(`인식 모델을 '${MODEL_OPTIONS[r.value].label}'(으)로 바꿨어요. 다음 측정부터 적용돼요.`);
  });
  app.querySelectorAll("[data-reps]").forEach((b) => b.onclick = () => {
    Prefs.reps = Number(b.dataset.reps);
    toast(`반복 동작을 ${b.dataset.reps}회 측정해요.`);
    renderSettings();
  });
  app.querySelector('[data-act="install"]')?.addEventListener("click", async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
    renderSettings();
  });
  app.querySelector('[data-act="clear"]').onclick = async () => {
    if (!confirm("저장된 모델 파일과 설정을 모두 지울까요? 되돌릴 수 없어요.")) return;
    // 같은 github.io 주소에 올린 다른 앱(요가·자전거 등)의 데이터는 건드리지 않고 이 앱 것만 지움
    try {
      if (window.caches) for (const k of await caches.keys()) if (k.startsWith("health-")) await caches.delete(k);
      if (navigator.serviceWorker) {
        const mine = new URL("./", location.href).href;
        for (const r of await navigator.serviceWorker.getRegistrations()) if (r.scope === mine) await r.unregister();
      }
      for (const k of Object.keys(localStorage)) if (k.startsWith("health.")) localStorage.removeItem(k);
    } catch (e) { console.error(e); }
    toast("삭제했어요. 화면을 새로 고칩니다.");
    setTimeout(() => location.reload(), 1200);
  };
}

// ==================== 시작 ====================
if (history.state?.d == null) {
  history.replaceState({ d: 0 }, "", location.hash || "#/");
  sessionStorage.setItem("health.root", parseRoute().name);
}
render();

// ==================== 자동 업데이트 (재설치 필요 없음) ====================
// 새 버전을 GitHub 에 올리면: 앱을 열거나 다시 화면에 띄울 때 확인 → 새 버전으로 바꾸고 알려 줌.
// 측정 중이면 측정이 끝나고 목록·상세·설정 화면으로 갈 때 적용.
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  const hadController = !!navigator.serviceWorker.controller;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((reg) => {
      const check = () => reg.update().catch(() => {});
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
      setInterval(check, 30 * 60 * 1000);
    }).catch((e) => console.warn("서비스 워커 등록 실패", e));
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return; // 처음 설치될 때는 새로고침하지 않음
    pendingReload = true;
    if (["camera", "result"].includes(parseRoute().name)) toast("새 버전이 있어요. 측정이 끝나면 적용돼요.");
    else applyUpdate();
  });
}
try {
  if (sessionStorage.getItem("health.updated")) {
    sessionStorage.removeItem("health.updated");
    setTimeout(() => toast(`새 버전(${APP_VERSION})으로 업데이트됐어요.`), 400);
  }
} catch { /* 무시 */ }
