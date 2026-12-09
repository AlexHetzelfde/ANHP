// Ontdubbelen van de agenda: bron met bron (naam + datum), het nieuws-item dat leidend is en aangevuld wordt met
// het bronitem, en het weren van samenvattingsberichten via profiel.negeerUrlPatronen.

const test = require("node:test");
const assert = require("node:assert/strict");

const wire = require("../ai/wire");
const { valideerProfiel } = require("../gereedschap/valideer-configuratie");
const rubrieken = require("../basis/rubrieken");

const DAG_MS = 24 * 3600 * 1000;
const WAARHEEN = "waarheen-deorkaan-agenda";

function bronItem(o = {}) {
  const startDag = o.startDag || "2026-12-11";
  const eindDag = o.eindDag || startDag;
  const heeftTijd = o.heeftTijd === true;
  return {
    id: o.id || `b-${o.kop}-${startDag}`,
    url: o.url || `https://waarheen.example/agenda/${(o.kop || "x").toLowerCase().replace(/\W+/g, "-")}/`,
    kop: o.kop || "Kerstfeest bij Café Lamers",
    plaats: o.plaats || null,
    status: o.status || null,
    rubriek: "CUL",
    herkomst: "officieel",
    afkomst: "bron",
    bronId: o.bronId || WAARHEEN,
    bronNaam: o.bronNaam || "Waarheen",
    start: o.start || `${startDag}T${heeftTijd ? "19:00" : "00:00"}:00.000Z`,
    eind: o.eind || null,
    startDag,
    eindDag,
    doorlopend: eindDag > startDag,
    heeftTijd,
    tijdBron: heeftTijd ? "veld" : "geen",
    relevantie: { zichtbaar: o.zichtbaar !== false, regel: "alles", woorden: null, regelVersie: "x" },
    zichtbaar: o.zichtbaar !== false,
    inAfwachting: o.inAfwachting === true,
    laatstGezienOp: "2026-12-09T10:00:00.000Z",
  };
}

function nieuwsItem(o = {}) {
  const startDag = o.startDag || "2026-12-11";
  return {
    id: o.id || `n-${o.kop}-${startDag}`,
    url: o.url || "https://nieuws.example/artikel",
    kop: o.kop || "Kerstfeest bij Café Lamers",
    plaats: o.plaats || null,
    status: null,
    rubriek: "CUL",
    herkomst: "signaal",
    afkomst: "bericht",
    bronId: "nieuwsbron",
    bronNaam: "De Nieuwsbron",
    berichtId: o.berichtId || "bericht-1",
    start: o.start || `${startDag}T00:00:00.000Z`,
    eind: null,
    startDag,
    eindDag: startDag,
    doorlopend: false,
    heeftTijd: o.heeftTijd === true,
    tijdBron: o.heeftTijd ? "bericht" : "geen",
    relevantie: { zichtbaar: true, regel: "uit-bericht", woorden: null, regelVersie: "x" },
    zichtbaar: true,
    inAfwachting: false,
    zekerheid: "afgeleid",
    laatstGezienOp: "2026-12-09T10:00:00.000Z",
  };
}

// --- bron met bron: naam + datum ------------------------------------------------------------------------

test("dezelfde naam op dezelfde dag met een andere link is één evenement", () => {
  const teller = {};
  const uit = wire.ontdubbelAgenda([bronItem({ url: "https://a.example/1/" }), bronItem({ url: "https://a.example/1-2/" })], teller);
  assert.equal(uit.length, 1);
  assert.equal(teller.bronDubbel, 1);
});

test("dezelfde naam op een andere dag is een evenement dat vaker plaatsvindt: beide blijven", () => {
  const uit = wire.ontdubbelAgenda([bronItem({ startDag: "2026-12-11" }), bronItem({ startDag: "2026-12-18" })]);
  assert.equal(uit.length, 2);
});

test("hoofdletters, accenten, leestekens en emoji maken niets uit voor de naam", () => {
  const uit = wire.ontdubbelAgenda([bronItem({ kop: "Kerstfeest bij Café Lamers!" }), bronItem({ kop: "kerstfeest bij cafe lamers 🎄", url: "https://a.example/2/" })]);
  assert.equal(uit.length, 1);
});

test("ook twee verschillende bronnen met dezelfde naam op dezelfde dag worden één item", () => {
  const uit = wire.ontdubbelAgenda([bronItem({ bronId: "bron-a" }), bronItem({ bronId: "bron-b", url: "https://b.example/x/" })]);
  assert.equal(uit.length, 1);
});

test("twee sessies met dezelfde naam op dezelfde dag maar een andere begintijd zijn geen dubbel", () => {
  const uit = wire.ontdubbelAgenda([
    bronItem({ heeftTijd: true, start: "2026-12-11T10:00:00.000Z" }),
    bronItem({ heeftTijd: true, start: "2026-12-11T15:00:00.000Z", url: "https://a.example/middag/" }),
  ]);
  assert.equal(uit.length, 2);
});

test("een evenement van meer dagen en een item op een van die dagen met dezelfde naam zijn één evenement", () => {
  const uit = wire.ontdubbelAgenda([bronItem({ kop: "Winterfair", startDag: "2026-12-11", eindDag: "2026-12-14" }), bronItem({ kop: "Winterfair", startDag: "2026-12-12", url: "https://a.example/w2/" })]);
  assert.equal(uit.length, 1);
});

test("verschillende evenementen met een vergelijkbare naam blijven allebei staan", () => {
  const uit = wire.ontdubbelAgenda([bronItem({ kop: "Kinderdisco" }), bronItem({ kop: "Kinderdisco Zaandam", url: "https://a.example/kd/" })]);
  assert.equal(uit.length, 2);
});

test("van twee dubbelen blijft het zichtbare item staan en krijgt het wat het mist van het andere", () => {
  const verborgen = bronItem({ zichtbaar: false, heeftTijd: true, plaats: "Zaandam", url: "https://a.example/verborgen/" });
  const zichtbaar = bronItem({ url: "https://a.example/zichtbaar/" });
  // De volgorde van de invoer maakt niet uit.
  for (const invoer of [[verborgen, zichtbaar], [zichtbaar, verborgen]]) {
    const uit = wire.ontdubbelAgenda(invoer);
    assert.equal(uit.length, 1);
    assert.equal(uit[0].url, "https://a.example/zichtbaar/");
    assert.equal(uit[0].zichtbaar, true);
    assert.equal(uit[0].plaats, "Zaandam", "plaats komt uit het andere item");
    assert.equal(uit[0].heeftTijd, true, "de tijd komt uit het andere item");
  }
});

test("ontdubbelen verandert de invoer niet en geeft bij een tweede keer hetzelfde", () => {
  const invoer = [bronItem(), bronItem({ url: "https://a.example/2/" }), nieuwsItem({ kop: "Kerstfeest bij Café Lamers" })];
  const kopie = JSON.stringify(invoer);
  const eerst = wire.ontdubbelAgenda(invoer);
  assert.equal(JSON.stringify(invoer), kopie);
  assert.deepEqual(wire.ontdubbelAgenda(eerst), eerst);
});

// --- nieuws leidend -------------------------------------------------------------------------------------

test("een agendapunt uit het nieuws is leidend: het bronitem wordt verborgen en het nieuws-item aangevuld", () => {
  const teller = {};
  const bron = bronItem({ heeftTijd: true, plaats: "Café Lamers, Zaandam", status: "VERVALLEN", eind: "2026-12-11T22:00:00.000Z" });
  const nieuws = nieuwsItem({});
  const uit = wire.ontdubbelAgenda([bron, nieuws], teller);
  const n = uit.find((i) => i.afkomst === "bericht");
  const b = uit.find((i) => i.afkomst === "bron");
  assert.equal(n.zichtbaar, true);
  assert.equal(b.zichtbaar, false);
  assert.equal(b.verborgenDoor, "nieuws");
  assert.equal(b.samengevoegdMet, n.id);
  assert.equal(n.heeftTijd, true);
  assert.equal(n.start, bron.start);
  assert.equal(n.eind, bron.eind);
  assert.equal(n.plaats, "Café Lamers, Zaandam");
  assert.equal(n.status, "VERVALLEN");
  assert.equal(n.bronUrl, bron.url);
  assert.equal(n.bronAgendaNaam, "Waarheen");
  assert.equal(n.url, "https://nieuws.example/artikel", "de link van het nieuws-item zelf blijft");
  assert.equal(n.berichtId, "bericht-1");
  assert.equal(teller.metNieuwsSamengevoegd, 1);
});

test("wat het nieuws-item zelf heeft wordt niet overschreven", () => {
  const bron = bronItem({ heeftTijd: true, plaats: "Bronplaats", start: "2026-12-11T19:00:00.000Z" });
  const nieuws = nieuwsItem({ heeftTijd: true, plaats: "Eigen plaats", start: "2026-12-11T20:30:00.000Z" });
  const n = wire.ontdubbelAgenda([bron, nieuws]).find((i) => i.afkomst === "bericht");
  assert.equal(n.plaats, "Eigen plaats");
  assert.equal(n.start, "2026-12-11T20:30:00.000Z");
});

test("het nieuws-item verdwijnt niet als het bronitem door het agendafilter is verborgen", () => {
  const bron = bronItem({ zichtbaar: false });
  const uit = wire.ontdubbelAgenda([bron, nieuwsItem({})]);
  const n = uit.find((i) => i.afkomst === "bericht");
  assert.ok(n, "het nieuws-item staat er nog");
  assert.equal(n.zichtbaar, true);
  assert.equal(uit.find((i) => i.afkomst === "bron").verborgenDoor, "nieuws");
});

test("een tijd uit een bronitem dat op een andere dag begint komt niet mee", () => {
  const bron = bronItem({ kop: "Winterfair Zaandam", startDag: "2026-12-10", eindDag: "2026-12-14", heeftTijd: true });
  const nieuws = nieuwsItem({ kop: "Winterfair Zaandam", startDag: "2026-12-12" });
  const n = wire.ontdubbelAgenda([bron, nieuws]).find((i) => i.afkomst === "bericht");
  assert.equal(n.heeftTijd, false);
});

test("de evenementnaam als groot deel van de kop van het nieuws-item is genoeg om te koppelen", () => {
  const bron = bronItem({ kop: "Winterfair Zaandam" });
  const nieuws = nieuwsItem({ kop: "Winterfair Zaandam 2026" });
  const b = wire.ontdubbelAgenda([bron, nieuws]).find((i) => i.afkomst === "bron");
  assert.equal(b.verborgenDoor, "nieuws");
});

test("een algemene naam in een lange kop (een vergadering en één van haar onderwerpen) wordt niet gekoppeld", () => {
  const bron = bronItem({ kop: "Zaanstad Beraad", bronId: "zaanstad-kalender" });
  const nieuws = nieuwsItem({ kop: "Zaanstad Beraad over vertrek directeuren Pact Zaandam-Oost" });
  const uit = wire.ontdubbelAgenda([bron, nieuws]);
  assert.equal(uit.length, 2);
  assert.equal(uit.find((i) => i.afkomst === "bron").verborgenDoor, undefined);
  assert.equal(uit.find((i) => i.afkomst === "bericht").bronUrl, undefined);
});

test("een andere dag of een andere naam wordt niet gekoppeld", () => {
  const bron = bronItem({ kop: "Winterfair Zaandam", startDag: "2026-12-11" });
  const uit = wire.ontdubbelAgenda([bron, nieuwsItem({ kop: "Winterfair Zaandam", startDag: "2026-12-12" }), nieuwsItem({ kop: "Opening nieuwe brug", startDag: "2026-12-11", id: "n2", berichtId: "bericht-2" })]);
  assert.equal(uit.length, 3);
  assert.equal(uit.find((i) => i.afkomst === "bron").verborgenDoor, undefined);
});

test("een bronitem dat door een nieuws-item was verborgen is weer zichtbaar als dat item weg is", () => {
  const eerst = wire.ontdubbelAgenda([bronItem(), nieuwsItem({})]);
  const bewaard = eerst.filter((i) => i.afkomst === "bron");
  assert.equal(bewaard[0].zichtbaar, false);
  const later = wire.ontdubbelAgenda(bewaard);
  assert.equal(later[0].zichtbaar, true);
  assert.equal(later[0].verborgenDoor, undefined);
});

test("twee nieuwsberichten over hetzelfde evenement: één keer tonen", () => {
  const uit = wire.ontdubbelAgenda([nieuwsItem({ id: "n1" }), nieuwsItem({ id: "n2", berichtId: "bericht-2" })]);
  assert.equal(uit.length, 1);
  assert.equal(uit[0].id, "n1");
});

test("termijnen en camera-items worden nooit samengevoegd", () => {
  const termijn = { ...nieuwsItem({ id: "t1", kop: "Kerstfeest bij Café Lamers" }), afkomst: "termijn" };
  const camera = { ...nieuwsItem({ id: "c1", kop: "Kerstfeest bij Café Lamers" }), afkomst: "camera" };
  const uit = wire.ontdubbelAgenda([bronItem(), termijn, camera]);
  assert.equal(uit.length, 3);
  assert.equal(uit.find((i) => i.afkomst === "bron").verborgenDoor, undefined);
});

// --- bouwAgenda: url weren en het filter op Waarheen -----------------------------------------------------

function ruw(o) {
  const dag = new Date(Date.now() + (o.dagen ?? 3) * DAG_MS).toISOString();
  return {
    bronId: o.bronId || WAARHEEN,
    bronNaam: "Waarheen",
    url: o.url,
    titel: o.titel,
    samenvatting: o.samenvatting || "",
    gepubliceerdOp: dag,
    _verrijkt: o.verrijkt !== false,
  };
}
const BRONNEN = { [WAARHEEN]: { soort: "agenda" } };

test("het samenvattingsbericht \"Langlopende evenementen\" komt nooit in de agenda", () => {
  const { items, stats } = wire.bouwAgenda({
    ruweBerichten: [
      ruw({ url: "https://waarheen.deorkaan.nl/agenda/2024-09-10-langlopende-evenementen/", titel: "Langlopende evenementen: 150 jaar Noordzeekanaal" }),
      ruw({ url: "https://waarheen.deorkaan.nl/agenda/eerste-editie-winterfair/", titel: "Eerste editie Winterfair" }),
    ],
    bronPerId: BRONNEN,
  });
  assert.equal(items.some((i) => /langlopende-evenementen/.test(i.url)), false);
  assert.equal(items.length, 1);
  assert.equal(stats.zichtbaar, 1);
});

test("een oud item van een genegeerde url verdwijnt ook uit een bestaande agenda", () => {
  const eerst = wire.bouwAgenda({
    ruweBerichten: [ruw({ url: "https://waarheen.deorkaan.nl/agenda/eerste-editie-winterfair/", titel: "Eerste editie Winterfair" })],
    bronPerId: BRONNEN,
  });
  const oud = { ...eerst.items[0], id: "oud", url: "https://waarheen.deorkaan.nl/agenda/2024-09-10-langlopende-evenementen/" };
  const { items } = wire.bouwAgenda({ ruweBerichten: [], bronPerId: BRONNEN, bestaand: [oud] });
  assert.equal(items.length, 0);
});

test("Waarheen staat op het jubileum- en debuutfilter: gewone evenementen vallen af, debuut en jubileum blijven", () => {
  assert.equal(rubrieken.profielVoor(WAARHEEN).agendaFilter, "eerste-of-jubileum");
  const { items } = wire.bouwAgenda({
    ruweBerichten: [
      ruw({ url: "https://waarheen.deorkaan.nl/agenda/gewone-avond/", titel: "Gewone avond in de bieb" }),
      ruw({ url: "https://waarheen.deorkaan.nl/agenda/debuut/", titel: "Debuut van de nieuwe zaalband" }),
      ruw({ url: "https://waarheen.deorkaan.nl/agenda/jubileum/", titel: "25 jaar Zaanse Schans-concert", samenvatting: "Een jubileumconcert" }),
    ],
    bronPerId: BRONNEN,
  });
  const zichtbaar = items.filter((i) => i.zichtbaar).map((i) => i.url.split("/agenda/")[1]).sort();
  assert.deepEqual(zichtbaar, ["debuut/", "jubileum/"]);
  assert.equal(items.find((i) => /gewone-avond/.test(i.url)).zichtbaar, false);
});

test("een agendapunt uit een bericht krijgt het jubileumfilter niet en vervangt een verborgen bronitem", () => {
  const dagen = 3;
  const dag = new Date(Date.now() + dagen * DAG_MS).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
  const record = {
    groepId: "g1",
    versie: 1,
    url: "https://nieuws.example/gewone-avond-bieb",
    rubriek: "CUL",
    herkomst: "signaal",
    bronId: "nieuwsbron",
    bronNaam: "De Nieuwsbron",
    agendapunten: [{ titel: "Gewone avond in de bieb", dag, plaats: null, zekerheid: "letterlijk" }],
  };
  const { items, stats } = wire.bouwAgenda({
    ruweBerichten: [ruw({ url: "https://waarheen.deorkaan.nl/agenda/gewone-avond/", titel: "Gewone avond in de bieb", dagen })],
    bronPerId: BRONNEN,
    berichtRecords: [record],
  });
  const uitNieuws = items.find((i) => i.afkomst === "bericht");
  const uitBron = items.find((i) => i.afkomst === "bron");
  assert.equal(uitNieuws.zichtbaar, true, "geen jubileumfilter voor agendapunten uit een bericht");
  assert.equal(uitBron.zichtbaar, false);
  assert.equal(uitBron.verborgenDoor, "nieuws");
  assert.equal(uitNieuws.bronUrl, "https://waarheen.deorkaan.nl/agenda/gewone-avond/");
  assert.equal(stats.metNieuwsSamengevoegd, 1);
});

// --- configuratie ----------------------------------------------------------------------------------------

test("negeerUrlPatronen: een lijst met tekst is geldig, de rest een fout", () => {
  const codes = new Set(["CUL"]);
  const basis = { rubriek: "CUL", herkomst: "officieel", prio: 3, herschrijf: false };
  assert.deepEqual(valideerProfiel("x", { ...basis, negeerUrlPatronen: ["/langlopend/"] }, codes, "agenda").fouten, []);
  assert.equal(valideerProfiel("x", { ...basis, negeerUrlPatronen: "/langlopend/" }, codes, "agenda").fouten.length, 1);
  assert.equal(valideerProfiel("x", { ...basis, negeerUrlPatronen: [""] }, codes, "agenda").fouten.length, 1);
  assert.equal(valideerProfiel("x", { ...basis, negeerUrlPatronen: ["/a/"] }, codes, "nieuws").waarschuwingen.length, 1);
});

test("normaliseerProfiel neemt negeerUrlPatronen over", () => {
  const p = rubrieken.normaliseerProfiel({ rubriek: "CUL", herkomst: "officieel", negeerUrlPatronen: ["/a/"] });
  assert.deepEqual(p.negeerUrlPatronen, ["/a/"]);
  assert.equal(rubrieken.normaliseerProfiel({ rubriek: "CUL", herkomst: "officieel" }).negeerUrlPatronen, undefined);
});
