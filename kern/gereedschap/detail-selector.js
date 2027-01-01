// gereedschap/detail-selector.js
//
// Het "voorbeeldartikel" bij Bron toevoegen. Een bron bestaat uit een lijstpagina (de pagina of feed die je
// invoert) en uit berichten daarop: artikelen of agenda-items. De tekst IN die berichten haalt NH-ANP van de
// detailpagina, met een CSS-selector (detailSelector in het bronbestand) die zegt waar op die pagina de
// hoofdtekst staat. Zonder die selector zoekt NH-ANP met een lijst algemene patronen, en die mist op veel sites.
//
// Zo komt de selector er nu bij, zonder AI en zonder extra Gemini-verzoek:
//  1. Jij geeft naast de lijst-url de url van een bericht van die bron: het voorbeeldartikel.
//  2. leidSelectorAf() zoekt op die pagina het tekstvak: het diepste element dat minstens 85% van de lopende
//     tekst bevat (alinea's, lijstitems, citaten; tekst in links telt minder, zodat een lijst "gerelateerd
//     nieuws" het niet wint), en maakt daar een stabiele selector van (id of klassen, geen
//     gegenereerde klassen als css-1a2b3c). Staat de tekst los in div's in plaats van in alinea's (page
//     builders als Divi, tekst uit Word geplakt), dan telt die losse tekst ook mee, op dezelfde manier.
//  3. bewijsOpAndereBerichten() controleert dat die selector ook bij andere berichten van de bron genoeg
//     tekst oplevert. Dat is alleen een controle: NH-ANP kiest die berichten niet om uit te zoeken,
//     het voorbeeld blijft jouw keuze. Is de selector alleen op het voorbeeld goed, dan wordt de bron
//     niet toegevoegd.
//
// De functies hier halen zelf niets op: de aanroeper geeft haalHtml(url) mee (de tests geven een eigen
// functie, de echte code basis/hulpmiddelen.haalOp).

"use strict";

const cheerio = require("cheerio");

// Gelijk aan MIN_TEKST_TEKENS en MIN_TEKST_DEKKING in bron-poort.js (een test bewaakt dat).
const MIN_TEKENS = 100;
const MIN_DEKKING = 0.6;
// Eronder is een pagina geen artikel: er is geen lopende tekst om een selector van te maken.
const MIN_LOPENDE_TEKST = 150;
// Het tekstvak moet minstens dit deel van de lopende tekst bevatten.
const AANDEEL_TEKSTVAK = 0.85;
const MAX_CONTROLES = 3;
const MAX_NIVEAUS = 5;

// Gelijk aan ARTIKEL_WEG in basis/hulpmiddelen.js: dit haalt de echte tekstzoeker weg voordat hij zoekt,
// dus dat doen wij ook (een test vergelijkt beide op een voorbeeldpagina).
const WEG =
  'script, style, noscript, svg, iframe, nav, footer, header, aside, form, button, select, ' +
  '[role="navigation"], [role="banner"], [role="contentinfo"], ' +
  ".breadcrumb, .breadcrumbs, .share, .social, .cookie, .cookies, #cookie, .related, .comments, .news-related-wrap";

const schoon = (tekst) => String(tekst || "").replace(/\s+/g, " ").trim();

// Klassen die niets zeggen over de inhoud of die per pagina of bezoek verschillen.
const ALGEMEEN = new Set([
  "container", "wrapper", "wrap", "inner", "outer", "row", "col", "clearfix", "cf", "clear", "left", "right", "center",
  "section", "block", "box", "item", "grid", "flex", "active", "open", "show", "hidden", "visible", "loaded", "current",
  "selected", "first", "last", "odd", "even", "is-active", "is-open", "has-js", "no-js", "js",
]);

function stabielNaam(naam) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{2,40}$/.test(naam)) return false;
  if (ALGEMEEN.has(naam.toLowerCase())) return false;
  if (/^(css|sc|jsx|svelte|ng|js|emotion|chakra|mui)-/i.test(naam)) return false;
  if (/\d{3,}/.test(naam)) return false;
  // Een gegenereerd deel: een stuk van 5 of meer tekens met een cijfer erin (title-3f9a1c, Box_a1b2c3).
  if (naam.split(/[-_]/).some((stuk) => stuk.length >= 5 && /\d/.test(stuk))) return false;
  return true;
}

function laad(html) {
  const $ = cheerio.load(html);
  require("../basis/artikelblokken").bereidArtikelVoor($);
  $(WEG).remove();
  return $;
}

// Hoeveel tekens het langste element oplevert dat bij de selector past, op dezelfde manier als de echte
// tekstzoeker. 0 als de selector niets oplevert of ongeldig is.
function tekstBijSelector(html, selector) {
  if (!html || String(html).startsWith("%PDF-")) return 0;
  try {
    const $ = laad(html);
    let langste = 0;
    $(selector).each((_, el) => {
      const lengte = schoon($(el).text()).length;
      if (lengte > langste) langste = lengte;
    });
    return langste;
  } catch {
    return 0;
  }
}

function diepte(el) {
  let n = 0;
  for (let p = el.parent; p; p = p.parent) n++;
  return n;
}

// Een element beschreven met wat stabiel is: #id, of tag met hoogstens twee klassen, of alleen de tag.
function beschrijf(el) {
  const id = el.attribs && el.attribs.id;
  if (id && stabielNaam(id)) return { tekst: `#${id}`, kenmerk: true };
  const klassen = String((el.attribs && el.attribs.class) || "").split(/\s+/).filter(stabielNaam).slice(0, 2);
  if (klassen.length) return { tekst: `${el.name}.${klassen.join(".")}`, kenmerk: true };
  return { tekst: el.name, kenmerk: false };
}

// De kortste selector die op deze pagina precies dit element vindt. Ouders zonder id of stabiele klasse worden
// overgeslagen (descendant-selector), zodat een extra tussenlaag op een andere pagina niet alles breekt.
function bouwSelector($, el) {
  const delen = [];
  let huidig = el;
  let niveau = 0;
  for (; huidig && huidig.type === "tag"; huidig = huidig.parent) {
    const d = beschrijf(huidig);
    if (huidig !== el && !d.kenmerk) continue;
    delen.unshift(d.tekst);
    niveau++;
    const selector = delen.join(" ");
    let treffers;
    try {
      treffers = $(selector);
    } catch {
      return null;
    }
    if (treffers.length === 1 && treffers[0] === el) return { selector, uniek: true };
    if (niveau >= MAX_NIVEAUS) break;
  }
  return null;
}

// Elementen waarin tekst los (zonder alinea eromheen) kan staan.
const LOSSE_TEKST_CONTAINERS = "body div, body section, body article, body main, body td, body dd";
// Elementen die zelf een blok vormen: hun tekst hoort niet bij het element eromheen.
const BLOK_ELEMENTEN = new Set([
  "address", "article", "aside", "blockquote", "dd", "details", "dialog", "div", "dl", "dt", "fieldset", "figcaption",
  "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "li", "main", "nav", "ol", "p",
  "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
]);
const BLOK_SELECTOR = [...BLOK_ELEMENTEN].join(", ");

// De tekst die rechtstreeks in dit element staat: losse tekst en inline-elementen (b, a, span, ...), zonder de tekst
// van blokken eronder; die tellen apart. Geeft { tekst, inLinks }: de lengte van de tekst in links is inLinks.
function eigenTekst($, el) {
  let tekst = "";
  let inLinks = 0;
  for (const kind of el.children || []) {
    if (kind.type === "text") {
      tekst += kind.data;
    } else if (kind.type === "tag") {
      if (BLOK_ELEMENTEN.has(kind.name) || $(kind).find(BLOK_SELECTOR).length) continue;
      if (kind.name === "br") {
        tekst += " ";
        continue;
      }
      const stuk = $(kind).text();
      tekst += ` ${stuk} `;
      if (kind.name === "a") inLinks += schoon(stuk).length;
      else inLinks += schoon($(kind).find("a").text()).length;
    }
  }
  return { tekst: schoon(tekst), inLinks };
}

// Zoekt op een pagina het tekstvak en geeft { selector, tekens, waarschuwingen } of { fout }.
function leidSelectorAf(html) {
  if (!html) return { fout: "de pagina is leeg" };
  if (String(html).startsWith("%PDF-")) return { fout: "dit is een pdf en geen webpagina" };
  const $ = laad(html);

  // Lopende tekst per tekstblok: alinea's, lijstitems en citaten zonder zelf weer zulke blokken te bevatten.
  // Tekst in links telt minder: een lijst "meer nieuws" bestaat bijna alleen uit links.
  const score = new Map();
  let totaal = 0;
  const tel = (el, gewicht, doelScore) => {
    for (let ouder = el.parent; ouder && ouder.type === "tag"; ouder = ouder.parent) {
      if (ouder.name === "body" || ouder.name === "html") break;
      doelScore.set(ouder, (doelScore.get(ouder) || 0) + gewicht);
    }
  };
  $("body p, body li, body blockquote").each((_, el) => {
    if ($(el).find("p, li, blockquote").length) return;
    const tekst = schoon($(el).text());
    if (!tekst) return;
    const inLinks = schoon($(el).find("a").text()).length;
    const gewicht = tekst.length * (1 - Math.min(1, inLinks / tekst.length));
    if (gewicht <= 0) return;
    totaal += gewicht;
    tel(el, gewicht, score);
  });

  // Veel sites (page builders als Divi, tekst uit Word geplakt) zetten de artikeltekst niet in alinea's maar los in
  // div's, met hooguit <b> of <a> erin. Dan telt hierboven bijna niets mee, of alleen de lijstitems van de zijbalk.
  // Weegt de losse tekst zwaarder dan de tekst in alinea's, dan telt hij mee, op dezelfde manier (links tellen minder).
  const losScore = new Map();
  let losTotaal = 0;
  $(LOSSE_TEKST_CONTAINERS).each((_, el) => {
    if ($(el).closest("p, li, blockquote").length) return; // die tekst telt al mee als alinea of lijstitem
    const { tekst, inLinks } = eigenTekst($, el);
    if (!tekst) return;
    const gewicht = tekst.length * (1 - Math.min(1, inLinks / tekst.length));
    if (gewicht <= 0) return;
    losTotaal += gewicht;
    tel(el, gewicht, losScore);
  });
  if (losTotaal > totaal) {
    totaal += losTotaal;
    for (const [el, gewicht] of losScore) score.set(el, (score.get(el) || 0) + gewicht);
  }
  if (totaal < MIN_LOPENDE_TEKST || score.size === 0) {
    return { fout: `er staat te weinig lopende tekst op de pagina (${Math.round(totaal)} tekens; minimaal ${MIN_LOPENDE_TEKST}). Is dit wel een bericht, en wordt de tekst niet met JavaScript opgebouwd?` };
  }

  const hoogste = Math.max(...score.values());
  const kandidaten = [...score.entries()].filter(([, s]) => s >= AANDEEL_TEKSTVAK * hoogste);
  // Het diepste vak dat bijna alle tekst bevat; bij gelijke diepte het vak met de meeste tekst.
  kandidaten.sort((a, b) => diepte(b[0]) - diepte(a[0]) || b[1] - a[1]);
  const el = kandidaten[0][0];

  const gebouwd = bouwSelector($, el);
  const waarschuwingen = [];
  let selector;
  if (gebouwd) {
    selector = gebouwd.selector;
  } else {
    // Geen unieke selector: neem het element zelf. De echte tekstzoeker kiest bij meer treffers het langste.
    selector = beschrijf(el).tekst;
    waarschuwingen.push(`de selector "${selector}" past op meer dan een element van het voorbeeld; NH-ANP neemt daarvan het langste`);
  }

  const tekens = tekstBijSelector(html, selector);
  const vak = schoon($(el).text()).length;
  if (tekens < MIN_TEKENS) return { fout: `het tekstvak ("${selector}") levert maar ${tekens} tekens op; er zijn minstens ${MIN_TEKENS} nodig` };
  if (tekens < 0.8 * vak) return { fout: `de selector "${selector}" vindt niet het hele tekstvak van het voorbeeld (${tekens} van ${vak} tekens)` };
  return { selector, tekens, waarschuwingen };
}

const sleutelVan = (url) => {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`.toLowerCase();
  } catch {
    return String(url || "").toLowerCase();
  }
};

const GEEN_PAGINA = /\.(pdf|docx?|xlsx?|pptx?|zip|jpe?g|png|gif)(\?|#|$)/i;

// Is deze url een document (pdf, Word, iBabs-bijlage of iBabs-stuk) in plaats van een artikelpagina? Daar valt geen
// tekstvak uit af te leiden. Geeft { document: true, uitleg } of { document: false }.
function soortVoorbeeld(url) {
  const u = String(url || "");
  if (GEEN_PAGINA.test(u)) return { document: true, uitleg: "document (pdf, Word of ander bestand)" };
  if (/\/Reports\/Document\/|\/Document\/View\//i.test(u)) return { document: true, uitleg: "iBabs-bijlage (document)" };
  if (/\/Reports\/Item\/[0-9a-f-]{36}/i.test(u)) return { document: true, uitleg: "iBabs-stuk (de inhoud zit in de bijlage, niet in de pagina)" };
  return { document: false };
}

// Stap 1 en 2: haalt het voorbeeldartikel op en leidt er de selector uit af. Geeft { selector, tekens,
// waarschuwingen } of { fout }.
async function leidAfUitVoorbeeld(voorbeeldUrl, { haalHtml }) {
  let html;
  try {
    html = await haalHtml(voorbeeldUrl);
  } catch (fout) {
    return { fout: `Het voorbeeldartikel ${voorbeeldUrl} kon niet worden opgehaald: ${fout.message}` };
  }
  const af = leidSelectorAf(html);
  if (af.fout) return { fout: `Uit het voorbeeldartikel ${voorbeeldUrl} is geen tekstvak te halen: ${af.fout}.` };
  return { selector: af.selector, tekens: af.tekens, waarschuwingen: af.waarschuwingen || [] };
}

// Kiest hoogstens `aantal` urls gelijkmatig verdeeld uit de lijst.
function kiesVerdeeld(lijst, aantal) {
  if (lijst.length <= aantal) return lijst;
  const uit = new Set();
  for (let i = 0; i < aantal; i++) uit.add(Math.round((i * (lijst.length - 1)) / (aantal - 1 || 1)));
  return [...uit].map((i) => lijst[i]);
}

// Stap 3: controleert de selector bij andere berichten van de bron. items: [{ url }] (de bewezen berichten van
// de bron); uitgesloten: urls die niet meetellen (het voorbeeld zelf en de lijstpagina). Het voorbeeld telt als
// een treffer, want daar is de selector van afgeleid. Berichten die niet bereikbaar zijn tellen niet mee.
// Geeft { ok, gecontroleerd, treffers, onbereikbaar, gemist, waarschuwingen }.
async function bewijsOpAndereBerichten(selector, { items = [], uitgesloten = [], haalHtml, max = MAX_CONTROLES }) {
  const buiten = new Set(uitgesloten.map(sleutelVan));
  const gezien = new Set();
  const urls = [];
  for (const item of items) {
    const url = item && item.url;
    if (!url || !/^https?:/i.test(url) || GEEN_PAGINA.test(url)) continue;
    const sleutel = sleutelVan(url);
    if (buiten.has(sleutel) || gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    urls.push(url);
  }

  let gecontroleerd = 0;
  let treffers = 0;
  let onbereikbaar = 0;
  const gemist = [];
  for (const url of kiesVerdeeld(urls, max)) {
    let html;
    try {
      html = await haalHtml(url);
    } catch {
      onbereikbaar++;
      continue;
    }
    gecontroleerd++;
    if (tekstBijSelector(html, selector) >= MIN_TEKENS) treffers++;
    else gemist.push(url);
  }

  const waarschuwingen = [];
  if (gecontroleerd === 0) {
    waarschuwingen.push(
      onbereikbaar
        ? `Geen enkel ander bericht was bereikbaar om de selector te controleren (${onbereikbaar} niet bereikbaar): alleen bewezen op het voorbeeldartikel.`
        : "Er waren geen andere berichten om de selector bij te controleren: alleen bewezen op het voorbeeldartikel."
    );
    return { ok: true, gecontroleerd, treffers, onbereikbaar, gemist, waarschuwingen };
  }
  const ok = (1 + treffers) / (1 + gecontroleerd) >= MIN_DEKKING;
  return { ok, gecontroleerd, treffers, onbereikbaar, gemist, waarschuwingen };
}

// Leidt het tekstvak af uit MEERDERE berichten van de bron, voor als het voorbeeldartikel niets opleverde (bijvoorbeeld
// omdat het een heel kort bericht is) of er geen voorbeeld is. Elk bericht levert een kandidaat-selector; de selector
// die op de meeste berichten bruikbare tekst geeft, wint (minstens MIN_DEKKING). items: [{ url }].
// Geeft { selector, dekking, bekeken, tekens, waarschuwingen, logregels } of { fout, logregels }.
async function leidAfUitMeerdere(items, { uitgesloten = [], haalHtml, max = 6 } = {}) {
  const logregels = [];
  const buiten = new Set(uitgesloten.map(sleutelVan));
  const gezien = new Set();
  const urls = [];
  for (const item of items || []) {
    const url = item && item.url;
    if (!url || !/^https?:/i.test(url) || GEEN_PAGINA.test(url) || soortVoorbeeld(url).document) continue;
    const sleutel = sleutelVan(url);
    if (buiten.has(sleutel) || gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    urls.push(url);
  }
  const gekozen = kiesVerdeeld(urls, max);
  const paginas = [];
  for (const url of gekozen) {
    try {
      paginas.push({ url, html: await haalHtml(url) });
    } catch (fout) {
      logregels.push(`  ${url}: niet op te halen (${fout.message})`);
    }
  }
  if (paginas.length < 2) {
    return { fout: `Te weinig berichten om een tekstvak uit af te leiden (${paginas.length} bereikbaar van ${gekozen.length}; minstens 2 nodig).`, logregels };
  }

  const kandidaten = new Map(); // selector -> aantal pagina's waar hij uit is afgeleid
  for (const p of paginas) {
    const af = leidSelectorAf(p.html);
    if (af.fout) {
      logregels.push(`  ${p.url}: geen tekstvak afgeleid (${af.fout})`);
      continue;
    }
    logregels.push(`  ${p.url}: kandidaat \`${af.selector}\` (${af.tekens} tekens)`);
    kandidaten.set(af.selector, (kandidaten.get(af.selector) || 0) + 1);
  }
  if (kandidaten.size === 0) return { fout: `Uit geen enkel van de ${paginas.length} berichten is een tekstvak af te leiden.`, logregels };

  let beste = null;
  for (const selector of kandidaten.keys()) {
    const tekens = paginas.map((p) => tekstBijSelector(p.html, selector));
    const treffers = tekens.filter((t) => t >= MIN_TEKENS).length;
    const dekking = treffers / paginas.length;
    const totaal = tekens.reduce((a, b) => a + b, 0);
    logregels.push(`  selector \`${selector}\`: bruikbare tekst op ${treffers} van ${paginas.length} berichten`);
    if (!beste || dekking > beste.dekking || (dekking === beste.dekking && totaal > beste.totaal)) beste = { selector, dekking, totaal, treffers };
  }
  if (beste.dekking < MIN_DEKKING) {
    return { fout: `Geen tekstvak geeft bij minstens ${Math.round(MIN_DEKKING * 100)}% van de berichten bruikbare tekst (beste: \`${beste.selector}\` bij ${beste.treffers} van ${paginas.length}).`, logregels };
  }
  const waarschuwingen = [];
  if (beste.dekking < 1) waarschuwingen.push(`Het tekstvak \`${beste.selector}\` geeft bij ${beste.treffers} van de ${paginas.length} bekeken berichten bruikbare tekst; de rest valt terug op de algemene tekstherkenning.`);
  return { selector: beste.selector, dekking: beste.dekking, bekeken: paginas.length, tekens: Math.round(beste.totaal / paginas.length), waarschuwingen, logregels };
}

module.exports = {
  soortVoorbeeld,
  leidAfUitMeerdere,
  leidSelectorAf,
  leidAfUitVoorbeeld,
  bewijsOpAndereBerichten,
  tekstBijSelector,
  stabielNaam,
  MIN_TEKENS,
  MIN_DEKKING,
  WEG,
};
