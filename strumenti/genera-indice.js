#!/usr/bin/env node
/* ==========================================================================
   Fogli Volanti — generatore dell'indice (e delle pagine di condivisione)

   Legge i fogli da due posti e li unisce:
     contenuti/cartelle  + contenuti/pagine          ← file .md scritti a mano
     contenuti/notion/cartelle + contenuti/notion/pagine  ← scaricati da Notion
   e scrive contenuti/indice.json, che il sito usa per sapere cosa esiste.

   Uso:
     node strumenti/genera-indice.js              solo l'indice (uso locale)
     node strumenti/genera-indice.js --pubblica   indice + pagine per i social,
                                                  sitemap e service worker
                                                  (lo fa l'automazione su GitHub)
   ========================================================================== */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const md = require("../assets/markdown.js");

const RADICE = path.join(__dirname, "..");
const ROOT = path.join(RADICE, "contenuti");
const SORGENTI = [
  { cartelle: path.join(ROOT, "cartelle"), pagine: path.join(ROOT, "pagine"), sito: path.join(ROOT, "sito.json") },
  { cartelle: path.join(ROOT, "notion", "cartelle"), pagine: path.join(ROOT, "notion", "pagine"), sito: path.join(ROOT, "notion", "sito.json") },
];
const INFO_CARTELLA = "_cartella.md";
const PUBBLICA = process.argv.includes("--pubblica");

const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");
const slugDa = (nome) => nome.replace(/\.md$/i, "").toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "");

function testoPiano(body) {
  return body
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^.*\|.*$/gm, "")
    .replace(/\[[ xX]\]\s+/g, "")
    .replace(/^::(youtube|spotify).*$/gim, "")
    .replace(/^\s*https?:\/\/\S+\s*$/gim, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^#{1,6}\s+.*$/gm, "")
    .replace(/^\s*>\s?\[!\w+\].*$/gm, "")
    .replace(/[*_~=`>#|]/g, "")
    .replace(/^\s*-{3,}\s*$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
function estratto(body, max = 180) {
  const t = testoPiano(body);
  if (t.length <= max) return t;
  return t.slice(0, max).replace(/\s+\S*$/, "") + "…";
}
function copertinaDa(meta, body) {
  if (meta.copertina) return { tipo: "immagine", src: meta.copertina };
  const img = body.match(/!\[[^\]]*\]\(\s*([^\s)]+)/);
  if (img) return { tipo: "immagine", src: img[1] };
  const yt = body.match(/::youtube\[([^\]]+)\]/i) || body.match(/^\s*(https?:\/\/\S*(?:youtube\.com|youtu\.be)\S*)\s*$/im);
  if (yt) {
    const id = md.youtubeId(yt[1]);
    if (id) return { tipo: "video", src: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, id };
  }
  return null;
}

function leggiFoglio(file) {
  const src = fs.readFileSync(file, "utf8");
  const { meta, body } = md.frontMatter(src);
  if (meta.bozza === true) return null; // "bozza: true" nasconde il foglio
  const titoloH1 = body.match(/^#\s+(.+)$/m);
  const parole = testoPiano(body).split(" ").filter(Boolean).length;
  return {
    slug: meta.slug ? slugDa(String(meta.slug)) : slugDa(path.basename(file)),
    titolo: String(meta.titolo || (titoloH1 ? titoloH1[1].trim() : path.basename(file, ".md"))),
    data: meta.data ? String(meta.data) : null,
    estratto: meta.estratto ? String(meta.estratto) : estratto(body),
    copertina: copertinaDa(meta, body),
    tag: Array.isArray(meta.tag) ? meta.tag.map(String) : meta.tag ? [String(meta.tag)] : [],
    ordine: typeof meta.ordine === "number" ? meta.ordine : null,
    minuti: Math.max(1, Math.round(parole / 200)),
    file: rel(file),
    _meta: meta,
  };
}

function ordina(fogli) {
  return fogli.sort((a, b) => {
    if (a.ordine !== null || b.ordine !== null) return (a.ordine ?? 9999) - (b.ordine ?? 9999);
    return String(b.data || "").localeCompare(String(a.data || "")) || a.titolo.localeCompare(b.titolo);
  });
}

function leggiCartella(dir, percorso) {
  const voci = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => !d.name.startsWith("."));
  let meta = {}, testo = "", haMeta = false;
  const info = path.join(dir, INFO_CARTELLA);
  if (fs.existsSync(info)) {
    const fm = md.frontMatter(fs.readFileSync(info, "utf8"));
    meta = fm.meta; testo = fm.body.trim(); haMeta = true;
  }
  const fogli = voci.filter((v) => v.isFile() && /\.md$/i.test(v.name) && v.name !== INFO_CARTELLA)
    .map((v) => leggiFoglio(path.join(dir, v.name))).filter(Boolean);
  const cartelle = voci.filter((v) => v.isDirectory())
    .map((v) => leggiCartella(path.join(dir, v.name), percorso ? `${percorso}/${slugDa(v.name)}` : slugDa(v.name)));
  const nome = path.basename(dir);
  return {
    slug: slugDa(nome),
    percorso,
    titolo: String(meta.titolo || nome.charAt(0).toUpperCase() + nome.slice(1).replace(/[-_]/g, " ")),
    descrizione: meta.descrizione ? String(meta.descrizione) : "",
    testo,
    colore: meta.colore ? String(meta.colore) : null,
    etichetta: meta.etichetta ? String(meta.etichetta) : null,
    ordine: typeof meta.ordine === "number" ? meta.ordine : null,
    haMeta,
    fogli,
    cartelle,
  };
}

// Unisce due alberi di cartelle (file a mano + Notion). In caso di doppione vince Notion.
function unisci(a, b) {
  if (!a) return b;
  if (!b) return a;
  const r = { ...a };
  if (b.haMeta) for (const k of ["titolo", "descrizione", "testo", "colore", "etichetta", "ordine"]) r[k] = b[k];
  r.haMeta = a.haMeta || b.haMeta;
  const slugB = new Set(b.fogli.map((f) => f.slug));
  r.fogli = [...a.fogli.filter((f) => !slugB.has(f.slug)), ...b.fogli];
  const mappa = new Map(a.cartelle.map((c) => [c.slug, c]));
  for (const c of b.cartelle) mappa.set(c.slug, unisci(mappa.get(c.slug), c));
  r.cartelle = [...mappa.values()];
  return r;
}
function sistema(c) {
  ordina(c.fogli);
  c.cartelle.forEach(sistema);
  c.cartelle.sort((x, y) => (x.ordine ?? 9999) - (y.ordine ?? 9999) || x.titolo.localeCompare(y.titolo));
  return c;
}
function pulisci(o) {
  // toglie i campi interni prima di scrivere l'indice
  return JSON.parse(JSON.stringify(o, (k, v) => (k === "_meta" || k === "haMeta" ? undefined : v)));
}

function leggiPagine(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.md$/i.test(f)).map((f) => {
    const p = leggiFoglio(path.join(dir, f));
    if (!p) return null;
    p.menu = p._meta.menu !== false; // "menu: false" la toglie dal menu in alto
    return p;
  }).filter(Boolean);
}

function leggiJson(f) {
  try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; }
}

function costruisci() {
  let radice = null;
  let pagine = [];
  let sito = {};
  for (const s of SORGENTI) {
    if (fs.existsSync(s.cartelle)) radice = unisci(radice, leggiCartella(s.cartelle, ""));
    const nuove = leggiPagine(s.pagine);
    const slugN = new Set(nuove.map((p) => p.slug));
    pagine = [...pagine.filter((p) => !slugN.has(p.slug)), ...nuove];
    sito = { ...sito, ...leggiJson(s.sito) };
  }
  if (!radice) radice = { fogli: [], cartelle: [] };
  sistema(radice);
  pagine.sort((a, b) => (a.ordine ?? 9999) - (b.ordine ?? 9999) || a.titolo.localeCompare(b.titolo));
  return { radice, pagine, sito };
}

/* ---------------- pagine per la condivisione sui social ---------------- */
const escHtml = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function immagineSocial(copertina, sharp, cache) {
  // Restituisce il percorso (relativo alla radice del sito) dell'immagine da mostrare nelle anteprime.
  if (!copertina) return "assets/condivisione.jpg?v=2";
  const sorgente = copertina.src;
  const chiave = crypto.createHash("sha1").update(sorgente).digest("hex").slice(0, 12);
  if (cache.has(chiave)) return cache.get(chiave);
  let risultato = null;
  const locale = !/^https?:/.test(sorgente) ? path.join(ROOT, sorgente) : null;
  if (sharp) {
    try {
      let dati;
      if (locale) dati = fs.readFileSync(locale);
      else {
        const r = await fetch(sorgente);
        if (!r.ok) throw new Error("download " + r.status);
        dati = Buffer.from(await r.arrayBuffer());
      }
      fs.mkdirSync(path.join(RADICE, "condivisione"), { recursive: true });
      const out = `condivisione/${chiave}.jpg`;
      await sharp(dati, { density: 200 }).rotate().resize(1200, 630, { fit: "cover", position: "attention" })
        .flatten({ background: "#fffcf5" }).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(RADICE, out));
      risultato = out;
    } catch (e) {
      console.warn("  ! immagine di condivisione non creata per", sorgente, "-", e.message);
    }
  }
  if (!risultato) {
    // senza sharp: usa l'originale se è un formato che i social leggono, altrimenti quella predefinita
    if (locale && /\.(jpe?g|png|webp|gif)$/i.test(locale)) risultato = "contenuti/" + sorgente;
    else if (!locale && /\.(jpe?g|png|webp)(\?|$)/i.test(sorgente)) risultato = sorgente;
    else risultato = "assets/condivisione.jpg?v=2";
  }
  cache.set(chiave, risultato);
  return risultato;
}

function paginaCondivisione({ urlBase, percorso, hash, titolo, descrizione, immagine, sito, tipo, data }) {
  const profondita = percorso.split("/").filter(Boolean).length;
  const su = "../".repeat(profondita);
  const assoluto = (p) => (/^https?:/.test(p) ? p : urlBase ? urlBase + p : su + p);
  const url = urlBase ? urlBase + percorso : "";
  const nomeSito = sito.titolo || "Fogli Volanti";
  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(titolo)} — ${escHtml(nomeSito)}</title>
<meta name="description" content="${escHtml(descrizione)}">
${url ? `<link rel="canonical" href="${escHtml(url)}">` : ""}
<meta property="og:site_name" content="${escHtml(nomeSito)}">
<meta property="og:locale" content="it_IT">
<meta property="og:type" content="${tipo}">
<meta property="og:title" content="${escHtml(titolo)}">
<meta property="og:description" content="${escHtml(descrizione)}">
${url ? `<meta property="og:url" content="${escHtml(url)}">` : ""}
<meta property="og:image" content="${escHtml(assoluto(immagine))}">
<meta property="og:image:alt" content="${escHtml(titolo)}">
${data ? `<meta property="article:published_time" content="${escHtml(data)}">` : ""}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escHtml(titolo)}">
<meta name="twitter:description" content="${escHtml(descrizione)}">
<meta name="twitter:image" content="${escHtml(assoluto(immagine))}">
<meta name="theme-color" content="#f2ead8">
<link rel="icon" href="${su}assets/icone/favicon-64.png?v=2" type="image/png">
<meta http-equiv="refresh" content="0; url=${su}${hash}">
<script>try{sessionStorage.setItem("fv-provenienza",document.referrer)}catch(e){}location.replace("${su}${hash}");</script>
<style>body{font-family:Georgia,serif;background:#f2ead8;color:#1c1b19;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px}a{color:inherit}</style>
</head>
<body>
<main>
<h1>${escHtml(titolo)}</h1>
<p>${escHtml(descrizione)}</p>
<p><a href="${su}${hash}">Apri il foglio →</a></p>
</main>
</body>
</html>
`;
}

async function pubblica(indice) {
  let sharp = null;
  try { sharp = require("sharp"); } catch { console.warn("  (sharp non disponibile: le immagini dei social non verranno ritagliate)"); }
  const sito = indice.sito;
  let urlBase = (process.env.SITO_URL || sito.indirizzo || "").trim();
  if (urlBase && !urlBase.endsWith("/")) urlBase += "/";
  if (!urlBase) console.warn("  ! indirizzo del sito sconosciuto: le anteprime social potrebbero non mostrare l'immagine");

  for (const d of ["f", "p", "c", "condivisione"]) fs.rmSync(path.join(RADICE, d), { recursive: true, force: true });
  const cache = new Map();
  const scrivi = (percorso, html) => {
    const f = path.join(RADICE, percorso, "index.html");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, html);
  };
  const urls = [""];
  let n = 0;
  const descr = sito.descrizione || sito.intro || "";

  async function foglio(f, cartella) {
    const percorso = `f/${cartella ? cartella + "/" : ""}${f.slug}/`;
    const immagine = await immagineSocial(f.copertina, sharp, cache);
    scrivi(percorso, paginaCondivisione({ urlBase, percorso, hash: `#/f/${cartella ? cartella + "/" : ""}${f.slug}`,
      titolo: f.titolo, descrizione: f.estratto || descr, immagine, sito, tipo: "article", data: f.data }));
    urls.push(percorso); n++;
  }
  async function giro(c) {
    if (c.percorso) {
      const percorso = `c/${c.percorso}/`;
      scrivi(percorso, paginaCondivisione({ urlBase, percorso, hash: `#/c/${c.percorso}`, titolo: c.titolo,
        descrizione: c.descrizione || descr, immagine: "assets/condivisione.jpg?v=2", sito, tipo: "website" }));
      urls.push(percorso);
    }
    for (const f of c.fogli) await foglio(f, c.percorso);
    for (const x of c.cartelle) await giro(x);
  }
  await giro({ percorso: "", fogli: indice.sciolti, cartelle: indice.cartelle });
  for (const p of indice.pagine) {
    const percorso = `p/${p.slug}/`;
    const immagine = await immagineSocial(p.copertina, sharp, cache);
    scrivi(percorso, paginaCondivisione({ urlBase, percorso, hash: `#/p/${p.slug}`, titolo: p.titolo,
      descrizione: p.estratto || descr, immagine, sito, tipo: "website" }));
    urls.push(percorso); n++;
  }

  // Anteprima anche per la pagina principale
  const home = path.join(RADICE, "index.html");
  let html = fs.readFileSync(home, "utf8");
  const meta = `<!--social-->
  <meta property="og:site_name" content="${escHtml(sito.titolo || "Fogli Volanti")}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="it_IT">
  <meta property="og:title" content="${escHtml(sito.titolo || "Fogli Volanti")}">
  <meta property="og:description" content="${escHtml(descr)}">
  ${urlBase ? `<meta property="og:url" content="${escHtml(urlBase)}">` : ""}
  <meta property="og:image" content="${escHtml((urlBase || "") + "assets/condivisione.jpg?v=2")}">
  <meta name="twitter:card" content="summary_large_image">
  <!--/social-->`;
  html = html.replace(/<!--social-->[\s\S]*?<!--\/social-->/, meta);
  if (sito.titolo) html = html.replace(/<title>[^<]*<\/title>/, `<title>${escHtml(sito.titolo)}</title>`);
  if (descr) html = html.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escHtml(descr)}">`);
  // indirizzi nuovi per stile e codice a ogni pubblicazione: nessuno resta con la versione vecchia
  const versione = indice.generato.replace(/\D/g, "").slice(0, 14);
  html = html.replace(/(assets\/[\w.-]+\.(?:css|js))\?v=[\w-]+/g, `$1?v=${versione}`);
  fs.writeFileSync(home, html);

  // Sitemap e robots per i motori di ricerca
  if (urlBase) {
    fs.writeFileSync(path.join(RADICE, "sitemap.xml"),
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${escHtml(urlBase + u)}</loc></url>`).join("\n")}\n</urlset>\n`);
    fs.writeFileSync(path.join(RADICE, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${urlBase}sitemap.xml\n`);
  }

  // Versione del service worker: cambia a ogni pubblicazione, così le app installate si aggiornano
  const sw = path.join(RADICE, "sw.js");
  if (fs.existsSync(sw)) {
    fs.writeFileSync(sw, fs.readFileSync(sw, "utf8").replace(/const VERSIONE = "[^"]*";/, `const VERSIONE = "${versione}";`));
  }
  console.log(`✓ ${n} pagine di condivisione create${urlBase ? " per " + urlBase : ""}`);
}

async function main() {
  const { radice, pagine, sito } = costruisci();
  const indice = pulisci({
    generato: new Date().toISOString(),
    sito,
    sciolti: radice.fogli,       // fogli messi direttamente nella cartella "cartelle"
    cartelle: radice.cartelle,
    pagine,
  });
  fs.writeFileSync(path.join(ROOT, "indice.json"), JSON.stringify(indice, null, 2));
  const conta = (c) => c.fogli.length + c.cartelle.reduce((s, x) => s + conta(x), 0);
  const tot = indice.sciolti.length + indice.cartelle.reduce((s, c) => s + conta(c), 0);
  console.log(`✓ indice.json aggiornato — ${indice.cartelle.length} cartelle, ${tot} fogli, ${pagine.length} pagine`);
  if (PUBBLICA) await pubblica(indice);
}

main().catch((e) => { console.error(e); process.exit(1); });
