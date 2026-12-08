#!/usr/bin/env node
// gereedschap/migreer-bronnen.js — zet de oude configuratie om naar één bestand per bron.
//
// Tot december 2026 stond één bron op vier plekken: de scraper in nieuws.json / agenda.json / signalering.json,
// het NH-ANP-profiel in rubrieken.json, de volgorde in gemeente.json (bronvolgorde) en de koppeling aan
// gemeenten in gemeenten.json (bronnen). Nu staat alles van één bron in gemeenten/<map>/bronnen/<id>.json:
//
//   node kern/gereedschap/migreer-bronnen.js --droog     laat zien wat er zou gebeuren
//   node kern/gereedschap/migreer-bronnen.js             voert het uit
//
// Het schrijft ook config/rubrieken.json (de lijst tags, voor alle gemeenten gelijk) en config/plaatsnamen.json,
// en maakt voor elke gemeente uit het oude menu die nog geen map had een lege map met gemeente.json.
// Het weigert te draaien als er al een bronnen/-map is (dan is er al omgezet). Het menubestand gemeenten.json
// in de root bouw je daarna met: node kern/gereedschap/bouw-menu.js
//
// TIJDELIJK: dit bestand kan weg zodra alle omgevingen zijn omgezet.

"use strict";

const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..", "..");
const REGIO = "_regio";

// Waar de scrapers van de oude vorm stonden en onder welke lijst ze nu vallen.
const OUDE_LIJSTEN = [
  { bestand: "nieuws.json", sleutel: "bronnen", lijst: "nieuws" },
  { bestand: "agenda.json", sleutel: "bronnen", lijst: "agenda" },
  { bestand: "signalering.json", sleutel: "scrapers", lijst: "signalering" },
  { bestand: "signalering.json", sleutel: "bewijs", lijst: "bewijs" },
];

// Wat de code van december 2026 over bepaalde bronnen aannam, per bron-id vastgelegd als rol. Zo hoeven de
// ID's niet meer in de code te staan: de code vraagt naar de rol. De bronnen zaanstad-ted en zaanstad-tenderned
// uit die code bestonden al niet meer in de configuratie en zijn daarom niet overgenomen.
const ROLLEN_UIT_CODE = {
  DeOrkaan: { rollen: ["media"], kortNaam: "De Orkaan" },
  "rodi-zaanstad": { rollen: ["media"], kortNaam: "Rodi" },
  "zaanstad-nieuws": { rollen: ["media", "echo"], kortNaam: "Zaanstad Nieuws" },
  "veiligheidsregio-nieuws": { rollen: ["hulpdienst"] },
  stroomstoringkaart: { rollen: ["hulpdienst", "geen-ai-kop"] },
  bekendmakingen: { rollen: ["routine"], spiegelgroep: "officiele-publicaties" },
  wetenregelgeving: { rollen: ["routine"], spiegelgroep: "officiele-publicaties" },
  "zaanstad-camera": { rollen: ["routine", "geen-ai-kop", "camera"] },
  "zaanstad-kalender": { rollen: ["routine", "vergaderkalender"] },
};

const leesJson = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf-8")) : null);
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;

function mappenMetBronnen(gemeentenMap) {
  const ids = fs
    .readdirSync(gemeentenMap, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("_") && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
  if (fs.existsSync(path.join(gemeentenMap, REGIO))) ids.push(REGIO);
  return ids;
}

/**
 * Leest de oude vorm en geeft terug wat er geschreven en verwijderd moet worden. Raakt niets aan.
 * @returns {{schrijf: Array<{pad: string, inhoud: string}>, verwijder: string[], meldingen: string[]}}
 */
function zetOm({ gemeentenMap, menuBestand, configMap }) {
  const meldingen = [];
  const schrijf = [];
  const verwijder = [];
  const menuDoc = leesJson(menuBestand) || { gemeenten: [], negeer: [], bronnen: {} };
  const mappen = mappenMetBronnen(gemeentenMap);

  for (const m of mappen) {
    if (fs.existsSync(path.join(gemeentenMap, m, "bronnen"))) {
      throw new Error(`gemeenten/${m}/bronnen bestaat al: de configuratie is al omgezet`);
    }
  }

  // 1. De gewenste volgorde: de eerste gemeente die een bronvolgorde heeft bepaalt (nu alleen Zaanstad).
  let volgordeLijst = [];
  let volgordeUit = null;
  for (const m of mappen) {
    const doc = leesJson(path.join(gemeentenMap, m, "gemeente.json"));
    if (doc && Array.isArray(doc.bronvolgorde)) {
      if (volgordeUit) meldingen.push(`gemeenten/${m}/gemeente.json heeft ook een bronvolgorde; die van ${volgordeUit} is gebruikt`);
      else { volgordeLijst = doc.bronvolgorde; volgordeUit = m; }
    }
  }

  // 2. Alle scrapers verzamelen in de volgorde waarin de oude laadcode ze tegenkwam.
  const verzameld = [];
  for (const m of mappen) {
    const profielDoc = leesJson(path.join(gemeentenMap, m, "rubrieken.json")) || {};
    for (const { bestand, sleutel, lijst } of OUDE_LIJSTEN) {
      const doc = leesJson(path.join(gemeentenMap, m, bestand));
      for (const item of doc && Array.isArray(doc[sleutel]) ? doc[sleutel] : []) {
        verzameld.push({ map: m, lijst, item, profiel: profielDoc.bronnen ? profielDoc.bronnen[item.id] : undefined });
      }
    }
  }
  const ids = verzameld.map((v) => v.item.id);
  const dubbel = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dubbel.length) throw new Error(`bron-id('s) komen dubbel voor: ${[...new Set(dubbel)].join(", ")}`);

  // 3. De volgorde. Gewone bronnen en bewijsbronnen krijgen elk een eigen, uniek getal, zodat de volgorde van
  // de oude laadcode exact terugkomt. Bronnen die niet in bronvolgorde stonden komen daarna, in vindvolgorde.
  const scrapers = verzameld.filter((v) => v.lijst !== "bewijs");
  const bewijs = verzameld.filter((v) => v.lijst === "bewijs");
  const volgorde = new Map();
  let achteraan = 0;
  for (const v of scrapers) {
    const i = volgordeLijst.indexOf(v.item.id);
    volgorde.set(v.item.id, i === -1 ? (volgordeLijst.length + 1 + achteraan++) * 10 : (i + 1) * 10);
  }
  // Bewijsbronnen zijn nooit kandidaat voor ontdubbeling op url; ze komen achter alle scrapers (1000 en hoger).
  bewijs.forEach((v, i) => volgorde.set(v.item.id, 1000 + (i + 1) * 10));

  // 4. Eén bestand per bron.
  for (const v of verzameld) {
    const { id, ...scraper } = v.item;
    const code = ROLLEN_UIT_CODE[id] || {};
    const record = { id, lijst: v.lijst, volgorde: volgorde.get(id) };
    if (menuDoc.bronnen && menuDoc.bronnen[id] !== undefined) record.dekking = menuDoc.bronnen[id];
    if (code.rollen) record.rollen = code.rollen;
    if (code.spiegelgroep) record.spiegelgroep = code.spiegelgroep;
    if (code.kortNaam) record.kortNaam = code.kortNaam;
    if (v.profiel !== undefined) record.profiel = v.profiel;
    record.scraper = scraper;
    schrijf.push({ pad: path.join(gemeentenMap, v.map, "bronnen", `${id}.json`), inhoud: json(record) });
  }
  for (const id of Object.keys(ROLLEN_UIT_CODE)) {
    if (!ids.includes(id)) meldingen.push(`rol voor "${id}" is niet toegepast: die bron bestaat niet in de configuratie`);
  }

  // 5. gemeente.json: de bronvolgorde is nu een eigenschap van de bron; de kernen komen uit het oude menu.
  const menuPerId = new Map((menuDoc.gemeenten || []).map((g) => [g.id, g]));
  for (const m of mappen.filter((x) => x !== REGIO)) {
    const pad = path.join(gemeentenMap, m, "gemeente.json");
    const doc = leesJson(pad);
    if (!doc) continue;
    const { bronvolgorde, ...rest } = doc;
    const nieuw = {};
    for (const [k, w] of Object.entries(rest)) {
      nieuw[k] = w;
      if (k === "naam" && menuPerId.has(m)) nieuw.kernen = menuPerId.get(m).plaatsen || [];
    }
    schrijf.push({ pad, inhoud: json(nieuw) });
  }
  // Gemeenten uit het oude menu die nog geen eigen map hadden.
  for (const [id, g] of menuPerId) {
    if (mappen.includes(id)) continue;
    schrijf.push({ pad: path.join(gemeentenMap, id, "gemeente.json"), inhoud: json({ id, naam: g.naam, kernen: g.plaatsen || [] }) });
    meldingen.push(`gemeenten/${id}/ is nieuw aangemaakt (stond alleen in het menu)`);
  }

  // 6. Gedeelde instellingen: de lijst tags en de plaatsnamen die genegeerd worden.
  let rubrieken = null;
  for (const m of mappen) {
    const doc = leesJson(path.join(gemeentenMap, m, "rubrieken.json"));
    if (doc && Array.isArray(doc.rubrieken) && doc.rubrieken.length) { rubrieken = doc.rubrieken; break; }
  }
  if (rubrieken) {
    schrijf.push({
      pad: path.join(configMap, "rubrieken.json"),
      inhoud: json({
        _uitleg: "De rubrieken (tags, kolommen) van NH-ANP, voor alle gemeenten gelijk. De instelling per bron (welke rubriek, hoe betrouwbaar) staat in het profiel van de bron zelf: gemeenten/<map>/bronnen/<id>.json.",
        rubrieken,
      }),
    });
  }
  schrijf.push({
    pad: path.join(configMap, "plaatsnamen.json"),
    inhoud: json({
      _uitleg: "Woorden die NH-ANP wegstreept voordat het plaatsnamen zoekt, omdat ze op een plaatsnaam lijken maar iets anders zijn (Zaanstreek-Waterland is geen Waterland).",
      negeer: Array.isArray(menuDoc.negeer) ? menuDoc.negeer : [],
    }),
  });

  // 7. Wat weg mag.
  for (const m of mappen) {
    for (const f of ["nieuws.json", "agenda.json", "signalering.json", "rubrieken.json"]) {
      if (fs.existsSync(path.join(gemeentenMap, m, f))) verwijder.push(path.join(gemeentenMap, m, f));
    }
  }
  return { schrijf, verwijder, meldingen };
}

function voerUit(plan) {
  for (const { pad, inhoud } of plan.schrijf) {
    fs.mkdirSync(path.dirname(pad), { recursive: true });
    fs.writeFileSync(pad, inhoud, "utf-8");
  }
  for (const pad of plan.verwijder) fs.rmSync(pad);
}

module.exports = { zetOm, voerUit, ROLLEN_UIT_CODE, OUDE_LIJSTEN };

if (require.main === module) {
  try {
    const droog = process.argv.includes("--droog");
    const plan = zetOm({
      gemeentenMap: path.join(REPO, "gemeenten"),
      menuBestand: path.join(REPO, "gemeenten.json"),
      configMap: path.join(REPO, "config"),
    });
    const rel = (p) => path.relative(REPO, p);
    console.log(`${plan.schrijf.length} bestand(en) schrijven, ${plan.verwijder.length} oude verwijderen${droog ? " (droogloop)" : ""}:`);
    for (const s of plan.schrijf) console.log(`  + ${rel(s.pad)}`);
    for (const v of plan.verwijder) console.log(`  - ${rel(v)}`);
    for (const m of plan.meldingen) console.log(`  ! ${m}`);
    if (!droog) {
      voerUit(plan);
      console.log("\nKlaar. Bouw nu het menu: node kern/gereedschap/bouw-menu.js");
    } else {
      console.log("\nDit was een droogloop; er is niets veranderd.");
    }
  } catch (fout) {
    console.error(`Niet uitgevoerd: ${fout.message}`);
    process.exit(1);
  }
}
