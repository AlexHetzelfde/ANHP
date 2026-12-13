// gereedschap/verwijder-bron.js
//
// Haalt een of meer bronnen echt uit de repo. Wordt gestart door de workflow "Bron verwijderen": vanuit het
// formulier "Bron verwijderen" (een GitHub-issue, ook via de popup op de website) of met de hand vanuit de
// Actions-tab. Dit script wijzigt alleen de bestanden; de workflow commit en pusht ze daarna.
//
// Wat er per bron verdwijnt:
//  - zijn bestand gemeenten/<map>/bronnen/<id>.json: de scraper, het profiel, de volgorde en de koppeling aan
//    gemeenten staan daar allemaal in;
//  - zijn koppeling in het menubestand gemeenten.json: dat wordt daarna opnieuw gebouwd.
// Wat er NIET verdwijnt: de oude berichten in data/. Die blijven staan; een bericht van een bron die er niet
// meer is, krijgt gewoon de standaardinstellingen (Zonder tag, herkomst onbekend, alleen kop en link).
// De bronstatus (bronstatus/) hoeft niet apart opgeruimd: bij de eerstvolgende run verdwijnt de bron daar vanzelf,
// en een open issue "Bron kapot: <id>" wordt dan automatisch gesloten (bronstatus/melding.js).
//
// Wat niet kan: bronnen met een eigen scraper, bronnen uit de lijst signalering of bewijs, bronnen met een rol
// en bronnen die de code zelf bij naam noemt (zie bron-verwijderbaar.js). Zo'n bron wordt geweigerd met een uitleg; de rest gaat gewoon door.
//
// Een verwijdering gaat direct door: de workflow commit de wijziging op main, zoals "Bron toevoegen" dat ook
// doet. Het vinkje in het formulier is de bevestiging. Een vergissing is terug te draaien met een git revert
// van die commit, of door de bron opnieuw toe te voegen.
//
// Gebruik (de workflow regelt dit via omgevingsvariabelen):
//   ISSUE_BODY         de tekst van het ingevulde formulier (zie bron-formulier.js)
//   VERWIJDER_BRONNEN  bron-id's, gescheiden door komma's, spaties of regels (de handmatige workflow)
//   RESULTAAT_BESTAND  hier komt de uitkomst als tekst voor de reactie onder het issue
//   GITHUB_OUTPUT      (optioneel) krijgt alles_gelukt en geslaagd, voor de stappen daarna in de workflow

"use strict";

const fs = require("fs");
const path = require("path");
const gemeenten = require("../basis/gemeenten");
const { beoordeel } = require("./bron-verwijderbaar");
const { leesVerwijderIssue } = require("./bron-formulier");

const STATUS_ICOON = { verwijderd: "✓", geweigerd: "✗", onbekend: "✗", mislukt: "✗" };

const leesJsonBestand = (pad) => JSON.parse(fs.readFileSync(pad, "utf-8"));

// Haalt één bron weg. Geeft altijd een uitkomst terug, gooit nooit. Gaat er iets mis, dan zijn alle bestanden
// van deze bron teruggezet zoals ze waren.
function verwijderBron(id) {
  const b = beoordeel(id);
  if (b.reden) return { id, status: b.gevonden ? "geweigerd" : "onbekend", reden: b.reden, wijzigingen: [] };

  const origineel = new Map(); // pad -> tekst vóór de wijziging
  const wijzigingen = [];
  const bewaar = (pad) => {
    if (!origineel.has(pad)) origineel.set(pad, fs.readFileSync(pad, "utf-8"));
  };
  const relatief = (pad) => path.relative(path.dirname(gemeenten.GEMEENTEN_MAP), pad).split(path.sep).join("/");
  try {
    // 1. Het bestand van de bron, op elke plek waar hij staat.
    let hadKoppeling = false;
    for (const plek of b.plekken) {
      bewaar(plek.pad);
      hadKoppeling = hadKoppeling || leesJsonBestand(plek.pad).dekking !== undefined;
      fs.rmSync(plek.pad);
      wijzigingen.push(`bron en instellingen uit \`${relatief(plek.pad)}\``);
    }

    // 2. Het menubestand opnieuw bouwen: daar staat zijn koppeling aan gemeenten niet meer in.
    if (fs.existsSync(gemeenten.DEKKING_BESTAND)) {
      bewaar(gemeenten.DEKKING_BESTAND);
      gemeenten.schrijfMenu();
      if (hadKoppeling) wijzigingen.push("koppeling uit `gemeenten.json`");
    }

    // Controle: de bron is nergens meer, en de bronbestanden zijn nog geldig.
    if (gemeenten.alleRecords().some((x) => x.record.id === id)) throw new Error(`de bron "${id}" staat na het verwijderen nog in de bronbestanden`);
    const { valideerBronnen } = require("./valideer-bronnen");
    const fouten = valideerBronnen(gemeenten.gewoneBronnenAlle());
    if (fouten.length) throw new Error(`de bronbestanden zijn na het verwijderen ongeldig: ${fouten.join("; ")}`);
  } catch (fout) {
    for (const [pad, tekst] of origineel) fs.writeFileSync(pad, tekst, "utf-8");
    return { id, status: "mislukt", reden: `${fout.message} (alles is teruggezet zoals het was)`, wijzigingen: [] };
  }
  return { id, status: "verwijderd", reden: "", naam: b.naam, type: b.type, soort: b.soort, wijzigingen };
}

// Verwerkt de lijst, een voor een. Dubbele id's tellen één keer.
function verwijderBronnen(ids) {
  const gezien = new Set();
  const uit = [];
  for (const id of ids) {
    if (gezien.has(id)) continue;
    gezien.add(id);
    uit.push(verwijderBron(id));
  }
  return uit;
}

// De id's uit de omgeving. Geeft { ids, fouten }.
function leesInvoer(env) {
  const fouten = [];
  let ids = [];
  if (env.ISSUE_BODY) {
    const issue = leesVerwijderIssue(env.ISSUE_BODY);
    ids = issue.ids;
    fouten.push(...issue.fouten);
  } else {
    ids = String(env.VERWIJDER_BRONNEN || "").split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  }
  for (const id of ids) if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) fouten.push(`"${id.slice(0, 60)}" is geen geldig bron-id`);
  ids = ids.filter((id) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id));
  if (!ids.length && !fouten.length) fouten.push("Er is geen bron gekozen om te verwijderen.");
  return { ids, fouten };
}

const cel = (tekst) => String(tekst || "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

// De uitkomst als tekst voor de reactie onder het issue.
function maakResultaat(uitkomsten) {
  const weg = uitkomsten.filter((u) => u.status === "verwijderd");
  const niet = uitkomsten.length - weg.length;
  const regels = [
    `### Bronnen verwijderen: ${weg.length} verwijderd${niet ? `, ${niet} niet` : ""}`,
    "",
    "| | Bron | Uitkomst |",
    "|---|---|---|",
  ];
  for (const u of uitkomsten) {
    const tekst = u.status === "verwijderd" ? `Verwijderd: ${u.wijzigingen.join(", ")}.` : u.reden;
    regels.push(`| ${STATUS_ICOON[u.status] || "?"} ${cel(u.status)} | \`${cel(u.id)}\` | ${cel(tekst)} |`);
  }
  if (weg.length) {
    regels.push(
      "",
      "De oude berichten van deze bronnen blijven in `data/` staan; ze krijgen de standaardinstellingen (zonder tag, alleen kop en link).",
      "Een vergissing? Voeg de bron opnieuw toe met het formulier \"Bron toevoegen\", of draai de commit \"Bron verwijderd\" terug (git revert)."
    );
  }
  return regels.join("\n");
}

function main() {
  const env = process.env;
  const { ids, fouten } = leesInvoer(env);
  const uitkomsten = [];
  for (const f of fouten) uitkomsten.push({ id: "(invoer)", status: "mislukt", reden: f, wijzigingen: [] });
  uitkomsten.push(...verwijderBronnen(ids));

  for (const u of uitkomsten) console.log(`${STATUS_ICOON[u.status] || "?"} ${u.id}: ${u.status}${u.status === "verwijderd" ? ` - ${u.wijzigingen.join(", ")}` : ` - ${u.reden}`}`);

  const markdown = maakResultaat(uitkomsten);
  try {
    require("./bron-ontdekking").schrijfStapSamenvatting(markdown);
  } catch {
    /* de samenvatting is een extraatje */
  }
  if (env.RESULTAAT_BESTAND) fs.writeFileSync(env.RESULTAAT_BESTAND, `${markdown}\n`, "utf-8");

  const klaar = uitkomsten.some((u) => u.status === "verwijderd");
  const allesGoed = uitkomsten.length > 0 && uitkomsten.every((u) => u.status === "verwijderd");
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `alles_gelukt=${allesGoed}\ngeslaagd=${klaar}\nbronnen=${uitkomsten.filter((u) => u.status === "verwijderd").map((u) => u.id).join(",")}\n`, "utf-8");
  if (klaar) process.exit(0);
  console.error("\n✗ Er is geen enkele bron verwijderd. Zie de uitkomst per bron hierboven.");
  process.exit(1);
}

if (require.main === module) {
  try {
    main();
  } catch (fout) {
    console.error(`\n✗ Onverwachte fout: ${fout.stack || fout.message}`);
    if (process.env.RESULTAAT_BESTAND) fs.writeFileSync(process.env.RESULTAAT_BESTAND, `### ✗ Onverwachte fout\n\n\`\`\`\n${fout.message}\n\`\`\`\n`, "utf-8");
    process.exit(1);
  }
}

module.exports = { verwijderBron, verwijderBronnen, leesInvoer, maakResultaat };
