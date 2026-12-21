// tests/nieuws-sitemap.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { scraperVoorType } = require("../scrapers/scraper-register");
const hulp = require("../basis/hulpmiddelen");

function luister(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
}

async function sluit(server) {
  if (typeof server.closeAllConnections === "function") server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

test("nieuws-sitemap gebruikt de opgeslagen centrale User-Agent-route, slaat oude sitemaps over en haalt recente artikelen volledig op", async () => {
  const verzoeken = [];
  const nu = new Date().toISOString();
  const gisteren = new Date(Date.now() - 60_000).toISOString();
  const oud = "2020-01-01T00:00:00.000Z";
  const tekst = "De SP publiceert een uitgebreid nieuwsbericht over een lokale ontwikkeling. ".repeat(9);

  const server = http.createServer((req, res) => {
    verzoeken.push({ path: req.url, ua: req.headers["user-agent"] });
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    const site = "http://127.0.0.1:" + server.address().port;

    if (req.url === "/api/sitemaps/index") {
      return res.end('<?xml version="1.0" encoding="UTF-8"?>' +
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        '<sitemap><loc>' + site + '/api/sitemaps/nieuws-actueel.xml</loc><lastmod>' + nu + '</lastmod></sitemap>' +
        '<sitemap><loc>' + site + '/api/sitemaps/nieuws-oud.xml</loc><lastmod>' + oud + '</lastmod></sitemap>' +
        '</sitemapindex>');
    }

    if (req.url === "/api/sitemaps/nieuws-actueel.xml") {
      return res.end('<?xml version="1.0" encoding="UTF-8"?>' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        '<url><loc>' + site + '/nieuws/</loc><lastmod>' + gisteren + '</lastmod></url>' +
        '<url><loc>' + site + '/nieuws/actueel-artikel</loc><lastmod>' + gisteren + '</lastmod></url>' +
        '<url><loc>' + site + '/nieuws/oud-artikel</loc><lastmod>' + oud + '</lastmod></url>' +
        '<url><loc>https://andere-website.example/nieuws/extern</loc><lastmod>' + gisteren + '</lastmod></url>' +
        '</urlset>');
    }

    if (req.url === "/api/sitemaps/nieuws-oud.xml") {
      return res.end("<urlset></urlset>");
    }

    if (req.url === "/nieuws/actueel-artikel") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end('<!doctype html><html><head>' +
        '<meta property="og:image" content="/media/sp-artikel.jpg">' +
        '</head><body><main><article><h1>SP publiceert een actueel lokaal nieuwsbericht</h1><p>' +
        tekst +
        '</p></article></main></body></html>');
    }

    res.writeHead(404);
    res.end("niet gevonden");
  });

  await luister(server);
  const basis = "http://127.0.0.1:" + server.address().port;
  const bron = {
    id: "sp-test",
    naam: "SP Zaanstreek",
    categorie: "lokaal",
    type: "nieuws-sitemap",
    url: basis + "/api/sitemaps/index",
    ophaalroute: "anhp-user-agent",
  };

  try {
    const berichten = await scraperVoorType("nieuws-sitemap")(bron);
    assert.equal(berichten.length, 1);
    assert.equal(berichten[0].titel, "SP publiceert een actueel lokaal nieuwsbericht");
    assert.ok(berichten[0].samenvatting.length > 100);
    assert.equal(berichten[0].tekstBron, "artikel");
    assert.equal(berichten[0].foto, basis + "/media/sp-artikel.jpg");
    assert.equal(berichten[0].gepubliceerdOp, new Date(gisteren).toISOString());
    assert.ok(verzoeken.some((v) => v.path === "/nieuws/actueel-artikel"));
    assert.ok(!verzoeken.some((v) => v.path === "/api/sitemaps/nieuws-oud.xml"), "oude sitemap mag niet worden opgehaald");
    assert.ok(!verzoeken.some((v) => v.path === "/nieuws/oud-artikel"), "oud artikel mag niet worden opgehaald");
    assert.ok(!verzoeken.some((v) => v.path === "/nieuws/"), "de nieuwsoverzichtspagina is geen artikel");
    assert.ok(verzoeken.every((v) => v.ua === "ANHP/1.0"), "alle verzoeken moeten de expliciete User-Agent gebruiken");
  } finally {
    hulp.wisHostRoutes();
    await sluit(server);
  }
});

test("nieuws-sitemap retourneert leeg zonder oude archiefsitemaps te openen", async () => {
  const verzoeken = [];
  const oud = "2020-01-01T00:00:00.000Z";
  const server = http.createServer((req, res) => {
    verzoeken.push(req.url);
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    const site = "http://127.0.0.1:" + server.address().port;
    res.end('<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      '<sitemap><loc>' + site + '/archief.xml</loc><lastmod>' + oud + '</lastmod></sitemap>' +
      '</sitemapindex>');
  });

  await luister(server);
  const bron = {
    id: "sp-oud-test",
    naam: "SP Zaanstreek",
    categorie: "lokaal",
    type: "nieuws-sitemap",
    url: "http://127.0.0.1:" + server.address().port + "/index.xml",
  };

  try {
    const berichten = await scraperVoorType("nieuws-sitemap")(bron);
    assert.deepEqual(berichten, []);
    assert.deepEqual(verzoeken, ["/index.xml"]);
  } finally {
    hulp.wisHostRoutes();
    await sluit(server);
  }
});
