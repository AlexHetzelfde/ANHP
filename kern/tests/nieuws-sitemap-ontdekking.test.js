"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { scraperVoorType } = require("../scrapers/scraper-register");
const { testBron } = require("../gereedschap/bron-poort");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");
const { meldtLijst, neemGelezen } = require("../basis/leesverslag");
const { beoordeelBron } = require("../bronstatus/beoordeel");
const { wisHostRoutes } = require("../basis/hulpmiddelen");
const site = "https://uitgever.example";
const bron = { id: "voorbeeld", type: "nieuws-sitemap", url: site + "/sitemaps/index", naam: "Voorbeeld" };
const oud = "2021-11-13T12:00:00Z";
const nu = new Date().toISOString();
const tekst = "De gemeenteraad besprak de plannen voor de school en de kosten van de verbouwing. ".repeat(5);
const log = { log() {}, warn() {}, error() {} };

function website(t, opties = {}) {
  wisHostRoutes();
  const urls = [];
  const pad = opties.pad || "nieuws";
  const lijst = opties.lijst || ["school", "begroting", "woningen"];
  const deel = (naam, datum) => "<sitemap><loc>" + site + "/" + naam + "</loc><lastmod>" + datum + "</lastmod></sitemap>";
  t.mock.method(global, "fetch", async adres => {
    const p = new URL(adres).pathname;
    urls.push(p);
    if (p === "/robots.txt") return new Response("Sitemap: " + bron.url);
    if (p === "/nieuws") return new Response(lijst.map(k => '<a href="/nieuws/' + k + '">Nieuws over ' + k + '</a>').join(""));
    if (p === "/sitemaps/index") return new Response("<sitemapindex>" + deel("persons-sitemap.xml", nu) +
      deel("news-sitemap.xml", oud) + deel("news-sitemap4.xml", opties.datum || oud) + "</sitemapindex>");
    if (p === "/news-sitemap4.xml") return new Response(opties.xml || "<urlset>" + lijst.map(k =>
      "<url><loc>" + site + "/" + pad + "/" + k + "</loc><lastmod>" + (opties.datum || oud) + "</lastmod></url>").join("") + "</urlset>");
    if (p.startsWith("/nieuws/")) return new Response("<main><h1>De stand van zaken over " + p.split("/").pop() +
      "</h1><div>" + (opties.datumOpPagina || "") + "</div><p>" + (opties.kort ? "kort" : tekst) + "</p></main>");
    return new Response("onbekend", { status: 404 });
  });
  return urls;
}

test("stille nieuwslijst telt voor gezondheid, geen archiefartikel in het dagvenster", async t => {
  const urls = website(t);
  assert.deepEqual(await scraperVoorType(bron.type)(bron), []);
  assert.deepEqual(urls, ["/sitemaps/index", "/news-sitemap4.xml"]);
  assert.equal(neemGelezen(bron.id), 3);
  assert.equal(meldtLijst(bron.type), true);
  const tellers = { laatsteScrape: nu, opeenvolgendLeeg: 56, meldtLijst: true, opeenvolgendZonderLijst: 0 };
  assert.equal(beoordeelBron({ bron, tellers }).status, "gezond");
  const proef = await testBron(bron, { feedModus: true });
  assert.equal(proef.geldig.length, 3);
  assert.ok(proef.geldig.every(b => b.samenvatting.includes("verbouwing")));
  assert.equal(neemGelezen(bron.id), 3);
});

test("een gewijzigde archiefpagina wordt geen nieuw artikel", async t => {
  website(t, { datum: nu, datumOpPagina: "13 januari ’12" });
  assert.deepEqual(await scraperVoorType(bron.type)(bron), []);
  assert.equal(neemGelezen(bron.id), 3);
});

test("een personenlijst of ongeldige XML geeft geen bewijs van nieuws", async t => {
  website(t, { xml: "<html>storing</html>" });
  assert.deepEqual(await scraperVoorType(bron.type)(bron), []);
  assert.equal(neemGelezen(bron.id), 0);
});

test("ontdek vanaf het overzicht zonder vooraf ingestelde route of index", async t => {
  website(t);
  const resultaat = await ontdekBron({ url: site + "/nieuws", id: bron.id, log, vraagGemini: async () => { throw Error("onverwachte analyse"); } });
  assert.equal(resultaat.bron?.url, bron.url);
  assert.equal(resultaat.bron?.type, bron.type);
  assert.equal(resultaat.oordeel.aantal, 3);
  assert.equal(resultaat.bron.geenTekstOphalen, true);
});

test("een directe index met alleen korte fragmenten wordt afgekeurd", async t => {
  website(t, { kort: true });
  const uit = await ontdekBron({ url: bron.url, id: bron.id, log });
  assert.equal(uit.bron, null);
  assert.match(uit.fout, /sitemap/i);
});

test("een leesbare lijst met onbruikbare actuele artikelen blijft een fout", async t => {
  website(t, { datum: nu, kort: true });
  assert.deepEqual(await scraperVoorType(bron.type)(bron), []);
  assert.equal(neemGelezen(bron.id), 0);
  const proef = await testBron(bron, { feedModus: true });
  assert.equal(proef.geslaagd, false);
  assert.equal(proef.geldig.length, 0);
});

test("een sitemap zonder nieuwslinks kan geen gezonde lijst opleveren", async t => {
  const urls = website(t, { pad: "personen" });
  assert.deepEqual(await scraperVoorType(bron.type)(bron), []);
  assert.equal(neemGelezen(bron.id), 0);
  assert.deepEqual(urls, ["/sitemaps/index", "/news-sitemap4.xml"]);
});
