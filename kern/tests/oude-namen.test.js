// De migratie van de databestanden (basis/oude-namen.js) verplaatst echte data. Hier staat wat daarbij nooit mag
// misgaan: niets overschrijven, alles of niets, opnieuw draaien mag, en de inhoud blijft byte-voor-byte gelijk.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { NAMEN, oudeNamen, migreer } = require("../basis/oude-namen");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "nhanp-namen-"));
const schrijf = (map, rel, inhoud) => {
  const pad = path.join(map, rel);
  fs.mkdirSync(path.dirname(pad), { recursive: true });
  fs.writeFileSync(pad, inhoud);
};
const lees = (map, rel) => fs.readFileSync(path.join(map, rel), "utf-8");

function vulOud(map) {
  for (const oud of Object.keys(NAMEN)) {
    if (oud.endsWith(".json")) schrijf(map, oud, `{"van":"${oud}"}`);
    else schrijf(map, `${oud}/inhoud.json`, `{"map":"${oud}"}`);
  }
}

test("de tabel: elke oude naam heeft het voorvoegsel, geen nieuwe naam heeft het, en er zijn geen dubbelen", () => {
  const nieuw = Object.values(NAMEN);
  for (const oud of Object.keys(NAMEN)) assert.ok(oud.startsWith("zanp-"), oud);
  for (const n of nieuw) assert.ok(!/zanp/i.test(n), n);
  assert.equal(new Set(nieuw).size, nieuw.length, "twee oude namen mogen niet naar dezelfde nieuwe wijzen");
});

test("de nieuwe namen botsen niet met bestanden die al geen voorvoegsel hadden", () => {
  for (const n of Object.values(NAMEN)) assert.ok(!["berichten.json", "agenda.json"].includes(n), n);
});

test("een lege of ontbrekende map heeft geen oude namen", () => {
  assert.deepEqual(oudeNamen(path.join(os.tmpdir(), "bestaat-echt-niet-nhanp")), []);
  assert.deepEqual(oudeNamen(tmp()), []);
  assert.deepEqual(oudeNamen(null), []);
});

test("migreer hernoemt alle bestanden en mappen en laat de inhoud ongemoeid", () => {
  const map = tmp();
  vulOud(map);
  schrijf(map, "berichten.json", '{"blijft":true}');
  const r = migreer(map);
  assert.equal(r.conflicten.length, 0);
  assert.equal(r.hernoemd.length, Object.keys(NAMEN).length);
  assert.deepEqual(oudeNamen(map), [], "er staan geen oude namen meer");
  assert.equal(lees(map, "status.json"), '{"van":"zanp-status.json"}');
  assert.equal(lees(map, "prioriteit/inhoud.json"), '{"map":"zanp-prioriteit"}');
  assert.equal(lees(map, "teksten/inhoud.json"), '{"map":"zanp-teksten"}');
  assert.equal(lees(map, "berichten.json"), '{"blijft":true}', "een bestand zonder voorvoegsel wordt niet aangeraakt");
});

test("opnieuw draaien doet niets (idempotent)", () => {
  const map = tmp();
  vulOud(map);
  migreer(map);
  const tweede = migreer(map);
  assert.deepEqual(tweede, { hernoemd: [], conflicten: [], droog: false });
});

test("droog: meldt wat er zou gebeuren en verandert niets", () => {
  const map = tmp();
  vulOud(map);
  const r = migreer(map, { droog: true });
  assert.equal(r.droog, true);
  assert.equal(r.hernoemd.length, Object.keys(NAMEN).length);
  assert.equal(oudeNamen(map).length, Object.keys(NAMEN).length, "alles staat er nog onder de oude naam");
  assert.ok(!fs.existsSync(path.join(map, "status.json")));
});

test("conflict: staan oud én nieuw naast elkaar, dan verandert er NIETS, ook niet bij de andere bestanden", () => {
  const map = tmp();
  vulOud(map);
  schrijf(map, "log.json", '{"nieuwe":"data die niet overschreven mag worden"}');
  const r = migreer(map);
  assert.deepEqual(r.conflicten, ["zanp-log.json -> log.json"]);
  assert.deepEqual(r.hernoemd, []);
  assert.equal(lees(map, "log.json"), '{"nieuwe":"data die niet overschreven mag worden"}');
  assert.ok(fs.existsSync(path.join(map, "zanp-status.json")), "ook de bestanden zonder conflict zijn niet hernoemd");
  assert.ok(!fs.existsSync(path.join(map, "status.json")));
});

test("een halve migratie (een deel al nieuw, een deel nog oud) wordt netjes afgemaakt", () => {
  const map = tmp();
  schrijf(map, "status.json", '{"al":"nieuw"}');
  schrijf(map, "zanp-log.json", '{"nog":"oud"}');
  const r = migreer(map);
  assert.deepEqual(r.hernoemd, ["zanp-log.json -> log.json"]);
  assert.equal(lees(map, "status.json"), '{"al":"nieuw"}');
  assert.equal(lees(map, "log.json"), '{"nog":"oud"}');
});

test("CLI: droogloop verandert niets, echte run hernoemt, exitcode 1 bij een conflict", () => {
  const cli = path.join(__dirname, "..", "gereedschap", "migreer-namen.js");
  const map = tmp();
  vulOud(map);

  let r = spawnSync(process.execPath, [cli, "--droog", map], { encoding: "utf-8" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /droogloop/);
  assert.equal(oudeNamen(map).length, Object.keys(NAMEN).length);

  r = spawnSync(process.execPath, [cli, map], { encoding: "utf-8" });
  assert.equal(r.status, 0);
  assert.deepEqual(oudeNamen(map), []);

  r = spawnSync(process.execPath, [cli, map], { encoding: "utf-8" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /niets te doen/);

  const conflict = tmp();
  schrijf(conflict, "zanp-status.json", "{}");
  schrijf(conflict, "status.json", "{}");
  r = spawnSync(process.execPath, [cli, conflict], { encoding: "utf-8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /NIETS VERANDERD/);
});

test("nh-anp.js weigert te draaien op een map met oude namen en laat die ongemoeid (anders gaat het geheugen verloren)", () => {
  const map = tmp();
  schrijf(map, "zanp-prioriteit/geheugen.json", '{"kostbaar":"geleerd geheugen"}');
  schrijf(map, "zanp-status.json", "{}");
  const start = path.join(__dirname, "..", "nh-anp.js");
  const r = spawnSync(process.execPath, [start], { encoding: "utf-8", env: { ...process.env, NHANP_GEMEENTE: "zaanstad", NHANP_DATA_DIR: map }, timeout: 30_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /NH-ANP stopt/);
  assert.match(r.stderr, /migreer-namen\.js/);
  assert.equal(lees(map, "zanp-prioriteit/geheugen.json"), '{"kostbaar":"geleerd geheugen"}', "het geheugen is onaangeroerd");
  assert.ok(!fs.existsSync(path.join(map, "status.json")), "er is geen leeg nieuw bestand aangemaakt");
});
