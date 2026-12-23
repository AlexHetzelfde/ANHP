"use strict";

// End-to-end controle van de gegevens die "Bron toevoegen" moet bewaren:
// de vaste RSS-URL en de bewezen transportroute moeten de dagelijkse scraper bereiken.
// De dagelijkse scraper mag bij een kapotte RSS-URL niet zelf een andere feed gaan zoeken.

const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NHANP_HERHAAL_PAUZE_MS = "0";

const hulp = require("../basis/hulpmiddelen");
const { scraperVoorType } = require("../scrapers/scraper-register");
const { bronNaarTekst } = require("../gereedschap/bronnen-schrijver");

const HOST = "archief-zaanstad-route.test";
const FEED_URL = `https://${HOST}/nieuws?format=feed&type=rss`;
const LIJST_URL = `https://${HOST}/nieuws`;
const ANHP_UA = "ANHP/1.0";

function antwoord(status, body = "", headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => body,
  };
}

function rss(aantal = 9) {
  const items = Array.from({ length: aantal }, (_, i) => {
    const datum = new Date(Date.now() - i * 60 * 60_000).toUTCString();
    return `<item>
      <title>Archiefbericht ${i + 1} over een ontwikkeling in Zaanstad</title>
      <link>https://${HOST}/nieuws/bericht-${i + 1}</link>
      <pubDate>${datum}</pubDate>
      <description>Een inhoudelijke samenvatting van het gemeentelijke archiefbericht.</description>
    </item>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel><title>Archief Zaanstad</title>
    <link>${LIJST_URL}</link>${items}</channel></rss>`;
}

function bronConfig() {
  return {
    id: "archief-zaanstad-nieuws",
    naam: "Archief Zaanstad",
    categorie: "lokaal",
    type: "rss",
    url: FEED_URL,
    ontdekUrl: LIJST_URL,
    ophaalroute: "anhp-user-agent",
  };
}

test("de opgeslagen RSS-URL en ophaalroute komen ongewijzigd in de dagelijkse scraper terecht", async () => {
  const vorigeFetch = global.fetch;
  const verzoeken = [];
  hulp.wisHostRoutes();

  // De configserialisatie moet de route bewaren; scraper-register moet hem daarna toepassen.
  const tekst = bronNaarTekst(bronConfig());
  assert.match(tekst, /url: "https:\/\/archief-zaanstad-route\.test\/nieuws\?format=feed&type=rss"/);
  assert.match(tekst, /ontdekUrl: "https:\/\/archief-zaanstad-route\.test\/nieuws"/);
  assert.match(tekst, /ophaalroute: "anhp-user-agent"/);

  global.fetch = async (input, opties = {}) => {
    const url = String(input);
    const headers = opties.headers || {};
    const userAgent = headers["User-Agent"] || headers["user-agent"] || null;
    verzoeken.push({ url, userAgent });

    if (url !== FEED_URL) return antwoord(404, "Niet gevonden");
    if (userAgent !== ANHP_UA) return antwoord(403, "Anubis: menselijke controle vereist", { server: "nginx" });
    return antwoord(200, rss(), { "content-type": "application/rss+xml; charset=utf-8" });
  };

  try {
    const scraper = scraperVoorType("rss");
    const berichten = await scraper(bronConfig());

    assert.equal(berichten.length, 9, "de vaste RSS-feed levert de negen testberichten");
    assert.deepEqual(verzoeken, [{ url: FEED_URL, userAgent: ANHP_UA }], "de geregistreerde scraper gebruikt direct de opgeslagen route en het vaste feedadres");
    assert.equal(hulp.gelukteRoute(HOST), "anhp-user-agent");
  } finally {
    global.fetch = vorigeFetch;
    hulp.wisHostRoutes();
  }
});

test("een verdwenen vast RSS-endpoint wordt niet vervangen door een andere feed of lijstpagina", async () => {
  const vorigeFetch = global.fetch;
  const verzoeken = [];
  hulp.wisHostRoutes();

  global.fetch = async (input, opties = {}) => {
    verzoeken.push({
      url: String(input),
      userAgent: (opties.headers || {})["User-Agent"] || null,
    });
    return antwoord(404, "Niet gevonden");
  };

  try {
    const scraper = scraperVoorType("rss");
    await assert.rejects(() => scraper(bronConfig()), /HTTP 404/);

    assert.ok(verzoeken.length >= 1, "de scraper heeft het vaste endpoint geprobeerd");
    assert.ok(verzoeken.every((v) => v.url === FEED_URL), "alle verzoeken blijven bij het vastgelegde endpoint");
    assert.ok(!verzoeken.some((v) => /feed\/|rss\.xml|atom|format=feed/.test(v.url) && v.url !== FEED_URL));
    assert.ok(!verzoeken.some((v) => v.url === LIJST_URL), "de dagelijkse run valt niet terug op de oorspronkelijke overzichtspagina");
  } finally {
    global.fetch = vorigeFetch;
    hulp.wisHostRoutes();
  }
});
