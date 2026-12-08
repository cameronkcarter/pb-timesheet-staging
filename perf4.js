// Temporary timing page: times App Check and the first Firestore answer.
// ?v=none (no App Check) | sdk (as the app is now) | lazy (fix) ; ?label=...
const P = new URLSearchParams(location.search);
const KEY = "pb_perf_runs";
if (P.get("clear")) { localStorage.removeItem(KEY); location.href = "perf4.html"; }
const seq = (P.get("seq") || "").split(",").filter(Boolean);
const v = seq[0] || P.get("v") || "sdk";
const plant = P.get("plant") === "1";
const mem = P.get("mem") === "1";
const label = P.get("label") || "";
const t = { start: performance.now() };
const longtasks = [];
try { new PerformanceObserver((l) => l.getEntries().forEach((e) => longtasks.push(e))).observe({ type: "longtask", buffered: true }); } catch {}

const cfg = {
  apiKey: "AIzaSyAKvBJvQfbjV_kuXBKBCm1QvxBhjP6NCNM",
  authDomain: "place-builders-timesheet.firebaseapp.com",
  projectId: "place-builders-timesheet",
  storageBucket: "place-builders-timesheet.firebasestorage.app",
  messagingSenderId: "998541766431",
  appId: "1:998541766431:web:edf9ffe47143c4b6a78a2a",
};
const SITE_KEY = "6LcM7kEuAAAAAMPPO6jtHg2UFm1JObnyGhUzknre";

function cachedTokenInfo() {
  return new Promise((resolve) => {
    const req = indexedDB.open("firebase-app-check-database", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("firebase-app-check-store", { keyPath: "compositeKey" });
    req.onerror = () => resolve("err");
    req.onsuccess = () => {
      try {
        const g = req.result.transaction("firebase-app-check-store").objectStore("firebase-app-check-store").get(`${cfg.appId}-[DEFAULT]`);
        g.onsuccess = () => { const val = g.result?.value; req.result.close(); resolve(val ? Math.round((val.expireTimeMillis - Date.now()) / 60000) + " min left" : "none"); };
        g.onerror = () => resolve("err");
      } catch { resolve("none"); }
    };
  });
}

let recaptchaReady = null;
function loadRecaptcha() {
  if (recaptchaReady) return recaptchaReady;
  recaptchaReady = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://www.google.com/recaptcha/enterprise.js";
    s.onload = () => window.grecaptcha.enterprise.ready(() => {
      const div = document.createElement("div");
      div.style.display = "none";
      document.body.appendChild(div);
      const id = window.grecaptcha.enterprise.render(div, { sitekey: SITE_KEY, size: "invisible" });
      resolve(id);
    });
    s.onerror = () => { recaptchaReady = null; reject(new Error("reCAPTCHA didn't load")); };
    document.head.appendChild(s);
  });
  return recaptchaReady;
}

function idbStore(fn) {
  return new Promise((resolve) => {
    const req = indexedDB.open("firebase-app-check-database", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("firebase-app-check-store", { keyPath: "compositeKey" });
    req.onsuccess = () => { const tx = req.result.transaction("firebase-app-check-store", "readwrite"); fn(tx.objectStore("firebase-app-check-store")); tx.oncomplete = () => { req.result.close(); resolve(); }; tx.onerror = () => resolve(); };
    req.onerror = () => resolve();
  });
}
const KEYID = `${cfg.appId}-[DEFAULT]`;

(async () => {
  const out = { v: v + (plant ? "+saved" : "") + (mem ? "+mem" : ""), label, when: new Date().toLocaleTimeString() };
  if (plant) await idbStore((st) => st.put({ compositeKey: KEYID, value: { token: "timing-test-placeholder", expireTimeMillis: Date.now() + 10 * 60000, issuedAtTimeMillis: Date.now() } }));
  out.cachedBefore = await cachedTokenInfo();
  const [{ initializeApp }, ac, fs] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.13.2/firebase-app-check.js"),
    import("https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js"),
  ]);
  t.imported = performance.now();
  const app = initializeApp(cfg);
  let appCheck = null;
  if (v === "sdk") {
    appCheck = ac.initializeAppCheck(app, { provider: new ac.ReCaptchaEnterpriseProvider(SITE_KEY), isTokenAutoRefreshEnabled: true });
  } else if (v === "lazy") {
    appCheck = ac.initializeAppCheck(app, {
      provider: new ac.CustomProvider({
        getToken: async () => {
          out.lazyFetched = "yes";
          const id = await loadRecaptcha();
          const rc = await window.grecaptcha.enterprise.execute(id, { action: "fire_app_check" });
          out.rcLen = String(rc || "").length;
          const { projectId, appId, apiKey } = cfg;
          const res = await fetch(`https://content-firebaseappcheck.googleapis.com/v1/projects/${projectId}/apps/${appId}:exchangeRecaptchaEnterpriseToken?key=${apiKey}`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recaptcha_enterprise_token: rc }),
          });
          if (!res.ok) { out.exchangeErr = res.status + " " + (await res.text()).replace(/\s+/g, " ").slice(0, 160); throw new Error("exchange " + res.status); }
          const j = await res.json();
          return { token: j.token, expireTimeMillis: Date.now() + parseFloat(j.ttl) * 1000 };
        },
      }),
      isTokenAutoRefreshEnabled: true,
    });
  }
  const db = fs.initializeFirestore(app, { localCache: mem ? fs.memoryLocalCache() : fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
  t.init = performance.now();
  const tokenP = appCheck ? ac.getToken(appCheck).then((r) => { t.token = performance.now(); out.tokenOk = r.token && r.token.length > 100 ? "ok" : "dummy"; }, (e) => { t.token = performance.now(); out.tokenOk = "err " + e.code; }) : Promise.resolve();
  const fsP = fs.getDoc(fs.doc(db, "staff", "perf-timing-test")).then(() => "read", (e) => e.code).then((r) => { t.firestore = performance.now(); out.fsResult = r; });
  await Promise.all([tokenP, fsP]);
  await new Promise((r) => setTimeout(r, 4000));
  const res = performance.getEntriesByType("resource").filter((e) => /recaptcha|gstatic\.com\/recaptcha/.test(e.name));
  const nav = performance.getEntriesByType("navigation")[0];
  const r0 = (x) => (x == null ? "" : Math.round(x));
  Object.assign(out, {
    pageReady: r0(nav?.domContentLoadedEventEnd),
    modules: r0(t.imported),
    token: r0(t.token),
    firstAnswer: r0(t.firestore),
    recaptchaFiles: res.length,
    recaptchaKB: Math.round(res.reduce((s, e) => s + (e.transferSize || 0), 0) / 1024),
    busyMs: r0(longtasks.reduce((s, e) => s + e.duration, 0)),
    lazyFetched: out.lazyFetched || "",
    exchangeErr: out.exchangeErr || "",
    rcLen: out.rcLen || "",
  });
  if (plant) await idbStore((st) => st.delete(KEYID));
  const runs = JSON.parse(localStorage.getItem(KEY) || "[]");
  runs.push(out);
  localStorage.setItem(KEY, JSON.stringify(runs));
  document.getElementById("status").textContent = "Done";
  document.getElementById("now").textContent = JSON.stringify(out);
  const cols = ["when", "v", "label", "cachedBefore", "pageReady", "modules", "token", "tokenOk", "firstAnswer", "fsResult", "recaptchaFiles", "recaptchaKB", "busyMs", "lazyFetched", "rcLen", "exchangeErr"];
  document.getElementById("runs").innerHTML = "<tr>" + cols.map((c) => `<th>${c}</th>`).join("") + "</tr>" +
    runs.map((r) => "<tr>" + cols.map((c) => `<td>${String(r[c] ?? "").replace(/[<&]/g, "")}</td>`).join("") + "</tr>").join("");
  if (seq.length > 1) {
    const q = new URLSearchParams(location.search); q.set("seq", seq.slice(1).join(","));
    setTimeout(() => { location.href = "perf4.html?" + q.toString(); }, 500);
  } else document.getElementById("status").textContent = "All done";
})().catch((e) => { document.getElementById("status").textContent = "Failed: " + e.message; });
