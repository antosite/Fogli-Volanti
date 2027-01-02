#!/usr/bin/env node
/* ==========================================================================
   Fogli Volanti — sincronizzazione con Notion

   Lo lancia l'automazione su GitHub (non serve farlo a mano).

   • Al PRIMO avvio crea nella pagina Notion indicata quattro tabelle
     (Fascicoli, Fogli, Pagine, Impostazioni) e ci IMPORTA i fogli .md già
     presenti nel sito; poi sposta quei file in /archivio (non li cancella).
   • A OGNI avvio legge Notion e riscrive /contenuti/notion con:
       cartelle/…/*.md   i fogli con stato "Pubblicato"
       pagine/*.md       le pagine
       sito.json         le impostazioni
       immagini/         le immagini scaricate (ridotte se troppo grandi)

   Servono due variabili (in GitHub: Settings → Secrets and variables → Actions):
     NOTION_TOKEN  il codice segreto dell'integrazione Notion
     NOTION_PAGE   il link della pagina Notion "Fogli Volanti"
   ========================================================================== */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const md = require("../assets/markdown.js");

const RADICE = path.join(__dirname, "..");
const CONT = path.join(RADICE, "contenuti");
const OUT = path.join(CONT, "notion");
const DIR_IMG = path.join(OUT, "immagini");
const FILE_DB = path.join(OUT, "database.json");
const API = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";
const LARGHEZZA_MAX = 1600;
const PAUSA = Number(process.env.NOTION_PAUSA || 340);

const TOKEN = (process.env.NOTION_TOKEN || "").trim();
const PAGINA = estraiId(process.env.NOTION_PAGE || "");
const SITO_URL = (process.env.SITO_URL || "").replace(/\/?$/, "/");

let sharp = null;
try { sharp = require("sharp"); } catch { /* senza sharp le immagini non vengono ridotte */ }

/* ======================= utilità ======================= */
function estraiId(s) {
  s = String(s).trim().split(/[?#]/)[0];
  const ultimo = s.split("/").pop().replace(/-/g, "");
  const m = ultimo.match(/([0-9a-f]{32})$/i);
  if (!m) return "";
  const h = m[1].toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const slugify = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "senza-titolo";
const breve = (id) => id.replace(/-/g, "").slice(0, 8);
const hash = (s) => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, 10);
const log = (...a) => console.log(...a);

let ultimaChiamata = 0;
async function api(metodo, percorso, corpo, tentativo = 0) {
  const attesa = PAUSA - (Date.now() - ultimaChiamata); // Notion permette circa 3 richieste al secondo
  if (attesa > 0) await pausa(attesa);
  ultimaChiamata = Date.now();
  const r = await fetch(API + percorso, {
    method: metodo,
    headers: { Authorization: `Bearer ${TOKEN}`, "Notion-Version": NOTION_VERSION, "Content-Type": "application/json" },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  if ((r.status === 429 || r.status >= 500) && tentativo < 5) {
    const dopo = Number(r.headers.get("retry-after")) || 2 ** tentativo;
    await pausa(dopo * 1000);
    return api(metodo, percorso, corpo, tentativo + 1);
  }
  const dati = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`Notion ${r.status} su ${metodo} ${percorso}: ${dati.message || r.statusText}`);
    e.status = r.status; e.code = dati.code;
    throw e;
  }
  return dati;
}
async function tutti(metodo, percorso, corpo) {
  const risultati = [];
  let cursore;
  do {
    const sep = percorso.includes("?") ? "&" : "?";
    const r = metodo === "GET"
      ? await api("GET", `${percorso}${sep}page_size=100${cursore ? `&start_cursor=${cursore}` : ""}`)
      : await api("POST", percorso, { ...(corpo || {}), page_size: 100, ...(cursore ? { start_cursor: cursore } : {}) });
    risultati.push(...r.results);
    cursore = r.has_more ? r.next_cursor : null;
  } while (cursore);
  return risultati;
}
const figli = (id) => tutti("GET", `/blocks/${id}/children`);

/* ======================= schema delle tabelle ======================= */
const testo = (t) => [{ type: "text", text: { content: String(t ?? "").slice(0, 2000) } }];
const STATI = { select: { options: [{ name: "Bozza", color: "gray" }, { name: "Pubblicato", color: "green" }] } };

const SCHEMI = {
  Fascicoli: {
    icona: "🗂️",
    proprieta: {
      "Nome": { title: {} },
      "Descrizione": { rich_text: {} },
      "Ordine": { number: {} },
      "Slug": { rich_text: {} },
    },
  },
  Fogli: {
    icona: "📄",
    proprieta: (ids) => ({
      "Titolo": { title: {} },
      "Stato": STATI,
      "Fascicolo": { relation: { database_id: ids.Fascicoli, type: "single_property", single_property: {} } },
      "Data": { date: {} },
      "Tag": { multi_select: {} },
      "Estratto": { rich_text: {} },
      "Copertina": { files: {} },
      "Ordine": { number: {} },
      "Slug": { rich_text: {} },
      "Visualizzazioni": { number: {} },
    }),
  },
  Pagine: {
    icona: "📌",
    proprieta: {
      "Titolo": { title: {} },
      "Stato": STATI,
      "Nel menu": { checkbox: {} },
      "Ordine": { number: {} },
      "Slug": { rich_text: {} },
      "Visualizzazioni": { number: {} },
    },
  },
  Impostazioni: {
    icona: "⚙️",
    proprieta: {
      "Voce": { title: {} },
      "Valore": { rich_text: {} },
      "Immagine": { files: {} },
      "A cosa serve": { rich_text: {} },
    },
  },
};

/* ======================= Markdown → blocchi Notion (importazione) ======================= */
function inlineANotion(s, ann = {}, link = null) {
  const out = [];
  const re = /(`[^`]+`)|(!?\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\))|(\*\*[\s\S]+?\*\*)|(__[\s\S]+?__)|(~~[\s\S]+?~~)|(==[\s\S]+?==)|(\*(?!\s)[^*\n]+?\*)|(<br\s*\/?>)|(<\/?[a-z][^>]*>)/gi;
  let i = 0, m;
  const piano = (t) => { if (t) out.push({ t, ann: { ...ann }, link }); };
  while ((m = re.exec(s))) {
    piano(s.slice(i, m.index));
    i = re.lastIndex;
    if (m[1]) out.push({ t: m[1].slice(1, -1), ann: { ...ann, code: true }, link });
    else if (m[2]) {
      if (m[2].startsWith("!")) continue; // immagini dentro il testo: gestite a parte
      const url = /^(https?:|mailto:)/i.test(m[4]) ? m[4] : (SITO_URL && !m[4].startsWith("#") ? SITO_URL + "contenuti/" + m[4] : null);
      out.push(...inlineANotion(m[3], ann, url || link));
    }
    else if (m[5]) out.push(...inlineANotion(m[5].slice(2, -2), { ...ann, bold: true }, link));
    else if (m[6]) out.push(...inlineANotion(m[6].slice(2, -2), { ...ann, bold: true }, link));
    else if (m[7]) out.push(...inlineANotion(m[7].slice(2, -2), { ...ann, strikethrough: true }, link));
    else if (m[8]) out.push(...inlineANotion(m[8].slice(2, -2), { ...ann, color: "yellow_background" }, link));
    else if (m[9]) out.push(...inlineANotion(m[9].slice(1, -1), { ...ann, italic: true }, link));
    else if (m[10]) out.push({ t: "\n", ann: { ...ann }, link: null });
    // m[11]: altri tag HTML, ignorati
  }
  piano(s.slice(i));
  return out;
}
function richText(s) {
  // unisce le righe del paragrafo come fa il Markdown (a capo = spazio, "  " finale = a capo vero)
  const testoUnito = String(s).replace(/ {2,}\n/g, "<br>").replace(/\\\n/g, "<br>").replace(/(<br\s*\/?>)\s*\n/gi, "$1").replace(/\n/g, " ");
  const pezzi = inlineANotion(testoUnito);
  const rt = [];
  for (const p of pezzi) {
    for (let k = 0; k < p.t.length; k += 1900) {
      rt.push({
        type: "text",
        text: { content: p.t.slice(k, k + 1900), link: p.link ? { url: p.link } : null },
        annotations: { bold: !!p.ann.bold, italic: !!p.ann.italic, strikethrough: !!p.ann.strikethrough, underline: false, code: !!p.ann.code, color: p.ann.color || "default" },
      });
    }
  }
  // togli spazi/a capo in eccesso alla fine
  while (rt.length && !rt[rt.length - 1].text.content.trim()) rt.pop();
  if (rt.length) rt[rt.length - 1].text.content = rt[rt.length - 1].text.content.replace(/\s+$/, "");
  return rt.slice(0, 100);
}
const CALLOUT = {
  nota: { emoji: "📝", colore: "yellow_background" },
  idea: { emoji: "💡", colore: "green_background" },
  info: { emoji: "ℹ️", colore: "blue_background" },
  attenzione: { emoji: "⚠️", colore: "red_background" },
};
const LINGUAGGI = new Set(["javascript", "typescript", "python", "html", "css", "json", "bash", "shell", "markdown", "yaml", "sql", "java", "c", "c++", "php", "ruby", "go", "rust", "swift", "kotlin", "xml"]);

function spotifyPulito(u) {
  const i = md.spotifyInfo(u);
  return i ? `https://open.spotify.com/${i.tipo}/${i.id}` : null;
}

// Converte il testo di un foglio in blocchi Notion. "immagine" è una funzione async che
// trasforma un percorso in un oggetto file Notion (caricato o esterno).
async function mdANotion(src, immagine) {
  const righe = src.replace(/\r\n?/g, "\n").split("\n");
  const blocchi = [];
  let i = 0;
  const par = (t) => ({ type: "paragraph", paragraph: { rich_text: richText(t) } });

  async function bloccoImmagine(alt, src, didascalia) {
    const file = await immagine(src);
    if (!file) return par(`[immagine: ${src}]`);
    return { type: "image", image: { ...file, caption: didascalia ? richText(didascalia) : [] } };
  }

  while (i < righe.length) {
    const r = righe[i];
    if (!r.trim()) { i++; continue; }

    const fence = r.match(/^\s*(```|~~~)\s*([\w+-]*)/);
    if (fence) {
      const buf = []; i++;
      while (i < righe.length && !righe[i].trim().startsWith(fence[1])) buf.push(righe[i++]);
      i++;
      const lang = (fence[2] || "").toLowerCase();
      blocchi.push({ type: "code", code: { rich_text: [{ type: "text", text: { content: buf.join("\n").slice(0, 2000) } }], language: LINGUAGGI.has(lang) ? lang : "plain text" } });
      continue;
    }
    let m;
    if ((m = r.match(/^\s*::youtube\[([^\]]+)\](?:\(([^)]*)\))?\s*$/i))) {
      const id = md.youtubeId(m[1]);
      blocchi.push(id ? { type: "video", video: { type: "external", external: { url: `https://www.youtube.com/watch?v=${id}` }, caption: m[2] ? richText(m[2]) : [] } } : par(r));
      i++; continue;
    }
    if (/^\s*https?:\/\/\S+\s*$/.test(r) && md.youtubeId(r)) {
      blocchi.push({ type: "video", video: { type: "external", external: { url: `https://www.youtube.com/watch?v=${md.youtubeId(r)}` } } });
      i++; continue;
    }
    if ((m = r.match(/^\s*::spotify\[([^\]]+)\](?:\(([^)]*)\))?\s*$/i)) || (/^\s*https?:\/\/open\.spotify\.com\/\S+\s*$/.test(r) && (m = [r, r.trim()]))) {
      const u = spotifyPulito(m[1]);
      if (u) blocchi.push({ type: "embed", embed: { url: u } });
      else blocchi.push({ type: "callout", callout: { rich_text: richText("Qui va il link Spotify dell'episodio: incollalo e scegli “Incorpora”."), icon: { type: "emoji", emoji: "🎧" }, color: "gray_background" } });
      i++; continue;
    }
    if ((m = r.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/))) {
      const tipo = m[1].length <= 2 ? "heading_1" : m[1].length === 3 ? "heading_2" : "heading_3";
      blocchi.push({ type: tipo, [tipo]: { rich_text: richText(m[2]) } });
      i++; continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(r)) { blocchi.push({ type: "divider", divider: {} }); i++; continue; }

    if (/^\s*>/.test(r)) {
      const buf = [];
      while (i < righe.length && /^\s*>/.test(righe[i])) buf.push(righe[i++].replace(/^\s*>\s?/, ""));
      const call = buf[0] && buf[0].match(/^\[!(\w+)\]\s*(.*)$/);
      if (call) {
        const tipo = CALLOUT[call[1].toLowerCase()] || CALLOUT.nota;
        const corpo = buf.slice(1).join("\n").trim();
        const paragrafi = corpo.split(/\n\s*\n/);
        const primo = paragrafi.shift() || "";
        const rt = [];
        if (call[2]) rt.push(...richText(`**${call[2]}**`));
        if (call[2] && primo) rt.push({ type: "text", text: { content: "\n" } });
        if (primo) rt.push(...richText(primo));
        const resto = paragrafi.length ? await mdANotion(paragrafi.join("\n\n"), immagine) : [];
        blocchi.push({ type: "callout", callout: { rich_text: rt.length ? rt : testo(" "), icon: { type: "emoji", emoji: tipo.emoji }, color: tipo.colore, ...(resto.length ? { children: resto } : {}) } });
      } else {
        const t = buf.join("\n").replace(/\n\s*\n/g, "<br><br>").replace(/\n/g, " ");
        blocchi.push({ type: "quote", quote: { rich_text: richText(t) } });
      }
      continue;
    }

    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(r)) {
      const voci = [];
      while (i < righe.length && (/^\s*(?:[-*+]|\d+[.)])\s+/.test(righe[i]) || (/^\s{2,}\S/.test(righe[i]) && voci.length))) {
        const rr = righe[i++];
        const lm = rr.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (lm) voci.push({ livello: Math.floor(lm[1].replace(/\t/g, "  ").length / 2), num: /\d/.test(lm[2]), testo: lm[3] });
        else voci[voci.length - 1].testo += " " + rr.trim();
      }
      const crea = (v) => {
        const task = v.testo.match(/^\[( |x|X)\]\s+(.*)$/);
        if (task) return { type: "to_do", to_do: { rich_text: richText(task[2]), checked: task[1] !== " " } };
        const tipo = v.num ? "numbered_list_item" : "bulleted_list_item";
        return { type: tipo, [tipo]: { rich_text: richText(v.testo) } };
      };
      const pila = [];
      for (const v of voci) {
        const b = crea(v);
        while (pila.length && pila[pila.length - 1].livello >= v.livello) pila.pop();
        if (pila.length && pila.length < 2) {
          const padre = pila[pila.length - 1].b;
          const corpo = padre[padre.type];
          (corpo.children = corpo.children || []).push(b);
        } else if (pila.length) {
          blocchi.push(b); // troppo annidato per Notion in un colpo solo: lo mettiamo al primo livello
        } else blocchi.push(b);
        pila.push({ livello: v.livello, b });
      }
      continue;
    }

    if (r.includes("|") && righe[i + 1] && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(righe[i + 1])) {
      const buf = [];
      while (i < righe.length && righe[i].includes("|")) buf.push(righe[i++]);
      const celle = (x) => x.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const testa = celle(buf[0]);
      const corpo = buf.slice(2).map(celle);
      const larghezza = testa.length;
      const riga = (cs) => ({ type: "table_row", table_row: { cells: Array.from({ length: larghezza }, (_, k) => richText(cs[k] || "")) } });
      blocchi.push({ type: "table", table: { table_width: larghezza, has_column_header: true, has_row_header: false, children: [riga(testa), ...corpo.map(riga)] } });
      continue;
    }

    if (/^\s*<iframe/i.test(r)) {
      const s = r.match(/src="([^"]+)"/);
      if (s) blocchi.push({ type: "embed", embed: { url: s[1] } });
      i++; continue;
    }

    // paragrafo (con eventuali immagini)
    const buf = [];
    while (i < righe.length && righe[i].trim() &&
      !/^(#{1,6}\s|\s*>|\s*```|\s*~~~|\s*(?:[-*+]|\d+[.)])\s+|\s*::youtube|\s*::spotify)/.test(righe[i]) &&
      !/^\s*([-*_])(\s*\1){2,}\s*$/.test(righe[i])) buf.push(righe[i++]);
    const p = buf.join("\n");
    const imgs = [...p.matchAll(/!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)/g)];
    const senza = p.replace(/!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)/g, "").trim();
    if (senza.replace(/<br\s*\/?>/gi, "").trim()) blocchi.push(par(senza));
    for (const im of imgs) blocchi.push(await bloccoImmagine(im[1], im[2], im[3]));
  }
  return blocchi;
}

/* ======================= caricamento immagini su Notion ======================= */
const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", heic: "image/heic" };
const caricati = new Map();
async function fileNotion(src) {
  // Per i file del sito prova a caricarli su Notion; altrimenti usa l'indirizzo pubblico.
  if (/^https?:/i.test(src)) return { type: "external", external: { url: src } };
  if (caricati.has(src)) return caricati.get(src);
  const locale = path.join(CONT, src);
  let risultato = null;
  if (fs.existsSync(locale)) {
    try {
      const nome = path.basename(locale);
      const ext = nome.split(".").pop().toLowerCase();
      let dati = fs.readFileSync(locale);
      let tipo = MIME[ext] || "application/octet-stream";
      let nomeFinale = nome;
      if (ext === "svg" && sharp) { // Notion non mostra bene gli SVG: li trasformiamo in PNG
        dati = await sharp(dati, { density: 200 }).png().toBuffer();
        tipo = "image/png"; nomeFinale = nome.replace(/\.svg$/i, ".png");
      }
      const fu = await api("POST", "/file_uploads", { filename: nomeFinale, content_type: tipo });
      const form = new FormData();
      form.append("file", new Blob([dati], { type: tipo }), nomeFinale);
      const r = await fetch(`${API}/file_uploads/${fu.id}/send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}`, "Notion-Version": NOTION_VERSION },
        body: form,
      });
      if (!r.ok) throw new Error(`caricamento ${r.status}`);
      risultato = { type: "file_upload", file_upload: { id: fu.id } };
    } catch (e) {
      log(`  ! non riesco a caricare ${src} su Notion (${e.message}): uso il link del sito`);
    }
  }
  if (!risultato && SITO_URL) risultato = { type: "external", external: { url: SITO_URL + "contenuti/" + src.split("/").map(encodeURIComponent).join("/") } };
  caricati.set(src, risultato);
  return risultato;
}

/* ======================= creazione tabelle + importazione ======================= */
async function creaDatabase(nome, ids) {
  const s = SCHEMI[nome];
  const proprieta = typeof s.proprieta === "function" ? s.proprieta(ids) : s.proprieta;
  const db = await api("POST", "/databases", {
    parent: { type: "page_id", page_id: PAGINA },
    is_inline: true,
    icon: { type: "emoji", emoji: s.icona },
    title: testo(nome),
    properties: proprieta,
  });
  log(`  + creata la tabella ${nome}`);
  return db.id;
}

async function creaPagina(dbId, proprieta, blocchi, icona) {
  const primi = blocchi.slice(0, 100);
  const pagina = await api("POST", "/pages", {
    parent: { database_id: dbId },
    ...(icona ? { icon: { type: "emoji", emoji: icona } } : {}),
    properties: proprieta,
    children: primi,
  });
  for (let k = 100; k < blocchi.length; k += 100) {
    await api("PATCH", `/blocks/${pagina.id}/children`, { children: blocchi.slice(k, k + 100) });
  }
  return pagina.id;
}

async function aggiungiGuida() {
  const guida = [
    { type: "callout", callout: { icon: { type: "emoji", emoji: "🪁" }, color: "blue_background", rich_text: richText("**Come funziona**\nScrivi i fogli nella tabella **Fogli**: si apre ogni riga come una pagina e la scrivi come vuoi. Sul sito escono solo quelli con **Stato = Pubblicato**. Le categorie sono in **Fascicoli**, le pagine fisse (Chi sono, Contatti…) in **Pagine**, titolo, social e statistiche del sito in **Impostazioni**. La colonna **Visualizzazioni** si riempie da sola. Il sito si aggiorna da solo ogni ora; se hai fretta, su GitHub: Actions → Pubblica Fogli Volanti → Run workflow.") } },
    { type: "callout", callout: { icon: { type: "emoji", emoji: "✍️" }, color: "gray_background", rich_text: richText("**Trucchi**\nCallout = nota con una riga nera sopra; se inizia in grassetto, quella riga diventa il titolo. Testo con un colore di sfondo = evidenziato in grigio. Link YouTube o Spotify incollati come “Incorpora” = player. La didascalia delle immagini compare sotto, in corsivo. La Copertina fa da immagine del video e da anteprima sui social. Non rinominare le quattro tabelle e non cambiare i nomi delle colonne.") } },
  ];
  await api("PATCH", `/blocks/${PAGINA}/children`, { children: guida });
}

function leggiAlberoMd(dir, percorso = "") {
  // legge i .md scritti a mano, per importarli
  const voci = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => !d.name.startsWith(".")) : [];
  const info = path.join(dir, "_cartella.md");
  const fm = fs.existsSync(info) ? md.frontMatter(fs.readFileSync(info, "utf8")) : { meta: {}, body: "" };
  return {
    nome: path.basename(dir), percorso, meta: fm.meta, body: fm.body,
    fogli: voci.filter((v) => v.isFile() && /\.md$/i.test(v.name) && v.name !== "_cartella.md")
      .map((v) => ({ file: path.join(dir, v.name), ...md.frontMatter(fs.readFileSync(path.join(dir, v.name), "utf8")) })),
    cartelle: voci.filter((v) => v.isDirectory()).map((v) => leggiAlberoMd(path.join(dir, v.name), percorso ? `${percorso}/${v.name}` : v.name)),
  };
}

function proprietaFoglio(meta, file, fascicoloId) {
  const titolo = String(meta.titolo || path.basename(file, ".md"));
  const tag = Array.isArray(meta.tag) ? meta.tag : meta.tag ? [meta.tag] : [];
  const p = {
    "Titolo": { title: testo(titolo) },
    "Stato": { select: { name: meta.bozza === true ? "Bozza" : "Pubblicato" } },
    "Slug": { rich_text: testo(path.basename(file, ".md")) },
  };
  if (fascicoloId) p["Fascicolo"] = { relation: [{ id: fascicoloId }] };
  if (meta.data && /^\d{4}-\d{2}-\d{2}/.test(String(meta.data))) p["Data"] = { date: { start: String(meta.data).slice(0, 10) } };
  if (tag.length) p["Tag"] = { multi_select: tag.map((t) => ({ name: String(t).replace(/,/g, " ").slice(0, 100) })) };
  if (meta.estratto) p["Estratto"] = { rich_text: testo(meta.estratto) };
  if (typeof meta.ordine === "number") p["Ordine"] = { number: meta.ordine };
  return p;
}

async function importa(ids) {
  log("→ Importo in Notion i fogli già presenti sul sito…");
  const albero = leggiAlberoMd(path.join(CONT, "cartelle"));
  let nFogli = 0, nCartelle = 0;

  async function importaFoglio(f, fascicoloId) {
    const p = proprietaFoglio(f.meta, f.file, fascicoloId);
    if (f.meta.copertina) {
      const c = await fileNotion(String(f.meta.copertina));
      if (c) p["Copertina"] = { files: [{ name: path.basename(String(f.meta.copertina)).slice(0, 100), ...c }] };
    }
    const corpo = f.body.replace(/^#\s+.+\n/, "");
    const blocchi = await mdANotion(corpo, fileNotion);
    try {
      await creaPagina(ids.Fogli, p, blocchi);
    } catch (e) {
      // se un'immagine caricata non viene accettata riprova senza copertina caricata
      log(`  ! ${path.basename(f.file)}: ${e.message} — riprovo in modo semplificato`);
      delete p["Copertina"];
      const semplici = blocchi.filter((b) => b.type !== "image" || b.image.type === "external");
      await creaPagina(ids.Fogli, p, semplici);
    }
    nFogli++;
    log(`  ✓ foglio: ${p.Titolo.title[0].text.content}`);
  }

  async function importaCartella(c, padreId) {
    let id = null;
    if (c.percorso) {
      const m = c.meta;
      const props = {
        "Nome": { title: testo(m.titolo || c.nome) },
        "Slug": { rich_text: testo(c.nome) },
      };
      if (m.descrizione) props["Descrizione"] = { rich_text: testo(m.descrizione) };
      if (typeof m.ordine === "number") props["Ordine"] = { number: m.ordine };
      if (padreId) props["Dentro a"] = { relation: [{ id: padreId }] };
      id = await creaPagina(ids.Fascicoli, props, c.body.trim() ? await mdANotion(c.body, fileNotion) : []);
      nCartelle++;
      log(`  ✓ fascicolo: ${m.titolo || c.nome}`);
    }
    for (const f of c.fogli) await importaFoglio(f, id);
    for (const x of c.cartelle) await importaCartella(x, id);
  }
  await importaCartella(albero, null);

  // pagine
  const dirPagine = path.join(CONT, "pagine");
  let nPagine = 0;
  if (fs.existsSync(dirPagine)) {
    for (const nome of fs.readdirSync(dirPagine).filter((f) => /\.md$/i.test(f))) {
      const { meta, body } = md.frontMatter(fs.readFileSync(path.join(dirPagine, nome), "utf8"));
      const props = {
        "Titolo": { title: testo(meta.titolo || nome.replace(/\.md$/, "")) },
        "Stato": { select: { name: meta.bozza === true ? "Bozza" : "Pubblicato" } },
        "Nel menu": { checkbox: meta.menu !== false },
        "Slug": { rich_text: testo(nome.replace(/\.md$/, "")) },
      };
      if (typeof meta.ordine === "number") props["Ordine"] = { number: meta.ordine };
      await creaPagina(ids.Pagine, props, await mdANotion(body, fileNotion));
      nPagine++;
      log(`  ✓ pagina: ${meta.titolo || nome}`);
    }
  }

  // impostazioni
  let sito = {};
  try { sito = JSON.parse(fs.readFileSync(path.join(CONT, "sito.json"), "utf8")); } catch {}
  const voci = [
    ["Titolo", sito.titolo, "La scritta in alto. L'ultima parola va in corsivo."],
    ["Descrizione", sito.descrizione, "Il testo dell'anteprima quando si condivide il sito, e per Google."],
    ["Autore", sito.autore, "Il nome nei crediti."],
    ["Piè di pagina", sito.piede, "La riga in fondo a ogni pagina."],
    ...(sito.social || []).map((x) => [`Social: ${x.nome}`, x.url, "Link in fondo al sito. Per aggiungerne uno: nuova riga “Social: Nome”."]),
    ["Statistiche", "", "Il codice di GoatCounter (la parte prima di .goatcounter.com). Vuoto = visualizzazioni non contate."],
    ["Mostra visualizzazioni", "no", "sì = il numero si vede anche sul sito. no = lo vedi solo tu."],
    ["Visualizzazioni totali", "", "Si riempie da sola."],
    ["Firma", "", "Immagine in fondo al sito (colonna Immagine). Vuota = logo anto."],
    ["Logo", "", "Immagine in alto a destra (colonna Immagine). Vuota = i due fogli."],
    ["Icona", "", "Icona della scheda del browser (colonna Immagine). Vuota = i due fogli."],
  ];
  for (const [voce, valore, aiuto] of voci) {
    await api("POST", "/pages", { parent: { database_id: ids.Impostazioni }, properties: { "Voce": { title: testo(voce) }, "Valore": { rich_text: valore ? testo(valore) : [] }, "A cosa serve": { rich_text: testo(aiuto) } } });
  }
  log(`  ✓ impostazioni (${voci.length} voci)`);
  log(`✓ Importati ${nCartelle} fascicoli, ${nFogli} fogli e ${nPagine} pagine`);

  // sposta i file importati in /archivio, così il sito non li mostra due volte
  const arch = path.join(RADICE, "archivio");
  fs.mkdirSync(arch, { recursive: true });
  for (const d of ["cartelle", "pagine"]) {
    const da = path.join(CONT, d);
    if (fs.existsSync(da)) fs.renameSync(da, path.join(arch, d));
  }
  fs.writeFileSync(path.join(arch, "LEGGIMI.md"), `# Archivio\n\nQuesti sono i fogli .md che c'erano sul sito prima del collegamento con Notion (importati il ${new Date().toISOString().slice(0, 10)}).\nIl sito non li legge più: ora i contenuti arrivano da Notion. Puoi tenerli come copia di sicurezza o cancellarli.\n`);
}

async function preparaDatabase() {
  let ids = {};
  try { ids = JSON.parse(fs.readFileSync(FILE_DB, "utf8")); } catch {}
  // verifica che esistano ancora; altrimenti cercali per nome nella pagina
  const validi = {};
  for (const [nome, id] of Object.entries(ids)) {
    try { const db = await api("GET", `/databases/${id}`); if (!db.archived && !db.in_trash) validi[nome] = id; } catch {}
  }
  const mancanti = Object.keys(SCHEMI).filter((n) => !validi[n]);
  if (mancanti.length) {
    for (const b of await figli(PAGINA)) {
      if (b.type === "child_database" && mancanti.includes(b.child_database.title.trim())) validi[b.child_database.title.trim()] = b.id;
    }
  }
  const daCreare = Object.keys(SCHEMI).filter((n) => !validi[n]);
  let nuove = false;
  if (daCreare.length) {
    log("→ Preparo le tabelle in Notion…");
    if (daCreare.length === 4) await aggiungiGuida();
    for (const n of ["Fascicoli", "Fogli", "Pagine", "Impostazioni"]) {
      if (!validi[n]) validi[n] = await creaDatabase(n, validi);
    }
    if (daCreare.includes("Fascicoli")) {
      await api("PATCH", `/databases/${validi.Fascicoli}`, { properties: { "Dentro a": { relation: { database_id: validi.Fascicoli, type: "single_property", single_property: {} } } } });
    }
    nuove = daCreare.includes("Fogli");
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(FILE_DB, JSON.stringify(validi, null, 2) + "\n");
  return { ids: validi, nuove };
}

/* ======================= Notion → Markdown (sincronizzazione) ======================= */
const usate = new Set();
const mappaPagine = new Map(); // id pagina Notion → indirizzo sul sito

async function scarica(url, chiave, nomeSuggerito) {
  // scarica un file di Notion in contenuti/notion/immagini e restituisce il percorso per il sito
  let estensione = (decodeURIComponent(new URL(url).pathname).match(/\.([a-z0-9]{2,5})$/i) || [])[1];
  estensione = (estensione || (nomeSuggerito || "").split(".").pop() || "bin").toLowerCase();
  if (estensione === "jpeg") estensione = "jpg";
  const nome = `${chiave}.${estensione}`;
  const dest = path.join(DIR_IMG, nome);
  usate.add(nome);
  if (fs.existsSync(dest)) return `notion/immagini/${nome}`;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    let dati = Buffer.from(await r.arrayBuffer());
    if (sharp && /^(jpg|png|webp)$/.test(estensione)) {
      try {
        const img = sharp(dati, { failOn: "none" }).rotate();
        const info = await img.metadata();
        if ((info.width || 0) > LARGHEZZA_MAX) {
          let p = img.resize({ width: LARGHEZZA_MAX, withoutEnlargement: true });
          p = estensione === "jpg" ? p.jpeg({ quality: 82, mozjpeg: true }) : estensione === "png" ? p.png({ compressionLevel: 9 }) : p.webp({ quality: 82 });
          dati = await p.toBuffer();
        }
      } catch { /* se non riesce a ridimensionare tiene l'originale */ }
    }
    if (estensione === "heic" && sharp) { // le foto di iPhone: le trasformiamo in JPG
      try {
        dati = await sharp(dati).rotate().resize({ width: LARGHEZZA_MAX, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
        usate.delete(nome);
        const nj = `${chiave}.jpg`;
        usate.add(nj);
        fs.mkdirSync(DIR_IMG, { recursive: true });
        fs.writeFileSync(path.join(DIR_IMG, nj), dati);
        return `notion/immagini/${nj}`;
      } catch {}
    }
    fs.mkdirSync(DIR_IMG, { recursive: true });
    fs.writeFileSync(dest, dati);
    return `notion/immagini/${nome}`;
  } catch (e) {
    log(`  ! download non riuscito (${e.message}): ${nomeSuggerito || url.slice(0, 60)}`);
    usate.delete(nome);
    return null;
  }
}
function chiaveFile(oggetto, id) {
  // stessa immagine = stesso nome di file, così non la riscarichiamo a ogni giro
  const url = oggetto.type === "external" ? oggetto.external.url : oggetto.file.url.split("?")[0];
  return `${breve(id)}-${hash(url)}`;
}
async function urlFile(oggetto, id) {
  if (!oggetto) return null;
  if (oggetto.type === "external") return oggetto.external.url;
  return scarica(oggetto.file.url, chiaveFile(oggetto, id), oggetto.name);
}

function rtAMd(rt) {
  return (rt || []).map((x) => {
    let t = x.plain_text || "";
    if (!t) return "";
    const a = x.annotations || {};
    if (x.type === "equation") return "`" + t + "`";
    if (a.code) t = "`" + t.replace(/`/g, "'") + "`";
    const lead = t.match(/^\s*/)[0], trail = t.match(/\s*$/)[0];
    let core = t.trim();
    if (!core) return t;
    if (!a.code) {
      if (a.bold) core = `**${core}**`;
      if (a.italic) core = `*${core}*`;
      if (a.strikethrough) core = `~~${core}~~`;
      if (a.color && a.color.endsWith("_background")) core = `==${core}==`;
    }
    let href = x.href || (x.text && x.text.link && x.text.link.url);
    if (href) {
      const idm = href.replace(/-/g, "").match(/([0-9a-f]{32})(?:[?#].*)?$/i);
      if (idm && mappaPagine.has(idm[1])) href = mappaPagine.get(idm[1]);
      core = `[${core}](${href})`;
    }
    return lead + core + trail;
  }).join("").replace(/\n/g, "  \n");
}
const piano = (rt) => (rt || []).map((x) => x.plain_text).join("");

function tipoCallout(c) {
  const e = c.icon && c.icon.type === "emoji" ? c.icon.emoji : "";
  if (/💡|🌱|✅|🟢/.test(e)) return "idea";
  if (/⚠|❗|🚨|❌|🔴|‼/.test(e)) return "attenzione";
  if (/ℹ|📘|🔵|💬|📎/.test(e)) return "info";
  const col = c.color || "";
  if (col.startsWith("green")) return "idea";
  if (col.startsWith("red") || col.startsWith("pink") || col.startsWith("orange")) return "attenzione";
  if (col.startsWith("blue")) return "info";
  return "nota";
}
function embedMd(url, didascalia) {
  if (md.youtubeId(url) && /youtu/.test(url)) return `::youtube[${url}]${didascalia ? `(${didascalia})` : ""}`;
  if (md.spotifyInfo(url)) return `::spotify[${url}]`;
  return null;
}

async function blocchiAMd(blocchi, paginaId, rientro = "") {
  const out = [];
  let numero = 0;
  for (const b of blocchi) {
    const t = b.type;
    const d = b[t] || {};
    const sotto = async (r = rientro) => (b.has_children && !["child_page", "child_database"].includes(t) ? blocchiAMd(await figli(b.id), paginaId, r) : "");
    if (t !== "numbered_list_item") numero = 0;
    const cap = d.caption ? piano(d.caption).replace(/"/g, "'") : "";
    switch (t) {
      case "paragraph": {
        const testoP = rtAMd(d.rich_text);
        out.push(rientro + testoP, "");
        const s = await sotto(rientro + "  "); if (s) out.push(s);
        break;
      }
      case "heading_1": case "heading_2": case "heading_3": {
        const liv = { heading_1: "##", heading_2: "###", heading_3: "####" }[t];
        out.push(`${liv} ${rtAMd(d.rich_text)}`, "");
        const s = await sotto(); if (s) out.push(s);
        break;
      }
      case "bulleted_list_item": case "numbered_list_item": case "to_do": {
        const segno = t === "bulleted_list_item" ? "- " : t === "to_do" ? `- [${d.checked ? "x" : " "}] ` : `${++numero}. `;
        out.push(rientro + segno + rtAMd(d.rich_text).replace(/ {2}\n/g, " "));
        const s = await sotto(rientro + (t === "numbered_list_item" ? "   " : "  "));
        if (s) out.push(s.replace(/\n+$/, ""));
        const prossimo = blocchi[blocchi.indexOf(b) + 1];
        if (!prossimo || prossimo.type !== t) out.push("");
        break;
      }
      case "quote": {
        const righe = rtAMd(d.rich_text).split("\n");
        out.push(...righe.map((r) => "> " + r));
        const s = await sotto(); if (s) out.push(...s.trim().split("\n").map((r) => "> " + r));
        out.push("");
        break;
      }
      case "callout": {
        const tipo = tipoCallout(d);
        const rt = d.rich_text || [];
        let titolo = "", corpo = rt;
        // se inizia con una parte in grassetto seguita da un a capo, diventa il titolo del post-it
        if (rt[0] && rt[0].annotations.bold) {
          const k = rt.findIndex((x) => /\n/.test(x.plain_text) || !x.annotations.bold);
          const fine = k === -1 ? rt.length : k;
          const resto = rt.slice(fine);
          if (!resto.length || /^\s*\n/.test(resto[0].plain_text)) {
            titolo = piano(rt.slice(0, fine)).trim();
            corpo = resto.map((x, n) => (n === 0 ? { ...x, plain_text: x.plain_text.replace(/^\s*\n/, "") } : x));
          }
        }
        out.push(`> [!${tipo}]${titolo ? " " + titolo : ""}`);
        const testoC = rtAMd(corpo).trim();
        if (testoC) out.push(...testoC.split("\n").map((r) => "> " + r));
        const s = await sotto(); if (s) out.push(">", ...s.trim().split("\n").map((r) => "> " + r));
        out.push("");
        break;
      }
      case "code":
        out.push("```" + (d.language && d.language !== "plain text" ? d.language : ""), piano(d.rich_text), "```", "");
        break;
      case "divider": out.push("---", ""); break;
      case "equation": out.push("`" + d.expression + "`", ""); break;
      case "image": {
        const u = await urlFile(d, b.id);
        if (u) out.push(`![${cap}](${u}${cap ? ` "${cap}"` : ""})`, "");
        break;
      }
      case "video": {
        const u = d.type === "external" ? d.external.url : null;
        if (u && embedMd(u, cap)) out.push(embedMd(u, cap), "");
        else {
          const f = await urlFile(d, b.id);
          if (f) out.push(`<figure class="video"><video controls playsinline preload="metadata" src="${/^https?:/.test(f) ? f : "contenuti/" + f}" style="width:100%;border-radius:3px"></video></figure>`, "");
        }
        break;
      }
      case "audio": {
        const f = await urlFile(d, b.id);
        if (f) out.push(`<audio controls preload="metadata" src="${/^https?:/.test(f) ? f : "contenuti/" + f}" style="width:100%"></audio>`, "");
        break;
      }
      case "file": case "pdf": {
        const f = await urlFile(d, b.id);
        if (f) out.push(`[📎 ${cap || d.name || "Allegato"}](${f})`, "");
        break;
      }
      case "embed": case "bookmark": case "link_preview": {
        const u = d.url;
        if (!u) break;
        const e = embedMd(u, cap);
        if (e) out.push(e, "");
        else if (t === "embed") out.push(`<div class="video-box" style="aspect-ratio:auto;height:420px"><iframe src="${u}" loading="lazy" style="width:100%;height:100%;border:0"></iframe></div>`, "");
        else out.push(`[${cap || u}](${u})`, "");
        break;
      }
      case "table": {
        const righe = await figli(b.id);
        const celle = righe.map((r) => r.table_row.cells.map((c) => rtAMd(c).replace(/\|/g, "\\|").replace(/ {2}\n/g, " ")));
        if (!celle.length) break;
        const testa = d.has_column_header ? celle.shift() : celle[0].map(() => " ");
        out.push(`| ${testa.join(" | ")} |`, `|${testa.map(() => "---").join("|")}|`, ...celle.map((c) => `| ${c.join(" | ")} |`), "");
        break;
      }
      case "toggle": {
        out.push(`**▸ ${rtAMd(d.rich_text)}**`, "");
        const s = await sotto(); if (s) out.push(s);
        break;
      }
      case "column_list": case "column": case "synced_block": case "template": {
        const s = await sotto(); if (s) out.push(s);
        break;
      }
      default: break; // indice, breadcrumb, sottopagine, tabelle annidate: ignorati
    }
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

/* ---- proprietà ---- */
const prop = (p, nome) => (p.properties || {})[nome];
function valore(p, nome) {
  const x = prop(p, nome);
  if (!x) return null;
  switch (x.type) {
    case "title": case "rich_text": return piano(x[x.type]).trim() || null;
    case "number": return x.number;
    case "select": return x.select ? x.select.name : null;
    case "multi_select": return x.multi_select.map((o) => o.name);
    case "date": return x.date ? x.date.start : null;
    case "checkbox": return x.checkbox;
    case "relation": return x.relation.map((r) => r.id);
    case "files": return x.files;
    case "url": return x.url;
    default: return null;
  }
}
const pubblicato = (p) => {
  const s = valore(p, "Stato");
  return s ? /pubblicat/i.test(s) : false;
};
function yaml(meta) {
  const righe = ["---"];
  for (const [k, v] of Object.entries(meta)) {
    if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
    if (Array.isArray(v)) righe.push(`${k}: [${v.map((x) => String(x).replace(/[,\[\]]/g, " ").trim()).join(", ")}]`);
    else if (typeof v === "number" || typeof v === "boolean") righe.push(`${k}: ${v}`);
    else {
      const s = String(v).replace(/\s*\n\s*/g, " ").trim();
      righe.push(`${k}: ${/^["'\[#]|^(true|false|-?\d+(\.\d+)?)$/i.test(s) ? `"${s.replace(/"/g, "'")}"` : s}`);
    }
  }
  righe.push("---", "");
  return righe.join("\n");
}

async function sincronizza(ids) {
  log("→ Leggo Notion…");
  const [fascicoli, fogli, pagine, impostazioni] = await Promise.all([
    tutti("POST", `/databases/${ids.Fascicoli}/query`, {}),
    tutti("POST", `/databases/${ids.Fogli}/query`, {}),
    tutti("POST", `/databases/${ids.Pagine}/query`, {}),
    tutti("POST", `/databases/${ids.Impostazioni}/query`, {}),
  ]);

  // ripulisce l'uscita (le immagini restano: si riusano se non sono cambiate)
  for (const d of ["cartelle", "pagine"]) fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
  fs.rmSync(path.join(OUT, "sito.json"), { force: true });
  fs.mkdirSync(path.join(OUT, "cartelle"), { recursive: true });
  fs.mkdirSync(path.join(OUT, "pagine"), { recursive: true });

  // --- fascicoli: costruisce i percorsi (anche annidati)
  const perId = new Map(fascicoli.map((f) => [f.id.replace(/-/g, ""), f]));
  const percorsi = new Map();
  const slugUsati = new Map();
  function percorsoDi(f, visti = new Set()) {
    const id = f.id.replace(/-/g, "");
    if (percorsi.has(id)) return percorsi.get(id);
    if (visti.has(id)) return null; // evita giri infiniti
    visti.add(id);
    const padreId = (valore(f, "Dentro a") || [])[0];
    const padre = padreId ? perId.get(padreId.replace(/-/g, "")) : null;
    const base = padre ? percorsoDi(padre, visti) : "";
    let slug = slugify(valore(f, "Slug") || valore(f, "Nome") || "fascicolo");
    const chiave = base + "/" + slug;
    const n = (slugUsati.get(chiave) || 0) + 1;
    slugUsati.set(chiave, n);
    if (n > 1) slug += "-" + n;
    const p = base ? `${base}/${slug}` : slug;
    percorsi.set(id, p);
    return p;
  }
  fascicoli.forEach((f) => percorsoDi(f));

  // indirizzi dei fogli (servono per trasformare i link tra pagine Notion in link del sito)
  const daPubblicare = fogli.filter(pubblicato);
  const slugFogli = new Map();
  for (const f of daPubblicare) {
    const cart = percorsi.get(((valore(f, "Fascicolo") || [])[0] || "").replace(/-/g, "")) || "";
    let slug = slugify(valore(f, "Slug") || valore(f, "Titolo"));
    const k = cart + "/" + slug;
    const n = (slugFogli.get(k) || 0) + 1;
    slugFogli.set(k, n);
    if (n > 1) slug += "-" + n;
    f._cartella = cart; f._slug = slug;
    mappaPagine.set(f.id.replace(/-/g, ""), `#/f/${cart ? cart + "/" : ""}${slug}`);
  }
  const pagPubbl = pagine.filter(pubblicato);
  for (const p of pagPubbl) {
    p._slug = slugify(valore(p, "Slug") || valore(p, "Titolo"));
    mappaPagine.set(p.id.replace(/-/g, ""), `#/p/${p._slug}`);
  }
  for (const f of fascicoli) mappaPagine.set(f.id.replace(/-/g, ""), `#/c/${percorsi.get(f.id.replace(/-/g, ""))}`);

  for (const f of fascicoli) {
    const p = percorsi.get(f.id.replace(/-/g, ""));
    const dir = path.join(OUT, "cartelle", ...p.split("/"));
    fs.mkdirSync(dir, { recursive: true });
    const corpo = await blocchiAMd(await figli(f.id), f.id);
    fs.writeFileSync(path.join(dir, "_cartella.md"), yaml({
      titolo: valore(f, "Nome") || "Fascicolo",
      descrizione: valore(f, "Descrizione"),
      ordine: valore(f, "Ordine"),
    }) + corpo.trim() + "\n");
  }
  log(`  ✓ ${fascicoli.length} fascicoli`);

  // --- fogli
  for (const f of daPubblicare) {
    const dir = path.join(OUT, "cartelle", ...(f._cartella ? f._cartella.split("/") : []));
    fs.mkdirSync(dir, { recursive: true });
    let copertina = null;
    const files = valore(f, "Copertina") || [];
    if (files[0]) copertina = await urlFile(files[0], f.id);
    else if (f.cover) copertina = await urlFile(f.cover, f.id);
    const corpo = await blocchiAMd(await figli(f.id), f.id);
    const data = valore(f, "Data") || f.created_time.slice(0, 10);
    fs.writeFileSync(path.join(dir, `${f._slug}.md`), yaml({
      titolo: valore(f, "Titolo") || "Senza titolo",
      data: String(data).slice(0, 10),
      tag: valore(f, "Tag"),
      estratto: valore(f, "Estratto"),
      copertina,
      ordine: valore(f, "Ordine"),
    }) + corpo.trim() + "\n");
  }
  log(`  ✓ ${daPubblicare.length} fogli pubblicati (${fogli.length - daPubblicare.length} in bozza)`);

  // --- pagine
  for (const p of pagPubbl) {
    const corpo = await blocchiAMd(await figli(p.id), p.id);
    const files = [];
    if (p.cover) files.push(await urlFile(p.cover, p.id));
    fs.writeFileSync(path.join(OUT, "pagine", `${p._slug}.md`), yaml({
      titolo: valore(p, "Titolo") || "Pagina",
      ordine: valore(p, "Ordine"),
      menu: valore(p, "Nel menu") === false ? false : null,
      copertina: files[0] || null,
    }) + corpo.trim() + "\n");
  }
  log(`  ✓ ${pagPubbl.length} pagine`);

  // --- impostazioni
  const sito = {};
  const social = [];
  const CHIAVI = { "titolo": "titolo", "sottotitolo": "sottotitolo", "autore": "autore", "descrizione": "descrizione", "benvenuto": "intro", "piè di pagina": "piede", "pie di pagina": "piede", "indirizzo": "indirizzo" };
  for (const r of impostazioni) {
    const voce = (valore(r, "Voce") || "").trim();
    const v = valore(r, "Valore");
    const img = (valore(r, "Immagine") || [])[0];
    const k = voce.toLowerCase();
    if (k.startsWith("social:")) { if (v) social.push({ nome: voce.slice(7).trim(), url: v, _ordine: r.created_time }); continue; }
    if (k === "statistiche") { const c = codiceStatistiche(v); if (c) sito.statistiche = c; continue; }
    if (k === "mostra visualizzazioni") { if (/^(s[iì]|yes|true|x)$/i.test(v || "")) sito.mostraVisite = true; continue; }
    if (["logo", "firma", "icona"].includes(k)) { if (img) { const u = await urlFile(img, r.id); if (u) sito[k] = /^https?:/.test(u) ? u : "contenuti/" + u; } continue; }
    if (CHIAVI[k] && v) sito[CHIAVI[k]] = v;
  }
  if (social.length) sito.social = social.sort((a, b) => a._ordine.localeCompare(b._ordine)).map(({ nome, url }) => ({ nome, url }));
  fs.writeFileSync(path.join(OUT, "sito.json"), JSON.stringify(sito, null, 2) + "\n");
  log("  ✓ impostazioni del sito");

  // --- immagini non più usate
  if (fs.existsSync(DIR_IMG)) {
    let tolte = 0;
    for (const f of fs.readdirSync(DIR_IMG)) if (!usate.has(f)) { fs.rmSync(path.join(DIR_IMG, f)); tolte++; }
    if (tolte) log(`  − ${tolte} immagini non più usate tolte`);
  }
  return { codice: sito.statistiche, fogli: daPubblicare, pagine: pagPubbl, impostazioni };
}

/* ======================= visualizzazioni (GoatCounter → Notion) ======================= */
// accetta "fogli", "fogli.goatcounter.com" o l'indirizzo intero
function codiceStatistiche(v) {
  const m = String(v || "").trim().toLowerCase().match(/^(?:https?:\/\/)?([a-z0-9][a-z0-9-]*)(?:\.goatcounter\.com(?:\/.*)?)?$/);
  return m ? m[1] : null;
}
async function leggiVisite(codice, percorso) {
  await pausa(Math.min(300, PAUSA)); // GoatCounter accetta 4 richieste al secondo
  const r = await fetch(`https://${codice}.goatcounter.com/counter/${encodeURIComponent(percorso)}.json`, { signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return 0; // pagina mai visitata
  if (!r.ok) throw new Error(r.status === 403 ? "in GoatCounter attiva “Allow adding visitor counts on your website” (Settings)" : `GoatCounter ha risposto ${r.status}`);
  return Number(String((await r.json()).count).replace(/\D/g, "")) || 0;
}
async function aggiornaVisite({ codice, fogli, pagine, impostazioni }) {
  if (!codice) return;
  let cambiati = 0;
  const righe = [...fogli.map((f) => [f, `/f/${f._cartella ? f._cartella + "/" : ""}${f._slug}`]), ...pagine.map((p) => [p, `/p/${p._slug}`])];
  for (const [riga, percorso] of righe) {
    if (!prop(riga, "Visualizzazioni")) continue; // colonna tolta: si salta
    const n = await leggiVisite(codice, percorso);
    if (n === (valore(riga, "Visualizzazioni") || 0)) continue;
    await api("PATCH", `/pages/${riga.id}`, { properties: { "Visualizzazioni": { number: n } } });
    cambiati++;
  }
  const totale = impostazioni.find((r) => /^visualizzazioni totali$/i.test(valore(r, "Voce") || ""));
  if (totale) {
    const n = String(await leggiVisite(codice, "TOTAL"));
    if (n !== valore(totale, "Valore")) await api("PATCH", `/pages/${totale.id}`, { properties: { "Valore": { rich_text: testo(n) } } });
  }
  log(`  ✓ visualizzazioni aggiornate (${cambiati} cambiate)`);
}

/* ======================= avvio ======================= */
async function main() {
  if (!TOKEN || !PAGINA) {
    log("Notion non è collegato (mancano NOTION_TOKEN o NOTION_PAGE): uso solo i file .md.");
    return;
  }
  try {
    await api("GET", `/pages/${PAGINA}`);
  } catch (e) {
    if (e.status === 404 || e.status === 403) {
      console.error("✗ Non vedo la pagina Notion. Controlla che il link in NOTION_PAGE sia giusto e che la pagina sia collegata all'integrazione (••• → Connessioni).");
    } else if (e.status === 401) {
      console.error("✗ Il codice NOTION_TOKEN non è valido. Copialo di nuovo dall'integrazione Notion.");
    } else console.error("✗", e.message);
    process.exit(1);
  }
  const { ids, nuove } = await preparaDatabase();
  if (nuove && fs.existsSync(path.join(CONT, "cartelle"))) await importa(ids);
  const letto = await sincronizza(ids);
  // le statistiche non devono mai fermare la pubblicazione
  try { await aggiornaVisite(letto); } catch (e) { log(`  ! visualizzazioni non aggiornate: ${e.message}`); }
  log("✓ Notion sincronizzato");
}

if (require.main === module) {
  main().catch((e) => { console.error("✗", e.message); process.exit(1); });
}
module.exports = { main, mdANotion, blocchiAMd, richText, rtAMd, estraiId };
