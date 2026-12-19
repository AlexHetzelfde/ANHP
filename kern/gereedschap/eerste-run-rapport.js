// gereedschap/eerste-run-rapport.js
//
// "Bron toevoegen" bewijst een bron op het moment van toevoegen. De echte test is de eerste uurlijkse run daarna: levert
// de bron dan ook berichten op, met datums, tekst en schone titels? Dit script kijkt daar achteraf naar en zet een kort
// rapport onder het issue waarmee de bron is toegevoegd, zodat niemand de run hoeft na te lopen.
//
// Hoe het werkt:
//  - "Bron toevoegen" legt bij elke nieuwe bron vast uit welk issue hij komt (bron.eersteRun = { issue, sinds }).
//  - Na elke uurlijkse run (stap in nh-anp-run.yml) zoekt dit script de bronnen met zo'n markering van de afgelopen dagen,
//    kijkt in de gegevens van de run of de bron al is opgehaald, en maakt dan het rapport.
//  - Een rapport wordt maar één keer geplaatst: de reactie bevat een vaste markering, en het script kijkt eerst of die al
//    onder het issue staat. Er is dus geen bestand met "al gemeld" dat gecommit moet worden.
//
// Een fout hier mag de run nooit rood maken: de stap in de workflow staat op continue-on-error, en het script zelf slaat
// elke bron die niet lukt over.

const fs = require("fs");
const path = require("path");
const os = require("os");

const MAX_DAGEN = 14; // daarna wordt een bron niet meer gevolgd
const markering = (bronId) => `<!-- nhanp-eerste-run:${bronId} -->`;
const ONZICHTBAAR = /[\u00AD\u200B\u200C\u200D\u2060\uFEFF]/;

function leesJson(pad) {
  try {
    return JSON.parse(fs.readFileSync(pad, "utf-8"));
  } catch {
    return null;
  }
}

/** Zoekt in de datamappen waar de run de gegevens van deze bron bewaarde. */
function vindBronGegevens(dataRoot, bronId) {
  if (!fs.existsSync(dataRoot)) return null;
  for (const map of fs.readdirSync(dataRoot)) {
    const dir = path.join(dataRoot, map);
    if (!fs.statSync(dir).isDirectory()) continue;
    const status = leesJson(path.join(dir, "status.json"));
    const lopend = status && status.bronnen && status.bronnen[bronId];
    if (!lopend || !lopend.laatsteScrape) continue;
    const bronstatus = leesJson(path.join(dir, "bronstatus.json"));
    const berichten = leesJson(path.join(dir, "berichten.json"));
    const lijst = berichten && Array.isArray(berichten.berichten) ? berichten.berichten : Array.isArray(berichten) ? berichten : [];
    return {
      map,
      lopend,
      bronstatus: bronstatus && bronstatus.bronnen ? bronstatus.bronnen[bronId] || null : null,
      berichten: lijst.filter((b) => b && b.bronId === bronId),
    };
  }
  return null;
}

const STATUS_TEKST = { gezond: "✓ gezond", letOp: "⚠️ let op", stuk: "✗ stuk" };

/** Maakt het rapport (markdown) uit de gegevens van de run. */
function bouwRapport({ bronId, naam, gegevens }) {
  const { lopend, bronstatus, berichten } = gegevens;
  const status = bronstatus ? bronstatus.status : null;
  const gevonden = typeof lopend.gevonden === "number" ? lopend.gevonden : null;
  const metTijd = berichten.filter((b) => b.heeftTijd).length;
  const metTekst = berichten.filter((b) => (b.woorden || 0) >= 40).length;
  const metOnzichtbaar = berichten.filter((b) => ONZICHTBAAR.test(String(b.kop || ""))).length;
  const nieuwste = lopend.laatsteBericht;

  const regels = [
    markering(bronId),
    `### Eerste run van \`${bronId}\`${naam ? ` (${naam})` : ""}`,
    "",
    "De nieuwsdienst heeft deze bron nu voor het eerst opgehaald. Wat dat opleverde:",
    "",
    "| Meting | Uitkomst |",
    "|---|---|",
    `| Status | ${STATUS_TEKST[status] || "onbekend"}${bronstatus && bronstatus.reden ? ` — ${bronstatus.reden.tekst}` : ""} |`,
    `| Gevonden op de lijst | ${gevonden === null ? "onbekend" : gevonden} |`,
    `| In de nieuwsdienst (binnen het leeftijdsvenster) | ${berichten.length} |`,
  ];
  if (berichten.length > 0) {
    regels.push(
      `| Met datum | ${metTijd} van ${berichten.length} |`,
      `| Met tekst (minstens 40 woorden) | ${metTekst} van ${berichten.length} |`,
      `| Titels met onzichtbare tekens | ${metOnzichtbaar} |`
    );
  }
  if (nieuwste && nieuwste.kop) regels.push(`| Nieuwste bericht dat de bron ooit leverde | ${String(nieuwste.kop).replace(/\|/g, "/")} (${String(nieuwste.tijd || "").slice(0, 10)}) |`);
  if (lopend.laatsteFout && lopend.laatsteFout.bericht) regels.push(`| Laatste fout | ${String(lopend.laatsteFout.bericht).replace(/\|/g, "/")} |`);

  regels.push("");
  if (status === "stuk" || (lopend.opeenvolgendFout || 0) > 0) {
    const actie = bronstatus && bronstatus.reden && bronstatus.reden.actie ? ` ${bronstatus.reden.actie}` : "";
    regels.push(`**Oordeel:** ✗ de bron levert nu niets op.${actie}`);
  } else if (gevonden && berichten.length === 0) {
    regels.push("**Oordeel:** de bron werkt, maar nu valt er niets binnen het leeftijdsvenster. Bij een rustige bron is dat normaal; de eerstvolgende runs laten zien of er nieuwe berichten bijkomen.");
  } else if (berichten.length > 0) {
    const zwak = [];
    if (metTijd < berichten.length) zwak.push(`${berichten.length - metTijd} bericht(en) zonder datum`);
    if (metOnzichtbaar > 0) zwak.push(`${metOnzichtbaar} titel(s) met onzichtbare tekens`);
    regels.push(zwak.length ? `**Oordeel:** ⚠️ de bron levert berichten, met aandachtspunten: ${zwak.join("; ")}.` : "**Oordeel:** ✓ de bron levert berichten met datum en schone titels.");
  } else {
    regels.push("**Oordeel:** de run kon nog niets over deze bron zeggen.");
  }
  return regels.join("\n");
}

/** Welke bronnen met een eerste-run-markering zijn nog te melden? */
function teMelden(records, { nu = new Date() } = {}) {
  const uit = [];
  for (const { record } of records) {
    const s = record && record.scraper;
    const er = s && s.eersteRun;
    if (!er || !Number.isInteger(er.issue)) continue;
    const sinds = Date.parse(er.sinds);
    if (Number.isFinite(sinds) && (nu - sinds) / 86400000 > MAX_DAGEN) continue;
    uit.push({ bronId: record.id, naam: s.naam || record.id, issue: er.issue, sinds: er.sinds });
  }
  return uit;
}

/**
 * Doet het werk. `gh(...args)` voert een gh-opdracht uit en geeft de uitvoer terug; die wordt ingespoten zodat de tests
 * niets echt aanroepen.
 */
function maakRapporten({ records, dataRoot, gh, schrijfTijdelijk, log = console, nu = new Date() }) {
  const gedaan = [];
  for (const kandidaat of teMelden(records, { nu })) {
    try {
      const gegevens = vindBronGegevens(dataRoot, kandidaat.bronId);
      if (!gegevens) continue; // nog niet opgehaald
      if (Date.parse(gegevens.lopend.laatsteScrape) < Date.parse(`${kandidaat.sinds}T00:00:00Z`)) continue;
      const bestaand = gh("issue", "view", String(kandidaat.issue), "--json", "comments", "--jq", ".comments[].body");
      if (String(bestaand).includes(markering(kandidaat.bronId))) continue;
      const tekst = bouwRapport({ bronId: kandidaat.bronId, naam: kandidaat.naam, gegevens });
      const bestand = schrijfTijdelijk(tekst);
      gh("issue", "comment", String(kandidaat.issue), "--body-file", bestand);
      log.log(`Eerste-run-rapport geplaatst onder issue #${kandidaat.issue} voor ${kandidaat.bronId}.`);
      gedaan.push(kandidaat.bronId);
    } catch (fout) {
      log.warn(`Rapport voor ${kandidaat.bronId} mislukt: ${String((fout && (fout.stderr || fout.message)) || fout).trim().split("\n")[0]}`);
    }
  }
  return gedaan;
}

function uitvoeren() {
  const { execFileSync } = require("child_process");
  const gemeenten = require("../basis/gemeenten");
  const root = path.join(__dirname, "..", "..");
  const gh = (...args) => execFileSync("gh", args, { cwd: root, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const schrijfTijdelijk = (tekst) => {
    const bestand = path.join(os.tmpdir(), `eerste-run-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
    fs.writeFileSync(bestand, `${tekst}\n`, "utf-8");
    return bestand;
  };
  maakRapporten({ records: gemeenten.alleRecords(), dataRoot: path.join(root, "data"), gh, schrijfTijdelijk });
}

if (require.main === module) {
  try {
    uitvoeren();
  } catch (fout) {
    console.warn(`Eerste-run-rapport overgeslagen: ${fout.message}`);
  }
}

module.exports = { MAX_DAGEN, markering, vindBronGegevens, bouwRapport, teMelden, maakRapporten };
