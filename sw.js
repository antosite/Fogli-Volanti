/* ==========================================================================
   Fogli Volanti — service worker
   Fa funzionare il sito come app (anche offline per i fogli già letti).
   La VERSIONE viene aggiornata da sola a ogni pubblicazione.
   ========================================================================== */
const VERSIONE = "sviluppo";
const GUSCIO = `fv-guscio-${VERSIONE}`;
const CONTENUTI = "fv-contenuti";
const IMMAGINI = "fv-immagini";

const FILE_GUSCIO = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "assets/style.css",
  "assets/app.js",
  "assets/markdown.js",
  "assets/logo-fogli-volanti.png",
  "assets/logo-anto.png",
  "assets/icone/favicon-64.png",
  "assets/icone/icona-192.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(GUSCIO).then((c) => c.addAll(FILE_GUSCIO)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((chiavi) => Promise.all(chiavi.filter((k) => k.startsWith("fv-guscio-") && k !== GUSCIO).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// rete prima, poi copia salvata (per indice, testi e pagine)
async function retePrima(req, cache) {
  const c = await caches.open(cache);
  try {
    const r = await fetch(req);
    if (r.ok) c.put(req, r.clone());
    return r;
  } catch {
    const salvata = await c.match(req, { ignoreSearch: true });
    if (salvata) return salvata;
    throw new Error("offline");
  }
}
// copia salvata prima, aggiornata in background (per immagini e caratteri)
async function salvataPrima(req, cache) {
  const c = await caches.open(cache);
  const salvata = await c.match(req);
  const rete = fetch(req).then((r) => { if (r.ok || r.type === "opaque") c.put(req, r.clone()); return r; }).catch(() => null);
  return salvata || (await rete) || Response.error();
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    if (req.mode === "navigate") {
      e.respondWith(retePrima(req, CONTENUTI).catch(() => caches.match("index.html")));
      return;
    }
    if (/\/contenuti\/.*\.(md|json)$/.test(url.pathname)) { e.respondWith(retePrima(req, CONTENUTI)); return; }
    if (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(url.pathname)) { e.respondWith(salvataPrima(req, IMMAGINI)); return; }
    e.respondWith(caches.match(req).then((r) => r || retePrima(req, GUSCIO)));
    return;
  }
  if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname) || url.hostname === "i.ytimg.com") {
    e.respondWith(salvataPrima(req, IMMAGINI));
  }
});
