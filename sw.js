/* ==========================================================================
   Fogli volanti — service worker
   Fa funzionare il sito come app (anche offline per i fogli già letti).
   La VERSIONE viene aggiornata da sola a ogni pubblicazione.
   ========================================================================== */
const VERSIONE = "sviluppo";
const GUSCIO = `fv-guscio-${VERSIONE}`;
const CONTENUTI = "fv-contenuti";
const IMMAGINI = "fv-immagini";

const FILE_GUSCIO = [
  "./",
  `assets/style.css?v=${VERSIONE}`,
  `assets/app.js?v=${VERSIONE}`,
  `assets/markdown.js?v=${VERSIONE}`,
  "assets/caratteri/newsreader.woff2",
  "assets/caratteri/newsreader-corsivo.woff2",
  "manifest.webmanifest",
  "contenuti/sito.json",
  "contenuti/indice.json",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(GUSCIO)
      .then((c) => c.addAll(FILE_GUSCIO.map((f) => new Request(f, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((chiavi) => Promise.all(chiavi.filter((k) => k.startsWith("fv-guscio-") && k !== GUSCIO).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// rete prima, poi copia salvata (pagina, indice, testi)
async function retePrima(req) {
  const c = await caches.open(CONTENUTI);
  const chiave = req.url.split("?")[0]; // una sola copia per file, senza ?v=
  try {
    const r = await fetch(req);
    if (r.ok) c.put(chiave, r.clone());
    return r;
  } catch (errore) {
    const salvata = (await c.match(chiave)) || (await caches.match(chiave));
    if (salvata) return salvata;
    throw errore;
  }
}
// copia salvata prima, aggiornata in secondo piano (immagini)
async function salvataPrima(req) {
  const c = await caches.open(IMMAGINI);
  const salvata = await c.match(req);
  const rete = fetch(req).then((r) => { if (r.ok || r.type === "opaque") c.put(req, r.clone()); return r; }).catch(() => null);
  return salvata || (await rete) || Response.error();
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    if (req.mode === "navigate") e.respondWith(retePrima(req).catch(() => caches.match("./")));
    else if (/\.(md|json)$/.test(url.pathname)) e.respondWith(retePrima(req));
    else if (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(url.pathname)) e.respondWith(salvataPrima(req));
    else if (/\/assets\/|\.webmanifest$/.test(url.pathname)) e.respondWith(caches.match(req).then((r) => r || fetch(req)));
    return;
  }
  if (url.hostname === "i.ytimg.com") e.respondWith(salvataPrima(req));
});
