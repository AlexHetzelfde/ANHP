// Bron herstellen gebruikt dezelfde ontdekking als Bron toevoegen. Deze test draait de herstelstap droog:
// er wordt dus geen branch of pull request aangemaakt.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.HERSTEL_DROOG = "true";
process.env.NHANP_HERHAAL_PAUZE_MS = "0";
const { herstelEen } = require("../gereedschap/herstel-bronnen");
const hulp = require("../basis/hulpmiddelen");

function antwoord(status, body = "", headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), text: async () => body };
}
const basis = "https://reparatie-useragent.test";
const tekst = "De website publiceert een uitgebreid lokaal nieuwsbericht over een ontwikkeling in de gemeente. ".repeat(6);
const feed = `<?xml version="1.0"?><rss version="2.0"><channel><title>Testbron</title><link>${basis}/</link>${Array.from({ length: 10 }, (_, i) => {
  const datum = new Date(Date.now() - i * 3 * 60 * 60_000).toUTCString();
  return `<item><title>Nieuwsbericht ${i + 1} over de gemeente</title><link>${basis}/artikel/${i + 1}</link><pubDate>${datum}</pubDate><description>${tekst}</description></item>`;
}).join("")}</channel></rss>`;
const artikel = `<html><body><article><h1>Nieuwsbericht over de gemeente</h1><p>${tekst}</p></article></body></html>`;

test("Bron herstellen herkent dezelfde User-Agent-blokkade en legt ANHP/1.0 vast", async () => {
  const oudeFetch = global.fetch;
  const oudeLog = console.log;
  const oudeWarn = console.warn;
  const verzoeken = [];
  const logregels = [];
  global.fetch = async (input, opties = {}) => {
    const url = String(input);
    const headers = opties.headers || {};
    const userAgent = headers["User-Agent"] || headers["user-agent"];
    verzoeken.push({ url, userAgent });
    if (userAgent !== "ANHP/1.0") return antwoord(403, "Forbidden", { server: "test-webserver" });
    if (url === basis + "/") return antwoord(200, feed, { "content-type": "application/rss+xml" });
    if (/\/artikel\/\d+$/.test(url)) return antwoord(200, artikel, { "content-type": "text/html" });
    return antwoord(404, "Niet gevonden");
  };
  console.log = (...args) => logregels.push(args.join(" "));
  console.warn = (...args) => logregels.push(args.join(" "));
  try {
    const uit = await herstelEen(
      { id: "reparatie-useragent-test", naam: "Testbron", categorie: "lokaal", type: "rss", url: basis + "/feed/" },
      {},
      { soort: "handmatig", aantal: 0 }
    );
    assert.equal(uit.uitkomst, "pull request");
    assert.ok(verzoeken.some((v) => v.userAgent === "ANHP/1.0"), "herstellen moet de generieke User-Agent-fallback proberen");
    assert.match(logregels.join("\n"), /anhp-user-agent/, "de voorgestelde bronconfiguratie moet de bewezen route bevatten");
  } finally {
    global.fetch = oudeFetch;
    console.log = oudeLog;
    console.warn = oudeWarn;
    hulp.wisHostRoutes();
  }
});

test("een opgeslagen ANHP/1.0-route wordt bij volgende verzoeken hergebruikt", async () => {
  const oudeFetch = global.fetch;
  const host = "opgeslagen-useragent.test";
  const url = "https://" + host + "/nieuws/";
  const gezien = [];
  global.fetch = async (input, opties = {}) => {
    gezien.push((opties.headers || {})["User-Agent"] || (opties.headers || {})["user-agent"]);
    return antwoord(200, "<html><body>ok</body></html>");
  };
  try {
    hulp.wisHostRoutes();
    hulp.zetHostRoute(host, "anhp-user-agent");
    const html = await hulp.haalOp(url, 1, { headers: { "User-Agent": "Niet-de-juiste-agent" }, stil: true });
    assert.match(html, /ok/);
    assert.deepEqual(gezien, ["ANHP/1.0"], "de opgeslagen route moet ook aangepaste User-Agent-koppen overschrijven");
    assert.equal(hulp.gelukteRoute(host), "anhp-user-agent");
  } finally {
    global.fetch = oudeFetch;
    hulp.wisHostRoutes();
  }
});
