// tests/ontdekking-datum-foto.test.js
// Een lijst zonder datums (maar met de datum in de url) en met foto's die pas bij het scrollen laden: "Bron toevoegen" moet
// zelf de datum uit de url bewijzen en een foto-route vinden en vastleggen. Verzonnen site, echte ontdekking en poort.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

process.env.NHANP_TEST_SNEL = "1";

const hulp = require("../basis/hulpmiddelen");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");

const stil = { log() {}, warn() {}, error() {} };
const N = 10;
const dagUren = 20;
const datums = Array.from({ length: N }, (_, i) => new Date(Date.now() - i * dagUren * 3600000));
const pad = (d) => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
const items = datums.map((d, i) => ({ nr: i + 1, titel: `Bericht nummer ${i + 1} van de afdeling Dicht`, datum: d, pad: `/nieuws/${pad(d)}/bericht-${i + 1}/` }));

const kaart = (b) => `<a class="news-block" href="${b.pad}"><img class="lazyload" src="data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E" data-srcset="https://img.cdn.test/c/400x300/fp:0.5,fp:0.5,q:80/f${b.nr}.png?t=a${b.nr} 400w, https://img.cdn.test/c/800x600/fp:0.5,fp:0.5,q:80/f${b.nr}.png?t=b${b.nr} 800w" alt=""><h3>${b.titel}</h3></a>`;
const lijst = `<html><head><title>Nieuws - Afdeling Dicht</title></head><body><nav><a href="/">Home</a></nav><main>${items.map(kaart).join("")}</main></body></html>`;
const artikel = (b) => `<html><head><meta property="article:published_time" content="${b.datum.toISOString()}"></head><body><article><p>${"De afdeling heeft een nieuw voorstel gedaan voor de wijk en vraagt de gemeente om te reageren. ".repeat(8)}</p></article></body></html>`;

async function startSite() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/nieuws" || u.pathname === "/nieuws/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(lijst);
    }
    const b = items.find((i) => i.pad === u.pathname);
    if (b) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(artikel(b));
    }
    res.writeHead(404);
    res.end("niet gevonden");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${server.address().port}`;
  return { basis, sluit: () => new Promise((r) => server.close(r)) };
}

const nepGemini = (basis) => async ({ prompt }) => {
  if (/Kandidaten, met meetresultaten/.test(prompt)) return JSON.stringify({ keuze: "K1", reden: "enige", volgorde: ["K1"] });
  return JSON.stringify({
    route: "selectors",
    toelichting: "elke kaart is een a.news-block",
    soort: "nieuws",
    totaalGezien: items.length,
    selectors: { itemSelector: "a.news-block", titelSelector: "h3", linkSelector: "self", datumSelector: null, samenvattingSelector: null, fotoSelector: "img", fotoAttribuut: null },
    gezienBerichten: items.map((b) => ({ titel: b.titel, url: `${basis}${b.pad}`, datum: null })),
  });
};

const alleOk = async (urls) => ({ gecontroleerd: urls.length, ok: urls.length, resultaten: urls.map((url) => ({ url, ok: true })) });

test("zonder datum in de lijst maar met datum in de url: bewezen datumUitUrl, geen detailpagina's per bericht nodig", async () => {
  const site = await startSite();
  try {
    const uit = await ontdekBron({ url: `${site.basis}/nieuws`, id: "dicht-nieuws", naam: "Dicht", categorie: "lokaal", soort: "nieuws", vraagGemini: nepGemini(site.basis), log: stil });
    assert.ok(uit.bron, uit.fout);
    assert.equal(uit.bron.datumUitUrl, true, JSON.stringify(uit.bron));
    assert.ok(!uit.bron.datumVanDetail, "de goedkopere en robuustere route gaat voor");
    assert.ok(uit.oordeel.codes.includes("datum-uit-url"));
    assert.ok(uit.oordeel.waarschuwingen.some((w) => /staat in de url van elk bericht/.test(w)));
  } finally {
    await site.sluit();
    hulp.wisHostRoutes();
  }
});

test("foto's met lazy-loading: zonder fotoLadder blijft alles zoals het was, met fotoLadder wordt een route bewezen en vastgelegd", async () => {
  const site = await startSite();
  try {
    const zonder = await ontdekBron({ url: `${site.basis}/nieuws`, id: "dicht-nieuws", naam: "Dicht", categorie: "lokaal", soort: "nieuws", vraagGemini: nepGemini(site.basis), log: stil });
    assert.equal(zonder.bron.foto, undefined, "zonder ladder geen nieuw veld in het bronbestand");

    const met = await ontdekBron({ url: `${site.basis}/nieuws`, id: "dicht-nieuws", naam: "Dicht", categorie: "lokaal", soort: "nieuws", vraagGemini: nepGemini(site.basis), fotoLadder: true, controleerFotos: alleOk, log: stil });
    assert.ok(met.bron, met.fout);
    assert.equal(met.bron.foto.route, "lazy-attributen");
    assert.ok(met.bron.foto.dekking >= 0.9);
    assert.match(met.bron.foto.gemeten, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(met.info.some((t) => /Foto-route "lazy-attributen" gekozen/.test(t)));
    assert.ok(!met.oordeel.waarschuwingen.some((w) => /Geen enkele foto in de steekproef/.test(w)), "de waarschuwing is opgelost en verdwijnt");
    assert.ok(met.oordeel.codes.includes("foto-route-gekozen"));

    // De dagelijkse run speelt de vastgelegde route af en krijgt dus volledige foto-urls.
    const { scraperVoorType } = require("../scrapers/scraper-register");
    const berichten = await scraperVoorType(met.bron.type)({ ...met.bron, categorie: "lokaal" }, { log: stil });
    assert.ok(berichten.length >= N - 1);
    assert.match(berichten[0].foto, /^https:\/\/img\.cdn\.test\/c\/800x600\/fp:0\.5,fp:0\.5,q:80\/f\d+\.png\?t=b\d+$/);
  } finally {
    await site.sluit();
    hulp.wisHostRoutes();
  }
});
