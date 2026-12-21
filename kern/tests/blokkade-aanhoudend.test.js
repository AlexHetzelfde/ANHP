// tests/blokkade-aanhoudend.test.js
// Een BEWUSTE blokkade (Cloudflare-uitdaging, firewall) is iets anders dan een storing: ze gaat niet vanzelf over.
// Deze tests controleren de hele keten: herkennen met bewijs en zekerheid -> bewaren per bron (status.json, logboek) ->
// beoordelen (aanhoudend of nog niet zeker) -> tonen en melden. Geen echt netwerk: fetch wordt nagebootst.
process.env.NHANP_HERHAAL_PAUZE_MS = "0";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap(); // vóór het laden van nh-anp.js
const z = require("../nh-anp");
const hulp = require("../basis/hulpmiddelen");
const { classificeerBlokkade, leesSignalen, blokkadeUitTekst } = require("../basis/blokkade");
const { classificeer, duiding } = require("../bronstatus/classificeer");
const { beoordeelBron, BLOKKADE_AANHOUDEND } = require("../bronstatus/beoordeel");
const { bouwBronstatus } = require("../bronstatus");
const melding = require("../bronstatus/melding");

function antwoord(status, headers = {}, body = "") {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), text: async () => body };
}
const CLOUDFLARE = () =>
  antwoord(403, { server: "cloudflare", "cf-mitigated": "challenge", "cf-ray": "8a1b2c3d-AMS" }, "<title>Just a moment...</title>");

const origineleFetch = global.fetch;
test.afterEach(() => {
  global.fetch = origineleFetch;
  hulp.wisHostRoutes();
});

// ---------------------------------------------------------------- herkennen: zekerheid en bewijs
test("zekerheid: bevestigd als Cloudflare het zelf meldt, sterk bij de uitdagingspagina, waarschijnlijk bij een kale regel", () => {
  const bevestigd = classificeerBlokkade(leesSignalen(antwoord(403, { server: "cloudflare", "cf-mitigated": "challenge", "cf-ray": "abc" }), ""));
  assert.equal(bevestigd.soort, "cloudflare-uitdaging");
  assert.equal(bevestigd.zekerheid, "bevestigd");
  assert.match(bevestigd.bewijs, /cf-mitigated: challenge/);
  assert.match(bevestigd.bewijs, /cf-ray: abc/);

  const sterk = classificeerBlokkade(leesSignalen(antwoord(403, { server: "cloudflare" }), "<title>Just a moment...</title>"));
  assert.equal(sterk.zekerheid, "sterk");
  assert.match(sterk.bewijs, /just a moment/);

  const regel = classificeerBlokkade(leesSignalen(antwoord(403, { server: "cloudflare", "cf-ray": "abc" }), "Error 1020"));
  assert.equal(regel.soort, "cloudflare-regel");
  assert.equal(regel.zekerheid, "waarschijnlijk");
});

test("een kale 403 zonder Cloudflare-kenmerken wordt niet als Cloudflare bestempeld", () => {
  const kaal = classificeerBlokkade(leesSignalen(antwoord(403, { server: "nginx" }), "Forbidden"));
  assert.equal(kaal.soort, "toegang-geweigerd");
  assert.equal(kaal.leverancier, null);
  assert.equal(kaal.zekerheid, undefined);
  assert.equal(blokkadeUitTekst("HTTP 403 voor https://voorbeeld.nl/nieuws"), null, "een kale 403-melding is geen bewijs");
});

// ---------------------------------------------------------------- het register uit haalOp
test("haalOp legt de blokkade met bewijs vast; een geslaagd verzoek voor dezelfde url wist hem weer", async () => {
  const url = "https://cf.voorbeeld.test/nieuws/";
  global.fetch = async () => CLOUDFLARE();
  await assert.rejects(() => hulp.haalOp(url, 2, { stil: true }));
  const b = hulp.blokkadeVoor(url);
  assert.equal(b.soort, "cloudflare-uitdaging");
  assert.equal(b.zekerheid, "bevestigd");
  assert.match(b.bewijs, /cf-ray: 8a1b2c3d-AMS/);
  assert.deepEqual(b.routes, ["direct", "browser-headers", "anhp-user-agent"]);

  global.fetch = async () => antwoord(200, {}, "<html>ok</html>");
  assert.equal(await hulp.haalOp(url, 1, { stil: true }), "<html>ok</html>");
  assert.equal(hulp.blokkadeVoor(url), null, "de blokkade is weg zodra het verzoek lukt");
});

// ---------------------------------------------------------------- classificeren van de bewaarde melding
test("classificeer: een zekere Cloudflare-melding is een vaste blokkade, een kale 403 of 503 niet", () => {
  const afgekapt = "Generieke lijst-scraper mislukt: HTTP 403 voor https://x.nl/nieuws/ — oorzaak: Cloudflare vraagt een bot-controle (JavaScript-uitdaging) voordat de pagina getoond wordt. Een gewoon verzoek komt hier niet doorheen. Een fee…";
  const c = classificeer(afgekapt);
  assert.equal(c.categorie, "vaste-blokkade");
  assert.equal(c.tijdelijk, false);

  assert.equal(classificeer("HTTP 403 voor https://x.nl/nieuws/").categorie, "geblokkeerd");
  const storing = classificeer("HTTP 503 voor https://x.nl/nieuws/");
  assert.equal(storing.categorie, "serverfout");
  assert.equal(storing.tijdelijk, true);
  // Ook met het gestructureerde oordeel erbij, zonder dat de tekst iets verraadt:
  assert.equal(classificeer("HTTP 403 voor https://x.nl/", { blokkade: { soort: "waf", leverancier: "Sucuri" } }).categorie, "vaste-blokkade");
});

// ---------------------------------------------------------------- beoordelen: aanhoudend of niet
const NU = new Date("2026-12-20T12:00:00Z");
const uurTerug = (u) => new Date(NU.getTime() - u * 3600e3).toISOString();
const blokTellers = ({ opeenvolgend, sindsUren, extra = {} }) => ({
  laatsteScrape: uurTerug(0),
  gevonden: 0,
  opeenvolgendLeeg: opeenvolgend,
  opeenvolgendFout: opeenvolgend,
  laatsteFout: { tijd: uurTerug(0), bericht: "HTTP 403 voor https://x.nl/nieuws/ — oorzaak: Cloudflare vraagt een bot-controle (JavaScript-uitdaging)…" },
  blokkade: { soort: "cloudflare-uitdaging", leverancier: "Cloudflare", zekerheid: "bevestigd", bewijs: "HTTP 403; cf-mitigated: challenge", sinds: uurTerug(sindsUren), laatstGezien: uurTerug(0), opeenvolgend, ...extra },
});

test("beoordeel: de eerste keren is een blokkade nog niet zeker aanhoudend; pas na genoeg runs én tijd wel", () => {
  const eerst = beoordeelBron({ tellers: blokTellers({ opeenvolgend: 1, sindsUren: 0 }), bron: {}, nu: NU });
  assert.equal(eerst.status, "letop");
  assert.equal(eerst.reden.categorie, "vaste-blokkade");
  assert.equal(eerst.reden.blokkade.aanhoudend, false);

  // Veel runs achter elkaar, maar nog geen dag: een tijdelijke "onder aanval"-stand van de site kan nog weg zijn.
  const snel = beoordeelBron({ tellers: blokTellers({ opeenvolgend: 5, sindsUren: 5 }), bron: {}, nu: NU });
  assert.equal(snel.status, "stuk");
  assert.equal(snel.reden.blokkade.aanhoudend, false, "5 runs in 5 uur is nog geen aanhoudende blokkade");

  const lang = beoordeelBron({ tellers: blokTellers({ opeenvolgend: BLOKKADE_AANHOUDEND.runs, sindsUren: BLOKKADE_AANHOUDEND.uren + 1 }), bron: {}, nu: NU });
  assert.equal(lang.status, "stuk");
  assert.equal(lang.reden.blokkade.aanhoudend, true);
  assert.match(lang.reden.tekst, /gaat niet vanzelf over/);
  assert.equal(lang.reden.blokkade.zekerheid, "bevestigd");
  assert.match(duiding(lang.reden, {}).actie, /bewuste bot-beveiliging/);
});

test("beoordeel: een kale 403 blijft 'geblokkeerd' en krijgt geen blokkade-uitleg; een oude status zonder oordeel wordt uit de tekst afgeleid", () => {
  const kaal = beoordeelBron({
    tellers: { laatsteScrape: uurTerug(0), gevonden: 0, opeenvolgendFout: 3, opeenvolgendLeeg: 3, laatsteFout: { tijd: uurTerug(0), bericht: "HTTP 403 voor https://x.nl/" } },
    bron: {},
    nu: NU,
  });
  assert.equal(kaal.reden.categorie, "geblokkeerd");
  assert.equal(kaal.reden.blokkade, undefined);

  const oud = blokTellers({ opeenvolgend: 7, sindsUren: 48 });
  delete oud.blokkade; // zoals de status.json van vóór deze functie
  const afgeleid = beoordeelBron({ tellers: oud, bron: {}, nu: NU });
  assert.equal(afgeleid.reden.categorie, "vaste-blokkade");
  assert.equal(afgeleid.reden.blokkade.soort, "cloudflare-uitdaging");
  // Hoe lang het al duurt is uit de oude status niet te halen; dat bewijzen we niet, we beginnen opnieuw te tellen.
  assert.equal(afgeleid.reden.blokkade.aanhoudend, false);
  assert.equal(afgeleid.reden.blokkade.opeenvolgend, 1);
});

// ---------------------------------------------------------------- de uitleg zegt niet meer dan we weten
test("uitleg: een eerste 403 van een bron die net nog werkte zegt niet dat het nooit overgaat", () => {
  const tellers = { ...blokTellers({ opeenvolgend: 1, sindsUren: 0 }), laatsteSucces: uurTerug(1) };
  const r = beoordeelBron({ tellers, bron: {}, nu: NU });
  assert.equal(r.status, "letop");
  assert.equal(r.reden.blokkade.aanhoudend, false);
  assert.match(r.reden.tekst, /Als blokkade herkend/);
  assert.match(r.reden.tekst, /Het heet aanhoudend na 3 runs én 24 uur/);
  assert.match(r.reden.tekst, /las nog goed op .*tijdelijke stand van de site/);
  const d = duiding(r.reden, {});
  assert.doesNotMatch(d.oorzaak, /gaat niet vanzelf over/);
  assert.match(d.oorzaak, /nog niet zeker/);
  assert.match(d.actie, /Nog niets aanpassen/);
  assert.doesNotMatch(d.actie, /lost het niet op/);
});

test("uitleg: een lange foutenreeks die pas nu als blokkade herkend is, legt uit waarom er '1 run' staat", () => {
  const tellers = { ...blokTellers({ opeenvolgend: 1, sindsUren: 0 }), opeenvolgendFout: 15, opeenvolgendLeeg: 15, laatsteSucces: uurTerug(72) };
  const r = beoordeelBron({ tellers, bron: {}, nu: NU });
  assert.equal(r.status, "stuk");
  assert.match(r.reden.tekst, /faalt al 15 runs achter elkaar, maar de eerdere fouten zijn niet als blokkade vastgelegd/);
  assert.doesNotMatch(r.reden.tekst, /las nog goed/, "een succes van drie dagen geleden zegt niets over een tijdelijke stand");

  const zonderSucces = beoordeelBron({ tellers: { ...tellers, laatsteSucces: null }, bron: {}, nu: NU });
  assert.doesNotMatch(zonderSucces.reden.tekst, /las nog goed/);
});

test("uitleg: pas bij een aanhoudende blokkade staat er hard dat het niet vanzelf overgaat", () => {
  const tellers = blokTellers({ opeenvolgend: BLOKKADE_AANHOUDEND.runs, sindsUren: BLOKKADE_AANHOUDEND.uren + 1 });
  const r = beoordeelBron({ tellers, bron: {}, nu: NU });
  const d = duiding(r.reden, {});
  assert.match(d.oorzaak, /gaat niet vanzelf over/);
  assert.match(d.actie, /lost het niet op/);
  assert.doesNotMatch(r.reden.tekst, /Als blokkade herkend/);
  // Zonder blokkade-gegevens in de reden (bijvoorbeeld een oud bronstatus.json) blijft de uitleg voorzichtig.
  assert.doesNotMatch(duiding({ categorie: "vaste-blokkade" }, {}).oorzaak, /gaat niet vanzelf over/);
});

// ---------------------------------------------------------------- bronstatus en melding
test("bronstatus en melding: een aanhoudende blokkade krijgt een eigen, duidelijke uitleg en geen automatische herstelpoging", () => {
  const status = { bronnen: { zb: blokTellers({ opeenvolgend: 6, sindsUren: 40 }) } };
  const view = bouwBronstatus({ bronnen: [{ id: "zb", naam: "PRO Zaanstad", type: "generieke-lijst", url: "https://x.nl/nieuws/" }], status, vorige: null, records: [], nu: NU, kan: () => ({ herstellen: true, verwijderen: true }) });
  const b = view.bronnen.zb;
  assert.equal(b.status, "stuk");
  assert.equal(b.reden.categorie, "vaste-blokkade");
  assert.equal(b.reden.blokkade.aanhoudend, true);
  assert.match(b.reden.oorzaak, /geen storing/);

  const { aanmaken, herstel } = melding.bepaalActies({ view, openIssues: [], bestaandeIds: ["zb"], uur: melding.HERSTEL_UUR_UTC });
  assert.equal(herstel.length, 0, "een herstelpoging lost een bewuste blokkade niet op");
  assert.equal(aanmaken.length, 1);
  assert.match(aanmaken[0].body, /Bewuste blokkade, geen storing/);
  assert.match(aanmaken[0].body, /Zekerheid: bevestigd/);
  assert.match(aanmaken[0].body, /Aanhoudend: ja/);
  assert.match(aanmaken[0].body, /cf-mitigated: challenge/);

  // Een kale 403 blijft werken zoals vroeger: eerst een herstelpoging.
  const kaalStatus = { bronnen: { zk: { laatsteScrape: uurTerug(0), gevonden: 0, opeenvolgendFout: 3, opeenvolgendLeeg: 3, laatsteFout: { tijd: uurTerug(0), bericht: "HTTP 403 voor https://y.nl/" } } } };
  const kaalView = bouwBronstatus({ bronnen: [{ id: "zk", naam: "Kaal", type: "generieke-lijst", url: "https://y.nl/" }], status: kaalStatus, vorige: null, records: [], nu: NU, kan: () => ({ herstellen: true, verwijderen: true }) });
  assert.deepEqual(melding.bepaalActies({ view: kaalView, openIssues: [], bestaandeIds: ["zk"], uur: melding.HERSTEL_UUR_UTC }).herstel, ["zk"]);
});

// ---------------------------------------------------------------- de hele run
const schoneMap = () => {
  fs.rmSync(map, { recursive: true, force: true });
  fs.mkdirSync(map);
};
const geenTekst = async () => {};
const laatsteLog = (onderdeel) => leesData(map, "log.json").runs.at(-1).onderdelen[onderdeel];

// Een scraper zoals de generieke-lijst-scraper: haalt de bron-url echt op via haalOp, en meldt een mislukking alleen als
// foutregel (console.error) met een lege lijst, zonder de fout verder door te geven.
const scrapeViaHaalOp = (doelId) => async (lijst) => {
  const bron = lijst.find((b) => b.id === doelId);
  assert.ok(bron, `${doelId} hoort aan de beurt te zijn`);
  try {
    await hulp.haalOp(bron.url, 1, { stil: true });
  } catch (fout) {
    console.error(`[${bron.id}] Generieke lijst-scraper mislukt: ${fout.message}${hulp.oorzaakTekst(fout)}`);
  }
  return [];
};

test("de hele run: Cloudflare-blokkade wordt bewaard met bewijs, telt door, en een gelukte run wist ze", async () => {
  schoneMap();
  const env = { NHANP_ALLES: "1" };
  const start = new Date("2026-12-20T08:00:00Z");
  const uur = (n) => new Date(start.getTime() + n * 3600e3);

  global.fetch = async () => CLOUDFLARE();
  await z.draai({ nu: uur(0), apiKey: null, env, scrape: scrapeViaHaalOp("nh-cultuur"), haalTekst: geenTekst });
  let bron = leesData(map, "status.json").bronnen["nh-cultuur"];
  assert.equal(bron.blokkade.soort, "cloudflare-uitdaging");
  assert.equal(bron.blokkade.leverancier, "Cloudflare");
  assert.equal(bron.blokkade.zekerheid, "bevestigd");
  assert.match(bron.blokkade.bewijs, /cf-mitigated: challenge/);
  assert.equal(bron.blokkade.opeenvolgend, 1);
  assert.equal(bron.blokkade.sinds, uur(0).toISOString());

  const log = laatsteLog("bronnen");
  assert.equal(log.tellers.blokkade, 1);
  assert.ok(log.regels.some((r) => r.includes("[nh-cultuur] BLOKKADE Cloudflare cloudflare-uitdaging") && r.includes("zekerheid: bevestigd")), "een eigen logregel met het bewijs");

  await z.draai({ nu: uur(1), apiKey: null, env, scrape: scrapeViaHaalOp("nh-cultuur"), haalTekst: geenTekst });
  await z.draai({ nu: uur(26), apiKey: null, env, scrape: scrapeViaHaalOp("nh-cultuur"), haalTekst: geenTekst });
  bron = leesData(map, "status.json").bronnen["nh-cultuur"];
  assert.equal(bron.blokkade.opeenvolgend, 3);
  assert.equal(bron.blokkade.sinds, uur(0).toISOString(), "'sinds' blijft het begin van de reeks");

  // Het oordeel zoals de bronstatus het straks laat zien:
  const oordeel = beoordeelBron({ tellers: bron, bron: {}, nu: uur(26) });
  assert.equal(oordeel.status, "stuk");
  assert.equal(oordeel.reden.blokkade.aanhoudend, true);

  // Een tijdelijke serverfout is GEEN blokkade en begint de reeks opnieuw.
  global.fetch = async () => antwoord(503, { server: "cloudflare", "cf-ray": "x" }, "");
  await z.draai({ nu: uur(27), apiKey: null, env, scrape: scrapeViaHaalOp("nh-cultuur"), haalTekst: geenTekst });
  bron = leesData(map, "status.json").bronnen["nh-cultuur"];
  assert.equal(bron.blokkade, undefined, "een 503 is een storing, geen bewuste blokkade");
  assert.equal(bron.opeenvolgendFout, 4);

  // Daarna werkt de site weer: ook dan geen blokkade meer.
  global.fetch = async () => antwoord(200, {}, "<html>ok</html>");
  await z.draai({ nu: uur(28), apiKey: null, env, scrape: scrapeViaHaalOp("nh-cultuur"), haalTekst: geenTekst });
  bron = leesData(map, "status.json").bronnen["nh-cultuur"];
  assert.equal(bron.blokkade, undefined);
  assert.equal(bron.opeenvolgendFout, 0);
});

test("de hele run: een kale 403 (geen Cloudflare-kenmerken) wordt niet als bewuste blokkade vastgelegd", async () => {
  schoneMap();
  global.fetch = async () => antwoord(403, { server: "nginx" }, "Forbidden");
  await z.draai({ nu: new Date("2026-12-20T08:00:00Z"), apiKey: null, env: { NHANP_ALLES: "1" }, scrape: scrapeViaHaalOp("nh-cultuur"), haalTekst: geenTekst });
  const bron = leesData(map, "status.json").bronnen["nh-cultuur"];
  assert.equal(bron.blokkade, undefined);
  assert.equal(bron.opeenvolgendFout, 1);
});
