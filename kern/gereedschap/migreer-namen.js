#!/usr/bin/env node
// gereedschap/migreer-namen.js — hernoemt de oude databestanden (zanp-status.json, ...) naar de nieuwe
// namen (status.json, ...). Eenmalig, bij het uitrollen van de NH-ANP-herindeling.
//
//   node kern/gereedschap/migreer-namen.js --droog          laat zien wat er zou gebeuren, verandert niets
//   node kern/gereedschap/migreer-namen.js                  hernoemt in elke map onder data/
//   node kern/gereedschap/migreer-namen.js data/zaanstad    alleen die map(pen)
//
// Veilig: alles of niets per map, nooit overschrijven (staat een oude én een nieuwe naam er, dan stopt het met
// exitcode 1 en is er niets veranderd), en je kunt het opnieuw draaien. Daarna in git:  git add -A data
// (git ziet het dan als hernoeming, dus de geschiedenis van de bestanden blijft vindbaar).

"use strict";

const fs = require("fs");
const path = require("path");
const { migreer } = require("../basis/oude-namen");

const args = process.argv.slice(2);
const droog = args.includes("--droog");
const mappen = args.filter((a) => !a.startsWith("--"));
const dataRoot = path.join(__dirname, "..", "..", "data");

const doel = mappen.length
  ? mappen.map((m) => path.resolve(m))
  : fs.existsSync(dataRoot)
    ? fs.readdirSync(dataRoot).map((n) => path.join(dataRoot, n)).filter((p) => fs.statSync(p).isDirectory())
    : [];

if (!doel.length) {
  console.error("Geen datamappen gevonden. Geef er een mee, bijvoorbeeld: data/zaanstad");
  process.exit(64);
}

let fout = false;
for (const map of doel) {
  const r = migreer(map, { droog });
  const naam = path.relative(process.cwd(), map) || map;
  if (r.conflicten.length) {
    fout = true;
    console.error(`${naam}: NIETS VERANDERD. Van deze namen bestaan oud én nieuw naast elkaar, los dat eerst handmatig op:`);
    for (const c of r.conflicten) console.error(`    ${c}`);
  } else if (!r.hernoemd.length) {
    console.log(`${naam}: niets te doen (al gemigreerd).`);
  } else {
    console.log(`${naam}: ${r.hernoemd.length} ${droog ? "zouden hernoemd worden" : "hernoemd"}:`);
    for (const h of r.hernoemd) console.log(`    ${h}`);
  }
}
if (droog) console.log("\nDit was een droogloop; er is niets veranderd.");
process.exit(fout ? 1 : 0);
