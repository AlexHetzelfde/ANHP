// De hele keten van de workflow nh-anp-run.yml, nagebootst met de echte scripts in een tijdelijke git-repo en zonder
// netwerk: plan -> een run per gemeente (elk in een eigen "werkmap") -> artefacten -> samenvoegen -> EEN commit.
// Wat dit niet dekt: GitHub Actions zelf (checkout, upload-artifact, de matrix). Dat is bewust het enige dat overblijft.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const KERN = path.join(__dirname, "..");
const REPO = path.join(KERN, "..");
const VRIES = path.join(KERN, "gereedschap", "golden", "vries.js"); // vaste klok, dicht netwerk
const PROFIEL = { rubriek: "GEM", herkomst: "officieel", prio: 3, herschrijf: false };

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
const kopieer = (van, naar, filter) => fs.cpSync(van, naar, { recursive: true, filter });

// Een tijdelijke repo met de code, de configuratie en twee extra gemeenten met een eigen bron.
function maakRepo(extraGemeenten) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-"));
  kopieer(KERN, path.join(dir, "kern"), (p) => !p.includes(`${path.sep}node_modules`) && !p.includes(`${path.sep}tests`));
  fs.symlinkSync(path.join(KERN, "node_modules"), path.join(dir, "kern", "node_modules"));
  kopieer(path.join(REPO, "gemeenten"), path.join(dir, "gemeenten"));
  kopieer(path.join(REPO, "config"), path.join(dir, "config"));
  fs.copyFileSync(path.join(REPO, "gemeenten.json"), path.join(dir, "gemeenten.json"));
  for (const id of extraGemeenten) {
    fs.mkdirSync(path.join(dir, "gemeenten", id, "bronnen"), { recursive: true });
    fs.writeFileSync(path.join(dir, "gemeenten", id, "bronnen", `${id}-nieuws.json`), JSON.stringify({ id: `${id}-nieuws`, lijst: "nieuws", profiel: PROFIEL, scraper: { naam: `${id} nieuws`, categorie: "lokaal", type: "rss", url: `https://${id}.example/rss` } }));
  }
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "test");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "begin");
  return dir;
}

// Wat de plan-stap doet: de matrix en het aantal gemeenten.
function plan(dir) {
  const uit = path.join(dir, "output.txt");
  fs.writeFileSync(uit, "");
  execFileSync(process.execPath, [path.join(dir, "kern", "gereedschap", "plan-run.js")], { cwd: path.join(dir, "kern"), env: { ...process.env, GITHUB_OUTPUT: uit, NHANP_GEMEENTEN: "" } });
  const velden = Object.fromEntries(fs.readFileSync(uit, "utf-8").trim().split("\n").map((r) => [r.slice(0, r.indexOf("=")), r.slice(r.indexOf("=") + 1)]));
  return { matrix: JSON.parse(velden.matrix).gemeente, aantal: Number(velden.aantal) };
}

// Wat een gemeente-job doet, in een EIGEN schone werkmap (net als een aparte runner): checkout, run, artefact bewaren.
function draaiGemeente(repo, gemeente, artefacten, ronde = 1) {
  const werk = fs.mkdtempSync(path.join(os.tmpdir(), `job-${gemeente}-`));
  kopieer(repo, werk, (p) => !p.includes(`${path.sep}node_modules`) && !p.includes(`${path.sep}.git`));
  fs.symlinkSync(path.join(KERN, "node_modules"), path.join(werk, "kern", "node_modules"));
  // Zonder netwerk heeft wachten op een herhaling of tussen pagina's geen zin: alle pauzes op nul.
  const env = { ...process.env, GITHUB_RUN_ID: "701", GITHUB_RUN_ATTEMPT: "1", TZ: "Europe/Amsterdam", NHANP_GEMEENTE: gemeente, NHANP_DATA_DIR: "", NHANP_HERHAAL_PAUZE_MS: "0", PAGINA_PAUZE_MS: "0", ARTIKELTEKST_PAUZE_MS: "0" };
  // De verwerkingscontrole weigert terecht twee leveringen met dezelfde tijd.
  env.GOLDEN_TIJD = ronde === 1 ? "2026-12-01T13:00:00Z" : "2026-12-01T13:30:00Z";
  delete env.GEMINI_API_KEY;
  delete env.NHANP_DATA_DIR;
  const r = spawnSync(process.execPath, ["--require", VRIES, "nh-anp.js"], { cwd: path.join(werk, "kern"), encoding: "utf-8", env, timeout: 120_000 });
  if (r.status !== 0) return { status: r.status, uitvoer: r.stderr || r.stdout };
  kopieer(path.join(werk, "data", gemeente), path.join(artefacten, `poging-1-data-${gemeente}`));
  return { status: 0 };
}

function commitJob(repo, artefacten, aantal) {
  const env = { ...process.env, GITHUB_RUN_ID: "701", GITHUB_RUN_ATTEMPT: "1",
    NHANP_PLAN: JSON.stringify({ gemeente: plan(repo).matrix }), GITHUB_OUTPUT: "", GITHUB_STEP_SUMMARY: "" };
  const r = spawnSync(process.execPath, [path.join(repo, "kern", "gereedschap", "voeg-resultaten-samen.js"), "--van", artefacten, "--naar", path.join(repo, "data"), "--controle"], { cwd: repo, env, encoding: "utf-8" });
  git(repo, "add", "-A", "data");
  const veranderd = spawnSync("git", ["diff", "--quiet", "--cached"], { cwd: repo }).status !== 0;
  if (veranderd) git(repo, "commit", "-q", "-m", `NH-ANP: test (${aantal} gemeente(n))`);
  return { samenvoegen: r, gecommit: veranderd };
}

test("de hele keten: drie gemeenten draaien naast elkaar en komen samen in EEN commit", () => {
  const repo = maakRepo(["velsen", "haarlem"]);
  const { matrix, aantal } = plan(repo);
  assert.deepEqual(matrix, ["haarlem", "velsen", "zaanstad"]);
  assert.equal(aantal, 3);

  const artefacten = fs.mkdtempSync(path.join(os.tmpdir(), "artefacten-"));
  for (const g of matrix) assert.equal(draaiGemeente(repo, g, artefacten).status, 0, g);
  assert.deepEqual(fs.readdirSync(artefacten).sort(), ["poging-1-data-haarlem", "poging-1-data-velsen", "poging-1-data-zaanstad"]);

  const voor = Number(git(repo, "rev-list", "--count", "HEAD"));
  const r = commitJob(repo, artefacten, aantal);
  assert.equal(r.samenvoegen.status, 0, r.samenvoegen.stderr);
  assert.ok(r.gecommit);
  assert.ok(!fs.existsSync(path.join(repo, "data", "zaanstad", "run-bestanden.json")));
  assert.equal(Number(git(repo, "rev-list", "--count", "HEAD")), voor + 1, "precies een commit voor alle gemeenten");
  const bestanden = git(repo, "show", "--name-only", "--format=", "HEAD").split("\n");
  for (const g of matrix) assert.ok(bestanden.some((b) => b.startsWith(`data/${g}/berichten.json`)), `${g} zit in de commit`);
  assert.ok(bestanden.every((b) => b.startsWith("data/")), "de commit raakt alleen data/");
  // Elke gemeente heeft zijn eigen, gevulde map; ze hebben elkaar niet beschreven.
  for (const g of matrix) assert.ok(JSON.parse(fs.readFileSync(path.join(repo, "data", g, "status.json"), "utf-8")), g);
  assert.ok(!fs.existsSync(path.join(repo, "data", "zaanstad", "velsen")));
});

test("een gemeente die faalt laat de andere ongemoeid en houdt zijn vorige data", () => {
  const repo = maakRepo(["velsen"]);
  const { matrix } = plan(repo);
  const eerste = fs.mkdtempSync(path.join(os.tmpdir(), "artefacten-"));
  for (const g of matrix) draaiGemeente(repo, g, eerste);
  commitJob(repo, eerste, matrix.length);
  const velsenVoor = fs.readFileSync(path.join(repo, "data", "velsen", "berichten.json"), "utf-8");
  fs.writeFileSync(path.join(repo, "data", "velsen", "berichten.json"), JSON.stringify({ marker: "vorige cyclus" }));
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "markering");

  // Tweede cyclus: Velsen faalt (geen artefact), Zaanstad slaagt.
  const tweede = fs.mkdtempSync(path.join(os.tmpdir(), "artefacten-"));
  assert.equal(draaiGemeente(repo, "zaanstad", tweede, 2).status, 0);
  const r = commitJob(repo, tweede, matrix.length);
  assert.equal(r.samenvoegen.status, 1, r.samenvoegen.stderr);
  assert.match(r.samenvoegen.stderr, /velsen.*geen resultaat/);
  const verslag = JSON.parse(fs.readFileSync(path.join(repo, "data", "runcontrole.json")));
  assert.deepEqual(verslag.bijgewerkt, ["zaanstad"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(repo, "data", "velsen", "berichten.json"), "utf-8")), { marker: "vorige cyclus" }, "Velsen houdt zijn vorige data");
  assert.notEqual(velsenVoor, JSON.stringify({ marker: "vorige cyclus" }));
});

test("een tweede cyclus werkt op de data van de eerste (de staat wordt vervolgd, niet opnieuw begonnen)", () => {
  const repo = maakRepo(["velsen"]);
  const { matrix } = plan(repo);
  const a = fs.mkdtempSync(path.join(os.tmpdir(), "artefacten-"));
  for (const g of matrix) draaiGemeente(repo, g, a);
  commitJob(repo, a, matrix.length);
  const log1 = JSON.parse(fs.readFileSync(path.join(repo, "data", "velsen", "log.json"), "utf-8"));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), "artefacten-"));
  for (const g of matrix) assert.equal(draaiGemeente(repo, g, b, 2).status, 0);
  assert.equal(commitJob(repo, b, matrix.length).samenvoegen.status, 0);
  const log2 = JSON.parse(fs.readFileSync(path.join(repo, "data", "velsen", "log.json"), "utf-8"));
  assert.ok(JSON.stringify(log2).length >= JSON.stringify(log1).length, "het logboek groeit mee in plaats van opnieuw te beginnen");
});

