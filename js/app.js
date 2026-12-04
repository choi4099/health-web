// 화면 이동(목록 → 상세 → 카메라 → 결과, 설정) — 안드로이드 MainActivity.kt + 화면들 이식
import { BODY_PARTS } from "./pose/model.js";
import { describeRule } from "./pose/scorer.js";
import { CATEGORIES, DIFFICULTIES, Exercises } from "./data/exercises.js";
import { CameraScreen, SessionStore } from "./ui/camera.js";
import {
  Good, Bad, Brand, Icons, MODEL_OPTIONS, Prefs, difficultyBadge, drawReferencePreview, esc, scoreColor, toast,
} from "./ui/common.js";

export const APP_VERSION = "1.0.0";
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

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, "");
  const [name, id] = h.split("/");
  return { name: name || "list", id: id ? Number(id) : null };
}

function render() {
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  const { name, id } = parseRoute();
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
  const e = result.best;
  const issues = e.issues;
  app.innerHTML = `
    ${topBar(`${ex.name} 결과`, { back: true })}
    <main class="page">
      <div class="score-head">
        <div class="score-circle" style="background:${scoreColor(e.total)}"><b>${e.total ?? 0}</b><span>종합 점수</span></div>
        <div>
          <div class="grade">${grade(e.total)}</div>
          <div class="small muted">5초 평균 ${result.averageTotal}점 · 분석 ${result.frames}프레임</div>
          <div class="small muted">가장 좋았던 순간 기준</div>
        </div>
      </div>
      ${section("부위별 점수", BODY_PARTS.map((p) => {
        const v = e.parts[p.key];
        return `<div class="bar-row"><span class="bar-label">${p.label}</span>
          <div class="bar"><div style="width:${v ?? 0}%;background:${scoreColor(v)}"></div></div>
          <span class="bar-val">${v ?? "해당 없음"}</span></div>`;
      }).join(""))}
      ${section("문제점과 개선 방법", (issues.length
        ? issues.map((r, i) => `<div class="issue">
            <div class="issue-h" style="color:${Bad}">${i + 1}. 문제점</div><div>${esc(r.issue)}</div>
            <div class="issue-h" style="color:${Brand}">개선 방법</div><div>${esc(r.advice)}</div></div>`).join("")
        : `<p style="color:${Good}">문제점이 발견되지 않았어요. 지금 자세를 유지하세요! 👍</p>`) +
        (e.notVisible.length ? `<p class="small muted">화면에 잘 안 보여 평가하지 못한 항목: ${esc(e.notVisible.map((r) => r.rule.label).join(", "))}</p>` : ""))}
      ${section("세부 측정값", `<table class="detail-table">${e.results.map((r) => `
        <tr><td>${r.rule.part.label} · ${esc(r.rule.label)}${r.sideLabel ? ` (${r.sideLabel})` : ""}</td>
        <td>${r.measured != null ? `${Math.round(r.measured)}°` : "–"}</td>
        <td style="color:${scoreColor(r.score)}">${r.score != null ? `${r.score}점` : "제외"}</td></tr>`).join("")}</table>`)}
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
  app.querySelector('[data-act="install"]')?.addEventListener("click", async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
    renderSettings();
  });
  app.querySelector('[data-act="clear"]').onclick = async () => {
    if (!confirm("저장된 모델 파일과 설정을 모두 지울까요? 되돌릴 수 없어요.")) return;
    try {
      if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
      if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      localStorage.clear();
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

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("서비스 워커 등록 실패", e)));
}
