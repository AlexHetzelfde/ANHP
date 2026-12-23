"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
process.env.NHANP_HERHAAL_PAUZE_MS = "0";

const hulp = require("../basis/hulpmiddelen");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");

const anubisHtml =
  '<!doctype html><html lang="nl"><head>' +
  '<title>Checking if you&#39;re human... Please wait.</title>' +
  '<link rel="stylesheet" href="/.within.website/x/xess/xess.min.css?cachebuster=v1.28.2">' +
  '</head><body></body></html>';

function antwoord(status, body = "", headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => body,
  };
}

test("Bron toevoegen rapporteert het exacte Joomla-feedendpoint en de mislukte ophaalroutes", async () => {
  const oudeFetch = global.fetch;
  const verzoeken = [];
  const regels = [];
  const verslagLog = { log: (...args) => regels.push(args.join(" ")) };

  global.fetch = async (input, opties = {}) => {
    const url = new URL(String(input));
    const userAgent = (opties.headers || {})["User-Agent"] || null;
    verzoeken.push({ url: url.toString(), userAgent });
    return antwoord(403, anubisHtml, {
      server: "nginx",
      "content-type": "text/html; charset=utf-8",
    });
  };

  hulp.wisHostRoutes();
  try {
    const uit = await ontdekBron({
      url: "https://joomla-dicht.test/nieuws",
      id: "joomla-dicht-nieuws",
      naam: "Testarchief",
      categorie: "lokaal",
      soort: "nieuws",
      vraagGemini: async () => "{}",
      log: verslagLog,
    });

    assert.equal(uit.onbewezen, true);
    const feedUrl = "https://joomla-dicht.test/nieuws?format=feed&type=rss";
    assert.ok(
      verzoeken.some((v) => v.url === feedUrl),
      "de exacte Joomla-RSS-URL moet zijn onderzocht"
    );

    const feedFout = regels.find((r) => r.includes("Feed-kandidaat niet bereikbaar: " + feedUrl));
    assert.ok(feedFout, "de log moet het falende endpoint expliciet noemen");
    assert.match(feedFout, /HTTP 403/);
    assert.match(feedFout, /blokkade: blokkade-anubis-uitdaging/);
    assert.match(feedFout, /routes: direct → browser-headers → anhp-user-agent/);

    const registratie = uit.verslag.find(
      (v) => v.stap === "feed-zonder-pagina-ophaal" && v.kandidaat === "rss " + feedUrl
    );
    assert.ok(registratie, "de feedfout hoort ook in het gestructureerde verslag");
    assert.equal(registratie.uitkomst, "onbereikbaar");
    assert.ok(registratie.codes.includes("blokkade-anubis-uitdaging"));
  } finally {
    global.fetch = oudeFetch;
    hulp.wisHostRoutes();
  }
});
