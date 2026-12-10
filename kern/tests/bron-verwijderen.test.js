// "Bron verwijderen": wat wel en niet weg mag, wat er allemaal verdwijnt, het terugzetten als er iets misgaat,
// het inlezen van het formulier en de pull request (met nagebootste git en gh, plus een echte lokale git-repo).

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
  assert.deepEqual(uit.map((u) => `${u.id}:${u.status}`), ["nh-actueel:verwijderd", "bekendmakingen:geweigerd", "rechtspraak-noord-holland:verwijderd"]);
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

// ---------------------------------------------------------------- uitkomst en pull request

test("resultaat: wat er gebeurt staat erin, met de link naar de pull request of de uitleg zonder", () => {
  const o = omgeving();
  const uitkomsten = [
    { id: "a", status: "verwijderd", wijzigingen: ["bron uit `gemeenten/_regio/nieuws.json`"] },
    { id: "b", status: "geweigerd", reden: "De code zelf gebruikt de bron \"b\"", wijzigingen: [] },
  ];
  const met = o.verwijder.maakResultaat(uitkomsten, { url: "https://github.com/x/y/pull/5", branch: "verwijder/a" });
  assert.match(met, /1 klaargezet, 1 niet/);
  assert.match(met, /Nog niets is verwijderd\.\*\* Controleer en klik op "Merge".*pull\/5/);
  assert.match(met, /oude berichten.*blijven/);
  const zonder = o.verwijder.maakResultaat(uitkomsten, { branch: "verwijder/a", vergelijk: "https://github.com/x/y/compare/main...verwijder/a?expand=1", reden: "GitHub Actions is not permitted to create or approve pull requests" });
  assert.match(zonder, /kon worden gemaakt|geen pull request/);
  assert.match(zonder, /compare\/main\.\.\.verwijder\/a/);
  assert.match(zonder, /Allow GitHub Actions to create and approve pull requests/);
  assert.doesNotMatch(o.verwijder.maakResultaat([uitkomsten[1]], null), /Merge/);
});

test("branchnaam: één bron krijgt zijn eigen naam, meerdere het issuenummer of een tijdstempel", () => {
  const { branchNaam } = omgeving().verwijder;
  assert.equal(branchNaam(["Nh-Actueel"]), "verwijder/nh-actueel");
  assert.equal(branchNaam(["a", "b"], { issueNummer: "12" }), "verwijder/issue-12");
  assert.equal(branchNaam(["a", "b"], { nu: new Date("2026-11-30T08:15:00Z") }), "verwijder/202611300815");
});

function nepGit(opties = {}) {
  const aanroepen = [];
  return {
    aanroepen,
    git: (...args) => {
      aanroepen.push(["git", ...args]);
      if (args[0] === "rev-parse") return "main";
      if (opties.pushFout && args[0] === "push") throw new Error("push geweigerd");
      return "";
    },
    gh: (...args) => {
      aanroepen.push(["gh", ...args]);
      if (args[1] === "list") return opties.bestaandePr || "";
      if (opties.ghFout) throw Object.assign(new Error("gh mislukte"), { stderr: opties.ghFout });
      return "https://github.com/x/y/pull/7\n";
    },
  };
}
const klaar = [{ id: "nh-actueel", type: "rss", soort: "nieuws", status: "verwijderd", wijzigingen: ["bron uit `gemeenten/_regio/nieuws.json`"] }];

test("pull request: branch, commit, push en pr create, en daarna terug naar main", () => {
  const { maakPullRequest } = omgeving().verwijder;
  const d = nepGit();
  const pr = maakPullRequest(klaar, { deps: d, issueNummer: "9", repo: "x/y" });
  assert.equal(pr.url, "https://github.com/x/y/pull/7");
  const cmd = d.aanroepen.map((a) => a.slice(0, 3).join(" "));
  assert.deepEqual(cmd.filter((c) => c.startsWith("git")), ["git rev-parse --abbrev-ref", "git checkout -B", "git add gemeenten", "git commit -m", "git push --force", "git checkout main"]);
  const hele = (naam) => d.aanroepen.find((x) => x[0] === "git" && x[1] === naam).join(" ");
  assert.equal(hele("checkout"), "git checkout -B verwijder/nh-actueel");
  assert.equal(hele("add"), "git add gemeenten gemeenten.json");
  assert.equal(hele("push"), "git push --force origin verwijder/nh-actueel");
  const create = d.aanroepen.find((a) => a[0] === "gh" && a[2] === "create");
  assert.ok(create.includes("--base") && create[create.indexOf("--base") + 1] === "main");
  assert.match(create[create.indexOf("--body") + 1], /Closes #9/);
  assert.ok(!d.aanroepen.some((a) => a[0] === "git" && a.includes("main") && a[1] === "push"), "nooit pushen naar main");
});

test("pull request: mag Actions er geen maken, dan blijft de branch staan en komt er een uitleg met een vergelijkingslink", () => {
  const { maakPullRequest } = omgeving().verwijder;
  const d = nepGit({ ghFout: "GitHub Actions is not permitted to create or approve pull requests" });
  const pr = maakPullRequest(klaar, { deps: d, repo: "x/y" });
  assert.equal(pr.url, undefined);
  assert.equal(pr.branch, "verwijder/nh-actueel");
  assert.match(pr.vergelijk, /compare\/main\.\.\.verwijder\/nh-actueel/);
  assert.match(pr.reden, /not permitted/);
  assert.ok(d.aanroepen.some((a) => a[0] === "git" && a[1] === "checkout" && a[2] === "main"), "ook dan terug naar main");
});

test("pull request: bestaat die al (opnieuw gestart), dan wordt de bestaande gebruikt", () => {
  const { maakPullRequest } = omgeving().verwijder;
  const d = nepGit({ ghFout: "a pull request for branch already exists", bestaandePr: "https://github.com/x/y/pull/3" });
  assert.equal(maakPullRequest(klaar, { deps: d }).url, "https://github.com/x/y/pull/3");
});

test("pull request: lukt de push niet, dan gooit het, zodat de bron niet als klaargezet wordt gemeld", () => {
  const { maakPullRequest } = omgeving().verwijder;
  const d = nepGit({ pushFout: true });
  assert.throws(() => maakPullRequest(klaar, { deps: d }), /push geweigerd/);
  assert.deepEqual(d.aanroepen.at(-1), ["git", "checkout", "main"], "ook na een mislukte push terug op main");
});

test("pull request met echte git: de wijziging staat op de branch, main blijft ongewijzigd", () => {
  const o = omgeving();
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "remote-"));
  git(remote, "init", "--bare", "-b", "main");
  git(o.dir, "init", "-b", "main");
  git(o.dir, "config", "user.email", "test@example.com");
  git(o.dir, "config", "user.name", "test");
  git(o.dir, "add", "-A");
  git(o.dir, "commit", "-m", "start");
  git(o.dir, "remote", "add", "origin", remote);
  git(o.dir, "push", "origin", "main");

  const uit = o.verwijder.verwijderBron("nh-actueel");
  assert.equal(uit.status, "verwijderd");
  const calls = [];
  const deps = {
    git: (...args) => git(o.dir, ...args),
    gh: (...args) => {
      calls.push(args);
      return "https://github.com/x/y/pull/1";
    },
  };
  const pr = o.verwijder.maakPullRequest([uit], { deps, repo: "x/y" });
  assert.equal(pr.url, "https://github.com/x/y/pull/1");
  assert.equal(git(o.dir, "rev-parse", "--abbrev-ref", "HEAD"), "main", "terug op main");
  assert.equal(git(remote, "rev-parse", "main"), git(o.dir, "rev-parse", "main"), "main op de remote is niet aangeraakt");
  const verschil = git(remote, "diff", "--name-only", "main", "verwijder/nh-actueel").split("\n").sort();
  assert.deepEqual(verschil, ["gemeenten/_regio/bronnen/nh-actueel.json"], "alleen het bestand van de bron is verdwenen");
  assert.match(git(remote, "log", "-1", "--format=%s", "verwijder/nh-actueel"), /Bron verwijderen: nh-actueel/);
  assert.equal(calls.length, 1);
});


