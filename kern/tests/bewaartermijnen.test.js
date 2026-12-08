// De bewaartermijnen staan op een plek (basis/bewaartermijnen.js); alles wat bewaart volgt die constanten.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const KERN = path.join(__dirname, "..");
const termijnen = require("../basis/bewaartermijnen");
const wire = require("../ai/wire");
const tekstarchief = require("../verwerking/tekstarchief");
const agendaSignalering = require("../functies/agenda-signalering");
const { MAX_LEEFTIJD_DAGEN } = require("../basis/hulpmiddelen");

const DAG_MS = 24 * 3600 * 1000;

test("de afgesproken termijnen: nieuws 7 dagen, agenda 14 vooruit en 2 dagen na de einddatum", () => {
  assert.equal(termijnen.NIEUWS_BEWAAR_DAGEN, 7);
  assert.equal(termijnen.AGENDA_VOORUIT_DAGEN, 14);
  assert.equal(termijnen.AGENDA_NA_EINDDAG_DAGEN, 2);
  assert.equal(MAX_LEEFTIJD_DAGEN, 1, "het nieuwsvenster: vandaag en gisteren");
});

test("berichten, tekstarchief en agendasignalering volgen dezelfde nieuwstermijn", () => {
  assert.equal(wire.BERICHTEN_MAX_DAGEN, termijnen.NIEUWS_BEWAAR_DAGEN);
  assert.equal(tekstarchief.BEWAAR_DAGEN, termijnen.NIEUWS_BEWAAR_DAGEN);
  assert.equal(agendaSignalering.BEWAAR_DAGEN, termijnen.NIEUWS_BEWAAR_DAGEN);
});

test("de agenda volgt dezelfde termijnen, en de tekst voor agenda-items even ver vooruit", () => {
  assert.equal(wire.AGENDA_VOORUIT_DAGEN, termijnen.AGENDA_VOORUIT_DAGEN);
  assert.equal(wire.AGENDA_TERUG_DAGEN, termijnen.AGENDA_NA_EINDDAG_DAGEN);
});

test("de bewaartermijn is nooit korter dan een ophaalvenster, anders komt een item opnieuw binnen als nieuw", () => {
  const bron = (bestand) => fs.readFileSync(path.join(KERN, "scrapers", bestand), "utf-8");
  const venster = (tekst, naam) => Number(new RegExp(`const ${naam} = (\\d+)`).exec(tekst)[1]);
  const moties = bron("moties.js");
  const vragen = bron("schriftelijke-vragen.js");
  for (const dagen of [venster(moties, "MOTIE_VENSTER_DAGEN"), venster(vragen, "VRAAG_VENSTER_DAGEN"), venster(vragen, "ANTWOORD_VENSTER_DAGEN"), MAX_LEEFTIJD_DAGEN]) {
    assert.ok(termijnen.NIEUWS_BEWAAR_DAGEN >= dagen, `ophaalvenster van ${dagen} dagen is langer dan de bewaartermijn`);
  }
  // Moties en vragen krijgen als tijd het moment waarop NH-ANP ze zag, dus 7 dagen bewaren dekt hun venster van 7 dagen.
  assert.match(moties, /gepubliceerdOp: nu\.toISOString\(\)/);
  assert.match(vragen, /gepubliceerdOp: nu\.toISOString\(\)/);
});

test("voegBerichtenSamen: een bericht van 8 dagen oud verdwijnt, een van 6 dagen blijft", () => {
  const nu = new Date("2027-01-20T12:00:00Z");
  const oud = { id: "oud", tijd: new Date(nu.getTime() - 8 * DAG_MS).toISOString() };
  const nog = { id: "nog", tijd: new Date(nu.getTime() - 6 * DAG_MS).toISOString() };
  assert.deepEqual(wire.voegBerichtenSamen([oud, nog], [], nu).map((r) => r.id), ["nog"]);
});

test("bouwAgenda: een afgelopen item verdwijnt 2 dagen na de einddatum, niet eerder", () => {
  const { vandaagAmsterdam } = require("../basis/hulpmiddelen");
  const plus = (n) => new Date(new Date(`${vandaagAmsterdam()}T12:00:00Z`).getTime() + n * DAG_MS).toISOString().slice(0, 10);
  const item = (id, eindPlus) => ({ id, afkomst: "bron", bronId: "b", kop: id, start: null, startDag: plus(eindPlus), eindDag: plus(eindPlus), zichtbaar: true, laatstGezienOp: new Date().toISOString(), eerstGezienOp: new Date().toISOString() });
  const { items } = wire.bouwAgenda({ ruweBerichten: [], bronPerId: new Map(), bestaand: [item("twee-dagen-geleden", -2), item("drie-dagen-geleden", -3), item("morgen", 1)] });
  assert.deepEqual(items.map((i) => i.id).sort(), ["morgen", "twee-dagen-geleden"]);
});
