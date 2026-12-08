const test = require("node:test");
const assert = require("node:assert/strict");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap(); // vóór het laden van nh-anp.js
const { beoordeelBron, LIJST, LEEG, FOUT_STUK } = require("../bronstatus/beoordeel");
const { classificeer } = require("../bronstatus/classificeer");
const { bouwBronstatus } = require("../bronstatus");
const melding = require("../bronstatus/melding");
const leesverslag = require("../basis/leesverslag");
const { geldigeTypes } = require("../scrapers/scraper-register");
const z = require("../nh-anp");

const tel = (extra) => ({ laatsteScrape: "2026-12-01T10:00:00Z", gevonden: 0, opeenvolgendLeeg: 0, opeenvolgendFout: 0, ...extra });
// Een bron die zijn lijst meldt.
const lijstTel = (extra) => tel({ meldtLijst: true, gezien: 40, opeenvolgendZonderLijst: 0, laatsteLijstGelezen: "2026-12-01T10:00:00Z", ...extra });

// ---------------------------------------------------------------- het verslag zelf
test("leesverslag: melden, opvragen en wissen; rommel wordt 0, niet gemeld is null", () => {
  assert.equal(leesverslag.neemGelezen("a"), null, "niets gemeld");
  leesverslag.meldGelezen("a", 87);
  assert.equal(leesverslag.neemGelezen("a"), 87);
  leesverslag.meldGelezen("a", 0);
  assert.equal(leesverslag.neemGelezen("a"), 0, "0 rijen is gemeld, en dus niet null");
  leesverslag.meldGelezen("b", undefined);
  leesverslag.meldGelezen("c", -4);
  leesverslag.meldGelezen("d", "veel");
  assert.deepEqual(["b", "c", "d"].map(leesverslag.neemGelezen), [0, 0, 0]);
  leesverslag.vergeetGelezen(["a", "b", "c", "d"]);
  assert.deepEqual(["a", "b", "c", "d"].map(leesverslag.neemGelezen), [null, null, null, null]);
});

test("elk type dat zijn lijst meldt, bestaat ook echt als scraper", () => {
  for (const type of leesverslag.MELDT_LIJST_TYPES) {
    assert.ok(geldigeTypes().includes(type), `${type} staat niet in het scraper-register`);
  }
  assert.equal(leesverslag.meldtLijst("moties"), true);
  assert.equal(leesverslag.meldtLijst("rss"), false);
});

// ---------------------------------------------------------------- beoordelen
test("de situatie van 1 december: veel scrapes zonder nieuw bericht, maar de lijst wordt gelezen = gezond", () => {
  // Zo stonden moties (42), schriftelijke vragen (31) en camera (537) erbij toen ze "stuk" heetten.
  for (const leeg of [42, 31, 537]) {
    const r = beoordeelBron({ tellers: lijstTel({ opeenvolgendLeeg: leeg }), bron: {} });
    assert.equal(r.status, "gezond", `${leeg} lege scrapes`);
    assert.equal(r.reden, null);
  }
  // Zonder de lijstmelding was dezelfde bron stuk: dit is precies wat er verbetert.
  assert.equal(beoordeelBron({ tellers: tel({ opeenvolgendLeeg: 42 }), bron: {} }).status, "stuk");
});

test("een lijst zonder één rij: let op na 3 scrapes, stuk na 10, ook voor een rustige bron", () => {
  const status = (n, bron = {}) => beoordeelBron({ tellers: lijstTel({ gezien: 0, opeenvolgendZonderLijst: n }), bron }).status;
  assert.equal(status(LIJST.letOp - 1), "gezond");
  assert.equal(status(LIJST.letOp), "letop");
  assert.equal(status(LIJST.stuk - 1), "letop");
  assert.equal(status(LIJST.stuk), "stuk");
  assert.equal(status(LIJST.stuk, { rustig: true }), "stuk", "rustig geldt voor nieuws, niet voor het kunnen lezen van de lijst");
  assert.ok(LIJST.stuk < LEEG.rustig.stuk);
});

test("de reden van een onleesbare lijst is eigen taal, geen 'niets gevonden'", () => {
  const r = beoordeelBron({
    tellers: lijstTel({ gezien: 0, opeenvolgendZonderLijst: LIJST.stuk, laatsteLijstGelezen: "2026-11-20T08:00:00Z" }),
    bron: {},
  });
  assert.equal(r.status, "stuk");
  assert.equal(r.reden.categorie, "lijst-leeg");
  assert.equal(r.reden.tijdelijk, false);
  assert.match(r.reden.tekst, /geen enkele rij/);
  assert.equal(r.reden.aantal, LIJST.stuk);
  assert.equal(r.reden.laatsteLijstGelezen, "2026-11-20T08:00:00Z");
});

test("een bekende foutmelding blijft de aanwijzing bij een onleesbare lijst", () => {
  const r = beoordeelBron({
    tellers: lijstTel({
      gezien: 0,
      opeenvolgendZonderLijst: LIJST.stuk,
      laatsteFout: { bericht: "RSS-feed ophalen mislukt: HTTP 403", tijd: "2026-12-01T05:15:00Z" },
    }),
    bron: {},
  });
  assert.equal(r.status, "stuk");
  assert.equal(r.reden.hint.categorie, "geblokkeerd");
});

test("fouten tellen nog steeds: een lijstbron met drie fouten achter elkaar is stuk", () => {
  const fout = { bericht: "RSS-feed ophalen mislukt: HTTP 403", tijd: "2026-12-01T10:00:00Z" };
  const een = beoordeelBron({ tellers: lijstTel({ gezien: 0, opeenvolgendFout: 1, opeenvolgendZonderLijst: 1, laatsteFout: fout }), bron: {} });
  assert.equal(een.status, "letop");
  assert.equal(een.reden.categorie, "geblokkeerd");
  const drie = beoordeelBron({ tellers: lijstTel({ gezien: 0, opeenvolgendFout: FOUT_STUK, opeenvolgendZonderLijst: FOUT_STUK, laatsteFout: fout }), bron: {} });
  assert.equal(drie.status, "stuk");
  assert.equal(drie.reden.categorie, "geblokkeerd");
});

test("een enkele misser (één scrape zonder lijst) maakt een lijstbron niet ongezond", () => {
  assert.equal(beoordeelBron({ tellers: lijstTel({ gezien: 0, opeenvolgendZonderLijst: 1 }), bron: {} }).status, "gezond");
});

test("bronnen die hun lijst niet melden worden nog precies zo beoordeeld als voorheen", () => {
  const normaal = (n) => beoordeelBron({ tellers: tel({ opeenvolgendLeeg: n }), bron: {} }).status;
  assert.equal(normaal(LEEG.normaal.letOp - 1), "gezond");
  assert.equal(normaal(LEEG.normaal.letOp), "letop");
  assert.equal(normaal(LEEG.normaal.stuk), "stuk");
  assert.equal(beoordeelBron({ tellers: tel({ opeenvolgendLeeg: LEEG.rustig.stuk }), bron: { rustig: true } }).status, "stuk");
  assert.equal(classificeer(null).categorie, "leeg", "de bestaande categorie 'leeg' blijft bestaan");
});

// ---------------------------------------------------------------- view en issue
test("de bronstatus-view geeft de lijstgegevens door, alleen voor bronnen die ze melden", () => {
  const bronnen = [
    { id: "lijstbron", naam: "Lijstbron", type: "moties", url: "https://a.nl" },
    { id: "gewoon", naam: "Gewoon", type: "rss", url: "https://b.nl" },
  ];
  const status = { bronnen: { lijstbron: lijstTel({ gezien: 55, opeenvolgendLeeg: 42 }), gewoon: tel({ gevonden: 3 }) } };
  const v = bouwBronstatus({ bronnen, status, vorige: null, records: [], nu: new Date("2026-12-01T10:00:00Z"), kan: () => ({ herstellen: false, verwijderen: false }) });
  assert.equal(v.bronnen.lijstbron.status, "gezond");
  assert.equal(v.bronnen.lijstbron.meldtLijst, true);
  assert.equal(v.bronnen.lijstbron.gezien, 55);
  assert.equal(v.bronnen.lijstbron.opeenvolgendZonderLijst, 0);
  assert.equal(v.bronnen.lijstbron.laatsteLijstGelezen, "2026-12-01T10:00:00Z");
  assert.equal(v.bronnen.gewoon.meldtLijst, undefined);
  assert.equal(v.bronnen.gewoon.gezien, undefined);
});

test("het issue van een onleesbare lijst noemt wanneer de lijst voor het laatst gelezen is", () => {
  const b = {
    id: "lijstbron", naam: "Lijstbron", url: "https://a.nl", status: "stuk", sinds: "2026-12-01T10:00:00Z", laatsteSucces: null,
    laatsteScrape: "2026-12-01T11:00:00Z", opeenvolgendFout: 0, opeenvolgendLeeg: 12, laatsteBericht: null,
    meldtLijst: true, gezien: 0, laatsteLijstGelezen: "2026-11-20T08:00:00Z", opeenvolgendZonderLijst: 10,
    reden: { categorie: "lijst-leeg", tekst: "geen enkele rij" }, kan: { herstellen: false, verwijderen: false },
  };
  const tekst = melding.maakIssueTekst(b);
  assert.match(tekst, /Lijst voor het laatst gelezen/);
  assert.match(tekst, /0 rij\(en\) gezien/);
  assert.match(tekst, /10 keer achter elkaar geen enkele rij/);
  // Een gewone bron krijgt die regel niet.
  assert.doesNotMatch(melding.maakIssueTekst({ ...b, meldtLijst: undefined }), /Lijst voor het laatst gelezen/);
});

// ---------------------------------------------------------------- in de run
const NU = new Date("2026-12-01T10:00:00Z");
const geenTekst = async () => {};
const MOTIES = "zaanstad-moties"; // type moties: meldt zijn lijst, en wordt elke run opgehaald (nooitVertragen)

// Een run waarin alleen de moties-scraper iets meldt (en niets oplevert, zoals in een rustige week).
async function draaiMetMotiesLijst({ nu, rijen }) {
  const scrape = async () => {
    if (rijen !== null) leesverslag.meldGelezen(MOTIES, rijen);
    return [];
  };
  await z.draai({ nu, apiKey: null, env: {}, scrape, haalTekst: geenTekst, pauze: async () => {} });
  return {
    s: leesData(map, "status.json").bronnen[MOTIES],
    v: leesData(map, "bronstatus.json").bronnen[MOTIES],
  };
}

test("in de run: de lijst is gelezen maar er is geen nieuws = de teller voor nieuws loopt op, de bron blijft gezond", async () => {
  let uit;
  for (let i = 0; i < LEEG.normaal.stuk + 2; i++) {
    uit = await draaiMetMotiesLijst({ nu: new Date(NU.getTime() + i * 30 * 60 * 1000), rijen: 87 });
  }
  assert.ok(uit.s.opeenvolgendLeeg >= LEEG.normaal.stuk, "de oude teller loopt gewoon door");
  assert.equal(uit.s.meldtLijst, true);
  assert.equal(uit.s.gezien, 87);
  assert.equal(uit.s.opeenvolgendZonderLijst, 0);
  assert.ok(uit.s.laatsteLijstGelezen);
  assert.equal(uit.v.status, "gezond", "voorheen stond deze bron hier op 'stuk'");
  assert.equal(uit.v.gezien, 87);
});

test("in de run: geen enkele rij gezien, run na run = eerst let op, dan stuk, met de eigen reden", async () => {
  const start = new Date("2026-12-02T10:00:00Z").getTime();
  const uitkomsten = [];
  for (let i = 0; i < LIJST.stuk; i++) {
    const { s, v } = await draaiMetMotiesLijst({ nu: new Date(start + i * 30 * 60 * 1000), rijen: null }); // scraper meldt niets
    uitkomsten.push([s.opeenvolgendZonderLijst, v.status]);
  }
  assert.equal(uitkomsten[0][0], 1);
  assert.equal(uitkomsten[LIJST.letOp - 2][1], "gezond");
  assert.equal(uitkomsten[LIJST.letOp - 1][1], "letop");
  assert.equal(uitkomsten[LIJST.stuk - 1][1], "stuk");
  const { v } = await draaiMetMotiesLijst({ nu: new Date(start + 99 * 30 * 60 * 1000), rijen: 0 });
  assert.equal(v.status, "stuk");
  assert.equal(v.reden.categorie, "lijst-leeg");
  assert.ok(v.reden.laatsteLijstGelezen, "de laatste keer dat de lijst nog wel gelezen werd, blijft bewaard");
});

test("in de run: zodra de lijst weer gelezen wordt, is de bron meteen gezond en begint de teller opnieuw", async () => {
  const { s, v } = await draaiMetMotiesLijst({ nu: new Date("2026-12-05T10:00:00Z"), rijen: 12 });
  assert.equal(s.opeenvolgendZonderLijst, 0);
  assert.equal(s.gezien, 12);
  assert.equal(v.status, "gezond");
  assert.equal(v.reden, null);
});

test("in de run: bronnen die hun lijst niet melden krijgen geen lijstvelden", async () => {
  const s = leesData(map, "status.json").bronnen["bekendmakingen"];
  assert.ok(s, "bekendmakingen is gescrapet");
  assert.equal(s.meldtLijst, undefined);
  assert.equal(s.gezien, undefined);
  assert.equal(s.opeenvolgendZonderLijst, undefined);
});

test("in het runlogboek staat per lijstbron hoeveel rijen de scraper zag", async () => {
  await draaiMetMotiesLijst({ nu: new Date("2026-12-06T10:00:00Z"), rijen: 33 });
  const log = leesData(map, "log.json");
  const laatste = log.runs[log.runs.length - 1].onderdelen.bronnen;
  assert.equal(laatste.waarden.lijstGezien[MOTIES], 33);
});
