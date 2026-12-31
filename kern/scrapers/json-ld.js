// scrapers/json-ld.js
//
// Leest berichten uit de gestructureerde data (schema.org, JSON-LD) die veel
// sites in hun eigen pagina zetten voor zoekmachines:
//   <script type="application/ld+json"> {"@type":"Event","name":...} </script>
// Agenda's en nieuwspagina's hebben dit vaak, met nette datums. Het is
// stabieler dan CSS-selectors, want het is bedoeld om door machines gelezen
// te worden.
//
// Ondersteunde types: NewsArticle, Article, BlogPosting, Event (en subtypes
// zoals MusicEvent, TheaterEvent, ...). Voor artikelen is de datum
// datePublished, voor evenementen startDate (de datum van het evenement).
//
// Sinds Deel B: ook het image-veld wordt gelezen. Schema.org's image kan een
// string zijn, een array van strings, of een object met een url-veld
// (ImageObject). We pakken de eerste die bruikbaar is.

const cheerio = require("cheerio");
const { haalOp, maakAbsoluut, kalenderdagAmsterdam, dagVerschil, MAX_PAGINAS } = require("../basis/hulpmiddelen");

const { AGENDA_VOORUIT_DAGEN } = require("../basis/bewaartermijnen");
const { leesTijd } = require("../basis/publicatietijd");
const ARTIKEL_TYPES = /^(NewsArticle|Article|BlogPosting|Report|ScholarlyArticle|.*Event)$/;

function alsLijst(waarde) {
  return Array.isArray(waarde) ? waarde : waarde == null ? [] : [waarde];
}

/** Loopt recursief door een JSON-LD-structuur (ook @graph en geneste lijsten) en verzamelt de bruikbare knopen. */
function verzamelKnopen(waarde, uit) {
  if (Array.isArray(waarde)) {
    waarde.forEach((w) => verzamelKnopen(w, uit));
    return;
  }
  if (!waarde || typeof waarde !== "object") return;
  const types = alsLijst(waarde["@type"]).map(String);
  if (types.some((t) => ARTIKEL_TYPES.test(t))) uit.push(waarde);
  for (const sleutel of Object.keys(waarde)) {
    if (sleutel === "@context") continue;
    verzamelKnopen(waarde[sleutel], uit);
  }
}

function linkVan(knoop) {
  const kandidaten = [knoop.url, knoop.mainEntityOfPage && (knoop.mainEntityOfPage["@id"] || knoop.mainEntityOfPage), knoop["@id"]];
  return kandidaten.find((k) => typeof k === "string" && /^(https?:\/\/|\/)/.test(k)) || null;
}

/**
 * Foto uit het image-veld van een schema.org-knoop halen. Drie vormen komen
 * voor:
 *   "https://..."
 *   ["https://...", "https://..."]
 *   { "@type": "ImageObject", "url": "https://..." }
 * (soms ook met "contentUrl" in plaats van "url"). De eerste bruikbare
 * string wint, en wordt absoluut gemaakt tegen basisUrl.
 */
function haalFotoUitSchemaImage(image, basisUrl) {
  const kandidaten = alsLijst(image);
  for (const k of kandidaten) {
    if (typeof k === "string" && k.trim()) return maakAbsoluut(k, basisUrl);
    if (k && typeof k === "object") {
      const url = k.url || k.contentUrl;
      if (typeof url === "string" && url.trim()) return maakAbsoluut(url, basisUrl);
    }
  }
  return null;
}

/** Puur: haalt berichten uit een al geladen cheerio-document. Ook los te gebruiken voor tests. */
function haalJsonLdBerichten($, basisUrl, bron) {
  const knopen = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const ruw = $(el).contents().text().trim();
    if (!ruw) return;
    try {
      verzamelKnopen(JSON.parse(ruw), knopen);
    } catch {
      // Ongeldige JSON-LD (komt voor, bijvoorbeeld door losse regeleinden in een tekstveld): overslaan.
    }
  });

  const gezien = new Set();
  const berichten = [];
  for (const knoop of knopen) {
    const titel = String(knoop.name || knoop.headline || "").replace(/\s+/g, " ").trim();
    const link = linkVan(knoop);
    if (!titel || !link) continue;
    let url;
    try {
      url = new URL(link, basisUrl).toString();
    } catch {
      continue;
    }
    const evenement = bron.soort === "agenda" && alsLijst(knoop["@type"]).some(t => /Event$/.test(t));
    const begin = evenement ? knoop.startDate : knoop.datePublished || knoop.dateCreated || knoop.startDate;
    const datum = evenement ? agendaDatum(begin) : new Date(begin || "");
    const sleutel = evenement ? url + "|" + kalenderdagAmsterdam(datum) : url;
    if (gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    // Een evenement met een endDate (meerdaags) bewaart die als eindDatum; zie binnenAgendaVenster in hulpmiddelen.js.
    const eind = evenement ? agendaDatum(knoop.endDate) : new Date(knoop.endDate || "");
    const heeftEind = !isNaN(datum.getTime()) && !isNaN(eind.getTime()) && eind.getTime() > datum.getTime();
    const foto = haalFotoUitSchemaImage(knoop.image, basisUrl);

    berichten.push({
      bronId: bron.id,
      bronNaam: bron.naam,
      categorie: bron.categorie,
      titel,
      url,
      samenvatting: String(knoop.description || "").replace(/\s+/g, " ").trim().slice(0, 600),
      ...(foto ? { foto } : {}),
      gepubliceerdOp: isNaN(datum.getTime()) ? null : datum.toISOString(),
      ...(heeftEind ? { eindDatum: eind.toISOString() } : {}),
      opgehaaldOp: new Date().toISOString(),
    });
  }
  return berichten;
}

function agendaDatum(waarde) {
  const expliciet = /T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(waarde);
  const iso = leesTijd(waarde, expliciet ? waarde : null, "agenda").gepubliceerdOp;
  return new Date(iso || "");
}

// Modern Events Calendar levert in de lijstweergave een openbare knop
// "Meer laden". De laatste dag kan op de volgende pagina doorlopen.
async function meerEvenementen($, bron, items, { haal, nu, bijKalender, pauzeMs, grens }) {
  if (!$(".mec-load-more-button").length) return;
  const scripts = $("script").map((_, el) => $(el).text()).get().filter(t => t.includes(".mecListView("));
  const vandaag = kalenderdagAmsterdam(nu.toISOString());
  const sleutel = b => b.url + "|" + kalenderdagAmsterdam(b.gepubliceerdOp);
  const gezien = new Set(items.map(sleutel));
  const cursors = new Set();
  let pagina = 1;
  let fout;
  try {
    if (scripts.length !== 1) throw new Error("Onvolledige evenementenkalender door ontbrekende of dubbele lijstinstellingen");
    const instellingen = Object.fromEntries([...scripts[0].split(".mecListView(")[1]
      .matchAll(/(?:^|[,{])\s*(\w+):\s*"([^"]*)"/gm)].map(m => [m[1], m[2]]));
    if (instellingen.pagination !== "loadmore") return;
    let volgende = instellingen;
    const url = new URL(instellingen.ajax_url, bron.url);
    if (url.origin !== new URL(bron.url).origin || !url.pathname.endsWith("/wp-admin/admin-ajax.php") || url.search) throw new Error("Onverwacht portaal");
    const atts = new URLSearchParams(instellingen.atts);
    if (!atts.size || [...atts.keys()].some(k => !k.startsWith("atts["))) throw new Error("Onvolledige evenementenkalender door ongeldige lijstinstellingen");
    while (true) {
      const { end_date, offset, current_month_divider } = volgende;
      const cursor = end_date + "|" + offset;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(end_date) || !/^\d+$/.test(offset) || cursors.has(cursor)) {
        fout = "onbekende of herhaalde vervolgpagina";
        break;
      }
      if (dagVerschil(vandaag, end_date) > AGENDA_VOORUIT_DAGEN) break;
      if (pagina >= MAX_PAGINAS || Date.now() + pauzeMs >= grens) {
        fout = "grens voor vervolgpagina’s bereikt";
        break;
      }
      cursors.add(cursor);
      const body = new URLSearchParams({ action: "mec_list_load_more", mec_start_date: end_date, mec_offset: offset });
      for (const [k, v] of atts) body.append(k, v);
      body.set("current_month_divider", current_month_divider || "0");
      body.set("apply_sf_date", "0");
      if (pauzeMs) await new Promise(resolve => setTimeout(resolve, pauzeMs));
      volgende = JSON.parse(await haal(url.href, 1, {
        methode: "POST", body: body.toString(), timeoutMs: Math.max(100, Math.min(9000, grens - Date.now())),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest", Referer: bron.url },
      }));
      if (volgende?.count === 0 || volgende?.count === "0") break;
      const extra = haalJsonLdBerichten(cheerio.load(volgende.html || ""), bron.url, bron);
      const nieuw = extra.filter(b => b.gepubliceerdOp && !gezien.has(sleutel(b)));
      nieuw.forEach(b => gezien.add(sleutel(b)));
      items.push(...nieuw);
      if (!nieuw.length || extra.length < Number(volgende.count) || extra.some(b => !b.gepubliceerdOp)) {
        fout = "vervolgpagina onvolledig of herhaald";
        break;
      }
      pagina++;
      if ([false, 0, "0"].includes(volgende.has_more_event)) break;
    }
  } catch (e) {
    fout = e instanceof SyntaxError ? "onleesbaar antwoord op Meer laden" : String(e.message).slice(0, 150);
  }
  const verslag = require("../basis/leesverslag");
  const rapport = { paginas: pagina, fout };
  verslag.meldKalender(bron.id, rapport);
  if (fout) verslag.meldLijstFout(bron.id, "Onvolledige evenementenkalender na pagina " + pagina + ". " + fout);
  bijKalender?.(rapport);
  console.log("[" + bron.id + "] Evenementenkalender " + pagina + " pagina’s, " + items.length + " afspraken" + (fout ? ". " + fout : ""));
}

async function scrapeJsonLd(bron, { haal = haalOp, nu = new Date(), bijKalender, pauzeMs = 500 } = {}) {
  const grens = Date.now() + 38000; // binnen de 45 seconden van de dagrun, ook bij een trage eerste pagina
  const html = await haal(bron.url);
  const $ = cheerio.load(html);
  const items = haalJsonLdBerichten($, bron.url, bron);
  if (!items.length) require("../basis/antwoord").controleerLijst(html);
  if (bron.soort === "agenda" && items.length) await meerEvenementen($, bron, items, { haal, nu, bijKalender, pauzeMs, grens });
  return items;
}

module.exports = { scrapeJsonLd, haalJsonLdBerichten, haalFotoUitSchemaImage };
