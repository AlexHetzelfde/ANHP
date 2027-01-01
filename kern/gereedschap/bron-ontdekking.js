// bronbeheer/bron-ontdekking.js
//
// Zoekt uit HOE een nieuwe bron het beste automatisch opgehaald kan worden,
// en bewijst dat het werkt voordat het als bron wordt teruggegeven.
//
// Sinds de "schone tekst"-ronde (2026-10-13): als de aanroeper een bestaande
// detailSelector meegeeft (bij het herstellen van een bron), wordt die aan de
// nieuwe bron-config toegevoegd. Zonder dat zou herstel-bronnen.js het veld
// uit een werkende bron wegpoetsen.
//
// Sinds de "directe feed"-ronde (2026-10-13): als de opgegeven URL zelf een
// RSS/Atom/RDF-feed is, wordt hij meteen als type "rss" getest en
// teruggegeven. Geen Gemini, geen HTML-analyse. Dat werkt voor
// voeg-bron-toe.js én herstel-bronnen.js, want allebei gebruiken ze
// ontdekBron().

const cheerio = require("cheerio");
const { haalOp, oorzaakTekst, isNetwerkFout, startResponsCache, stopResponsCache, gelukteRoute, gelukteHosts } = require("../basis/hulpmiddelen");
const { blokkadeCode, beschrijfBlokkade } = require("../basis/blokkade");
const { verbindingsfout, omschrijving } = require("../basis/verbinding");
const { leesSiteNaam } = require("../basis/sitenaam");
const { bewijsDatumUitUrl } = require("./datum-uit-url");
const { zoekFotoRoute } = require("./foto-ladder");
const { testBron, normaliseerUrl, voorbeeldRegels, SELECTOR_TYPES, MIN_DEKKING } = require("./bron-poort");
const { probeerGeneriekePatronen } = require("../scrapers/generieke-lijst");
const { feedKandidaten, joomlaFeedKandidaten } = require("../scrapers/feed-varianten");
const { herkenPlatform } = require("./platform-herkenning");
const { kiesBeste } = require("./bron-scoring");
const eersteGezien = require("../basis/eerste-gezien");
const reservelijst = require("../basis/reservelijst");
const crypto = require("crypto");
const { leesBibliotheek, kiesPassendeRecepten } = require("./recept-bibliotheek");
const { verrijkRecept } = require("./recept-varianten");

const GEMINI_VERPLICHT_MELDING =
  "GEMINI_API_KEY ontbreekt. Een bron toevoegen of herstellen heeft Gemini altijd nodig: Gemini leest de hele pagina en geeft de lijst van berichten waartegen elke methode wordt gecontroleerd. Zet het secret GEMINI_API_KEY in de repo-instellingen (Settings > Secrets and variables > Actions).";

// Hoeveel berichttypes de WordPress REST API hooguit probeert. Een proef kost een verzoek en een korte test; de poort
// vangt een verkeerd type af, dus een te ruime limiet kost alleen een paar seconden. Zie ook rangschikRestTypes.
const MAX_KANDIDATEN_REST = 8;
const WP_NEGEER_TYPES = new Set([
  "attachment", "page", "nav_menu_item", "wp_block", "wp_template", "wp_template_part",
  "wp_navigation", "wp_global_styles", "wp_font_family", "wp_font_face", "revision",
]);

// Berichttypes die nooit nieuws zijn: formulieren en hun inzendingen, menu's, sjablonen, lettertypen, plugin-instellingen.
// Op gewone naamdelen, niet op een vaste lijst per site (dit moet voor elke WordPress-site gelden).
const WP_NEGEER_PATROON = /(^|[-_])(forms?|menus?|templates?|blocks?|fonts?|navigation|styles?|revisions?|attachments?|submissions?|popups?|sliders?|oembed|acf|wpcf7)([-_]|$)/i;

function isNegeerType(slug) {
  return WP_NEGEER_TYPES.has(slug) || WP_NEGEER_PATROON.test(String(slug || ""));
}

/**
 * Welk berichttype de pagina zelf noemt als hij een lijst toont: data-post-type="post" op een lijstblok, of de
 * bodyklasse post-type-archive-<type>. Dat is de beste aanwijzing die een pagina kan geven.
 */
function paginaTypeHints($) {
  const hints = new Set();
  $("[data-post-type]").each((_, el) => {
    const waarde = String($(el).attr("data-post-type") || "").trim().toLowerCase();
    if (waarde && waarde !== "page") hints.add(waarde);
  });
  const bodyKlasse = String($("body").attr("class") || "");
  for (const m of bodyKlasse.matchAll(/post-type-archive-([\w-]+)/g)) hints.add(m[1].toLowerCase());
  return hints;
}

/**
 * De volgorde waarin de berichttypes worden geprobeerd. Eerst wat de pagina zelf noemt (hints) of wat in het pad van de
 * lijstpagina staat, dan het gewone WordPress-bericht ("post"), dan de rest. Het gewone bericht hoort vóór eigen types:
 * het is het vaakst waar het nieuws staat, en een fout type valt toch af op de poort.
 */
function rangschikRestTypes(types, pad, hints = new Set()) {
  const p = String(pad || "").toLowerCase();
  const rang = (t) => {
    const slug = t.slug.toLowerCase();
    const basis = t.restBase.toLowerCase();
    if (hints.has(slug) || hints.has(basis) || p.includes(slug) || p.includes(basis)) return 0;
    return slug === "post" ? 1 : 2;
  };
  return [...types].sort((a, b) => rang(a) - rang(b));
}

/**
 * Is de opgegeven URL zelf een RSS/Atom/RDF-feed? Zo ja: haal hem op en
 * controleer of de eerste 2000 tekens een feed-root bevatten. Geen Gemini
 * nodig — de feed is zijn eigen referentie.
 */
async function isDirecteFeed(url, logBijOntdekking = null, identificeerAnhp = false, bijUitval) {
  try {
    const tekst = await haalOp(url, 1, { stil: true, identificeerAnhp });
    return /<(rss|feed|rdf:RDF)[\s>]/i.test(tekst.slice(0, 2000));
  } catch (fout) {
    // De eerste feedcheck in verwerkRij wacht nooit. Alleen bij de eigenlijke
    // ontdekking mag de bron na een korte serverpauze één keer opnieuw.
    const ms = fout.wachtTot - Date.now();
    if (logBijOntdekking && ms > 0 && ms <= 65000) {
      logBijOntdekking.log("Retry-After: wacht " + Math.ceil(ms / 1000) + " seconden voor de hercontrole.");
      await new Promise((klaar) => setTimeout(klaar, ms + 20));
      return isDirecteFeed(url, null, fout.status === 520, bijUitval);
    }
    const verbinding = verbindingsfout(fout);
    if (verbinding && bijUitval) bijUitval(verbinding);
    return false;
  }
}

// Alleen bij een herkenbare WordPress-hoofdfeed, zonder categorie of zoekfilter.
function wordpressBijFeed(xml, url) {
  const u = new URL(url);
  if (u.search || !/\/feed\/?$/.test(u.pathname) || !/<generator>\s*https?:\/\/wordpress\.org\//i.test(xml)) return null;
  const basis = u.pathname.replace(/feed\/?$/, "");
  const site = cheerio.load(xml, { xmlMode:true })("channel > link").first().text().trim();
  if (!site || new URL(site).origin !== u.origin || new URL(site).pathname.replace(/\/?$/, "/") !== basis) return null;
  return { type:"wp-rest", url:u.origin + basis + "wp-json/wp/v2/posts?per_page=20&orderby=date&order=desc&_fields=date_gmt,date,link,title,excerpt,content" };
}

function agendaAchtig(url) {
  try {
    const u = new URL(url);
    return /agenda|evenement|activiteit|kalender|uitagenda|\bevents?\b/i.test(`${u.hostname}${u.pathname}`);
  } catch {
    return false;
  }
}

function verzamelPaginaLinks($, paginaUrl) {
  const set = new Set();
  $("a[href]").each((_, el) => {
    const genormaliseerd = normaliseerUrl($(el).attr("href"), paginaUrl);
    if (genormaliseerd) set.add(genormaliseerd);
  });
  return set;
}

function soortVarianten(type, soortKeuze, url, geminiSoort) {
  if (soortKeuze === "agenda") return ["agenda"];
  if (soortKeuze === "nieuws") return [undefined];
  if (!SELECTOR_TYPES.includes(type)) return [undefined];
  return agendaAchtig(url) || geminiSoort === "agenda" ? ["agenda", undefined] : [undefined, "agenda"];
}

function noteer(verslag, log, stap, kandidaat, oordeel) {
  const label = `${stap}: ${kandidaat.type}${kandidaat.url ? ` ${kandidaat.url}` : ""}`;
  const uitkomst = oordeel.geslaagd ? (oordeel.twijfel ? "twijfel" : "geslaagd") : "afgekeurd";
  verslag.push({ stap, kandidaat: label, uitkomst, redenen: oordeel.redenen, waarschuwingen: oordeel.waarschuwingen, aantal: oordeel.aantal, tekst: oordeel.tekstTekst || null, codes: oordeel.codes || [] });
  if (oordeel.geslaagd) {
    log.log(`  ${oordeel.twijfel ? "?" : "✓"} ${label}: ${oordeel.aantal} bericht(en)${oordeel.tekstTekst ? `, ${oordeel.tekstTekst}` : ""}${oordeel.twijfel ? " (twijfel: hoort mogelijk niet bij deze pagina)" : ""}`);
    voorbeeldRegels(oordeel).forEach((r) => log.log(r));
    oordeel.waarschuwingen.forEach((w) => log.log(`    ⚠️  ${w}`));
  } else {
    log.log(`  ✗ ${label}${oordeel.tekstTekst ? ` (${oordeel.tekstTekst})` : ""}`);
    oordeel.redenen.forEach((r) => log.log(`      - ${r}`));
  }
}

const pauze = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Is de pagina geblokkeerd, dan probeert dit of een feed op de gewone adressen wel te lezen is. Zonder de pagina zelf valt er
// niets te vergelijken met een lijst van Gemini, dus de feed wordt getoetst als een directe feed (feedModus).
async function probeerFeedZonderPagina({ url, basis, soortKeuze, log, verslag }) {
  let kandidaten = [];
  try {
    // De HTML is niet beschikbaar, dus rel=alternate ontbreekt. Probeer daarom eerst ook
    // Joomla's query-feedconventie; daarna volgen de gebruikelijke feed-paden.
    kandidaten = [...new Set([
      ...joomlaFeedKandidaten(url),
      ...feedKandidaten(url, cheerio.load("")).slice(0, 12),
    ])];
  } catch {
    return null;
  }
  if (kandidaten.length === 0) return null;
  log.log(`  Is een feed wel bereikbaar? ${kandidaten.length} adres(sen) proberen...`);
  for (const feedUrl of kandidaten) {
    await pauze(150);
    let tekst;
    try {
      // Ook op feed-adressen moeten de centrale 401/403-fallbacks kunnen werken. Sommige sites
      // sluiten de nieuwspagina af, maar laten hun RSS-feed alleen met een alternatieve User-Agent lezen.
      tekst = await haalOp(feedUrl, 1, { stil: true });
    } catch (fout) {
      if (fout.blokkade?.soort === "anubis-uitdaging" || fout.blokkade?.stopHerhaling) return null;
      continue;
    }
    if (require("../basis/antwoord").onderbreekFeedzoektocht(tekst)) {
      log.log("Wachtpagina bij het controleren van een feed. Geen volgende feedpaden geprobeerd.");
      return null;
    }
    if (!tekst || !/<(rss|feed|rdf:RDF)[\s>]/i.test(tekst.slice(0, 2000))) continue;
    log.log(`  Feed gevonden: ${feedUrl} (${tekst.length} tekens)`);
    const oordeel = await testBron({ ...basis, type: "rss", url: feedUrl }, { feedModus: true, siteUrl: url });
    noteer(verslag, log, "feed-zonder-pagina", { type: "rss", url: feedUrl }, oordeel);
    if (oordeel.geslaagd) {
      const bron = { ...basis, type: "rss", url: feedUrl };
      if (soortKeuze === "agenda") bron.soort = "agenda";
      if (oordeel.rustig) bron.rustig = true;
      return { bron, oordeel };
    }
  }
  return null;
}

async function probeerTekst(url) {
  await pauze(150);
  try {
    return await haalOp(url, 1, { stil: true });
  } catch {
    return null;
  }
}

async function restKandidaten($, url) {
  const apiHref = $('link[rel="https://api.w.org/"]').attr("href");
  let apiRoot;
  try {
    apiRoot = new URL(apiHref || "/wp-json/", url).toString();
  } catch {
    return [];
  }
  if (!apiRoot.endsWith("/")) apiRoot += "/";
  if (/[?]/.test(apiRoot)) return [];

  const typesTekst = await probeerTekst(new URL("wp/v2/types", apiRoot).toString());
  let types = [];
  if (typesTekst) {
    try {
      const json = JSON.parse(typesTekst);
      types = Object.entries(json)
        .filter(([slug, t]) => t && t.rest_base && !isNegeerType(slug))
        .map(([slug, t]) => ({ slug, restBase: t.rest_base }));
    } catch {
      /* geen JSON */
    }
  }
  if (types.length === 0 && !apiHref) return [];
  if (!types.some((t) => t.restBase === "posts")) types.push({ slug: "post", restBase: "posts" });

  const pad = new URL(url).pathname.toLowerCase();
  const gerangschikt = rangschikRestTypes(types, pad, paginaTypeHints($));

  return gerangschikt.slice(0, MAX_KANDIDATEN_REST).map(
    (t) => new URL(`wp/v2/${t.restBase}?per_page=20&orderby=date&order=desc&_fields=date_gmt,date,link,title,excerpt,content`, apiRoot).toString()
  );
}

function bouwEindBron(basis, kandidaat, oordeel, soort, behoud = {}) {
  const bron = { id: basis.id, naam: basis.naam, categorie: basis.categorie, type: kandidaat.type, url: kandidaat.url };
  if (soort) bron.soort = soort;
  else if (kandidaat.soort) bron.soort = kandidaat.soort;
  if (oordeel.rustig || kandidaat.rustig) bron.rustig = true;
  const detailSelector = kandidaat.detailSelector || behoud.detailSelector;
  if (detailSelector) bron.detailSelector = detailSelector;
  if (kandidaat.ophaalroute === "chromium") bron.ophaalroute = "chromium";
  if (kandidaat.berichtSelector) bron.berichtSelector = kandidaat.berichtSelector;
  if (kandidaat.selectors) bron.selectors = kandidaat.selectors;
  if (kandidaat.paginering) bron.paginering = kandidaat.paginering;
  if (kandidaat.json) bron.json = kandidaat.json;
  if (kandidaat.datumZonderJaar) bron.datumZonderJaar = true;
  if (kandidaat.datumVanDetail) bron.datumVanDetail = true;
  if (kandidaat.datumUitUrl) bron.datumUitUrl = true;
  if (Array.isArray(kandidaat.datumAanvullen) && kandidaat.datumAanvullen.length) bron.datumAanvullen = kandidaat.datumAanvullen;
  if (kandidaat.ibabs) bron.ibabs = kandidaat.ibabs;
  if (kandidaat.geenTekstOphalen) bron.geenTekstOphalen = true;
  if (kandidaat.datumModus) bron.datumModus = kandidaat.datumModus;
  if (kandidaat.gezienBasis) bron.gezienBasis = kandidaat.gezienBasis;
  if (kandidaat.onbevestigd) bron.onbevestigd = true;
  return bron;
}

function bepaalSoort(soortKeuze, gebruiktSoort, url, oordeel, geminiSoort) {
  const redenen = [];
  if (gebruiktSoort === "agenda") redenen.push("de test met het agenda-venster slaagde");
  if (agendaAchtig(url)) redenen.push("de url wijst op een agenda");
  if (geminiSoort === "agenda") redenen.push("Gemini ziet de pagina als een agenda");
  if (oordeel.statistieken.agendaUitDatums) redenen.push(oordeel.statistieken.agendaUitDatums);

  if (soortKeuze === "agenda") return { soort: "agenda", redenen: ["op jouw keuze"], waarschuwing: null };
  if (soortKeuze === "nieuws") {
    const waarschuwing = redenen.length
      ? `Je koos soort "nieuws", maar ${redenen.slice(0, 2).join(" en ")}. Als dit toch een agenda is, voeg de bron dan opnieuw toe met soort "agenda" of "auto"; anders worden toekomstige evenementen als nieuws behandeld.`
      : null;
    return { soort: undefined, redenen: ["op jouw keuze"], waarschuwing };
  }
  return { soort: redenen.length ? "agenda" : undefined, redenen, waarschuwing: null };
}

async function ontdekBron(opties) {
  startResponsCache();
  try {
    const uit = await ontdekBronIntern(opties);
    return await naBewerking(uit, opties);
  } finally {
    stopResponsCache();
  }
}

async function controleerArtikeltekst(uit, opties, log) {
  // Een WordPress-lijst kan kloppen terwijl de artikelstap alleen de metabeschrijving leest.
  // Vergelijk twee extracties op dezelfde HTML, zonder extra verzoeken voor de vergelijking.
  if (uit.bron.type === "wp-rest" && !uit.bron.detailSelector && !opties.detailSelector &&
      !opties.voorbeeld && !uit.onbewezen && !uit.twijfelachtig && !uit.lijstAlleen &&
      uit.oordeel?.geldig?.length >= 2) {
    const { leidAfUitMeerdere } = require("./detail-selector");
    const { haalTekstUitHtml } = require("../basis/hulpmiddelen");
    const paginas = [];
    const meer = await leidAfUitMeerdere(uit.oordeel.geldig, {
      max: 5,
      haalHtml: async url => {
        const html = await haalOp(url, 1, { stil: true });
        paginas.push(html);
        return html;
      },
    });
    if (meer.selector) {
      let winst = 0, verlies = 0;
      for (const html of paginas) {
        const standaard = haalTekstUitHtml(html)?.tekst || "";
        const gericht = haalTekstUitHtml(html, { detailSelector: meer.selector })?.tekst || "";
        if (gericht.length < standaard.length) verlies++;
        if (standaard.length <= 350 && gericht.length >= standaard.length + 150) winst++;
      }
      log.log("Artikelcontrole op " + paginas.length + " pagina's: " + winst + " duidelijk langere teksten, " + verlies + " kortere.");
      if (winst >= 2 && !verlies && meer.dekking >= 0.8) {
        uit.bron.detailSelector = meer.selector;
        uit.info = [...(uit.info || []), "Automatisch tekstvak gekozen na vergelijking op meerdere artikelen: " + meer.selector];
      }
    }
  }
}

// De bewezen route wordt opgeslagen en bij volgende runs door scraper-register.js geactiveerd.
// Bij Firefox worden ook andere hosts van dezelfde site onthouden; artikelpagina's kunnen op een hoofddomein staan.
async function naBewerking(uit, opties) {
  if (!uit || !uit.bron) return uit;
  const log = opties.log || console;
  try {
    const host = new URL(uit.bron.url).hostname.toLowerCase();
    let route = gelukteRoute(host);
    const gerelateerdeHosts = (routeNaam) => gelukteHosts(routeNaam).filter((h) => {
      const domein = String(h).toLowerCase();
      return domein === host || domein.endsWith(`.${host}`) || host.endsWith(`.${domein}`);
    });
    const firefoxHostsVanDezelfdeSite = gerelateerdeHosts("firefox");
    const anhpHostsVanDezelfdeSite = gerelateerdeHosts("anhp-user-agent");
    if (route === "direct" && firefoxHostsVanDezelfdeSite.length) route = "firefox";
    if (route === "direct" && anhpHostsVanDezelfdeSite.length) route = "anhp-user-agent";
    if (uit.bron.ophaalroute !== "chromium" && route && route !== "direct") {
      uit.bron.ophaalroute = route;
      if (route === "firefox") {
        uit.bron.browser = { ...(uit.bron.browser || {}), meerLadenMax: 5 };
        const extraHosts = [...new Set(firefoxHostsVanDezelfdeSite.filter((h) => h !== host))].sort();
        if (extraHosts.length) uit.bron.ophaalrouteDomeinen = extraHosts;
      }
      if (route === "anhp-user-agent") {
        const extraHosts = [...new Set(anhpHostsVanDezelfdeSite.filter((h) => h !== host))].sort();
        if (extraHosts.length) uit.bron.ophaalrouteDomeinen = extraHosts;
      }
      uit.info = [...(uit.info || []), `De site liet zich alleen lezen via de route "${route}"; die staat in het bronbestand (ophaalroute) en wordt in de dagelijkse run meteen gebruikt.`];
      log.log(`  Ophaalroute voor ${host}: ${route}.`);
    }
  } catch {
    // een url die niet te lezen is, valt eerder al op
  }
  try {
    await controleerArtikeltekst(uit, opties, log);
  } catch (fout) {
    log.log("Extra controle van de artikeltekst mislukt: " + fout.message);
  }
  if (uit.bron.type === "rss" && uit.oordeel?.rssKlok === "Europe/Amsterdam") {
    uit.bron.rssKlok = uit.oordeel.rssKlok;
    uit.info = [...(uit.info || []), "De RSS-klok is op meerdere artikelen gecontroleerd. De run leest deze als Nederlandse tijd."];
  }
  if (uit.bron.reserveLijst) {
    if (!reservelijst.geschikt(uit.bron)) delete uit.bron.reserveLijst;
    else {
      const regel = "Reservelijst via " + uit.bron.reserveLijst.type + " gecontroleerd op overeenkomstige artikellinks en publicatiedagen.";
      log.log(regel);
      uit.info = [...(uit.info || []), regel];
    }
  }
  if (opties.fotoLadder === true && !uit.onbewezen && uit.oordeel) {
    try {
      let html = null;
      try {
        html = await haalOp(opties.url, 2, { stil: true });
      } catch {
        html = null;
      }
      const res = await zoekFotoRoute({
        bron: uit.bron,
        oordeel: uit.oordeel,
        html,
        url: opties.url,
        haalHtml: opties.haalHtml,
        controleerFotos: opties.controleerFotos,
        log,
      });
      if (res) {
        uit.bron.foto = res.foto;
        uit.info = [...(uit.info || []), ...res.info];
        uit.oordeel.waarschuwingen = [
          ...(res.foto.route ? uit.oordeel.waarschuwingen.filter((w) => !/Geen enkele foto in de steekproef|hebben een foto; de rest krijgt/.test(w)) : uit.oordeel.waarschuwingen),
          ...res.waarschuwingen,
        ];
        uit.oordeel.codes = [...(uit.oordeel.codes || []), ...res.codes];
        log.log(`  ${res.info.join(" ")}`);
      }
    } catch (fout) {
      log.log(`  De foto-ladder kon niet draaien (${fout.message}); de bron blijft zoals hij is.`);
    }
  }
  return uit;
}

// Types waarvan een lijst met jaarloze datums ("30 sep") automatisch gerepareerd kan worden (zie scrapers/generieke-lijst.js
// en scrapers/gemini-recept.js: bron.datumZonderJaar).
const DATUM_REPARATIE_TYPES = ["generieke-lijst", "gemini-recept"];

// Types die een datum uit de url kunnen lezen (bron.datumUitUrl): de scrapers die zelf de berichten uit een lijst halen.
const URL_DATUM_TYPES = ["generieke-lijst", "gemini-recept"];

// Types met een lijst van berichten met elk een eigen pagina: daar kan de datum van die pagina komen (basis/detail-datum.js).
const DETAIL_DATUM_TYPES = ["generieke-lijst", "gemini-recept", "wordpress-html", "json-ld", "json-api", "rss"];

// Types die in "eerste-gezien"-modus kunnen draaien (een lijst waar de datum ontbreekt, zie basis/eerste-gezien.js).
const DATUM_MODUS_TYPES = ["generieke-lijst", "gemini-recept", "json-ld"];

// Types waar een lijst berichten kan tonen waarvan een deel geen datum heeft: daar kan de datumketen draaien (zie
// basis/detail-datum.js en basis/eerste-gezien.js, bron.datumAanvullen).
const DATUM_AANVULLEN_TYPES = ["generieke-lijst", "gemini-recept", "wordpress-html", "json-ld"];
const DATUM_AANVULLEN_KETEN = ["detail", "eerste-gezien"];

// Serverfouten en blokkades bij het ophalen van de lijstpagina: de bron kan niet bewezen worden, maar hoeft niet te worden geweigerd.
const ONBEWIJSBAAR = /HTTP (403|429|5\d\d)\b/;

const seconden = (t0) => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

function isLegeJavascriptLijst($, html) {
  if (/cf-chl|challenge-platform|captcha|request blocked|access denied|just a moment|awswaf|checking your browser/i.test(html)) return false;
  if (!$('script[src], script[type="module"], script:not([type])').length) return false;
  return $("#app,#root,#__next,#__nuxt,[data-reactroot],[ng-version],app-root,main,[data-news]").toArray().some(el => {
    const vak = $(el).clone();
    vak.find("script,style,noscript,template").remove();
    return !vak.find("a[href]").length && vak.text().trim().length < 120;
  });
}

async function ontdekBronIntern(opties) {
  const { url, id, categorie = "lokaal", soort: soortKeuze = "auto", apiKey, vraagGemini, log = console } = opties;
  const naam = opties.naam || id;
  const basis = { id, naam, categorie };
  // Extra HTML-voorbeelden (bijvoorbeeld wat de site laadt na "Meer laden"): daarmee wordt een selector-recept gecontroleerd
  // op kaartsoorten die nu niet op de eerste pagina staan (zie recept-varianten.js).
  const extraFragmenten = (Array.isArray(opties.extraHtml) ? opties.extraHtml : opties.extraHtml ? [opties.extraHtml] : [])
    .map(String)
    .filter((t) => t.trim().length > 50)
    .slice(0, 4);
  const verslag = [];
  const behoud = { detailSelector: opties.detailSelector };
  const tStart = Date.now();

  // Wat tijdens het uitzoeken is verzameld.
  const geslaagden = []; // alle werkende methodes (door de poort), voor de keuze aan het eind
  const tekstReserves = []; // methodes die alleen op de tekst afvielen (lijst klopt wel)
  let reserve = null; // een twijfelachtige methode (slaagt, maar staat niet als link op de pagina)
  const datumReserves = []; // methodes die alleen op de datum afvielen (lijst klopt wel): kunnen als "eerste-gezien" draaien
  let infraGezien = false;
  let platformInfo = null;

  const rondAf = async ({ analyse, geminiSoort, agendaVoorkeur }) => {
    // 1. één of meer werkende methodes: kies de beste
    if (geslaagden.length) {
      const lus = require("./gemini-recept-lus");
      const basisVraag = analyse ? analyse.vraag : vraagGemini || (apiKey ? lus.maakStandaardVraag(apiKey, log) : null);
      const modelIndex = Math.max(0, Math.min(Number(process.env.BRON_SCHEIDSRECHTER_MODEL_INDEX || 0), lus.MODELLEN.length - 1));
      const vraag = basisVraag ? (prompt) => basisVraag({ model: lus.MODELLEN[modelIndex], modelIndex, prompt, poging: 0 }) : null;
      // Een ruime lijst mag een gemiste artikeltekst niet wegstrepen.
      const metArtikelen = geslaagden.filter(k => k.bron.type !== "rss" && k.oordeel.statistieken?.artikelPaginasMetTekst >= 2);
      const kandidaten = !metArtikelen.length || agendaVoorkeur || soortKeuze === "agenda" ? geslaagden :
        geslaagden.filter(k => k.bron.type !== "rss" || k.oordeel.statistieken?.rssControle?.volledig);
      if (kandidaten.length < geslaagden.length) log.log("Voorkeur voor bewezen artikelpagina’s boven RSS met onvolledige tekstcontrole.");
      const keuze = await kiesBeste({
        kandidaten,
        url,
        platform: platformInfo && platformInfo.naam,
        soortKeuze,
        geminiSoort,
        agenda: soortKeuze === "agenda" || agendaVoorkeur,
        vraag,
        log,
      });
      const g = keuze.gekozen;
      if (soortKeuze !== "agenda" && !agendaVoorkeur) {
        const reserve = reservelijst.kiesReserve(g, keuze.rangorde);
        if (reserve) g.bron.reserveLijst = reserve;
      }
      g.oordeel.keuzeReden = keuze.reden;
      log.log(`\n✔ Gekozen: ${g.id} — ${g.bron.type} (${g.stap}), score ${g.score}. Reden: ${keuze.reden}. Totale duur ${seconden(tStart)}.`);
      return {
        bron: g.bron,
        oordeel: g.oordeel,
        verslag,
        platform: platformInfo,
        keuze: {
          methode: keuze.methode,
          reden: keuze.reden,
          geminiKeuze: keuze.geminiKeuze,
          afwijkend: keuze.afwijkend,
          regels: keuze.verslag,
          rangorde: keuze.rangorde.map((k) => ({ id: k.id, stap: k.stap, type: k.bron.type, score: k.score, aantal: k.oordeel.aantal, gekozen: k.id === g.id, uitleg: k.uitleg })),
        },
      };
    }

    // 2. alleen een twijfelachtige methode
    if (reserve) {
      log.log("\nAlleen een twijfelachtige kandidaat gevonden (slaagt de poort, maar staat niet als link op de pagina).");
      return { bron: reserve.bron, oordeel: reserve.oordeel, verslag, twijfelachtig: true, platform: platformInfo };
    }

    // 3a. de lijst klopt, alleen de datum ontbreekt: toevoegen als bron zonder datums ("eerste-gezien"). Berichten die
    // nieuw op de lijst komen, krijgen de datum van de run (zie basis/eerste-gezien.js).
    if (datumReserves.length) {
      const { rangschik } = require("./bron-scoring");
      const kand = datumReserves.map((t) => ({ stap: t.stap, bron: t.resultaat.kandidaat, oordeel: t.resultaat.oordeel, datumSoort: t.datumSoort }));
      const beste = rangschik(kand.map((k) => ({ ...k, bron: { type: k.bron.type, url: k.bron.url } })), {})[0];
      const gekozen = datumReserves[beste.volgorde];
      // Zonder datums is er geen reden om pagina's door te lezen of jaren af te leiden.
      const { paginering, datumZonderJaar, datumVanDetail, ...zonder } = gekozen.resultaat.kandidaat;
      const kandidaat = { ...zonder, datumModus: eersteGezien.MODUS };
      const testConfig = { ...basis, ...kandidaat, ...(behoud.detailSelector && !kandidaat.detailSelector ? { detailSelector: behoud.detailSelector } : {}) };
      log.log(`\nGeen methode met leesbare datums, wel een kloppende lijst: ${gekozen.stap} wordt opnieuw getest als bron zonder datums (berichten krijgen de datum van de run).`);
      const oordeel = await testBron(testConfig, { siteUrl: url, ...refExtra, padKandidaten });
      noteer(verslag, log, `${gekozen.stap}+zonder-datums`, kandidaat, oordeel);
      let lijstAlleen = false;
      if (!oordeel.geslaagd && oordeel.alleenTekstFout) {
        // ook de tekst ontbreekt: dan alleen kop en link, zoals bij een bron met alleen een tekstprobleem
        const tekstReden = oordeel.redenen.slice();
        oordeel.redenen = [];
        oordeel.geslaagd = true;
        oordeel.alleenKopEnLink = true;
        oordeel.waarschuwingen.push(`Op de berichtpagina's is geen bruikbare tekst te vinden. De bron is toegevoegd als "alleen kop en link". ${tekstReden.join(" ")}`.trim());
        kandidaat.geenTekstOphalen = true;
        lijstAlleen = true;
      }
      if (oordeel.geslaagd) {
        const klaar = maakKlaar(`${gekozen.stap}+zonder-datums`, { kandidaat, oordeel, gebruiktSoort: undefined }, "publicatie");
        klaar.bron.datumModus = eersteGezien.MODUS;
        klaar.bron.gezienBasis = eersteGezien.maakBasis(oordeel.geldig);
        oordeel.waarschuwingen.push(
          `Bij deze berichten staat geen leesbare datum (ook niet op de berichtpagina). De bron is daarom toegevoegd als bron zonder datums: de huidige ${klaar.bron.gezienBasis.urls.length} berichten zijn nu vastgelegd en komen niet in de nieuwsdienst. Wat daarna nieuw op de lijst komt, krijgt de datum van de run. Controleer in de bron zelf of er echt nergens een datum staat.`
        );
        log.log(`  ✓ ${klaar.stap}: ${oordeel.aantal} bericht(en), ${klaar.bron.gezienBasis.urls.length} vastgelegd als basis.`);
        return { bron: klaar.bron, oordeel, verslag, lijstAlleen, datumModus: true, platform: platformInfo };
      }
      log.log("  De lijst haalde de poort ook zonder datums niet; zie de redenen hierboven.");
    }

    // 3. de lijst klopt, alleen de tekst ontbreekt: toevoegen als "alleen kop en link"
    if (tekstReserves.length) {
      const { rangschik } = require("./bron-scoring");
      const kand = tekstReserves.map((t) => ({ stap: t.stap, bron: t.resultaat.kandidaat, oordeel: t.resultaat.oordeel, datumSoort: t.datumSoort, _t: t }));
      const beste = rangschik(kand.map((k) => ({ ...k, bron: { type: k.bron.type, url: k.bron.url } })), {})[0];
      const gekozen = tekstReserves[beste.volgorde];
      const klaar = maakKlaar(gekozen.stap, gekozen.resultaat, gekozen.datumSoort);
      klaar.bron.geenTekstOphalen = true;
      const o = klaar.oordeel;
      const tekstReden = o.redenen.slice();
      o.redenen = [];
      o.geslaagd = true;
      o.alleenKopEnLink = true;
      o.waarschuwingen.push(
        `Op de berichtpagina's is geen bruikbare tekst te vinden (${o.tekstTekst || "te weinig tekst"}). De bron is toegevoegd als "alleen kop en link": de lijst, de datums en de links kloppen, maar de nieuwsdienst ziet alleen de titels. ${tekstReden.join(" ")}`.trim()
      );
      log.log(`\n⚠️  Geen methode met bruikbare tekst, wel een kloppende lijst: ${gekozen.stap} wordt toegevoegd als "alleen kop en link".`);
      return { bron: klaar.bron, oordeel: o, verslag, lijstAlleen: true, platform: platformInfo };
    }

    if (infraGezien) {
      return {
        bron: null,
        oordeel: null,
        verslag,
        platform: platformInfo,
        fout: "De site was tijdens het testen (deels) niet bereikbaar vanaf GitHub, dus niet alle methodes konden eerlijk worden beoordeeld. Probeer het over een paar minuten opnieuw.",
      };
    }
    return { bron: null, oordeel: null, verslag, platform: platformInfo, fout: "Geen enkele methode haalde de poort." };
  };

  // Bouwt de eindbron voor een geslaagde (of op tekst na geslaagde) kandidaat. Bepaalt ook de soort (nieuws of agenda).
  let geminiSoortRef = null;
  let agendaVoorkeurRef = false;
  function maakKlaar(stap, resultaat, datumSoort) {
    let soort;
    if (datumSoort === "publicatie") {
      soort = undefined;
      if (soortKeuze === "agenda" || agendaVoorkeurRef) {
        const w = "Deze methode levert de publicatiedatum van berichten, niet de datum van het evenement. De bron wordt daarom als gewoon nieuws opgeslagen: nieuw geplaatste evenementen verschijnen, evenementen die al lang op de site staan niet.";
        resultaat.oordeel.waarschuwingen.push(w);
        log.log(`    ⚠️  ${w}`);
      }
    } else {
      const keuze = bepaalSoort(soortKeuze, resultaat.gebruiktSoort, url, resultaat.oordeel, geminiSoortRef);
      soort = keuze.soort;
      if (soort === "agenda" && soortKeuze === "auto") {
        const m = `Soort automatisch herkend als agenda: ${keuze.redenen.join("; ")}.`;
        resultaat.oordeel.soortReden = m;
        log.log(`    ℹ️  ${m}`);
      }
      if (keuze.waarschuwing) {
        resultaat.oordeel.waarschuwingen.push(keuze.waarschuwing);
        log.log(`    ⚠️  ${keuze.waarschuwing}`);
      }
    }
    const bron = bouwEindBron(basis, resultaat.kandidaat, resultaat.oordeel, soort, behoud);
    return { stap, bron, oordeel: resultaat.oordeel, verslag, datumSoort };
  }

  // ---- Laag 1: het platform. Een platform met een eigen adapter (iBabs) hoeft de algemene methodes niet te doorlopen.
  const platformUitUrl = herkenPlatform({ url });
  platformInfo = platformUitUrl.platform ? { id: platformUitUrl.platform, naam: platformUitUrl.naam, zekerheid: platformUitUrl.zekerheid, bewijs: platformUitUrl.bewijs } : null;
  if (platformInfo) {
    log.log(`Platform herkend: ${platformInfo.naam} (zekerheid ${Math.round(platformInfo.zekerheid * 100)}%; ${platformInfo.bewijs.join("; ")}).`);
  }
  if (platformUitUrl.platform === "ibabs" && platformUitUrl.adapter) {
    log.log("Voor iBabs is een eigen ontdekking: de algemene methodes lezen alleen statische HTML en zien in een iBabs-rapport niets.");
    const { ontdekIbabs } = require("./ibabs-ontdekking");
    const uit = await ontdekIbabs({ url, id, naam, categorie, voorbeeld: opties.voorbeeld, log, testBron: opties.testBron, bekendeBronnen: opties.bekendeBronnen });
    if (uit) {
      verslag.push(...(uit.verslag || []));
      if (uit.info && uit.info.length) uit.info.forEach((i) => log.log(`  ℹ️  ${i}`));
      if (!uit.bron) return { bron: null, oordeel: null, verslag, platform: platformInfo, fout: uit.fout, info: uit.info || [] };
      const o = uit.oordeel;
      (uit.waarschuwingen || []).forEach((w) => o.waarschuwingen.push(w));
      noteer(verslag.slice(0, 0), log, "ibabs-adapter", uit.bron, o); // alleen het logboek; het verslag heeft de adapter al
      const klaar = { stap: "ibabs-adapter", bron: uit.bron, oordeel: o, verslag, datumSoort: "gebeurtenis" };
      if (o.geslaagd) {
        geslaagden.push(klaar);
      } else if (o.alleenTekstFout) {
        tekstReserves.push({ stap: "ibabs-adapter", resultaat: { kandidaat: uit.bron, oordeel: o, gebruiktSoort: undefined }, datumSoort: "gebeurtenis" });
      } else {
        if (o.infra) infraGezien = true;
        return { bron: null, oordeel: o, verslag, platform: platformInfo, ...(o.uitgesteld ? { uitgesteld: true } : {}), fout: `iBabs-bron gevonden, maar de proef mislukte: ${o.redenen.join("; ") || "onbekende reden"}`, info: uit.info || [] };
      }
      const afgerond = await rondAf({ analyse: null, geminiSoort: null, agendaVoorkeur: uit.bron.soort === "agenda" });
      afgerond.info = uit.info || [];
      return afgerond;
    }
  }

  async function probeerNieuwssitemap(indexUrl, links) {
    const bron = { ...basis, type: "nieuws-sitemap", url: indexUrl, geenTekstOphalen: true };
    if (behoud.detailSelector) bron.detailSelector = behoud.detailSelector;
    const oordeel = await testBron(bron, { feedModus: true, siteUrl: url });
    const voorbeelden = oordeel.geldig || [];
    const gevonden = new Set(voorbeelden.map(b => normaliseerUrl(b.url)));
    const passend = !links || (voorbeelden.every(b => links.has(normaliseerUrl(b.url))) &&
      [...links].slice(0, 5).every(link => gevonden.has(link)));
    if (voorbeelden.length < 2 || !passend || voorbeelden.some(b => !b.gepubliceerdOp || b.tekstBron !== "artikel" || !(b.samenvatting?.length >= 100))) {
      oordeel.geslaagd = false;
      oordeel.redenen.push("Minstens twee volledige, gedateerde artikelen uit dezelfde nieuwslijst vereist.");
    }
    noteer(verslag, log, "nieuws-sitemap", bron, oordeel);
    if (!oordeel.geslaagd) return null;
    if (links) bron.ontdekUrl = url;
    return { bron, oordeel, verslag, platform: platformInfo };
  }

  // ---- Is de URL zelf een feed? Dan is er niets uit te zoeken, en is Gemini niet nodig.
  // Dit moet VOOR de Gemini-verplichting hieronder.
  log.log(`Controleren of ${url} een feed is...`);
  if (await isDirecteFeed(url, log)) {
    log.log(`  Ja — de URL is een RSS/Atom-feed. Direct testen als rss-bron (geen Gemini nodig).`);
    const testBronConfig = { ...basis, type: "rss", url, ...(behoud.detailSelector ? behoud : {}),
      ...(opties.rssTekstSelector ? { rssTekstSelector: opties.rssTekstSelector } : {}),
      ...(soortKeuze === "agenda" ? { soort: "agenda" } : {}) };
    const oordeel = await testBron(testBronConfig, { feedModus: true, siteUrl: url });
    if (oordeel.uitgesteld) {
      const fout = oordeel.redenen.join(" ");
      verslag.push({ stap: "directe-feed", kandidaat: url, uitkomst: "onbewezen", redenen: oordeel.redenen, waarschuwingen: [], aantal: 0 });
      return { bron: null, oordeel, verslag, platform: platformInfo, fout, uitgesteld: true };
    }
    if (oordeel.geslaagd) {
      noteer(verslag, log, "directe-feed", { type: "rss", url }, oordeel);
      const bron = { ...testBronConfig };
      if (soortKeuze === "agenda") bron.soort = "agenda";
      if (oordeel.rustig) bron.rustig = true;
      if (bron.soort !== "agenda" && oordeel.geldig?.length >= 3) {
        try {
          const xml = await haalOp(url, 1, { stil:true });
          const kandidaat = wordpressBijFeed(xml, url);
          if (kandidaat) {
            const tweede = await testBron({ ...basis, ...kandidaat }, { feedModus:true, siteUrl:url });
            const reserve = reservelijst.kiesReserve({bron,oordeel}, [{bron:kandidaat,oordeel:tweede}]);
            if (reserve) bron.reserveLijst = reserve;
          }
        } catch {
          log.log("Geen bevestigde WordPress-reserve voor de directe feed.");
        }
      }
      return { bron, oordeel, verslag, platform: platformInfo };
    }
    log.log(`  De feed gaf geen bruikbare berichten: ${oordeel.redenen[0] || "onbekende reden"}`);
    return {
      bron: null,
      oordeel: null,
      verslag,
      platform: platformInfo,
      fout: `De URL is een geldige RSS/Atom-feed, maar bevat geen bruikbare berichten (${oordeel.redenen.join("; ") || "geen titel, link of datum"}).`,
    };
  }
  if (require("../basis/overheid").zoekvraag(url)) {
    const fout = "De officiële zoekdienst en de oorspronkelijke feed leverden geen leesbare lijst. Broncontrole uitgesteld.";
    log.log(fout);
    return { bron:null, oordeel:null, verslag, platform:platformInfo, fout, uitgesteld:true, officieleFeed:true };
  }
  log.log(`  Nee — geen feed, doorgaan met de gewone analyse.`);

  if (soortKeuze !== "agenda" && /sitemap/i.test(new URL(url).pathname)) {
    const index = await probeerTekst(url);
    if (index && /<sitemapindex[\s>]/i.test(index)) {
      const uit = await probeerNieuwssitemap(url);
      return uit || { bron: null, oordeel: null, verslag, platform: platformInfo, fout: "Nieuwssitemap kon niet worden bewezen." };
    }
  }

  if (!apiKey && !vraagGemini) {
    verslag.push({ stap: "gemini", kandidaat: "gemini", uitkomst: "afgekeurd", redenen: [GEMINI_VERPLICHT_MELDING], waarschuwingen: [], aantal: 0 });
    return { bron: null, oordeel: null, verslag, platform: platformInfo, fout: GEMINI_VERPLICHT_MELDING };
  }

  log.log(`Bron ophalen: ${url}`);
  let html;
  try {
    // Firefox is een fallback van het toevoegen/herstellen van een bron, niet van elke willekeurige run.
    // De dagelijkse scraper gebruikt alleen een route die eerder expliciet is bewezen en opgeslagen.
    html = await haalOp(url, 3, { firefoxFallback: true, browser: opties.browser || undefined });
  } catch (fout) {
    // Bij een bevestigde verbindingsfout helpt het niet om een reeks paden
    // op dezelfde host te raden. Zonder antwoord is ook het brontype onbekend.
    const verbinding = verbindingsfout(fout);
    if (verbinding) {
      const reden = omschrijving(verbinding) + " Broncontrole uitgesteld. Er is geen ophaalmethode vastgesteld.";
      log.log(reden);
      verslag.push({ stap: "pagina-ophalen", kandidaat: url, uitkomst: "onbewezen", redenen: [reden],
        waarschuwingen: [], aantal: 0, codes: ["verbinding-voor-http", verbinding.code] });
      return { bron: null, oordeel: null, verslag, platform: platformInfo, fout: reden, uitgesteld: true, verbinding };
    }
    // Een blokkade (403, 429), serverfout (5xx) of echte netwerkfout (zoals ETIMEDOUT):
    // de site laat zich nu niet lezen, maar dat zegt niets over de bron zelf. Probeer daarom eerst een feed
    // op een alternatieve URL. Lukt dat niet, dan wordt de bron onbevestigd bewaard en kan een latere run
    // hem opnieuw bewijzen.
    if (fout?.blokkade?.stopHerhaling || ONBEWIJSBAAR.test(String(fout && fout.message)) || isNetwerkFout(fout)) {
      // oorzaakTekst bevat bij een herkende blokkade ook wat voor soort het is en wat eraan te doen valt (basis/blokkade.js).
      const reden = `${fout.message}${oorzaakTekst(fout)}`;
      const blokkade = fout.blokkade || null;
      const code = blokkadeCode(blokkade);
      log.log(`  De pagina is niet te lezen (${reden}).`);
      if (fout.probeerdeRoutes && fout.probeerdeRoutes.length > 1) log.log(`  Geprobeerde routes: ${fout.probeerdeRoutes.join(", ")}.`);
      verslag.push({ stap: "pagina-ophalen", kandidaat: `pagina ophalen: ${url}`, uitkomst: "onbewezen", redenen: [reden], waarschuwingen: [], aantal: 0, ...(code ? { codes: [code] } : {}) });

      // De pagina is dicht, maar een feed staat soms wel open (sites sluiten de HTML af, niet de RSS). Eerst dat proberen.
      const viaFeed = blokkade?.stopHerhaling || fout.wachtTot > Date.now() ? null : await probeerFeedZonderPagina({ url, basis: behoud.detailSelector ? { ...basis, ...behoud } : basis, soortKeuze, log, verslag });
      if (viaFeed) {
        return {
          bron: viaFeed.bron,
          oordeel: viaFeed.oordeel,
          verslag,
          platform: platformInfo,
          info: [`De pagina ${url} liet zich niet lezen (${blokkade ? blokkade.tekst : fout.message}), maar de feed ${viaFeed.bron.url} wel: de bron gebruikt die.`],
        };
      }

      // Een openbare feed kan wel leesbaar zijn als de nieuwspagina een
      // controle toont. Zonder bewezen feed geen generiek recept opslaan.
      if (blokkade?.soort === "anubis-uitdaging") {
        return { bron: null, oordeel: null, verslag, platform: platformInfo,
          fout: blokkade.tekst + ". Broncontrole uitgesteld.", uitgesteld: true, blokkade };
      }

      log.log("  Geen ophaalmethode bewezen. De pagina kon niet worden gelezen.");
      const bron = {
        ...basis,
        type: "generieke-lijst",
        url,
        ...(soortKeuze === "agenda" ? { soort: "agenda" } : {}),
        ...(behoud.detailSelector ? { detailSelector: behoud.detailSelector } : {}),
        onbevestigd: true,
        onbevestigdSinds: new Date().toISOString().slice(0, 10),
        ...(blokkade ? { blokkade: blokkade.soort } : {}),
      };
      const oordeel = { geslaagd: true, twijfel: false, rustig: false, aantal: 0, redenen: [], waarschuwingen: [], dekking: null, ontbrekend: [], geldig: [], statistieken: { ruw: 0, geldig: 0 }, onbewezen: true, codes: code ? [code] : [] };
      return { bron, oordeel, verslag, platform: platformInfo, onbewezen: true, onbewezenReden: reden, blokkade };
    }
    return { bron: null, oordeel: null, verslag, platform: platformInfo, fout: `Kon de pagina niet ophalen: ${fout.message}${oorzaakTekst(fout)}` };
  }
  try {
    require("../basis/antwoord").controleerLijst(html);
  } catch (fout) {
    const reden = fout.message + " Broncontrole uitgesteld.";
    verslag.push({ stap: "pagina-ophalen", kandidaat: url, uitkomst: "onbewezen", redenen: [reden], waarschuwingen: [], aantal: 0 });
    return { bron: null, oordeel: null, verslag, platform: platformInfo, fout: reden, uitgesteld: true, paginaOnleesbaar: true };
  }
  const $ = cheerio.load(html);
  if ((soortKeuze === "agenda" || (soortKeuze === "auto" && agendaAchtig(url))) &&
      !extraFragmenten.length && !opties.voorbeeld && require("../basis/weekrooster").alleenWeekrooster($) &&
      !probeerGeneriekePatronen($, { ...basis, url, soort: "agenda" }, { minimum: 1 })?.berichten?.length) {
    const { uitleg } = require("../basis/weekrooster");
    verslag.push({ stap: "weekrooster", kandidaat: url, uitkomst: "onbewezen", redenen: [uitleg], waarschuwingen: [], aantal: 0 });
    return { bron: null, oordeel: null, verslag, platform: platformInfo, fout: uitleg, uitgesteld: true, weekrooster: true };
  }
  const directGelezen = gelukteRoute(new URL(url).hostname) === "direct";
  const paginaLinks = verzamelPaginaLinks($, url);
  log.log(`  Pagina opgehaald: ${html.length} tekens, ${paginaLinks.size} verschillende links.`);

  // Zonder opgegeven naam: de naam van de site zelf (og:site_name of de titel), in plaats van een afkorting van de url.
  if (opties.naamAfleiden === true) {
    const siteNaam = leesSiteNaam($);
    if (siteNaam) {
      basis.naam = siteNaam;
      log.log(`  Naam van de bron afgeleid van de site: "${siteNaam}".`);
    }
  }

  // Alleen voor een algemeen nieuwsoverzicht. Volg uitsluitend de door de site zelf
  // gepubliceerde XML-index en verifieer de steekproef tegen de zichtbare links.
  const overzicht = new URL(url);
  if (soortKeuze !== "agenda" && /^\/nieuws\/?$/i.test(overzicht.pathname) && !overzicht.search &&
      $("a[href]").toArray().filter(el => {
        try {
          const link = new URL($(el).attr("href"), url);
          return link.origin === overzicht.origin && /^\/nieuws\/[^/]/i.test(link.pathname);
        } catch { return false; }
      }).length >= 2) {
    const robots = await probeerTekst(overzicht.origin + "/robots.txt");
    for (const [, adres] of [...(robots || "").matchAll(/^sitemap:[ \t]*(https?:\/\/[^\s#]+)/gim)].slice(0, 3)) {
      let index;
      try { index = new URL(adres); } catch { continue; }
      if (index.origin !== overzicht.origin || index.username || index.password) continue;
      const xml = await probeerTekst(index.href);
      if (!xml || !/<sitemapindex[\s>]/i.test(xml) || !/<loc>[^<]*\/(?:news|nieuws)[-_.]/i.test(xml)) continue;
      const nieuwsLinks = new Set([...paginaLinks].filter(link =>
        link.startsWith(normaliseerUrl(url) + "/") && !link.includes("?")));
      const uit = await probeerNieuwssitemap(index.href, nieuwsLinks);
      if (uit) return uit;
    }
  }

  // Het platform ook uit de pagina zelf (WordPress, Drupal, ...): alleen voor het logboek en de keuze.
  const platformUitPagina = herkenPlatform({ url, html, $ });
  if (platformUitPagina.platform && (!platformInfo || platformUitPagina.zekerheid > platformInfo.zekerheid)) {
    platformInfo = { id: platformUitPagina.platform, naam: platformUitPagina.naam, zekerheid: platformUitPagina.zekerheid, bewijs: platformUitPagina.bewijs };
    log.log(`Platform herkend: ${platformInfo.naam} (zekerheid ${Math.round(platformInfo.zekerheid * 100)}%; ${platformInfo.bewijs.join("; ")}).`);
    if (!platformUitPagina.adapter) log.log("  Voor dit platform is geen eigen ontdekking nodig; de algemene methodes worden doorlopen.");
  } else if (!platformInfo) {
    log.log("Platform: niet herkend; de algemene methodes worden doorlopen.");
  }

  log.log("\nStap 0: Gemini laat de volledige paginacode lezen (referentie voor alle methodes)");
  const { geminiAnalyse, geminiPad } = require("./gemini-recept-lus");
  let analyse = null;
  // Zonder referentielijst kan elke methode hooguit als twijfel slagen (de volledigheid is dan niet te bewijzen). Een
  // storing bij Gemini (bijvoorbeeld een HTTP 503) hoort daar niet toe te leiden: eerst nog een keer proberen.
  const REFERENTIE_POGINGEN = Math.max(1, Number(opties.referentiePogingen ?? process.env.BRON_REFERENTIE_POGINGEN ?? 2));
  const referentiePauzeMs = Number(opties.referentiePauzeMs ?? process.env.BRON_REFERENTIE_PAUZE_MS ?? (vraagGemini ? 0 : 8000));
  for (let poging = 1; poging <= REFERENTIE_POGINGEN; poging++) {
    try {
      analyse = await geminiAnalyse({ $, html, url, paginaLinks, apiKey, vraagGemini, verslag, log });
    } catch (fout) {
      log.log(`  Gemini-analyse mislukte onverwacht: ${fout.message}`);
      verslag.push({ stap: "gemini-analyse", kandidaat: "gemini: analyse van de pagina", uitkomst: "afgekeurd", redenen: [`Onverwachte fout: ${fout.message}`], waarschuwingen: [], aantal: 0 });
    }
    if (analyse && analyse.referentie && analyse.referentie.length > 0) break;
    if (poging < REFERENTIE_POGINGEN) {
      log.log(`  Geen referentielijst van Gemini (poging ${poging}/${REFERENTIE_POGINGEN}); nog een keer proberen...`);
      if (referentiePauzeMs > 0) await pauze(referentiePauzeMs);
    }
  }
  const referentie = analyse ? analyse.referentie : [];
  const geminiSoort = analyse ? analyse.soort : null;
  const totaalGezien = analyse ? analyse.totaalGezien : null;
  geminiSoortRef = geminiSoort;
  if (referentie.length > 0) {
    const dekt = totaalGezien && totaalGezien > referentie.length ? ` Gemini zegt ${totaalGezien} berichten te zien en noemde er ${referentie.length} bij naam (${Math.round((referentie.length / totaalGezien) * 100)}%): de controle op volledigheid rust op dat deel.` : "";
    log.log(`  Referentie: Gemini ziet ${referentie.length} bericht(en) op de pagina. Elke methode moet er minstens ${Math.round(MIN_DEKKING * 100)}% van terugvinden.${dekt}`);
    verslag.push({ stap: "gemini-analyse", kandidaat: "gemini: lijst van berichten op de pagina", uitkomst: "geslaagd", redenen: [], waarschuwingen: [], aantal: referentie.length });
  } else {
    const w = "Gemini gaf geen (gecontroleerde) lijst van berichten op de pagina. Elke methode kan nu alleen als twijfel slagen, omdat de volledigheid niet te bewijzen is.";
    log.log(`  ⚠️  ${w}`);
    verslag.push({ stap: "gemini-analyse", kandidaat: "gemini: lijst van berichten op de pagina", uitkomst: "afgekeurd", redenen: [w], waarschuwingen: [], aantal: 0 });
  }
  const refExtra = { verwacht: referentie, zonderReferentie: referentie.length === 0, totaalGezien };
  const padKandidaten = analyse ? analyse.padKandidaten : [];
  log.log(`  Structuur van de pagina: ${padKandidaten.length} link(s) onder hetzelfde pad als de lijstpagina (extra controle op volledigheid).`);

  const mecLijst = $(".mec-load-more-button").length > 0 && html.includes(".mecListView(");
  const agendaVoorkeur = soortKeuze === "agenda" || (soortKeuze === "auto" && (agendaAchtig(url) || geminiSoort === "agenda" || mecLijst));
  agendaVoorkeurRef = agendaVoorkeur;

  async function testKandidaat(kandidaat, extra = {}) {
    // Met de foto-ladder aan telt de poort ook of de foto-urls echt een afbeelding geven (een paar verzoeken naar de beeldserver).
    extra = { ...(opties.fotoLadder === true ? { fotoControle: opties.controleerFotos || true } : {}), ...extra };
    let eerste = null;
    if (SELECTOR_TYPES.includes(kandidaat.type) && analyse && analyse.paginering && !kandidaat.paginering) {
      kandidaat = { ...kandidaat, paginering: analyse.paginering };
    }
    const varianten = kandidaat.type === "json-ld" && agendaVoorkeur ? ["agenda"] : soortVarianten(kandidaat.type, soortKeuze, url, geminiSoort);
    for (const variant of varianten) {
      const testBronConfig = { ...basis, ...kandidaat, ...(variant ? { soort: variant } : {}) };
      if (behoud.detailSelector && !testBronConfig.detailSelector) testBronConfig.detailSelector = behoud.detailSelector;
      let oordeel = await testBron(testBronConfig, { siteUrl: url, ...extra });
      let gebruikt = kandidaat;

      // Eerst repareren, dan beoordelen: staan de datums zonder jaar ("30 sep") in een nieuwslijst, dan wordt het jaar
      // afgeleid (nooit in de toekomst) en opnieuw gemeten, in plaats van de methode af te keuren.
      const st = oordeel.statistieken || {};
      if (!oordeel.geslaagd && st.datumFout && (st.geldig || 0) >= 3 && variant !== "agenda" && DATUM_REPARATIE_TYPES.includes(kandidaat.type) && !kandidaat.datumZonderJaar) {
        log.log(`    ↻ Reparatie: ${st.metDatum || 0} van ${st.geldig} berichten hebben een leesbare datum. Staan de datums zonder jaar? Opnieuw proberen met het jaar afgeleid (nooit in de toekomst).`);
        const hersteld = await testBron({ ...testBronConfig, datumZonderJaar: true }, { siteUrl: url, ...extra });
        const hst = hersteld.statistieken || {};
        log.log(`    ↻ Na de reparatie: ${hst.metDatum || 0} van ${hst.geldig || 0} berichten met datum — ${hersteld.geslaagd ? "de poort wordt gehaald" : "de poort wordt nog niet gehaald"}.`);
        verslag.push({
          stap: "reparatie",
          kandidaat: `reparatie: jaar afleiden bij ${kandidaat.type}`,
          uitkomst: hersteld.geslaagd ? "geslaagd" : "afgekeurd",
          redenen: hersteld.redenen,
          waarschuwingen: [],
          aantal: hersteld.aantal,
        });
        if (hersteld.geslaagd) {
          hersteld.waarschuwingen.push(`De datums bij deze berichten staan zonder jaar (bijvoorbeeld "30 sep"). Het jaar wordt afgeleid: de meest recente datum die niet in de toekomst ligt. Controleer in de voorbeelden of de datums kloppen.`);
          oordeel = hersteld;
          gebruikt = { ...kandidaat, datumZonderJaar: true };
        }
      }

      // Tweede reparatie, eerst de goedkoopste en robuustste route: staat de datum in de url (/2026/11/20/titel)? Dan hoeft de run
      // geen berichtpagina's op te halen. Alleen aan als bewezen: bijna alle urls hebben een datum, en die klopt met de pagina.
      const metUrlDatum = oordeel.statistieken || {};
      if (!oordeel.geslaagd && (metUrlDatum.datumFout || metUrlDatum.datumGelijk) && oordeel.redenen.length === 1 && (metUrlDatum.geldig || 0) >= 3 && variant !== "agenda" && URL_DATUM_TYPES.includes(kandidaat.type) && !kandidaat.datumUitUrl) {
        const bewijs = await bewijsDatumUitUrl(oordeel.geldig, { haalHtml: opties.haalHtml });
        if (bewijs.ok) {
          log.log(`    ↻ Reparatie: de datum staat in de url (${Math.round(bewijs.urlDekking * 100)}% van de berichten) en klopt met ${bewijs.overeen} van ${bewijs.vergeleken} berichtpagina's.`);
          const { datumZonderJaar: _zj, ...zonderJaar } = testBronConfig;
          const hersteld = await testBron({ ...zonderJaar, datumUitUrl: true }, { siteUrl: url, ...extra });
          verslag.push({
            stap: "reparatie",
            kandidaat: `reparatie: datum uit de url bij ${kandidaat.type}`,
            uitkomst: hersteld.geslaagd ? "geslaagd" : "afgekeurd",
            redenen: hersteld.redenen,
            waarschuwingen: [],
            aantal: hersteld.aantal,
          });
          if (hersteld.geslaagd) {
            hersteld.waarschuwingen.push(`De lijst toont geen bruikbare datum, maar de datum staat in de url van elk bericht en klopt bij ${bewijs.overeen} van ${bewijs.vergeleken} gecontroleerde berichtpagina's. De run leest hem uit de url: geen extra verzoeken per bericht.`);
            hersteld.codes = [...(hersteld.codes || []), "datum-uit-url"];
            oordeel = hersteld;
            gebruikt = { ...kandidaat, datumUitUrl: true };
          }
        } else if (bewijs.urlDekking >= 0.5) {
          log.log(`    ↻ De datum uit de url is niet bewezen: ${bewijs.reden}.`);
        }
      }

      // Derde reparatie: de lijst toont geen bruikbare datum, de berichtpagina's misschien wel. Alleen als de datum het
      // enige probleem is, en nooit bij agenda's (daar telt de datum van het evenement, niet die van plaatsing).
      const nu = oordeel.statistieken || {};
      if (!oordeel.geslaagd && (nu.datumFout || nu.datumGelijk) && oordeel.redenen.length === 1 && (nu.geldig || 0) >= 3 && variant !== "agenda" && DETAIL_DATUM_TYPES.includes(kandidaat.type)) {
        log.log("    ↻ Reparatie: de datum van de berichtpagina's lezen...");
        // Zonder paginering: zonder datums in de lijst weet de scraper niet waar hij moet stoppen, en nieuw staat op pagina 1.
        const { paginering, datumZonderJaar, ...zonder } = kandidaat;
        const { paginering: p, datumZonderJaar: d, ...config } = testBronConfig;
        const hersteld = await testBron({ ...config, datumVanDetail: true }, { siteUrl: url, ...extra });
        log.log(`    ↻ Na de reparatie: ${hersteld.statistieken?.metDatum || 0} berichtpagina's in de steekproef met datum — ${hersteld.geslaagd ? "de poort wordt gehaald" : "de poort wordt nog niet gehaald"}.`);
        verslag.push({
          stap: "reparatie",
          kandidaat: `reparatie: datum van de berichtpagina bij ${kandidaat.type}`,
          uitkomst: hersteld.geslaagd ? "geslaagd" : "afgekeurd",
          redenen: hersteld.redenen,
          waarschuwingen: [],
          aantal: hersteld.aantal,
        });
        if (hersteld.geslaagd) {
          hersteld.waarschuwingen.push("De lijst toont geen bruikbare datum; de datum komt van de berichtpagina zelf. Controleer in de voorbeelden of de datums kloppen.");
          oordeel = hersteld;
          gebruikt = { ...zonder, datumVanDetail: true };
        }
      }

      // Derde stap (alleen als de methode al slaagt): staan er berichten in de lijst zonder leesbare datum, dan krijgen die in
      // de dagelijkse run eerst de datum van hun berichtpagina en anders de datum van de eerste keer dat ze op de lijst
      // stonden, in plaats van als "te oud" weg te vallen. Berichten met een datum veranderen niet. Nooit bij een agenda.
      const na = oordeel.statistieken || {};
      const ongedateerd = (na.geldig || 0) - (na.metDatum || 0);
      if (
        oordeel.geslaagd &&
        ongedateerd > 0 &&
        !gebruikt.datumVanDetail &&
        !gebruikt.datumModus &&
        variant !== "agenda" &&
        soortKeuze !== "agenda" &&
        !agendaVoorkeurRef &&
        DATUM_AANVULLEN_TYPES.includes(kandidaat.type)
      ) {
        const gemeten = await testBron({ ...testBronConfig, ...gebruikt, datumAanvullen: DATUM_AANVULLEN_KETEN }, { siteUrl: url, ...extra, zonderTekstControle: true });
        if (gemeten.geslaagd) {
          const aanv = (gemeten.statistieken || {}).aanvullen || {};
          oordeel.waarschuwingen = oordeel.waarschuwingen.filter((w) => !/geen leesbare datum/.test(w));
          oordeel.waarschuwingen.push(
            `${ongedateerd} van ${na.geldig} berichten hebben geen datum in de lijst. In de dagelijkse run krijgen die de datum van hun berichtpagina${aanv.steekproef ? ` (steekproef: ${aanv.metDetailDatum} van ${aanv.steekproef} gaf een datum)` : ""}, en anders de datum van de eerste keer dat ze op de lijst stonden.`
          );
          oordeel.statistieken.aanvullen = aanv;
          oordeel.codes = [...(oordeel.codes || []), "datum-aangevuld"];
          gebruikt = { ...gebruikt, datumAanvullen: DATUM_AANVULLEN_KETEN, gezienBasis: eersteGezien.maakBasis(oordeel.geldig) };
          log.log(`    ↻ Datumketen: ${ongedateerd} bericht(en) zonder lijstdatum krijgen in de run de datum van de berichtpagina, anders die van de eerste keer gezien.`);
        }
      }

      const resultaat = { kandidaat: gebruikt, oordeel, gebruiktSoort: variant };
      if (oordeel.geslaagd) return resultaat;
      if (!eerste) eerste = resultaat;
    }
    return eerste;
  }

  // Viel deze methode ALLEEN af omdat de lijst geen leesbare datums heeft? Dan kan de bron als "eerste-gezien" draaien.
  // Nooit voor een agenda: daar is de datum van het evenement het hele punt.
  function alleenDatumFout(resultaat) {
    const o = resultaat.oordeel;
    const st = o.statistieken || {};
    return (
      DATUM_MODUS_TYPES.includes(resultaat.kandidaat.type) &&
      (st.datumFout || st.datumGelijk) === true &&
      o.redenen.length === 1 &&
      (st.geldig || 0) >= 3 &&
      !o.infra &&
      resultaat.gebruiktSoort !== "agenda" &&
      soortKeuze !== "agenda" &&
      !agendaVoorkeurRef
    );
  }

  function verwerk(stap, resultaat, datumSoort = "gebeurtenis") {
    noteer(verslag, log, stap, resultaat.kandidaat, resultaat.oordeel);
    if (resultaat.oordeel.infra) infraGezien = true;
    if (!resultaat.oordeel.geslaagd) {
      if (resultaat.oordeel.alleenTekstFout) tekstReserves.push({ stap, resultaat, datumSoort });
      else if (alleenDatumFout(resultaat)) datumReserves.push({ stap, resultaat, datumSoort });
      return null;
    }
    const klaar = maakKlaar(stap, resultaat, datumSoort);
    if (resultaat.oordeel.twijfel) {
      if (!reserve) reserve = klaar;
      return null;
    }
    return klaar;
  }

  // Het extra HTML-voorbeeld laat kaartsoorten zien die niet op de eerste pagina staan (bijvoorbeeld wat een site laadt na
  // "Meer laden"). Vindt een selector-recept daar berichten niet, dan wordt het recept met die kaartsoort uitgebreid en
  // opnieuw bewezen op de echte pagina. Zonder AI; zie recept-varianten.js.
  async function verrijkMetExtra() {
    log.log(`\nExtra HTML: ${extraFragmenten.length} stuk(ken) gebruiken om selector-recepten op kaartvarianten te controleren...`);
    for (const klaar of geslaagden) {
      if (!klaar.bron.selectors || !SELECTOR_TYPES.includes(klaar.bron.type)) continue;
      const uit = verrijkRecept(klaar.bron.selectors, extraFragmenten, { paginaUrl: url });
      if (!uit) {
        log.log(`  ${klaar.stap}: het recept vindt alle berichten in het extra HTML-voorbeeld.`);
        continue;
      }
      if (!uit.toegevoegd.length) {
        klaar.oordeel.waarschuwingen.push(`In het extra HTML-voorbeeld staan ${uit.ongedekt} bericht(en) die het recept niet vindt, en er is geen kaartsoort af te leiden die ze vangt. Controleer het recept.`);
        log.log(`  ⚠️  ${klaar.stap}: ${uit.ongedekt} bericht(en) uit het extra voorbeeld worden gemist en zijn niet af te leiden.`);
        continue;
      }
      const kand = {
        type: klaar.bron.type,
        url: klaar.bron.url,
        selectors: uit.selectors,
        ...(klaar.bron.paginering ? { paginering: klaar.bron.paginering } : {}),
        ...(klaar.bron.datumZonderJaar ? { datumZonderJaar: true } : {}),
        ...(klaar.bron.datumVanDetail ? { datumVanDetail: true } : {}),
      };
      const opnieuw = await testKandidaat(kand, { paginaLinks, ...refExtra, padKandidaten });
      if (opnieuw && opnieuw.oordeel.geslaagd) {
        klaar.bron = bouwEindBron(basis, opnieuw.kandidaat, opnieuw.oordeel, klaar.bron.soort, behoud);
        klaar.oordeel = opnieuw.oordeel;
        klaar.oordeel.waarschuwingen.push(
          `Het recept is uitgebreid met kaartsoorten uit het extra HTML-voorbeeld (${uit.toegevoegd.map((t) => `${t.selector}, ${t.aantal} keer`).join("; ")}): die staan nu misschien niet op de pagina, maar wel later.`
        );
        log.log(`  ✓ ${klaar.stap}: recept uitgebreid met ${uit.toegevoegd.map((t) => t.selector).join(", ")} en opnieuw bewezen.`);
      } else {
        klaar.oordeel.waarschuwingen.push(`Het extra HTML-voorbeeld toont kaartsoorten die het recept mist (${uit.toegevoegd.map((t) => t.selector).join(", ")}), maar het uitgebreide recept haalde de poort niet. Het oorspronkelijke recept is gebleven.`);
        log.log(`  ⚠️  ${klaar.stap}: het uitgebreide recept haalde de poort niet; het oorspronkelijke blijft.`);
      }
    }
  }

  const stappen = {
    feed: async () => {
      const feeds = feedKandidaten(url, $);
      log.log(`RSS/Atom-feeds proberen (${feeds.length} kandidaten)...`);
      // Veel sites geven op tien adressen dezelfde feed. Eén keer testen is genoeg: dat scheelt de meeste tijd van deze stap.
      const geprobeerd = new Set();
      let dubbel = 0;
      for (const feedUrl of feeds) {
        const tekst = await probeerTekst(feedUrl);
        if (require("../basis/antwoord").onderbreekFeedzoektocht(tekst)) {
          log.log("Wachtpagina op een feedadres. Geen volgende feedpaden geprobeerd.");
          break;
        }
        if (!tekst || !/<(rss|feed|rdf:RDF)[\s>]/i.test(tekst.slice(0, 2000))) continue;
        const inhoud = crypto.createHash("sha1").update(tekst.replace(/\s+/g, " ").slice(0, 4000)).digest("hex");
        if (geprobeerd.has(inhoud)) {
          dubbel++;
          continue;
        }
        geprobeerd.add(inhoud);
        log.log(`  Feed gevonden: ${feedUrl} (${tekst.length} tekens)`);
        const klaar = verwerk("feed", await testKandidaat({ type: "rss", url: feedUrl }, { paginaLinks, ...refExtra }), "publicatie");
        if (klaar) {
          if (dubbel) log.log(`  (${dubbel} andere adres(sen) gaven dezelfde feed en zijn niet opnieuw getest)`);
          return klaar;
        }
      }
      if (dubbel) log.log(`  (${dubbel} andere adres(sen) gaven dezelfde feed en zijn niet opnieuw getest)`);
      return null;
    },

    "wp-rest": async () => {
      log.log("WordPress REST API proberen...");
      const rest = await restKandidaten($, url);
      if (rest.length === 0) log.log("  (geen REST API gevonden)");
      for (const endpoint of rest) {
        const klaar = verwerk("wp-rest", await testKandidaat({ type: "wp-rest", url: endpoint }, { paginaLinks, ...refExtra }), "publicatie");
        if (klaar) return klaar;
      }
      return null;
    },

    "json-ld": async () => {
      log.log("JSON-LD (schema.org) proberen...");
      if ($('script[type="application/ld+json"]').length === 0) {
        log.log("  (geen JSON-LD in de pagina)");
        return null;
      }
      const resultaat = await testKandidaat({ type: "json-ld", url }, { paginaLinks, ...refExtra });
      if (resultaat.oordeel.codes?.includes("kalender-onvolledig")) onvolledig = resultaat.oordeel;
      return verwerk("json-ld", resultaat);
    },

    generiek: async () => {
      log.log("Generieke patronen proberen...");
      const generiek = probeerGeneriekePatronen($, { ...basis, url, ...(agendaVoorkeur ? { soort: "agenda" } : {}) });
      if (!generiek) {
        log.log("  (geen enkel generiek patroon leverde 3 bruikbare berichten)");
        return null;
      }
      log.log(`  Patroon "${generiek.selector}" vond ${generiek.berichten.length} bericht(en), nu testen met de echte scraper...`);
      // Het gevonden patroon wordt onthouden: de test draait zo net als de echte run (zonder opnieuw naar een feed te zoeken).
      return verwerk("generieke-lijst", await testKandidaat({ type: "generieke-lijst", url, berichtSelector: generiek.selector }, { ...refExtra, padKandidaten }));
    },

    // Recepten van bronnen die al in de repo staan: past er een op deze pagina, dan is dat een bewezen aanpak voor hetzelfde
    // thema of dezelfde software, zonder AI-verzoek. De poort test het op dezelfde manier als alle andere methodes.
    bibliotheek: async () => {
      log.log("Receptenbibliotheek: recepten van bestaande bronnen proberen op deze pagina...");
      let recepten = [];
      try {
        recepten = leesBibliotheek();
      } catch (fout) {
        log.log(`  (de bibliotheek is niet te lezen: ${fout.message})`);
        return null;
      }
      const passend = kiesPassendeRecepten($, recepten, { paginaUrl: url, max: 3 });
      log.log(`  ${recepten.length} bekend(e) recept(en), ${passend.length} passen op deze pagina.`);
      for (const r of passend) {
        log.log(`  Recept van bron ${r.bronId} proberen (${r.selectors.itemSelector})...`);
        const klaar = verwerk(`bibliotheek-${r.bronId}`, await testKandidaat({ type: "gemini-recept", url, selectors: r.selectors }, { ...refExtra, padKandidaten }));
        if (klaar) return klaar;
      }
      return null;
    },

    gemini: async () => {
      if (!analyse) {
        log.log("  (overgeslagen: de Gemini-analyse van stap 0 is mislukt)");
        return null;
      }
      const alWerkend = geslaagden.length > 0;
      log.log(alWerkend ? "Het recept van Gemini meten (poging 1; er werkt al een methode, dus geen verbeterpogingen)..." : "Het recept van Gemini testen (en zo nodig laten bijsturen)...");
      const uitkomst = await geminiPad({ $, url, paginaLinks, analyse, testKandidaat, verwerk, verslag, log, maxPogingen: alWerkend ? 1 : undefined });
      return uitkomst.klaar || null;
    },
  };

  // Alle methodes worden doorlopen, ook als een eerdere al werkt: de beste wordt aan het eind gekozen (kiesBeste).
  const volgorde = agendaVoorkeur ? ["json-ld", "generiek", "bibliotheek", "gemini", "feed", "wp-rest"] : ["feed", "wp-rest", "json-ld", "generiek", "bibliotheek", "gemini"];
  if (agendaVoorkeur) {
    log.log("\nDit lijkt een agenda: methodes die de datum van het evenement geven gaan voor; feed en REST (publicatiedatum) worden gemeten maar tellen minder.");
  }
  let onvolledig;
  let stapNummer = 0;
  for (const naamStap of volgorde) {
    stapNummer++;
    log.log(`\nStap ${stapNummer}/${volgorde.length}: ${naamStap}`);
    const tStap = Date.now();
    const klaar = await stappen[naamStap]();
    if (onvolledig) return { bron: null, oordeel: onvolledig, verslag, platform: platformInfo,
      fout: onvolledig.redenen.join(" "), uitgesteld: true };
    if (klaar) {
      geslaagden.push(klaar);
      log.log(`  → ${naamStap} levert een werkende methode op (${klaar.stap}). De overige methodes worden ook gemeten. [${seconden(tStap)}]`);
    } else {
      log.log(`  → ${naamStap}: geen werkende methode. [${seconden(tStap)}]`);
    }
  }
  // Alleen bij een leesbare maar nog lege JavaScript-pagina. Een weigering,
  // een werkende methode of een statische lijst is geen reden voor een browser.
  if (!geslaagden.length && directGelezen && !agendaVoorkeur && !extraFragmenten.length &&
      isLegeJavascriptLijst($, html) && !probeerGeneriekePatronen($, { ...basis, url }, { minimum: 1 })) {
    log.log("Geen werkende methode op de lege JavaScript-pagina. Chromium controleert de nieuwslijst.");
    try {
      const { metChromium } = require("../basis/chromium-ophalen");
      const dynamisch = await metChromium({ ...basis, url }, sessie => sessie.haalLijst());
      const pagina = cheerio.load(dynamisch.html);
      const links = verzamelPaginaLinks(pagina, url);
      const controle = await geminiAnalyse({ $: pagina, html: dynamisch.html, url, paginaLinks: links, apiKey, vraagGemini, verslag, log });
      if (!controle?.referentie?.length || controle.soort === "agenda") {
        throw new Error("Geen onafhankelijke referentielijst voor het gerenderde nieuws");
      }
      const kandidaat = { type: "generieke-lijst", url, berichtSelector: dynamisch.selector, ophaalroute: "chromium" };
      // Lees de lijst opnieuw met het op te slaan patroon, in een schone sessie.
      const oordeel = await testBron({ ...basis, ...kandidaat, ...behoud }, {
        siteUrl: url, verwacht: controle.referentie, totaalGezien: controle.totaalGezien,
        padKandidaten: controle.padKandidaten, paginaLinks: links,
      });
      const tekst = oordeel.statistieken?.tekst;
      if (oordeel.geslaagd && (!tekst?.steekproef || tekst.opgehaald !== tekst.steekproef || tekst.metTekst !== tekst.steekproef)) {
        oordeel.geslaagd = false;
        oordeel.redenen.push("Niet voor elk getest artikel is bruikbare detailtekst opgehaald.");
      }
      noteer(verslag, log, "chromium", kandidaat, oordeel);
      if (oordeel.geslaagd && !oordeel.twijfel) {
        geslaagden.push(maakKlaar("chromium", { kandidaat, oordeel }, "publicatie"));
        log.log("Chromium is bevestigd voor lijst en artikeltekst. De route wordt per bron bewaard.");
      }
    } catch (fout) {
      log.log("Chromium niet bewezen: " + fout.message);
      verslag.push({ stap: "chromium", kandidaat: "generieke-lijst", uitkomst: "afgekeurd", redenen: [fout.message], waarschuwingen: [], aantal: 0 });
    }
  }
  if (extraFragmenten.length && geslaagden.length) await verrijkMetExtra();
  log.log(`\nAlle methodes zijn gemeten: ${geslaagden.length} werkend${reserve ? ", 1 twijfelachtig" : ""}${tekstReserves.length ? `, ${tekstReserves.length} alleen op tekst afgekeurd` : ""}.`);
  return rondAf({ analyse, geminiSoort, agendaVoorkeur });
}

function maakRapport({ url, id, verslag, fout, keuze, platform }) {
  const regels = [`## Bron ${id}: wat er geprobeerd is`, "", `Pagina: ${url}`, ""];
  if (platform) regels.push(`Platform: ${platform.naam} (zekerheid ${Math.round(platform.zekerheid * 100)}%; ${platform.bewijs.join("; ")})`, "");
  if (fout) regels.push(`**Uitkomst:** ${fout}`, "");
  for (const v of verslag) {
    regels.push(`- **${v.uitkomst}** ${v.kandidaat}${v.aantal ? ` (${v.aantal} bericht(en)${v.tekst ? `, ${v.tekst}` : ""})` : ""}`);
    for (const r of v.redenen || []) regels.push(`  - ${r}`);
    if (v.codes && v.codes.length) regels.push(`  - codes: ${v.codes.join(", ")}`);
    for (const w of v.waarschuwingen || []) regels.push(`  - waarschuwing: ${w}`);
  }
  if (keuze && keuze.rangorde && keuze.rangorde.length) {
    regels.push("", "### Keuze tussen de werkende methodes", "");
    for (const k of keuze.rangorde) regels.push(`- ${k.gekozen ? "**gekozen** " : ""}${k.id} ${k.type} (${k.stap}): score ${k.score}/100, ${k.aantal} bericht(en)`);
    regels.push("", `Gekozen door: ${keuze.methode === "gemini" ? "Gemini als scheidsrechter" : keuze.methode === "enig" ? "enige werkende methode" : "de hoogste score"}. Reden: ${keuze.reden}`);
    if (keuze.afwijkend) regels.push("(Gemini week af van de hoogste score.)");
  }
  regels.push("");
  return regels.join("\n");
}

function schrijfStapSamenvatting(markdown) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    require("fs").appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  } catch {
    /* de samenvatting is een extraatje, nooit een reden om te falen */
  }
}

module.exports = { controleerArtikeltekst, ontdekBron, maakRapport, restKandidaten, rangschikRestTypes, paginaTypeHints, isNegeerType, MAX_KANDIDATEN_REST, DATUM_REPARATIE_TYPES, agendaAchtig, verzamelPaginaLinks, soortVarianten, schrijfStapSamenvatting, bepaalSoort, isDirecteFeed, GEMINI_VERPLICHT_MELDING };
