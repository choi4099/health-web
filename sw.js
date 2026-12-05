// 오프라인 캐시 + 자동 업데이트 (서비스 워커)
// - 앱 파일: 인터넷이 되면 항상 서버에 새 버전이 있는지 확인, 안 되면 저장된 파일 사용
// - 자세 인식 모델·라이브러리(CDN): 한 번 받으면 저장해 두고 재사용 (업데이트해도 다시 받지 않음)
// 앱을 고친 뒤 VERSION 을 올리면 열려 있는 앱도 새 버전으로 바뀝니다.
const VERSION = "health-v8";
const APP_CACHE = `${VERSION}-app`;
const CDN_CACHE = "health-v1-cdn"; // 이름 고정: 모델 파일(약 9MB)을 다시 받지 않도록
const CDN_HOSTS = ["cdn.jsdelivr.net", "storage.googleapis.com"];

const APP_FILES = [
  "./", "index.html", "manifest.webmanifest", "css/style.css",
  "js/app.js", "js/data/exercises.js",
  "js/pose/model.js", "js/pose/scorer.js", "js/pose/templates.js", "js/pose/detector.js",
  "js/pose/motion.js", "js/pose/session.js",
  "js/ui/common.js", "js/ui/camera.js", "js/ui/silhouette.js",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(APP_CACHE)
      .then((c) => c.addAll(APP_FILES.map((u) => new Request(u, { cache: "no-cache" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      // 이 앱(health-)의 예전 캐시만 지움. 같은 github.io 주소의 다른 앱(요가·자전거 등) 캐시는 그대로 둠
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("health-") && k !== APP_CACHE && k !== CDN_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith(
      caches.open(CDN_CACHE).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    // 브라우저 임시 저장본 대신 서버에 새 버전이 있는지 확인 (바뀌지 않았으면 서버가 '그대로'라고만 답해 빠름)
    const fresh = req.mode === "navigate" ? new Request(req.url, { cache: "no-cache" }) : new Request(req, { cache: "no-cache" });
    e.respondWith(
      fetch(fresh)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(APP_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
    );
  }
});
