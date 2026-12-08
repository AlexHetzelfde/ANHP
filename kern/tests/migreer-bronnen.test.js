// De eenmalige conversie van de oude configuratie (nieuws.json, agenda.json, signalering.json, rubrieken.json,
// bronvolgorde en het menu) naar één bestand per bron (gereedschap/migreer-bronnen.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { zetOm, voerUit, ROLLEN_UIT_CODE } = require("../gereedschap/migreer-bronnen");
const bronrecord = require("../basis/bronrecord");

const P = (rubriek) => ({ rubriek, herkomst: "officieel", prio: 3, herschrijf: false });
const S = (naam, extra = {}) => ({ naam, categorie: "lokaal", type: "rss", url: `https://${naam}.nl/rss`, ...extra });
const json = (o) => JSON.stringify(o, null, 2);

// Een kleine configuratie in de OUDE vorm.
function oudeConfig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migreer-bronnen-"));
  const w = (rel, o) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), json(o));
  };
  w("gemeenten/zaanstad/gemeente.json", { id: "zaanstad", naam: "Zaanstad", ibabs: "https://z.nl", plaatsen: ["zaandam"], bronvolgorde: ["b", "a"], _uitleg: "blijft" });
  w("gemeenten/zaanstad/nieuws.json", { bronnen: [{ id: "a", ...S("a") }, { id: "b", ...S("b", { _opmerking: "blijft ook" }) }] });
  w("gemeenten/zaanstad/agenda.json", { bronnen: [{ id: "ag", ...S("ag", { soort: "agenda" }) }] });
  w("gemeenten/zaanstad/signalering.json", { scrapers: [{ id: "DeOrkaan", ...S("orkaan") }], bewijs: [{ id: "rodi-zaanstad", naam: "Rodi", feedUrl: "https://rodi.nl/feed" }] });
  w("gemeenten/zaanstad/rubrieken.json", { rubrieken: [{ code: "GEM", naam: "Gemeente" }, { code: "ALG", naam: "Overig" }], bronnen: { a: P("GEM"), b: P("GEM"), ag: { ...P("GEM"), agendaFilter: "alles" }, DeOrkaan: { ...P("ALG"), herkomst: "signaal" } } });
  w("gemeenten/_regio/nieuws.json", { bronnen: [{ id: "r1", ...S("r1") }] });
  w("gemeenten/_regio/rubrieken.json", { bronnen: { r1: P("ALG") } });
  w("gemeenten.json", {
    gemeenten: [{ id: "zaanstad", naam: "Zaanstad", plaatsen: ["Zaandam", "Krommenie"] }, { id: "purmerend", naam: "Purmerend", plaatsen: ["Beemster"] }],
    negeer: ["Zaanstreek-Waterland"],
    bronnen: { a: "zaanstad", r1: ["zaanstad", "purmerend"] },
  });
  return { dir, gemeentenMap: path.join(dir, "gemeenten"), menuBestand: path.join(dir, "gemeenten.json"), configMap: path.join(dir, "config") };
}

test("conversie: elke bron krijgt een eigen bestand met scraper, profiel, volgorde, dekking en rol", () => {
  const o = oudeConfig();
  const plan = zetOm(o);
  const bestand = (map, id) => JSON.parse(plan.schrijf.find((s) => s.pad === path.join(o.gemeentenMap, map, "bronnen", `${id}.json`)).inhoud);

  const a = bestand("zaanstad", "a");
  assert.deepEqual(a, { id: "a", lijst: "nieuws", volgorde: 20, dekking: "zaanstad", profiel: P("GEM"), scraper: S("a") });
  assert.deepEqual(Object.keys(a), ["id", "lijst", "volgorde", "dekking", "profiel", "scraper"], "vaste veldvolgorde");
  assert.equal(bestand("zaanstad", "b").volgorde, 10, "staat het eerst in bronvolgorde");
  assert.deepEqual(bestand("zaanstad", "b").scraper._opmerking, "blijft ook", "toelichting in de scraper blijft");
  assert.equal(bestand("zaanstad", "b").dekking, undefined, "geen koppeling in het oude menu = geen dekking");

  const ag = bestand("zaanstad", "ag");
  assert.equal(ag.lijst, "agenda");
  assert.equal(ag.profiel.agendaFilter, "alles");

  // Bronnen die niet in bronvolgorde stonden komen daarachter, in de volgorde waarin de oude code ze vond:
  // eerst nieuws, agenda, scrapers van de gemeente, dan _regio.
  assert.equal(bestand("zaanstad", "ag").volgorde, 30);
  assert.equal(bestand("zaanstad", "DeOrkaan").volgorde, 40);
  assert.equal(bestand("_regio", "r1").volgorde, 50);
  assert.deepEqual(bestand("_regio", "r1").dekking, ["zaanstad", "purmerend"]);

  const orkaan = bestand("zaanstad", "DeOrkaan");
  assert.equal(orkaan.lijst, "signalering");
  assert.deepEqual(orkaan.rollen, ["media"], "de rol komt uit de code van vóór de herindeling");
  assert.equal(orkaan.kortNaam, "De Orkaan");

  const rodi = bestand("zaanstad", "rodi-zaanstad");
  assert.equal(rodi.lijst, "bewijs");
  assert.equal(rodi.volgorde, 1010, "bewijsbronnen staan achter alle scrapers");
  assert.equal(rodi.profiel, undefined);

  for (const s of plan.schrijf.filter((x) => x.pad.includes(`${path.sep}bronnen${path.sep}`))) {
    const r = JSON.parse(s.inhoud);
    assert.deepEqual(bronrecord.valideerRecord(r, `${r.id}.json`), [], r.id);
  }
});

test("conversie: gemeente.json verliest bronvolgorde en krijgt de kernen, het menu levert lege gemeenten, de gedeelde config komt in config/", () => {
  const o = oudeConfig();
  const plan = zetOm(o);
  const doc = (pad) => JSON.parse(plan.schrijf.find((s) => s.pad === pad).inhoud);
  const z = doc(path.join(o.gemeentenMap, "zaanstad", "gemeente.json"));
  assert.equal(z.bronvolgorde, undefined);
  assert.deepEqual(z.kernen, ["Zaandam", "Krommenie"]);
  assert.deepEqual(Object.keys(z), ["id", "naam", "kernen", "ibabs", "plaatsen", "_uitleg"], "kernen komt direct na de naam");
  assert.deepEqual(doc(path.join(o.gemeentenMap, "purmerend", "gemeente.json")), { id: "purmerend", naam: "Purmerend", kernen: ["Beemster"] });
  assert.ok(plan.meldingen.some((m) => /gemeenten\/purmerend\/ is nieuw aangemaakt/.test(m)));
  assert.deepEqual(doc(path.join(o.configMap, "rubrieken.json")).rubrieken, [{ code: "GEM", naam: "Gemeente" }, { code: "ALG", naam: "Overig" }]);
  assert.deepEqual(doc(path.join(o.configMap, "plaatsnamen.json")).negeer, ["Zaanstreek-Waterland"]);
  assert.deepEqual(plan.verwijder.map((p) => path.relative(o.gemeentenMap, p)).sort(), [
    "_regio/nieuws.json", "_regio/rubrieken.json", "zaanstad/agenda.json", "zaanstad/nieuws.json", "zaanstad/rubrieken.json", "zaanstad/signalering.json",
  ]);
});

test("conversie: voerUit schrijft en verwijdert; een tweede keer weigert, want dan is er al omgezet", () => {
  const o = oudeConfig();
  voerUit(zetOm(o));
  assert.ok(fs.existsSync(path.join(o.gemeentenMap, "zaanstad", "bronnen", "a.json")));
  assert.ok(!fs.existsSync(path.join(o.gemeentenMap, "zaanstad", "nieuws.json")));
  assert.ok(fs.existsSync(path.join(o.configMap, "rubrieken.json")));
  const { records, fouten } = bronrecord.leesRecords(o.gemeentenMap, "zaanstad");
  assert.deepEqual(fouten, []);
  assert.equal(records.length, 5);
  assert.throws(() => zetOm(o), /al omgezet/);
});

test("conversie: een dubbel bron-id is een fout, en rollen voor bronnen die er niet zijn worden gemeld", () => {
  const o = oudeConfig();
  const nieuws = JSON.parse(fs.readFileSync(path.join(o.gemeentenMap, "zaanstad", "nieuws.json"), "utf-8"));
  nieuws.bronnen.push({ id: "r1", ...S("dubbel") });
  fs.writeFileSync(path.join(o.gemeentenMap, "zaanstad", "nieuws.json"), json(nieuws));
  assert.throws(() => zetOm(o), /dubbel voor: r1/);
  nieuws.bronnen.pop();
  fs.writeFileSync(path.join(o.gemeentenMap, "zaanstad", "nieuws.json"), json(nieuws));
  const meldingen = zetOm(o).meldingen;
  assert.ok(meldingen.some((m) => /rol voor "zaanstad-kalender" is niet toegepast/.test(m)), meldingen.join(" / "));
  assert.ok(!meldingen.some((m) => /"DeOrkaan"/.test(m)), "DeOrkaan bestaat wel");
});

test("conversie: de rollen uit de code van vóór de herindeling zijn volledig en gebruiken alleen bekende rollen", () => {
  assert.deepEqual(Object.keys(ROLLEN_UIT_CODE).sort(), ["DeOrkaan", "bekendmakingen", "rodi-zaanstad", "stroomstoringkaart", "veiligheidsregio-nieuws", "wetenregelgeving", "zaanstad-camera", "zaanstad-kalender", "zaanstad-nieuws"]);
  for (const [id, r] of Object.entries(ROLLEN_UIT_CODE)) for (const rol of r.rollen) assert.ok(rol in bronrecord.ROLLEN, `${id}: ${rol}`);
});

test("conversie: het script heeft een droogloop die niets verandert", () => {
  const cli = path.join(__dirname, "..", "gereedschap", "migreer-bronnen.js");
  const voor = fs.existsSync(path.join(__dirname, "..", "..", "gemeenten", "zaanstad", "nieuws.json"));
  assert.equal(voor, false, "de repo zelf is al omgezet");
  const r = spawnSync(process.execPath, [cli, "--droog"], { encoding: "utf-8" });
  assert.equal(r.status, 1, "op een al omgezette repo weigert het script");
  assert.match(r.stderr, /al omgezet/);
});
