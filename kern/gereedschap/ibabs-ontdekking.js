// gereedschap/ibabs-ontdekking.js
//
// De iBabs-adapter van "Bron toevoegen". iBabs-pagina's zijn geen gewone webpagina's: een rapport
// (/Reports/Details/<id>) is een lege tabel die zijn rijen pas daarna ophaalt met een aparte aanroep
// (/Reports/GetReportData/<id>), en de inhoud van een stuk zit in een pdf-bijlage. De algemene
// methodes (feed, REST, JSON-LD, patronen, Gemini) lezen alleen de statische HTML en zien daar niets.
//
// Wat deze adapter doet voor een rapport:
//  1. Het adres van het portaal komt uit de url zelf (dus ook een andere gemeente, de provincie, ...).
//  2. De kolommen van het rapport worden zelf uitgezocht, in deze volgorde, tot een aanroep rijen oplevert:
//       a. wat in de HTML van de rapportpagina staat (columns-blok of data-attributen),
//       b. één kolom "title" (veel rapporten sturen dan alle velden mee),
//       c. de kolomsets van iBabs-bronnen die al in de bronbestanden staan (van alle gemeenten en _regio),
//       d. de standaardset van de Collegeberichten.
//  3. Uit de teruggekregen rijen worden de datumvelden, de samenvattingsvelden, het titelveld en de sortering
//     afgeleid, en de sortering (nieuwste eerst) wordt gecontroleerd.
//  4. Een voorbeeld-url naar een document of stuk (/Reports/Document/..., /Reports/Item/...) wordt NIET als
//     "voorbeeldartikel" gebruikt maar als bewijs dat de pdf-bijlagen van dit portaal te lezen zijn.
//  5. De bron gaat daarna door dezelfde poort als elke andere bron (testBron), met de echte scraper:
//     lijst, detailpagina, pdf en tekst per stuk.
//
// Een kalender (/Calendar) wordt een bron van het type ibabs-kalender, ook door de poort bewezen.
//
// Alles wat de adapter doet komt in het logboek (log.log) en in het verslag, zodat bij een mislukking te zien is
// welke aanroepen zijn gedaan en wat iBabs antwoordde. De functies halen alleen iets op via fetchMetTimeout
// (uit scrapers/ibabs.js); de tests zetten een eigen portaal op een lokale poort neer.

"use strict";

const ibabs = require("../scrapers/ibabs");
const { soortIbabsPad } = require("./platform-herkenning");

let pdfParse;
try {
  pdfParse = require("pdf-parse");
} catch {
  pdfParse = null;
}

const MAX_RIJEN_ANALYSE = 100;
const MIN_DATUMAANDEEL = 0.6;
const MAX_SAMENVATTING_VELDEN = 4;
const MAX_SAMENVATTING_TEKENS = 120;
const LOGBODY_TEKENS = 240;

const TITELVELDEN = ["title", "titel", "onderwerp", "naam", "omschrijving"];

// De standaardset (de Collegeberichten van Zaanstad), als laatste redmiddel.
const STANDAARD_KOLOMMEN = [
  { data: "title", searchable: false },
  { data: "registrationdate" },
  { data: "datumbericht" },
  { data: "portefeuillehouderselectie" },
  { data: "typeselectie", searchable: false },
  { data: "afhandelingselectie" },
];

const kort = (tekst, n = LOGBODY_TEKENS) => String(tekst === undefined || tekst === null ? "" : tekst).replace(/\s+/g, " ").trim().slice(0, n);

// ---------------------------------------------------------------------------
// 1. Kolommen uit de HTML van de rapportpagina
// ---------------------------------------------------------------------------

// Zoekt de kolomdefinitie van de tabel in de HTML. Twee bekende vormen:
//   columns: [ { data: "title", searchable: false }, ... ]     (DataTables in een script)
//   <th data-data="title"> / data-column / data-name / data-field   (attributen op de kopcellen)
// Geeft { kolommen, bron } waarbij bron zegt waar ze vandaan komen, of { kolommen: [], bron: null }.
function leesKolommenUitHtml(html) {
  const tekst = String(html || "");
  const kolommen = [];
  const gezien = new Set();
  const voegToe = (data, searchable) => {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(data) || gezien.has(data)) return;
    gezien.add(data);
    kolommen.push({ data, ...(searchable === false ? { searchable: false } : {}) });
  };

  // a. een columns-blok: bracket-matching vanaf "columns: ["
  const start = tekst.search(/["']?columns["']?\s*:\s*\[/i);
  if (start !== -1) {
    const open = tekst.indexOf("[", start);
    let diepte = 0;
    let eind = -1;
    for (let i = open; i < tekst.length; i++) {
      if (tekst[i] === "[") diepte++;
      else if (tekst[i] === "]") {
        diepte--;
        if (diepte === 0) {
          eind = i;
          break;
        }
      }
    }
    if (eind > open) {
      const blok = tekst.slice(open, eind + 1);
      for (const obj of blok.match(/\{[^{}]*\}/g) || []) {
        const data = (obj.match(/["']?data["']?\s*:\s*["']([^"']+)["']/i) || [])[1];
        if (!data) continue;
        const zoek = (obj.match(/["']?searchable["']?\s*:\s*(true|false)/i) || [])[1];
        voegToe(data, zoek === "false" ? false : true);
      }
    }
    if (kolommen.length) return { kolommen, bron: "columns-blok in de pagina" };
  }

  // b. attributen op de kopcellen
  for (const th of tekst.match(/<th\b[^>]*>/gi) || []) {
    const data = (th.match(/\bdata-(?:data|column|name|field)\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (data) voegToe(data, true);
  }
  return kolommen.length ? { kolommen, bron: "data-attributen op de kopcellen" } : { kolommen: [], bron: null };
}

// ---------------------------------------------------------------------------
// 2. De rijen van een rapport ophalen
// ---------------------------------------------------------------------------

function sessieKoppen(extra = {}) {
  return { "User-Agent": ibabs.GEBRUIKERSAGENT, ...extra };
}

// Eén aanroep naar GetReportData met de gegeven kolommen. Geeft { ok, status, rijen, totaal, velden, fout, tekst }.
async function haalRijen({ basis, guid, pageUrl, cookie, kolommen, sorteerKolom, sorteerRichting = "desc", log }) {
  const config = { kolommen, sorteerKolom: sorteerKolom || kolommen[0].data, sorteerRichting };
  const url = `${basis}/Reports/GetReportData/${guid}`;
  let response;
  let body;
  try {
    ({ response, body } = await ibabs.fetchMetTimeout(
      url,
      {
        method: "POST",
        headers: sessieKoppen({
          Accept: "application/json, text/javascript, */*; q=0.01",
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          Origin: basis,
          Referer: pageUrl,
          ...(cookie ? { Cookie: cookie } : {}),
        }),
        body: ibabs.bouwLijstBody(0, 1, config),
      },
      "text"
    ));
  } catch (fout) {
    log.log(`    ✗ aanroep mislukt: ${fout.message}`);
    return { ok: false, status: null, rijen: [], velden: [], fout: `netwerkfout: ${fout.message}` };
  }
  const type = (response.headers && response.headers.get && response.headers.get("content-type")) || "onbekend";
  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    /* geen JSON: hieronder gemeld */
  }
  if (!response.ok || !json || !Array.isArray(json.data)) {
    const reden = !response.ok ? `HTTP ${response.status}` : "het antwoord is geen JSON met een lijst \"data\"";
    log.log(`    ✗ ${reden} (content-type ${type}, ${String(body).length} tekens). Begin van het antwoord: ${JSON.stringify(kort(body))}`);
    return { ok: false, status: response.status, rijen: [], velden: [], fout: reden, tekst: kort(body) };
  }
  const rijen = json.data;
  const velden = [...new Set(rijen.slice(0, MAX_RIJEN_ANALYSE).flatMap((r) => Object.keys(r || {})))];
  log.log(
    `    ✓ HTTP ${response.status}, ${rijen.length} rij(en)${json.recordsTotal !== undefined ? ` van ${json.recordsTotal} in totaal` : ""}` +
      `${velden.length ? `; velden in de rijen: ${velden.join(", ")}` : ""}.`
  );
  return { ok: true, status: response.status, rijen, totaal: json.recordsTotal, velden };
}

// ---------------------------------------------------------------------------
// 3. Uit de rijen de instellingen afleiden
// ---------------------------------------------------------------------------

const isTechnisch = (veld) => /^(DT_|\$)/i.test(veld) || /(^|_)(id|guid|url|link|href|rowid)$/i.test(veld) || /guid/i.test(veld);

// Wat voor soort veld is dit, op grond van de waarden in de rijen?
function beschrijfVeld(rijen, veld) {
  const waarden = rijen.map((r) => (r ? r[veld] : undefined)).filter((v) => v !== undefined && v !== null && String(v).trim() !== "");
  const strings = waarden.filter((v) => typeof v === "string" || typeof v === "number").map((v) => String(v).trim());
  const metDatum = strings.filter((v) => ibabs.parseerNlDatum(v)).length;
  const unieke = new Set(strings);
  const gemLengte = strings.length ? strings.reduce((som, v) => som + v.length, 0) / strings.length : 0;
  return {
    veld,
    gevuld: waarden.length,
    aandeelGevuld: rijen.length ? waarden.length / rijen.length : 0,
    datumAandeel: strings.length ? metDatum / strings.length : 0,
    unieke: unieke.size,
    gemLengte,
    metHtml: strings.some((v) => /<[a-z][^>]*>/i.test(v)),
  };
}

// Leidt titelveld, datumvelden en samenvattingsvelden af. Pure functie: rijen in, instellingen uit.
function leidConfigAf(rijen, velden) {
  const sample = rijen.slice(0, MAX_RIJEN_ANALYSE);
  const beschrijving = velden.map((v) => beschrijfVeld(sample, v));

  const titelVeld = TITELVELDEN.find((t) => velden.includes(t)) || null;

  const datumKandidaten = beschrijving
    .filter((b) => !isTechnisch(b.veld) && b.gevuld >= 1 && b.datumAandeel >= MIN_DATUMAANDEEL)
    .sort((a, b) => {
      const naam = (v) => (/bericht|publicatie|datum$|date$/i.test(v) ? 0 : /registr|aanmaak|wijzig|created|modified/i.test(v) ? 2 : 1);
      return b.datumAandeel * b.aandeelGevuld - a.datumAandeel * a.aandeelGevuld || naam(a.veld) - naam(b.veld) || b.unieke - a.unieke;
    });
  const datumVelden = datumKandidaten.map((b) => b.veld);

  const samenvattingVelden = beschrijving
    .filter(
      (b) =>
        b.veld !== titelVeld &&
        !datumVelden.includes(b.veld) &&
        !isTechnisch(b.veld) &&
        !b.metHtml &&
        b.aandeelGevuld >= 0.3 &&
        b.gemLengte > 0 &&
        b.gemLengte <= MAX_SAMENVATTING_TEKENS &&
        // een veld dat voor elke rij anders en lang is, is bijna een tweede titel; een kort veld met herhaling is een kenmerk
        !(b.unieke === b.gevuld && b.gevuld > 5 && b.gemLengte > 60)
    )
    .slice(0, MAX_SAMENVATTING_VELDEN)
    .map((b) => b.veld);

  return { titelVeld, datumVelden, samenvattingVelden, beschrijving };
}

// Staan de rijen nieuwste eerst? Kijkt naar de datums van het gegeven veld. Geeft "desc", "asc" of null (niet te zien).
function leesVolgorde(rijen, datumVeld) {
  const t = rijen.map((r) => ibabs.parseerNlDatum(r && r[datumVeld])).filter(Boolean).map((d) => new Date(d).getTime());
  if (t.length < 3) return null;
  const eerste = t[0];
  const laatste = t[t.length - 1];
  if (eerste > laatste) return "desc";
  if (eerste < laatste) return "asc";
  return null;
}

// ---------------------------------------------------------------------------
// 4. Het hele rapport uitzoeken
// ---------------------------------------------------------------------------

// De kolomsets die al in de bronbestanden staan (van iBabs-bronnen), zonder dubbelen.
function bekendeKolomsets(bronnen) {
  const uit = [];
  const gezien = new Set();
  for (const b of bronnen || []) {
    if (!b || b.type !== "ibabs" || !b.ibabs || !Array.isArray(b.ibabs.kolommen) || !b.ibabs.kolommen.length) continue;
    const sleutel = b.ibabs.kolommen.map((k) => k.data).join("|");
    if (gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    uit.push({ label: `de kolommen van bron ${b.id}`, kolommen: b.ibabs.kolommen.map((k) => ({ ...k })) });
  }
  return uit;
}

function standaardBronnen() {
  try {
    return require("../basis/gemeenten")
      .alleBronnen()
      .map((x) => x.bron);
  } catch {
    return [];
  }
}

/**
 * Zoekt de werkende kolomset van een rapport. Geeft { gelukt, kolommen, rijen, velden, totaal, pogingen }.
 * Elke poging staat met uitkomst in `pogingen` en in het logboek.
 */
async function vindWerkendeKolommen({ basis, guid, pageUrl, cookie, html, bekende, log }) {
  const pogingen = [];
  const kandidaten = [];
  const uitHtml = leesKolommenUitHtml(html);
  if (uitHtml.kolommen.length) kandidaten.push({ label: `de kolommen uit de pagina (${uitHtml.bron})`, kolommen: uitHtml.kolommen });
  else log.log("  In de HTML van de rapportpagina staat geen kolomdefinitie (geen columns-blok, geen data-attributen); de volgende mogelijkheden worden geprobeerd.");
  kandidaten.push({ label: "één kolom \"title\"", kolommen: [{ data: "title", searchable: false }] });
  kandidaten.push(...bekende);
  kandidaten.push({ label: "de standaardset (Collegeberichten)", kolommen: STANDAARD_KOLOMMEN.map((k) => ({ ...k })) });

  const gezien = new Set();
  let leegGeantwoord = null;
  let deels = null; // rijen gekregen, maar zonder titel of datum: de volgende poging kan het compleet maken
  for (const k of kandidaten) {
    const sleutel = k.kolommen.map((x) => x.data).join("|");
    if (gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    log.log(`  Poging ${pogingen.length + 1}: ${k.label} [${k.kolommen.map((x) => x.data).join(", ")}]`);
    const uit = await haalRijen({ basis, guid, pageUrl, cookie, kolommen: k.kolommen, log });
    const poging = { label: k.label, kolommen: k.kolommen.map((x) => x.data), ok: uit.ok && uit.rijen.length > 0, aantal: uit.rijen.length, fout: uit.fout || (uit.ok && !uit.rijen.length ? "geen rijen" : null) };
    pogingen.push(poging);
    if (uit.ok && uit.rijen.length > 0) {
      // Een kolomset is pas goed als de rijen een titel én een datum bevatten. Een portaal dat alleen de gevraagde
      // kolommen teruggeeft, laat bij de eerste poging ("title") nog geen datum zien: dan volgt de volgende set.
      const afgeleid = leidConfigAf(uit.rijen, uit.velden);
      if (afgeleid.titelVeld && afgeleid.datumVelden.length) {
        return { gelukt: true, kolommen: k.kolommen, label: k.label, rijen: uit.rijen, velden: uit.velden, totaal: uit.totaal, pogingen };
      }
      poging.fout = `rijen ontvangen, maar ${!afgeleid.titelVeld ? "zonder titelveld" : "zonder leesbare datum"} (velden: ${uit.velden.join(", ") || "geen"})`;
      log.log(`    → ${poging.fout}; de volgende mogelijkheid wordt geprobeerd.`);
      if (!deels) deels = { kolommen: k.kolommen, label: k.label, velden: uit.velden, rijen: uit.rijen, totaal: uit.totaal, titel: Boolean(afgeleid.titelVeld), datum: afgeleid.datumVelden.length > 0 };
    } else if (uit.ok && !leegGeantwoord) {
      leegGeantwoord = { kolommen: k.kolommen, label: k.label, totaal: uit.totaal };
    }
  }
  return { gelukt: false, leeg: leegGeantwoord, deels, pogingen };
}

/**
 * Bewijs dat de pdf-bijlagen van dit portaal te lezen zijn, aan de hand van een voorbeeld-url
 * (een /Reports/Document/-link of een /Reports/Item/-pagina). Alleen voor het logboek en de meldingen;
 * de echte controle is de scraper zelf in de poort. Gooit nooit.
 */
async function bewijsPdf({ voorbeeld, basis, cookie, log }) {
  const uit = { poging: true, gelukt: false, tekens: 0, melding: "" };
  const pad = soortIbabsPad(voorbeeld);
  if (!pad || !["document", "item"].includes(pad.soort)) {
    uit.poging = false;
    return uit;
  }
  log.log(`  Voorbeeld-url is een iBabs-${pad.soort}: wordt gebruikt om te bewijzen dat de bijlagen te lezen zijn (niet als tekstvak-voorbeeld).`);
  try {
    let pdfUrl = null;
    if (pad.soort === "document") {
      pdfUrl = voorbeeld;
    } else {
      const { response, body } = await ibabs.fetchMetTimeout(voorbeeld, { headers: sessieKoppen({ Accept: "text/html", ...(cookie ? { Cookie: cookie } : {}) }) }, "text");
      log.log(`    stukpagina: HTTP ${response.status}, ${String(body).length} tekens`);
      const documentId = ibabs.vindDocumentId(String(body), pad.itemId);
      if (!documentId) {
        const html = ibabs.haalDetailTekstUitHtml(String(body));
        uit.melding = html ? `geen pdf-bijlage op de stukpagina, wel ${html.length} tekens tekst in de velden van de pagina` : "geen pdf-bijlage en geen tekstvelden op de stukpagina";
        uit.tekens = html ? html.length : 0;
        uit.gelukt = Boolean(html);
        log.log(`    ${uit.melding}`);
        return uit;
      }
      pdfUrl = `${basis}/Reports/Document/${pad.itemId}?documentId=${documentId}`;
    }
    const { response, body } = await ibabs.fetchMetTimeout(pdfUrl, { headers: sessieKoppen({ Accept: "application/pdf,*/*", ...(cookie ? { Cookie: cookie } : {}) }) }, "buffer");
    const isPdf = body.subarray(0, 4).toString() === "%PDF";
    log.log(`    bijlage: HTTP ${response.status}, ${body.length} bytes, ${isPdf ? "dit is een pdf" : `geen pdf (begint met ${JSON.stringify(kort(body.subarray(0, 12).toString(), 12))})`}`);
    if (!isPdf) {
      uit.melding = `de bijlage is geen pdf (HTTP ${response.status})`;
      return uit;
    }
    if (!pdfParse) {
      uit.melding = "pdf-parse is niet beschikbaar; de pdf is wel bereikbaar";
      uit.gelukt = true;
      return uit;
    }
    const data = await pdfParse(body);
    const tekst = String(data.text || "").replace(/\s+/g, " ").trim();
    uit.tekens = tekst.length;
    uit.gelukt = tekst.length > 0;
    uit.melding = tekst.length ? `pdf gelezen: ${tekst.length} tekens tekst` : "de pdf bevat geen leesbare tekst (waarschijnlijk een scan)";
    log.log(`    ${uit.melding}`);
  } catch (fout) {
    uit.melding = `de bijlage kon niet worden gelezen: ${fout.message}`;
    log.log(`    ✗ ${uit.melding}`);
  }
  return uit;
}

/**
 * De hele ontdekking van een iBabs-rapport. Geeft:
 *   { bron, oordeel, verslag, info, waarschuwingen }   bij een bewezen bron
 *   { bron: null, fout, verslag, info, waarschuwingen } als het niet lukt
 *
 * opties: { url, id, naam, categorie, voorbeeld, log, testBron, bekendeBronnen (voor de tests) }
 */
async function ontdekIbabsRapport(opties) {
  const { url, id, naam, categorie, voorbeeld, log } = opties;
  const testBron = opties.testBron || require("./bron-poort").testBron;
  const verslag = [];
  const info = [];
  const waarschuwingen = [];
  const pad = soortIbabsPad(url);
  const basis = ibabs.basisUrlVoor({ url });
  const guid = pad.guid;
  const meld = (stap, uitkomst, redenen = [], extra = {}) => verslag.push({ stap, kandidaat: stap, uitkomst, redenen, waarschuwingen: [], aantal: 0, ...extra });

  log.log(`\n▶ iBabs-rapport: portaal ${basis}, rapport ${guid}.`);

  // Sessie (cookie) en de HTML van de rapportpagina.
  let cookie = "";
  let html = "";
  try {
    const { response, body } = await ibabs.fetchMetTimeout(url, { headers: sessieKoppen({ Accept: "text/html" }) }, "text");
    html = String(body);
    cookie = ibabs.verzamelCookies(response);
    log.log(`  Rapportpagina: HTTP ${response.status}, ${html.length} tekens, ${cookie ? "sessiecookie ontvangen" : "geen sessiecookie"}.`);
    if (!response.ok) {
      const fout = `De rapportpagina gaf HTTP ${response.status}. Is de url juist en is het rapport openbaar?`;
      meld("ibabs-rapportpagina", "afgekeurd", [fout]);
      return { bron: null, fout, verslag, info, waarschuwingen, platform: "ibabs" };
    }
  } catch (fout) {
    const tekst = `De rapportpagina was niet bereikbaar: ${fout.message}${require("../basis/hulpmiddelen").oorzaakTekst(fout)}`;
    log.log(`  ✗ ${tekst}`);
    meld("ibabs-rapportpagina", "afgekeurd", [tekst]);
    return { bron: null, fout: tekst, verslag, info, waarschuwingen, platform: "ibabs" };
  }

  // De kolommen.
  const bekende = bekendeKolomsets(opties.bekendeBronnen || standaardBronnen());
  const gevonden = await vindWerkendeKolommen({ basis, guid, pageUrl: url, cookie, html, bekende, log });
  if (!gevonden.gelukt) {
    const pogingen = gevonden.pogingen.map((p) => `${p.label}: ${p.fout || "geen rijen"}`).join("; ");
    const fout = gevonden.deels
      ? `Het rapport geeft wel rijen, maar met geen enkele geprobeerde kolomset ook een ${gevonden.deels.titel ? "leesbare datum" : "titel"} (velden die wel terugkwamen: ${gevonden.deels.velden.join(", ") || "geen"}). Geprobeerd: ${pogingen}. De kolommen van dit rapport moeten met de hand worden ingesteld (zie gemeenten/README.md, "iBabs"); stuur dit logboek mee in een melding.`
      : gevonden.leeg
      ? `Het rapport antwoordt wel, maar bevat nu geen enkele rij (${gevonden.leeg.label}). Een leeg rapport kan niet bewezen worden; probeer het opnieuw als er stukken in staan.`
      : `Geen enkele kolomset leverde rijen op bij dit rapport. Geprobeerd: ${pogingen}. Controleer of het rapport openbaar is, of stuur de url en dit logboek mee in een melding zodat de kolommen met de hand kunnen worden ingesteld.`;
    meld("ibabs-kolommen", "afgekeurd", [fout]);
    return { bron: null, fout, verslag, info, waarschuwingen, platform: "ibabs" };
  }
  info.push(`Kolommen gevonden via ${gevonden.label}: ${gevonden.kolommen.map((k) => k.data).join(", ")} (${gevonden.rijen.length} rijen${gevonden.totaal !== undefined ? ` van ${gevonden.totaal}` : ""}).`);

  // Titel, datums en samenvatting afleiden.
  const afgeleid = leidConfigAf(gevonden.rijen, gevonden.velden);
  log.log(`  Afgeleid uit de rijen: titelveld ${afgeleid.titelVeld || "(geen)"}, datumvelden [${afgeleid.datumVelden.join(", ")}], samenvattingsvelden [${afgeleid.samenvattingVelden.join(", ")}].`);
  for (const b of afgeleid.beschrijving) {
    log.log(`    veld ${b.veld}: ${b.gevuld}/${Math.min(gevonden.rijen.length, MAX_RIJEN_ANALYSE)} gevuld, ${Math.round(b.datumAandeel * 100)}% datum, ${b.unieke} verschillende waarden, gemiddeld ${Math.round(b.gemLengte)} tekens${b.metHtml ? ", bevat html" : ""}`);
  }
  if (!afgeleid.titelVeld) {
    const fout = `Geen titelveld gevonden in de rijen (gezocht: ${TITELVELDEN.join(", ")}; aanwezig: ${gevonden.velden.join(", ") || "niets"}). Zonder titel is er geen bericht.`;
    meld("ibabs-velden", "afgekeurd", [fout]);
    return { bron: null, fout, verslag, info, waarschuwingen, platform: "ibabs" };
  }
  if (!afgeleid.datumVelden.length) {
    const fout = `Geen enkel veld in de rijen bevat een leesbare datum (aanwezig: ${gevonden.velden.join(", ")}). De dagelijkse run weert berichten zonder datum, dus deze bron zou niets opleveren.`;
    meld("ibabs-velden", "afgekeurd", [fout]);
    return { bron: null, fout, verslag, info, waarschuwingen, platform: "ibabs" };
  }

  // Sortering: nieuwste eerst, op het eerste datumveld dat als kolom kan worden gevraagd.
  let kolommen = gevonden.kolommen.map((k) => ({ ...k }));
  const sorteerVeld = afgeleid.datumVelden[0];
  let sorteerKolom = kolommen[0].data;
  let sorteerRichting = "desc";
  let rijen = gevonden.rijen;
  if (!kolommen.some((k) => k.data === sorteerVeld)) {
    log.log(`  Het datumveld ${sorteerVeld} is geen kolom van de werkende set; proberen als extra kolom toe te voegen...`);
    const metExtra = [...kolommen, { data: sorteerVeld }];
    const uit = await haalRijen({ basis, guid, pageUrl: url, cookie, kolommen: metExtra, sorteerKolom: sorteerVeld, sorteerRichting: "desc", log });
    if (uit.ok && uit.rijen.length) {
      kolommen = metExtra;
      sorteerKolom = sorteerVeld;
      rijen = uit.rijen;
      info.push(`Kolom ${sorteerVeld} toegevoegd zodat op datum gesorteerd kan worden.`);
    } else {
      waarschuwingen.push(`Sorteren op ${sorteerVeld} is niet gelukt (${uit.fout || "geen rijen"}): het rapport blijft op ${sorteerKolom} gesorteerd en alleen de eerste ${ibabs.PAGE_SIZE} rijen worden gelezen. Controleer of de nieuwste stukken erbij zitten.`);
    }
  } else {
    sorteerKolom = sorteerVeld;
    const uit = await haalRijen({ basis, guid, pageUrl: url, cookie, kolommen, sorteerKolom, sorteerRichting: "desc", log });
    if (uit.ok && uit.rijen.length) rijen = uit.rijen;
  }
  const volgorde = leesVolgorde(rijen, sorteerVeld);
  log.log(`  Sortering op ${sorteerKolom} (desc): de rijen staan ${volgorde === "desc" ? "nieuwste eerst" : volgorde === "asc" ? "OUDSTE EERST" : "in een niet vast te stellen volgorde"}.`);
  if (volgorde === "asc" && sorteerKolom === sorteerVeld) {
    log.log("  De volgorde is omgekeerd aan wat gevraagd is; opnieuw proberen met asc.");
    const uit = await haalRijen({ basis, guid, pageUrl: url, cookie, kolommen, sorteerKolom, sorteerRichting: "asc", log });
    if (uit.ok && uit.rijen.length && leesVolgorde(uit.rijen, sorteerVeld) === "desc") {
      sorteerRichting = "asc";
      rijen = uit.rijen;
      info.push("De sorteerrichting van dit portaal is omgekeerd (asc geeft de nieuwste eerst); dat is zo ingesteld.");
    } else {
      waarschuwingen.push("De rijen komen oudste eerst binnen en dat is niet om te draaien: alleen de eerste rijen worden gelezen, dus de nieuwste stukken kunnen ontbreken.");
    }
  } else if (volgorde === null) {
    waarschuwingen.push("De volgorde van de rijen is niet vast te stellen (te weinig datums); controleer of de nieuwste stukken erbij zitten.");
  }

  const config = {
    kolommen,
    ...(afgeleid.titelVeld !== "title" ? { titelVeld: afgeleid.titelVeld } : {}),
    sorteerKolom,
    sorteerRichting,
    datumVelden: afgeleid.datumVelden,
    samenvattingVelden: afgeleid.samenvattingVelden,
  };

  // Een voorbeeld-url naar een document of stuk bewijst de pdf-bijlagen.
  if (voorbeeld) {
    const bewijs = await bewijsPdf({ voorbeeld, basis, cookie, log });
    if (bewijs.poging) {
      if (bewijs.gelukt) info.push(`Voorbeeld-bijlage gelezen: ${bewijs.melding}.`);
      else waarschuwingen.push(`Het voorbeeld uit het formulier kon niet gelezen worden (${bewijs.melding}). Dat blokkeert de bron niet: de scraper leest de bijlagen van de stukken zelf.`);
    }
  }

  const bron = {
    id,
    naam: naam || id,
    categorie: categorie || "lokaal",
    type: "ibabs",
    url,
    rustig: true,
    ibabs: config,
  };

  log.log("\n  De bron wordt nu met de echte scraper bewezen (lijst, stukpagina's en pdf's per stuk)...");
  // De proef gebeurt in testmodus: de nieuwste stukken, ongeacht leeftijd. De bron zelf (die opgeslagen wordt) blijft schoon.
  const oordeel = await testBron({ ...bron, testModus: true }, { siteUrl: url });
  meld("ibabs-adapter", oordeel.geslaagd ? "geslaagd" : "afgekeurd", oordeel.redenen || [], { aantal: oordeel.aantal || 0, waarschuwingen: oordeel.waarschuwingen || [] });
  return { bron, oordeel, verslag, info, waarschuwingen, platform: "ibabs", config };
}

/**
 * Een iBabs-kalender (/Calendar) wordt een bron van het type ibabs-kalender, bewezen door de poort.
 */
async function ontdekIbabsKalender(opties) {
  const { url, id, naam, categorie, log } = opties;
  const testBron = opties.testBron || require("./bron-poort").testBron;
  log.log(`\n▶ iBabs-kalender: ${url}`);
  const bron = { id, naam: naam || id, categorie: categorie || "lokaal", type: "ibabs-kalender", url, soort: "agenda", rustig: true };
  const oordeel = await testBron(bron, { siteUrl: url });
  const verslag = [{ stap: "ibabs-kalender", kandidaat: "ibabs-kalender", uitkomst: oordeel.geslaagd ? "geslaagd" : "afgekeurd", redenen: oordeel.redenen || [], waarschuwingen: oordeel.waarschuwingen || [], aantal: oordeel.aantal || 0 }];
  return { bron, oordeel, verslag, info: [], waarschuwingen: [], platform: "ibabs" };
}

/**
 * Ingang voor bron-ontdekking.js: kiest op grond van het soort iBabs-pagina.
 * Geeft null als de url geen iBabs-pagina is die deze adapter kan behandelen.
 */
async function ontdekIbabs(opties) {
  const pad = soortIbabsPad(opties.url);
  const { log } = opties;
  if (!pad) {
    log.log("  Deze url is een iBabs-portaal, maar geen rapport of kalender; de algemene methodes worden gebruikt.");
    return null;
  }
  if (pad.soort === "rapport") return ontdekIbabsRapport(opties);
  if (pad.soort === "kalender") return ontdekIbabsKalender(opties);
  const uitleg =
    pad.soort === "document"
      ? "Dit is een document (een bijlage), geen lijst van stukken. Geef als bron de url van het RAPPORT (…/Reports/Details/<id>) en zet dit document eventueel als voorbeeld."
      : "Dit is één stuk uit een rapport, geen lijst. Geef als bron de url van het RAPPORT (…/Reports/Details/<id>) en zet dit stuk eventueel als voorbeeld.";
  log.log(`  ✗ ${uitleg}`);
  return { bron: null, fout: uitleg, verslag: [{ stap: "ibabs-url", kandidaat: "ibabs-url", uitkomst: "afgekeurd", redenen: [uitleg], waarschuwingen: [], aantal: 0 }], info: [], waarschuwingen: [], platform: "ibabs" };
}

module.exports = {
  ontdekIbabs,
  ontdekIbabsRapport,
  ontdekIbabsKalender,
  leesKolommenUitHtml,
  leidConfigAf,
  leesVolgorde,
  bekendeKolomsets,
  vindWerkendeKolommen,
  haalRijen,
  bewijsPdf,
  STANDAARD_KOLOMMEN,
};
