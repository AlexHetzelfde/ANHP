const test = require("node:test");
const assert = require("node:assert/strict");
const d = require("../signalering/dossiers");
const spelling = require("../ai/spelling");
const runlog = require("../basis/runlog");

const stil = { log() {}, error() {} };
const maakLog = () => runlog.maakRunLog({ konsole: stil });
const NU = new Date("2026-11-12T10:00:00Z");
const dagen = (n) => new Date(NU.getTime() - n * 24 * 3600 * 1000).toISOString();

test.beforeEach(() => spelling.zetWoordenboek(null));
test.after(() => spelling.zetWoordenboek(null));

let teller = 0;
const bericht = (kop, dagGeleden, extra = {}) => {
  teller++;
  return {
    id: `g${teller}-v1`, groepId: `g${teller}`, versie: 1, url: `https://voorbeeld.nl/${teller}`, kop,
    bronId: "testbron", bronNaam: "Testbron signaal", tijd: dagen(dagGeleden), rubriek: "VER", ...extra,
  };
};
// vijf verschillende verhalen over de busbrug, over vijf dagen
const busbrugVijf = () => [
  bericht("Busbrug in Zaandam blijft dicht na nieuwe schade", 6),
  bericht("Raad wil antwoorden over vertraging van de busbrug", 5, { bronId: "zaanstad-persberichten", bronNaam: "Zaanstad" }),
  bericht("Fietsers boos over omleiding rond de busbrug", 4),
  bericht("Aannemer verwacht busbrug pas in het voorjaar open", 3),
  bericht("Provincie schiet te hulp bij kosten van de busbrug", 2, { bronId: "nh-actueel", bronNaam: "Provincie" }),
];

test("de stam haalt meervoud en verbuiging eraf", () => {
  assert.equal(d.stam("planten"), "plant");
  assert.equal(d.stam("bruggen"), "brug".length >= 5 ? "brug" : "bruggen"); // te kort: blijft zoals het is
  assert.equal(d.stam("busbruggen"), "busbrug");
  assert.equal(d.stam("busbrug"), "busbrug");
  assert.ok(d.stammen("De Zaanse planten worden gered").has("plant"));
  assert.ok(!d.stammen("Het is vandaag in november").has("november")); // stopwoord
});

test("updateStubs: routinebronnen eruit, nieuwste versie, oude stubs verlopen", () => {
  const records = [
    bericht("Een gewoon bericht over iets bijzonders", 1),
    bericht("Omgevingsvergunning aangevraagd voor een schuur", 1, { bronId: "bekendmakingen" }),
    { ...bericht("Oude versie van een kop in de lijst", 2, { groepId: "dubbel", id: "dubbel-v1" }) },
    { ...bericht("Nieuwe versie van een kop in de lijst", 1, { groepId: "dubbel", id: "dubbel-v2", versie: 2 }) },
  ];
  const oud = { weg: { g: "weg", u: "https://x/oud", k: "Heel oud", b: "testbron", n: "", t: dagen(61), c: null, r: null } };
  const r = d.updateStubs(oud, records, NU);
  assert.equal(Object.keys(r.items).length, 2); // gewoon bericht + de nieuwste versie
  assert.ok(r.items.dubbel.k.startsWith("Nieuwe versie"));
  assert.equal(r.verlopen, 1);
  assert.equal(r.nieuw, 2);
  assert.ok(!Object.values(r.items).some((s) => s.b === "bekendmakingen"));
});

test("verhaalSleutels: een briefactie bij dezelfde bron telt als één verhaal, een cluster ook", () => {
  const brief = (nr, kop) => bericht(kop, 1, { bronId: "ibabs-ingekomen-stukken", bronTitel: `Mail Brief aan de gemeenteraad - planten redden bij sloop in Zaanstad ${nr % 2 ? "" : ""}`.trim() });
  const records = [
    brief(1, "Inwoner stuurt brief over redden van planten bij sloop"),
    brief(2, "Inwoner vraagt gemeenteraad om aandacht voor circulair groenbeheer"),
    brief(3, "Inwoner stuurt voorstel naar gemeenteraad voor hergebruik van planten"),
    bericht("Zaanse molen draait weer na restauratie van de wieken", 2, { clusterId: "abc" }),
    bericht("Molen draait weer: restauratie van de wieken is klaar", 2, { clusterId: "abc", bronId: "nh-actueel" }),
    bericht("Heel ander verhaal over iets totaal anders vandaag", 1),
  ];
  const stubs = d.updateStubs({}, records, NU).items;
  const sl = d.verhaalSleutels(stubs);
  assert.equal(new Set(sl.values()).size, 3); // brieven, molen-cluster, ander verhaal
});

test("zoekKandidaten: vijf unieke verhalen over meerdere dagen geven een kandidaat", () => {
  const stubs = d.updateStubs({}, busbrugVijf(), NU).items;
  const z = d.zoekKandidaten({ stubs, sleutels: d.verhaalSleutels(stubs), dossiers: [] });
  assert.equal(z.kandidaten.length, 1);
  assert.equal(z.kandidaten[0].vorm, "busbrug");
  assert.equal(z.kandidaten[0].aantal, 5);
});

test("zoekKandidaten: vier verhalen, of vijf op één dag, of een briefactie geven geen kandidaat", () => {
  const vier = busbrugVijf().slice(0, 4);
  let stubs = d.updateStubs({}, vier, NU).items;
  assert.equal(d.zoekKandidaten({ stubs, sleutels: d.verhaalSleutels(stubs), dossiers: [] }).kandidaten.length, 0);

  const eenDag = busbrugVijf().map((r) => ({ ...r, tijd: dagen(1) }));
  stubs = d.updateStubs({}, eenDag, NU).items;
  assert.equal(d.zoekKandidaten({ stubs, sleutels: d.verhaalSleutels(stubs), dossiers: [] }).kandidaten.length, 0);

  const brieven = Array.from({ length: 5 }, (_, i) =>
    bericht(`Inwoner ${["stuurt", "vraagt", "schrijft", "mailt", "dient"][i]} brief over groenbeheer bij sloop`, 5 - i, {
      bronId: "ibabs-ingekomen-stukken", bronTitel: "Mail Brief aan de gemeenteraad - groenbeheer bij sloop in Zaanstad",
    })
  );
  stubs = d.updateStubs({}, brieven, NU).items;
  assert.equal(d.zoekKandidaten({ stubs, sleutels: d.verhaalSleutels(stubs), dossiers: [] }).kandidaten.length, 0); // 1 verhaal
});

test("zoekKandidaten: een onderwerp dat al een dossier heeft, of net is afgewezen, komt niet terug", () => {
  const stubs = d.updateStubs({}, busbrugVijf(), NU).items;
  const sl = d.verhaalSleutels(stubs);
  const dossier = { naam: "Busbrug", zoektermen: ["busbrug"], items: [], uitgesloten: [] };
  assert.equal(d.zoekKandidaten({ stubs, sleutels: sl, dossiers: [dossier] }).kandidaten.length, 0);
  assert.equal(d.zoekKandidaten({ stubs, sleutels: sl, dossiers: [], afgewezen: { busbrug: { aantal: 5, tijd: NU.toISOString() } } }).kandidaten.length, 0);
  assert.equal(d.zoekKandidaten({ stubs, sleutels: sl, dossiers: [], afgewezen: { busbrug: { aantal: 2, tijd: NU.toISOString() } } }).kandidaten.length, 1); // inmiddels +3 en 2,5 keer zoveel
  assert.equal(d.zoekKandidaten({ stubs, sleutels: sl, dossiers: [], afgewezen: { busbrug: { aantal: 4, tijd: NU.toISOString() } } }).kandidaten.length, 0); // pas bij 6 (anderhalf keer 4)
});

test("valideerDossierAntwoord", () => {
  const stubs = d.updateStubs({}, busbrugVijf(), NU).items;
  const kandidaat = d.zoekKandidaten({ stubs, sleutels: d.verhaalSleutels(stubs), dossiers: [] }).kandidaten[0];
  const tags = [{ code: "VER", naam: "Verkeer" }, { code: "GEM", naam: "Gemeente" }];
  const goed = d.valideerDossierAntwoord({ dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug", "omleiding"], horenErbij: [1, 2, 3, 4, 5] }, kandidaat, tags);
  assert.equal(goed.dossier, true);
  assert.equal(goed.tag, "VER");
  assert.deepEqual(goed.zoektermen, ["busbrug"]); // "omleiding" staat maar in één kop: niet bevestigd
  assert.equal(goed.leden.length, 5);

  assert.deepEqual(d.valideerDossierAntwoord({ dossier: false }, kandidaat, tags), { dossier: false, reden: "ai-nee" });
  assert.equal(d.valideerDossierAntwoord({ dossier: true, naam: "Busbrug", tag: "VER", zoektermen: ["busbrug"], horenErbij: [1, 2, 3] }, kandidaat, tags).reden, "te-weinig-bij-elkaar");
  assert.equal(d.valideerDossierAntwoord({ dossier: true, naam: "", horenErbij: [1, 2, 3, 4, 5] }, kandidaat, tags), null);
  assert.equal(d.valideerDossierAntwoord("onzin", kandidaat, tags), null);
  // onbekende tag: de meerderheid van de rubrieken van de berichten
  assert.equal(d.valideerDossierAntwoord({ dossier: true, naam: "Busbrug", tag: "XXX", zoektermen: [], horenErbij: [1, 2, 3, 4, 5] }, kandidaat, tags).tag, "VER");
});

test("een volledige run: de AI maakt een dossier, daarna koppelt alleen het script", async () => {
  const log = maakLog();
  const tags = [{ code: "VER", naam: "Verkeer" }];
  const vragen = [];
  const vraagAI = async (prompt) => {
    vragen.push(prompt);
    return { data: { dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug"], horenErbij: [1, 2, 3, 4, 5] }, verzoeken: 1 };
  };
  const records = busbrugVijf();
  const eerste = await d.draaiDossiers({ records, nu: NU, modus: "log", stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags, log });
  assert.equal(vragen.length, 1);
  assert.ok(vragen[0].includes('"busbrug"'));
  assert.equal(eerste.stats.nieuweDossiers, 1);
  const dossier = eerste.dossiersBestand.dossiers[0];
  assert.equal(dossier.naam, "Busbrug Zaandam");
  assert.equal(dossier.items.length, 5);
  assert.equal(eerste.dossiersBestand.modus, "log");
  assert.ok(dossier.items[0].u && dossier.items[0].k && dossier.items[0].t); // kop, link en datum blijven

  // een nieuw bericht over de busbrug: geen AI-aanroep, wel gekoppeld
  vragen.length = 0;
  const nieuw = bericht("Busbrug eindelijk weer open voor het verkeer", 0);
  const tweede = await d.draaiDossiers({
    records: [...records, nieuw], nu: NU, modus: "aan", stubsBestand: eerste.stubsBestand, dossiersBestand: eerste.dossiersBestand, vraagAI, tags, log,
  });
  assert.equal(vragen.length, 0);
  assert.equal(tweede.dossiersBestand.dossiers[0].items.length, 6);
  assert.equal(tweede.dossiersBestand.modus, "aan");

  // de log laat zien wat er gebeurde
  const s = log.samenvatting().onderdelen.dossiers;
  assert.equal(s.tellers.nieuweDossiers, 1);
  assert.equal(s.voorbeelden[0].besluit, "nieuw dossier");

  // na de bewaartijd van berichten.json blijven kop en link in het dossier staan
  const veel = new Date(NU.getTime() + 20 * 24 * 3600 * 1000);
  const later = await d.draaiDossiers({ records: [], nu: veel, modus: "aan", stubsBestand: tweede.stubsBestand, dossiersBestand: tweede.dossiersBestand, vraagAI: null, tags, log });
  assert.equal(later.dossiersBestand.dossiers[0].items.length, 6);
});

test("een afwijzing van de AI wordt onthouden: dezelfde kandidaat wordt niet opnieuw gevraagd", async () => {
  let n = 0;
  const vraagAI = async () => {
    n++;
    return { data: { dossier: false }, verzoeken: 1 };
  };
  const records = busbrugVijf();
  const a = await d.draaiDossiers({ records, nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags: [], log: maakLog() });
  assert.equal(n, 1);
  assert.equal(a.stats.aiNee, 1);
  assert.equal(a.dossiersBestand.dossiers.length, 0);
  await d.draaiDossiers({ records, nu: NU, stubsBestand: a.stubsBestand, dossiersBestand: a.dossiersBestand, vraagAI, tags: [], log: maakLog() });
  assert.equal(n, 1);
});

test("een AI-fout of onbruikbaar antwoord onthoudt niets en een 429 stopt de rest", async () => {
  const records = busbrugVijf();
  let aanroepen = 0;
  const kapot = async () => {
    aanroepen++;
    const f = new Error("quotum");
    f.status = 429;
    throw f;
  };
  const r = await d.draaiDossiers({ records, nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI: kapot, tags: [], log: maakLog() });
  assert.equal(r.quotum, true);
  assert.equal(r.stats.aiFout, 1);
  assert.deepEqual(r.dossiersBestand.afgewezen, {});

  const onzin = await d.draaiDossiers({ records, nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI: async () => ({ data: "geen json", verzoeken: 1 }), tags: [], log: maakLog() });
  assert.equal(onzin.stats.aiFout, 1);
  assert.deepEqual(onzin.dossiersBestand.afgewezen, {});
});

test("zonder AI worden stubs wel bijgehouden en bestaande dossiers wel aangevuld", async () => {
  const r = await d.draaiDossiers({ records: busbrugVijf(), nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI: null, tags: [], maxControles: 0, log: maakLog() });
  assert.equal(Object.keys(r.stubsBestand.items).length, 5);
  assert.equal(r.stats.aiControles, 0);
});

test("een dossier verdwijnt nooit: ook zonder nieuwe berichten blijven kop, datum en link staan", async () => {
  const oud = { id: "d1", naam: "Oud", tag: "ALG", zoektermen: ["oudwoord"], aangemaaktOp: dagen(500), laatsteBericht: dagen(400), uitgesloten: [], items: [{ u: "https://x/1", k: "Oud bericht", n: "Bron", b: "b", t: dagen(400) }] };
  const vers = { ...oud, id: "d2", naam: "Vers", laatsteBericht: dagen(10), items: [{ u: "https://x/2", k: "Vers bericht", n: "Bron", b: "b", t: dagen(10) }] };
  const r = await d.draaiDossiers({ records: [], nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [oud, vers], afgewezen: {} }, vraagAI: null, tags: [], log: maakLog() });
  assert.deepEqual(r.dossiersBestand.dossiers.map((x) => x.naam).sort(), ["Oud", "Vers"]);
  const behouden = r.dossiersBestand.dossiers.find((x) => x.naam === "Oud");
  assert.deepEqual(behouden.items.map((i) => [i.u, i.k, i.t]), [["https://x/1", "Oud bericht", dagen(400)]]);
  assert.equal(r.stats.dossiersActief, 2);
});

test("een dossier staat op volgorde van het laatst toegevoegde item, ook als dat bericht zelf oud is", async () => {
  const dossier = (id, naam, term, dag) => ({ id, naam, tag: "ALG", zoektermen: [term], aangemaaktOp: dagen(60), laatsteBericht: dagen(dag), laatstToegevoegd: dagen(dag), uitgesloten: [], items: [{ u: `https://x/${id}`, k: `Bericht over ${term}`, n: "B", b: "b", t: dagen(dag), toegevoegdOp: dagen(dag) }] });
  const bestand = { dossiers: [dossier("dnieuw", "Nieuwer", "nieuwwoord", 2), dossier("doud", "Ouder", "oudwoord", 30)], afgewezen: {} };
  // een oud bericht (40 dagen geleden gepubliceerd) wordt nu pas aan het oude dossier gekoppeld
  const laat = bericht("Oudwoord duikt weer op in een oud stuk", 40);
  const r = await d.draaiDossiers({ records: [laat], nu: NU, stubsBestand: { items: {} }, dossiersBestand: bestand, vraagAI: null, tags: [], log: maakLog() });
  const lijst = r.dossiersBestand.dossiers;
  assert.deepEqual(lijst.map((x) => x.naam), ["Ouder", "Nieuwer"]);
  assert.equal(lijst[0].laatstToegevoegd, NU.toISOString());
  assert.equal(lijst[0].laatsteBericht, dagen(30)); // het nieuwste bericht blijft het nieuwste, ook al is het laatste item ouder
  assert.equal(lijst[0].items.length, 2);
  assert.equal(lijst[0].items.find((i) => i.u === laat.url).toegevoegdOp, NU.toISOString());
});

test("een nieuw dossier springt niet naar boven door de geschiedenis die erin komt", async () => {
  const records = busbrugVijf();
  const vraagAI = async () => ({ data: { dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug"], horenErbij: [1, 2, 3, 4, 5] }, verzoeken: 1 });
  const r = await d.draaiDossiers({ records, nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags: [], log: maakLog() });
  const dossier = r.dossiersBestand.dossiers[0];
  assert.equal(dossier.laatstToegevoegd, dossier.items[0].t); // de datum van het nieuwste bericht, niet "nu"
  assert.ok(dossier.items.every((i) => i.toegevoegdOp === i.t));
});

test("signaleringsbronnen tellen mee voor een dossier, ook als ze niet in de nieuwsstroom staan", async () => {
  const records = busbrugVijf();
  records[0].alleenAgenda = true; // De Orkaan: wel opgehaald, niet in de stroom
  records[2].signalering = true; // een bewijsstuk (Rodi, Zaanstad Nieuws)
  records[2].bronId = "rodi-zaanstad";
  const vraagAI = async () => ({ data: { dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug"], horenErbij: [1, 2, 3, 4, 5] }, verzoeken: 1 });
  const r = await d.draaiDossiers({ records, nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags: [], log: maakLog() });
  assert.equal(r.stats.stubsSignalering, 2);
  const dossier = r.dossiersBestand.dossiers[0];
  assert.equal(dossier.items.length, 5);
  assert.equal(dossier.items.filter((i) => i.s === 1).length, 2);
});

test("verhaalSleutels: dezelfde gebeurtenis bij twee verschillende bronnen telt als één verhaal, losse onderwerpen niet", () => {
  const a = bericht("Aannemer verwacht busbrug pas in het voorjaar open", 1, { bronId: "regiobron" });
  const b = bericht("Aannemer verwacht dat busbrug pas in voorjaar opengaat", 1, { bronId: "gemeentebron" });
  const c = bericht("Aannemer verwacht vertraging bij het ziekenhuis", 1, { bronId: "andere-bron" });
  const stubs = d.updateStubs({}, [a, b, c], NU).items;
  const sleutels = d.verhaalSleutels(stubs);
  assert.equal(sleutels.get(a.groepId), sleutels.get(b.groepId));
  assert.notEqual(sleutels.get(a.groepId), sleutels.get(c.groepId));
});

test("verhaalSleutels: vijf bronnen met verschillende koppen over één aftreden zijn één verhaal; twee wethouders-berichten over iets anders niet", () => {
  const koppen = [
    ["Wethouder Saskia Groenewoud van Zaanstad legt functie per direct neer", "ibabs-collegeberichten"],
    ["D66-wethouder Saskia Groenewoud legt functie neer in Zaanstad", "rodi-zaanstad"],
    ["Wethouder Saskia Groenewoud per direct weg om privé redenen", "zaanstad-nieuws"],
    ["Wethouder Saskia Groenewoud (D66) stapt per direct op", "DeOrkaan"],
  ].map(([k, bronId]) => bericht(k, 1, { bronId }));
  const anders = bericht("Wethouder Jansen opent nieuwe basisschool in Zaandam", 1, { bronId: "andere-bron" });
  const stubs = d.updateStubs({}, [...koppen, anders], NU).items;
  const sleutels = d.verhaalSleutels(stubs);
  const eerste = sleutels.get(koppen[0].groepId);
  for (const k of koppen) assert.equal(sleutels.get(k.groepId), eerste);
  assert.notEqual(sleutels.get(anders.groepId), eerste);
});

test("regioBronToegestaan: alleen een bron die de gemeente expliciet noemt, \"*\" niet (tenzij ingesteld)", () => {
  const dekking = { lijst: ["zaanstad", "waterland"], een: "zaanstad", ster: "*", andere: ["haarlem"] };
  const geldt = d.regioBronToegestaan("zaanstad", (id) => dekking[id]);
  assert.equal(geldt("lijst"), true);
  assert.equal(geldt("een"), true);
  assert.equal(geldt("ster"), false);
  assert.equal(geldt("andere"), false);
  assert.equal(geldt("onbekend"), false);
  assert.equal(d.regioBronToegestaan("zaanstad", (id) => dekking[id], { ...d.INST, sterTelt: true })("ster"), true);
});

test("een gemeentedossier neemt regiostukken mee, maar alleen van bronnen die voor de gemeente gelden", async () => {
  const eigen = busbrugVijf().slice(0, 3);
  const regioRecords = [
    bericht("Veiligheidsregio waarschuwt voor drukte bij de busbrug", 3, { bronId: "veiligheidsregio-nieuws", bronNaam: "Veiligheidsregio" }),
    bericht("Nieuw onderzoek naar de busbrug aangekondigd door de vervoerregio", 1, { bronId: "veiligheidsregio-nieuws", bronNaam: "Veiligheidsregio" }),
    bericht("Stroomstoring bij de busbrug in Wormerveer duurt nog uren", 1, { bronId: "stroomstoringkaart", bronNaam: "Stroomstoring" }),
    bericht("Weer een stroomstoring rond de busbrug aan de Zaan", 2, { bronId: "stroomstoringkaart", bronNaam: "Stroomstoring" }),
  ];
  const regioStubs = d.updateStubs({}, regioRecords, NU);
  const dekking = { "veiligheidsregio-nieuws": ["zaanstad", "waterland"], stroomstoringkaart: "*" };
  const vragen = [];
  const vraagAI = async (prompt) => {
    vragen.push(prompt);
    return { data: { dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug"], horenErbij: [1, 2, 3, 4, 5] }, verzoeken: 1 };
  };
  const args = { records: eigen, nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags: [], regioStubs: { items: regioStubs.items }, regioToegestaan: d.regioBronToegestaan("zaanstad", (id) => dekking[id]), gemeenteNaam: "Zaanstad", log: maakLog() };
  const r = await d.draaiDossiers({ ...args, gemeente: "zaanstad" });
  const dossier = r.dossiersBestand.dossiers[0];
  assert.equal(dossier.gemeente, "zaanstad");
  assert.equal(dossier.items.length, 5); // 3 eigen + 2 van de veiligheidsregio; de stroomstoringen horen er niet bij
  assert.equal(dossier.items.filter((i) => i.r === 1).length, 2);
  assert.ok(!dossier.items.some((i) => i.b === "stroomstoringkaart"));
  assert.ok(vragen[0].includes("gemeente Zaanstad"));
  assert.equal(r.stats.stubsRegio, 2);
  assert.equal(r.stats.regioItemsToegevoegd, 0); // bij het aanmaken geteld als geschiedenis, niet als nieuwe koppeling
  // de regiostubs komen niet in het stubsbestand van de gemeente: die blijven van de regio-run
  assert.equal(Object.keys(r.stubsBestand.items).length, 3);

  // een nieuw regiostuk dat bij het dossier past, komt er in een volgende run bij en staat in het logboek
  const nieuwRegio = bericht("Busbrug opent eerder dan verwacht, meldt de veiligheidsregio", 0, { bronId: "veiligheidsregio-nieuws", bronNaam: "Veiligheidsregio" });
  const regioMeer = { items: { ...regioStubs.items, ...d.updateStubs({}, [nieuwRegio], NU).items } };
  const log = maakLog();
  const tweede = await d.draaiDossiers({ ...args, gemeente: "zaanstad", records: [], stubsBestand: r.stubsBestand, dossiersBestand: r.dossiersBestand, regioStubs: regioMeer, vraagAI: null, log });
  assert.equal(tweede.dossiersBestand.dossiers[0].items.length, 6);
  assert.equal(tweede.stats.regioItemsToegevoegd, 1);
  assert.equal(log.samenvatting().onderdelen.dossiers.voorbeelden[0].besluit, "regio-item gekoppeld");

  // een andere gemeente die niet in de dekking staat, krijgt geen enkel regiostuk
  const haarlem = await d.draaiDossiers({ ...args, gemeente: "haarlem", regioToegestaan: d.regioBronToegestaan("haarlem", (id) => dekking[id]) });
  assert.equal(haarlem.stats.stubsRegio, 0);
  assert.equal(haarlem.stats.nieuweDossiers, 0);
});

test("het dossier-id bevat de gemeente: hetzelfde onderwerp in twee gemeenten botst niet", async () => {
  const vraagAI = async () => ({ data: { dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug"], horenErbij: [1, 2, 3, 4, 5] }, verzoeken: 1 });
  const maak = (gemeente) => d.draaiDossiers({ records: busbrugVijf(), nu: NU, gemeente, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags: [], log: maakLog() });
  const [a, b] = [await maak("zaanstad"), await maak("haarlem")];
  assert.notEqual(a.dossiersBestand.dossiers[0].id, b.dossiersBestand.dossiers[0].id);
  assert.equal(b.dossiersBestand.dossiers[0].gemeente, "haarlem");
});

test("agendapunten komen in een bestaand dossier, maken zelf geen dossier en blijven na afloop staan", async () => {
  const dossier = { id: "d1", gemeente: "zaanstad", naam: "Busbrug", tag: "VER", zoektermen: ["busbrug"], aangemaaktOp: dagen(20), laatsteBericht: dagen(5), laatstToegevoegd: dagen(5), uitgesloten: [], items: [{ u: "https://x/1", k: "Busbrug dicht", n: "B", b: "b", t: dagen(5), toegevoegdOp: dagen(5) }] };
  const punt = (id, kop, extra = {}) => ({ id, url: `https://raad.nl/agenda/${id}`, kop, zichtbaar: true, bronId: "raad", bronNaam: "Raadskalender", startDag: "2026-11-20", start: "2026-11-20T18:30:00.000Z", ...extra });
  const agendaItems = [punt("a1", "Overleg over de busbrug"), punt("a2", "Rondleiding langs de busbrug", { doorlopend: true }), punt("a3", "Vergadering over de fietsenstalling")];
  const r = await d.draaiDossiers({ records: [], nu: NU, gemeente: "zaanstad", stubsBestand: { items: {} }, dossiersBestand: { dossiers: [dossier], afgewezen: {} }, vraagAI: null, tags: [], agendaItems, log: maakLog() });
  const items = r.dossiersBestand.dossiers[0].items;
  assert.equal(r.stats.agendaToegevoegd, 1);
  const agenda = items.filter((i) => i.y === "agenda");
  assert.equal(agenda.length, 1);
  assert.deepEqual([agenda[0].u, agenda[0].k, agenda[0].t, agenda[0].i], ["https://raad.nl/agenda/a1", "Overleg over de busbrug", "2026-11-20T18:30:00.000Z", "a1"]);
  assert.equal(r.dossiersBestand.dossiers[0].laatsteBericht, dagen(5)); // een agendapunt is geen bericht
  // dezelfde agenda nog eens: niet dubbel; en als het punt uit de agenda verdwijnt, blijft het in het dossier
  const weer = await d.draaiDossiers({ records: [], nu: NU, gemeente: "zaanstad", stubsBestand: r.stubsBestand, dossiersBestand: r.dossiersBestand, vraagAI: null, tags: [], agendaItems: [], log: maakLog() });
  assert.equal(weer.dossiersBestand.dossiers[0].items.filter((i) => i.y === "agenda").length, 1);
  const nogEens = await d.draaiDossiers({ records: [], nu: NU, gemeente: "zaanstad", stubsBestand: weer.stubsBestand, dossiersBestand: weer.dossiersBestand, vraagAI: null, tags: [], agendaItems, log: maakLog() });
  assert.equal(nogEens.dossiersBestand.dossiers[0].items.filter((i) => i.y === "agenda").length, 1);

  // zes agendapunten over één onderwerp zijn geen kandidaat voor een nieuw dossier
  let vragen = 0;
  const veel = Array.from({ length: 6 }, (_, i) => punt(`f${i}`, `Overleg over de fietsenstalling ${i}`, { startDag: `2026-11-${10 + i}`, start: `2026-11-${10 + i}T18:00:00.000Z` }));
  const geen = await d.draaiDossiers({ records: [], nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI: async () => { vragen++; return { data: { dossier: false }, verzoeken: 1 }; }, tags: [], agendaItems: veel, log: maakLog() });
  assert.equal(vragen, 0);
  assert.equal(geen.dossiersBestand.dossiers.length, 0);
});

test("de regio-run houdt alleen stubs bij en maakt geen dossiers", async () => {
  let vragen = 0;
  const vraagAI = async () => { vragen++; return { data: { dossier: false }, verzoeken: 1 }; };
  const r = await d.draaiDossiers({ records: busbrugVijf(), nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags: [], alleenStubs: true, modus: "aan", log: maakLog() });
  assert.equal(vragen, 0);
  assert.equal(Object.keys(r.stubsBestand.items).length, 5);
  assert.deepEqual(r.dossiersBestand.dossiers, []);
  assert.equal(r.dossiersBestand.modus, "aan");
});

test("een bericht dat de AI uit het dossier hield, komt er ook later niet automatisch in", async () => {
  const records = [...busbrugVijf(), bericht("Busbrug van speelgoed te koop op de rommelmarkt in Wormer", 3)];
  // een nep-AI die de genummerde koppen uit de prompt leest en het speelgoedbericht weglaat
  const vraagAI = async (prompt) => {
    const nummers = [...prompt.matchAll(/^(\d+)\. \[[^\]]*\] (.*)$/gm)].filter((m) => !m[2].includes("speelgoed")).map((m) => Number(m[1]));
    return { data: { dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug"], horenErbij: nummers }, verzoeken: 1 };
  };
  const r = await d.draaiDossiers({ records, nu: NU, stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags: [], log: maakLog() });
  const dossier = r.dossiersBestand.dossiers[0];
  assert.equal(dossier.items.length, 5);
  assert.ok(!dossier.items.some((i) => i.k.includes("speelgoed")));
  assert.equal(dossier.uitgesloten.length, 1);
  // een volgende run met dezelfde berichten voegt het speelgoedbericht niet toe
  const later = await d.draaiDossiers({ records, nu: NU, stubsBestand: r.stubsBestand, dossiersBestand: r.dossiersBestand, vraagAI: null, tags: [], log: maakLog() });
  assert.equal(later.dossiersBestand.dossiers[0].items.length, 5);
});

test("dossier-uitsluiten: een adres gaat uit het dossier, komt er niet terug en kan weer worden toegestaan", async () => {
  const { sluitUit } = require("../gereedschap/dossier-uitsluiten");
  const records = busbrugVijf();
  const vraagAI = async () => ({ data: { dossier: true, naam: "Busbrug Zaandam", tag: "VER", zoektermen: ["busbrug"], horenErbij: [1, 2, 3, 4, 5] }, verzoeken: 1 });
  const r = await d.draaiDossiers({ records, nu: NU, gemeente: "zaanstad", stubsBestand: { items: {} }, dossiersBestand: { dossiers: [], afgewezen: {} }, vraagAI, tags: [], log: maakLog() });
  const url = r.dossiersBestand.dossiers[0].items[2].u;

  const weg = sluitUit(r.dossiersBestand, { dossier: "busbrug zaandam", url });
  assert.equal(weg.uitkomst.status, "uitgesloten");
  assert.equal(weg.uitkomst.verwijderd, 1);
  assert.equal(weg.bestand.dossiers[0].items.length, 4);
  assert.deepEqual(weg.bestand.dossiers[0].uitgesloten, [url]);
  assert.equal(r.dossiersBestand.dossiers[0].items.length, 5, "het oorspronkelijke bestand blijft ongewijzigd");

  // een volgende run met dezelfde berichten zet het adres niet terug
  const later = await d.draaiDossiers({ records, nu: NU, gemeente: "zaanstad", stubsBestand: r.stubsBestand, dossiersBestand: weg.bestand, vraagAI: null, tags: [], log: maakLog() });
  assert.equal(later.dossiersBestand.dossiers[0].items.length, 4);

  // --terug: weer toegestaan, en de volgende run koppelt het opnieuw
  const terug = sluitUit(later.dossiersBestand, { dossier: r.dossiersBestand.dossiers[0].id, url, terug: true });
  assert.equal(terug.uitkomst.status, "teruggezet");
  const weer = await d.draaiDossiers({ records, nu: NU, gemeente: "zaanstad", stubsBestand: later.stubsBestand, dossiersBestand: terug.bestand, vraagAI: null, tags: [], log: maakLog() });
  assert.equal(weer.dossiersBestand.dossiers[0].items.length, 5);

  // fouten worden benoemd en wijzigen niets
  assert.match(sluitUit(r.dossiersBestand, { dossier: "bestaat niet", url }).uitkomst.reden, /Geen dossier/);
  assert.match(sluitUit(r.dossiersBestand, { dossier: "Busbrug Zaandam", url: "geen-url" }).uitkomst.reden, /http/);
  assert.match(sluitUit(weg.bestand, { dossier: "Busbrug Zaandam", url }).uitkomst.reden, /al uitgesloten/);
  assert.match(sluitUit(r.dossiersBestand, { dossier: "Busbrug Zaandam", url, terug: true }).uitkomst.reden, /stond niet/);
});

test("dossier-aanmaken: een handmatig dossier pakt stubs, regiostukken van de gemeente en agendapunten, en wordt daarna bijgehouden", async () => {
  const { maakHandmatig, leesZoektermen } = require("../gereedschap/dossier-aanmaken");
  const eigen = d.updateStubs({}, busbrugVijf().slice(0, 3), NU);
  const regio = d.updateStubs({}, [
    bericht("Vervoerregio meldt vertraging bij de busbrug", 2, { bronId: "vr", bronNaam: "Vervoerregio" }),
    bericht("Busbrug in een andere regio wordt gesloten", 2, { bronId: "andere", bronNaam: "Andere" }),
  ], NU);
  const dekking = { vr: ["zaanstad"], andere: ["haarlem"] };
  const punt = { id: "a1", url: "https://raad.nl/a1", kop: "Overleg over de busbrug", zichtbaar: true, bronId: "raad", bronNaam: "Raad", startDag: "2026-11-20", start: "2026-11-20T18:30:00.000Z" };
  const basis = { gemeente: "zaanstad", naam: "Busbrug Zaandam", zoektermen: "busbrug", tag: "VER", codes: ["ALG", "VER"], stubs: eigen, regioStubs: regio, regioToegestaan: d.regioBronToegestaan("zaanstad", (id) => dekking[id]), agendaItems: [punt], nu: NU, bestand: { dossiers: [], afgewezen: {} } };

  const uit = maakHandmatig(basis);
  assert.ok(!uit.fout);
  const dossier = uit.bestand.dossiers[0];
  assert.equal(dossier.handmatig, true);
  assert.equal(dossier.gemeente, "zaanstad");
  assert.equal(dossier.items.length, 5); // 3 eigen, 1 regio (alleen van de bron voor zaanstad), 1 agendapunt
  assert.deepEqual(uit.aantal, { berichten: 4, agenda: 1, regio: 1, poolRegio: 1 });
  assert.ok(dossier.items.every((i) => i.toegevoegdOp));
  assert.equal(dossier.items.filter((i) => i.r === 1).length, 1);

  // dezelfde naam of een foute invoer geeft een duidelijke fout en wijzigt niets
  assert.match(maakHandmatig({ ...basis, bestand: uit.bestand }).fout, /al een dossier/);
  assert.match(maakHandmatig({ ...basis, naam: "ab" }).fout, /naam/);
  assert.match(maakHandmatig({ ...basis, tag: "XXX" }).fout, /Onbekende tag/);
  assert.match(leesZoektermen("bus").fout, /vier letters/);
  assert.match(leesZoektermen("a,b,c,d").fout, /Hooguit/);
  assert.match(leesZoektermen("planten, plant").fout, /dezelfde stam/);
  assert.deepEqual(leesZoektermen("Busbrug, brugopening").zoektermen, ["busbrug", "brugopening"]);

  // een volgende run koppelt een nieuw bericht aan het handmatige dossier, zonder AI
  let vragen = 0;
  const nieuw = bericht("Busbrug weer open voor verkeer", 0);
  const run = await d.draaiDossiers({ records: [nieuw], nu: NU, gemeente: "zaanstad", stubsBestand: { items: eigen.items }, dossiersBestand: uit.bestand, vraagAI: async () => { vragen++; return { data: { dossier: false }, verzoeken: 1 }; }, tags: [], log: maakLog() });
  assert.equal(vragen, 0);
  assert.equal(run.dossiersBestand.dossiers[0].items.length, 6);
  assert.equal(run.dossiersBestand.dossiers[0].handmatig, true);
});
