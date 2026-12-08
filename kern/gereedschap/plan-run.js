#!/usr/bin/env node
// gereedschap/plan-run.js — de plan-stap van de NH-ANP-workflow: welke gemeenten draaien er deze cyclus?
//
//   node gereedschap/plan-run.js                          alle gemeenten met eigen bronnen
//   NHANP_GEMEENTEN=zaanstad,velsen node gereedschap/plan-run.js    alleen deze (handmatige run of een variabele)
//
// Schrijft naar $GITHUB_OUTPUT (als dat bestaat) en altijd naar de uitvoer:
//   matrix   {"gemeente":["zaanstad", ...]}   de lijst voor de matrixjob
//   aantal   het aantal gemeenten in deze run
//   deels    het aantal gemeenten dat het AI-quotum deelt (NHANP_AI_DEELS): ALLE gemeenten met eigen bronnen, ook als
//            deze run er maar een paar draait. Anders mag een handmatige run van een gemeente midden op de dag de
//            hele dagcap aanspreken terwijl de andere al hun deel hebben gebruikt.
//
// Een gemeente zonder eigen bronnen draait niet mee (zie gemeenten.gemeentenMetBronnen). Een onbekende gemeente in
// NHANP_GEMEENTEN is een fout: liever stoppen dan stilletjes een typefout negeren. Geen enkele gemeente is ook een
// fout: dan zou de run niets doen terwijl hij er groen uitziet.

"use strict";

const fs = require("fs");
const gemeenten = require("../basis/gemeenten");

function plan(env = process.env) {
  const extra = env.NHANP_APART ? ["regio"] : [];
  const beschikbaar = [...extra, ...gemeenten.gemeentenMetBronnen()];
  const gevraagd = String(env.NHANP_GEMEENTEN || "")
    .split(/[,\s]+/)
    .map((g) => g.trim().toLowerCase())
    .filter(Boolean);
  let ids = beschikbaar;
  if (gevraagd.length) {
    const alleIds = [...extra, ...gemeenten.gemeenteIds().filter(gemeenten.heeftEigenMap)];
    const onbekend = gevraagd.filter((g) => !alleIds.includes(g));
    if (onbekend.length) throw new Error(`onbekende gemeente(n): ${onbekend.join(", ")}. Beschikbaar: ${alleIds.join(", ")}`);
    const zonderBronnen = gevraagd.filter((g) => !beschikbaar.includes(g));
    if (zonderBronnen.length) throw new Error(`gemeente(n) zonder eigen bronnen draaien niet mee: ${zonderBronnen.join(", ")}`);
    ids = beschikbaar.filter((g) => gevraagd.includes(g));
  }
  if (!ids.length) throw new Error("er is geen enkele gemeente met eigen bronnen om te draaien");
  return { gemeenten: ids, aantal: ids.length, deels: beschikbaar.length, matrix: JSON.stringify({ gemeente: ids }) };
}

module.exports = { plan };

if (require.main === module) {
  try {
    const p = plan();
    console.log(`Gemeenten (${p.aantal}): ${p.gemeenten.join(", ")}`);
    const uitvoer = `matrix=${p.matrix}\naantal=${p.aantal}\ndeels=${p.deels}`;
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${uitvoer}\n`);
    else console.log(uitvoer);
  } catch (fout) {
    console.error(`::error::${fout.message}`);
    process.exit(1);
  }
}
