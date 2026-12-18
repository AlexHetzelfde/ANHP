// De workflow draait elke gemeente in een eigen job: de plan-stap kiest de gemeenten, het samenvoegen zet de
// resultaten in een commit, en het AI-quotum wordt gedeeld zodat de gemeenten samen binnen de limieten blijven.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const KERN = path.join(__dirname, "..");
const REPO = path.join(KERN, "..");
const { voegSamen, artefactIsGoed } = require("../gereedschap/voeg-resultaten-samen");

const PROFIEL = { rubriek: "GEM", herkomst: "officieel", prio: 3, herschrijf: false };
const tmp = (voorvoegsel) => fs.mkdtempSync(path.join(os.tmpdir(), voorvoegsel));
const schrijf = (map, rel, inhoud) => {
  fs.mkdirSync(path.dirname(path.join(map, rel)), { recursive: true });
  fs.writeFileSync(path.join(map, rel), inhoud);
};

// Een kopie van gemeenten/ en config/ waarin ALLEEN de genoemde gemeenten een eigen bron hebben. De echte bronnen
// gaan eruit: welke gemeenten in de echte configuratie bronnen hebben verandert vanzelf (dat is de bedoeling), dus
// een test mag daar niet van afhangen. _regio blijft staan; die telt niet mee als gemeente.
function planOmgeving(metBron = []) {
  const dir = tmp("plan-");
  fs.cpSync(path.join(REPO, "gemeenten"), path.join(dir, "gemeenten"), { recursive: true });
  fs.cpSync(path.join(REPO, "config"), path.join(dir, "config"), { recursive: true });
  for (const f of fs.readdirSync(path.join(dir, "gemeenten"), { withFileTypes: true })) {
    if (f.isDirectory() && f.name !== "_regio") fs.rmSync(path.join(dir, "gemeenten", f.name, "bronnen"), { recursive: true, force: true });
  }
  const e = { NHANP_GEMEENTEN_DIR: path.join(dir, "gemeenten"), NHANP_CONFIG_DIR: path.join(dir, "config"), dir };
  for (const id of metBron) voegBronToe(e, id);
  return e;
}
// Geeft een gemeente (die al een map heeft) een eigen bron: vanaf nu doet ze mee.
function voegBronToe(e, id) {
  schrijf(path.join(e.dir, "gemeenten", id, "bronnen"), `${id}-bron.json`, JSON.stringify({ id: `${id}-bron`, lijst: "nieuws", profiel: PROFIEL, scraper: { naam: "x", categorie: "lokaal", type: "rss", url: "https://x.nl/rss" } }));
}
const planRun = (env) => spawnSync(process.execPath, [path.join(KERN, "gereedschap", "plan-run.js")], { encoding: "utf-8", env: { ...process.env, GITHUB_OUTPUT: "", NHANP_GEMEENTEN: "", NHANP_APART: "", ...env } });

// ---------------------------------------------------------------- plan-stap

test("plan: in de echte configuratie draait elke gemeente met eigen bronnen, en geen andere", () => {
  const verwacht = require("../basis/gemeenten").gemeentenMetBronnen().sort();
  assert.ok(verwacht.length >= 1, "de echte configuratie heeft minstens een gemeente met bronnen");
  const r = planRun({});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`Gemeenten \\(${verwacht.length}\\): ${verwacht.join(", ")}\\n`));
  assert.ok(r.stdout.includes(`matrix=${JSON.stringify({ gemeente: verwacht })}`));
  assert.match(r.stdout, new RegExp(`aantal=${verwacht.length}\\b`));
  assert.match(r.stdout, new RegExp(`deels=${verwacht.length}\\b`));
});

test("plan: een gemeente doet mee zodra ze een eigen bron heeft, en het aantal is het aantal dat het quotum deelt", () => {
  const e = planOmgeving(["zaanstad"]);
  const een = planRun(e);
  assert.equal(een.status, 0, een.stderr);
  assert.match(een.stdout, /Gemeenten \(1\): zaanstad/);
  assert.match(een.stdout, /deels=1/);
  // Twee gemeenten krijgen een bron: zonder iets aan de code te veranderen doen ze mee.
  voegBronToe(e, "velsen");
  voegBronToe(e, "haarlem");
  const r = planRun(e);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Gemeenten \(3\): haarlem, velsen, zaanstad/);
  assert.match(r.stdout, /matrix=\{"gemeente":\["haarlem","velsen","zaanstad"\]\}/);
  assert.match(r.stdout, /aantal=3/);
  assert.match(r.stdout, /deels=3/);
});

test("plan: een lijst gemeenten beperkt de run; een onbekende of een gemeente zonder bronnen is een fout", () => {
  const e = planOmgeving(["zaanstad", "velsen"]);
  const sub = planRun({ ...e, NHANP_GEMEENTEN: "velsen" });
  assert.equal(sub.status, 0, sub.stderr);
  assert.match(sub.stdout, /aantal=1/);
  assert.match(sub.stdout, /deels=2/, "het quotum wordt gedeeld door alle actieve gemeenten, ook als deze run er maar een draait");
  assert.match(sub.stdout, /"gemeente":\["velsen"\]/);
  assert.equal(planRun({ ...e, NHANP_GEMEENTEN: "Velsen, zaanstad" }).status, 0, "hoofdletters en spaties maken niet uit");
  const onbekend = planRun({ ...e, NHANP_GEMEENTEN: "bestaat-niet" });
  assert.equal(onbekend.status, 1);
  assert.match(onbekend.stderr, /onbekende gemeente\(n\): bestaat-niet\. Beschikbaar: .*velsen/);
  const zonder = planRun({ ...e, NHANP_GEMEENTEN: "haarlem" }); // haarlem heeft in deze omgeving geen bronnen
  assert.equal(zonder.status, 1);
  assert.match(zonder.stderr, /zonder eigen bronnen draaien niet mee: haarlem/);
});

test("plan: zonder enige gemeente met bronnen is dat een fout, geen stille groene run", () => {
  const e = planOmgeving([]);
  const r = planRun(e);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /::error::er is geen enkele gemeente met eigen bronnen/);
});

test("plan: schrijft naar $GITHUB_OUTPUT in het formaat dat de matrixjob leest", () => {
  const uit = path.join(tmp("output-"), "output.txt");
  fs.writeFileSync(uit, "");
  const r = planRun({ ...planOmgeving(["velsen", "zaanstad"]), GITHUB_OUTPUT: uit });
  assert.equal(r.status, 0, r.stderr);
  const regels = fs.readFileSync(uit, "utf-8").trim().split("\n");
  assert.deepEqual(regels, ['matrix={"gemeente":["velsen","zaanstad"]}', "aantal=2", "deels=2"]);
  assert.deepEqual(JSON.parse(regels[0].slice("matrix=".length)), { gemeente: ["velsen", "zaanstad"] });
});

// ---------------------------------------------------------------- resultaten samenvoegen

const GEMEENTEN = ["zaanstad", "velsen", "haarlem"];
function artefact(van, gemeente, bestanden) {
  for (const [rel, inhoud] of Object.entries(bestanden)) schrijf(path.join(van, `data-${gemeente}`), rel, inhoud);
}

test("samenvoegen: het artefact vervangt de map van de gemeente, ook voor bestanden die de run heeft opgeruimd", () => {
  const van = tmp("van-"), naar = tmp("naar-");
  schrijf(naar, "zaanstad/berichten.json", '{"oud":true}');
  schrijf(naar, "zaanstad/teksten/2026-11-01.json", "{}"); // door de run opgeruimd
  schrijf(naar, "velsen/berichten.json", '{"velsen":"blijft"}'); // geen artefact: blijft staan
  artefact(van, "zaanstad", { "berichten.json": '{"nieuw":true}', "status.json": "{}" });
  const r = voegSamen(van, naar, GEMEENTEN);
  assert.deepEqual(r, { bijgewerkt: ["zaanstad"], geweigerd: [], overgeslagen: [] });
  assert.equal(fs.readFileSync(path.join(naar, "zaanstad", "berichten.json"), "utf-8"), '{"nieuw":true}');
  assert.ok(fs.existsSync(path.join(naar, "zaanstad", "status.json")));
  assert.ok(!fs.existsSync(path.join(naar, "zaanstad", "teksten")), "wat de run opruimde is ook weg");
  assert.equal(fs.readFileSync(path.join(naar, "velsen", "berichten.json"), "utf-8"), '{"velsen":"blijft"}', "een gemeente zonder artefact houdt zijn data");
  assert.ok(!fs.existsSync(path.join(naar, "zaanstad.nieuw")), "geen tijdelijke map achtergelaten");
});

test("samenvoegen: meerdere gemeenten in een keer, onafhankelijk van elkaar", () => {
  const van = tmp("van-"), naar = tmp("naar-");
  artefact(van, "zaanstad", { "berichten.json": "[]" });
  artefact(van, "velsen", { "berichten.json": "[]", "agenda.json": "[]" });
  const r = voegSamen(van, naar, GEMEENTEN);
  assert.deepEqual(r.bijgewerkt, ["velsen", "zaanstad"]);
  assert.ok(fs.existsSync(path.join(naar, "velsen", "agenda.json")));
});

test("samenvoegen: een kapot of onvolledig artefact overschrijft de goede data van de vorige cyclus nooit", () => {
  const van = tmp("van-"), naar = tmp("naar-");
  schrijf(naar, "zaanstad/berichten.json", '{"goed":true}');
  schrijf(naar, "velsen/berichten.json", '{"goed":true}');
  schrijf(naar, "haarlem/berichten.json", '{"goed":true}');
  artefact(van, "zaanstad", { "berichten.json": "{ kapot" }); // halverwege weggeschreven
  artefact(van, "velsen", { "status.json": "{}" }); // berichten.json ontbreekt
  artefact(van, "haarlem", { "berichten.json": "[]" }); // deze is goed
  const r = voegSamen(van, naar, GEMEENTEN);
  assert.deepEqual(r.bijgewerkt, ["haarlem"]);
  assert.deepEqual(r.geweigerd.map((g) => g.gemeente).sort(), ["velsen", "zaanstad"]);
  assert.match(r.geweigerd.find((g) => g.gemeente === "zaanstad").reden, /geen geldig JSON/);
  assert.match(r.geweigerd.find((g) => g.gemeente === "velsen").reden, /berichten\.json ontbreekt/);
  assert.equal(fs.readFileSync(path.join(naar, "zaanstad", "berichten.json"), "utf-8"), '{"goed":true}');
  assert.equal(fs.readFileSync(path.join(naar, "velsen", "berichten.json"), "utf-8"), '{"goed":true}');
  assert.equal(fs.readFileSync(path.join(naar, "haarlem", "berichten.json"), "utf-8"), "[]", "een goed artefact wordt niet tegengehouden door de kapotte");
});

test("samenvoegen: alleen gemeenten van NH-ANP, geen pad naar ergens anders", () => {
  const van = tmp("van-"), naar = tmp("naar-");
  // Een mapnaam kan geen "/" bevatten, dus ".." is de enige naam waarmee een artefact buiten data/ zou kunnen uitkomen.
  artefact(van, "..", { "berichten.json": "[]" });
  artefact(van, ".", { "berichten.json": "[]" });
  artefact(van, "bestaat-niet", { "berichten.json": "[]" });
  fs.mkdirSync(path.join(van, "overig"));
  const r = voegSamen(van, naar, GEMEENTEN);
  assert.deepEqual(r.bijgewerkt, []);
  assert.ok(r.geweigerd.every((g) => /geen gemeente van NH-ANP/.test(g.reden)), JSON.stringify(r.geweigerd));
  assert.deepEqual(r.overgeslagen, ["overig"]);
  assert.deepEqual(fs.readdirSync(naar), [], "er is niets buiten de gemeentemappen aangemaakt");
});

test("samenvoegen: een ontbrekende map met artefacten is geen fout, en artefactIsGoed beoordeelt een map", () => {
  assert.deepEqual(voegSamen(path.join(os.tmpdir(), "bestaat-echt-niet-xyz"), tmp("naar-"), GEMEENTEN), { bijgewerkt: [], geweigerd: [], overgeslagen: [] });
  const goed = tmp("goed-");
  schrijf(goed, "berichten.json", "[]");
  assert.equal(artefactIsGoed(goed), null);
  assert.match(artefactIsGoed(tmp("leeg-")), /ontbreekt/);
});

test("samenvoegen: het script geeft exitcode 1 bij een geweigerd artefact, maar verwerkt de rest wel", () => {
  const van = tmp("van-"), naar = tmp("naar-");
  artefact(van, "zaanstad", { "berichten.json": "{ kapot" });
  artefact(van, "velsen", { "berichten.json": "[]" });
  const r = spawnSync(process.execPath, [path.join(KERN, "gereedschap", "voeg-resultaten-samen.js"), "--van", van, "--naar", naar], { encoding: "utf-8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /::error::zaanstad: artefact geweigerd, vorige data blijft staan/);
  assert.match(r.stdout, /✓ velsen/);
  assert.ok(fs.existsSync(path.join(naar, "velsen", "berichten.json")));
  assert.equal(spawnSync(process.execPath, [path.join(KERN, "gereedschap", "voeg-resultaten-samen.js")], { encoding: "utf-8" }).status, 64, "zonder --van is het een gebruiksfout");
});

// ---------------------------------------------------------------- gedeeld AI-quotum

function metDeels(n, code) {
  return JSON.parse(spawnSync(process.execPath, ["-e", code], { cwd: KERN, encoding: "utf-8", env: { ...process.env, NHANP_GEMEENTE: "zaanstad", NHANP_AI_DEELS: n === undefined ? "" : String(n), NHANP_DAGCAP: "", NHANP_CAP_LICHT: "", NHANP_CAP_ZWAAR: "" } }).stdout);
}

test("quotum: zonder NHANP_AI_DEELS (een gemeente) verandert er niets aan de grenzen", () => {
  const uit = metDeels(undefined, `
    const g = require("./ai/gemini"); const z = require("./nh-anp");
    console.log(JSON.stringify({ deels: g.deels(), licht: g.capVoor("licht", "gemini-flash-lite-latest"), zwaar: g.capVoor("zwaar", "gemini-flash-latest"), klein: g.capVoor("licht", "gemini-3.5-flash-lite"), dagcap: z.leesInstellingen({}).dagcap }));`);
  // De caps volgen uit config/ai-modellen.json: de echte dagbegrenzing (500 voor Flash-Lite, 20 voor Flash) maal
  // de veiligheid (0,8) en het aandeel van de nieuwsdienst (0,6 van licht; zwaar is helemaal van de nieuwsdienst).
  // -latest en het model zelf delen een teller, dus ze krijgen dezelfde cap (voorheen stond 3.5 ten onrechte op 15).
  assert.deepEqual(uit, { deels: 1, licht: 240, zwaar: 16, klein: 240, dagcap: 80 });
});

test("quotum: veertien gemeenten delen elke grens, en samen blijven ze onder de limiet van een enkele run", () => {
  const uit = metDeels(14, `
    const g = require("./ai/gemini"); const z = require("./nh-anp");
    console.log(JSON.stringify({ deels: g.deels(), licht: g.capVoor("licht", "gemini-flash-lite-latest"), zwaar: g.capVoor("zwaar", "gemini-flash-latest"), klein: g.capVoor("licht", "gemini-3.5-flash-lite"), dagcap: z.leesInstellingen({ NHANP_AI_DEELS: "14" }).dagcap }));`);
  assert.deepEqual(uit, { deels: 14, licht: 17, zwaar: 1, klein: 17, dagcap: 5 });
  assert.ok(14 * uit.licht <= 240 && 14 * uit.dagcap <= 80, "samen niet meer dan een enkele run");
});

test("quotum: deelVan rondt naar beneden af, geeft minstens 1, en laat 0 (uit) ongemoeid", () => {
  const g = require("../ai/gemini");
  const e = (n) => ({ NHANP_AI_DEELS: String(n) });
  assert.deepEqual([1, 2, 3, 14, 100].map((n) => g.deelVan(80, e(n))), [80, 40, 26, 5, 1]);
  assert.equal(g.deelVan(0, e(5)), 0);
  assert.deepEqual([undefined, "", "0", "-3", "abc", "2.9"].map((x) => g.deels(x === undefined ? {} : { NHANP_AI_DEELS: x })), [1, 1, 1, 1, 1, 2], "onzin geeft 1 en niet 0 of een crash");
});
