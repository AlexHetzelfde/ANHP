// De hele NH-ANP-run met een bron zonder datums: de gezien-lijst wordt bijgehouden in gezien.json, een dag zonder
// nieuws telt niet als "bron stuk", en alleen een nieuw bericht komt in de nieuwsdienst (met de datum van de run).
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("node:http");

// Een eigen kopie van de gemeenten-map met één extra bron, vóór het laden van nh-anp.js.
const REPO = path.join(__dirname, "..", "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zonder-datum-run-"));
fs.cpSync(path.join(REPO, "gemeenten"), path.join(dir, "gemeenten"), { recursive: true });
fs.copyFileSync(path.join(REPO, "gemeenten.json"), path.join(dir, "gemeenten.json"));
process.env.NHANP_GEMEENTEN_DIR = path.join(dir, "gemeenten");
process.env.NHANP_DEKKING_BESTAND = path.join(dir, "gemeenten.json");

const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap();

let nrs = [3, 2, 1];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname !== "/nieuws") {
    res.writeHead(404);
    return res.end("niet gevonden");
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    `<html><body><main>${nrs
      .map((n) => `<article><h2><a href="/nieuws/bericht-${n}">Gemeente neemt besluit nummer ${n} over de wijk</a></h2><p>Korte intro bij bericht ${n}.</p></article>`)
      .join("")}</main></body></html>`
  );
});

const ID = "zonder-datum-test";

test.before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/nieuws`;
  fs.writeFileSync(
    path.join(dir, "gemeenten", "zaanstad", "bronnen", `${ID}.json`),
    JSON.stringify({
      id: ID,
      lijst: "nieuws",
      volgorde: 99990,
      dekking: "zaanstad",
      profiel: { rubriek: "WON", herkomst: "officieel", prio: 3, herschrijf: false },
      scraper: { naam: ID, categorie: "lokaal", type: "generieke-lijst", url, berichtSelector: "article", geenTekstOphalen: true, datumModus: "eerste-gezien" },
    })
  );
});
test.after(() => new Promise((r) => server.close(r)));

test("de run houdt de gezien-lijst bij, telt een dag zonder nieuws niet als stuk, en levert alleen nieuwe berichten", async () => {
  const z = require("../nh-anp");
  const gedeeld = require("../basis/gedeeld");
  const scrape = (lijst, opties) => gedeeld.scrapeAlleBronnen(lijst.filter((b) => b.id === ID), opties);
  const geenTekst = async () => {};
  const env = { NHANP_ALLES: "1" };
  const nu = new Date();

  // Eerste run: alleen onthouden.
  await z.draai({ nu, apiKey: null, env, scrape, haalTekst: geenTekst });
  let gezien = leesData(map, "gezien.json");
  assert.equal(gezien.bronnen[ID].urls.length, 3);
  let status = leesData(map, "status.json").bronnen[ID];
  assert.equal(status.gevonden, 0);
  assert.equal(status.meldtLijst, true, "de lijst wordt gemeld: een dag zonder nieuws is geen storing");
  assert.equal(status.gezien, 3);
  assert.equal(status.opeenvolgendZonderLijst, 0);

  // Tweede run, een nieuw bericht bovenaan.
  nrs = [4, 3, 2, 1];
  const later = new Date(nu.getTime() + 3600e3);
  await z.draai({ nu: later, apiKey: null, env, scrape, haalTekst: geenTekst });
  gezien = leesData(map, "gezien.json");
  assert.equal(gezien.bronnen[ID].urls.length, 4);
  assert.match(gezien.bronnen[ID].laatsteTitel, /nummer 4/);
  status = leesData(map, "status.json").bronnen[ID];
  assert.equal(status.gevonden, 1);
  assert.equal(status.gezien, 4);
  const berichten = JSON.stringify(leesData(map, "berichten.json"));
  assert.match(berichten, /bericht-4/, "het nieuwe bericht staat in de nieuwsdienst");
  assert.doesNotMatch(berichten, /bericht-3/, "wat er al stond, is niet als nieuw binnengekomen");

  // Derde run, niets nieuws: de bron blijft gezond.
  await z.draai({ nu: new Date(nu.getTime() + 2 * 3600e3), apiKey: null, env, scrape, haalTekst: geenTekst });
  status = leesData(map, "status.json").bronnen[ID];
  assert.equal(status.gevonden, 0);
  assert.equal(status.gezien, 4);
  assert.equal(status.opeenvolgendZonderLijst, 0);
});
