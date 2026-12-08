#!/usr/bin/env node
// gereedschap/golden/config-snapshot.js — dumpt wat de laadcode van de configuratie OPLEVERT, niet hoe het
// op schijf staat. Daarmee bewijs je dat een herindeling van de configbestanden dezelfde bronnen, in dezelfde
// volgorde, met dezelfde instellingen oplevert.
//
//   node config-snapshot.js [--repo <pad>] [--gemeente zaanstad] > snapshot.json
//
// Draai het op de oude en de nieuwe code en vergelijk de twee bestanden (diff). Het gebruikt alleen de
// publieke functies van basis/gemeenten.js en basis/rubrieken.js, zodat het voor beide vormen werkt.

"use strict";

const path = require("path");

const args = process.argv.slice(2);
const vlag = (naam, standaard) => {
  const i = args.indexOf(`--${naam}`);
  return i === -1 ? standaard : args[i + 1];
};
const repo = path.resolve(vlag("repo", path.join(__dirname, "..", "..", "..")));
const gemeenteId = vlag("gemeente", "zaanstad");
process.env.NHANP_GEMEENTE = gemeenteId;

const g = require(path.join(repo, "kern", "basis", "gemeenten.js"));
const r = require(path.join(repo, "kern", "basis", "rubrieken.js"));

const bronnen = g.bronnenVoor(gemeenteId);
const bewijs = g.bewijsBronnen(gemeenteId);
const alleIds = g.alleBronnen().map((x) => x.bron.id).sort();
const profielIds = [...new Set([...bronnen.map((b) => b.id), ...bewijs.map((b) => b.id), ...alleIds])].sort();

const { bronvolgorde, ...gemeenteZonderVolgorde } = g.gemeente(gemeenteId);

const uit = {
  // De volgorde telt: bij dezelfde url wint de bron die eerder staat.
  bronnenVoor: bronnen,
  gewoneBronnen: g.gewoneBronnen(gemeenteId).map((b) => b.id),
  bewijsBronnen: bewijs,
  alleBronnen: g.alleBronnen().map((x) => x.bron).sort((a, b) => (a.id < b.id ? -1 : 1)),
  gewoneBronnenAlle: g.gewoneBronnenAlle().map((b) => b.id).sort(),
  gemeente: gemeenteZonderVolgorde,
  rubrieken: r.RUBRIEKEN,
  standaardProfiel: r.STANDAARD,
  profielen: Object.fromEntries(profielIds.map((id) => [id, { bekend: r.isBekendeBron(id), profiel: r.profielVoor(id) }])),
};
process.stdout.write(`${JSON.stringify(uit, null, 2)}\n`);
