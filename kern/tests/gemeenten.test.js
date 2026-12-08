// De gemeentenstructuur: gemeenten/<id>/ en gemeenten/_regio/ met één bestand per bron (basis/gemeenten.js) en het
// wegschrijven van bronnen (gereedschap/bronnen-schrijver.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO = path.join(__dirname, "..", "..");
const echt = require("../basis/gemeenten");

// Laadt de loader en de schrijver opnieuw met een eigen gemeenten-map (de map wordt bij het laden gelezen).
function metMap(dir) {
  const oud = process.env.NHANP_GEMEENTEN_DIR;
  process.env.NHANP_GEMEENTEN_DIR = dir;
  for (const m of ["../basis/gemeenten", "../gereedschap/bronnen-schrijver", "../gereedschap/valideer-bronnen"]) delete require.cache[require.resolve(m)];
  const uit = { gemeenten: require("../basis/gemeenten"), schrijver: require("../gereedschap/bronnen-schrijver") };
  if (oud === undefined) delete process.env.NHANP_GEMEENTEN_DIR;
  else process.env.NHANP_GEMEENTEN_DIR = oud;
  return uit;
}
function kopie() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gemeenten-"));
  fs.cpSync(path.join(REPO, "gemeenten"), dir, { recursive: true });
  return dir;
}

test("Zaanstad is de standaardgemeente en _regio telt niet als gemeente", () => {
  assert.equal(echt.STANDAARD_GEMEENTE, "zaanstad");
  assert.ok(echt.gemeenteIds().includes("zaanstad"));
  assert.ok(!echt.gemeenteIds().includes("_regio"));
});

test("elke bron heeft een uniek id en een bekend type", () => {
  const lijst = echt.bronnenVoor();
  const ids = lijst.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, "dubbel bron-id");
  const { scraperVoorType } = require("../scrapers/scraper-register");
  for (const b of lijst) assert.ok(scraperVoorType(b.type), `${b.id}: geen scraper voor type ${b.type}`);
});

test("volgorde: elke gewone bron heeft een uniek getal, de lijst staat op volgorde en bewijsbronnen komen achteraan", () => {
  const records = echt.recordsVoor();
  const gewoon = records.filter((r) => r.record.lijst !== "bewijs");
  const getallen = gewoon.map((r) => r.record.volgorde);
  assert.ok(getallen.every((g) => Number.isFinite(g)), "elke bron heeft een volgorde");
  assert.equal(new Set(getallen).size, getallen.length, "twee bronnen hebben dezelfde volgorde");
  assert.deepEqual(getallen, [...getallen].sort((a, b) => a - b));
  assert.deepEqual(echt.bronnenVoor().map((b) => b.id), gewoon.map((r) => r.record.id));
  const laatsteGewone = Math.max(...getallen);
  for (const r of records.filter((x) => x.record.lijst === "bewijs")) assert.ok(r.record.volgorde > laatsteGewone, `${r.record.id} hoort achter de scrapers`);
});
test("velden met een underscore (toelichting) komen niet in de bronnen terecht", () => {
  for (const b of [...echt.bronnenVoor(), ...echt.bewijsBronnen()]) {
    assert.deepEqual(Object.keys(b).filter((k) => k.startsWith("_")), [], b.id);
  }
});

test("bewijsbronnen zijn geen gewone bronnen, en bronnen met een eigen scraper worden niet hersteld", () => {
  const bewijs = echt.bewijsBronnen().map((b) => b.id);
  assert.deepEqual(bewijs, ["rodi-zaanstad", "zaanstad-nieuws"]);
  const gewoon = echt.gewoneBronnen().map((b) => b.id);
  for (const id of bewijs) assert.ok(!gewoon.includes(id));
  for (const id of ["zaanstad-moties", "zaanstad-camera", "stroomstoringkaart", "vervoerregio-overzichten"]) assert.ok(!gewoon.includes(id), id);
  assert.ok(gewoon.includes("DeOrkaan") && gewoon.includes("nh-actueel"));
});

test("gemeente.json: plaatsen en iBabs-adres zijn ingevuld", () => {
  const g = echt.gemeente();
  assert.equal(g.id, "zaanstad");
  assert.match(g.ibabs, /^https:\/\/zaanstad\.bestuurlijkeinformatie\.nl$/);
  assert.ok(g.plaatsen.includes("zaandam") && g.plaatsen.includes("purmerend"));
  assert.equal(g._uitleg, undefined);
});

test("dataMap: data/<gemeente>/, en NHANP_DATA_DIR wint (alleen voor tests en proefruns)", () => {
  const oud = process.env.NHANP_DATA_DIR;
  delete process.env.NHANP_DATA_DIR;
  assert.equal(echt.dataMap("zaanstad"), path.join(REPO, "data", "zaanstad"));
  assert.equal(echt.dataMap("purmerend"), path.join(REPO, "data", "purmerend"));
  process.env.NHANP_DATA_DIR = "/tmp/ergens";
  assert.equal(echt.dataMap("zaanstad"), "/tmp/ergens");
  if (oud === undefined) delete process.env.NHANP_DATA_DIR;
  else process.env.NHANP_DATA_DIR = oud;
});

test("een tweede gemeente wordt opgepikt, samen met _regio, zonder dat Zaanstad verandert", () => {
  const dir = kopie();
  fs.rmSync(path.join(dir, "purmerend"), { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "purmerend", "bronnen"), { recursive: true });
  fs.writeFileSync(path.join(dir, "purmerend", "gemeente.json"), JSON.stringify({ id: "purmerend", naam: "Purmerend", plaatsen: ["purmerend"], ibabs: "https://x.nl" }));
  const bron = { id: "purmerend-test", lijst: "nieuws", volgorde: 1, profiel: { rubriek: "GEM", herkomst: "officieel", prio: 3, herschrijf: false }, scraper: { naam: "Test", categorie: "lokaal", type: "rss", url: "https://p.nl/rss" } };
  fs.writeFileSync(path.join(dir, "purmerend", "bronnen", "purmerend-test.json"), JSON.stringify(bron));
  const { gemeenten } = metMap(dir);
  assert.ok(gemeenten.gemeenteIds().includes("purmerend") && gemeenten.gemeenteIds().includes("zaanstad"));
  const p = gemeenten.bronnenVoor("purmerend").map((b) => b.id);
  assert.equal(p[0], "purmerend-test");
  assert.ok(p.includes("nh-actueel"), "_regio hoort bij elke gemeente");
  assert.ok(!p.includes("zaanstad-moties"), "bronnen van Zaanstad horen niet bij Purmerend");
  assert.deepEqual(gemeenten.bronnenVoor("zaanstad").map((b) => b.id), echt.bronnenVoor("zaanstad").map((b) => b.id));
});
test("schrijver: een nieuwe bron krijgt zijn eigen bestand, een agendabron komt in de lijst agenda", async () => {
  const dir = kopie();
  const { gemeenten, schrijver } = metMap(dir);
  const andereBron = fs.readFileSync(path.join(dir, "zaanstad", "bronnen", "ibabs-collegeberichten.json"), "utf-8");
  const nieuw = { id: "test-nieuws", naam: "Test nieuws", categorie: "lokaal", type: "rss", url: "https://t.nl/rss" };
  const r = await schrijver.schrijfBron(nieuw, "zaanstad", { profiel: { rubriek: "GEM", herkomst: "officieel", prio: 3, herschrijf: false } });
  assert.equal(r.actie, "toegevoegd");
  assert.equal(r.bestand, "gemeenten/zaanstad/bronnen/test-nieuws.json");
  const doc = JSON.parse(fs.readFileSync(path.join(dir, "zaanstad", "bronnen", "test-nieuws.json"), "utf-8"));
  assert.equal(doc.id, "test-nieuws");
  assert.equal(doc.lijst, "nieuws");
  assert.deepEqual(doc.profiel, { rubriek: "GEM", herkomst: "officieel", prio: 3, herschrijf: false });
  assert.deepEqual(doc.scraper, { naam: "Test nieuws", categorie: "lokaal", type: "rss", url: "https://t.nl/rss" }, "het id staat bovenaan, niet in de scraper");
  assert.equal(fs.readFileSync(path.join(dir, "zaanstad", "bronnen", "ibabs-collegeberichten.json"), "utf-8"), andereBron, "andere bronnen blijven ongemoeid");

  const ag = await schrijver.schrijfBron({ ...nieuw, id: "test-agenda", soort: "agenda", url: "https://t.nl/agenda-rss" }, "zaanstad", { profiel: { ...{ rubriek: "GEM", herkomst: "officieel", prio: 3, herschrijf: false }, agendaFilter: "alles" } });
  assert.equal(ag.bestand, "gemeenten/zaanstad/bronnen/test-agenda.json");
  const agendaDoc = JSON.parse(fs.readFileSync(path.join(dir, "zaanstad", "bronnen", "test-agenda.json"), "utf-8"));
  assert.equal(agendaDoc.lijst, "agenda");
  assert.ok(gemeenten.bronnenVoor("zaanstad").some((b) => b.id === "test-agenda"));
});

test("schrijver: een nieuwe bron zonder profiel wordt geweigerd en laat niets achter", async () => {
  const dir = kopie();
  const { schrijver } = metMap(dir);
  await assert.rejects(() => schrijver.schrijfBron({ id: "zonder-profiel", naam: "X", categorie: "lokaal", type: "rss", url: "https://t.nl/rss" }, "zaanstad"), /profiel ontbreekt/);
  assert.ok(!fs.existsSync(path.join(dir, "zaanstad", "bronnen", "zonder-profiel.json")));
});
test("schrijver: een bestaande bron wordt op dezelfde plek vervangen, ook in _regio, met behoud van de rest", async () => {
  const dir = kopie();
  const { schrijver } = metMap(dir);
  const pad = path.join(dir, "_regio", "bronnen", "nh-actueel.json");
  const voor = JSON.parse(fs.readFileSync(pad, "utf-8"));
  const r = await schrijver.schrijfBron({ id: "nh-actueel", ...voor.scraper, naam: "NH aangepast" }, "zaanstad");
  assert.equal(r.actie, "vervangen");
  assert.equal(r.bestand, "gemeenten/_regio/bronnen/nh-actueel.json");
  const na = JSON.parse(fs.readFileSync(pad, "utf-8"));
  assert.equal(na.scraper.naam, "NH aangepast");
  assert.equal(na.id, "nh-actueel");
  assert.deepEqual(na.profiel, voor.profiel, "het profiel blijft staan");
  assert.equal(na.volgorde, voor.volgorde, "de volgorde blijft staan");
  assert.deepEqual(na.dekking, voor.dekking, "de koppeling aan gemeenten blijft staan");
});
test("schrijver: een bron met een eigen scraper wordt nooit overschreven", async () => {
  const dir = kopie();
  const { schrijver } = metMap(dir);
  const pad = path.join(dir, "zaanstad", "bronnen", "zaanstad-moties.json");
  const voor = fs.readFileSync(pad, "utf-8");
  await assert.rejects(() => schrijver.schrijfBron({ id: "zaanstad-moties", naam: "x", categorie: "lokaal", type: "rss", url: "https://x.nl/rss" }, "zaanstad"), /eigen scraper/);
  assert.equal(fs.readFileSync(pad, "utf-8"), voor);
});
test("schrijver: een ongeldige bron wordt teruggedraaid", async () => {
  const dir = kopie();
  const { schrijver } = metMap(dir);
  const { valideerBronnen } = require("../gereedschap/valideer-bronnen");
  const kapot = { id: "kapot", naam: "Kapot", categorie: "lokaal", type: "rss" };
  assert.ok(valideerBronnen([kapot]).length > 0, "voorwaarde: de validatie keurt deze bron af");
  await assert.rejects(() => schrijver.schrijfBron(kapot, "zaanstad", { profiel: { rubriek: "GEM", herkomst: "officieel", prio: 3, herschrijf: false } }), /teruggezet/);
  assert.ok(!fs.existsSync(path.join(dir, "zaanstad", "bronnen", "kapot.json")), "het nieuwe bestand is weer weg");
  // Een bestaande bron die ongeldig wordt gemaakt, krijgt zijn oude bestand terug.
  const pad = path.join(dir, "_regio", "bronnen", "nh-actueel.json");
  const voor = fs.readFileSync(pad, "utf-8");
  await assert.rejects(() => schrijver.schrijfBron({ id: "nh-actueel", naam: "x", categorie: "lokaal", type: "rss" }, "zaanstad"), /teruggezet/);
  assert.equal(fs.readFileSync(pad, "utf-8"), voor);
});
