#!/usr/bin/env node
// gereedschap/golden/golden.js — het vangnet voor de herindeling.
//
//   node golden.js draai --staat <map> --uit <map> [--gemeente zaanstad] [--repo <pad>] [--start nh-anp.js] [--prefix NHANP_]
//                        [--transformeer kaart.json] [--env K=V ...]
//       Zet een kopie van de bevroren staat (de inhoud van data/<gemeente>/) neer, draait de volledige
//       run met bevroren klok en zonder netwerk, en bewaart data + log in <uit>.
//       --transformeer past eerst een kaart (zie vergelijk.js) toe op de kopie van de staat: zo draai je de
//       NIEUWE code op de omgezette staat.
//       Voor code van vóór de herindeling: --start zanp.js --prefix ZANP_
//
//   node golden.js vergelijk <uit-oud> <uit-nieuw> [--kaart kaart.json]
//       Vergelijkt twee uitvoermappen (zie vergelijk.js). Exitcode 1 bij elk verschil.
//
// Wat dit WEL dekt: de hele afgeleide pipeline (prioriteit, samengesteld nieuws, dossiers, besluitenlijst,
// verslag, status, bronstatus, alle bestandspaden en de log). Wat NIET: scrapers, het ophalen van teksten en
// de AI zelf, want die hebben netwerk nodig. Daarvoor zijn de unit-tests en de prompt-snapshots.

"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { vergelijk, transformeerMap } = require("./vergelijk");

function leesArgs(lijst) {
  const vlaggen = { env: [] };
  const los = [];
  for (let i = 0; i < lijst.length; i++) {
    const a = lijst[i];
    if (a.startsWith("--")) {
      const naam = a.slice(2);
      const waarde = lijst[++i];
      if (naam === "env") vlaggen.env.push(waarde);
      else vlaggen[naam] = waarde;
    } else los.push(a);
  }
  return { vlaggen, los };
}

function kopieer(van, naar) {
  fs.mkdirSync(naar, { recursive: true });
  for (const naam of fs.readdirSync(van)) {
    const v = path.join(van, naam);
    const n = path.join(naar, naam);
    if (fs.statSync(v).isDirectory()) kopieer(v, n);
    else fs.copyFileSync(v, n);
  }
}

function draai({ vlaggen }) {
  if (!vlaggen.staat || !vlaggen.uit) throw new Error("--staat en --uit zijn verplicht");
  const repo = path.resolve(vlaggen.repo || path.join(__dirname, "..", "..", ".."));
  const start = vlaggen.start || "nh-anp.js";
  const prefix = vlaggen.prefix || "NHANP_";
  const uit = path.resolve(vlaggen.uit);
  if (fs.existsSync(uit)) throw new Error(`${uit} bestaat al; kies een lege map`);
  const dataMap = path.join(uit, "data");
  kopieer(path.resolve(vlaggen.staat), dataMap);
  if (vlaggen.transformeer) transformeerMap(dataMap, JSON.parse(fs.readFileSync(path.resolve(vlaggen.transformeer), "utf-8")));

  const env = { ...process.env, TZ: "Europe/Amsterdam" };
  delete env.GEMINI_API_KEY; // geen AI: de run moet zonder sleutel voorspelbaar zijn
  env[`${prefix}DATA_DIR`] = dataMap;
  env[`${prefix}GEMEENTE`] = vlaggen.gemeente || "zaanstad"; // een run eist een gemeente
  for (const paar of vlaggen.env) {
    const i = paar.indexOf("=");
    env[paar.slice(0, i)] = paar.slice(i + 1);
  }
  const r = spawnSync(process.execPath, ["--require", path.join(__dirname, "vries.js"), path.join(repo, "kern", start)], {
    env,
    cwd: path.join(repo, "kern"),
    encoding: "utf-8",
    timeout: 280_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  fs.writeFileSync(path.join(uit, "run.log"), `${r.stdout || ""}${r.stderr ? `\n[stderr]\n${r.stderr}` : ""}`);
  if (r.status !== 0) {
    console.error(`De run eindigde met exitcode ${r.status}. Zie ${path.join(uit, "run.log")}`);
    process.exit(2);
  }
  console.log(`Klaar: ${uit}`);
}

function toon({ vlaggen, los }) {
  const [oud, nieuw] = los;
  if (!oud || !nieuw) throw new Error("gebruik: vergelijk <uit-oud> <uit-nieuw> [--kaart kaart.json]");
  const kaart = vlaggen.kaart ? JSON.parse(fs.readFileSync(vlaggen.kaart, "utf-8")) : {};
  const r = vergelijk(path.resolve(oud), path.resolve(nieuw), kaart);
  console.log(`${r.gelijk} bestand(en) gelijk, ${r.verschillen.length} verschillend, ${r.alleenOud.length} alleen in oud, ${r.alleenNieuw.length} alleen in nieuw.`);
  for (const p of r.alleenOud) console.log(`  ALLEEN OUD    ${p}`);
  for (const p of r.alleenNieuw) console.log(`  ALLEEN NIEUW  ${p}`);
  for (const v of r.verschillen) console.log(`  VERSCHIL      ${v.pad}  (regel ${v.regel})\n      oud:   ${v.verwacht}\n      nieuw: ${v.kreeg}`);
  if (!r.ok) process.exit(1);
  console.log("GELIJK.");
}

const [opdracht, ...rest] = process.argv.slice(2);
const args = leesArgs(rest);
if (opdracht === "draai") draai(args);
else if (opdracht === "vergelijk") toon(args);
else {
  console.error("gebruik: golden.js draai|vergelijk (zie de kop van dit bestand)");
  process.exit(64);
}
