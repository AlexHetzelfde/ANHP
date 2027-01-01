"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { magOpnieuw, wachttijd } = require("../bronstatus/herstelbeleid");
const { bepaalActies, kandidatenOpnieuw } = require("../bronstatus/melding");
process.env.HERSTEL_DROOG = "true";

const nu = Date.parse("2027-01-02T10:00:00Z");
const kapot = {
  id: "proef-uitgever", status: "stuk", type: "rss", gevonden: 0,
  sinds: "2027-01-01T10:00:00Z", laatsteScrape: new Date(nu).toISOString(),
  laatsteSucces: "2026-12-31T23:00:00Z", opeenvolgendFout: 3,
  kan: { verwijderen: true, herstellen: true }, reden: { categorie: "rss-xml" },
};

test("opnieuw toevoegen telt uren met dezelfde storing en vereist een nieuwe meting", () => {
  assert.equal(wachttijd(""), 24);
  assert.equal(wachttijd("fout"), 24);
  assert.equal(wachttijd("0"), 0);
  assert.equal(magOpnieuw(kapot, nu, 24), true);
  assert.equal(magOpnieuw(kapot, nu, 25), false);
  assert.equal(magOpnieuw(kapot, nu, 0), false);
  for (const wijziging of [
    { laatsteScrape: new Date(nu - 1).toISOString() }, { laatsteSucces: kapot.sinds },
    { gevonden: 1 }, { gezien: 2 }, { status: "letop" }, { sinds: null }, { opeenvolgendFout: 1 },
    { kan: { herstellen: true, verwijderen: false } }, { type: "ibabs-kalender" },
    { diagnostiek: { uitkomst: "lijst-gefilterd" } }, { diagnostiek: { ruweBerichten: 5 } },
  ]) assert.equal(magOpnieuw({ ...kapot, ...wijziging }, nu, 24), false, JSON.stringify(wijziging));
  for (const categorie of ["feed-leeg", "wachtpagina", "vaste-blokkade", "cloudfront-geweigerd", "timeout", "weekrooster"]) {
    assert.equal(magOpnieuw({ ...kapot, reden: { categorie } }, nu, 24), false);
  }
  assert.equal(magOpnieuw(kapot, nu + 86400001, 24), false);
});

test("een open melding blokkeert geen herbouw, een voorstel of recente poging wel", () => {
  const view = { bronnen: { [kapot.id]: kapot } };
  const opties = { view, opnieuw: kandidatenOpnieuw(view, nu), uur: 15,
    openIssues: [{ title: "Bron kapot: " + kapot.id, number: 12 }] };
  assert.deepEqual(bepaalActies(opties), { aanmaken: [], sluiten: [], herstel: [kapot.id] });
  for (const veld of ["openHerstelPrs", "recent"]) {
    assert.deepEqual(bepaalActies({ ...opties, [veld]: new Set([kapot.id]) }).herstel, []);
  }
  assert.equal(kandidatenOpnieuw({ bronnen: { a: kapot, b: { ...kapot, id: "andere" } } }, nu).size, 0);
});

test("verwijderen en toevoegen werken geïsoleerd, met volledige artikelen en een onveranderd origineel", async t => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "proef-bron-"));
  t.after(() => fs.rmSync(map, { recursive: true, force: true }));
  process.env.NHANP_GEMEENTEN_DIR = path.join(map, "gemeenten");
  process.env.NHANP_DEKKING_BESTAND = path.join(map, "gemeenten.json");
  fs.cpSync(path.resolve(__dirname, "../../gemeenten"), process.env.NHANP_GEMEENTEN_DIR, { recursive: true });
  const g = require("../basis/gemeenten");
  const { herstelEen, invoerOpnieuw, behoudInstellingen, zelfdeMethode } = require("../gereedschap/herstel-bronnen");
  const { opnieuwToevoegen } = require("../gereedschap/opnieuw-toevoegen");
  const tekst = "De gemeente opent volgende week een nieuwe brug voor voetgangers en fietsers. ".repeat(9);
  let onvolledig = false;
  const server = http.createServer((req, res) => {
    if (req.url === "/oude-feed") return res.end("<rss><channel><title>oude feed</fout></channel></rss>");
    if (req.url === "/overzicht") {
      res.setHeader("Content-Type", "application/rss+xml");
      return res.end('<rss version="2.0"><channel><title>Proef</title>' + Array.from({ length: 5 }, (_, i) =>
        `<item><title>Nieuwe brug in wijk ${i} geopend</title><link>${basis}/artikel/${i}</link><pubDate>${new Date(Date.now() - 86400000 * i - 600000).toUTCString()}</pubDate><description>${onvolledig ? "Korte intro" : tekst}</description></item>`
      ).join("") + "</channel></rss>");
    }
    res.end(onvolledig ? "<html>Geen tekst</html>" : `<article><p>${tekst}</p></article>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const basis = "http://127.0.0.1:" + server.address().port;
  const bron = { naam: "Proef", categorie: "lokaal", type: "rss", url: basis + "/oude-feed",
    ontdekUrl: basis + "/overzicht", detailSelector: ".verouderd", alleenAgenda: true, rustig: true };
  assert.ok(zelfdeMethode(bron, { _opmerking: "Herontdekt", ...bron }));
  assert.ok(!zelfdeMethode(bron, { ...bron, detailSelector: "article" }));
  assert.equal(invoerOpnieuw({ ...bron, ontdekUrl: undefined }).url, bron.url);
  const id = kapot.id;
  const record = { id, lijst: "signalering", volgorde: 123450, dekking: "zaanstad", scraper: bron,
    profiel: { rubriek: "ALG", herkomst: "signaal", prio: 3, herschrijf: false } };
  g.schrijfBron("zaanstad", record);
  g.schrijfMenu();
  const origineel = () => [g.zoekBron(id).pad, g.DEKKING_BESTAND].map(p => fs.readFileSync(p, "utf8"));
  const voor = origineel();
  const { url, voorbeeld } = invoerOpnieuw(bron, { laatsteBericht: { url: "https://andere.invalid/artikel" } });
  assert.equal(url, bron.ontdekUrl);
  assert.equal(voorbeeld, undefined);
  const beschermd = g.alleRecords().find(x => x.record.rollen?.length && x.record.profiel);
  assert.ok((await opnieuwToevoegen(beschermd.record.id, url)).fout);
  const uit = await opnieuwToevoegen(id, url);
  assert.equal(uit.bron?.id, id, uit.fout);
  assert.equal(uit.bron.url, url);
  assert.equal(uit.bron.detailSelector, undefined);
  assert.equal(uit.bron.alleenAgenda, true);
  behoudInstellingen(bron, uit.bron);
  assert.equal(uit.bron.rustig, true);
  assert.deepEqual(origineel(), voor);
  const meting = { ...kapot, url: bron.url, sinds: new Date(Date.now()-90000000).toISOString(), laatsteSucces: null,
    laatsteScrape: new Date().toISOString() };
  const herstel = status => herstelEen({ id, ...bron }, { [id]: status }, { soort: "leeg", aantal: 3 }, "automatisch");
  assert.equal((await herstel({ ...meting, status: "gezond" })).uitkomst, "overgeslagen");
  const voorstel = await herstel(meting);
  assert.equal(voorstel.uitkomst, "pull request", voorstel.detail);
  onvolledig = true;
  const geweigerd = await opnieuwToevoegen(id, url);
  assert.ok(!geweigerd.bron, "geen voorstel met alleen een intro");
  assert.deepEqual(origineel(), voor);
});
