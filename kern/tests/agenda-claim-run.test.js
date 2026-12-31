// De agenda-claim-stap in een hele run (nh-anp.js) en in bouwAgenda (ai/wire.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap(); // vóór het laden van nh-anp.js
const z = require("../nh-anp");
const wire = require("../ai/wire");
const { REGEL_VERSIE } = require("../verwerking/agenda-regels");

const WAARHEEN = "waarheen-deorkaan-agenda";
const BRONNEN = { [WAARHEEN]: { soort: "agenda" } };
const nu = new Date();
const dag = new Date(nu.getTime() + 3 * 86_400_000).toISOString();
const W = (slug, titel, samenvatting, extra = {}) => ({ bronId: WAARHEEN, bronNaam: "Waarheen", url: `https://waarheen.deorkaan.nl/agenda/${slug}/`, titel, samenvatting, gepubliceerdOp: dag, _verrijkt: true, ...extra });

const scrape = async () => [
  W("a", "Zaans debuut-concert", "De band geeft zijn debuut in de Bullekerk."),
  W("b", "Boban Braspenning - BRUTO", "Na het overdonderende succes van Boban’s debuut is het tijd voor een vervolg."),
  W("c", "Gewone avond", "Gezellig."),
];

test("een run: alleen wat het woordfilter doorliet gaat naar de AI, een nee verbergt het, het register wordt geschreven", async () => {
  const gevraagd = [];
  const beoordeelClaims = async (items, opties) => {
    gevraagd.push({ titels: items.map((i) => i.titel), cap: opties.cap });
    const m = new Map(items.map((i) => [i.id, { oordeel: "nee", soort: "geen", zin: null, reden: "test" }]));
    m.verzoeken = 1;
    return m;
  };
  await z.draai({ nu, apiKey: null, env: {}, scrape, haalTekst: async () => {}, beoordeelClaims });

  assert.deepEqual(gevraagd, [{ titels: ["Zaans debuut-concert"], cap: 2 }], "BRUTO viel al bij het woordfilter af, de gewone avond doet niet mee");
  const items = leesData(map, "agenda.json").items;
  const per = Object.fromEntries(items.map((i) => [i.kop, i]));
  assert.equal(per["Boban Braspenning - BRUTO"].zichtbaar, false);
  assert.match(per["Boban Braspenning - BRUTO"].relevantie.genegeerd[0].reden, /vervolg op een eerder succes/);
  assert.equal(per["Zaans debuut-concert"].zichtbaar, false, "de AI zei nee");
  assert.equal(per["Zaans debuut-concert"].relevantie.ai.oordeel, "nee");
  assert.equal(leesData(map, "status.json").gemini.gebruikt, 1, "het AI-verzoek telt voor het dagquotum");

  const register = JSON.parse(fs.readFileSync(path.join(map, "evenementen-register.json"), "utf-8"));
  assert.equal(register.aantal, 3);
  assert.deepEqual(register.evenementen.map((e) => e.titel).sort(), ["Boban Braspenning - BRUTO", "Gewone avond", "Zaans debuut-concert"]);
});

test("een tweede run vraagt de AI niets opnieuw: het oordeel is bewaard", async () => {
  let aanroepen = 0;
  const beoordeelClaims = async () => (aanroepen++, new Map());
  await z.draai({ nu, apiKey: null, env: {}, scrape, haalTekst: async () => {}, beoordeelClaims });
  assert.equal(aanroepen, 0);
  const item = leesData(map, "agenda.json").items.find((i) => i.kop === "Zaans debuut-concert");
  assert.equal(item.relevantie.ai.oordeel, "nee");
  assert.equal(item.zichtbaar, false);
});

test("zonder AI blijft het item zichtbaar met het oordeel van het woordfilter en wordt het later alsnog gecontroleerd", async () => {
  fs.rmSync(map, { recursive: true, force: true });
  fs.mkdirSync(map);
  await z.draai({ nu, apiKey: null, env: {}, scrape, haalTekst: async () => {} }); // geen sleutel, geen beoordeelClaims
  let item = leesData(map, "agenda.json").items.find((i) => i.kop === "Zaans debuut-concert");
  assert.equal(item.zichtbaar, true);
  assert.equal(item.relevantie.ai, undefined);

  const oordeel = async (items) => {
    const m = new Map(items.map((i) => [i.id, { oordeel: "ja", soort: "eerste-keer", zin: "De band geeft zijn debuut in de Bullekerk.", reden: "eerste optreden" }]));
    m.verzoeken = 1;
    return m;
  };
  await z.draai({ nu, apiKey: null, env: {}, scrape, haalTekst: async () => {}, beoordeelClaims: oordeel });
  item = leesData(map, "agenda.json").items.find((i) => i.kop === "Zaans debuut-concert");
  assert.equal(item.zichtbaar, true);
  assert.equal(item.relevantie.ai.oordeel, "ja");
  assert.equal(item.relevantie.ai.zinKlopt, true);
});

test("een kapotte AI laat de run niet crashen en de agenda blijft staan", async () => {
  fs.rmSync(map, { recursive: true, force: true });
  fs.mkdirSync(map);
  const r = await z.draai({ nu, apiKey: null, env: {}, scrape, haalTekst: async () => {}, beoordeelClaims: async () => { throw new Error("AI stuk"); } });
  assert.ok(r);
  const items = leesData(map, "agenda.json").items;
  assert.equal(items.find((i) => i.kop === "Zaans debuut-concert").zichtbaar, true);
});

// ---------- bouwAgenda ----------

const ruw = (titel, samenvatting = "") => W(titel.toLowerCase().replace(/\W+/g, "-"), titel, samenvatting);

test("een bron die later op het filter wordt gezet, wordt opnieuw beoordeeld (de Waarheen-bug)", () => {
  const eerst = wire.bouwAgenda({ ruweBerichten: [ruw("Gewone avond in de bieb")], bronPerId: BRONNEN });
  assert.equal(eerst.items[0].zichtbaar, false);
  // het item is ooit beoordeeld toen de bron nog op "alles" stond, met dezelfde regelversie
  const oud = { ...eerst.items[0], zichtbaar: true, relevantie: { zichtbaar: true, regel: null, woorden: null, regelVersie: REGEL_VERSIE, filter: "alles" } };
  const { items } = wire.bouwAgenda({ ruweBerichten: [ruw("Gewone avond in de bieb")], bronPerId: BRONNEN, bestaand: [oud] });
  assert.equal(items[0].zichtbaar, false, "de beoordeling van toen telt niet meer");
  assert.equal(items[0].relevantie.filter, "eerste-of-jubileum");
});

test("een beoordeling met hetzelfde filter en dezelfde regelversie blijft ongemoeid", () => {
  const eerst = wire.bouwAgenda({ ruweBerichten: [ruw("Debuut van de zaalband", "Het debuut van de zaalband.")], bronPerId: BRONNEN });
  const behouden = { ...eerst.items[0], relevantie: { ...eerst.items[0].relevantie, ai: { oordeel: "nee", promptVersie: "x" }, zichtbaar: false }, zichtbaar: false };
  const { items } = wire.bouwAgenda({ ruweBerichten: [ruw("Debuut van de zaalband", "Het debuut van de zaalband.")], bronPerId: BRONNEN, bestaand: [behouden] });
  assert.equal(items[0].relevantie.ai.oordeel, "nee");
  assert.equal(items[0].zichtbaar, false);
});

test("bij nieuwe regels blijft een AI-oordeel over hetzelfde fragment gelden", () => {
  const { CLAIM_PROMPT_VERSIE } = require("../verwerking/agenda-claim");
  const eerst = wire.bouwAgenda({ ruweBerichten: [ruw("Debuut van de zaalband", "Het debuut van de zaalband.")], bronPerId: BRONNEN });
  const oordeel = { oordeel: "nee", promptVersie: CLAIM_PROMPT_VERSIE, reden: "r" };
  const oud = { ...eerst.items[0], relevantie: { ...eerst.items[0].relevantie, regelVersie: "oude-versie", ai: oordeel, zichtbaar: false }, zichtbaar: false };
  const { items } = wire.bouwAgenda({ ruweBerichten: [ruw("Debuut van de zaalband", "Het debuut van de zaalband.")], bronPerId: BRONNEN, bestaand: [oud] });
  assert.equal(items[0].relevantie.regelVersie, REGEL_VERSIE);
  assert.equal(items[0].relevantie.ai.oordeel, "nee");
  assert.equal(items[0].zichtbaar, false);
});

test("DYNAMISCH: het filter volgt het bronprofiel, niet een bronnaam: elke bron met het filter, in welke gemeente ook", () => {
  const rubrieken = require("../basis/rubrieken");
  assert.equal(rubrieken.profielVoor("zaans-nl").agendaFilter, "eerste-of-jubileum");
  assert.equal(rubrieken.profielVoor("waarheen-deorkaan-agenda").agendaFilter, "eerste-of-jubileum");
  // een bron zonder filter in haar profiel (ook een onbekende) laat alles door
  assert.equal(rubrieken.profielVoor("beverwijk-bron-zonder-profiel").agendaFilter, "alles");

  const { items } = wire.bouwAgenda({
    ruweBerichten: [
      W("x", "Eerste editie Beverwijkse Bierdag"),
      W("y", "Gewone avond"),
      { ...W("z", "Eerste editie Heemskerkse Dagen"), bronId: "zaans-nl" },
      { ...W("v", "Gewone avond in Beverwijk"), bronId: "beverwijk-bron-zonder-profiel" },
    ],
    bronPerId: { ...BRONNEN, "zaans-nl": { soort: "agenda" }, "beverwijk-bron-zonder-profiel": { soort: "agenda" } },
  });
  const zichtbaar = items.filter((i) => i.zichtbaar).map((i) => i.kop).sort();
  assert.deepEqual(zichtbaar, ["Eerste editie Beverwijkse Bierdag", "Eerste editie Heemskerkse Dagen", "Gewone avond in Beverwijk"]);
});

test("na een wijziging van de regels blijft een eerdere treffer zichtbaar tot de nieuwe beoordeling, alle andere wachten", () => {
  const nietVerrijkt = (titel, samenvatting) => W(titel.toLowerCase().replace(/\W+/g, "-"), titel, samenvatting, { _verrijkt: false });
  const bouw = (titel, samenvatting) => wire.bouwAgenda({ ruweBerichten: [ruw(titel, samenvatting)], bronPerId: BRONNEN }).items[0];
  const treffer = bouw("Debuut van de zaalband", "Het debuut van de zaalband.");
  const geenTreffer = bouw("Gewone avond in de bieb", "Gezellig.");
  assert.equal(treffer.zichtbaar, true);
  const oudeVersie = (i, extra = {}) => ({ ...i, relevantie: { ...i.relevantie, regelVersie: "oude-regels", ...extra } });

  // dezelfde bron, nieuwe regels, detailtekst nog niet binnen
  const a = wire.bouwAgenda({ ruweBerichten: [nietVerrijkt("Debuut van de zaalband")], bronPerId: BRONNEN, bestaand: [oudeVersie(treffer)] }).items[0];
  assert.equal(a.zichtbaar, true, "een eerdere treffer blijft staan");
  assert.equal(a.inAfwachting, false);
  assert.equal(a.relevantie.regelVersie, "oude-regels", "en wordt dus nog opnieuw beoordeeld");

  const b = wire.bouwAgenda({ ruweBerichten: [nietVerrijkt("Gewone avond in de bieb")], bronPerId: BRONNEN, bestaand: [oudeVersie(geenTreffer)] }).items[0];
  assert.equal(b.inAfwachting, true, "een item dat eerder afviel wacht gewoon");
  assert.equal(b.zichtbaar, false);

  const c = wire.bouwAgenda({ ruweBerichten: [nietVerrijkt("Debuut van de zaalband")], bronPerId: BRONNEN, bestaand: [oudeVersie(treffer, { filter: "alles", regel: null })] }).items[0];
  assert.equal(c.inAfwachting, true, "een beoordeling van een ander filter telt nooit");

  // en het item komt opnieuw in de rij voor een detailpagina-controle
  const wachtrij = wire.agendaTeVerrijken({ ruweBerichten: [nietVerrijkt("Debuut van de zaalband")], bronPerId: BRONNEN, bestaand: [oudeVersie(treffer)] });
  assert.equal(wachtrij.length, 1);
});

test("dezelfde URL met een andere titel of gewijzigde detailtekst krijgt een nieuwe beoordeling", () => {
  const bouw = (b, bestaand = []) => wire.bouwAgenda({ ruweBerichten: [b], bronPerId: BRONNEN, bestaand }).items;
  const oud = bouw(W("film", "Filmavond", "Wereldpremière van deze film."));
  assert.equal(oud[0].zichtbaar, true);
  const vervanger = W("film", "Andere film", "", { _verrijkt: false });
  assert.equal(wire.agendaTeVerrijken({ ruweBerichten: [vervanger], bronPerId: BRONNEN, bestaand: oud }).length, 1);
  assert.equal(bouw(vervanger, oud)[0].inAfwachting, true);
  assert.equal(bouw(W("film", "Filmavond", "Zie ook de première van een andere film."), oud)[0].zichtbaar, false);
});
