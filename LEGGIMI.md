# Fogli Volanti — istruzioni

Un sito statico, minimale e tutto testo: le categorie sono **cartelle** nere in un elenco, ogni articolo è un **foglio** e le pagine fisse (Chi sono, Contatti…) stanno nel menu in alto. I contenuti si scrivono in Notion oppure in file `.md`.

## Notion: scrivere i fogli da Notion

Il sito può prendere tutti i contenuti da Notion. Ogni ora (o quando vuoi tu) l'automazione su GitHub legge Notion, scarica testi e immagini e ripubblica il sito, con la stessa grafica.

### Collegarlo (una volta sola)

1. **Pagina Notion.** Crea in Notion una pagina vuota chiamata *Fogli Volanti*.
2. **Connessione (chiave d'accesso).** Apri il portale sviluppatori di Notion: https://www.notion.so/developers/connections (serve essere proprietario del workspace, cosa che sul tuo account personale sei già). Nella colonna a sinistra, sezione *Build*, scegli **Internal connections** → **Create a new connection**. Nome: *Sito Fogli Volanti*; workspace: il tuo → crea. Copia il **token** che Notion ti mostra (inizia con `ntn_`) e tienilo da parte: è una password, non condividerlo.
   Se Notion ti mostra ancora la vecchia pagina "Integrations", il percorso è *New integration* → tipo *Internal* → copia l'*Internal Integration Secret*: è la stessa cosa.
3. **Collega la pagina.** Apri la pagina *Fogli Volanti* → menu **•••** in alto a destra → **Connections / Connessioni** → **+ Add connection** → cerca *Sito Fogli Volanti* → conferma. Senza questo passaggio la connessione non vede la pagina.
4. **Link della pagina.** Sempre dal menu **•••** → **Copy link / Copia link**.
5. **Segreti su GitHub.** Nel repository: *Settings → Secrets and variables → Actions → New repository secret*. Creane due:
   - Nome `NOTION_TOKEN`, valore: il codice copiato al punto 2
   - Nome `NOTION_PAGE`, valore: il link copiato al punto 4
6. **Primo avvio.** *Actions → Pubblica Fogli Volanti → Run workflow*. Al primo giro l'automazione:
   - crea nella pagina Notion le tabelle **Fascicoli**, **Fogli**, **Pagine** e **Impostazioni**, con due riquadri di istruzioni in cima;
   - **importa** in Notion tutti i fogli .md, le pagine e le impostazioni che c'erano sul sito (immagini comprese);
   - sposta i vecchi .md nella cartella `archivio/` (il sito non li legge più, restano come copia di sicurezza).

### Usarlo

- **Nuovo foglio:** nella tabella *Fogli* → *New / Nuovo*. Si apre una pagina: scrivi il testo come in qualsiasi pagina Notion. Compila le colonne:
  - **Stato** → *Pubblicato* (con *Bozza* o vuoto non esce sul sito)
  - **Fascicolo** → la categoria (vuoto = foglio fuori dalle cartelle, in fondo all'elenco)
  - **Data**, **Tag**, **Estratto** (il testo dell'anteprima e della condivisione), **Copertina** (immagine dell'anteprima; se manca usa la copertina della pagina Notion, la prima immagine o il primo video)
  - **Ordine** e **Slug** facoltativi (lo slug è la parte finale dell'indirizzo; se manca la crea dal titolo)
- **Nuova categoria:** tabella *Fascicoli*: Nome, Descrizione, Ordine; **Dentro a** per metterla dentro un'altra. Il testo scritto nella pagina del fascicolo appare in cima al fascicolo aperto.
- **Pagine fisse** (Chi sono, Contatti…): tabella *Pagine*, con *Nel menu* per farle comparire in alto.
- **Impostazioni del sito:** tabella *Impostazioni*. La colonna *A cosa serve* spiega ogni voce. *Sottotitolo*, *Benvenuto* e *Ultimi fogli* appartenevano alla vecchia grafica e non si vedono più.
- **Visualizzazioni:** la colonna *Visualizzazioni* in *Fogli* e *Pagine* si riempie da sola (vedi sotto).
- **Quando esce sul sito:** entro un'ora. Per farlo subito: *Actions → Pubblica Fogli Volanti → Run workflow*.

**Come viene tradotto ciò che scrivi in Notion**

| In Notion | Sul sito |
|---|---|
| Titoli, grassetto, corsivo, barrato, elenchi, checklist, citazioni, tabelle, codice, divisori | uguali |
| Testo con un colore di sfondo | evidenziato in grigio |
| Callout | nota con una riga nera sopra. Se inizia con una riga in grassetto, quella diventa il titolo in corsivo |
| Immagine (caricata o da link) con didascalia | immagine con la didascalia in corsivo |
| Link YouTube incollato come *Video* o *Incorpora* | video |
| Link Spotify incollato come *Incorpora* (o anche come segnalibro) | player Spotify |
| Toggle | titolo in grassetto con il contenuto sotto |
| Link a un'altra pagina della tabella Fogli | link al foglio sul sito |

**Da non fare:** rinominare le quattro tabelle o le loro colonne, cancellare il file `contenuti/notion/database.json` dal repository.

**Dove finiscono i contenuti:** in `contenuti/notion/` nel repository (testi, impostazioni e immagini ridotte a massimo 1600 px). Ogni aggiornamento è salvato come commit *Aggiornamento da Notion*, quindi hai sempre lo storico e le immagini restano anche se un giorno chiudi Notion. I file .md scritti a mano in `contenuti/cartelle` continuano a funzionare insieme a Notion.

**Pausa dopo 60 giorni:** se il repository resta 60 giorni senza nessuna modifica, GitHub sospende il controllo orario e manda un'email. Si riattiva da *Actions → Pubblica Fogli Volanti → Enable workflow*.

## Visualizzazioni (GoatCounter)

Il sito conta le visite di ogni foglio, di ogni pagina e del sito intero con [GoatCounter](https://www.goatcounter.com): gratuito per siti personali, senza cookie.

**Attivarlo (una volta sola)**
1. Registrati su https://www.goatcounter.com/signup e scegli un codice, ad esempio `foglivolanti`. Le statistiche saranno su `https://foglivolanti.goatcounter.com`.
2. Lì apri *Settings* e attiva **Allow adding visitor counts on your website**: serve per portare i numeri in Notion.
3. In Notion, tabella *Impostazioni*, scrivi il codice nella colonna *Valore* della voce **Statistiche**.

**Dove si vedono i numeri**
- In Notion: colonna *Visualizzazioni* di *Fogli* e *Pagine*, e voce *Visualizzazioni totali* nelle *Impostazioni*. Si aggiornano a ogni giro dell'automazione; GoatCounter può impiegare fino a 4 ore a mostrare le visite nuove.
- Su GoatCounter: grafici per giorno, provenienza (Instagram, Google…), paese, dispositivo.
- Sul sito, solo se nelle *Impostazioni* metti **Mostra visualizzazioni** su `sì`.

**Non contare le tue visite:** apri una volta `…/#/non-contarmi` su ogni tuo dispositivo (nell'app installata e nel browser sono separati). Riaprendolo si torna a contare.

## Condividere sui social

Ogni foglio ha un pulsante **Condividi**. Sul telefono apre il menu di condivisione (WhatsApp, Instagram, Telegram, Mail…); sul computer copia il link.
Il link condiviso (es. `…/f/podcast/episodio-01/`) è una pagina che i social sanno leggere: mostra **titolo**, **estratto** e **immagine** del foglio, e porta subito al foglio sul sito. L'immagine viene ritagliata in automatico nel formato giusto (1200×630); se il foglio non ne ha, usa quella di Fogli Volanti (`assets/condivisione.jpg`). Anche le cartelle e le pagine si possono condividere.

Le pagine di condivisione vengono create durante la pubblicazione: non le trovi nel repository e non devi fare niente.
Per vedere come appare un'anteprima: https://www.opengraph.xyz (incolla il link del foglio). Facebook e LinkedIn tengono in memoria le anteprime: se cambi immagine dopo aver già condiviso, aggiornale da https://developers.facebook.com/tools/debug e https://www.linkedin.com/post-inspector.

## Web app su iPhone e Android

Il sito si installa come un'app, con la sua icona, a schermo intero e con i fogli già letti disponibili anche offline.
- **iPhone / iPad (Safari):** pulsante Condividi → *Aggiungi alla schermata Home*.
- **Android (Chrome):** compare il banner *Installa*, oppure menu ⋮ → *Installa app*.
Nell'elenco compare una volta un piccolo invito a installarla (si chiude con ×). Dopo ogni pubblicazione l'app si aggiorna da sola alla riapertura.
Icone: `assets/icone/` · nome e colori dell'app: `manifest.webmanifest`.

## Dove si mette cosa

```
contenuti/
├── sito.json                 ← titolo, descrizione, social, statistiche
├── indice.json               ← generato in automatico, non toccarlo
├── immagini/                 ← tutte le immagini
├── pagine/                   ← pagine fisse (compaiono nel menu in alto)
│   ├── chi-sono.md
│   └── contatti.md
└── cartelle/                 ← le categorie
    ├── benvenuto.md          ← un foglio qui = foglio fuori dalle cartelle
    ├── video/                ← una cartella = una categoria
    │   ├── _cartella.md      ← (facoltativo) titolo e descrizione della cartella
    │   ├── come-monto-un-video.md
    │   └── attrezzatura.md
    └── appunti/
        └── letture/          ← le cartelle possono stare una dentro l'altra
```

## Scrivere un nuovo foglio

1. Crea un file `.md` dentro la cartella giusta, ad esempio `contenuti/cartelle/video/nuovo-video.md`.
   Il nome del file diventa l'indirizzo: usa minuscole e trattini.
2. In cima metti le informazioni del foglio:

   ```
   ---
   titolo: Il titolo del foglio
   data: 2026-11-07
   tag: [video, montaggio]
   copertina: immagini/foto.jpg
   ---
   ```

   Tutto è facoltativo. Altre opzioni utili:
   - `estratto: …` il testo dell'anteprima (se manca, prende l'inizio del foglio)
   - `ordine: 1` per decidere l'ordine dei fogli nella cartella (altrimenti va dal più recente)
   - `bozza: true` per nascondere il foglio finché non è pronto
   - nelle pagine, `menu: false` le toglie dal menu in alto

3. Sotto scrivi il testo. Il foglio **Appunti → Come si scrive un foglio** mostra tutta la formattazione disponibile: grassetto, liste, immagini con didascalia, video, note, tabelle.
4. Aggiorna l'indice (vedi sotto).

**Video YouTube**: incolla il link da solo su una riga, oppure scrivi `::youtube[link](didascalia)`.

**Spotify** (episodi, show, brani, album, playlist): incolla il link da solo su una riga, oppure `::spotify[link](compatto)` / `(grande)` / `(una didascalia)`. Il link si prende da Spotify con *Condividi → Copia link*.

**Modelli pronti**: nella cartella `modelli/` trovi file da copiare per articolo, episodio del podcast, post con video, pagina e categoria.
Se il foglio non ha una copertina, l'anteprima usa la prima immagine o la miniatura del primo video.

## Una nuova cartella

Crea una cartella dentro `contenuti/cartelle/`. Se vuoi personalizzarlo aggiungi `_cartella.md`:

```
---
titolo: Video
descrizione: Dietro le quinte dei video del canale.
ordine: 1
---
Testo facoltativo che appare in cima alla cartella aperta.
```

## Aggiornare l'indice

Il sito è statico, quindi non può "guardare" dentro le cartelle da solo: legge l'elenco da `contenuti/indice.json`. Su GitHub l'indice viene rigenerato da solo a ogni pubblicazione; serve lanciarlo a mano solo per vedere il sito sul tuo computer. Dopo aver aggiunto, rinominato o eliminato fogli lancia, dalla cartella del sito:

```
node strumenti/genera-indice.js
```

Serve [Node.js](https://nodejs.org) (nessun altro pacchetto da installare).
Se pubblichi con GitHub Pages usando il workflow incluso, l'indice si rigenera da solo a ogni caricamento.

## Vedere il sito sul computer

Aprire `index.html` con un doppio clic non funziona (il browser blocca la lettura dei file). Dalla cartella del sito avvia un piccolo server:

```
npx serve
```
oppure
```
python3 -m http.server
```
e apri l'indirizzo che ti indica (es. http://localhost:3000 o http://localhost:8000).

## Pubblicarlo su GitHub Pages (gratis)

Non serve il terminale: si fa tutto dal sito di GitHub.

1. **Crea il repository.** Su github.com → *New repository*. Nome, ad esempio, `fogli-volanti`; visibilità **Public** (con l'account gratuito Pages funziona solo sui repository pubblici). Non aggiungere README. → *Create repository*.
2. **Carica i file.** Nella pagina del repository clicca *uploading an existing file* e trascina **il contenuto** della cartella `fogli-volanti` (index.html, assets, contenuti, strumenti, modelli…), non la cartella stessa. → *Commit changes*.
3. **Aggiungi l'automazione** (la cartella `.github` è nascosta e spesso il trascinamento la salta). *Add file → Create new file*, come nome scrivi `.github/workflows/pubblica.yml`, incolla il contenuto dell'omonimo file che trovi nello zip → *Commit changes*.
   Su Mac, per vedere i file nascosti nel Finder: ⌘ + ⇧ + . (punto).
4. **Attiva Pages.** *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
5. **Aspetta un minuto.** Nella scheda *Actions* vedi l'automazione al lavoro (pallino giallo → spunta verde). Il sito è online su
   `https://IL-TUO-NOME-UTENTE.github.io/fogli-volanti/`
   Se nella scheda Actions non è partito nulla, apri *Pubblica Fogli Volanti* → *Run workflow*.

### Aggiungere fogli dopo la pubblicazione

- **Nuovo articolo:** entra in `contenuti/cartelle/<categoria>` → *Add file → Create new file* → nome `titolo-articolo.md` → incolla un modello da `modelli/` e scrivi → *Commit changes*.
- **Immagini:** entra in `contenuti/immagini` → *Add file → Upload files*.
- **Nuova categoria:** *Create new file* con nome `contenuti/cartelle/nome-categoria/_cartella.md` (scrivendo le barre, GitHub crea le cartelle).
- **Modificare:** apri il file e clicca la matita ✏️.

Ogni *Commit* rigenera l'indice e ripubblica il sito da solo in circa un minuto: non devi lanciare niente.

**Più comodo, se scrivi spesso:** installa [GitHub Desktop](https://desktop.github.com), clona il repository sul computer, scrivi i file con il tuo editor e premi *Commit* e poi *Push*.

**Dominio personale (facoltativo):** *Settings → Pages → Custom domain*, poi segui le istruzioni per il DNS del tuo dominio.

### Altri hosting

Netlify o Cloudflare Pages: collega il repository, comando di build `node strumenti/genera-indice.js`, cartella di pubblicazione `.` (la radice).

## Personalizzare

- Testi generali e link social: `contenuti/sito.json`
- Colori e grandezza dei caratteri: le variabili in cima a `assets/style.css` (`--carta`, `--nero`, `--grigio`, `--voce`, `--base`)
- **Simbolo** dei due fogli in alto: è disegnato in `index.html`. Per usare un'immagine, voce *Logo* nelle Impostazioni di Notion
- **Firma "anto"** nel piè di pagina: `assets/logo-anto.png` (voce `"firma"`; togli la voce per nasconderla)
- **Icona della scheda del browser:** `assets/favicon.png` (voce `"icona"`)

## Come si usa il sito

- Clic su una cartella → si apre sul posto: descrizione, fogli e sottocartelle (chiuse finché non ci clicchi)
- Clic su un foglio → lo leggi a tutto schermo. Per sfogliare: i link in fondo, le frecce ← → della tastiera, oppure trascina col dito sul telefono
- Clic su un tag o ricerca in alto → trova i fogli per titolo, testo d'anteprima, tag o cartella
