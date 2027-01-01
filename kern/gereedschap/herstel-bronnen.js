// herstel-bronnen.js
//
// Zelfherstel voor bronnen die niets meer opleveren of door een bekende blokkade niet bereikbaar zijn.
//
// De tellers komen uit data/<gemeente>/status.json; de reden (waaronder het exacte type Cloudflare-blokkade)
// komt uit data/<gemeente>/bronstatus.json. De workflow krijgt dezelfde gemeente mee als de run die de melding deed,
// zodat bronnen in andere gemeenten en in _regio niet stilzwijgend op de standaardgemeente terugvallen.
// De Firefox-fallback wordt alleen gebruikt bij een Cloudflare-JavaScriptuitdaging; een andere blokkade moet een
// andere, aantoonbaar werkende route opleveren. Een onbewezen fallback mag de bestaande scraper niet vervangen.
//
// Sinds de "tijdzone-en-logica"-ronde (2026-10-17):
//  - Rustige bronnen (rustig: true) worden niet meer getriggerd op "venster".
//    Dat is verwacht gedrag (een rustige bron publiceert nu eenmaal weinig),
//    en leidde tot een groeiende backlog aan open issues. Rustige bronnen
//    worden alleen nog op "leeg" gecontroleerd (de scraper vindt niets meer).

const { isDeepStrictEqual } = require("node:util");
const { schoon } = require("../basis/bronrecord");
const { execFileSync } = require("child_process");
const fs = require("fs/promises");
const path = require("path");
const os = require("os");
const { magOpnieuw, massaleUitval } = require("../bronstatus/herstelbeleid");
const { opnieuwToevoegen } = require("./opnieuw-toevoegen");
const bronnen = require("../basis/gemeenten").gewoneBronnen();
const { ontdekBron, maakRapport, schrijfStapSamenvatting } = require("./bron-ontdekking");
const { schrijfBron, bronNaarTekst } = require("./bronnen-schrijver");
const { voorbeeldRegels, testBron, registreerbaarDomein } = require("./bron-poort");
const { MAX_LEEFTIJD_DAGEN } = require("../basis/hulpmiddelen");

const MIN_DAGEN = Number(process.env.HERSTEL_MIN_DAGEN || 2);
const MIN_DAGEN_RUSTIG = Number(process.env.HERSTEL_MIN_DAGEN_RUSTIG || 14);
const MAX_PER_RUN = Number(process.env.HERSTEL_MAX_PER_RUN || 3);
const DROOG = process.env.HERSTEL_DROOG === "true";
const DATA_MAP = require("../basis/gemeenten").dataMap();
const STATUS_PAD = path.join(DATA_MAP, "status.json");
const BRONSTATUS_PAD = path.join(DATA_MAP, "bronstatus.json");
const NIET_HERSTELBAAR = new Set(["ibabs"]);
const GELIJKE_BEWEZEN_METHODE_VOLDOET = new Set(["leeg", "cloudflare-uitdaging", "cloudflare-regel", "handmatig"]);
const REPO_ROOT = path.join(__dirname, "..", "..");

function git(...args) {
  return execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function gh(...args) {
  return execFileSync("gh", args, { cwd: REPO_ROOT, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function leesGezondheid() {
  try {
    const [status, bronstatus] = await Promise.all([
      fs.readFile(STATUS_PAD, "utf-8").then(JSON.parse),
      fs.readFile(BRONSTATUS_PAD, "utf-8").then(JSON.parse).catch(() => ({})),
    ]);
    const duidingen = (bronstatus && bronstatus.bronnen) || {};
    const uit = {};
    for (const [id, b] of Object.entries((status && status.bronnen) || {})) {
      uit[id] = {
        ...(duidingen[id]?.laatsteScrape === b.laatsteScrape ? duidingen[id] : {}),
        laatsteScrape: b.laatsteScrape,
        laatsteSucces: b.laatsteSucces || duidingen[id]?.laatsteSucces,
        gevonden: b.gevonden || 0,
        // Tel ontbrekende lijsten vanaf de eerste mislukte lezing, ook na een lange rustige periode.
        opeenvolgendGeenBerichten: b.meldtLijst && Number.isSafeInteger(b.opeenvolgendZonderLijst)
          ? b.opeenvolgendZonderLijst : b.opeenvolgendLeeg || 0,
        uitkomst: b.diagnostiek?.uitkomst,
        opeenvolgendFout: b.opeenvolgendFout || 0,
        reden: duidingen[id] && duidingen[id].reden ? duidingen[id].reden : null,
      };
    }
    return uit;
  } catch {
    return {};
  }
}

function aantalLeeg(gezondheid, id) {
  const b = gezondheid[id];
  if (!b) return 0;
  if (!b.opeenvolgendFout && (["feed-leeg", "weekrooster", "lijst-gefilterd", "lijst-bevestigd-leeg",
      "lijst-gelezen-geen-nieuwe-links", "lijst-gelezen-geen-resultaten"].includes(b.uitkomst) ||
      (!b.uitkomst && ["feed-leeg", "weekrooster"].includes(b.reden?.categorie)))) return 0;
  return b.opeenvolgendGeenBerichten || 0;
}
const aantalGeenVenster = (gezondheid, id) => (gezondheid[id] && gezondheid[id].opeenvolgendGeenBinnenVenster) || 0;

function aanleidingVoor(gezondheid, bron) {
  const laatste = gezondheid[bron.id];
  const blokkade = laatste && laatste.reden && laatste.reden.blokkade;
  // De nieuwsdienst blijft meten. Een controlescherm zegt niets over de
  // bruikbaarheid van de opgeslagen selectors of het adres van de feed.
  if (laatste?.reden?.categorie === "wachtpagina" || blokkade?.soort === "anubis-uitdaging") return null;
  if (
    laatste &&
    laatste.reden &&
    laatste.reden.categorie === "vaste-blokkade" &&
    blokkade &&
    blokkade.leverancier === "Cloudflare" &&
    ["cloudflare-uitdaging", "cloudflare-regel"].includes(blokkade.soort) &&
    !blokkade.aanhoudend
  ) {
    return { soort: blokkade.soort, aantal: Math.max(1, laatste.opeenvolgendFout || laatste.reden.aantal || 1) };
  }

  const leeg = aantalLeeg(gezondheid, bron.id);
  const drempelLeeg = bron.rustig ? MIN_DAGEN_RUSTIG : MIN_DAGEN;
  if (leeg >= drempelLeeg) return { soort: "leeg", aantal: leeg };

  // Agenda-bronnen nooit triggeren op "niets vandaag". Een agenda-scraper
  // die écht niets meer vindt, valt wel onder de "leeg"-trigger hierboven.
  if (bron.soort === "agenda") return null;

  // Rustige bronnen niet triggeren op "venster": dat is verwacht gedrag.
  if (bron.rustig) return null;

  const geenVenster = aantalGeenVenster(gezondheid, bron.id);
  const drempel = MIN_DAGEN;
  if (laatste && laatste.gevonden > 0 && laatste.binnenVenster === 0 && geenVenster >= drempel) return { soort: "venster", aantal: geenVenster };
  return null;
}

function aanleidingTekst(bron, aanleiding, gezondheid) {
  if (aanleiding.soort === "cloudflare-uitdaging") {
    return `een Cloudflare-JavaScriptuitdaging (herkend in ${aanleiding.aantal || 1} run(s))`;
  }
  if (aanleiding.soort === "cloudflare-regel") {
    return `een Cloudflare-regel die het verzoek weigert (herkend in ${aanleiding.aantal || 1} run(s))`;
  }
  if (aanleiding.soort === "opnieuw") return "is in een tijdelijke kopie verwijderd en opnieuw via Bron toevoegen onderzocht";
  if (aanleiding.soort === "handmatig") return "handmatig opnieuw onderzocht";
  if (aanleiding.soort === "venster") {
    const gevonden = (gezondheid[bron.id] && gezondheid[bron.id].gevonden) || 0;
    const venster =
      bron.soort === "agenda"
        ? "agenda-venster"
        : `leeftijdsvenster (maximaal ${MAX_LEEFTIJD_DAGEN} dag(en) oud)`;
    return `leverde de laatste ${aanleiding.aantal} run(s) achter elkaar wel berichten op (${gevonden} in de laatste run), maar geen enkel bericht binnen het ${venster}`;
  }
  return `leverde ${aanleiding.aantal} run(s) achter elkaar geen enkel bericht op`;
}

function kiesDoelen(gezondheid, geforceerd) {
  const aanleidingen = {};
  const zetAanleiding = (b) => {
    aanleidingen[b.id] = aanleidingVoor(gezondheid, b) || { soort: "handmatig", aantal: 0 };
  };

  if (geforceerd && geforceerd !== "alle") {
    const bron = bronnen.find((b) => b.id === geforceerd);
    if (!bron) throw new Error(`Bron "${geforceerd}" staat niet in de bronbestanden van gemeenten/.`);
    zetAanleiding(bron);
    return { doelen: [bron], reden: `handmatig gekozen: ${geforceerd}`, aanleidingen };
  }
  if (geforceerd === "alle") {
    const doelen = bronnen.filter((b) => {
      const aanleiding = aanleidingVoor(gezondheid, b);
      return Boolean(
        (aanleiding && ["cloudflare-uitdaging", "cloudflare-regel"].includes(aanleiding.soort)) ||
        aantalLeeg(gezondheid, b.id) >= 1 ||
        (gezondheid[b.id] && gezondheid[b.id].gevonden > 0 && gezondheid[b.id].binnenVenster === 0 && !b.rustig)
      );
    });
    doelen.forEach((b) => {
      aanleidingen[b.id] =
        aanleidingVoor(gezondheid, b) ||
        (aantalLeeg(gezondheid, b.id) >= 1
          ? { soort: "leeg", aantal: aantalLeeg(gezondheid, b.id) }
          : { soort: "venster", aantal: aantalGeenVenster(gezondheid, b.id) || 1 });
    });
    return {
      doelen,
      reden: "handmatig: alle bronnen die de laatste run leeg waren of niets binnen het venster hadden",
      aanleidingen,
    };
  }

  const vandaagLeeg = bronnen.filter((b) => aantalLeeg(gezondheid, b.id) >= 1);
  if (vandaagLeeg.length > bronnen.length / 2) {
    return {
      doelen: [],
      reden: `${vandaagLeeg.length} van de ${bronnen.length} bronnen waren leeg: waarschijnlijk een netwerkstoring bij ons, niet bij de sites. Niets gedaan.`,
      aanleidingen,
    };
  }
  const kandidaten = bronnen
    .map((b) => ({ bron: b, aanleiding: aanleidingVoor(gezondheid, b) }))
    .filter((x) => x.aanleiding);
  kandidaten.sort((a, b) =>
    a.aanleiding.soort === b.aanleiding.soort
      ? b.aanleiding.aantal - a.aanleiding.aantal
      : a.aanleiding.soort === "leeg"
        ? -1
        : 1
  );
  kandidaten.forEach((x) => (aanleidingen[x.bron.id] = x.aanleiding));
  return {
    doelen: kandidaten.map((x) => x.bron),
    reden: `bronnen die ${MIN_DAGEN} of meer runs achter elkaar leeg waren, of niets binnen het venster opleverden (rustige bronnen: ${MIN_DAGEN_RUSTIG} runs)`,
    aanleidingen,
  };
}

// Nieuwe bronnen bewaren de oorspronkelijke overzichtspagina bij het toevoegen. Oudere bronbestanden hebben
// dit veld nog niet; voor die bronnen blijft de bestaande domein-homepage-terugval gelden.
function ontdekUrlVan(bron) {
  if (!bron || !bron.ontdekUrl || !bron.url) return null;
  try {
    const ontdek = new URL(bron.ontdekUrl);
    if (!["http:", "https:"].includes(ontdek.protocol)) return null;
    if (!registreerbaarDomein(bron.url) || registreerbaarDomein(bron.url) !== registreerbaarDomein(bron.ontdekUrl)) return null;
    return ontdek.toString();
  } catch {
    return null;
  }
}

function zoekUrlVoor(bron) {
  if (require("../basis/overheid").zoekvraag(bron.url)) return bron.url;
  const opgeslagen = ontdekUrlVan(bron);
  if (opgeslagen) return opgeslagen;
  if (bron.type === "rss" || bron.type === "json-api" || bron.type === "wp-rest") {
    try {
      return `${new URL(bron.url).origin}/`;
    } catch {
      return bron.url;
    }
  }
  return bron.url;
}

function runLink() {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_SERVER_URL && GITHUB_REPOSITORY && GITHUB_RUN_ID
    ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
    : null;
}

function prTekst(oud, nieuw, uit, gezondheid, aanleiding) {
  const link = runLink();
  const regels = [
    `De bron \`${oud.id}\` ${aanleidingTekst(oud, aanleiding, gezondheid)}. Er is automatisch opnieuw uitgezocht hoe de bron op te halen is.`,
    "",
    "**Was:**",
    "```js",
    bronNaarTekst(oud),
    "```",
    "**Wordt:**",
    "```js",
    bronNaarTekst(nieuw),
    "```",
    "",
    `**Bewijs:** de echte scraper haalde ${uit.oordeel.aantal} bericht(en) op en het resultaat haalde de poort (titel, unieke link op dezelfde site, leesbare datum${nieuw.soort === "agenda" ? ", agenda-venster" : ""}). Voorbeelden:`,
    "```",
    ...voorbeeldRegels(uit.oordeel, 5),
    "```",
    ...uit.oordeel.waarschuwingen.map((w) => `- ⚠️ ${w}`),
  ];
  if (uit.twijfelachtig) {
    regels.push(
      "",
      "⚠️ **Let op, twijfelachtig:** dit resultaat haalde de poort, maar geen enkel bericht staat als link op de opgegeven pagina. Controleer de voorbeelden hierboven voordat je merget."
    );
  }
  regels.push("", "Mergen voert de wijziging door in de volgende dagelijkse run. Sluiten negeert hem.");
  if (link) regels.push("", `Gemaakt door [deze run](${link}).`);
  return regels.join("\n");
}

function issueTekst(oud, uit, gezondheid, reden, aanleiding) {
  const link = runLink();
  const regels = [
    `De bron \`${oud.id}\` (${oud.type}, ${oud.url}) ${aanleidingTekst(oud, aanleiding, gezondheid)}.`,
    "",
    reden || "Er is automatisch opnieuw gezocht naar een werkende manier om hem op te halen, maar niets haalde de poort.",
    "",
    maakRapport({ url: zoekUrlVoor(oud), id: oud.id, verslag: uit ? uit.verslag : [], fout: uit && uit.fout }),
    "**Wat nu?** Kijk of de site is verhuisd of veranderd. Staat er een nieuwe url, start dan de workflow *Bron toevoegen* met het id `" +
      oud.id +
      "` en de nieuwe url: een kapotte bron wordt daarbij automatisch vervangen. Bestaat de bron niet meer, haal hem dan weg met de workflow *Bron verwijderen* (zijn bestand staat in `gemeenten/<map>/bronnen/`).",
  ];
  if (link) regels.push("", `Gemaakt door [deze run](${link}).`);
  return regels.join("\n");
}

function bestaatAlOpen(id) {
  if (DROOG) return null;
  const prs = JSON.parse(gh("pr", "list", "--state", "open", "--head", `herstel/${id}`, "--json", "number"));
  if (prs.length) return `pull request #${prs[0].number}`;
  const titel = `Bron kapot: ${id}`;
  const issues = JSON.parse(gh("issue", "list", "--state", "open", "--search", `"${titel}" in:title`, "--json", "number,title"));
  const gelijk = issues.find((i) => i.title === titel);
  return gelijk ? `issue #${gelijk.number}` : null;
}

async function maakIssue(oud, uit, gezondheid, reden, aanleiding) {
  const titel = `Bron kapot: ${oud.id}`;
  const body = issueTekst(oud, uit, gezondheid, reden, aanleiding);
  if (DROOG) {
    console.log(`  [droog] zou issue maken: "${titel}"\n${body.split("\n").map((r) => `    | ${r}`).join("\n")}`);
    return "issue (droog)";
  }
  const open = bestaatAlOpen(oud.id);
  if (open) {
    console.log("  " + (reden || uit?.fout || "Geen bewezen oplossing.") + " Bestaand " + open + " behouden.");
    return open;
  }
  const tmp = path.join(os.tmpdir(), `issue-${oud.id}.md`);
  await fs.writeFile(tmp, body, "utf-8");
  const uitvoer = gh("issue", "create", "--title", titel, "--body-file", tmp);
  return `issue ${uitvoer}`;
}

async function maakPullRequest(oud, nieuw, uit, gezondheid, aanleiding) {
  const titel = `Herstel bron: ${oud.id}`;
  const body = prTekst(oud, nieuw, uit, gezondheid, aanleiding);
  if (DROOG) {
    console.log(`  [droog] zou pull request maken: "${titel}" (branch herstel/${oud.id})\n${body.split("\n").map((r) => `    | ${r}`).join("\n")}`);
    return "pull request (droog)";
  }

  const origineleRef =
    git("rev-parse", "--abbrev-ref", "HEAD") === "HEAD" ? git("rev-parse", "HEAD") : git("rev-parse", "--abbrev-ref", "HEAD");
  const paden = ["gemeenten", "gemeenten.json", ".github/ISSUE_TEMPLATE"];
  if (git("status", "--porcelain", "--", ...paden) || git("diff", "--cached", "--name-only")) throw new Error("Lokale wijzigingen aanwezig, herstel gestopt.");
  const branch = `herstel/${oud.id}`;
  try {
    git("checkout", "-b", branch);
    const { bestand } = await schrijfBron(nieuw);
    const controle = (...args) => execFileSync(process.execPath, args, { cwd: __dirname, stdio: "inherit" });
    controle("valideer-bronnen.js");
    controle("valideer-configuratie.js");
    controle("bron-formulier.js", "--schrijf");
    git("add", bestand, "gemeenten.json", ".github/ISSUE_TEMPLATE/bron-toevoegen.yml", ".github/ISSUE_TEMPLATE/bron-verwijderen.yml");
    git("commit", "-m", `Herstel bron ${oud.id}: nieuwe methode (${oud.type} -> ${nieuw.type})`);
    git("push", "origin", branch);
    const tmp = path.join(os.tmpdir(), `pr-${oud.id}.md`);
    await fs.writeFile(tmp, body, "utf-8");
    try {
      return `pull request ${gh("pr", "create", "--base", "main", "--head", branch, "--title", titel, "--body-file", tmp)}`;
    } catch (fout) {
      console.warn(`  Pull request maken mislukte (${String(fout.stderr || fout.message).trim().split("\n")[0]}). Terugvallen op een issue met de wijziging.`);
      const reden = `De verbeterde configuratie staat klaar op de branch \`${branch}\` (een pull request maken was niet toegestaan; zie Settings > Actions > General > "Allow GitHub Actions to create and approve pull requests"). Nieuw:\n\n\`\`\`js\n${bronNaarTekst(nieuw)}\n\`\`\``;
      return await maakIssue(oud, uit, gezondheid, reden, aanleiding);
    }
  } finally {
    if (git("branch", "--show-current") === branch && branch !== origineleRef) {
      git("restore", "--source=HEAD", "--staged", "--worktree", "--", ...paden);
      git("checkout", origineleRef);
    }
  }
}

// Een herstelvoorstel mag alleen worden gemaakt als de nieuwe methode aantoonbaar door de bron-poort kwam.
// Een onbewezen fallback (bijvoorbeeld een generieke lijst na een blijvende 403) mag een bestaande scraper nooit vervangen.
function isBestaandeBronBewezen(oordeel) {
  return Boolean(
    oordeel &&
      oordeel.geslaagd === true &&
      Number(oordeel.aantal) > 0 &&
      !oordeel.uitgesteld &&
      !oordeel.twijfel &&
      !oordeel.onbewezen &&
      !oordeel.infra
  );
}

function isBewezenHerstelResultaat(uit) {
  return Boolean(
    uit &&
      uit.bron &&
      !uit.onbewezen &&
      !uit.bron.onbevestigd &&
      !uit.twijfelachtig &&
      !uit.lijstAlleen &&
      !uit.bron.geenTekstOphalen &&
      !uit.uitgesteld &&
      isBestaandeBronBewezen(uit.oordeel)
  );
}

function invoerOpnieuw(bron, laatste) {
  // Een opgeslagen overzicht gaat voor. Een specifieke feed zonder overzicht
  // mag niet zomaar veranderen in alle berichten van de domeinhomepage.
  const url = ontdekUrlVan(bron) || bron.url;
  const artikel = laatste?.laatsteBericht?.url;
  const voorbeeld = artikel && ontdekUrlVan({ url, ontdekUrl: artikel });
  return { url, voorbeeld: voorbeeld || undefined };
}

function behoudInstellingen(oud, nieuw) {
  for (const veld of ["alleenAgenda", "rustig", "filterTermen", "nooitVertragen", "eersteRun"]) {
    if (oud[veld] !== undefined) nieuw[veld] = oud[veld];
  }
  if (oud.gezienBasis && nieuw.gezienBasis) nieuw.gezienBasis = oud.gezienBasis;
  if (oud.type === "rss" && nieuw.type === "rss" && nieuw.url === oud.url) {
    if (oud.rssKlok) nieuw.rssKlok ||= oud.rssKlok;
  }
}

// Alleen instellingen die de scraper zelf gebruikt tellen mee.
function zelfdeMethode(a, b) {
  return isDeepStrictEqual(schoon(a), schoon(b));
}

async function herstelEen(bron, gezondheid, aanleiding, modus = "standaard") {
  const laatste = gezondheid[bron.id];
  const opnieuw = ["automatisch", "opnieuw"].includes(modus);
  if (modus === "automatisch" && (!magOpnieuw(laatste) || massaleUitval(gezondheid) ||
      laatste.url !== bron.url || laatste.type !== bron.type)) {
    return { id: bron.id, uitkomst: "overgeslagen", detail: "De actuele bronstatus geeft geen aanleiding meer tot opnieuw toevoegen." };
  }
  const aanleidingLabel =
    aanleiding.soort === "venster"
      ? `${aanleiding.aantal} run(s) niets binnen het venster`
      : aanleiding.soort === "cloudflare-uitdaging"
        ? `Cloudflare-JavaScriptuitdaging (${aanleiding.aantal} run(s))`
        : aanleiding.soort === "cloudflare-regel"
          ? `Cloudflare-regel (${aanleiding.aantal} run(s))`
          : aanleiding.soort === "handmatig"
          ? "handmatig"
          : `${aanleiding.aantal} run(s) leeg`;
  console.log(`\n=== Herstel: ${bron.id} (${bron.type}, ${aanleidingLabel}) ===`);

  const browserProbleem = require("./browsers").uitstel(bron);
  if (browserProbleem) {
    console.warn(browserProbleem);
    return { id: bron.id, uitkomst: "overgeslagen", detail: browserProbleem };
  }
  const bestaand = bestaatAlOpen(bron.id);
  if (bestaand && (bestaand.startsWith("pull request") || (!opnieuw && process.env.HERSTEL_BRON !== bron.id))) {
    console.log(`  Er staat al een open ${bestaand} voor deze bron; overgeslagen.`);
    return { id: bron.id, uitkomst: "overgeslagen", detail: `al open: ${bestaand}` };
  }

  if (NIET_HERSTELBAAR.has(bron.type)) {
    console.log(`  Type ${bron.type} heeft een eigen scraper; automatisch herzoeken is niet mogelijk. Alleen een issue.`);
    const detail = await maakIssue(
      bron,
      null,
      gezondheid,
      `Dit is een \`${bron.type}\`-bron met een eigen scraper. Die kan niet automatisch opnieuw worden uitgezocht: kijk handmatig of de iBabs-pagina of het rapport is veranderd.`,
      aanleiding
    );
    return { id: bron.id, uitkomst: "issue", detail };
  }

  // Controleer eerst of de bestaande scraper zelf nog werkt. Een API kan prima artikelen ophalen, ook als die
  // artikelen niet als links op de homepage staan. In dat geval is herontdekken vanaf de homepage onnodig en
  // kan het een werkende bron ten onrechte als twijfelachtig markeren.
  let bestaandeTest = null;
  try {
    bestaandeTest = await testBron(bron);
  } catch (fout) {
    console.log(`  Test van de bestaande methode kon niet worden afgerond: ${fout.message}. Opnieuw ontdekken...`);
  }
  if (modus !== "opnieuw" && !bron.onbevestigd && isBestaandeBronBewezen(bestaandeTest)) {
    if (bron.type === "rss" && bestaandeTest.rssKlok && bron.rssKlok !== bestaandeTest.rssKlok) {
      const nieuw = { ...bron, rssKlok: bestaandeTest.rssKlok };
      const detail = await maakPullRequest(bron, nieuw, { oordeel: bestaandeTest, verslag: [] }, gezondheid, aanleiding);
      return { id: bron.id, uitkomst: detail.startsWith("issue") ? "issue" : "pull request", detail };
    }
    const voorbeelden = voorbeeldRegels(bestaandeTest, 3);
    const melding = `De bestaande scraper is opnieuw bewezen met ${bestaandeTest.aantal} bericht(en). Geen wijziging nodig; herontdekking via een andere pagina is overgeslagen.`;
    console.log(`  ${melding}`);
    voorbeelden.forEach((regel) => console.log(regel));
    return { id: bron.id, uitkomst: "ongewijzigd", detail: melding };
  }

  if (opnieuw && !bestaandeTest) {
    return { id: bron.id, uitkomst: "overgeslagen", detail: "De bestaande methode kon niet worden gecontroleerd." };
  }
  const feedFout = opnieuw && bestaandeTest?.codes?.some(c => ["rss-xml", "rss-berichtverwerking", "rss-feedstructuur"].includes(c));
  if ((bestaandeTest?.uitgesteld && !feedFout) || bestaandeTest?.verbinding ||
      (bestaandeTest?.infra && (opnieuw || bestaandeTest.codes?.includes("artikelcontrole-onvolledig")))) {
    const detail = bestaandeTest.redenen.join(" ") + " De opgeslagen methode blijft behouden.";
    console.log("  " + detail);
    return { id: bron.id, uitkomst: "overgeslagen", detail };
  }

  // Een generieke feed zou de besluitdatums en reeksen verliezen.
  if (bron.type === "camera") {
    const reden = "De cameramethode kon niet worden bevestigd. Behoud de besluitverwerking en controleer de feed en de looptijden.";
    return { id: bron.id, uitkomst: "issue", detail: await maakIssue(bron, null, gezondheid, reden, aanleiding) };
  }

  let uit;
  if (opnieuw) {
    aanleiding = { soort: "opnieuw" };
    const { url, voorbeeld } = invoerOpnieuw(bron, laatste);
    console.log("  Opnieuw toevoegen. Laatste diagnose: " + (laatste?.reden?.categorie || "handmatig") +
      (laatste?.sinds ? " sinds " + laatste.sinds : "") + ".");
    uit = await opnieuwToevoegen(bron.id, url, voorbeeld);
    if (uit.bron) {
      behoudInstellingen(bron, uit.bron);
      // Test de uiteindelijke configuratie, dus ook het gekozen tekstvak en de filters.
      uit.oordeel = await testBron(uit.bron);
      if (uit.oordeel.uitgesteld || uit.oordeel.infra) {
        return { id: bron.id, uitkomst: "overgeslagen", detail: uit.oordeel.redenen.join(" ") };
      }
    }
  } else {
    uit = await ontdekBron({
      url: zoekUrlVoor(bron),
      id: bron.id,
      naam: bron.naam,
      categorie: bron.categorie,
      soort: bron.alleenAgenda ? "nieuws" : bron.soort === "agenda" ? "agenda" : "auto",
      apiKey: process.env.GEMINI_API_KEY,
      detailSelector: bron.detailSelector,
      ...(bron.rssTekstSelector && zoekUrlVoor(bron) === bron.url ? { rssTekstSelector: bron.rssTekstSelector } : {}),
      // Een eerder bewezen browserinstelling hoort ook bij de nieuwe ontdekking (bijvoorbeeld de limiet voor Meer laden).
      browser: bron.browser || undefined,
      // Ook bij herstellen: klopt de foto-uitlezing, en zo niet, is er een route die wel werkt (zie foto-ladder.js)?
      fotoLadder: true,
    });
  }

  const onvolledig = require("./browsers").uitstelOntdekking(uit);
  if (onvolledig) {
    console.warn(onvolledig);
    return { id: bron.id, uitkomst: "overgeslagen", detail: onvolledig };
  }
  if (uit.bron && bron.ontdekUrl && !uit.bron.ontdekUrl) {
    uit.bron.ontdekUrl = bron.ontdekUrl;
  }

  const bewezen = isBewezenHerstelResultaat(uit) && (!uit.bron.datumModus || bron.datumModus);
  if (opnieuw && !bron.onbevestigd && isBestaandeBronBewezen(bestaandeTest) && !bewezen) {
    return { id: bron.id, uitkomst: "ongewijzigd", detail: "De bestaande methode werkt met " +
      bestaandeTest.aantal + " berichten. " + (uit.fout || "Geen betere methode bewezen.") };
  }
  if (uit.uitgesteld) {
    console.log("  " + uit.fout);
    return { id: bron.id, uitkomst: "overgeslagen", detail: uit.fout };
  }
  if (!uit.bron) {
    console.log(`  Niets haalde de poort: ${uit.fout}`);
    return { id: bron.id, uitkomst: "issue", detail: await maakIssue(bron, uit, gezondheid, uit.fout, aanleiding) };
  }

  if (!bewezen) {
    const reden = [
      "De ontdekking leverde geen aantoonbaar werkende methode op. De huidige bronconfiguratie blijft daarom ongewijzigd; er wordt geen pull request gemaakt met een onbevestigde fallback.",
      uit.bron.datumModus && !bron.datumModus ? "De nieuwe methode verliest de publicatiedatum." : uit.onbewezenReden || null,
      ...(uit.oordeel?.redenen || []),
    ].filter(Boolean).join("\n\n");
    console.log("  Geen bewezen methode: de bestaande bronconfiguratie blijft ongewijzigd.");
    return { id: bron.id, uitkomst: "issue", detail: await maakIssue(bron, uit, gezondheid, reden, aanleiding) };
  }

  if (!opnieuw) behoudInstellingen(bron, uit.bron);

  if (zelfdeMethode(uit.bron, bron)) {
    if (opnieuw || GELIJKE_BEWEZEN_METHODE_VOLDOET.has(aanleiding.soort)) {
      console.log("  De bestaande methode is opnieuw bewezen en de configuratie is gelijk; er is geen wijziging nodig.");
      return { id: bron.id, uitkomst: "ongewijzigd", detail: "de bestaande methode is opnieuw bewezen" };
    }
    console.log("  Opnieuw uitzoeken geeft dezelfde methode, maar de bron levert niets binnen het venster. Een issue voor de eigenaar.");
    const reden = [
      "Opnieuw uitzoeken gaf **dezelfde methode** als nu, dus er valt niets automatisch te herstellen. Mogelijke oorzaken:",
      "",
      bron.rustig
        ? "- Het is een **rustige bron** (staat al als `rustig: true`) die gewoon zelden iets nieuws plaatst. Dan is er niets aan de hand: sluit dit issue."
        : "- Het is een **rustige bron** die gewoon zelden iets nieuws plaatst. Zet dan `rustig: true` bij deze bron in zijn bestand in `gemeenten/` (de run meldt dat dan pas na veel langere stilte).",
      "- De **datums worden verkeerd gelezen** (bijvoorbeeld het verkeerde jaar, of een ander formaat). Kijk in de voorbeelden hieronder of de datums kloppen.",
      "- De pagina toont alleen **oud nieuws**, of een agenda zonder evenementen in de komende weken.",
      "",
      "Sluit dit issue als alles klopt.",
      "",
      "Voorbeelden van wat de bron nu ophaalt:",
      "```",
      ...voorbeeldRegels(uit.oordeel, 5),
      "```",
    ].join("\n");
    return { id: bron.id, uitkomst: "issue", detail: await maakIssue(bron, uit, gezondheid, reden, aanleiding) };
  }

  const detail = await maakPullRequest(bron, uit.bron, uit, gezondheid, aanleiding);
  return { id: bron.id, uitkomst: detail.startsWith("issue") ? "issue (oplossing staat klaar op een branch)" : "pull request", detail };
}

async function main() {
  const geforceerd = (process.env.HERSTEL_BRON || "").trim();
  const modus = process.env.HERSTEL_MODUS || "standaard";
  if (!["standaard", "opnieuw", "automatisch"].includes(modus)) throw new Error("Onbekende herstelmodus.");
  if (modus !== "standaard" && (!geforceerd || geforceerd === "alle")) throw new Error("Kies één bron-id voor opnieuw toevoegen.");
  const gezondheid = await leesGezondheid();
  const selectie = kiesDoelen(gezondheid, geforceerd);
  const { doelen, aanleidingen } = selectie;
  const reden = modus === "automatisch" ? "controle na aanhoudende storing bij " + geforceerd : selectie.reden;

  console.log(`Zelfherstel: ${reden.replace(/\.$/, "")}.`);
  if (doelen.length === 0) {
    console.log("Niets te herstellen.");
    return;
  }

  const teDoen = doelen.slice(0, MAX_PER_RUN);
  if (doelen.length > teDoen.length) {
    console.log(`${doelen.length} kandidaten; deze run maximaal ${MAX_PER_RUN}. De rest volgt bij een volgende run: ${doelen.slice(MAX_PER_RUN).map((b) => b.id).join(", ")}.`);
  }

  const resultaten = [];
  for (const bron of teDoen) {
    try {
      const resultaat = await herstelEen(bron, gezondheid, aanleidingen[bron.id], modus);
      console.log(`  ${modus} — ${resultaat.uitkomst}: ${resultaat.detail}`);
      resultaten.push(resultaat);
    } catch (fout) {
      console.error(`  Herstel van ${bron.id} mislukte onverwacht: ${fout.message}`);
      resultaten.push({ id: bron.id, uitkomst: "fout", detail: fout.message });
    }
  }

  schrijfStapSamenvatting(["### Zelfherstel van bronnen", "", ...resultaten.map((r) => `- \`${r.id}\`: **${r.uitkomst}** (${r.detail})`)].join("\n"));

  if (geforceerd && geforceerd !== "alle" && resultaten.some((r) => ["issue", "fout"].includes(r.uitkomst))) process.exit(1);
}

module.exports = { zelfdeMethode, invoerOpnieuw, behoudInstellingen, isBewezenHerstelResultaat, isBestaandeBronBewezen, ontdekUrlVan, zoekUrlVoor, kiesDoelen, aanleidingVoor, aanleidingTekst, leesGezondheid, herstelEen };

if (require.main === module) {
  main().catch((fout) => {
    console.error(`Zelfherstel stopte met een fout: ${fout.stack || fout.message}`);
    process.exit(1);
  });
}
