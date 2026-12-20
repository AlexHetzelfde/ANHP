// melding.js
//
// Meldt wat de bronstatus (bronstatus.json) laat zien, na elke run:
//  1. een samenvatting in GitHub (de Actions-pagina van de run);
//  2. één GitHub-issue per kapotte bron, "Bron kapot: <id>" (dezelfde titel als herstel-bronnen.js,
//     dus er ontstaan geen dubbele issues). Het issue sluit vanzelf als de bron weer werkt of is
//     verwijderd;
//  3. bij een bron waarvan de pagina waarschijnlijk is veranderd (opgehaald, maar leeg): de workflow
//     "Bron herstellen" starten, hooguit één per dag. Die zet een voorstel (pull request) klaar,
//     of maakt zelf een issue als er niets werkends te vinden is.
//
// De beslissingen zitten in bepaalActies() (zonder netwerk, dus te testen). Draaien als losse stap:
//   node bronstatus/melding.js            (in kern/; HERSTEL_DROOG=true of --droog: alleen tonen)
// De stap in nh-anp-run.yml draait ná het committen van de data en mag falen zonder de run te stoppen.

const { duiding } = require("./classificeer");

const TITEL_VOORVOEGSEL = "Bron kapot: ";
const issueTitel = (id) => `${TITEL_VOORVOEGSEL}${id}`;
const idUitTitel = (titel) => (String(titel).startsWith(TITEL_VOORVOEGSEL) ? String(titel).slice(TITEL_VOORVOEGSEL.length).trim() : null);

const HERSTEL_UUR_UTC = 5; // de uren waarin een herstelpoging wordt gestart: dagelijks, rond 06:00-07:00 NL-tijd
const AUTOMATISCH_HERSTEL = new Set(["leeg", "geblokkeerd"]); // bij deze redenen start de melding zelf een herstelpoging
const HERSTEL_START_MAX = 1; // hoeveel herstelpogingen per keer (de AI-quota zijn beperkt)

const NL = { timeZone: "Europe/Amsterdam", dateStyle: "short", timeStyle: "short" };
const tijdTekst = (iso) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString("nl-NL", NL) : "onbekend");
const STATUS_TEKST = { stuk: "stuk", letop: "let op", gezond: "gezond", onbekend: "onbekend" };

function wattNu(b) {
  const regels = [duiding(b.reden || { categorie: "onbekend" }, { kan: b.kan, status: b.status }).actie];
  if (b.kan && b.kan.verwijderen) regels.push("Bestaat de bron niet meer? Verwijder hem met het formulier *Bron verwijderen* (Issues, New issue).");
  return regels;
}

function maakIssueTekst(b, { runLink } = {}) {
  const r = b.reden || {};
  const regels = [`De bron \`${b.id}\` (${b.naam}) werkt niet meer goed.`, "", `**Reden:** ${r.tekst || "onbekend"}`];
  if (r.oorzaak) regels.push(`**Waarschijnlijke oorzaak:** ${r.oorzaak}`);
  if (r.nu) regels.push(`**Wat er nu terugkomt:** ${r.nu}`);
  if (r.hint && r.hint.bericht) regels.push(`**Laatst bekende foutmelding** (${tijdTekst(r.hint.tijd)}): ${r.hint.bericht}`);
  if (r.categorie === "vaste-blokkade" && r.blokkade) {
    const bl = r.blokkade;
    regels.push(
      "",
      "**Bewuste blokkade, geen storing.**",
      `- Soort: ${[bl.leverancier, bl.soort].filter(Boolean).join(" ")}`,
      `- Zekerheid: ${bl.zekerheid || "onbekend"}`,
      `- Aanhoudend: ${bl.aanhoudend ? "ja, gaat niet vanzelf over" : "nog niet zeker (te kort of te weinig runs achter elkaar)"}`,
      `- Geblokkeerd sinds ${tijdTekst(bl.sinds)}, ${bl.opeenvolgend || 1} run(s) achter elkaar`,
      ...(bl.bewijs ? [`- Bewijs: ${bl.bewijs}`] : []),
      ...(bl.routes ? [`- Geprobeerde routes: ${bl.routes.join(", ")}`] : [])
    );
  }
  regels.push(
    "",
    `- Status: ${STATUS_TEKST[b.status] || b.status}, sinds ${tijdTekst(b.sinds)}`,
    `- Laatst goed opgehaald: ${tijdTekst(b.laatsteSucces)}`,
    `- Laatste poging: ${tijdTekst(b.laatsteScrape)}`,
    `- Achter elkaar: ${b.opeenvolgendFout} fout(en), ${b.opeenvolgendLeeg} keer leeg`
  );
  if (b.meldtLijst) {
    regels.push(
      `- Lijst voor het laatst gelezen: ${tijdTekst(b.laatsteLijstGelezen)}; bij de laatste poging ${b.gezien || 0} rij(en) gezien; ${b.opeenvolgendZonderLijst || 0} keer achter elkaar geen enkele rij`
    );
  }
  if (b.url) regels.push(`- Bron: ${b.url}`);
  if (b.laatsteBericht && b.laatsteBericht.kop) {
    regels.push("", `**Laatste goede bericht:** ${b.laatsteBericht.url ? `[${b.laatsteBericht.kop}](${b.laatsteBericht.url})` : b.laatsteBericht.kop} (${tijdTekst(b.laatsteBericht.tijd)}). Staat de bron zelf wel nieuwer nieuws? Dan ziet onze scraper het niet meer.`);
  }
  regels.push("", "**Wat nu?**", ...wattNu(b).map((x) => `- ${x}`));
  if (runLink) regels.push("", `Gemaakt door [deze run](${runLink}).`);
  return regels.join("\n");
}

// view: bronstatus.json. openIssues: [{ number, title }] ("Bron kapot: …" en eventueel andere).
// bestaandeIds: alle bron-id's die nu in de bronbestanden staan. openHerstelPrs: Set van bron-id's met
// een open pull request herstel/<id>. uur: het uur (UTC) van nu.
function bepaalActies({ view, openIssues = [], bestaandeIds, openHerstelPrs = new Set(), uur = new Date().getUTCHours(), runLink = null }) {
  const bronnen = (view && view.bronnen) || {};
  const bestaand = bestaandeIds ? new Set(bestaandeIds) : null;
  const kapotteIssues = new Map(); // bron-id -> issue
  for (const i of openIssues) {
    const id = idUitTitel(i.title);
    if (id && !kapotteIssues.has(id)) kapotteIssues.set(id, i);
  }

  const sluiten = [];
  for (const [id, issue] of kapotteIssues) {
    if (bestaand && !bestaand.has(id)) sluiten.push({ nummer: issue.number, id, reden: "De bron staat niet meer in de bronbestanden (verwijderd)." });
    else if (bronnen[id] && bronnen[id].status === "gezond") sluiten.push({ nummer: issue.number, id, reden: "De bron levert weer berichten op." });
  }

  const aanmaken = [];
  const herstel = [];
  for (const b of Object.values(bronnen)) {
    if (b.status !== "stuk") continue;
    if (kapotteIssues.has(b.id) || openHerstelPrs.has(b.id)) continue; // er is al een melding of voorstel
    // "leeg": de opbouw van de pagina is veranderd. "geblokkeerd": de ontdekking probeert nu ook andere routes (de feed, andere
    // koppen, zo nodig de relay), dus een nieuwe poging kan wel slagen. Lukt het niet, dan maakt de herstel-workflow zelf het issue.
    const herstelbaar = Boolean(b.kan && b.kan.herstellen) && b.reden && AUTOMATISCH_HERSTEL.has(b.reden.categorie);
    if (herstelbaar) {
      // Eerst laten herstellen; die workflow maakt zelf een issue als dat niet lukt.
      if (uur === HERSTEL_UUR_UTC && herstel.length < HERSTEL_START_MAX) herstel.push(b.id);
      continue;
    }
    aanmaken.push({ id: b.id, titel: issueTitel(b.id), body: maakIssueTekst(b, { runLink }) });
  }
  return { aanmaken, sluiten, herstel };
}

function maakSamenvatting(view) {
  const s = (view && view.samenvatting) || {};
  const lijst = Object.values((view && view.bronnen) || {}).filter((b) => b.status === "stuk" || b.status === "letop");
  const regels = [
    "## Bronstatus",
    "",
    `${s.gezond || 0} gezond, ${s.letOp || 0} let op, ${s.stuk || 0} stuk (van ${s.totaal || 0} bronnen).`,
  ];
  if (lijst.length) {
    lijst.sort((a, b) => (a.status === b.status ? a.id.localeCompare(b.id) : a.status === "stuk" ? -1 : 1));
    regels.push("", "| Bron | Status | Reden | Sinds | Laatste goede bericht |", "| --- | --- | --- | --- | --- |");
    const cel = (t) => String(t == null ? "" : t).replace(/\|/g, "/").replace(/\s+/g, " ");
    for (const b of lijst) {
      const bericht = b.laatsteBericht && b.laatsteBericht.kop ? `${cel(b.laatsteBericht.kop)} (${tijdTekst(b.laatsteBericht.tijd)})` : "geen bekend";
      regels.push(`| \`${b.id}\` | ${STATUS_TEKST[b.status]} | ${cel(b.reden && b.reden.tekst)} | ${tijdTekst(b.sinds)} | ${bericht} |`);
    }
  } else {
    regels.push("", "Alle bronnen doen het.");
  }
  return regels.join("\n");
}

// ---------------------------------------------------------------------------
// Uitvoeren (alleen als losse stap; niet bij het laden in tests)
// ---------------------------------------------------------------------------

function uitvoeren() {
  const { execFileSync } = require("child_process");
  const fs = require("fs");
  const path = require("path");
  const gemeenten = require("../basis/gemeenten");
  const droog = process.env.HERSTEL_DROOG === "true" || process.argv.includes("--droog");
  const root = path.join(__dirname, "..", "..");
  const gh = (...args) => execFileSync("gh", args, { cwd: root, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const proberen = (wat, f) => {
    try {
      return f();
    } catch (fout) {
      console.warn(`${wat} mislukt: ${String(fout.stderr || fout.message).trim().split("\n")[0]}`);
      return null;
    }
  };

  const pad = path.join(gemeenten.dataMap(), "bronstatus.json");
  if (!fs.existsSync(pad)) return console.log("Geen bronstatus.json: niets te melden.");
  const view = JSON.parse(fs.readFileSync(pad, "utf-8"));

  const samenvatting = maakSamenvatting(view);
  console.log(samenvatting);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${samenvatting}\n`);

  const bestaandeIds = gemeenten.alleBronnen().map((x) => x.bron.id);
  const runLink = process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null;

  let openIssues = [];
  let openHerstelPrs = new Set();
  if (!droog || process.env.GH_TOKEN) {
    openIssues = proberen("Issues ophalen", () => JSON.parse(gh("issue", "list", "--state", "open", "--search", `"${TITEL_VOORVOEGSEL.trim()}" in:title`, "--limit", "100", "--json", "number,title"))) || [];
    const prs = proberen("Pull requests ophalen", () => JSON.parse(gh("pr", "list", "--state", "open", "--limit", "100", "--json", "headRefName")));
    openHerstelPrs = new Set((prs || []).filter((p) => String(p.headRefName).startsWith("herstel/")).map((p) => String(p.headRefName).slice("herstel/".length)));
  }
  const { aanmaken, sluiten, herstel } = bepaalActies({ view, openIssues, bestaandeIds, openHerstelPrs, runLink });

  for (const a of aanmaken) {
    console.log(`Issue aanmaken: ${a.titel}`);
    if (droog) continue;
    const tmp = path.join(require("os").tmpdir(), `bronstatus-${a.id}.md`);
    fs.writeFileSync(tmp, a.body, "utf-8");
    proberen(`Issue ${a.titel}`, () => gh("issue", "create", "--title", a.titel, "--body-file", tmp));
  }
  for (const s of sluiten) {
    console.log(`Issue #${s.nummer} sluiten (${s.id}): ${s.reden}`);
    if (droog) continue;
    proberen(`Issue #${s.nummer} sluiten`, () => gh("issue", "close", String(s.nummer), "--comment", s.reden));
  }
  for (const id of herstel) {
    console.log(`Herstel starten: ${id}`);
    if (droog) continue;
    proberen(`Herstel ${id} starten`, () => gh("workflow", "run", "bron-herstellen.yml", "-f", `bron_id=${id}`));
  }
  if (!aanmaken.length && !sluiten.length && !herstel.length) console.log("Geen meldingen nodig.");
}

module.exports = { bepaalActies, maakSamenvatting, maakIssueTekst, issueTitel, idUitTitel, TITEL_VOORVOEGSEL, HERSTEL_UUR_UTC };

if (require.main === module) {
  try {
    uitvoeren();
  } catch (fout) {
    console.warn(`Bronstatus melden mislukt: ${fout.message}`);
  }
}
