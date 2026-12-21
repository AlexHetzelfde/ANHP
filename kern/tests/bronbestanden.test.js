// Het model "één bestand per bron" (basis/bronrecord.js, basis/gemeenten.js), de rollen, het berekende menu en
// de validatie van de hele configuratie (gereedschap/valideer-configuratie.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const REPO = path.join(__dirname, "..", "..");
const bronrecord = require("../basis/bronrecord");
const echt = require("../basis/gemeenten");

const PROFIEL = { rubriek: "GEM", herkomst: "officieel", prio: 3, herschrijf: false };
const SCRAPER = { naam: "Test", categorie: "lokaal", type: "rss", url: "https://t.nl/rss" };
const record = (extra = {}) => ({ id: "test-bron", lijst: "nieuws", profiel: PROFIEL, scraper: SCRAPER, ...extra });

// Een eigen kopie van gemeenten/, config/ en gemeenten.json, met de modules opnieuw geladen daarop.
function omgeving() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bronbestanden-"));
  fs.cpSync(path.join(REPO, "gemeenten"), path.join(dir, "gemeenten"), { recursive: true });
  fs.cpSync(path.join(REPO, "config"), path.join(dir, "config"), { recursive: true });
  fs.copyFileSync(path.join(REPO, "gemeenten.json"), path.join(dir, "gemeenten.json"));
  const sleutels = { NHANP_GEMEENTEN_DIR: path.join(dir, "gemeenten"), NHANP_CONFIG_DIR: path.join(dir, "config"), NHANP_DEKKING_BESTAND: path.join(dir, "gemeenten.json") };
  const oud = Object.fromEntries(Object.keys(sleutels).map((k) => [k, process.env[k]]));
  Object.assign(process.env, sleutels);
  for (const m of ["../basis/gemeenten", "../basis/rubrieken", "../gereedschap/valideer-configuratie", "../gereedschap/valideer-bronnen"]) delete require.cache[require.resolve(m)];
  const uit = {
    dir,
    env: sleutels,
    gemeenten: require("../basis/gemeenten"),
    valideer: require("../gereedschap/valideer-configuratie"),
    pad: (...d) => path.join(dir, ...d),
    lees: (...d) => JSON.parse(fs.readFileSync(path.join(dir, ...d), "utf-8")),
    schrijf: (d, o) => fs.writeFileSync(path.join(dir, ...d), `${JSON.stringify(o, null, 2)}\n`),
  };
  for (const [k, v] of Object.entries(oud)) (v === undefined ? delete process.env[k] : (process.env[k] = v));
  return uit;
}

// ---------------------------------------------------------------- bronrecord: schema

test("bronrecord: een geldig record heeft geen meldingen, ook een bewijsbron zonder profiel", () => {
  assert.deepEqual(bronrecord.valideerRecord(record({ volgorde: 10, dekking: ["zaanstad", "purmerend"], rollen: ["media"], kortNaam: "T", spiegelgroep: "g" }), "test-bron.json"), []);
  assert.deepEqual(bronrecord.valideerRecord({ id: "b", lijst: "bewijs", volgorde: 1010, scraper: SCRAPER }, "b.json"), []);
});

test("bronrecord: elke fout wordt duidelijk benoemd", () => {
  const f = (r, naam = "test-bron.json") => bronrecord.valideerRecord(r, naam).join("|");
  assert.match(f(record({ id: "slecht id!" })), /geen geldige naam/);
  assert.match(f(record(), "ander.json"), /heet ander\.json maar de id is "test-bron"/);
  assert.match(f(record({ lijst: "nieuw" })), /lijst "nieuw" is onbekend/);
  assert.match(f(record({ volgorde: "10" })), /volgorde moet een getal zijn/);
  assert.match(f(record({ dekking: 5 })), /dekking moet/);
  assert.match(f(record({ dekking: [] })), /dekking moet/);
  assert.match(f(record({ rollen: ["mediaa"] })), /rol "mediaa" is onbekend/);
  assert.match(f(record({ rollen: "media" })), /rollen moet een lijst zijn/);
  assert.match(f(record({ kortNaam: 3 })), /kortNaam moet tekst zijn/);
  assert.match(f(record({ profiel: undefined })), /profiel ontbreekt/);
  assert.match(f(record({ scraper: undefined })), /scraper ontbreekt/);
  assert.match(f(record({ scraper: { id: "x", ...SCRAPER } })), /scraper mag geen "id"/);
  assert.match(f(record({ onbekend: 1 })), /onbekend veld "onbekend"/);
  assert.match(bronrecord.valideerRecord([], "x.json").join("|"), /geen object/);
  assert.deepEqual(bronrecord.valideerRecord(record({ _uitleg: "toelichting is toegestaan" }), "test-bron.json"), []);
});

test("bronrecord: schrijfRecord zet de velden in vaste volgorde, weigert ongeldige records en leest terug wat het schreef", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bronrecord-"));
  const pad = bronrecord.schrijfRecord(dir, "zaanstad", { scraper: SCRAPER, profiel: PROFIEL, dekking: "zaanstad", rollen: ["media"], volgorde: 5, lijst: "nieuws", _uitleg: "u", id: "test-bron" });
  assert.equal(pad, path.join(dir, "zaanstad", "bronnen", "test-bron.json"));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(pad, "utf-8"))), ["_uitleg", "id", "lijst", "volgorde", "dekking", "rollen", "profiel", "scraper"]);
  assert.throws(() => bronrecord.schrijfRecord(dir, "zaanstad", record({ lijst: "fout" })), /ongeldig/);
  assert.ok(!fs.existsSync(path.join(dir, "zaanstad", "bronnen", "test-bron.json.tmp")));
  const { records, fouten } = bronrecord.leesRecords(dir, "zaanstad");
  assert.equal(records.length, 1);
  assert.deepEqual(fouten, []);
  assert.deepEqual(bronrecord.scraperVan(records[0].record), { id: "test-bron", ...SCRAPER }, "het id staat vooraan in de bron zoals de rest van NH-ANP hem kent");
});

test("bronrecord: een kapot of ongeldig bestand komt bij de fouten en de rest wordt gewoon gelezen", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bronrecord-"));
  const bronnen = path.join(dir, "x", "bronnen");
  fs.mkdirSync(bronnen, { recursive: true });
  fs.writeFileSync(path.join(bronnen, "goed.json"), JSON.stringify(record({ id: "goed" })));
  fs.writeFileSync(path.join(bronnen, "kapot.json"), "{ dit is geen json");
  fs.writeFileSync(path.join(bronnen, "ongeldig.json"), JSON.stringify(record({ id: "ongeldig", lijst: "fout" })));
  fs.writeFileSync(path.join(bronnen, "notities.txt"), "wordt genegeerd");
  const { records, fouten } = bronrecord.leesRecords(dir, "x");
  assert.deepEqual(records.map((r) => r.record.id), ["goed"]);
  assert.equal(fouten.length, 2);
  assert.match(fouten.find((f) => f.bestand === "kapot.json").melding, /geen geldig JSON/);
  assert.match(fouten.find((f) => f.bestand === "ongeldig.json").melding, /lijst "fout"/);
  assert.deepEqual(bronrecord.leesRecords(dir, "bestaat-niet"), { records: [], fouten: [] });
});

// ---------------------------------------------------------------- gemeenten: rollen, volgorde, kapotte bestanden

test("een kapot bronbestand haalt de run niet neer: het wordt overgeslagen en één keer gemeld", () => {
  const o = omgeving();
  fs.writeFileSync(o.pad("gemeenten", "zaanstad", "bronnen", "kapot.json"), "{ kapot");
  const regels = [];
  const origineel = console.error;
  console.error = (...a) => regels.push(a.join(" "));
  try {
    const eerste = o.gemeenten.bronnenVoor("zaanstad").map((b) => b.id);
    o.gemeenten.bronnenVoor("zaanstad");
    o.gemeenten.alleBronnen();
    assert.deepEqual(eerste, echt.bronnenVoor("zaanstad").map((b) => b.id), "alle andere bronnen zijn er nog");
  } finally {
    console.error = origineel;
  }
  assert.equal(regels.filter((r) => r.includes("kapot.json")).length, 1, `één melding, niet meer: ${regels.join(" / ")}`);
  assert.match(regels[0], /\[bronnen\].*wordt overgeslagen.*geen geldig JSON/);
  assert.equal(o.gemeenten.recordFouten().length, 1, "de validatie ziet het wel");
});

test("rollen: de lijsten die de code gebruikt zijn gelijk aan de handgeschreven lijsten van vroeger", () => {
  // Dit zijn de lijsten uit signalering/prioriteit/instellingen.js van vóór de herindeling. De volgorde telt: de
  // routes-stempel is een hash van deze lijsten; verandert de volgorde, dan denkt NH-ANP dat de routes zijn aangepast.
  assert.deepEqual(echt.bronIdsMetRol("media"), ["DeOrkaan", "rodi-zaanstad", "zaanstad-nieuws"]);
  assert.deepEqual(echt.bronIdsMetRol("hulpdienst"), ["veiligheidsregio-nieuws", "stroomstoringkaart"]);
  assert.deepEqual(echt.spiegelGroepen(), [["bekendmakingen", "wetenregelgeving"]]);
  assert.deepEqual(echt.bronIdsMetRol("echo"), [], "geen enkel medium heeft de echo-rol: elk medium dat publiceert telt mee");
  assert.deepEqual(echt.bronIdsMetRol("geen-ai-kop").sort(), ["stroomstoringkaart", "zaanstad-camera"]);
  assert.deepEqual(echt.bronIdsMetRol("camera"), ["zaanstad-camera"]);
  assert.deepEqual(echt.bronIdsMetRol("vergaderkalender"), ["zaanstad-kalender"]);
  assert.deepEqual(echt.bronIdsMetRol("routine").sort(), ["bekendmakingen", "wetenregelgeving", "zaanstad-camera", "zaanstad-kalender"]);
});

test("signaleringsmedia: een bron met lijst signalering telt als medium voor het samengestelde nieuws", () => {
  // de echte bronnen: de drie media van het eerste uur horen er altijd bij. Er kunnen er meer bijkomen, want elke bron die via
  // "Bron toevoegen" als signalering is toegevoegd telt vanzelf mee (zo kwamen op 16 december drie lokale media erbij); daarom
  // geen vaste lijst. Zonder bewijsbronnen blijven Rodi en Zaanstad Nieuws buiten.
  const media = echt.bronIdsSignaleringsmedia();
  for (const id of ["DeOrkaan", "rodi-zaanstad", "zaanstad-nieuws"]) assert.ok(media.includes(id), `${id} hoort een signaleringsmedium te zijn`);
  const zonderBewijs = echt.bronIdsSignaleringsmedia(undefined, { zonderBewijs: true });
  assert.ok(zonderBewijs.includes("DeOrkaan"));
  for (const id of ["rodi-zaanstad", "zaanstad-nieuws"]) assert.ok(!zonderBewijs.includes(id), `${id} is een bewijsbron en hoort er zonder bewijs niet bij`);

  const o = omgeving();
  // de stempel van de routes zonder de toegevoegde bron (de modules lezen de bronnen bij het laden)
  const prioPaden = ["../signalering/prioriteit/instellingen", "../signalering/prioriteit/verhalen"].map((m) => require.resolve(m));
  for (const m of prioPaden) delete require.cache[m];
  const stempelZonder = require("../signalering/prioriteit/instellingen").routesStempel();
  for (const m of prioPaden) delete require.cache[m];
  o.schrijf(["gemeenten", "zaanstad", "bronnen", "mijn-signalering.json"], record({ id: "mijn-signalering", lijst: "signalering", scraper: { ...SCRAPER, naam: "Mijn Signalering", alleenAgenda: true } }));
  assert.ok(o.gemeenten.bronIdsSignaleringsmedia().includes("mijn-signalering"));
  assert.ok(o.gemeenten.bronIdsSignaleringsmedia(undefined, { zonderBewijs: true }).includes("mijn-signalering"));
  assert.ok(!o.gemeenten.bronIdsMetRol("media").includes("mijn-signalering"), "de rol media blijft zoals hij was");

  // samengesteld.js (opnieuw geladen op deze bronbestanden) verzamelt zijn stukken en groepeert ze met Rodi
  const pad = require.resolve("../signalering/samengesteld");
  delete require.cache[pad];
  try {
    const samengesteld = require("../signalering/samengesteld");
    assert.equal(samengesteld.MEDIA["mijn-signalering"], "Mijn Signalering");
    const nu = new Date("2026-11-23T12:00:00.000Z");
    const uurTerug = (u) => new Date(nu.getTime() - u * 3600 * 1000).toISOString();
    const brand = "Brand in loods aan de Hoogstraat in Zaandam: de brandweer rukte uit met drie wagens en vijftien man om het vuur te blussen.";
    const stukken = samengesteld.verzamelStukken({
      ruwe: [{ bronId: "mijn-signalering", url: "https://mijn.nl/brand", titel: "Brand in loods Hoogstraat Zaandam", samenvatting: brand, gepubliceerdOp: uurTerug(3) }],
      bewijsItems: [{ bron: "rodi-zaanstad", url: "https://www.rodi.nl/zaanstad/nieuws/1/brand", titel: "Grote brand in loods aan Hoogstraat Zaandam", teaser: brand, tekst: brand, datum: uurTerug(5) }],
      nu,
    });
    assert.deepEqual(stukken.map((x) => x.bronId).sort(), ["mijn-signalering", "rodi-zaanstad"]);
    const { groepen } = samengesteld.vindGroepen(stukken);
    assert.equal(groepen.length, 1, "twee verschillende media over dezelfde brand geven één groep");
  } finally {
    delete require.cache[pad];
  }

  // de routes naar rood (prioriteit) rekenen zijn stukken als media, niet als overheid; de stempel volgt de bronnen
  try {
    const inst = require("../signalering/prioriteit/instellingen");
    const { laagVan } = require("../signalering/prioriteit/verhalen");
    assert.ok(inst.ROUTES.mediaBronnen.includes("mijn-signalering"));
    assert.equal(laagVan("mijn-signalering", inst.ROUTES), "media");
    assert.equal(laagVan("nh-actueel", inst.ROUTES), "overheid");
    assert.notEqual(inst.routesStempel(), stempelZonder, "een nieuw medium verandert de stempel van de routes, zoals een nieuwe bron met de rol media dat doet");
  } finally {
    for (const m of prioPaden) delete require.cache[m];
  }
});

test("rollen: rollenVan, heeftRol, zonderBewijs, kortNaamVan en profielenVoor", () => {
  assert.deepEqual(echt.rollenVan("zaanstad-nieuws"), ["media"]);
  assert.deepEqual(echt.rollenVan("nh-actueel"), []);
  assert.deepEqual(echt.rollenVan("bestaat-niet"), []);
  assert.equal(echt.heeftRol("DeOrkaan", "media"), true);
  assert.equal(echt.heeftRol("DeOrkaan", "echo"), false);
  assert.deepEqual(echt.bronIdsMetRol("media", undefined, { zonderBewijs: true }), ["DeOrkaan"], "bewijsbronnen vallen af");
  assert.equal(echt.kortNaamVan("DeOrkaan"), "De Orkaan");
  assert.equal(echt.kortNaamVan("nh-actueel"), echt.bronnenVoor().find((b) => b.id === "nh-actueel").naam, "zonder kortNaam de naam uit de scraper");
  assert.equal(echt.kortNaamVan("bestaat-niet"), "bestaat-niet", "onbekend: het id zelf");
  const p = echt.profielenVoor();
  assert.equal(p.DeOrkaan.herkomst, "signaal");
  assert.ok(!("rodi-zaanstad" in p), "een bewijsbron heeft geen profiel");
});

test("rollen: een spiegelgroep met één bron telt niet, een met twee wel", () => {
  const o = omgeving();
  const pad = o.pad("gemeenten", "zaanstad", "bronnen", "wetenregelgeving.json");
  const doc = JSON.parse(fs.readFileSync(pad, "utf-8"));
  delete doc.spiegelgroep;
  o.schrijf(["gemeenten", "zaanstad", "bronnen", "wetenregelgeving.json"], doc);
  assert.deepEqual(o.gemeenten.spiegelGroepen(), [], "bekendmakingen staat nu alleen in de groep");
});

test("volgorde: bij gelijke volgorde beslist de map (gemeente voor _regio), dan de lijst, dan de id", () => {
  const o = omgeving();
  const w = (map, id, lijst) => o.schrijf(["gemeenten", map, "bronnen", `${id}.json`], { id, lijst, volgorde: 7, profiel: PROFIEL, scraper: { ...SCRAPER, soort: lijst === "agenda" ? "agenda" : undefined } });
  w("_regio", "b-regio", "nieuws");
  w("zaanstad", "z-agenda", "agenda");
  w("zaanstad", "z-nieuws", "nieuws");
  w("zaanstad", "a-nieuws", "nieuws");
  const volgorde = o.gemeenten.bronnenVoor("zaanstad").filter((b) => ["b-regio", "z-agenda", "z-nieuws", "a-nieuws"].includes(b.id)).map((b) => b.id);
  assert.deepEqual(volgorde, ["a-nieuws", "z-nieuws", "z-agenda", "b-regio"]);
  assert.deepEqual(o.gemeenten.bronnenVoor("zaanstad").map((b) => b.id), o.gemeenten.bronnenVoor("zaanstad").map((b) => b.id), "deterministisch");
});

test("gemeente(): zonder eigen plaatsen is dat de naam en de kernen in kleine letters; bronvolgorde bestaat niet meer", () => {
  const g = echt.gemeente("velsen");
  assert.deepEqual(g.plaatsen, ["velsen", "ijmuiden", "driehuis", "santpoort-noord", "santpoort-zuid", "velsen-noord", "velsen-zuid", "velserbroek"]);
  assert.equal(echt.gemeente("zaanstad").bronvolgorde, undefined);
  assert.ok(echt.gemeente("zaanstad").plaatsen.includes("zaandam"), "Zaanstad houdt zijn eigen, uitgebreide lijst");
});

// ---------------------------------------------------------------- de 14 gemeenten en het menu

test("de configuratie bevat precies de 14 gemeenten van regio midden, elk met een gemeente.json", () => {
  assert.deepEqual(echt.gemeenteIds(), ["beverwijk", "bloemendaal", "edam-volendam", "haarlem", "heemskerk", "heemstede", "landsmeer", "oostzaan", "purmerend", "velsen", "waterland", "wormerland", "zaanstad", "zandvoort"]);
  for (const id of echt.gemeenteIds()) {
    const g = echt.gemeente(id);
    assert.equal(g.id, id);
    assert.ok(g.naam && Array.isArray(g.kernen), id);
  }
});

test("menu: gemeenten.json in de repo is precies wat de configuratie oplevert", () => {
  assert.equal(echt.menuIsActueel(), true);
  const doc = JSON.parse(fs.readFileSync(path.join(REPO, "gemeenten.json"), "utf-8"));
  assert.deepEqual(doc.gemeenten.map((g) => g.id), echt.gemeenteIds());
  assert.deepEqual(doc.negeer, echt.menuNegeer());
  assert.equal(doc.bronnen.stroomstoringkaart, "*");
  assert.match(doc._uitleg, /GEGENEREERD/);
  assert.ok(Object.keys(doc.bronnen).every((id) => id === [...Object.keys(doc.bronnen)].sort()[Object.keys(doc.bronnen).indexOf(id)]), "de bronnen staan op id gesorteerd");
});

test("menu: wijzigt een bron zijn dekking, dan klopt het menubestand niet meer tot het opnieuw gebouwd is", () => {
  const o = omgeving();
  assert.equal(o.gemeenten.menuIsActueel(), true);
  o.gemeenten.koppelBron("nh-actueel", ["haarlem"]);
  assert.equal(o.gemeenten.menuIsActueel(), false, "het bronbestand is veranderd maar het menu nog niet");
  o.gemeenten.schrijfMenu();
  assert.equal(o.gemeenten.menuIsActueel(), true);
  assert.equal(o.lees("gemeenten.json").bronnen["nh-actueel"], "haarlem");
  fs.rmSync(o.pad("gemeenten", "velsen"), { recursive: true });
  assert.equal(o.gemeenten.menuIsActueel(), false, "een gemeente minder: het menu is verouderd");
  assert.ok(!o.gemeenten.gemeentenMenu().some((g) => g.id === "velsen"));
});

test("bouw-menu.js: --controleer slaagt op de repo en faalt als het menu niet klopt; zonder vlag herstelt het", () => {
  const o = omgeving();
  const cli = path.join(__dirname, "..", "gereedschap", "bouw-menu.js");
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf-8", env: { ...process.env, ...o.env } });
  assert.equal(run("--controleer").status, 0);
  fs.writeFileSync(o.pad("gemeenten.json"), "{}\n");
  const stuk = run("--controleer");
  assert.equal(stuk.status, 1);
  assert.match(stuk.stderr, /komt niet overeen/);
  assert.equal(run().status, 0);
  assert.equal(run("--controleer").status, 0);
  assert.equal(fs.readFileSync(o.pad("gemeenten.json"), "utf-8"), fs.readFileSync(path.join(REPO, "gemeenten.json"), "utf-8"));
});

// ---------------------------------------------------------------- valideer-configuratie

test("validatie: de echte configuratie is in orde, met alleen de bekende waarschuwing over gemeenten zonder bronnen", () => {
  const { fouten, waarschuwingen } = require("../gereedschap/valideer-configuratie").valideerConfiguratie();
  assert.deepEqual(fouten, []);
  // Welke gemeenten nog geen bronnen hebben verandert zodra er een bron bijkomt; de test rekent het zelf uit.
  const metBronnen = echt.gemeentenMetBronnen();
  const zonder = echt.gemeenteIds().filter((id) => echt.heeftEigenMap(id) && !metBronnen.includes(id));
  if (!zonder.length) return assert.deepEqual(waarschuwingen, [], "alle gemeenten hebben bronnen: geen waarschuwing meer");
  assert.equal(waarschuwingen.length, 1);
  assert.match(waarschuwingen[0].melding, /nog geen eigen bronnen/);
  const genoemd = waarschuwingen[0].melding.split("): ")[1].split(", ");
  assert.deepEqual([...genoemd].sort(), [...zonder].sort(), "de waarschuwing noemt precies de gemeenten zonder bronnen");
  assert.ok(genoemd.every((id) => !metBronnen.includes(id)), "een gemeente met bronnen wordt niet genoemd");
});

test("validatie: elke soort fout in de configuratie wordt gevonden, met het bestand erbij", () => {
  const o = omgeving();
  const fouten = () => o.valideer.valideerConfiguratie().fouten.map((f) => `${f.bestand}: ${f.melding}`).join("\n");
  const wijzig = (map, id, fn) => {
    const d = o.lees("gemeenten", map, "bronnen", `${id}.json`);
    fn(d);
    o.schrijf(["gemeenten", map, "bronnen", `${id}.json`], d);
    o.gemeenten.schrijfMenu();
  };
  assert.equal(fouten(), "");

  wijzig("zaanstad", "ibabs-collegeberichten", (d) => { d.profiel.rubriek = "XXX"; });
  assert.match(fouten(), /ibabs-collegeberichten\.json: Bron "ibabs-collegeberichten": onbekende rubriek "XXX"/);
  wijzig("zaanstad", "ibabs-collegeberichten", (d) => { d.profiel.rubriek = "GEM"; d.profiel.herkomst = "signaal"; d.profiel.herschrijf = true; });
  assert.match(fouten(), /herschrijf staat aan terwijl de herkomst "signaal" is/);
  wijzig("zaanstad", "ibabs-collegeberichten", (d) => { d.profiel.herkomst = "officieel"; d.profiel.herschrijf = false; d.profiel.prio = 9; });
  assert.match(fouten(), /prio moet 1 t\/m 4 zijn/);
  wijzig("zaanstad", "ibabs-collegeberichten", (d) => { d.profiel.prio = 3; d.dekking = ["zaanstad", "bestaat-niet"]; });
  assert.match(fouten(), /dekking noemt de gemeente "bestaat-niet"/);
  wijzig("zaanstad", "ibabs-collegeberichten", (d) => { d.dekking = "zaanstad"; d.lijst = "agenda"; });
  assert.match(fouten(), /lijst is "agenda" maar de scraper heeft soort/);
  wijzig("zaanstad", "ibabs-collegeberichten", (d) => { d.lijst = "nieuws"; d.rollen = ["foutrol"]; });
  assert.match(fouten(), /rol "foutrol" is onbekend/);
  wijzig("zaanstad", "ibabs-collegeberichten", (d) => { delete d.rollen; });
  assert.equal(fouten(), "", "terug in orde");

  // een bron-id die in twee mappen staat
  const kopie = o.lees("gemeenten", "_regio", "bronnen", "nh-actueel.json");
  o.schrijf(["gemeenten", "zaanstad", "bronnen", "nh-actueel.json"], kopie);
  assert.match(fouten(), /de bron-id "nh-actueel" komt ook voor in/);
  fs.rmSync(o.pad("gemeenten", "zaanstad", "bronnen", "nh-actueel.json"));

  // kapot bestand, bestandsnaam die niet bij de id past
  fs.writeFileSync(o.pad("gemeenten", "zaanstad", "bronnen", "kapot.json"), "{ kapot");
  assert.match(fouten(), /kapot\.json: geen geldig JSON/);
  fs.rmSync(o.pad("gemeenten", "zaanstad", "bronnen", "kapot.json"));
  fs.renameSync(o.pad("gemeenten", "_regio", "bronnen", "nh-cultuur.json"), o.pad("gemeenten", "_regio", "bronnen", "verkeerde-naam.json"));
  assert.match(fouten(), /het bestand heet verkeerde-naam\.json maar de id is "nh-cultuur"/);
  fs.renameSync(o.pad("gemeenten", "_regio", "bronnen", "verkeerde-naam.json"), o.pad("gemeenten", "_regio", "bronnen", "nh-cultuur.json"));

  // gemeente.json en gedeelde config
  const g = o.lees("gemeenten", "velsen", "gemeente.json");
  o.schrijf(["gemeenten", "velsen", "gemeente.json"], { ...g, id: "ergens-anders", kernen: "geen lijst" });
  assert.match(fouten(), /velsen\/gemeente\.json: id "ergens-anders" hoort "velsen" te zijn/);
  assert.match(fouten(), /kernen moet een lijst met namen zijn/);
  o.schrijf(["gemeenten", "velsen", "gemeente.json"], g);
  fs.rmSync(o.pad("gemeenten", "haarlem", "gemeente.json"));
  assert.match(fouten(), /gemeenten\/haarlem: de map heeft geen gemeente\.json/);
  o.schrijf(["gemeenten", "haarlem", "gemeente.json"], { id: "haarlem", naam: "Haarlem", kernen: ["Spaarndam"] });
  o.schrijf(["config", "rubrieken.json"], { rubrieken: [{ code: "GEM", naam: "Gemeente" }, { code: "GEM", naam: "Dubbel" }] });
  assert.match(fouten(), /Rubriekcode "GEM" staat twee keer/);
  assert.match(fouten(), /De rubriek "ALG" \(Overig\) moet bestaan/);
  fs.writeFileSync(o.pad("config", "rubrieken.json"), "{ kapot");
  assert.match(fouten(), /config\/rubrieken\.json: geen geldig JSON/);
});

test("validatie: een verouderd menubestand is een fout met de oplossing erbij", () => {
  const o = omgeving();
  o.schrijf(["gemeenten.json"], { gemeenten: [], negeer: [], bronnen: {} });
  const f = o.valideer.valideerConfiguratie().fouten.find((x) => /gemeenten\.json/.test(x.bestand));
  assert.match(f.melding, /klopt niet meer.*bouw-menu\.js/);
  fs.rmSync(o.pad("gemeenten.json"));
  assert.match(o.valideer.valideerConfiguratie().fouten.find((x) => /gemeenten\.json/.test(x.bestand)).melding, /ontbreekt/);
});

test("validatie: het script geeft exitcode 1 en een GitHub-annotatie bij een fout, 0 als alles klopt", () => {
  const o = omgeving();
  const cli = path.join(__dirname, "..", "gereedschap", "valideer-configuratie.js");
  const run = () => spawnSync(process.execPath, [cli], { encoding: "utf-8", env: { ...process.env, ...o.env } });
  assert.equal(run().status, 0);
  const d = o.lees("gemeenten", "zaanstad", "bronnen", "ibabs-collegeberichten.json");
  d.profiel.rubriek = "XXX";
  o.schrijf(["gemeenten", "zaanstad", "bronnen", "ibabs-collegeberichten.json"], d);
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /::error file=[^:]*zaanstad\/bronnen\/ibabs-collegeberichten\.json::Bron "ibabs-collegeberichten": onbekende rubriek "XXX"/);
});

// ---------------------------------------------------------------- de configuratie wordt door de pipeline gelezen

test("profiel: PROFIELEN en profielVoor komen uit de bronbestanden; een onbekende bron valt terug op STANDAARD", () => {
  const rubrieken = require("../basis/rubrieken");
  assert.equal(rubrieken.profielVoor("DeOrkaan").herkomst, "signaal");
  assert.equal(rubrieken.profielVoor("DeOrkaan").herschrijf, false);
  assert.deepEqual(rubrieken.profielVoor("bestaat-niet"), rubrieken.STANDAARD);
  assert.equal(rubrieken.isBekendeBron("nh-actueel"), true);
  assert.equal(rubrieken.isBekendeBron("rodi-zaanstad"), false, "een bewijsbron heeft geen profiel");
  assert.equal(rubrieken.RUBRIEKEN.length, 11);
  assert.ok(rubrieken.RUBRIEKEN.some((r) => r.code === "ALG"));
});
