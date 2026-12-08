// Het vangnet voor de herindeling (gereedschap/golden/vergelijk.js) moet zelf betrouwbaar zijn:
// gelijk is gelijk, een hernoeming via de kaart telt niet als verschil, en elke echte afwijking
// (andere inhoud, ontbrekend of extra bestand) wordt gemeld.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { vergelijk, pasPadToe, pasTekstToe } = require("../gereedschap/golden/vergelijk");

function maakUitvoer(bestanden, log = "log\n") {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "golden-"));
  for (const [rel, inhoud] of Object.entries(bestanden)) {
    const pad = path.join(map, "data", rel);
    fs.mkdirSync(path.dirname(pad), { recursive: true });
    fs.writeFileSync(pad, inhoud);
  }
  fs.writeFileSync(path.join(map, "run.log"), log);
  return map;
}

test("identieke uitvoer is gelijk, en de log telt mee", () => {
  const a = maakUitvoer({ "a.json": "{}", "map/b.json": "[1]" });
  const b = maakUitvoer({ "a.json": "{}", "map/b.json": "[1]" });
  const r = vergelijk(a, b);
  assert.equal(r.ok, true);
  assert.equal(r.gelijk, 3); // twee databestanden + run.log
});

test("een andere inhoud wordt gemeld met bestand en regel", () => {
  const a = maakUitvoer({ "a.json": '{\n  "x": 1\n}' });
  const b = maakUitvoer({ "a.json": '{\n  "x": 2\n}' });
  const r = vergelijk(a, b);
  assert.equal(r.ok, false);
  assert.equal(r.verschillen.length, 1);
  assert.equal(r.verschillen[0].pad, "a.json");
  assert.equal(r.verschillen[0].regel, 2);
});

test("een verschil in alleen de log wordt ook gemeld", () => {
  const a = maakUitvoer({ "a.json": "{}" }, "stap 1\n");
  const b = maakUitvoer({ "a.json": "{}" }, "stap 2\n");
  const r = vergelijk(a, b);
  assert.equal(r.ok, false);
  assert.equal(r.verschillen[0].pad, "run.log");
});

test("een ontbrekend of extra bestand wordt gemeld", () => {
  const a = maakUitvoer({ "a.json": "{}", "weg.json": "{}" });
  const b = maakUitvoer({ "a.json": "{}", "extra.json": "{}" });
  const r = vergelijk(a, b);
  assert.equal(r.ok, false);
  assert.deepEqual(r.alleenOud, ["weg.json"]);
  assert.deepEqual(r.alleenNieuw, ["extra.json"]);
});

test("met een kaart telt een bewuste hernoeming (pad en inhoud) niet als verschil", () => {
  const kaart = { bestanden: { "zanp-status.json": "status.json", "zanp-teksten": "teksten" }, tekst: [["ZANP_", "NHANP_"], ["ZANP", "NH-ANP"]] };
  const oud = maakUitvoer({ "zanp-status.json": '{"run":"ZANP klaar","var":"ZANP_DAGCAP"}', "zanp-teksten/2026-12-01.json": "{}" }, "ZANP draait\n");
  const nieuw = maakUitvoer({ "status.json": '{"run":"NH-ANP klaar","var":"NHANP_DAGCAP"}', "teksten/2026-12-01.json": "{}" }, "NH-ANP draait\n");
  assert.equal(vergelijk(oud, nieuw, kaart).ok, true);
});

test("de kaart verbergt geen echte afwijking: dezelfde hernoeming met andere inhoud faalt", () => {
  const kaart = { bestanden: { "zanp-status.json": "status.json" }, tekst: [["ZANP", "NH-ANP"]] };
  const oud = maakUitvoer({ "zanp-status.json": '{"n":1}' });
  const nieuw = maakUitvoer({ "status.json": '{"n":2}' });
  assert.equal(vergelijk(oud, nieuw, kaart).ok, false);
});

test("pasPadToe hernoemt alleen hele padsegmenten, pasTekstToe past regels in volgorde toe", () => {
  assert.equal(pasPadToe("zanp-teksten/zanp-teksten-x.json", { "zanp-teksten": "teksten" }), "teksten/zanp-teksten-x.json");
  assert.equal(pasTekstToe("ZANP_DAGCAP ZANP", [["ZANP_", "NHANP_"], ["ZANP", "NH-ANP"]]), "NHANP_DAGCAP NH-ANP");
  assert.equal(pasTekstToe("abc123", [{ regex: "\\d+", naar: "#" }]), "abc#");
});
