// tests/bron-toevoegen-leerpunten.test.js
// Wat de eerste run met drie bronnen (ChristenUnie, SP, CDA) over "Bron toevoegen" leerde, als algemene regels:
// datum uit de url, een feed met alleen de nieuwste berichten, pagina 1 met pagina 1 vergelijken, het ritme van een bron,
// foto's echt controleren, een geblokkeerde pagina met een werkende feed, het id en de naam van een bron.
// Niets hier kent een van die sites: de tests gebruiken verzonnen sites met dezelfde kenmerken.
const test = require("node:test");
const { kalenderdagAmsterdam } = require("../basis/hulpmiddelen");
const assert = require("node:assert/strict");
const cheerio = require("cheerio");

process.env.NHANP_HERHAAL_PAUZE_MS = "0";

const { haalDatumUitUrlPad, wisHostRoutes } = require("../basis/hulpmiddelen");
const { meetUrlDatums, bewijsDatumUitUrl } = require("../gereedschap/datum-uit-url");
const poort = require("../gereedschap/bron-poort");
const { maakId } = require("../gereedschap/bronnen-invoer");
const { leesSiteNaam } = require("../basis/sitenaam");
const { scoreKandidaat } = require("../gereedschap/bron-scoring");
const { joomlaFeedKandidaten } = require("../scrapers/feed-varianten");

test("Joomla-feedkandidaten behouden bestaande queryparameters", () => {
  const uit = joomlaFeedKandidaten("https://site.test/index.php?option=com_content&view=category&id=7");
  assert.deepEqual(uit, [
    "https://site.test/index.php?option=com_content&view=category&id=7&format=feed&type=rss",
    "https://site.test/index.php?option=com_content&view=category&id=7&format=feed&type=atom",
  ]);
});

// ---------------------------------------------------------------- datum uit de url

test("datum uit de url: compact, als mappen en met streepjes; rare getallen tellen niet", () => {
  const dag = (u) => kalenderdagAmsterdam(haalDatumUitUrlPad(u));
  assert.equal(dag("https://x.nl/nieuws/20261120-titel/"), "2026-11-20");
  assert.equal(dag("https://x.nl/nieuws/2026/11/20/internationale-dag/"), "2026-11-20");
  assert.equal(dag("https://x.nl/nieuws/2026/4/2/titel/"), "2026-04-02");
  assert.equal(dag("https://x.nl/nieuws/2026-11-20-titel/"), "2026-11-20");
  assert.equal(haalDatumUitUrlPad("https://x.nl/nieuws/2026/13/40/titel/"), null);
  assert.equal(haalDatumUitUrlPad("https://x.nl/nieuws/bericht-12345/"), null);
  assert.equal(haalDatumUitUrlPad("https://x.nl/nieuws/1999/01/01/oud/"), null);
});

const metUrl = (n) => Array.from({ length: n }, (_, i) => ({ titel: `Bericht ${i}`, url: `https://x.nl/nieuws/2026/11/${String(i + 1).padStart(2, "0")}/bericht-${i}/` }));
const paginaMetDatum = (url) => {
  const m = url.match(/\/2026\/11\/(\d{2})\//);
  return `<html><head><meta property="article:published_time" content="2026-11-${m[1]}T09:44:11+01:00"></head><body></body></html>`;
};

test("datum uit de url wordt bewezen tegen de berichtpagina's", async () => {
  const uit = await bewijsDatumUitUrl(metUrl(10), { haalHtml: async (u) => paginaMetDatum(u) });
  assert.equal(uit.ok, true, uit.reden);
  assert.ok(uit.vergeleken >= 3);
  assert.equal(uit.overeen, uit.vergeleken);
});

test("datum uit de url wordt niet gebruikt als de pagina iets anders zegt, of te weinig urls een datum hebben", async () => {
  const verkeerd = await bewijsDatumUitUrl(metUrl(10), { haalHtml: async () => '<html><head><meta property="article:published_time" content="2025-01-01T09:00:00+01:00"></head></html>' });
  assert.equal(verkeerd.ok, false);
  assert.match(verkeerd.reden, /komt maar bij 0 van/);
  const weinig = [...metUrl(3), ...Array.from({ length: 7 }, (_, i) => ({ titel: `x${i}`, url: `https://x.nl/nieuws/zonder-datum-${i}/` }))];
  const w = await bewijsDatumUitUrl(weinig, { haalHtml: async (u) => paginaMetDatum(u) });
  assert.equal(w.ok, false);
  assert.match(w.reden, /slechts 3 van 10/);
  assert.equal(meetUrlDatums(weinig).dekking, 0.3);
});

// ---------------------------------------------------------------- feed met alleen de nieuwste berichten

const FEED = { id: "t", type: "rss", url: "https://x.nl/feed/" };
// stapUren: hoeveel uur tussen twee berichten (standaard 20: elke dag een andere datum; de paginatest gebruikt 1 om binnen het nieuwsvenster te blijven).
const pagina = (n, stapUren = 20) => Array.from({ length: n }, (_, i) => ({ titel: `Bericht ${i + 1} met een echte titel`, url: `https://x.nl/nieuws/bericht-${i + 1}/`, gepubliceerdOp: new Date(Date.now() - i * stapUren * 3600000).toISOString() }));
const verwachtVan = (items) => items.map((b) => ({ titel: b.titel, url: b.url }));

test("poort: een feed met de nieuwste 10 van de 16 berichten op de pagina slaagt, met uitleg", () => {
  const alle = pagina(16);
  const o = poort.beoordeelResultaat(FEED, alle.slice(0, 10), { siteUrl: "https://x.nl/nieuws/", verwacht: verwachtVan(alle), padKandidaten: [] });
  assert.equal(o.geslaagd, true, o.redenen.join(" | "));
  assert.ok(o.codes.includes("dekking-feed-nieuwste"));
  assert.ok(o.waarschuwingen.some((w) => /nieuwste van de 16/.test(w)));
});

test("poort: een feed met oudere of andere berichten dan de bovenste van de pagina blijft afgekeurd", () => {
  const alle = pagina(16);
  const oudste = poort.beoordeelResultaat(FEED, alle.slice(6), { siteUrl: "https://x.nl/nieuws/", verwacht: verwachtVan(alle), padKandidaten: [] });
  assert.equal(oudste.geslaagd, false);
  const vreemd = [...alle.slice(0, 9), { titel: "Iets heel anders hier", url: "https://x.nl/elders/iets/", gepubliceerdOp: "2026-12-10T10:00:00.000Z" }];
  const o2 = poort.beoordeelResultaat(FEED, vreemd, { siteUrl: "https://x.nl/nieuws/", verwacht: verwachtVan(alle), padKandidaten: [] });
  assert.equal(o2.geslaagd, false);
  const klein = poort.beoordeelResultaat(FEED, alle.slice(0, 3), { siteUrl: "https://x.nl/nieuws/", verwacht: verwachtVan(alle), padKandidaten: [] });
  assert.equal(klein.geslaagd, false, "een feed met te weinig berichten is geen nieuwste-deel");
  const html = poort.beoordeelResultaat({ ...FEED, type: "generieke-lijst" }, alle.slice(0, 10), { siteUrl: "https://x.nl/nieuws/", verwacht: verwachtVan(alle), padKandidaten: [] });
  assert.equal(html.geslaagd, false, "de regel geldt alleen voor feeds");
});

// ---------------------------------------------------------------- ritme

test("ritme: rustig of stuk, uit de datums zelf", () => {
  const dag = 86400000;
  const nu = Date.now();
  const rustig = [0, 1, 2, 3, 4].map((i) => ({ gepubliceerdOp: new Date(nu - (28 + i * 11) * dag).toISOString() }));
  const r = poort.bepaalRitme(rustig);
  assert.equal(r.nieuwsteDagen, 28);
  assert.ok(Math.abs(r.tussenpoosDagen - 11) < 0.1);
  assert.match(poort.beschrijfRitme(r), /28 dag\(en\) oud.*één per 11 dag.*rustige bron/);
  const stuk = [0, 1, 2, 3].map((i) => ({ gepubliceerdOp: new Date(nu - (200 + i * 2) * dag).toISOString() }));
  assert.match(poort.beschrijfRitme(poort.bepaalRitme(stuk)), /controleer of de bron nog actief is/);
  assert.equal(poort.bepaalRitme([{ gepubliceerdOp: null }]), null);
  assert.match(poort.beschrijfRitme({ nieuwsteDagen: 3, tussenpoosDagen: null }), /3 dag\(en\) oud\.$/);
});

test("telBinnenVenster levert het ritme mee", () => {
  const v = poort.telBinnenVenster({ geldig: [{ gepubliceerdOp: new Date(Date.now() - 40 * 86400000).toISOString() }] }, { soort: "nieuws" });
  assert.equal(v.binnen, 0);
  assert.equal(v.ritme.nieuwsteDagen, 40);
});

// ---------------------------------------------------------------- pagina 1 met pagina 1

test("poort: bij een gepagineerd archief telt alleen de eerste pagina voor 'menu- of zijbalk-items'", async () => {
  const hulp = require("../basis/hulpmiddelen");
  const alle = pagina(16, 1);
  const oud = Array.from({ length: 75 }, (_, i) => ({ titel: `Oud bericht ${i} met titel`, url: `https://x.nl/nieuws/oud-${i}/`, gepubliceerdOp: "2026-01-10T10:00:00.000Z" }));
  const archief = [...alle, ...oud];
  const basis = { id: "archief-test", type: "gemini-recept", url: "https://x.nl/nieuws/", selectors: {} };
  const opties = { siteUrl: "https://x.nl/nieuws/", verwacht: verwachtVan(alle), padKandidaten: [] };

  hulp.wisPaginaVerloop("archief-test");
  const zonder = poort.beoordeelResultaat(basis, archief, opties);
  assert.ok(zonder.waarschuwingen.some((w) => /menu- of zijbalk/.test(w)), "zonder paginaverloop is de waarschuwing er nog");

  // De scraper leest meerdere pagina's en legt dat vast; de poort vergelijkt dan pagina 1 met pagina 1.
  await hulp.volgPaginas(
    { ...basis, paginering: { soort: "patroon", patroon: "https://x.nl/nieuws/pagina/{n}/" } },
    async (_$, _url, n) => (n === 1 ? alle : n === 2 ? oud : []),
    { eersteHtml: "<html></html>", haal: async () => "<html></html>", log: { log() {}, warn() {} }, pauzeMs: 0 }
  );
  assert.ok(hulp.paginaVerloopVan("archief-test").paginas >= 2);
  const na = poort.beoordeelResultaat(basis, archief, opties);
  assert.ok(!na.waarschuwingen.some((w) => /menu- of zijbalk/.test(w)), na.waarschuwingen.join(" | "));
  assert.ok(na.statistieken.paginas >= 2);
  hulp.wisPaginaVerloop("archief-test");
});

// ---------------------------------------------------------------- foto's echt controleren in de poort

test("poort: foto-urls die geen afbeelding geven, vallen op (alleen als de aanroeper de controle aanzet)", async () => {
  const bron = { id: "foto-test", type: "gemini-recept", url: "https://x.nl/nieuws/" };
  const maak = () => ({ geslaagd: true, waarschuwingen: [], statistieken: {}, codes: [], geldig: pagina(5) });
  const haalTekst = async () => ({ tekst: "x".repeat(400), foto: "https://img.x.nl/kapot.jpg", methode: "artikel" });
  const kapot = async (urls) => ({ gecontroleerd: urls.length, ok: 0, resultaten: urls.map((url) => ({ url, ok: false, reden: "http-404" })) });

  const aan = maak();
  await poort.controleerTekst(aan, bron, { haalTekst, tekstPauzeMs: 0, fotoControle: kapot });
  assert.equal(aan.fotoOngeldig, true);
  assert.ok(aan.codes.includes("foto-ongeldig"));
  assert.ok(aan.waarschuwingen.some((w) => /geeft geen afbeelding terug.*http-404/.test(w)));

  const uit = maak();
  await poort.controleerTekst(uit, bron, { haalTekst, tekstPauzeMs: 0 });
  assert.equal(uit.fotoOngeldig, undefined, "zonder fotoControle gebeurt er niets extra (geen netwerk in de poort)");

  const geen = maak();
  await poort.controleerTekst(geen, { ...bron, foto: { geen: true } }, { haalTekst: async () => ({ tekst: "x".repeat(400), methode: "artikel" }), tekstPauzeMs: 0 });
  assert.ok(!geen.waarschuwingen.some((w) => /Geen enkele foto/.test(w)), "een bron die op 'geen foto' staat, krijgt de waarschuwing niet bij elke controle opnieuw");
});

// ---------------------------------------------------------------- scoring

test("scoring: een datum die alleen van de berichtpagina's komt, weegt iets lichter dan een datum in de lijst", () => {
  const oordeel = { geslaagd: true, aantal: 12, dekking: 1, geldig: pagina(12), statistieken: { geldig: 12, datumDekking: 1 }, waarschuwingen: [], tekstDekking: 1, fotoDekking: 1 };
  const maak = (bron) => scoreKandidaat({ stap: "gemini-poging-1", bron, oordeel, datumSoort: "gebeurtenis" }, {});
  const lijst = maak({ id: "t", type: "gemini-recept", url: "https://x.nl/" });
  const detail = maak({ id: "t", type: "gemini-recept", url: "https://x.nl/", datumVanDetail: true });
  assert.ok(detail.score < lijst.score, `${detail.score} < ${lijst.score}`);
  assert.ok(detail.uitleg.some((u) => /alleen via de berichtpagina/.test(u)));
});

// ---------------------------------------------------------------- id en naam

test("id: het specifiekste deel van het pad, niet het eerste", () => {
  assert.equal(maakId("https://www.cda.nl/noord-holland/zaanstad/nieuws/"), "cda-zaanstad");
  assert.equal(maakId("https://d66.nl/zaanstad/nieuws/"), "d66-zaanstad");
  assert.equal(maakId("https://zaanstad.christenunie.nl/nieuws/"), "zaanstad-christenunie-nieuws");
  assert.equal(maakId("https://zaanstreek.sp.nl/nieuws"), "zaanstreek-sp-nieuws");
  assert.equal(maakId("https://www.voorbeeld.nl/feed.xml"), "voorbeeld-feed");
  assert.equal(maakId("https://www.cda.nl/noord-holland/zaanstad/nieuws/", new Set(["cda-zaanstad"])), "cda-zaanstad-2");
});

test("naam: de naam van de site uit og:site_name of de titel; niets zinnigs betekent geen naam", () => {
  assert.equal(leesSiteNaam(cheerio.load('<head><meta property="og:site_name" content="SP Zaanstreek"></head>')), "SP Zaanstreek");
  assert.equal(leesSiteNaam(cheerio.load("<head><title>Nieuws | CDA Zaanstad</title></head>")), "CDA Zaanstad");
  assert.equal(leesSiteNaam(cheerio.load("<head><title>CDA Zaan\u00ADstad – Nieuws</title></head>")), "CDA Zaanstad");
  assert.equal(leesSiteNaam(cheerio.load("<head><title>Nieuws</title></head>")), null);
  assert.equal(leesSiteNaam(cheerio.load("<body></body>")), null);
});
