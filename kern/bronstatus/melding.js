// melding.js
//
// Meldt wat de bronstatus (bronstatus.json) laat zien, na elke run:
//  1. een samenvatting in GitHub (de Actions-pagina van de run);
//  2. één GitHub-issue per kapotte bron, "Bron kapot: <id>" (dezelfde titel als herstel-bronnen.js,
//     dus er ontstaan geen dubbele issues). Het issue sluit vanzelf als de bron weer werkt of is
//     verwijderd;
//  3. bij een bron waarvan de pagina waarschijnlijk is veranderd (opgehaald, maar leeg): de workflow
//     "Bron herstellen" starten op het bestaande dagelijkse quota-venster. Een herkenbare Cloudflare-blokkade
//     start direct een herstelpoging; alleen een JavaScriptuitdaging activeert daarin de Firefox-fallback.
//     De workflow zet een voorstel (pull request) klaar, of maakt een issue als niets aantoonbaar werkt.
//
// De beslissingen zitten in bepaalActies() (zonder netwerk, dus te testen). Draaien als losse stap:
//   node bronstatus/melding.js            (in kern/; HERSTEL_DROOG=true of --droog: alleen tonen)
// De stap in nh-anp-run.yml draait ná het committen van de data en mag falen zonder de run te stoppen.

const { magOpnieuw, massaleUitval } = require("./herstelbeleid");
const { duiding } = require("./classificeer");

const TITEL_VOORVOEGSEL = "Bron kapot: ";
const issueTitel = (id) => `${TITEL_VOORVOEGSEL}${id}`;
const idUitTitel = (titel) => (String(titel).startsWith(TITEL_VOORVOEGSEL) ? String(titel).slice(TITEL_VOORVOEGSEL.length).trim() : null);

const HERSTEL_UUR_UTC = 5; // gewone herstelpogingen: dagelijks rond 06:00-07:00 NL-tijd
const AUTOMATISCH_HERSTEL = new Set(["leeg", "geblokkeerd"]); // gewone herstelredenen
const HERSTEL_START_MAX = 1; // maximaal één herstelworkflow per gemeentemelding (AI-quota)

// Een verse Cloudflare-blokkade wordt direct opnieuw onderzocht. Een aanhoudende blokkade
// (minstens drie runs én 24 uur) blijft bij het bestaande issue-advies; alleen een
// JavaScriptuitdaging activeert in hulpmiddelen.js de Firefox-fallback.
const CLOUDFLARE_HERSTEL_TYPES = new Set(["cloudflare-uitdaging", "cloudflare-regel"]);
function isCloudflareHerstelKandidaat(bron) {
  const reden = bron && bron.reden;
  const blokkade = reden && reden.blokkade;
  return Boolean(
    bron &&
      bron.kan &&
      bron.kan.herstellen &&
      reden &&
      reden.categorie === "vaste-blokkade" &&
      blokkade &&
      blokkade.leverancier === "Cloudflare" &&
      CLOUDFLARE_HERSTEL_TYPES.has(blokkade.soort) &&
      !blokkade.aanhoudend
  );
}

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
function kandidatenOpnieuw(view, nu = Date.now()) {
  const bronnen = view?.bronnen || {};
  if (massaleUitval(bronnen)) return new Set();
  return new Set(Object.values(bronnen).filter(b => magOpnieuw(b, nu)).map(b => b.id));
}

function bepaalActies({ view, opnieuw = kandidatenOpnieuw(view), recent = new Set(), openIssues = [], bestaandeIds, openHerstelPrs = new Set(), uur = new Date().getUTCHours(), runLink = null }) {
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
  const herstelKandidaten = [];
  for (const b of Object.values(bronnen)) {
    const cloudflareBlokkade = isCloudflareHerstelKandidaat(b);
    // Cloudflare wordt al bij de eerste mislukte run opnieuw onderzocht (status "letop").
    // Andere herstelredenen blijven bij de bestaande drempels en het vaste quota-venster.
    if (b.status !== "stuk" && !(cloudflareBlokkade && b.status === "letop")) continue;
    if (openHerstelPrs.has(b.id) || (bestaand && !bestaand.has(b.id))) continue;
    // Een melding is nog geen oplossing. Bij langdurige uitval mag de bron ook
    // buiten het ochtenduur opnieuw worden opgebouwd, maximaal eens per 24 uur.
    if (opnieuw.has(b.id)) {
      if (!recent.has(b.id)) herstelKandidaten.push({ id: b.id, prioriteit: 0, sinds: b.sinds });
      continue;
    }
    if (kapotteIssues.has(b.id)) continue;

    const gewoonHerstelbaar = Boolean(b.kan && b.kan.herstellen) && b.reden && AUTOMATISCH_HERSTEL.has(b.reden.categorie);
    if (cloudflareBlokkade) {
      const soort = b.reden.blokkade.soort;
      herstelKandidaten.push({ id: b.id, prioriteit: soort === "cloudflare-uitdaging" ? 2 : 1 });
      continue;
    }
    if (gewoonHerstelbaar) {
      if (uur === HERSTEL_UUR_UTC) herstelKandidaten.push({ id: b.id, prioriteit: 0 });
      continue;
    }
    aanmaken.push({ id: b.id, titel: issueTitel(b.id), body: maakIssueTekst(b, { runLink }) });
  }

  // JavaScriptuitdagingen krijgen voorrang omdat alleen die de Firefox-fallback kunnen gebruiken;
  // andere Cloudflare-regels worden daarnaast via feeds/relay opnieuw onderzocht.
  herstelKandidaten.sort((a, b) => b.prioriteit - a.prioriteit || (a.sinds || "").localeCompare(b.sinds || ""));
  const herstel = herstelKandidaten.slice(0, HERSTEL_START_MAX).map((b) => b.id);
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
  const opnieuw = kandidatenOpnieuw(view);
  const recent = new Set();
  if (opnieuw.size && (!droog || process.env.GH_TOKEN)) {
    const vanaf = new Date(Date.now() - 86400000).toISOString();
    const runs = proberen("Recente herstelpogingen ophalen", () => JSON.parse(gh("run", "list",
      "--workflow", "bron-herstellen.yml", "--created", ">=" + vanaf, "--limit", "100", "--json", "displayTitle")));
    for (const id of opnieuw) {
      // Geen extra pogingen als we het quotum niet kunnen controleren.
      if (!runs || runs.length >= 100 || runs.some(r => r.displayTitle === `Bron herstellen · ${id} · automatisch`)) recent.add(id);
    }
  }
  const { aanmaken, sluiten, herstel } = bepaalActies({ view, opnieuw, recent, openIssues, bestaandeIds, openHerstelPrs, runLink });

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
    const modus = opnieuw.has(id) ? "automatisch" : "standaard";
    console.log(`Herstel starten: ${id} (${modus})`);
    if (droog) continue;
    proberen(`Herstel ${id} starten`, () =>
      gh("workflow", "run", "bron-herstellen.yml", "-f", `bron_id=${id}`, "-f", `gemeente=${gemeenten.STANDAARD_GEMEENTE}`, "-f", `modus=${modus}`)
    );
  }
  if (!aanmaken.length && !sluiten.length && !herstel.length) console.log("Geen meldingen nodig.");
}

module.exports = { kandidatenOpnieuw, bepaalActies, maakSamenvatting, maakIssueTekst, issueTitel, idUitTitel, TITEL_VOORVOEGSEL, HERSTEL_UUR_UTC };

if (require.main === module) {
  try {
    uitvoeren();
  } catch (fout) {
    console.warn(`Bronstatus melden mislukt: ${fout.message}`);
  }
}
