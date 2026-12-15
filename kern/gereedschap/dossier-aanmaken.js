// gereedschap/dossier-aanmaken.js
//
// Maakt met de hand een dossier, zonder te wachten op de automatische detectie en de AI-controle. Het dossier
// pakt meteen alles uit de stubs van de gemeente (en uit de regiostubs van bronnen die expliciet voor deze gemeente
// gelden) en de agenda dat bij de zoektermen past, met de ruime regel voor handmatige dossiers: een zoekwoord in
// de kop, of twee verschillende zoekwoorden in kop of brontitel. (De automatische dossiers koppelen strenger:
// alleen op hun anker, zie signalering/dossiers.js.) Daarna houdt de volgende run het dossier bij. Het dossier
// krijgt `handmatig: true` en wordt niet automatisch opgeschoond: jij koos de zoektermen.
//
// Gebruik:
//   node gereedschap/dossier-aanmaken.js <gemeente> "<naam>" <zoekterm[,zoekterm,...]> [--tag=CODE] [--proef]
//   node gereedschap/dossier-aanmaken.js zaanstad "Busbrug Zaandam" busbrug --tag=VER --proef
//
// Een zoekterm is één woord van minstens vier letters, hooguit drie. Kies ze zeldzaam: één breed woord ("gemeente")
// trekt alles binnen. Met --proef wordt niets geschreven; je ziet welke berichten erin zouden komen, zodat je de
// zoektermen kunt bijstellen. Zonder --proef wordt data/<gemeente>/dossiers.json aangepast (NHANP_DATA_DIR kiest een
// andere map); commit het bestand zoals elke andere wijziging.

"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const dossiers = require("../signalering/dossiers");
const gemeenten = require("../basis/gemeenten");

const MAX_ZOEKTERMEN = 3;
const leesJson = (pad, standaard) => {
  try {
    return JSON.parse(fs.readFileSync(pad, "utf-8"));
  } catch {
    return standaard;
  }
};

/** Geeft { zoektermen } of { fout }. */
function leesZoektermen(tekst) {
  const lijst = String(tekst || "").split(/[,;]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!lijst.length) return { fout: "Geef minstens één zoekterm." };
  if (lijst.length > MAX_ZOEKTERMEN) return { fout: `Hooguit ${MAX_ZOEKTERMEN} zoektermen.` };
  const stammen = new Set();
  for (const t of lijst) {
    if (!/^\p{L}{4,}$/u.test(t)) return { fout: `"${t}" is geen geldige zoekterm: één woord van minstens vier letters.` };
    stammen.add(dossiers.stam(t));
  }
  if (stammen.size !== lijst.length) return { fout: "Twee zoektermen hebben dezelfde stam; kies verschillende woorden." };
  return { zoektermen: lijst };
}

/**
 * @param {object} o
 * @param {object} o.bestand          inhoud van dossiers.json (mag leeg zijn)
 * @param {string} o.gemeente
 * @param {string} o.naam
 * @param {string} o.zoektermen       "busbrug" of "busbrug, brugopening"
 * @param {string} [o.tag]            rubriekcode; standaard ALG
 * @param {string[]} [o.codes]        geldige rubriekcodes
 * @param {object} [o.stubs]          { items } uit data/<gemeente>/stubs.json
 * @param {object} [o.regioStubs]     { items } uit data/regio/stubs.json
 * @param {Function} [o.regioToegestaan]  (bronId) => bool
 * @param {Array}  [o.agendaItems]    agendapunten van de gemeente
 * @param {Date}   [o.nu]
 * @returns {{ fout: string } | { bestand: object, dossier: object, aantal: object }}
 */
function maakHandmatig(o) {
  const nu = o.nu || new Date();
  const naam = String(o.naam || "").trim().replace(/\s+/g, " ");
  if (naam.length < 3 || naam.length > 60) return { fout: "De naam moet tussen 3 en 60 tekens zijn." };
  const z = leesZoektermen(o.zoektermen);
  if (z.fout) return { fout: z.fout };
  const tag = o.tag || "ALG";
  if (o.codes && !o.codes.includes(tag)) return { fout: `Onbekende tag "${tag}". Kies uit: ${o.codes.join(", ")}.` };

  const bestand = JSON.parse(JSON.stringify(o.bestand || {}));
  const lijst = Array.isArray(bestand.dossiers) ? bestand.dossiers : [];
  const id = `d${crypto.createHash("sha1").update(`${o.gemeente}|handmatig|${naam.toLowerCase()}`).digest("hex").slice(0, 8)}`;
  if (lijst.some((d) => d.id === id || String(d.naam).toLowerCase() === naam.toLowerCase())) return { fout: `Er is al een dossier "${naam}" voor ${o.gemeente}.` };

  const dossier = {
    id,
    gemeente: o.gemeente,
    handmatig: true,
    naam,
    tag,
    zoektermen: z.zoektermen,
    aangemaaktOp: nu.toISOString(),
    laatsteBericht: null,
    laatstToegevoegd: null,
    uitgesloten: [],
    items: [],
  };
  const { pool, regio } = dossiers.bouwPool((o.stubs && o.stubs.items) || {}, (o.regioStubs && o.regioStubs.items) || {}, o.regioToegestaan || (() => false));
  const berichten = dossiers.koppelStubs([dossier], pool, nu, { terugwerkend: true });
  const agenda = dossiers.koppelAgenda([dossier], o.agendaItems || [], nu);
  dossiers.herbereken(dossier);
  if (!dossier.items.length) dossier.laatstToegevoegd = nu.toISOString();

  bestand.versie = bestand.versie || 2;
  bestand.gemeente = bestand.gemeente || o.gemeente;
  bestand.afgewezen = bestand.afgewezen || {};
  bestand.dossiers = dossiers.sorteerDossiers([...lijst, dossier]);
  return { bestand, dossier, aantal: { berichten, agenda, regio: dossier.items.filter((i) => i.r).length, poolRegio: regio } };
}

function main(argv = process.argv.slice(2), env = process.env) {
  const vlaggen = argv.filter((a) => a.startsWith("--"));
  const [gemeente, naam, termen] = argv.filter((a) => !a.startsWith("--"));
  if (!gemeente || !naam || !termen) {
    console.error('Gebruik: node gereedschap/dossier-aanmaken.js <gemeente> "<naam>" <zoekterm[,zoekterm]> [--tag=CODE] [--proef]');
    return 1;
  }
  const tag = (vlaggen.find((v) => v.startsWith("--tag=")) || "").slice(6) || "ALG";
  const proef = vlaggen.includes("--proef");
  const map = env.NHANP_DATA_DIR || gemeenten.dataMap(gemeente);
  if (!fs.existsSync(map)) {
    console.error(`✗ ${map} bestaat niet. Klopt de gemeente "${gemeente}"?`);
    return 1;
  }
  const regioStubs = env.NHANP_DATA_DIR ? null : leesJson(path.join(gemeenten.regioDataMap(), "stubs.json"), null);
  const uit = maakHandmatig({
    bestand: leesJson(path.join(map, "dossiers.json"), {}),
    gemeente,
    naam,
    zoektermen: termen,
    tag,
    codes: require("../basis/rubrieken").RUBRIEKEN.map((r) => r.code),
    stubs: leesJson(path.join(map, "stubs.json"), { items: {} }),
    regioStubs,
    regioToegestaan: dossiers.regioBronToegestaan(gemeente, gemeenten.dekkingVan),
    agendaItems: (leesJson(path.join(map, "agenda.json"), { items: [] }).items) || [],
  });
  if (uit.fout) {
    console.error(`✗ ${uit.fout}`);
    return 1;
  }
  const { dossier, aantal } = uit;
  console.log(`${proef ? "Proef: " : ""}Dossier "${dossier.naam}" (${dossier.id}) met zoektermen ${dossier.zoektermen.join(", ")}: ${aantal.berichten} bericht(en), ${aantal.agenda} agendapunt(en), waarvan ${aantal.regio} uit regiobronnen.`);
  for (const i of dossier.items.slice(0, 15)) console.log(`  ${String(i.t).slice(0, 10)}  ${i.y === "agenda" ? "[agenda] " : i.r ? "[regio] " : i.s ? "[signalering] " : ""}${i.k}`);
  if (dossier.items.length > 15) console.log(`  ... en nog ${dossier.items.length - 15}`);
  if (!dossier.items.length) console.log("  (nog niets gevonden: het dossier vult zich als er een passend bericht komt)");
  if (proef) {
    console.log("Er is niets geschreven (--proef). Haal --proef weg om het dossier aan te maken.");
    return 0;
  }
  fs.writeFileSync(path.join(map, "dossiers.json"), JSON.stringify(uit.bestand, null, 2), "utf-8");
  console.log(`✓ Geschreven naar ${path.join(map, "dossiers.json")}. Commit het bestand om het dossier te bewaren.`);
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = { maakHandmatig, leesZoektermen, main };
