// De datum van de berichtpagina (basis/detail-datum.js): het lezen, de poort van "Bron toevoegen" en de run.
// Er is geen netwerk: de site is een server op deze machine.
const test = require("node:test");
const { kalenderdagAmsterdam } = require("../basis/hulpmiddelen");
const assert = require("node:assert/strict");
const http = require("node:http");
const { leesPublicatieDatum, vulDatumsUitDetail } = require("../basis/detail-datum");
const { testBron } = require("../gereedschap/bron-poort");

const NU = new Date("2026-12-11T10:00:00Z");
const dag = (html, nu = NU) => kalenderdagAmsterdam(leesPublicatieDatum(html, nu)?.datum);

// De opbouw van een echte berichtpagina waarvan de lijst alleen "2d" toont: datum in <header>, en in de tekst de
// datum van een evenement.
const BERICHT = (datum) => `<html><body><div class="go_wall go_wall-wrapper"><article class="go_wall-card-content">
<header class="go_wall-card-header"><div class="go_wall-card-category">Bericht</div><h1>Cursusweerbaarheid</h1>
<div class="go_card-meta-wrapper"><div class="go_card-meta-line"><i class="fa fa-flag-alt" title="Geplaatst op ${datum}, 17:14 uur"></i>
<span>Geplaatst op ${datum}, 17:14 uur</span></div></div></header>
<section class="go_wall-card-main-module-wrapper"><p>De cursus start op zaterdag 9 januari 2027 in het gymlokaal en duurt tien
ochtenden. De benodigdheden worden ter beschikking gesteld aan alle deelnemers van de cursus.</p></section></article></div></body></html>`;

test("de datum achter 'Geplaatst op' wint, de datum van het evenement telt niet", () => {
  assert.equal(dag(BERICHT("9 december 2026")), "2026-12-09");
});

test("publicatiegegevens in de code, JSON-LD en <time> bij de kop", () => {
  assert.equal(dag('<meta property="article:published_time" content="2026-12-08T09:00:00+01:00"><h1>x</h1>'), "2026-12-08");
  assert.equal(dag('<script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","datePublished":"2026-12-07"},{"@type":"Event","startDate":"2027-01-01"}]}</script>'), "2026-12-07");
  assert.equal(dag('<article><div><h1>x</h1><time datetime="2026-12-06">zondag</time></div></article>'), "2026-12-06");
  assert.equal(dag("<article><h1>x</h1><p>Door Jan | Gepubliceerd: 05-12-2026</p></article>"), "2026-12-05");
});

test("bij twijfel geen datum", () => {
  assert.equal(dag("<h1>x</h1><p>De cursus start op 9 januari 2027. Eerder was er een avond op 3 mei 2026.</p>"), null, "datums in de tekst");
  assert.equal(dag("<h1>x</h1><p>Het rapport dat de raad kreeg is gepubliceerd op 3 mei 2020 door het rijk.</p>"), null, "zin die niet met het label begint");
  assert.equal(dag('<div><h1>x</h1></div><div class="comments"><span>Geplaatst op 1 december 2026</span></div>'), null, "reactie");
  assert.equal(dag("<article><h1>x</h1><p>Geplaatst op 1 december 2026</p><p>Geplaatst op 2 december 2026</p></article>"), null, "twee dagen");
  assert.equal(dag("<h1>x</h1><span>Geplaatst op 9 januari 2027</span>"), null, "toekomst");
  assert.equal(dag("<h1>x</h1><span>Laatst gewijzigd op 9 december 2026</span>"), null, "wijzigingsdatum");
});

test("een zijbalkklasse op <body> gooit niet de hele pagina weg", () => {
  assert.equal(dag('<body class="has-sidebar comments-open"><article><h1>x</h1><span>Geplaatst op 9 december 2026</span></article></body>'), "2026-12-09");
});

test("het geheugen: een pagina wordt maar een keer geopend, lijstdatums vervallen, fouten worden herhaald", async () => {
  const bronnen = [{ id: "a", datumVanDetail: true }, { id: "b" }];
  const maak = () => [
    { bronId: "a", url: "https://x.nl/1", gepubliceerdOp: "2027-01-04T00:00:00.000Z" },
    { bronId: "a", url: "https://x.nl/stuk", gepubliceerdOp: null },
    { bronId: "b", url: "https://y.nl/1", gepubliceerdOp: "2026-12-10T00:00:00.000Z" },
  ];
  const geopend = [];
  const haalHtml = async (url) => {
    geopend.push(url);
    if (url.endsWith("stuk")) throw new Error("HTTP 500");
    return BERICHT("9 december 2026");
  };
  const opties = { haalHtml, nu: NU, pauzeMs: 0, log: { warn() {} } };
  const eerste = maak();
  const uit = await vulDatumsUitDetail(eerste, bronnen, { items: {} }, opties);
  assert.equal(kalenderdagAmsterdam(eerste[0].gepubliceerdOp), "2026-12-09");
  assert.equal(eerste[1].gepubliceerdOp, null);
  assert.equal(eerste[2].gepubliceerdOp, "2026-12-10T00:00:00.000Z", "andere bron blijft ongemoeid");
  await vulDatumsUitDetail(maak(), bronnen, uit.geheugen, opties);
  assert.deepEqual(geopend, ["https://x.nl/1", "https://x.nl/stuk", "https://x.nl/stuk"]);
});

async function metSite(pagina, werk) {
  const server = http.createServer((vraag, antwoord) => {
    antwoord.setHeader("content-type", "text/html; charset=utf-8");
    if (vraag.url === "/berichten") {
      const kaart = (i) => `<a class="kaart" href="/bericht/${i}"><h3>Buurtbericht nummer ${i}</h3><span class="leeftijd">${i}d</span><p>Vanaf 4 januari 2027 iets.</p></a>`;
      antwoord.end(`<html><body>${Array.from({ length: 12 }, (_, i) => kaart(i + 1)).join("")}</body></html>`);
    } else antwoord.end(pagina(Number(vraag.url.split("/").pop())));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${server.address().port}`;
  const bron = {
    id: "wijk", naam: "Wijk", type: "gemini-recept", url: `${basis}/berichten`,
    selectors: { itemSelector: "a.kaart", titelSelector: "h3", linkSelector: "self", datumSelector: ".leeftijd" },
  };
  try {
    await werk(bron);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("de poort: zonder datumVanDetail afgekeurd, ermee geslaagd", async () => {
  const oud = (i) => new Date(Date.now() - i * 86400000).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  await metSite((i) => BERICHT(oud(i)), async (bron) => {
    const zonder = await testBron(bron, { tekstPauzeMs: 0 });
    assert.equal(zonder.geslaagd, false);
    assert.equal(zonder.statistieken.datumGelijk, true, "de datum uit de kaarttekst is bij elk bericht dezelfde");
    const met = await testBron({ ...bron, datumVanDetail: true }, { tekstPauzeMs: 0 });
    assert.deepEqual(met.redenen, []);
    assert.equal(met.geslaagd, true);
  });
});

test("de poort: geen datum op de berichtpagina, of overal dezelfde, wordt afgekeurd", async () => {
  await metSite(() => "<h1>x</h1><p>Zonder datum.</p>", async (bron) => {
    const oordeel = await testBron({ ...bron, datumVanDetail: true }, { tekstPauzeMs: 0 });
    assert.equal(oordeel.geslaagd, false);
    assert.match(oordeel.redenen.join(" "), /berichtpagina/);
  });
  await metSite(() => BERICHT("1 maart 2026"), async (bron) => {
    const oordeel = await testBron({ ...bron, datumVanDetail: true }, { tekstPauzeMs: 0 });
    assert.equal(oordeel.geslaagd, false);
    assert.match(oordeel.redenen.join(" "), /dezelfde datum/);
  });
});

test("Bron toevoegen: een lijst met alleen leeftijden krijgt datumVanDetail, zonder iets over de site te weten", async () => {
  const { ontdekBron } = require("../gereedschap/bron-ontdekking");
  const volledig = (i) => new Date(Date.now() - i * 86400000).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  await metSite((i) => BERICHT(volledig(i)), async (bron) => {
    const vraagGemini = async ({ prompt }) =>
      /Kandidaten, met meetresultaten/.test(prompt)
        ? JSON.stringify({ keuze: "K1", reden: "x", volgorde: ["K1"] })
        : JSON.stringify({
            route: "selectors", soort: "nieuws", totaalGezien: 12, selectors: bron.selectors,
            gezienBerichten: Array.from({ length: 12 }, (_, i) => ({ titel: `Buurtbericht nummer ${i + 1}`, url: new URL(`/bericht/${i + 1}`, bron.url).href, datum: null })),
          });
    const uit = await ontdekBron({ url: bron.url, id: "wijk", soort: "auto", vraagGemini, log: { log() {}, warn() {}, error() {} } });
    assert.ok(uit.bron, uit.fout || "geen bron");
    assert.equal(uit.bron.datumVanDetail, true, JSON.stringify(uit.bron));
    assert.equal(uit.bron.soort, undefined, "blijft een nieuwsbron");
  });
});
