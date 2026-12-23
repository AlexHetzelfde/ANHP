"use strict";

// Onderzoek de redirectgrens van de vaste URL.
// De scraper heeft geen alternatieve feed-URL, maar Node fetch volgt standaard HTTP-redirects.
// Deze test legt vast of een cross-origin redirect ongemerkt als dezelfde bron wordt gelezen.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { haalOp, wisHostRoutes } = require("../basis/hulpmiddelen");

function startServer(handler, host = "127.0.0.1") {
  const server = http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

function sluitServer(server) {
  return new Promise((resolve, reject) => {
    server.close((fout) => (fout ? reject(fout) : resolve()));
  });
}

test("de huidige HTTP-ophaalhelper volgt standaard een redirect naar een andere origin", async () => {
  let doelBereikt = false;
  const xml = '<?xml version="1.0"?><rss version="2.0"><channel><title>Omgeleide bron</title></channel></rss>';

  const doelServer = await startServer((req, res) => {
    doelBereikt = true;
    res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
    res.end(xml);
  }, "::");

  const doelAdres = doelServer.address();
  assert.ok(doelAdres && typeof doelAdres === "object");
  const omgeleidHost = "localhost";
  const omgeleidUrl = `http://${omgeleidHost}:${doelAdres.port}/nieuws?format=feed&type=rss`;

  const startServerBron = await startServer((req, res) => {
    res.writeHead(302, { location: omgeleidUrl });
    res.end();
  });

  const bronAdres = startServerBron.address();
  assert.ok(bronAdres && typeof bronAdres === "object");
  const vasteBronUrl = `http://127.0.0.1:${bronAdres.port}/nieuws?format=feed&type=rss`;

  wisHostRoutes();
  try {
    const gelezen = await haalOp(vasteBronUrl, 1, {
      stil: true,
      alternatieven: false,
      timeoutMs: 3000,
    });

    assert.equal(gelezen, xml);
    assert.equal(doelBereikt, true, "de uiteindelijke host heeft het verzoek ontvangen");

    // De helper geeft alleen de responsebody terug. Hij meldt de uiteindelijke URL niet aan de scraper.
    // Daarmee kan een redirect naar een andere origin momenteel buiten beeld blijven.
  } finally {
    await Promise.all([sluitServer(startServerBron), sluitServer(doelServer)]);
    wisHostRoutes();
  }
});
