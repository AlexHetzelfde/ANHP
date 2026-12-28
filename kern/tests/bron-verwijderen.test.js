// "Bron verwijderen": wat wel en niet weg mag, wat er allemaal verdwijnt, het terugzetten als er iets misgaat,
// het inlezen van het formulier en het echte script (direct verwijderen, zonder pull request).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const REPO = path.join(__dirname, "..", "..");
const formulier = require("../gereedschap/bron-formulier");
const echteVerwijderbaar = require("../gereedschap/bron-verwijderbaar");

// Een eigen kopie van gemeenten/ en gemeenten.json, en de modules opnieuw geladen daarop.
function omgeving() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bron-verwijderen-"));
  fs.cpSync(path.join(REPO, "gemeenten"), path.join(dir, "gemeenten"), { recursive: true });
  fs.copyFileSync(path.join(REPO, "gemeenten.json"), path.join(dir, "gemeenten.json"));
  const oud = { dir: process.env.NHANP_GEMEENTEN_DIR, dekking: process.env.NHANP_DEKKING_BESTAND };
  process.env.NHANP_GEMEENTEN_DIR = path.join(dir, "gemeenten");
  process.env.NHANP_DEKKING_BESTAND = path.join(dir, "gemeenten.json");
  for (const m of [
    "../basis/gemeenten",
    "../basis/rubrieken",
    "../gereedschap/valideer-bronnen",
    "../gereedschap/valideer-configuratie",
    "../gereedschap/bron-verwijderbaar",
    "../gereedschap/verwijder-bron",
  ]) delete require.cache[require.resolve(m)];
  const uit = {
    dir,
    gemeenten: require("../basis/gemeenten"),
    verwijderbaar: require("../gereedschap/bron-verwijderbaar"),
    verwijder: require("../gereedschap/verwijder-bron"),
    valideerBronnen: require("../gereedschap/valideer-bronnen").valideerBronnen,
    valideerConfiguratie: require("../gereedschap/valideer-configuratie"),
    pad: (...delen) => path.join(dir, ...delen),
    lees: (...delen) => JSON.parse(fs.readFileSync(path.join(dir, ...delen), "utf-8")),
    alleTekst: () => [path.join("gemeenten.json"), ...walk(path.join(dir, "gemeenten")).map((p) => path.relative(dir, p))].map((p) => fs.readFileSync(path.join(dir, p), "utf-8")).join("\n"),
  };
  if (oud.dir === undefined) delete process.env.NHANP_GEMEENTEN_DIR;
  else process.env.NHANP_GEMEENTEN_DIR = oud.dir;
  if (oud.dekking === undefined) delete process.env.NHANP_DEKKING_BESTAND;
  else process.env.NHANP_DEKKING_BESTAND = oud.dekking;
  return uit;
}

function walk(map) {
  return fs.readdirSync(map, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(map, e.name)) : e.name.endsWith(".json") ? [path.join(map, e.name)] : []));
}

// ---------------------------------------------------------------- wat mag weg

test("verwijderbaar: eigen scrapers, signalering, bronnen met een rol en bronnen die de code noemt mogen niet weg", () => {
  const o = omgeving();
  const reden = (id) => o.verwijderbaar.beoordeel(id).reden;
  assert.match(reden("zaanstad-moties"), /eigen scraper/);
  assert.match(reden("stroomstoringkaart"), /eigen scraper/);
  assert.match(reden("DeOrkaan"), /lijst signalering of bewijs/);
  assert.match(reden("rodi-zaanstad"), /lijst signalering of bewijs/);
  assert.match(reden("bekendmakingen"), /rol "routine"/);
  assert.match(reden("zaanstad-kalender"), /rol "routine", "vergaderkalender"/);
  assert.match(reden("bestaat-niet"), /staat niet in de bronbestanden/);
  assert.equal(reden("nh-actueel"), null);
  assert.equal(reden("zaanstad-hoorzittingen"), null);
  assert.match(reden("rechtspraak-noord-holland"), /eigen scraper/);
  assert.match(reden("raad-van-state"), /eigen scraper/);
});

test("verwijderbaar: een signaleringsbron die een gebruiker toevoegde (geen rol) mag weg, de eigen signalering van NH-ANP niet", () => {
  const o = omgeving();
  const record = {
    id: "mijn-signalering", lijst: "signalering", volgorde: 7, dekking: "zaanstad", profiel: { rubriek: "ALG", herkomst: "signaal", prio: 3, herschrijf: false },
    scraper: { naam: "Mijn signalering", categorie: "lokaal", type: "rss", url: "https://mijn.nl/feed", alleenAgenda: true },
  };
  fs.writeFileSync(o.pad("gemeenten", "zaanstad", "bronnen", "mijn-signalering.json"), `${JSON.stringify(record, null, 2)}\n`);
  assert.equal(o.verwijderbaar.beoordeel("mijn-signalering").reden, null);
  assert.match(o.verwijderbaar.beoordeel("DeOrkaan").reden, /lijst signalering of bewijs/);
});

test("verwijderbaar: een bron waarvan de id als tekst in de code staat mag ook niet weg", () => {
  const o = omgeving();
  // "routine" staat in de code als rolnaam (bronIdsMetRol("routine")); een bron met dat id is dus beschermd.
  const record = { id: "routine", lijst: "nieuws", profiel: { rubriek: "ALG", herkomst: "onbekend", prio: 3, herschrijf: false }, scraper: { naam: "R", categorie: "lokaal", type: "rss", url: "https://r.nl/rss" } };
  fs.writeFileSync(o.pad("gemeenten", "_regio", "bronnen", "routine.json"), JSON.stringify(record));
  assert.match(o.verwijderbaar.beoordeel("routine").reden, /De code zelf gebruikt de bron "routine"/);
});

test("verwijderbaar: de lijst bevat alleen bronnen die ook echt weg mogen", () => {
  const o = omgeving();
  const lijst = o.verwijderbaar.verwijderbareBronnen();
  assert.ok(lijst.length >= 5);
  for (const b of lijst) assert.equal(o.verwijderbaar.beoordeel(b.id).reden, null, b.id);
  const ids = lijst.map((b) => b.id);
  assert.ok(ids.includes("nh-actueel") && !ids.includes("bekendmakingen") && !ids.includes("zaanstad-moties"));
  assert.deepEqual(ids, [...ids].sort((a, b) => a.localeCompare(b)));
});

test("verwijderbaar: een nieuwe verwijzing in de code beschermt de bron vanzelf (zoeken tussen aanhalingstekens)", () => {
  const { codeVerwijzingen } = echteVerwijderbaar;
  // "routine" staat in de code als rolnaam, tussen aanhalingstekens.
  assert.ok(codeVerwijzingen("routine").length >= 1);
  assert.deepEqual(codeVerwijzingen("nh-actueel"), [], "de code noemt geen bron meer bij zijn id");
  assert.deepEqual(codeVerwijzingen("routin"), [], "een deel van een id telt niet");
});

// ---------------------------------------------------------------- verwijderen

test("verwijderen: het bronbestand is weg, een koppeling in het menu ook, de rest staat er nog en alles valideert", () => {
  // nh-actueel staat in _regio en heeft geen koppeling aan een gemeente; ibabs-collegeberichten staat bij Zaanstad en heeft er wel een.
  for (const [id, map, koppeling] of [["nh-actueel", "_regio", false], ["ibabs-collegeberichten", "zaanstad", true]]) {
    const o = omgeving();
    const dir = (m) => o.pad("gemeenten", m, "bronnen");
    const andere = (m) => fs.readdirSync(dir(m)).filter((f) => f !== `${id}.json`).sort().map((f) => [f, fs.readFileSync(path.join(dir(m), f), "utf-8")]);
    const voorRegio = andere("_regio");
    const voorZaanstad = andere("zaanstad");
    const voorMenu = o.lees("gemeenten.json");
    assert.ok(fs.existsSync(path.join(dir(map), `${id}.json`)));
    assert.equal(id in voorMenu.bronnen, koppeling, "voorwaarde: wel of geen koppeling in het menu");

    const uit = o.verwijder.verwijderBron(id);
    assert.equal(uit.status, "verwijderd", uit.reden);
    assert.equal(uit.wijzigingen.length, koppeling ? 2 : 1, uit.wijzigingen.join("|"));
    assert.match(uit.wijzigingen[0], new RegExp(`gemeenten/${map}/bronnen/${id}\\.json`));
    if (koppeling) assert.match(uit.wijzigingen[1], /gemeenten\.json/);
    assert.ok(!fs.existsSync(path.join(dir(map), `${id}.json`)));
    assert.ok(!o.alleTekst().includes(`"${id}"`), "het id staat nergens meer in gemeenten/ of gemeenten.json");

    assert.deepEqual(andere("_regio"), voorRegio, "alle andere bronnen in _regio zijn ongewijzigd");
    assert.deepEqual(andere("zaanstad"), voorZaanstad, "alle andere bronnen van Zaanstad zijn ongewijzigd");
    const naMenu = o.lees("gemeenten.json");
    delete voorMenu.bronnen[id];
    assert.deepEqual(naMenu, voorMenu, "van het menu is hooguit de koppeling van deze bron weg");

    assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
    assert.deepEqual(o.valideerConfiguratie.valideerConfiguratie().fouten, []);
    assert.equal(o.verwijder.verwijderBron(id).status, "onbekend", "een tweede keer: bestaat niet meer");
  }
});
test("verwijderen: een bron in een gemeentemap: alleen zijn eigen bestand verdwijnt, gemeente.json blijft staan", () => {
  const o = omgeving();
  const gemeenteVoor = fs.readFileSync(o.pad("gemeenten", "zaanstad", "gemeente.json"), "utf-8");
  assert.ok(o.gemeenten.recordsVoor("zaanstad").some((r) => r.record.id === "zaanstad-hoorzittingen"));
  const uit = o.verwijder.verwijderBron("zaanstad-hoorzittingen");
  assert.equal(uit.status, "verwijderd", uit.reden);
  assert.ok(!fs.existsSync(o.pad("gemeenten", "zaanstad", "bronnen", "zaanstad-hoorzittingen.json")));
  assert.ok(!o.gemeenten.recordsVoor("zaanstad").some((r) => r.record.id === "zaanstad-hoorzittingen"));
  assert.equal(fs.readFileSync(o.pad("gemeenten", "zaanstad", "gemeente.json"), "utf-8"), gemeenteVoor, "gemeente.json is onaangeroerd");
  assert.ok(o.lees("gemeenten", "zaanstad", "gemeente.json")._uitleg, "de toelichting blijft");
  assert.ok(!o.alleTekst().includes('"zaanstad-hoorzittingen"'));
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
});
test("verwijderen: een geweigerde bron verandert niets", () => {
  const o = omgeving();
  const voor = o.alleTekst();
  for (const id of ["bekendmakingen", "zaanstad-moties", "DeOrkaan", "bestaat-niet"]) {
    const uit = o.verwijder.verwijderBron(id);
    assert.ok(["geweigerd", "onbekend"].includes(uit.status), `${id}: ${uit.status}`);
    assert.ok(uit.reden);
  }
  assert.equal(o.alleTekst(), voor);
});

test("verwijderen: gaat de controle achteraf mis, dan is alles teruggezet", () => {
  const o = omgeving();
  // Een andere bron kapot maken, zodat de bronbestanden na het verwijderen ongeldig zijn.
  const pad = o.pad("gemeenten", "_regio", "bronnen", "nh-cultuur.json");
  const doc = JSON.parse(fs.readFileSync(pad, "utf-8"));
  doc.scraper.type = "bestaat-niet-als-type";
  fs.writeFileSync(pad, `${JSON.stringify(doc, null, 2)}\n`);
  assert.ok(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()).length > 0, "de validator moet deze kapotte bron afkeuren, anders test dit niets");
  const voor = o.alleTekst();
  const uit = o.verwijder.verwijderBron("nh-actueel");
  assert.equal(uit.status, "mislukt");
  assert.match(uit.reden, /teruggezet/);
  assert.equal(o.alleTekst(), voor);
  assert.ok(fs.existsSync(o.pad("gemeenten", "_regio", "bronnen", "nh-actueel.json")), "het bronbestand is terug");
});
test("verwijderen: meerdere bronnen, dubbele id's tellen één keer", () => {
  const o = omgeving();
  const uit = o.verwijder.verwijderBronnen(["nh-actueel", "nh-actueel", "bekendmakingen", "rechtspraak-noord-holland"]);
  assert.deepEqual(uit.map((u) => `${u.id}:${u.status}`), ["nh-actueel:verwijderd", "bekendmakingen:geweigerd", "rechtspraak-noord-holland:geweigerd"]);
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
});

// ---------------------------------------------------------------- invoer en formulier

test("invoer: uit het formulier, uit de handmatige workflow, en ongeldige id's", () => {
  const o = omgeving();
  const body = ["### Bronnen om te verwijderen", "", "nh-actueel · rss · _regio, zaanstad-hoorzittingen · gemini-recept · zaanstad", "", "### Of typ de bron-id's (één per regel)", "", "- nh-cultuur\nnh-actueel", "", "### Bevestiging", "", "- [x] ok"].join("\n");
  assert.deepEqual(o.verwijder.leesInvoer({ ISSUE_BODY: body }), { ids: ["nh-actueel", "zaanstad-hoorzittingen", "nh-cultuur"], fouten: [] });
  assert.deepEqual(o.verwijder.leesInvoer({ VERWIJDER_BRONNEN: "a-b, c.d;e\nf" }).ids, ["a-b", "c.d", "e", "f"]);
  const slecht = o.verwijder.leesInvoer({ VERWIJDER_BRONNEN: "goed x;rm -rf /" });
  assert.deepEqual(slecht.ids, ["goed", "x", "rm"], "alleen woorden met geldige tekens blijven over");
  assert.equal(slecht.fouten.length, 2, slecht.fouten.join("|"));
  assert.ok(slecht.fouten.every((f) => /geen geldig bron-id/.test(f)));
  assert.ok(o.verwijder.leesInvoer({ VERWIJDER_BRONNEN: "../../etc/passwd" }).fouten.length >= 1);
  assert.match(o.verwijder.leesInvoer({}).fouten[0], /Er is geen bron gekozen/);
  assert.match(o.verwijder.leesInvoer({ ISSUE_BODY: "### Bronnen om te verwijderen\n\n_No response_" }).fouten[0], /Er is geen bron gekozen/);
  assert.deepEqual(formulier.leesVerwijderIssue("### Bronnen om te verwijderen\n\n(er is geen bron die verwijderd kan worden)").ids, []);
});

test("formulier: het verwijderformulier in de repo klopt en elke keuze leest terug als het juiste id", () => {
  const verwacht = formulier.maakVerwijderFormulierTekst({ bronnen: echteVerwijderbaar.verwijderbareBronnen() });
  assert.ok(fs.existsSync(formulier.VERWIJDER_FORMULIER_PAD), "het formulier ontbreekt: start de workflow Formulier bijwerken");
  assert.equal(fs.readFileSync(formulier.VERWIJDER_FORMULIER_PAD, "utf-8"), verwacht, "het formulier is verouderd: start de workflow Formulier bijwerken");
  const bronnen = echteVerwijderbaar.verwijderbareBronnen();
  for (const b of bronnen) {
    const label = `${b.id} · ${b.type} · ${b.map}`;
    assert.ok(!label.includes(","), "een komma in een label zou het inlezen breken");
    assert.deepEqual(formulier.leesVerwijderIssue(`### ${formulier.LABELS.verwijderen}\n\n${label}`).ids, [b.id]);
  }
  const alle = bronnen.map((b) => `${b.id} · ${b.type} · ${b.map}`).join(", ");
  assert.equal(formulier.leesVerwijderIssue(`### ${formulier.LABELS.verwijderen}\n\n${alle}`).ids.length, bronnen.length, "meerdere keuzes tegelijk");
  assert.match(verwacht, /required: true/, "de bevestiging is verplicht");
});

test("formulier: zonder verwijderbare bronnen blijft het formulier geldig (de keuzelijst mag niet leeg zijn)", () => {
  const tekst = formulier.maakVerwijderFormulierTekst({ bronnen: [] });
  assert.match(tekst, /er is geen bron die verwijderd kan worden/);
});

// ---------------------------------------------------------------- uitkomst en directe verwijdering

test("resultaat: wat er gebeurt staat erin, zonder pull request of merge", () => {
  const o = omgeving();
  const uitkomsten = [
    { id: "a", status: "verwijderd", wijzigingen: ["bron uit `gemeenten/_regio/nieuws.json`"] },
    { id: "b", status: "geweigerd", reden: "De code zelf gebruikt de bron \"b\"", wijzigingen: [] },
  ];
  const met = o.verwijder.maakResultaat(uitkomsten);
  assert.match(met, /1 verwijderd, 1 niet/);
  assert.match(met, /Verwijderd: bron uit/);
  assert.match(met, /oude berichten.*blijven/);
  assert.doesNotMatch(met, /pull request|Merge/i, "er is geen merge meer nodig");
  assert.doesNotMatch(o.verwijder.maakResultaat([uitkomsten[1]]), /oude berichten/, "zonder verwijderde bron geen uitleg over oude berichten");
});

// Draait het echte script, zoals de workflow dat doet, op een eigen kopie van de bronbestanden (zonder git).
function draaiScript(o, env) {
  const resultaat = path.join(o.dir, "resultaat.md");
  const uitvoer = path.join(o.dir, "uitvoer.txt");
  fs.rmSync(resultaat, { force: true });
  fs.rmSync(uitvoer, { force: true });
  let status = 0;
  try {
    execFileSync("node", [path.join(REPO, "kern", "gereedschap", "verwijder-bron.js")], {
      env: { ...process.env, NHANP_GEMEENTEN_DIR: o.pad("gemeenten"), NHANP_DEKKING_BESTAND: o.pad("gemeenten.json"), RESULTAAT_BESTAND: resultaat, GITHUB_OUTPUT: uitvoer, ...env },
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (fout) {
    status = fout.status;
  }
  const lees = (pad) => (fs.existsSync(pad) ? fs.readFileSync(pad, "utf-8") : "");
  return { status, resultaat: lees(resultaat), uitvoer: lees(uitvoer) };
}

test("script: verwijdert direct, schrijft de uitkomst en de uitvoer voor de workflow", () => {
  const o = omgeving();
  const bestand = (id) => o.pad("gemeenten", "_regio", "bronnen", `${id}.json`);
  assert.ok(fs.existsSync(bestand("nh-actueel")));

  // Een bron mag weg, een andere wordt geweigerd: de eerste is weg, de workflow commit, het issue blijft open.
  const deels = draaiScript(o, { VERWIJDER_BRONNEN: "nh-actueel bekendmakingen" });
  assert.equal(deels.status, 0);
  assert.ok(!fs.existsSync(bestand("nh-actueel")), "de bron is meteen weg");
  assert.match(deels.resultaat, /1 verwijderd, 1 niet/);
  assert.doesNotMatch(deels.resultaat, /pull request|Merge/i);
  assert.match(deels.uitvoer, /alles_gelukt=false/);
  assert.match(deels.uitvoer, /geslaagd=true/);
  assert.match(deels.uitvoer, /bronnen=nh-actueel\b/);
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);

  // Alles gelukt: de workflow sluit het issue.
  const alles = draaiScript(o, { VERWIJDER_BRONNEN: "nh-cultuur" });
  assert.equal(alles.status, 0);
  assert.match(alles.uitvoer, /alles_gelukt=true/);
  assert.match(alles.uitvoer, /bronnen=nh-cultuur/);
  assert.ok(!fs.existsSync(bestand("nh-cultuur")));
});

test("script: uit het formulier (issue) en een geweigerde bron verandert niets en geeft een foutcode", () => {
  const o = omgeving();
  const voor = o.alleTekst();
  const geweigerd = draaiScript(o, { ISSUE_BODY: ["### Bronnen om te verwijderen", "", "_No response_", "", "### Of typ de bron-id's (één per regel)", "", "zaanstad-moties", "", "### Bevestiging", "", "- [x] ok"].join("\n") });
  assert.equal(geweigerd.status, 1, "niets verwijderd: de workflow mag niet committen");
  assert.equal(o.alleTekst(), voor);
  assert.match(geweigerd.uitvoer, /alles_gelukt=false/);
  assert.match(geweigerd.uitvoer, /geslaagd=false/);

  const uitIssue = draaiScript(o, { ISSUE_BODY: ["### Bronnen om te verwijderen", "", "nh-cultuur · rss · _regio", "", "### Bevestiging", "", "- [x] ok"].join("\n") });
  assert.equal(uitIssue.status, 0, uitIssue.resultaat);
  assert.ok(!fs.existsSync(o.pad("gemeenten", "_regio", "bronnen", "nh-cultuur.json")));
});
