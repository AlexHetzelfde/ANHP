// De stroompiek is één getal voor alle gemeenten samen (data/stroom-piek.json).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ernst = require("../signalering/stroom-ernst");
const { werkGedeeldePiekBij } = require("../gereedschap/voeg-resultaten-samen");

const nieuweMap = () => fs.mkdtempSync(path.join(os.tmpdir(), "nhanp-piek-"));
const zet = (map, ...delen) => {
  const inhoud = delen.pop();
  const pad = path.join(map, ...delen);
  fs.mkdirSync(path.dirname(pad), { recursive: true });
  fs.writeFileSync(pad, JSON.stringify(inhoud));
};
const lees = (map, ...delen) => JSON.parse(fs.readFileSync(path.join(map, ...delen), "utf-8"));

test("hoogstePiek: de hoogste wint, ongeldige staten tellen niet mee", () => {
  const a = { piek: 300, sinds: "x", url: "a", titel: "A" };
  const b = { piek: 50, sinds: "y", url: "b", titel: "B" };
  assert.equal(ernst.hoogstePiek(b, a).url, "a");
  assert.equal(ernst.hoogstePiek(a, b).url, "a");
  assert.equal(ernst.hoogstePiek(null, { piek: "veel" }, { piek: -5 }, b).url, "b");
  assert.equal(ernst.hoogstePiek().piek, 0);
  assert.equal(ernst.hoogstePiek(a, { ...a, url: "twee" }).url, "a", "bij gelijke stand wint de eerste");
});

test("leesPiekUitMap: geen map, geen bestand of kapot bestand geeft een lege piek", () => {
  assert.equal(ernst.leesPiekUitMap(null).piek, 0);
  assert.equal(ernst.leesPiekUitMap(nieuweMap()).piek, 0);
  const kapot = nieuweMap();
  fs.writeFileSync(path.join(kapot, "stroom-piek.json"), "{niet json");
  assert.equal(ernst.leesPiekUitMap(kapot).piek, 0);
});

test("samenvoegen: de hoogste piek van alle gemeenten wordt data/stroom-piek.json en de rest wordt opgeruimd", () => {
  const data = nieuweMap();
  zet(data, "zaanstad", "stroom-piek.json", { piek: 300, sinds: "s1", url: "u300", titel: "Amsterdam" });
  zet(data, "haarlem", "stroom-piek.json", { piek: 300, sinds: "s1", url: "u300", titel: "Amsterdam" });
  zet(data, "regio", "stroom-piek.json", { piek: 50, sinds: "s2", url: "u50", titel: "Watergang" });
  const r = werkGedeeldePiekBij(data);
  assert.equal(r.piek, 300);
  assert.equal(lees(data, "stroom-piek.json").url, "u300");
  for (const g of ["zaanstad", "haarlem", "regio"]) assert.equal(fs.existsSync(path.join(data, g, "stroom-piek.json")), false);
});

test("samenvoegen: een nieuwe hogere piek van een gemeente wint van de gedeelde; een lagere nooit", () => {
  const data = nieuweMap();
  zet(data, "stroom-piek.json", { piek: 300, sinds: "s1", url: "u300", titel: "oud" });
  zet(data, "zaanstad", "stroom-piek.json", { piek: 900, sinds: "s3", url: "u900", titel: "groot" });
  zet(data, "regio", "stroom-piek.json", { piek: 50, sinds: "s2", url: "u50", titel: "klein" });
  assert.equal(werkGedeeldePiekBij(data).piek, 900);
  assert.equal(lees(data, "stroom-piek.json").url, "u900");
  // Een run daarna met alleen lagere pieken laat de piek staan.
  zet(data, "regio", "stroom-piek.json", { piek: 10, sinds: "s4", url: "u10", titel: "klein" });
  const r = werkGedeeldePiekBij(data);
  assert.equal(r.piek, 900);
  assert.equal(r.gewijzigd, false);
});

test("samenvoegen: zonder enige piek gebeurt er niets", () => {
  const data = nieuweMap();
  fs.mkdirSync(path.join(data, "zaanstad"));
  assert.deepEqual(werkGedeeldePiekBij(data), { piek: 0, gewijzigd: false, opgeruimd: [] });
  assert.equal(fs.existsSync(path.join(data, "stroom-piek.json")), false);
});

test("run: een gemeente gebruikt de gedeelde piek, ook als haar eigen piek lager is", async () => {
  const gedeeld = nieuweMap();
  zet(gedeeld, "stroom-piek.json", { piek: 300, sinds: "s1", url: "u300", titel: "Amsterdam" });
  process.env.NHANP_GEDEELDE_DATA_DIR = gedeeld;
  try {
    const { tijdelijkeDataMap, leesData } = require("./helpers");
    const map = tijdelijkeDataMap();
    zet(map, "stroom-piek.json", { piek: 50, sinds: "s2", url: "u50", titel: "Watergang" });
    const z = require("../nh-anp");
    const nu = new Date();
    const dag = nu.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
    const storing = {
      bronId: "stroomstoringkaart", bronNaam: "Stroomstoringkaart", categorie: "lokaal",
      url: `https://www.stroomstoringkaart.nl/storing/${dag.slice(0, 4)}/watergang-${dag}-fffced`,
      titel: "Stroomstoring in Watergang", samenvatting: "Stroomstoring in Watergang. Ongeveer 50 huishoudens zijn zonder stroom.",
      huishoudensAantal: 50, gepubliceerdOp: nu.toISOString(), vasteRubriek: "112", geenAi: true,
    };
    const r = await z.draai({ nu, apiKey: null, env: {}, scrape: async () => [storing], haalTekst: async () => {} });
    const rec = r.records.find((x) => x.url === storing.url);
    assert.equal(rec.ernst.piek, 300, "50 wordt afgezet tegen de gedeelde piek van 300, niet tegen de eigen piek van 50");
    assert.equal(rec.rood, undefined, "50 van 300 (17%) is niet rood");
    assert.equal(leesData(map, "stroom-piek.json").piek, 300, "het eigen bestand volgt de gedeelde piek");
  } finally {
    delete process.env.NHANP_GEDEELDE_DATA_DIR;
  }
});
