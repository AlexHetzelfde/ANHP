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
const bronrecord = require("../../gemeenten/zaanstad/bronnen/archief-zaanstad-nieuws.json");

const HOST = "archief.zaanstad.nl";
const FEED_URL = bronrecord.scraper.url;
const LIJST_URL = bronrecord.scraper.ontdekUrl;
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
  return { id: bronrecord.id, ...bronrecord.scraper };
  // De route wordt getest zonder de kandidaatbron als productiebewezen te bestempelen.
  // (De bestaande onbevestigd-vlag moet juist behouden blijven.)
}

test("de opgeslagen RSS-URL en ophaalroute komen ongewijzigd in de dagelijkse scraper terecht", async () => {
  const vorigeFetch = global.fetch;
  const verzoeken = [];
  const oudeLog = console.log;
  const logregels = [];
  console.log = (...args) => logregels.push(args.join(" "));
  hulp.wisHostRoutes();

  // De configserialisatie moet de route bewaren; scraper-register moet hem daarna toepassen.
  const config = bronConfig();
  assert.equal(config.onbevestigd, true, "de onderzoeksconfig blijft expliciet onbevestigd");
  const tekst = bronNaarTekst(config);
  assert.ok(tekst.includes(`url: "${FEED_URL}"`));
  assert.ok(tekst.includes(`ontdekUrl: "${LIJST_URL}"`));
  assert.ok(tekst.includes(`ophaalroute: "anhp-user-agent"`));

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
    assert.ok(logregels.some((regel) => regel.includes("In bronbestand vastgelegde ANHP/1.0-route daadwerkelijk gebruikt.")), logregels.join("\n"));
    assert.ok(!logregels.some((regel) => regel.includes("niet permanent opgeslagen")));
  } finally {
    global.fetch = vorigeFetch;
    console.log = oudeLog;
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

test("een tijdens dezelfde run gevonden ANHP-route wordt niet als permanent opgeslagen gelogd", async () => {
  const vorigeFetch = global.fetch;
  const oudeLog = console.log;
  const logregels = [];
  let verzoeken = 0;
  const host = "tijdelijk-route.test";
  const url = `https://${host}/nieuws`;
  global.fetch = async (_input, opties = {}) => {
    verzoeken++;
    const headers = opties.headers || {};
    const ua = headers["User-Agent"] || headers["user-agent"] || "";
    if (ua === ANHP_UA) return antwoord(200, "<html><title>ok</title></html>");
    return antwoord(403, "Anubis: menselijke controle vereist");
  };
  console.log = (...args) => logregels.push(args.join(" "));
  hulp.wisHostRoutes();

  try {
    await hulp.haalOp(url, 1);
    await hulp.haalOp(url, 1);

    assert.ok(verzoeken >= 3, "eerste verzoek probeert direct en alternatieve routes; tweede hergebruikt de route");
    assert.ok(logregels.some((regel) => regel.includes("In deze run bewezen ANHP/1.0-route hergebruikt; niet permanent opgeslagen.")), logregels.join("\n"));
    assert.ok(!logregels.some((regel) => regel.includes("In bronbestand vastgelegde ANHP/1.0-route")));
    assert.equal(hulp.gelukteRoute(host), "anhp-user-agent");
  } finally {
    global.fetch = vorigeFetch;
    console.log = oudeLog;
    hulp.wisHostRoutes();
  }
});
