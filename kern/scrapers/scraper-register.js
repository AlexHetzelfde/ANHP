// scrapers/scraper-register.js
//
// Eén plek waar "bron.type" gekoppeld wordt aan de bijbehorende scraper-
// functie. Zowel index.js (de dagelijkse run), voeg-bron-toe.js (bij het
// toevoegen van een nieuwe bron) als valideer-bronnen.js (de check vóór elke
// commit) importeren dit bestand — nooit hun eigen kopie van deze lijst.
//
// Dit bestaat specifiek om de "onbekend brontype"-bug te voorkomen die op
// 2026-09-21 zaanstad-hoorzittingen een hele nacht liet overslaan: het
// scraper-type "gemini-recept" bestond wel in de bronbestanden, maar niet in de
// (toen nog losse, alleen-in-index.js-levende) dispatch-tabel. Met één
// gedeeld register kan dat gat structureel niet meer ontstaan — er is nu nog
// maar één plaats om een nieuw scraper-type te registreren, en alles wat een
// type moet kennen leest van hier.
//
// Nieuw scraper-type toevoegen? Voeg het hier toe, op deze ene plek — niet
// los in index.js of voeg-bron-toe.js.

const { scrapeWordpress } = require("./wordpress-html");
const { scrapeIbabs } = require("./ibabs");
const { scrapeIbabsKalender } = require("./ibabs-kalender");
const { scrapeIbabsDashboard } = require("./ibabs-dashboard");
const { scrapeRss } = require("./rss");
const { scrapeGeneriekeLijst } = require("./generieke-lijst");
const { scrapeNieuwsSitemap } = require("./nieuws-sitemap");
const { scrapeGeminiRecept } = require("./gemini-recept");
const { scrapeWpRest } = require("./wp-rest");
const { scrapeJsonLd } = require("./json-ld");
const { scrapeJsonApi } = require("./json-api");
const { scrapeMoties } = require("./moties");
const { scrapeSchriftelijkeVragen } = require("./schriftelijke-vragen");
const { scrapeCamera } = require("./camera");
const { scrapeTed } = require("./ted");
const { scrapeTenderned } = require("./tenderned");
const { scrapeStroomstoringen } = require("./stroomstoringen");
const { schoonBericht } = require("../basis/tekstschoon");
const { zetHostRoute } = require("../basis/hulpmiddelen");

const SCRAPER_PER_TYPE = {
  "wordpress-html": scrapeWordpress,
  ibabs: scrapeIbabs,
  "ibabs-kalender": scrapeIbabsKalender, // vergader- en bijeenkomstenkalender van een iBabs-publieksportaal
  "ibabs-dashboard": scrapeIbabsDashboard, // blok "Overzichten" op de startpagina van een iBabs-portaal
  rss: scrapeRss,
  "generieke-lijst": scrapeGeneriekeLijst,
  "nieuws-sitemap": scrapeNieuwsSitemap, // XML-sitemap met alleen recente artikelpagina's
  "gemini-recept": scrapeGeminiRecept,
  "wp-rest": scrapeWpRest, // WordPress REST API, ook voor eigen berichttypes (bv. een agenda)
  "json-ld": scrapeJsonLd, // schema.org-gegevens (Event/Article) uit de pagina zelf
  "json-api": scrapeJsonApi, // los JSON-endpoint, met veldkoppeling in bron.json
  camera: scrapeCamera, // cameratoezicht uit officielebekendmakingen.nl, met reeksen (alleen NH-ANP)
  ted: scrapeTed, // aanbestedingen van de gemeente uit TED, de Europese databank (alleen NH-ANP)
  tenderned: scrapeTenderned, // aanbestedingen uit TenderNed, ook nationaal en onder de drempel (alleen NH-ANP)
  stroomstoringen: scrapeStroomstoringen, // actuele stroomstoringen van Stroomstoringkaart, gefilterd op de plaatsen van bron.plaatsen (alleen NH-ANP)
  moties: scrapeMoties, // moties met stemming en strekking uit het iBabs-rapport "Moties en amendementen" (alleen NH-ANP)
  "schriftelijke-vragen": scrapeSchriftelijkeVragen, // schriftelijke vragen en hun beantwoording uit het iBabs-rapport (alleen NH-ANP)
  // Sentinel voor interne Rechtspraak-API-profielen. De bron wordt bewust niet via
  // de generieke scraper uitgevoerd; nh-anp.js sluit categorie "landelijk" uit.
  "rechtspraak-api": async () => [],
};

// Elke scraper loopt hier door dezelfde voorzieningen, zodat ze voor élke bron gelden en niet per scraper
// of per site apart gebouwd hoeven te worden:
//  1. De ophaalroute die bij het toevoegen is vastgelegd (browser-headers, relay of firefox) wordt voor de host
//     van de bron gezet. Eventuele extra artikelhosts worden eveneens vastgezet.
//  2. Wat een scraper oplevert wordt van onzichtbare tekens ontdaan (zachte afbreektekens, zero-width tekens,
//     harde spaties) in titel en samenvatting.
const verpakteScrapers = new Map();

function pasOphaalrouteToe(bron) {
  if (!bron || typeof bron.ophaalroute !== "string" || !bron.ophaalroute || !bron.url) return;
  try {
    const hosts = [new URL(bron.url).hostname, ...(Array.isArray(bron.ophaalrouteDomeinen) ? bron.ophaalrouteDomeinen : [])];
    for (const host of new Set(hosts)) zetHostRoute(host, bron.ophaalroute, bron.browser || null);
  } catch {
    // Een url die niet te lezen is, valt verderop in de scraper zelf op.
  }
}

function metNaschoon(scraper) {
  if (typeof scraper !== "function") return scraper;
  if (verpakteScrapers.has(scraper)) return verpakteScrapers.get(scraper);
  const verpakt = async function (bron, ...rest) {
    let uit;
    if (bron?.ophaalroute === "chromium") {
      if (bron.type !== "generieke-lijst") throw new Error("Chromium vereist een generieke lijst");
      const { metChromium } = require("../basis/chromium-ophalen");
      uit = await metChromium(bron, sessie => sessie.haalBerichten());
      console.log(`[${bron.id}] Chromium las ${uit.length} berichten.`);
    } else {
      pasOphaalrouteToe(bron);
      uit = await scraper(bron, ...rest);
    }
    if (Array.isArray(uit)) for (const bericht of uit) schoonBericht(bericht);
    return uit;
  };
  verpakteScrapers.set(scraper, verpakt);
  return verpakt;
}

/** Geeft de scraper-functie voor een type, of undefined als die niet bestaat. */
function scraperVoorType(type) {
  return metNaschoon(SCRAPER_PER_TYPE[type]);
}

/** Geeft alle geldige/geregistreerde brontypes, voor foutmeldingen en validatie. */
function geldigeTypes() {
  return Object.keys(SCRAPER_PER_TYPE);
}

module.exports = { SCRAPER_PER_TYPE, scraperVoorType, geldigeTypes, pasOphaalrouteToe };
