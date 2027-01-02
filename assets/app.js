/* ==========================================================================
   Fogli volanti — applicazione
   Percorsi (hash):
     #/                       elenco delle cartelle
     #/c/<cartella>           elenco con quella cartella aperta (anche annidata)
     #/f/<cartella>/<foglio>  legge un foglio (#/f/<foglio> se è fuori dalle cartelle)
     #/p/<pagina>             pagina fissa (Chi sono, Contatti…)
     #/cerca/<testo>          ricerca
     #/non-contarmi           esclude (o riammette) questo dispositivo dalle visualizzazioni
   ========================================================================== */
(function () {
  "use strict";

  const BASE = "contenuti/";
  const $app = document.getElementById("app");
  const $cerca = document.getElementById("cerca-campo");
  const cacheMd = new Map();
  const aperte = new Set();          // cartelle aperte nell'elenco
  let SITO = {}, INDICE = null;
  let vicini = {};                   // foglio precedente / successivo
  let vistaElenco = false, scrollElenco = null, ultimoScroll = 0;

  /* ---------------- icone ---------------- */
  const svg = (box, d) => `<svg viewBox="${box}" aria-hidden="true">${d}</svg>`;
  const CHIUSA = svg("0 0 40 32", '<path d="M0 3a3 3 0 0 1 3-3h11l4 5h19a3 3 0 0 1 3 3v21a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3z"/>');
  const APERTA = svg("0 0 40 32", '<path d="M0 3a3 3 0 0 1 3-3h11l4 5h15a3 3 0 0 1 3 3v3H9L2 27 0 29z"/><path d="M10.500 13H40l-6 17a3 3 0 0 1-3 2H3z"/>');
  const FOGLIO = svg("0 0 24 31", '<path d="M0 0h24v31H0z"/>');
  const ICONA_IOS = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /* ---------------- utilità ---------------- */
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const src = (p) => (/^(https?:|data:|\/)/.test(p) ? p : BASE + p);
  const MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
  function dataIt(d) {
    const m = String(d || "").match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    return m ? `${m[3] ? +m[3] + " " : ""}${MESI[+m[2] - 1]} ${m[1]}` : esc(d);
  }
  const nomeSito = () => SITO.titolo || "Fogli Volanti";

  function trovaCartella(percorso) {
    let livello = INDICE.cartelle, trovata = null;
    for (const pezzo of percorso.split("/")) {
      trovata = livello.find((c) => c.slug === pezzo);
      if (!trovata) return null;
      livello = trovata.cartelle;
    }
    return trovata;
  }
  function tuttiIFogli() {
    const out = INDICE.sciolti.map((f) => ({ ...f, cartella: "" }));
    (function giro(lista) {
      for (const c of lista) {
        c.fogli.forEach((f) => out.push({ ...f, cartella: c.percorso, nomeCartella: c.titolo }));
        giro(c.cartelle);
      }
    })(INDICE.cartelle);
    return out;
  }
  const linkFoglio = (f, percorso) => `#/f/${percorso ? percorso + "/" : ""}${f.slug}`;

  async function caricaMd(file) {
    if (cacheMd.has(file)) return cacheMd.get(file);
    const r = await fetch(BASE + file + "?v=" + encodeURIComponent(INDICE.generato));
    if (!r.ok) throw new Error("Foglio non trovato: " + file);
    const { body } = FVMarkdown.frontMatter(await r.text());
    const html = FVMarkdown.parse(body.replace(/^\s*#\s+.+\n/, ""), { base: BASE }); // il titolo lo mostriamo noi
    cacheMd.set(file, html);
    return html;
  }

  /* ---------------- elenco delle cartelle ---------------- */
  const voceFoglio = (f, percorso) =>
    `<li><a class="voce foglio" href="${linkFoglio(f, percorso)}">${FOGLIO}<span>${esc(f.titolo)}</span>${f.data ? `<time datetime="${esc(f.data)}">${dataIt(f.data)}</time>` : ""}</a></li>`;

  function voceCartella(c) {
    const aperta = aperte.has(c.percorso);
    const n = c.fogli.length;
    return `<li>
      <button type="button" class="voce cartella" data-cartella="${esc(c.percorso)}" aria-expanded="${aperta}">
        ${aperta ? APERTA : CHIUSA}<span>${esc(c.titolo)}</span>${n ? `<small aria-label="${n} ${n === 1 ? "foglio" : "fogli"}">${n}</small>` : ""}
      </button>
      ${aperta ? `<div class="dentro">
        ${c.descrizione ? `<p>${esc(c.descrizione)}</p>` : ""}
        ${c.testo ? `<div class="nota testo">${FVMarkdown.parse(c.testo, { base: BASE })}</div>` : ""}
        ${n || c.cartelle.length
          ? `<ul class="elenco">${c.cartelle.map(voceCartella).join("")}${c.fogli.map((f) => voceFoglio(f, c.percorso)).join("")}</ul>`
          : `<p>Ancora nessun foglio qui.</p>`}
        ${pulsanteCondividi(`c/${c.percorso}`, c.titolo, c.descrizione)}
      </div>` : ""}</li>`;
  }

  function disegnaElenco() {
    $app.innerHTML =
      (INDICE.cartelle.length ? `<ul class="elenco">${INDICE.cartelle.map(voceCartella).join("")}</ul>` : "") +
      (INDICE.sciolti.length ? `<ul class="elenco sparsi">${INDICE.sciolti.map((f) => voceFoglio(f, "")).join("")}</ul>` : "");
  }
  const bottone = (percorso) => [...$app.querySelectorAll("[data-cartella]")].find((b) => b.dataset.cartella === percorso);

  function vistaElencoCartelle(percorso) {
    if (percorso) {
      const c = trovaCartella(percorso);
      if (!c) return vistaErrore("Questa cartella non esiste, o è stata spostata.");
      const pezzi = percorso.split("/");
      pezzi.forEach((_, i) => aperte.add(pezzi.slice(0, i + 1).join("/")));
      document.title = `${c.titolo} — ${nomeSito()}`;
    } else document.title = nomeSito();
    disegnaElenco();
    vistaElenco = true;
    if (scrollElenco !== null) window.scrollTo(0, scrollElenco);
    else if (percorso && percorso.includes("/")) bottone(percorso).scrollIntoView({ block: "start" });
    else window.scrollTo(0, 0);
    scrollElenco = null;
  }

  function apriChiudi(percorso) {
    if (aperte.has(percorso)) {
      // chiudendo una cartella si richiudono anche le sue sottocartelle
      [...aperte].forEach((p) => { if (p === percorso || p.startsWith(percorso + "/")) aperte.delete(p); });
    } else aperte.add(percorso);
    disegnaElenco();
    bottone(percorso).focus({ preventScroll: true });
    // l'indirizzo segue la cartella aperta, così si può copiare e ricaricare
    const qui = aperte.has(percorso) ? percorso : percorso.split("/").slice(0, -1).join("/");
    history.replaceState(null, "", qui ? `#/c/${qui}` : "#/");
  }

  /* ---------------- lettura ---------------- */
  // Il video parte solo quando lo si tocca: pagina più leggera e nessun cookie prima del clic.
  function preparaVideo(radice, f) {
    radice.querySelectorAll("figure.video iframe").forEach((frame, i) => {
      const id = (frame.src.match(/embed\/([\w-]{11})/) || [])[1];
      if (!id) return;
      const copertina = i === 0 && f.copertina && f.copertina.tipo === "immagine" ? src(f.copertina.src) : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "guarda";
      b.dataset.video = id;
      b.innerHTML = `<img src="${esc(copertina)}" alt="" loading="lazy"><span>Guarda il video</span>`;
      frame.closest(".video-box").replaceWith(b);
    });
  }

  function vistaFoglio(percorso, slug, tipo) {
    const pagina = tipo === "pagina";
    const cartella = percorso ? trovaCartella(percorso) : null;
    const elenco = pagina ? INDICE.pagine : percorso ? (cartella || {}).fogli : INDICE.sciolti;
    const i = elenco ? elenco.findIndex((f) => f.slug === slug) : -1;
    if (i < 0) return vistaErrore("Questo foglio è volato via: non lo trovo.");
    const f = elenco[i];
    document.title = `${f.titolo} — ${nomeSito()}`;
    const link = (x) => (!x ? null : pagina ? `#/p/${x.slug}` : linkFoglio(x, percorso));
    vicini = { prec: link(elenco[i - 1]), succ: link(elenco[i + 1]) };
    const gira = (x, etichetta) => (x ? `<a href="${link(x)}"><em>${etichetta}</em>${esc(x.titolo)}</a>` : "<span></span>");

    $app.innerHTML = `
      <article>
        <h1>${esc(f.titolo)}</h1>
        <aside class="meta">
          ${cartella ? `<a href="#/c/${cartella.percorso}">${esc(cartella.titolo)}</a>` : ""}
          ${!pagina && f.data ? `<time datetime="${esc(f.data)}">${dataIt(f.data)}</time>` : ""}
          ${pagina ? "" : `<span>${f.minuti} min di lettura</span>`}
          <span data-visite="${esc(pagina ? `/p/${f.slug}` : `/f/${percorso ? percorso + "/" : ""}${f.slug}`)}" hidden></span>
          ${f.tag.length ? `<span class="tag">${f.tag.map((t) => `<a href="#/cerca/${encodeURIComponent(t)}">${esc(t)}</a>`).join(", ")}</span>` : ""}
          ${pulsanteCondividi(pagina ? `p/${f.slug}` : `f/${percorso ? percorso + "/" : ""}${f.slug}`, f.titolo, f.estratto)}
        </aside>
        <div class="testo"></div>
      </article>
      ${elenco.length > 1 ? `<nav class="gira" aria-label="Sfoglia">${gira(elenco[i - 1], "← Precedente")}${gira(elenco[i + 1], "Successivo →")}</nav>` : ""}`;
    const $testo = $app.querySelector("article .testo");
    caricaMd(f.file)
      .then((html) => {
        const t = document.createElement("template");
        t.innerHTML = html;
        preparaVideo(t.content, f);
        $testo.replaceChildren(t.content);
      })
      .catch(() => { $testo.innerHTML = `<p>${navigator.onLine === false ? "Sei offline e questo foglio non è ancora salvato sul dispositivo." : "Non riesco ad aprire questo foglio. Riprova tra poco."}</p>`; });
    window.scrollTo(0, 0);
  }

  /* ---------------- ricerca ed errori ---------------- */
  function vistaCerca(q) {
    const k = q.toLowerCase();
    const ris = tuttiIFogli().filter((f) => [f.titolo, f.estratto, f.nomeCartella, ...f.tag].join(" ").toLowerCase().includes(k));
    document.title = `${q} — ${nomeSito()}`;
    $app.innerHTML = ris.length
      ? `<ul class="elenco">${ris.map((f) => voceFoglio(f, f.cartella)).join("")}</ul>`
      : `<p class="vuoto">Nessun foglio con “${esc(q)}”.</p>`;
  }
  function vistaErrore(msg) {
    $app.innerHTML = `<p class="vuoto">${esc(msg)}<br><a href="#/">Torna all'elenco</a></p>`;
  }

  /* ---------------- router ---------------- */
  function router() {
    const [tipo, ...resto] = location.hash.replace(/^#\/?/, "").split("/");
    const r = resto.filter(Boolean).join("/");
    if (vistaElenco && (tipo === "f" || tipo === "p")) scrollElenco = ultimoScroll;
    vistaElenco = false;
    vicini = {};
    document.body.className = tipo === "f" || tipo === "p" ? "legge" : "elenca";
    if (tipo) document.querySelector(".installa")?.remove();
    document.querySelectorAll("#menu a").forEach((a) => (a.hash === location.hash ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    let q = "";
    if (tipo === "cerca") { try { q = decodeURIComponent(resto.join("/")); } catch { q = resto.join("/"); } }
    if ($cerca.value.trim() !== q.trim()) $cerca.value = q;

    if (!tipo) vistaElencoCartelle("");
    else if (tipo === "c") vistaElencoCartelle(r);
    else if (tipo === "f") { const p = r.split("/"); const slug = p.pop(); vistaFoglio(p.join("/"), slug, "foglio"); }
    else if (tipo === "p") vistaFoglio("", r, "pagina");
    else if (tipo === "cerca" && q.trim()) vistaCerca(q.trim());
    else if (tipo === "non-contarmi") return nonContarmi();
    else vistaErrore("Pagina non trovata.");

    if (!tipo || "cfp".includes(tipo)) contaVisita(tipo ? `/${tipo}/${r}` : "/");
    mostraVisite();
  }

  /* ---------------- visualizzazioni (GoatCounter, senza cookie) ----------------
     Si attiva scrivendo il codice nella voce "Statistiche" delle Impostazioni in Notion. */
  const indirizzoStat = () => `https://${SITO.statistiche}.goatcounter.com`;
  const escluso = () => { try { return localStorage.getItem("skipgc") === "t"; } catch { return false; } };
  let contatore = null;
  function contaVisita(path) {
    if (!SITO.statistiche || escluso()) return;
    if (!contatore) {
      window.goatcounter = { no_onload: true, no_events: true, endpoint: indirizzoStat() + "/count" };
      contatore = new Promise((ok, no) => {
        const s = document.createElement("script");
        s.async = true; s.src = "https://gc.zgo.at/count.js"; s.onload = ok; s.onerror = no;
        document.head.appendChild(s);
      });
    }
    let referrer = document.referrer;
    try { // arrivo da una pagina di condivisione: il sito di provenienza vero lo ha salvato lei
      const r = sessionStorage.getItem("fv-provenienza");
      if (r !== null) { referrer = r; sessionStorage.removeItem("fv-provenienza"); }
    } catch {}
    if (referrer.startsWith(location.origin)) referrer = ""; // spostarsi dentro il sito non è una provenienza
    const title = document.title;
    contatore.then(() => window.goatcounter.count({ path, title, referrer })).catch(() => {});
  }
  function mostraVisite() {
    if (!SITO.statistiche || !SITO.mostraVisite) return;
    document.querySelectorAll("[data-visite]").forEach(async (el) => {
      try {
        const r = await fetch(`${indirizzoStat()}/counter/${encodeURIComponent(el.dataset.visite)}.json`);
        const n = Number(String((await r.json()).count).replace(/\D/g, ""));
        if (!n) return;
        el.textContent = `${n.toLocaleString("it-IT")} ${n === 1 ? "visualizzazione" : "visualizzazioni"}`;
        el.hidden = false;
      } catch {}
    });
  }
  function nonContarmi() {
    const ora = !escluso();
    try { ora ? localStorage.setItem("skipgc", "t") : localStorage.removeItem("skipgc"); } catch {}
    $app.innerHTML = `<p class="vuoto">${ora ? "Da ora le visite da questo dispositivo non vengono contate." : "Le visite da questo dispositivo tornano a essere contate."}<br><a href="#/">Torna all'elenco</a></p>`;
  }

  /* ---------------- condivisione ----------------
     Il link punta alla pagina "vetrina" (f/…/), che i social leggono: titolo, estratto e immagine. */
  function pulsanteCondividi(percorso, titolo, testo) {
    return `<button type="button" class="condividi" data-condividi="${esc(percorso)}" data-titolo="${esc(titolo)}" data-testo="${esc(testo || "")}">Condividi</button>`;
  }
  const radiceSito = () => (SITO.indirizzo ? SITO.indirizzo.replace(/\/?$/, "/") : location.href.split("#")[0].split("?")[0].replace(/index\.html$/, ""));
  function avviso(testo) {
    const el = document.getElementById("avviso");
    el.textContent = testo;
    el.classList.add("visibile");
    clearTimeout(avviso.t);
    avviso.t = setTimeout(() => el.classList.remove("visibile"), 2600);
  }
  async function condividi(b) {
    const url = radiceSito() + b.dataset.condividi.replace(/\/?$/, "/");
    if (navigator.share) {
      try { await navigator.share({ title: b.dataset.titolo, text: b.dataset.testo, url }); } catch { /* annullata */ }
      return;
    }
    try { await navigator.clipboard.writeText(url); avviso("Link copiato"); }
    catch { prompt("Copia il link:", url); }
  }

  /* ---------------- web app (iOS e Android) ---------------- */
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  let richiesta = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); richiesta = e; if (INDICE) mostraInstalla(); });
  function mostraInstalla() {
    if (standalone() || !/^#?\/?$/.test(location.hash) || document.querySelector(".installa")) return;
    try { if (localStorage.getItem("fv-installa-no")) return; } catch {}
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (!richiesta && !ios) return;
    const box = document.createElement("div");
    box.className = "installa";
    box.innerHTML = (richiesta
      ? `<span>Tieni Fogli volanti sul telefono, come un'app.</span><button type="button" class="si">Installa</button>`
      : `<span>Per averlo come app tocca ${ICONA_IOS} <i>Condividi</i>, poi <i>Aggiungi alla schermata Home</i>.</span>`) +
      `<button type="button" class="no" aria-label="Chiudi">×</button>`;
    document.body.appendChild(box);
    box.querySelector(".no").onclick = () => { try { localStorage.setItem("fv-installa-no", "1"); } catch {} box.remove(); };
    const si = box.querySelector(".si");
    if (si) si.onclick = () => { box.remove(); richiesta.prompt(); richiesta = null; };
  }
  if (standalone()) document.documentElement.classList.add("app-installata");

  /* ---------------- testata e piè di pagina ---------------- */
  function cornice() {
    // l'ultima parola del titolo va in corsivo: Fogli volanti
    const parole = nomeSito().trim().split(/\s+/);
    const ultima = parole.length > 1 ? parole.pop() : "";
    document.getElementById("marchio").innerHTML = esc(parole.join(" ")) + (ultima ? ` <i>${esc(ultima.toLowerCase())}</i>` : "");
    if (SITO.logo) {
      const img = new Image();
      img.src = SITO.logo; img.alt = ""; img.className = "simbolo";
      document.querySelector(".simbolo").replaceWith(img);
    }
    if (SITO.icona) document.getElementById("favicon").href = SITO.icona;
    if (SITO.descrizione) document.querySelector('meta[name="description"]').setAttribute("content", SITO.descrizione);
    document.getElementById("menu").innerHTML = INDICE.pagine.filter((p) => p.menu !== false).map((p) => `<a href="#/p/${p.slug}">${esc(p.titolo)}</a>`).join("");
    document.getElementById("piede").innerHTML =
      (SITO.firma ? `<img src="${esc(SITO.firma)}" alt="${esc(SITO.autore || "")}">` : "") +
      (SITO.social || []).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.nome)}</a>`).join("") +
      `<span data-visite="TOTAL" hidden></span>` +
      `<span class="crediti">${esc(SITO.piede || `© ${new Date().getFullYear()} ${SITO.autore || ""}`)}</span>`;
  }

  /* ---------------- interazioni ---------------- */
  document.addEventListener("click", (e) => {
    const c = e.target.closest("[data-cartella]");
    if (c) return apriChiudi(c.dataset.cartella);
    const b = e.target.closest("[data-condividi]");
    if (b) return condividi(b);
    const v = e.target.closest("[data-video]");
    if (v) {
      const box = document.createElement("div");
      box.className = "video-box";
      box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${v.dataset.video}?autoplay=1&playsinline=1" title="Video YouTube" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
      return v.replaceWith(box);
    }
    if (e.target.closest(".marchio")) { aperte.clear(); scrollElenco = null; vistaElenco = false; if (/^#?\/?$/.test(location.hash)) router(); }
  });
  window.addEventListener("scroll", () => { if (vistaElenco) ultimoScroll = window.scrollY; }, { passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight" && vicini.succ) location.hash = vicini.succ;
    if (e.key === "ArrowLeft" && vicini.prec) location.hash = vicini.prec;
  });
  // sul telefono si sfoglia anche trascinando il dito
  let tocco = null;
  document.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    // i bordi dello schermo restano al gesto "indietro" del telefono
    const bordo = t.clientX < 30 || t.clientX > window.innerWidth - 30;
    tocco = e.touches.length === 1 && !bordo && e.target.closest("article") && !e.target.closest(".tabella, pre, iframe, audio, video") ? [t.clientX, t.clientY] : null;
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!tocco || String(getSelection())) return;
    const dx = e.changedTouches[0].clientX - tocco[0], dy = e.changedTouches[0].clientY - tocco[1];
    tocco = null;
    if (Math.abs(dx) < 80 || Math.abs(dx) < Math.abs(dy) * 2) return;
    const dove = dx < 0 ? vicini.succ : vicini.prec;
    if (dove) location.hash = dove;
  });
  $cerca.addEventListener("input", () => {
    const q = $cerca.value.trim();
    history.replaceState(null, "", q ? "#/cerca/" + encodeURIComponent(q) : "#/");
    document.body.className = "elenca";
    vicini = {};
    if (q) { vistaElenco = false; vistaCerca(q); window.scrollTo(0, 0); } else vistaElencoCartelle("");
  });
  document.getElementById("cerca").addEventListener("submit", (e) => { e.preventDefault(); $cerca.blur(); });

  /* ---------------- avvio ---------------- */
  async function avvio() {
    try {
      const [s, i] = await Promise.all([
        fetch(BASE + "sito.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch(BASE + "indice.json", { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(); return r.json(); }),
      ]);
      SITO = { ...s, ...(i.sito || {}) };
      INDICE = i;
    } catch {
      $app.innerHTML = location.protocol === "file:"
        ? `<p class="vuoto">Aperto con un doppio clic il sito non può leggere i suoi file. Avvia <code>npx serve</code> nella cartella e apri l'indirizzo che ti indica.</p>`
        : `<p class="vuoto">Non riesco a caricare i fogli. Controlla la connessione e <a href="">riprova</a>.</p>`;
      return;
    }
    cornice();
    window.addEventListener("hashchange", router);
    router();
    setTimeout(mostraInstalla, 4000);
  }
  avvio();
})();
