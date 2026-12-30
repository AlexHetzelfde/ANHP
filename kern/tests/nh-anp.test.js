const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const { tijdelijkeDataMap, leesData, geminiAntwoord } = require("./helpers");
const map = tijdelijkeDataMap(); // vóór het laden van nh-anp.js
const z = require("../nh-anp");
const g = require("../ai/gemini");

const origineleFetch = global.fetch;
test.afterEach(() => { global.fetch = origineleFetch; });

const nu = new Date();
const ruw = (extra) => ({ bronNaam: "Bron", gepubliceerdOp: nu.toISOString(), ...extra });
const BRAND = ruw({
  bronId: "bekendmakingen",
  url: "https://voorbeeld.nl/brand",
  titel: "Uitslaande brand aan de Annemoonstraat 30",
  samenvatting: "Bij een uitslaande brand aan de Annemoonstraat 30 in Zaandam zijn 3 gewonden gevallen en zijn 12 bewoners geëvacueerd, meldt de brandweer vanochtend.",
});
const WETHOUDER = ruw({
  bronId: "testbron",
  url: "https://voorbeeld.nl/wethouder",
  titel: "Wethouder stapt op na integriteitsonderzoek",
  samenvatting: "De Zaanse wethouder stapt op na een integriteitsonderzoek naar het bestuur van de gemeente Zaanstad. De raad komt donderdag bijeen om erover te praten.",
});
const scrape = async () => [BRAND, WETHOUDER];
const geenTekst = async () => {};

test("quotumdag volgt de Amerikaanse westkust en de reset ligt in de toekomst", () => {
  const dag = z.quotumDag(new Date("2026-10-29T07:00:00Z")); // 00:00 PDT
  assert.equal(dag, "2026-10-29");
  assert.equal(z.quotumDag(new Date("2026-10-29T06:59:00Z")), "2026-10-28");
  const reset = z.volgendeQuotumReset(new Date("2026-10-29T10:00:00Z"));
  assert.equal(reset, "2026-10-30T07:00:00.000Z");
});

test("wachttijd na een 429: dagquotum tot de reset, anders de genoemde tijd", () => {
  const t = new Date("2026-10-29T10:00:00Z");
  assert.equal(z.wachtTotNaQuotum("HTTP 429: free tier, limit 20, per day. retry in 12h", t), "2026-10-30T07:00:00.000Z");
  assert.equal(z.wachtTotNaQuotum("HTTP 429: retry in 2m30s.", t), new Date(t.getTime() + 150000 + 60000).toISOString());
  assert.equal(z.wachtTotNaQuotum("HTTP 429", t), new Date(t.getTime() + 3600000).toISOString());
});

test("een bron die steeds een FOUT geeft komt minder vaak aan de beurt; leeg zijn alleen is daarvoor geen reden", () => {
  const snel = { id: "x", soort: "nieuws" };
  const min = (ms) => ms / 60000;
  assert.equal(min(z.bronInterval(snel, { opeenvolgendFout: 0 })), 25);
  assert.equal(min(z.bronInterval(snel, { opeenvolgendFout: 2 })), 25);
  assert.equal(min(z.bronInterval(snel, { opeenvolgendFout: 3 })), 50);
  assert.equal(min(z.bronInterval(snel, { opeenvolgendFout: 4 })), 100);
  assert.ok(min(z.bronInterval(snel, { opeenvolgendFout: 50 })) <= 360);
  assert.equal(min(z.bronInterval(snel, { opeenvolgendLeeg: 50 })), 25, "leeg zonder fout: het ritme beslist, niet de lege teller");
  assert.equal(min(z.bronInterval({ id: "y", soort: "agenda" }, { opeenvolgendLeeg: 9 })), 20 * 60);
  assert.equal(min(z.bronInterval({ id: "y", rustig: true }, {})), 25, "het oude vlaggetje rustig bepaalt het interval niet meer");
});

test("een run zonder API-sleutel levert tags, checklists en alleen de eigen bestanden", async () => {
  const r = await z.draai({ nu, apiKey: null, env: {}, scrape, haalTekst: geenTekst });
  const b = Object.fromEntries(r.records.map((x) => [x.bronId, x]));
  assert.equal(b.bekendmakingen.rubriek, "112");
  assert.equal(b.bekendmakingen.checklist.evacuatieOfNlAlert, true);
  assert.equal(b.testbron.checklist.bestuurlijkeCrisis, true);
  assert.deepEqual(fs.readdirSync(map).filter((n) => n !== "detaildatums.json" && n !== "gezien.json").sort(), ["agenda.json", "berichten.json", "agenda-voortgang.json", "evenementen-register.json", "besluitenlijsten.json", "bronstatus.json", "dossiers.json", "log.json", "samengesteld.json", "status.json", "stubs.json", "teksten", "verslagen.json"].sort()); // sorteren aan beide kanten (de volgorde hangt van de namen af); geen pitchbestanden; detaildatums.json hoort er alleen bij als een bron datumVanDetail heeft en gezien.json alleen als een bron datumModus eerste-gezien heeft (nu evean-nieuws): die twee tellen hier dus niet mee; teksten bewaart de tekst van berichten met een datum-signaal
  const status = leesData(map, "status.json");
  assert.equal(status.gemini.gebruikt, 0);
});

test("bronstatus telt per bron de verwerkingsstappen en maakt dubbele scraperresultaten zichtbaar", async () => {
  fs.rmSync(map, { recursive: true, force: true }); fs.mkdirSync(map);
  const dubbel = { ...BRAND };
  await z.draai({ nu, apiKey: null, env: {}, scrape: async () => [BRAND, dubbel], haalTekst: geenTekst });
  const bronstatus = leesData(map, "bronstatus.json");
  const verwerking = bronstatus.bronnen.bekendmakingen.diagnostiek.verwerking;
  assert.equal(verwerking.opgehaald, 2);
  assert.equal(verwerking.uniekNaSamenvoegen, 1);
  assert.equal(verwerking.naAgendaFilter, 1);
  assert.equal(verwerking.binnenPublicatievenster, 1);
  assert.equal(verwerking.naToekomstfilter, 1);
  assert.equal(verwerking.detailNodig, 1);
  assert.equal(verwerking.detailBinnenLimiet, 1);
  assert.equal(verwerking.inBerichtplanning, 1);
  assert.equal(verwerking.ongewijzigd, 0);
});

test("een run met AI telt verzoeken, bewaart de kwaliteit en kiest de tag", async () => {
  fs.rmSync(map, { recursive: true, force: true }); fs.mkdirSync(map);
  let aanroepen = 0;
  global.fetch = async (u, o) => {
    aanroepen++;
    const p = JSON.parse(o.body).contents[0].parts[0].text;
    const n = (p.match(/^BRON \d+:/gm) || []).length;
    const analyse = p.includes("Je analyseert");
    return geminiAntwoord({
      resultaten: Array.from({ length: n }, (_, i) =>
        analyse
          ? { nr: i + 1, tag: "GEM", checklist: { bestuurlijkeCrisis: true }, agendapunten: [] }
          : { nr: i + 1, kop: "Brand aan de Annemoonstraat 30 in Zaandam", tekst: "Bij een brand zijn 3 gewonden gevallen. 12 bewoners zijn geëvacueerd.", prio: 3, tag: "112", checklist: { gevaar: true, gewondenOfDoden: true, betrokkenen: 12 }, agendapunten: [] }
      ),
    });
  };
  const r = await z.draai({ nu, apiKey: "sleutel", env: {}, scrape, haalTekst: geenTekst, schrijf: g.schrijfMeldingen });
  assert.equal(aanroepen, 2); // één batch "volledig", één batch "analyse"
  const status = leesData(map, "status.json");
  assert.equal(status.gemini.gebruikt, 2);
  assert.equal(status.gemini.dag, z.quotumDag(nu));
  const dag = Object.values(status.kwaliteit)[0];
  assert.equal(dag.verzoeken, 2);
  assert.equal(dag.ok, 1);
  assert.equal(dag.analyseOk, 1);
  assert.equal(dag.tagAi, 2);
  const b = Object.fromEntries(r.records.map((x) => [x.bronId, x]));
  assert.equal(b.bekendmakingen.ai, true);
  assert.equal(b.bekendmakingen.tagBron, "ai");
  assert.equal(b.testbron.rubriek, "GEM");
  assert.equal(b.testbron.tekst, null); // andermans artikel wordt nooit herschreven
});

test("na een 429 wacht NH-ANP tot de quotumreset en slaat de AI daarna over", async t => {
  // De run, de modelklok en de testberichten moeten dezelfde quotumdag gebruiken.
  // Een echte klok vóór de reset en een gesimuleerde middag liggen op verschillende dagen.
  t.mock.timers.enable({ apis:["Date"], now:Date.parse("2026-12-30T12:00:00Z") });
  const nu = new Date();
  const scrape = async () => [BRAND, WETHOUDER].map(b => ({...b, gepubliceerdOp:nu.toISOString()}));
  fs.rmSync(map, { recursive: true, force: true }); fs.mkdirSync(map);
  let aanroepen = 0;
  global.fetch = async () => { aanroepen++; return { ok: false, status: 429, json: async () => ({ error: { message: "free tier, limit 20, per day" } }) }; };
  await z.draai({ nu, apiKey: "sleutel", env: {}, scrape, haalTekst: geenTekst, schrijf: g.schrijfMeldingen });
  const eerste = aanroepen;
  assert.ok(eerste >= 1);
  const status = leesData(map, "status.json");
  assert.equal(status.gemini.gebruikt, 0); // een mislukt verzoek telt niet
  assert.equal(status.gemini.wachtTot, null);
  assert.equal(status.gemini.wachtPerKlasse.licht, z.volgendeQuotumReset(nu));
  assert.equal(status.gemini.wachtPerKlasse.zwaar, null);
  // Volgende run, een nieuw bericht: geen AI-aanroep meer.
  t.mock.timers.setTime(nu.getTime() + 1800000);
  const NIEUW = ruw({ bronId: "bekendmakingen", url: "https://voorbeeld.nl/nieuw", titel: "Nieuw bericht", samenvatting: "x".repeat(200), gepubliceerdOp:new Date().toISOString() });
  await z.draai({ nu: new Date(), apiKey: "sleutel", env: {}, scrape: async () => [NIEUW], haalTekst: geenTekst, schrijf: g.schrijfMeldingen });
  assert.equal(aanroepen, eerste);
  // Berichten blijven in de stroom, met tag en zonder AI.
  assert.ok(leesData(map, "berichten.json").berichten.length >= 3);
});

test("er is geen eigen dagcap: alle berichten gaan naar de AI, ook met een oude NHANP_DAGCAP", async () => {
  fs.rmSync(map, { recursive: true, force: true }); fs.mkdirSync(map);
  let aanroepen = 0;
  global.fetch = async (u, o) => { aanroepen++; const n = (JSON.parse(o.body).contents[0].parts[0].text.match(/^BRON \d+:/gm) || []).length; return geminiAntwoord({ resultaten: Array.from({ length: n }, (_, i) => ({ nr: i + 1, kop: "k", tekst: "t", prio: 3, checklist: {}, agendapunten: [] })) }); };
  const veel = Array.from({ length: 30 }, (_, i) => ruw({ bronId: "bekendmakingen", url: `https://voorbeeld.nl/${i}`, titel: `Bericht ${i}`, samenvatting: "y".repeat(200) }));
  await z.draai({ nu, apiKey: "sleutel", env: { NHANP_DAGCAP: "2", NHANP_RUNCAP: "5" }, scrape: async () => veel, haalTekst: geenTekst, schrijf: g.schrijfMeldingen });
  assert.ok(aanroepen > 2, `verwachtte meer dan 2 verzoeken, kreeg ${aanroepen}`);
  assert.equal(leesData(map, "status.json").gemini.gebruikt, aanroepen);
});

test("een oud bericht met een oude rubriekcode wordt omgezet naar een tag", () => {
  const oud = z.migreerBericht({ id: "a-v1", groepId: "a", url: "u", kop: "Rechtbank doet uitspraak", rubriek: "BES", bronId: "rechtspraak-noord-holland", herkomst: "officieel", gecontroleerdOp: "2026-10-01T00:00:00Z" });
  assert.equal(oud.rubriek, "REC");
  assert.ok(oud.tagBron);
  const agenda = z.migreerAgendaItem({ id: "x", kop: "Concert", rubriek: "BES", bronId: "nh-cultuur", relevantie: { zichtbaar: true }, afkomst: "bron" });
  assert.equal(agenda.rubriek, "CUL");
});

test("dossiers: vijf verhalen over een onderwerp worden een dossier met één AI-controle", async () => {
  fs.rmSync(map, { recursive: true, force: true }); fs.mkdirSync(map);
  const vragen = [];
  global.fetch = async (u, o) => {
    const prompt = JSON.parse(o.body).contents[0].parts[0].text;
    vragen.push(prompt);
    if (prompt.includes("doorlopend onderwerp")) {
      return geminiAntwoord({ dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug"], horenErbij: [1, 2, 3, 4, 5] });
    }
    const n = (prompt.match(/^BRON \d+:/gm) || []).length;
    return geminiAntwoord({ resultaten: Array.from({ length: n }, (_, i) => ({ nr: i + 1, onvoldoende: true })) });
  };
  const dag = 24 * 3600 * 1000;
  // De stubs van drie berichten uit eerdere dagen staan al in het bestand van een vorige run.
  const stub = (g, kop, dagenGeleden, b = "testbron") => [g, { g, u: `https://voorbeeld.nl/${g}`, k: kop, bt: "", b, n: b, t: new Date(nu.getTime() - dagenGeleden * dag).toISOString(), c: null, r: "VER" }];
  fs.writeFileSync(`${map}/stubs.json`, JSON.stringify({ versie: 1, items: Object.fromEntries([
    stub("oud1", "Busbrug in Zaandam blijft dicht na nieuwe schade", 3),
    stub("oud2", "Raad wil antwoorden over vertraging van de busbrug", 2, "nh-actueel"),
    stub("oud3", "Fietsers boos over omleiding rond de busbrug", 2),
  ]) }));
  const brug = (nr, titel, bronId = "testbron") => ruw({ bronId, url: `https://voorbeeld.nl/busbrug-${nr}`, titel, samenvatting: `${titel}. `.repeat(12) });
  const env = { NHANP_DOSSIER_MODUS: "aan" };
  await z.draai({
    nu, apiKey: "sleutel", env, haalTekst: geenTekst, schrijf: g.schrijfMeldingen,
    scrape: async () => [
      brug(4, "Aannemer verwacht busbrug pas in het voorjaar open"),
      brug(5, "Provincie schiet te hulp bij kosten van de busbrug", "nh-actueel"),
    ],
  });
  assert.equal(vragen.filter((v) => v.includes("doorlopend onderwerp")).length, 1);
  const dossiers = leesData(map, "dossiers.json");
  assert.equal(dossiers.modus, "aan");
  assert.equal(dossiers.dossiers.length, 1);
  assert.equal(dossiers.dossiers[0].naam, "Busbrug Zaandam");
  assert.equal(dossiers.dossiers[0].items.length, 5);
  assert.equal(Object.keys(leesData(map, "stubs.json").items).length, 5);
  const log = leesData(map, "log.json");
  assert.equal(log.runs.at(-1).onderdelen.dossiers.tellers.nieuweDossiers, 1);
  assert.ok(leesData(map, "status.json").gemini.gebruikt >= 1);

  // een volgende run: het dossier blijft, er komt geen tweede AI-controle
  await z.draai({ nu: new Date(nu.getTime() + 1800000), apiKey: "sleutel", env, haalTekst: geenTekst, schrijf: g.schrijfMeldingen, scrape: async () => [] });
  assert.equal(vragen.filter((v) => v.includes("doorlopend onderwerp")).length, 1);
  assert.equal(leesData(map, "dossiers.json").dossiers[0].items.length, 5);
});

test("dossiers: NHANP_DOSSIER_MODUS uit rekent niets uit, maar de bestanden bestaan voor de commitstap", async () => {
  fs.rmSync(map, { recursive: true, force: true }); fs.mkdirSync(map);
  await z.draai({ nu, apiKey: null, env: { NHANP_DOSSIER_MODUS: "uit" }, scrape, haalTekst: geenTekst });
  assert.deepEqual(leesData(map, "dossiers.json"), { dossiers: [], afgewezen: {}, modus: "uit" });
  assert.deepEqual(leesData(map, "stubs.json"), { items: {} });
});


// Een datum in het Nederlands, een paar dagen na "nu" ("dinsdag 17 november"), onafhankelijk van de
// taalinstellingen van de machine.
const WEEKDAGEN_NL = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];
const MAANDEN_NL = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
function datumOverDagen(dagen) {
  const doel = new Date(nu.getTime() + dagen * 24 * 60 * 60 * 1000);
  const [j, m, d] = doel.toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" }).split("-").map(Number);
  return `${WEEKDAGEN_NL[new Date(Date.UTC(j, m - 1, d)).getUTCDay()]} ${d} ${MAANDEN_NL[m - 1]}`;
}

test("de agenda-stap: een bericht met een toekomstige datum krijgt een agendapunt en een voortgangsregel", async () => {
  fs.rmSync(map, { recursive: true, force: true }); fs.mkdirSync(map);
  const datum = datumOverDagen(3);
  const INLOOP = ruw({
    bronId: "testbron",
    url: "https://voorbeeld.nl/inloop",
    titel: "Inloopavond over de nieuwe Vaartbrug",
    samenvatting: `Er is een inloopavond over de nieuwe Vaartbrug op ${datum} om 19.30 uur in Wijkcentrum De Brug. Bewoners kunnen vragen stellen aan de projectleider van de gemeente.`,
  });
  const GEEN_DATUM = ruw({
    bronId: "testbron",
    url: "https://voorbeeld.nl/geen-datum",
    titel: "Gemeente onderzoekt nieuwe fietsroutes",
    samenvatting: "De gemeente onderzoekt welke fietsroutes in de komende jaren moeten worden verbeterd. Er is nog geen besluit genomen over de volgorde van de wegen.",
  });
  const gevraagd = [];
  const signaleerAgenda = async (items) => {
    gevraagd.push(...items.map((i) => i.id));
    const m = new Map();
    m.verzoeken = 1;
    for (const it of items) {
      m.set(it.id, { agendapunten: [{ titel: "Inloopavond Vaartbrug", datumTekst: datum, tijd: "19.30 uur", eindtijd: null, plaats: "Wijkcentrum De Brug" }] });
    }
    return m;
  };
  const r = await z.draai({ nu, apiKey: null, env: {}, scrape: async () => [INLOOP, GEEN_DATUM], haalTekst: geenTekst, signaleerAgenda });

  const inloop = r.records.find((x) => x.url === INLOOP.url);
  const geen = r.records.find((x) => x.url === GEEN_DATUM.url);
  assert.deepEqual(gevraagd, [inloop.id], "alleen het bericht met een datum gaat naar de AI");
  assert.equal(inloop.agendapunten.length, 1);
  assert.equal(inloop.agendapuntenBron, "ai");
  assert.equal(geen.agendapunten, undefined);

  const voortgang = leesData(map, "agenda-voortgang.json");
  assert.equal(voortgang.items[inloop.id].status, "klaar");
  assert.equal(voortgang.items[geen.id].status, "geen-signaal");
  assert.ok(leesData(map, "agenda.json").items.some((i) => i.kop === "Inloopavond Vaartbrug"), "het punt staat in de agenda");
  assert.equal(r.samenvatting.agendaSignalering.klaar, 1);
});
