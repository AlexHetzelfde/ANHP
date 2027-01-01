// nh-anp.js — ingang van de half-uurlijkse nieuwsdienst-run (NH-ANP)
//
// De pitchmachine (index.js) bestaat niet meer; dit is de enige run. Schrijft ALLEEN:
//   data/berichten.json    de nieuwsstroom
//   data/agenda.json       de weekagenda
//   data/status.json  per bron laatste scrape, dagteller Gemini, enz.
//   data/prioriteit/  geheugen, schaduwlog en teksten van de prioriteitsfunctie
//                          (rood kleuren, scraper/prioriteit/)
// Leest verder alleen config/ en gemeenten/ (gemeente.json, bronnen/) en (bij de
// allereerste run, voor de startvulling) data/feed.json als dat bestand bestaat.
// Sinds 2026-11-14 wordt feed.json niet meer bijgewerkt en is het bestand
// verwijderd; zonder het bestand begint de eerste run gewoon leeg.
//
// Hoe vaak een bron aan de beurt komt (actief, rustig, extreem rustig) wordt per bron en per run bepaald door
// basis/bronritme.js; zie docs/ARCHITECTUUR.md, "Ritme van een bron".
//
// Sinds 2026-10-26 (NH-ANP-fase 2):
//  - De lichte en zware modellen volgen config/ai-modellen.json.
//    De wachttijd na een 429 geldt voor het getroffen model en zijn aliassen.
//  - Teller telt alleen geslaagde aanroepen (melding of onvoldoende).
//  - Scrapen parallel (4 tegelijk) met een harde time-out van 45s per bron.
//  - Agenda-horizon: 14 dagen vooruit via maxVooruitDagen op de effectieve
//    bron.
//
// Sinds 2026-10-29:
//  - Het quotum telt VERZOEKEN. De AI werkt in batches van meerdere berichten
//    per verzoek; er is geen dagcap; Google bepaalt wanneer het vol is.
//  - De quotumdag loopt volgens de Amerikaanse westkust (middernacht Pacific),
//    zoals Google tellt, en niet volgens de Nederlandse kalenderdag.
//  - Belangrijke berichten (signaal- en officiële bronnen, prio 3 of hoger)
//    komen eerst aan bod; routine alleen als er ruimte over is.
//  - Een bron die steeds niets oplevert wordt minder vaak gescrapet.
//  - Berichten krijgen een tag (de kolom); oude records worden eenmalig omgezet.
//  - Berichten en agendapunten worden gekoppeld op harde sleutels (koppel.js).
//  - status.json bewaart een kwaliteitslog per dag (14 dagen).
//
// Sinds 2026-11-10:
//  - Logboek per run (runlog.js): per onderdeel tellers, metingen en voorbeelden,
//    in data/log.json en als "[log:onderdeel]"-regels in het Actions-log.
//  - Een 50-, 75- of 100-jarig jubileum wordt rood op een vaste regel (jubileum.js).
//  - Dossiers (dossiers.js): onderwerpen waar vaak over is bericht, met stubs van
//    60 dagen in data/<gemeente>/stubs.json en de dossiers van die gemeente in
//    data/<gemeente>/dossiers.json. Een dossier verdwijnt nooit. Alle signaleringsbronnen
//    (De Orkaan, Rodi, Zaanstad Nieuws, ...) tellen mee, ook als ze niet in de stroom staan,
//    en regiobronnen tellen mee voor een gemeente als hun dekking die gemeente noemt.
//    NHANP_DOSSIER_MODUS: uit, log (standaard: berekenen, bewaren, niet tonen) of aan.
//  - AI-koppen met onbekende woorden worden hersteld of vallen terug op de titel
//    van de bron (spelling.js).
//  - Volledige teksten staan in data/teksten/ (per publicatiedag, 14 dagen;
//    tekstarchief.js). De teksten worden netjes en met alinea's bewaard
//    (tekstopschoning.js).
//
// Sinds 2026-11-27:
//  - Agendapunten uit het nieuws komen uit een aparte stap NA de koppen (NH-ANP 5b,
//    functies/agenda-signalering.js): code leest van elk nieuw bericht kop en volledige tekst
//    (geen tekenlimiet meer) en alleen bij een toekomstige datum leest de AI het bericht. De
//    voortgang staat in data/agenda-voortgang.json; wat niet lukt, gaat de volgende run
//    verder. De kop-, tag- en checklistverzoeken halen geen agendapunten meer uit de bron.

// De bronnen van de gemeente en van _regio komen uit gemeenten/ (zie basis/gemeenten.js).
// Een run draait voor EEN gemeente en die moet erbij staan. Er is bewust geen standaard: een vergeten variabele zou
// stilletjes de gegevens van de verkeerde gemeente overschrijven. Dit staat bovenaan, vóór alle andere imports,
// omdat veel modules de gemeente al bij het inladen opvragen en dan met een stacktrace zouden crashen.
if (require.main === module) {
  const gemeenteId = process.env.NHANP_GEMEENTE;
  const bekend = require("./basis/gemeenten");
  if (!gemeenteId || (gemeenteId !== "regio" && !bekend.heeftEigenMap(gemeenteId))) {
    const ids = bekend.gemeenteIds().filter(bekend.heeftEigenMap);
    console.error(
      `NH-ANP stopt: ${gemeenteId ? `"${gemeenteId}" is geen gemeente van NH-ANP` : "NHANP_GEMEENTE is niet ingesteld"}.\n` +
        "Zet NHANP_GEMEENTE op de gemeente waarvoor deze run draait, bijvoorbeeld NHANP_GEMEENTE=<gemeente>.\n" +
        `Beschikbaar: ${ids.join(", ")}.`
    );
    process.exit(1);
  }
}

const gemeentenModule = require("./basis/gemeenten");
const bronnen = gemeentenModule.bronnenVoor().map(b => ({ ...b, nieuwsdienst: b.soort !== "agenda" }));
const publicatietijd = require("./basis/publicatietijd");
const { RUBRIEKEN, isBekendeBron, profielVoor } = require("./basis/rubrieken");
const { tagsVoorPrompt, TAG_VERSIE, kiesTagUitTekst } = require("./verwerking/tags");
const { koppelDossiers } = require("./verwerking/koppel");
const {
  binnenVenster,
  metInhaalvenster,
  vulBerichtenAanMetTekst,
  oorzaakTekst,
  blokkadeVoor,
  kalenderdagAmsterdam,
  haalOp,
} = require("./basis/hulpmiddelen");
const blokkadeModule = require("./basis/blokkade");
const gedeeld = require("./basis/gedeeld");
const wire = require("./ai/wire");
const runlog = require("./basis/runlog");
const leesverslag = require("./basis/leesverslag");
const bronritme = require("./basis/bronritme");
const runnerHerstel = require("./basis/runner-herstel");
const eersteGezien = require("./basis/eerste-gezien");
const bronstatus = require("./bronstatus");
const { meetKwaliteit } = require("./bronstatus/kwaliteit");
const { classificeer } = require("./bronstatus/classificeer");
const { kiesVoorbeeld } = require("./bronstatus/voorbeeld");
const jubileum = require("./signalering/jubileum");
const bronRood = require("./signalering/bron-rood");
const stroomErnst = require("./signalering/stroom-ernst");
const dossiers = require("./signalering/dossiers");
const officieleBronnen = require("./signalering/officiele-bronnen");
const spelling = require("./ai/spelling");
const bewijsModule = require("./signalering/bewijs");
const samengesteldModule = require("./signalering/samengesteld");
const besluitenlijstModule = require("./functies/besluitenlijst");
const verslagModule = require("./functies/verslag");
const agendaSignalering = require("./functies/agenda-signalering");
const agendaAI = require("./ai/agenda-ai");
const { nieuwsSleutel } = require("./basis/publicatie-url");
const tekstarchief = require("./verwerking/tekstarchief");
const { oudeNamen } = require("./basis/oude-namen");

// NH-ANP-prioriteit (2026-11-04): agenda-items en berichten rood kleuren als een
// onderwerp groot leeft. Staat in scraper/prioriteit/. Een fout bij het laden
// mag de run nooit breken: dan draait NH-ANP gewoon zonder.
let prioriteit = null;
try {
  prioriteit = require("./signalering/prioriteit");
} catch (fout) {
  console.error(`Prioriteitsmodule niet geladen (NH-ANP draait gewoon door): ${fout.stack || fout.message}`);
}
const { REGEL_VERSIE, beoordeelAgendaRelevantie } = require("./verwerking/agenda-regels");
const { standaardFilter } = require("./verwerking/agenda-filter");
const agendaClaim = require("./verwerking/agenda-claim");
const claimAI = require("./ai/agenda-claim-ai");
const { leesRegister } = require("./verwerking/evenementen-register");
const { EVENEMENTEN_REGISTER_DAGEN } = require("./basis/bewaartermijnen");
const { koppelSamengesteld, bouwClusters, pasClustersToe, clusterContext, kiesPrimair } = require("./signalering/cluster");
const { CONFIG: ALERT_CONFIG, beoordeelAlert, beperkAlerts } = require("./signalering/alert-regels");
const {
  schrijfMeldingen,
  beslisZelfdeNieuwsfeit,
  roepGeminiWire,
  laadModelStaat,
  geefModelStaat,
  wachtTotVoor,
  ontdekModellen,
  PROMPT_VERSIE_WIRE,
  BATCH_GROOTTE,
  ZELFDE_PER_VERZOEK,
} = require("./ai/gemini");
const geminiLimieten = require("./ai/gemini-limieten");

const path = require("path");
const fsp = require("fs/promises");

const { logFase, logDuur, schrijfJson, leesJson } = gedeeld;
const detailDatum = require("./basis/detail-datum");

// Het nieuws wordt niet meer op 6.000 tekens afgekapt: de agenda-stap leest de volledige tekst.
// Dit is alleen een vangnet tegen een pagina van tientallen megabytes; het archief houdt er
// hoogstens 150.000 per tekst van aan (tekstarchief.js).
const NIEUWS_MAX_TEKENS = 150_000;

const UUR_MS = 3600 * 1000;
const INTERVAL_DAG_MS = 20 * UUR_MS;
const INTERVAL_SNEL_MS = 25 * 60 * 1000;
// Een bron die LEEG_VANAF keer achter elkaar niets opleverde, komt steeds
// minder vaak aan de beurt (x2, x4, x8), hooguit elke INTERVAL_MAX_LEEG_MS.
const LEEG_VANAF = 3;
const INTERVAL_MAX_LEEG_MS = 6 * UUR_MS;
const KWALITEIT_DAGEN = 14;
const HERKOMST_RANG = { officieel: 0, organisatie: 1, signaal: 2, onbekend: 3 };
const ALERT_VENSTER_UREN = 48;

const AGENDA_MAX_VOORUIT_DAGEN_NHANP = wire.AGENDA_VOORUIT_DAGEN;
const SCRAPE_PARALLEL = 4;
const SCRAPE_TIMEOUT_MS = 45_000;

function getal(naam, standaard, env) {
  if (env[naam] === undefined || String(env[naam]).trim() === "") return standaard;
  const v = Number(env[naam]);
  return Number.isFinite(v) && v >= 0 ? v : standaard;
}

function leesInstellingen(env) {
  return {
    clusterCap: getal("NHANP_CLUSTER_CAP", 8, env),
    agendaCap: getal("NHANP_AGENDA_CAP", 12, env), // AI-verzoeken per run voor de agenda-stap
    agendaWachtMs: getal("NHANP_AGENDA_WACHT_MS", 30_000, env), // wachttijd tussen twee rondes bij een AI-fout
    agendaClaimCap: getal("NHANP_AGENDA_CLAIM_CAP", 2, env), // AI-verzoeken per run voor de controle op eerste-keer- en jubileumclaims
    tekstMax: getal("NHANP_TEKST_MAX", 60, env),
    agendaDetailMax: getal("AGENDA_DETAIL_MAX", 40, env),
    versieControleUren: getal("VERSIE_CONTROLE_UREN", 2, env),
    alertModus: env.ALERT_MODUS === "aan" ? "aan" : "log",
    alles: env.NHANP_ALLES === "1" || env.NHANP_ALLES === "true",
    herpogingWachtMs: getal("NHANP_HERPOGING_WACHT_MS", 20_000, env), // pauze voor een nieuwe poging na een tijdelijke fout
    herpogingMax: getal("NHANP_HERPOGING_MAX", 6, env), // hoeveel bronnen per run een nieuwe poging krijgen
  };
}

function leegStatus() {
  return {
    bronnen: {},
    gemini: { dag: null, gebruikt: 0, wachtTot: null },
    clusterBeslissingen: {},
    kwaliteit: {},
  };
}

async function leesStatus() {
  const s = await leesJson("status.json", null);
  if (!s || typeof s !== "object") return leegStatus();
  return {
    ...leegStatus(),
    ...s,
    bronnen: s.bronnen && typeof s.bronnen === "object" ? s.bronnen : {},
    gemini:
      s.gemini && typeof s.gemini === "object" ? s.gemini : { dag: null, gebruikt: 0, wachtTot: null },
    clusterBeslissingen:
      s.clusterBeslissingen && typeof s.clusterBeslissingen === "object" ? s.clusterBeslissingen : {},
    kwaliteit: s.kwaliteit && typeof s.kwaliteit === "object" ? s.kwaliteit : {},
  };
}

// De nieuwsdienst blijft actief, ook als het gemeten publicatietempo daalt.
// Agendabronnen behouden hun dagelijkse ritme.
// Het oude vlaggetje "rustig" in een bronbestand bepaalt dit niet meer.
// Geeft een bron een FOUT, dan wordt het interval langer (x2, x4, x8), zodat een kapotte of trage bron niet
// elke run tijd kost. Een lege scrape zonder fout is geen reden: dat is het onderwerp van het ritme.
function bronInterval(bron, s) {
  // Bij een onvolledige kalender tweemaal versneld herkansen.
  if ((bron.type === "ibabs-kalender" || s?.diagnostiek?.kalender?.fout) &&
      s?.opeenvolgendFout > 0 && s.opeenvolgendFout <= 2) return INTERVAL_SNEL_MS;
  if (bron.soort === "agenda" && s?.diagnostiek?.agenda?.inhaalpoging <= 2) return INTERVAL_SNEL_MS;
  if (bron.soort === "agenda") return INTERVAL_DAG_MS;
  const niveau = bronritme.effectiefNiveau(bron, s && s.ritme);
  const basis = bronritme.intervalVoor(niveau) || INTERVAL_SNEL_MS;
  const fouten = (s && s.opeenvolgendFout) || 0;
  if (bron.nooitVertragen) return basis; // bron met weinig, maar tijdgevoelig nieuws: nooit minder vaak kijken
  if (fouten < LEEG_VANAF) return basis;
  const factor = 2 ** (fouten - LEEG_VANAF + 1);
  return Math.min(basis * factor, Math.max(basis, INTERVAL_MAX_LEEG_MS));
}

// Hoeveel te vroeg een run een bron mag oppakken: minstens 2 minuten, bij lange intervallen 5%. Een run die iets
// eerder begint dan de vorige mag een bron alvast meenemen; anders schuift een bron van 12 of 24 uur elke keer een
// uur op doordat runs niet op de minuut starten.
function beurtMarge(interval) {
  return Math.max(2 * 60 * 1000, Math.round(interval * 0.05));
}

function isAanDeBeurt(bron, status, nu, alles) {
  if (alles || status.bronnen[bron.id]?.browserUitgesteld) return true;
  const s = status.bronnen[bron.id];
  if (!s || !s.laatsteScrape) return true;
  const interval = bronInterval(bron, s);
  return nu.getTime() - new Date(s.laatsteScrape).getTime() >= interval - beurtMarge(interval);
}

function uurNa(iso, uren) {
  return new Date(new Date(iso).getTime() + uren * UUR_MS).toISOString();
}

// ---------------------------------------------------------------------------
// Quotum
// ---------------------------------------------------------------------------

// Google telt een quotumdag van middernacht tot middernacht aan de Amerikaanse
// westkust (Pacific). De dagteller volgt dus die kalenderdag.
const QUOTUM_TZ = "America/Los_Angeles";

function quotumDag(nu) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: QUOTUM_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(nu);
}

// Het eerstvolgende moment waarop de quotumdag wisselt (ISO), op de minuut nauwkeurig.
function volgendeQuotumReset(nu) {
  const dag = quotumDag(nu);
  for (let minuten = 15; minuten <= 26 * 60; minuten += 15) {
    const t = new Date(nu.getTime() + minuten * 60 * 1000);
    if (quotumDag(t) !== dag) {
      const t0 = new Date(t.getTime() - 15 * 60 * 1000);
      for (let m = 1; m <= 15; m++) {
        const k = new Date(t0.getTime() + m * 60 * 1000);
        if (quotumDag(k) !== dag) return k.toISOString();
      }
      return t.toISOString();
    }
  }
  return new Date(nu.getTime() + 12 * UUR_MS).toISOString();
}

/**
 * Tot wanneer wachten we na een 429? Gaat het om een dagquotum, dan tot de
 * volgende quotumdag. Noemt de melding een wachttijd ("retry in 1h2m3s"), dan
 * die tijd. Anders een uur.
 */
function wachtTotNaQuotum(foutTekst, nu) {
  const tekst = String(foutTekst || "");
  if (/per\s*day|perday|daily/i.test(tekst)) return volgendeQuotumReset(nu);
  const m = tekst.match(/retry in\s+((?:\d+(?:\.\d+)?\s*[hms]\s*)+)/i);
  if (m) {
    const uren = Number((m[1].match(/(\d+(?:\.\d+)?)\s*h/i) || [])[1] || 0);
    const minuten = Number((m[1].match(/(\d+(?:\.\d+)?)\s*m/i) || [])[1] || 0);
    const seconden = Number((m[1].match(/(\d+(?:\.\d+)?)\s*s/i) || [])[1] || 0);
    const totaalMs = ((uren * 60 + minuten) * 60 + seconden) * 1000;
    if (totaalMs > 0) return new Date(nu.getTime() + totaalMs + 60 * 1000).toISOString();
  }
  return new Date(nu.getTime() + UUR_MS).toISOString();
}

const NIVEAU_RANG = { rood: 0, oranje: 1 };
const CATEGORIE_RANG = { veiligheid: 0, bestuur: 1, economie: 2 };

function bepaalAlerts(records, clusterResultaat, modus, nu) {
  const context = clusterContext(records, clusterResultaat.clusterVan, clusterResultaat.clusters);
  const grens = nu.getTime() - ALERT_VENSTER_UREN * UUR_MS;

  const nieuwste = new Map();
  for (const r of records) {
    const v = nieuwste.get(r.groepId);
    if (!v || (r.versie || 1) > (v.versie || 1)) nieuwste.set(r.groepId, r);
  }
  const recent = [...nieuwste.values()].filter((r) => new Date(r.tijd).getTime() >= grens);

  const perCluster = new Map();
  for (const r of recent) {
    const sleutel = r.clusterId || r.groepId;
    if (!perCluster.has(sleutel)) perCluster.set(sleutel, []);
    perCluster.get(sleutel).push(r);
  }

  const toewijzing = new Map();
  const voorBeperking = [];
  for (const [sleutel, leden] of perCluster) {
    const ctx = context.get(sleutel) || {
      aantalBronnen: 1,
      heeftOfficieleBron: leden[0].herkomst === "officieel",
    };
    let beste = null;
    for (const lid of leden) {
      const a = beoordeelAlert(lid, ctx, { nu });
      if (!a) continue;
      if (
        !beste ||
        NIVEAU_RANG[a.niveau] < NIVEAU_RANG[beste.alert.niveau] ||
        (NIVEAU_RANG[a.niveau] === NIVEAU_RANG[beste.alert.niveau] &&
          CATEGORIE_RANG[a.categorie] < CATEGORIE_RANG[beste.alert.categorie])
      ) {
        beste = { lid, alert: a };
      }
    }
    if (!beste) continue;

    const eerder = leden
      .map((l) => l.alert || l.alertKandidaat)
      .find((e) => e && e.categorie === beste.alert.categorie);
    if (eerder && eerder.aangemaaktOp) {
      beste.alert.aangemaaktOp = eerder.aangemaaktOp;
      beste.alert.tot = uurNa(eerder.aangemaaktOp, ALERT_CONFIG.duurUren[beste.alert.categorie] || 12);
    }
    const houder = leden.length > 1 ? kiesPrimair(leden) : leden[0];
    voorBeperking.push({ id: houder.id, alert: beste.alert });
  }

  for (const [id, alert] of beperkAlerts(voorBeperking, { nu })) toewijzing.set(id, alert);

  return records.map((r) => {
    const alert = toewijzing.get(r.id);
    const { alert: oudAlert, alertKandidaat: oudKandidaat, ...rest } = r;
    void oudAlert;
    void oudKandidaat;
    if (!alert) return rest;
    return modus === "aan" ? { ...rest, alert } : { ...rest, alertKandidaat: alert };
  });
}

// Oude records (van vóór de tags) hebben een oude rubriekcode en geen tagBron.
// Ze krijgen eenmalig een tag op trefwoorden of de standaardtag van hun bron,
// zodat ze meteen in de goede kolom staan.
function migreerTag(r) {
  let uit = r;
  if (r.tagBron === undefined) {
    const tag = wire.kiesTag({
      kop: r.bronTitel || r.kop,
      tekst: r.tekst || "",
      standaard: profielVoor(r.bronId).rubriek,
    });
    uit = { ...r, rubriek: tag.tag, tagBron: tag.bron };
  }
  return migreerNaarWonen(uit);
}

// Tagversie 2 (de tag Wonen): een record van vóór die versie kon nooit Wonen
// krijgen. Wijzen de trefwoorden in de kop duidelijk naar Wonen en stond het
// bericht onder Gemeente of zonder tag (ook als de AI dat koos, want Wonen stond
// toen niet in zijn lijst), dan gaat het eenmalig naar Wonen. Andere tags
// blijven staan. Daarna krijgt het record de versie en gebeurt dit niet meer.
function migreerNaarWonen(r) {
  if (r.tagVersie === TAG_VERSIE) return r;
  const treffer = kiesTagUitTekst(r.bronTitel || r.kop, "", ["WON"]);
  const vorigeTagKwam = r.rubriek === "GEM" || r.rubriek === "ALG";
  if (treffer && vorigeTagKwam && wire.TAG_CODES.includes("WON")) {
    return { ...r, rubriek: "WON", tagBron: "trefwoord", tagVersie: TAG_VERSIE };
  }
  return { ...r, tagVersie: TAG_VERSIE };
}

function migreerBericht(r) {
  let uit = r;
  if (!(r.herkomst && !("soort" in r) && r.gecontroleerdOp)) {
    const { soort, ...rest } = r;
    const profiel = profielVoor(r.bronId);
    uit = {
      ...rest,
      herkomst: r.herkomst || (isBekendeBron(r.bronId) ? profiel.herkomst : soort) || "onbekend",
      gecontroleerdOp: r.gecontroleerdOp || r.eerstGezienOp,
    };
  }
  return migreerTag(uit);
}

function migreerAgendaItem(i) {
  // Een oude rubriekcode (van vóór de tags) wordt de standaardtag van de bron.
  const heeftGeldigeTag = wire.TAG_CODES.includes(i.rubriek) || i.rubriek === "ALG";
  const basis = heeftGeldigeTag ? i : { ...i, rubriek: profielVoor(i.bronId).rubriek };
  if (basis.relevantie !== undefined) return basis.afkomst ? basis : { ...basis, afkomst: "bron" };
  const filter = profielVoor(basis.bronId).agendaFilter;
  if (filter === "eerste-of-jubileum") {
    return { ...basis, afkomst: basis.afkomst || "bron", zichtbaar: false, inAfwachting: true };
  }
  return {
    ...basis,
    afkomst: basis.afkomst || "bron",
    relevantie: beoordeelAgendaRelevantie(basis.kop, "", "alles"),
    zichtbaar: true,
    inAfwachting: false,
  };
}

async function draai(deps = {}) {
  const { metChromiumRun } = require("./basis/chromium-ophalen");
  return metChromiumRun(() => draaiBinnenRun(deps));
}

async function draaiBinnenRun(deps) {
  const startRun = Date.now();
  const nu = deps.nu || new Date();
  const env = deps.env || process.env;
  const apiKey = deps.apiKey !== undefined ? deps.apiKey : process.env.GEMINI_API_KEY;
  const scrape = deps.scrape || gedeeld.scrapeAlleBronnen;
  const haalTekst = deps.haalTekst || vulBerichtenAanMetTekst;
  const schrijf = deps.schrijf || schrijfMeldingen;
  const beslisZelfde = deps.beslisZelfde || beslisZelfdeNieuwsfeit;
  const inst = leesInstellingen(env);
  const samenvatting = { agenda: null, berichten: null, cluster: null, alerts: 0 };
  const runLog = runlog.start({ nu });
  // Nederlands woordenboek voor de kopcontrole; alleen nodig als de AI koppen schrijft.
  if (apiKey) await spelling.laad();

  logFase("NH-ANP 1 — Bronnen kiezen");
  const status = await leesStatus();
  const vorigeBronstatus = await leesJson("bronstatus.json", null); // om te weten sinds wanneer een status geldt
  // Een bron die uit de bronbestanden is gehaald, mag geen statusregel houden:
  // de site telt "bronnen die niets opleveren" uit dit bestand, dus een achtergebleven regel
  // blijft die melding eeuwig veroorzaken.
  const bekendeBronIds = new Set(bronnen.map((b) => b.id));
  const verwijderdeBronnen = Object.keys(status.bronnen).filter((id) => !bekendeBronIds.has(id));
  for (const id of verwijderdeBronnen) delete status.bronnen[id];
  if (verwijderdeBronnen.length) {
    runLog.tel("bronnen", "statusOpgeruimd", verwijderdeBronnen.length);
    runLog.regel("bronnen", `Statusregel opgeruimd van bron(nen) die niet meer in de lijsten staan: ${verwijderdeBronnen.join(", ")}.`);
  }
  const quotaDag = quotumDag(nu);
  // Teller en onderbreker per AI-model (gemini.js): dezelfde quotumdag als hieronder. Dit moet
  // vóór de reset hieronder, want die maakt status.gemini opnieuw aan.
  laadModelStaat(status.gemini, { dag: quotaDag, nu, wachtTotNaQuotum });
  // Bron toevoegen en herstellen gebruiken dezelfde sleutel. Hun verbruik van vandaag staat in een eigen klein bestand;
  // we laten het hier zien zodat het hele quotum in één logboek te volgen is. De grenzen zelf liggen vast in de
  // aandelen van config/ai-modellen.json, dus dit verandert niets aan wat de nieuwsdienst mag.
  try {
    const ontdekkingVandaag = geminiLimieten.leesOntdekkingVerbruik(path.join(__dirname, "..", "data", "ai-verbruik-ontdekking.json"), quotaDag);
    if (ontdekkingVandaag) {
      runLog.zet("aiVerbruik", "ontdekkingVandaag", ontdekkingVandaag.modellen);
      runLog.regel("aiVerbruik", `Bron toevoegen/herstellen heeft vandaag al gebruikt: ${geminiLimieten.verbruikTekst(ontdekkingVandaag)}.`);
    }
  } catch {
    // alleen een extra regel in het logboek
  }
  if (apiKey && !deps.scrape) {
    // Eén keer per run: welke modellen kent Google voor dit account? Een reservemodel dat niet
    // bestaat wordt overgeslagen. Een fout hier stopt niets.
    const ontdekt = await ontdekModellen(apiKey);
    if (ontdekt) {
      runLog.zet("ai", "modellenBeschikbaar", ontdekt.tekstmodellen);
      runLog.regel("ai", `Google kent ${ontdekt.aantal} modellen; Flash/Pro: ${ontdekt.tekstmodellen.join(", ")}.`);
    }
  }
  if (status.gemini.dag !== quotaDag) {
    status.gemini = { dag: quotaDag, gebruikt: 0 };
  }
  // Negeer een algemene blokkade uit oudere versies. Gemini bewaakt elk model apart.
  const wachtLicht = () => wachtTotVoor("licht");
  const wachtZwaar = () => wachtTotVoor("zwaar");

  const regionaal = bronnen.filter((b) => b.categorie !== "landelijk" && b.type !== "rechtspraak-api");
  const ronde = runnerHerstel.maakRonde(env, await runnerHerstel.lees(env));
  const { uitstel } = require("./gereedschap/browsers");
  const gepland = [];
  for (const b of regionaal) {
    if (!isAanDeBeurt(b, status, nu, inst.alles)) continue;
    const reden = uitstel(b, env);
    if (!reden) {
      gepland.push(b);
      continue;
    }
    const vorig = status.bronnen[b.id] || {};
    const sinds = vorig.browserUitgesteld?.sinds || nu.toISOString();
    status.bronnen[b.id] = { ...vorig, browserUitgesteld: { sinds, route: b.ophaalroute } };
    (samenvatting.browserUitgesteld ||= []).push(b.id);
    runLog.regel("bronnen", "[" + b.id + "] " + reden);
    console.warn("[" + b.id + "] " + reden);
  }
  const ophalen = ronde.selecteer(gepland);
  const teScrapen = env.NHANP_UITVOER ? ophalen : gepland;
  console.log(
    `${teScrapen.length} van ${regionaal.length} regionale bronnen aan de beurt` +
      `${
        bronnen.length > regionaal.length
          ? ` (${bronnen.length - regionaal.length} landelijke bron(nen) doen niet mee)`
          : ""
      }.`
  );
  const zonderRubriek = bronnen.filter((b) => !isBekendeBron(b.id)).map((b) => b.id);
  for (const id of zonderRubriek) {
    console.warn(
      `[${id}] Heeft geen profiel in zijn bronbestand: rubriek Overig, geen AI-kop, agendafilter uit. Voeg een profiel toe aan gemeenten/<map>/bronnen/${id}.json.`
    );
  }

  logFase("NH-ANP 2 — Scrapen");
  const startScrapen = Date.now();

  const teScrapenEffectief = teScrapen.map((b) => {
    const effectief = metInhaalvenster({ ...gedeeld.effectieveBron(b) }, status.bronnen[b.id], nu, status.gegenereerdOp);
    if (effectief.soort === "agenda") effectief.maxVooruitDagen = AGENDA_MAX_VOORUIT_DAGEN_NHANP;
    return effectief;
  });

  // Een bron die een fout geeft, levert een lege lijst op en lijkt dan op een bron zonder
  // nieuws. Hier houden we de fouten apart, zodat de status en het logboek ze kunnen noemen.
  // Twee bronnen van informatie: opFout (scrapen gooide een fout of liep op de tijdslimiet)
  // en de console.error-regels van de scrapers zelf (die vangen hun eigen fout vaak op).
  const scrapeFouten = new Map(); // bron-id -> { bericht, duurSec }
  const registreerScrapeFout = (bron, fout, duurSec) => {
    scrapeFouten.set(bron.id, {
      bericht: kortTekst(`${fout.message}${oorzaakTekst(fout)}`, 250), duurSec,
      ...(fout.reserveMislukt ? { reserveMislukt: fout.reserveMislukt } : {}),
    });
  };
  const detailDiagnostiekPerBron = {}; // bestaande statistieken van artikelpagina's, per fase
  const verwerkingsDiagnostiekPerBron = {}; // aantallen per stap in de nieuwsverwerking
  for (const bron of teScrapen) verwerkingsDiagnostiekPerBron[bron.id] = {};
  const meetOfficieel = gemeentenModule.STANDAARD_GEMEENTE === "regio" && !deps.scrape;
  const apiBronnen = meetOfficieel ? bronnen.filter(b => b.type === "rechtspraak-api") : [];
  for (const b of apiBronnen) verwerkingsDiagnostiekPerBron[b.id] = {};
  const meetVerwerkingsfase = (fase, items) => {
    const aantallen = {};
    for (const item of items || []) {
      if (!item || !item.bronId) continue;
      aantallen[item.bronId] = (aantallen[item.bronId] || 0) + 1;
    }
    for (const id of Object.keys(verwerkingsDiagnostiekPerBron)) {
      const diagnose = verwerkingsDiagnostiekPerBron[id] || (verwerkingsDiagnostiekPerBron[id] = {});
      diagnose[fase] = aantallen[id] || 0;
    }
  };
  const voegDetailDiagnostiekToe = (fase, resultaat) => {
    if (!resultaat || !resultaat.perBron || typeof resultaat.perBron !== "object") return;
    for (const [id, statistiek] of Object.entries(resultaat.perBron)) {
      if (!statistiek || typeof statistiek !== "object") continue;
      const getal = (sleutel) => Number.isFinite(Number(statistiek[sleutel])) ? Number(statistiek[sleutel]) : 0;
      detailDiagnostiekPerBron[id] ||= {};
      detailDiagnostiekPerBron[id][fase] = {
        totaal: getal("totaal"), opgehaald: getal("opgehaald"), metTekst: getal("metTekst"),
        geenTekst: getal("geenTekst"), fouten: getal("fouten"), overgeslagen: getal("overgeslagen"), metFoto: getal("metFoto"),
        ...(getal("rssZonderVerzoek") ? { rssZonderVerzoek: getal("rssZonderVerzoek") } : {}),
        ...(getal("rssNaFout") ? { rssNaFout: getal("rssNaFout") } : {}),
        ...(statistiek.foutredenen ? { foutredenen: { ...statistiek.foutredenen } } : {}),
        ...(getal("naVerbindingsstop") ? { naVerbindingsstop: getal("naVerbindingsstop") } : {}),
        ...(statistiek.verbindingssignalen?.length ? { verbindingssignalen: statistiek.verbindingssignalen } : {}),
      };
    }
  };
  const actionsRunUrl = env.GITHUB_RUN_ID && env.GITHUB_REPOSITORY
    ? String(env.GITHUB_SERVER_URL || "https://github.com").replace(/\/+$/, "") + "/" + env.GITHUB_REPOSITORY + "/actions/runs/" + env.GITHUB_RUN_ID
    : null;
  leesverslag.vergeetGelezen(teScrapen.map((b) => b.id)); // meldingen "lijst gelezen" beginnen elke run leeg
  // Bronnen zonder datums (datumModus "eerste-gezien"): welke berichten zijn al gezien? Zie basis/eerste-gezien.js.
  const gezienStaat = eersteGezien.leesStaat(await leesJson("gezien.json", null));
  const { resultaat: ruwe, regelsPerBron: scraperFouten } = ophalen.length
    ? await vangBronFouten(new Set(teScrapen.map((b) => b.id)), () =>
        scrape(teScrapenEffectief.filter(b => !ronde.bewaard.has(b.id)), {
          meet: ronde.meet,
          parallel: SCRAPE_PARALLEL,
          timeoutMs: SCRAPE_TIMEOUT_MS,
          eersteGezien: gezienStaat,
          nu,
          opFout: registreerScrapeFout,
        })
      )
    : { resultaat: [], regelsPerBron: new Map() };

  // Een tijdelijke fout (time-out, serverfout, even geen verbinding) lost zich vaak zelf op.
  // Bronnen die daardoor niets opleverden krijgen één nieuwe poging, na een pauze. Fouten die een
  // nieuwe poging niet oplost (geblokkeerd, verdwenen, pagina veranderd) slaan we over.
  const pogingenPerBron = new Map(); // bron-id -> aantal pogingen (alleen als er opnieuw is geprobeerd)
  const aantalPerBron = {};
  for (const b of ruwe) aantalPerBron[b.bronId] = (aantalPerBron[b.bronId] || 0) + 1;
  const foutTekstVan = (id) => {
    if (scrapeFouten.has(id)) return scrapeFouten.get(id).bericht;
    if (leesverslag.lijstFout(id)) return leesverslag.lijstFout(id);
    const eigen = scraperFouten.get(id);
    return !aantalPerBron[id] && eigen && eigen.length ? eigen[0] : null;
  };
  const herprobeer = teScrapenEffectief
    .filter((b) => {
      if (ronde.herstel.has(b.id)) return false;
      if (!aantalPerBron[b.id] && foutTekstVan(b.id) && ronde.directOverdragen(b, blokkadeVoor)) {
        console.log("[" + b.id + "] Herhaalde verbindingsfout. Herkansing op de tweede runner.");
        return false;
      }
      const tekst = foutTekstVan(b.id);
      return tekst && classificeer(tekst).tijdelijk;
    })
    .slice(0, inst.herpogingMax);
  if (herprobeer.length) {
    console.log(`${herprobeer.length} bron(nen) kregen een tijdelijke fout; nieuwe poging over ${Math.round(inst.herpogingWachtMs / 1000)}s: ${herprobeer.map((b) => b.id).join(", ")}.`);
    await (deps.pauze || pauzeer)(inst.herpogingWachtMs);
    const ids = new Set(herprobeer.map((b) => b.id));
    for (const id of ids) {
      scrapeFouten.delete(id);
      scraperFouten.delete(id);
      pogingenPerBron.set(id, 2);
    }
    const metOpslag = new Set([...ids].filter(id => leesverslag.lijstFout(id) && aantalPerBron[id]));
    leesverslag.vergeetGelezen(ids);
    const tweede = await vangBronFouten(ids, () =>
      scrape(herprobeer, {
        meet: ronde.meet,
        parallel: SCRAPE_PARALLEL,
        timeoutMs: SCRAPE_TIMEOUT_MS,
        eersteGezien: gezienStaat,
        nu,
        opFout: registreerScrapeFout,
      })
    );
    // De tweede poging bouwt de resultaten opnieuw op, inclusief eerder bewaarde besluiten.
    // Bij een afgebroken poging zonder resultaat blijft de eerste lokale kopie beschikbaar.
    const vervangen = new Set(tweede.resultaat.map(b => b.bronId).filter(id => metOpslag.has(id)));
    if (vervangen.size) {
      for (let i = ruwe.length - 1; i >= 0; i--) {
        if (vervangen.has(ruwe[i].bronId)) ruwe.splice(i, 1);
      }
    }
    ruwe.push(...tweede.resultaat);
    for (const [id, regels] of tweede.regelsPerBron) scraperFouten.set(id, regels);
    const gelukt = [...ids].filter((id) => !leesverslag.lijstFout(id) && tweede.resultaat.some((b) => b.bronId === id)).length;
    runLog.tel("bronnen", "nieuwePoging", ids.size);
    runLog.tel("bronnen", "nieuwePogingGelukt", gelukt);
    runLog.regel("bronnen", `Nieuwe poging na een tijdelijke fout: ${gelukt} van ${ids.size} bron(nen) leverden nu wel iets op.`);
  }
  const overdracht = [teScrapen, ruwe, scrapeFouten, scraperFouten, pogingenPerBron, gedeeld.afgeleideAgenda];
  if (env.NHANP_UITVOER) {
    await ronde.schrijf(...overdracht, blokkadeVoor);
    return;
  }
  ronde.voegSamen(...overdracht);

  // De officiële Rechtspraak-API verzamelt uitspraken vóór de nieuwsfilters en Gemini.
  // De juridische lijst blijft apart opgeslagen; alleen lokaal relevante rechtbank- en RvS-zaken
  // worden als ruwe nieuwsberichten aan dezelfde verwerking toegevoegd.
  let officieleBronnenUit = null;
  if (meetOfficieel) {
    try {
      officieleBronnenUit = await officieleBronnen.verzamelOfficieleBronnen({
        nu,
        gemeenten: gemeentenModule.gemeentenMenu(),
        staat: await leesJson("officiele-bronnen-staat.json", {}),
        recht: await leesJson("recht.json", { items: [] }),
      });
      await schrijfJson("officiele-bronnen-staat.json", officieleBronnenUit.staat);
      await schrijfJson("recht.json", officieleBronnenUit.recht);
      const uitspraakNieuws = Array.isArray(officieleBronnenUit.uitspraakNieuwsberichten)
        ? officieleBronnenUit.uitspraakNieuwsberichten
        : [];
      ruwe.push(...uitspraakNieuws);
      samenvatting.officieleBronnen = officieleBronnenUit.statistiek;
      runLog.zet("officiele-bronnen", "statistiek", officieleBronnenUit.statistiek);
      console.log("Officiële Rechtspraak-bronnen: " + JSON.stringify({
        rechtbankNoordHollandNieuws: officieleBronnenUit.statistiek.rechtbankNoordHollandNieuws,
        raadVanStateNieuws: officieleBronnenUit.statistiek.raadVanStateNieuws,
        nieuwsitemsVoorVerwerking: uitspraakNieuws.length,
      }));
    } catch (fout) {
      officieleBronnenUit = null;
      console.error("Officiële Rechtspraak-bronnen mislukten (NH-ANP gaat door zonder deze uitspraken): " + (fout.stack || fout.message));
    }
  }

  // API-profielen staan buiten de gewone scrapeplanning. Hun status komt
  // uit de zojuist opgehaalde index, vóór tijd-, regio- en deduplicatiefilters.
  leesverslag.vergeetGelezen(apiBronnen.map(b => b.id));
  for (const b of apiBronnen) {
    const meting = officieleBronnenUit?.lijsten?.[b.id];
    if (!Number.isSafeInteger(meting?.rijen) || meting.fout) {
      scrapeFouten.set(b.id, { bericht: kortTekst(meting?.fout || "Geen lijstmeting van de officiële API.", 250), duurSec: null });
    } else {
      leesverslag.meldGelezen(b.id, meting.rijen);
      if (meting.detailFouten) scraperFouten.set(b.id, [meting.detailFouten + " uitspraakdetails konden niet worden gelezen."]);
    }
  }
  const gecontroleerd = [...teScrapen, ...apiBronnen];
  meetVerwerkingsfase("opgehaald", ruwe);
  logDuur(startScrapen, `Scrapen van ${teScrapen.length} bronnen`);
  if (teScrapen.some((b) => eersteGezien.isEersteGezien(b))) {
    try {
      await schrijfJson("gezien.json", gezienStaat);
    } catch (fout) {
      console.warn(`gezien.json schrijven mislukte (NH-ANP gaat door; bronnen zonder datums kunnen morgen berichten opnieuw als nieuw zien): ${fout.message}`);
    }
  }

  // Bronnen met datumVanDetail: de datum komt van de berichtpagina. Bronnen met de datumketen (datumAanvullen): alleen berichten
  // zonder datum in de lijst gaan naar hun berichtpagina. Dit moet vóór elk filter op leeftijd.
  const metDetailStap = (b) => b.datumVanDetail || (Array.isArray(b.datumAanvullen) && b.datumAanvullen.includes("detail"));
  if (teScrapenEffectief.some(metDetailStap)) {
    try {
      const uit = await detailDatum.vulDatumsUitDetail(ruwe, teScrapenEffectief, await leesJson(detailDatum.BESTAND, { items: {} }), {
        haalHtml: deps.haalDetailHtml,
        pauzeMs: deps.detailPauzeMs,
        nu,
      });
      await schrijfJson(detailDatum.BESTAND, uit.geheugen);
      for (const [id, s] of Object.entries(uit.perBron)) {
        const regel = `[${id}] Datum van de berichtpagina: ${s.metDatum} van ${s.totaal} met datum, ${s.opgehaald} pagina('s) geopend, ${s.fouten} fout(en), ${s.uitgesteld} uitgesteld.`;
        console.log(regel);
        const bronConfig = teScrapenEffectief.find((x) => x.id === id);
        if (s.metDatum === 0 && bronConfig && bronConfig.datumVanDetail) runLog.regel("bronnen", `${regel} Deze bron levert zo niets op: is de berichtpagina veranderd?`);
      }
    } catch (fout) {
      console.warn(`Datums van berichtpagina's ophalen mislukte (NH-ANP gaat door): ${fout.stack || fout.message}`);
    }
  }

  // De laatste stap van de datumketen: berichten die na de lijst en de berichtpagina nog geen datum hebben, krijgen de datum
  // van de eerste keer dat ze op de lijst stonden. Berichten met een datum veranderen niet. Zie basis/eerste-gezien.js.
  const ketenBronnen = teScrapenEffectief.filter((b) => eersteGezien.isAanvullend(b));
  if (ketenBronnen.length) {
    try {
      for (const b of ketenBronnen) {
        const r = eersteGezien.verwerkAanvullend({ bron: b, berichten: ruwe.filter((x) => x.bronId === b.id), staat: gezienStaat, nu });
        if (r.gedateerd) console.log(`[${b.id}] Datumketen: ${r.gedateerd} bericht(en) zonder datum kregen de datum van de eerste keer gezien.`);
        if (r.soort === "herbasis") console.log(`[${b.id}] Datumketen: ${r.overgeslagen} nieuwe berichten zonder datum (meer dan ${eersteGezien.MAX_NIEUW_PER_RUN}): de site is waarschijnlijk veranderd, er is niets gedateerd.`);
      }
      await schrijfJson("gezien.json", gezienStaat);
    } catch (fout) {
      console.warn(`De datumketen (eerste gezien) mislukte (NH-ANP gaat door): ${fout.message}`);
    }
  }

  const bronPerId = Object.fromEntries(
    bronnen.map((b) => {
      const effectief = metInhaalvenster({ ...gedeeld.effectieveBron(b) }, status.bronnen[b.id], nu, status.gegenereerdOp);
      if (effectief.soort === "agenda") effectief.maxVooruitDagen = AGENDA_MAX_VOORUIT_DAGEN_NHANP;
      return [b.id, effectief];
    })
  );

  const gevondenPerBron = {};
  const ruwePerBron = {};
  for (const b of ruwe) {
    gevondenPerBron[b.bronId] = (gevondenPerBron[b.bronId] || 0) + 1;
    (ruwePerBron[b.bronId] = ruwePerBron[b.bronId] || []).push(b);
  }
  // Een bron telt als "mislukt" als scrapen een fout gaf, of als hij niets opleverde en de
  // scraper zelf een foutregel schreef. Een foutregel naast gevonden berichten (bijvoorbeeld
  // een detailpagina die niet lukte) is een melding, geen mislukte bron.
  const foutPerBron = new Map();
  const meldingenMetBerichten = [];
  for (const bron of gecontroleerd) {
    const gevonden = gevondenPerBron[bron.id] || 0;
    const eigen = scraperFouten.get(bron.id);
    if (scrapeFouten.has(bron.id)) foutPerBron.set(bron.id, scrapeFouten.get(bron.id));
    else if (leesverslag.lijstFout(bron.id)) foutPerBron.set(bron.id, { bericht: leesverslag.lijstFout(bron.id), duurSec: null });
    else if (gevonden === 0 && eigen && eigen.length) foutPerBron.set(bron.id, { bericht: eigen[0], duurSec: null });
    else if (gevonden > 0 && eigen && eigen.length) meldingenMetBerichten.push({ id: bron.id, gevonden, bericht: eigen[0] });
  }

  // Een BEWUSTE blokkade (bot-controle, firewall) is iets anders dan een storing: ze gaat niet vanzelf over. Daarom bewaren we per
  // bron het oordeel, het bewijs en hoe lang het al duurt. Bron van het oordeel: het register uit haalOp (gestructureerd, met de
  // headers van het antwoord); zonder dat, een zekere zin in de bewaarde foutmelding. Een kale 403 telt hier niet mee.
  const blokkadeVan = (bron, fout, vorig) => {
    if (!fout) return null;
    // Alleen als de foutmelding zelf een weigering noemt, anders kan een time-out aan de blokkade van een andere pagina op dezelfde site blijven plakken.
    const weigering = /HTTP (401|403|429|5\d\d)\b|bot-controle|firewall/i.test(String(fout.bericht));
    const nu_ = (weigering ? ronde.bewaard.get(bron.id)?.blokkade || blokkadeVoor(bron.url) : null) || blokkadeModule.blokkadeUitTekst(fout.bericht);
    if (!nu_ || !blokkadeModule.isVasteBlokkade(nu_)) return null;
    const zelfde = vorig.blokkade && vorig.blokkade.soort === nu_.soort;
    return {
      soort: nu_.soort,
      leverancier: nu_.leverancier || null,
      zekerheid: nu_.zekerheid || null,
      bewijs: nu_.bewijs || null,
      ...(nu_.routes ? { routes: nu_.routes } : {}),
      sinds: zelfde ? vorig.blokkade.sinds : nu.toISOString(),
      laatstGezien: nu.toISOString(),
      opeenvolgend: (zelfde ? vorig.blokkade.opeenvolgend || 0 : 0) + 1,
    };
  };

  const vorigeInhaalpoging = new Map(gecontroleerd.map(b => [b.id, status.bronnen[b.id]?.diagnostiek?.agenda?.inhaalpoging || 0]));
  const vorigeKwaliteit = new Map(gecontroleerd.map(b => [b.id, status.bronnen[b.id]?.diagnostiek?.kwaliteit]));
  const lijstGezien = {}; // bron-id -> aantal rijen dat de scraper in de lijst zag (alleen bronnen die dat melden)
  for (const bron of gecontroleerd) {
    const vorig = status.bronnen[bron.id] || {};
    const gevonden = gevondenPerBron[bron.id] || 0;
    const fout = foutPerBron.get(bron.id);
    const blokkade = blokkadeVan(bron, fout, vorig);
    const meldingen = (scraperFouten.get(bron.id) || []).slice(0, 3);
    const filter = !fout && leesverslag.filterVoor(bron.id);
    const api = officieleBronnenUit?.lijsten?.[bron.id];
    // Onderscheid tussen scrape, een gelezen maar lege lijst en fouten naast gevonden berichten.
    const uitkomst = fout
      ? "scrape-fout"
      : gevonden > 0
        ? (meldingen.length ? "berichten-met-meldingen" : "berichten-gevonden")
        : bron.soort === "agenda" && leesverslag.isWeekrooster(bron.id) && !meldingen.length
          ? "weekrooster"
        : bron.type === "rss" && leesverslag.neemGelezen(bron.id) === 0 && !meldingen.length
          ? "feed-leeg"
        : api?.rijen === 0 || filter?.bevestigdLeeg ? "lijst-bevestigd-leeg"
        : filter?.voor && filter.na === 0 ? "lijst-gefilterd"
        : eersteGezien.isEersteGezien(bron) && (leesverslag.neemGelezen(bron.id) || 0) > 0 && !meldingen.length
          ? "lijst-gelezen-geen-nieuwe-links"
          : leesverslag.meldtLijst(bron.type) && (leesverslag.neemGelezen(bron.id) || 0) > 0
          ? "lijst-gelezen-geen-resultaten"
          : meldingen.length
            ? "melding-zonder-resultaten"
            : "geen-resultaten";
    // Kon de scraper de lijst lezen? Dat staat los van de vraag of er nieuws was (zie basis/leesverslag.js).
    // Geen melding (fout, time-out, lege pagina) telt als 0 rijen.
    const meldtLijst = leesverslag.meldtLijst(bron.type) || eersteGezien.isEersteGezien(bron);
    const gezien = meldtLijst ? Math.max(leesverslag.neemGelezen(bron.id) || 0, filter?.voor || 0) : 0;
    const gelezen = !fout && (gezien > 0 || api?.rijen === 0 || filter?.bevestigdLeeg);
    if (meldtLijst) lijstGezien[bron.id] = gezien;
    // Ritme (basis/bronritme.js): hoeveel NIEUWE berichten plaatst deze bron? Vaste bronnen (agenda, nooitVertragen)
    // worden niet verschoven. Een mislukte scrape laat het ritme ongemoeid.
    let ritmeNu = vorig.ritme;
    if (!bronritme.vastRitme(bron)) {
      const r = bronritme.bijwerk({ vorig: vorig.ritme, items: ruwePerBron[bron.id] || [], gelukt: !fout, nu });
      ritmeNu = r.ritme || undefined;
      if (r.veranderd) {
        runLog.tel("bronnen", "ritmeVeranderd");
        runLog.regel("bronnen", `[${bron.id}] ritme: ${r.van} -> ${r.naar} (${r.reden}).`);
        console.log(`[${bron.id}] ritme: ${r.van} -> ${r.naar} (${r.reden}).`);
      }
    }
    const pogingTijd = ronde.bewaard.get(bron.id)?.tijd || nu.toISOString();
    status.bronnen[bron.id] = {
      laatsteScrape: pogingTijd,
      ...(!gevonden && bronPerId[bron.id]?.inhaalDagen ? { inhaalDagen: bronPerId[bron.id].inhaalDagen } : {}),
      ...(ritmeNu ? { ritme: ritmeNu } : {}),
      gevonden,
      diagnostiek: {
        laatstePoging: pogingTijd,
        uitkomst,
        ruweBerichten: gevonden,
        ...(!fout && leesverslag.rssHersteld(bron.id) ? { rssHtmlHersteld: true } : {}),
        ...(bron.type === "rss" && !fout && leesverslag.cacheDuur(bron.id) !== undefined
          ? { cacheDuurSec: leesverslag.cacheDuur(bron.id) } : {}),
        ...(bron.type === "rss" && !fout && leesverslag.cacheLeeftijd(bron.id) !== undefined
          ? { cacheLeeftijdSec: leesverslag.cacheLeeftijd(bron.id) } : {}),
        ...(bronPerId[bron.id]?.inhaalDagen ? { inhaalDagen: bronPerId[bron.id].inhaalDagen } : {}),
        ...(ruwePerBron[bron.id]?.[0]?.viaReserve ? { reserveLijst: ruwePerBron[bron.id][0].viaReserve } : {}),
        ...(fout?.reserveMislukt ? { reserveMislukt: fout.reserveMislukt } : {}),
        ...(leesverslag.kalenderVoor(bron.id) ? { kalender: leesverslag.kalenderVoor(bron.id) } : {}),
        ...(leesverslag.lijstFout(bron.id) && !leesverslag.kalenderVoor(bron.id) ? { uitOpslag: gevonden } : {}),
        ...(api?.zonderNummer ? { apiZonderNummer: api.zonderNummer } : {}),
        ...(api?.detailFouten ? { apiDetailFouten: api.detailFouten } : {}),
        ...(filter ? { filter } : {}),
        ...(meldtLijst ? { lijstRijen: gezien } : {}),
        pogingen: pogingenPerBron.get(bron.id) || 1,
        ...(ronde.herstel.has(bron.id) ? { runnerHerstel: true, verbinding: ronde.diagnose(bron.id) } : {}),
        meldingen,
        ...(actionsRunUrl ? { actionsRunUrl } : {}),
      },
      ...(meldtLijst
        ? {
            meldtLijst: true,
            gezien,
            ...(gelezen ? { laatsteLijstGelezen: pogingTijd } : vorig.laatsteLijstGelezen ? { laatsteLijstGelezen: vorig.laatsteLijstGelezen } : {}),
            opeenvolgendZonderLijst: gelezen ? 0 : (vorig.opeenvolgendZonderLijst || 0) + 1,
          }
        : {}),
      // Voor de bronstatus (kern/bronstatus): wanneer het voor het laatst werkte, en met welk bericht.
      // Het bericht blijft bewaard ook als het uit berichten.json is verlopen.
      ...(gevonden > 0 && !fout
        ? { laatsteSucces: pogingTijd, laatsteBericht: kiesVoorbeeld(ruwePerBron[bron.id]) }
        : {
            ...(vorig.laatsteSucces ? { laatsteSucces: vorig.laatsteSucces } : {}),
            ...(vorig.laatsteBericht ? { laatsteBericht: vorig.laatsteBericht } : {}),
          }),
      ...(pogingenPerBron.has(bron.id) ? { pogingen: pogingenPerBron.get(bron.id) } : {}),
      opeenvolgendLeeg: gevonden === 0 ? (vorig.opeenvolgendLeeg || 0) + 1 : 0,
      // opeenvolgendLeeg telt ook bronnen die stuk zijn. opeenvolgendFout telt alleen echte
      // fouten; laatsteFout blijft staan tot er een nieuwe fout komt.
      opeenvolgendFout: fout ? (vorig.opeenvolgendFout || 0) + 1 : 0,
      ...(fout
        ? { laatsteFout: { tijd: nu.toISOString(), bericht: fout.bericht, duurSec: fout.duurSec } }
        : vorig.laatsteFout
          ? { laatsteFout: vorig.laatsteFout }
          : {}),
      // Alleen aanwezig zolang de blokkade er is: een run zonder blokkade (storing, of gelukt) begint de teller opnieuw.
      ...(blokkade ? { blokkade } : {}),
    };
  }
  // Logboek: welke bronnen gaven een fout, en welke waren gewoon leeg?
  const leegZonderFout = gecontroleerd
    .filter((b) => !(gevondenPerBron[b.id] > 0) && !foutPerBron.has(b.id))
    .map((b) => b.id);
  runLog.tel("bronnen", "gescrapet", gecontroleerd.length);
  runLog.tel("bronnen", "fout", foutPerBron.size);
  runLog.tel("bronnen", "leegZonderFout", leegZonderFout.length);
  runLog.zet("bronnen", "leegZonderFoutLijst", leegZonderFout);
  // Van bronnen die hun lijst melden: hoeveel rijen zag de scraper? Bij 0 geeft de diagnostiek aan of de lijst aantoonbaar leeg was.
  runLog.zet("bronnen", "lijstGezien", lijstGezien);
  for (const [id, f] of foutPerBron) {
    const bl = status.bronnen[id].blokkade;
    if (bl) {
      // Eigen, vaste regel: zo is in het logboek met één blik te zien welke bronnen door een bewuste blokkade stuk zijn,
      // los van gewone storingen, en op welk bewijs dat oordeel rust.
      runLog.tel("bronnen", "blokkade");
      runLog.regel(
        "bronnen",
        `[${id}] BLOKKADE ${bl.leverancier || ""} ${bl.soort} (zekerheid: ${bl.zekerheid || "onbekend"}; ${bl.opeenvolgend}x achter elkaar, sinds ${bl.sinds.slice(0, 16)}): ${bl.bewijs || "geen bewijs bewaard"}`.replace(/\s+/g, " ")
      );
    }
    if (/^time-?out/i.test(f.bericht)) runLog.tel("bronnen", "timeOut");
    const duur = f.duurSec != null ? ` na ${f.duurSec}s` : "";
    runLog.regel("bronnen", `[${id}] scrapen mislukt${duur} (${status.bronnen[id].opeenvolgendFout}x achter elkaar): ${f.bericht}`);
    runLog.voorbeeld("bronnen", { bron: id, bericht: f.bericht, duurSec: f.duurSec, opeenvolgendFout: status.bronnen[id].opeenvolgendFout });
  }
  for (const m of meldingenMetBerichten) {
    runLog.tel("bronnen", "meldingMetBerichten");
    runLog.regel("bronnen", `[${m.id}] foutmelding van de scraper, maar wel ${m.gevonden} bericht(en) gevonden: ${m.bericht}`);
  }

  const opties = {
    // geenTekstOphalen: "Bron toevoegen" zet dit bij een bron waarvan de berichtpagina's geen tekst geven (alleen kop en link).
    nietOphalen: (b) =>
      gedeeld.GEEN_TEKSTOPHAAL_TYPES.has(bronPerId[b.bronId] && bronPerId[b.bronId].type) ||
      gedeeld.GEEN_TEKSTOPHAAL_BRONNEN.has(b.bronId) ||
      (bronPerId[b.bronId] && bronPerId[b.bronId].geenTekstOphalen === true),
    bronVoor: b => bronPerId[b.bronId],
    detailSelectorVoor: (b) => {
      const bron = bronPerId[b.bronId];
      return bron && bron.detailSelector ? bron.detailSelector : null;
    },
    // De foto-route die "Bron toevoegen" voor deze bron vastlegde (bron.foto.route); zonder route gebeurt er niets extra.
    fotoRouteVoor: (b) => {
      const bron = bronPerId[b.bronId];
      return bron && bron.foto && bron.foto.route ? bron.foto.route : null;
    },
  };

  logFase("NH-ANP 3 — Agenda: detailtekst voor het filter");
  const agendaBestand = await leesJson("agenda.json", { items: [] });
  const bestaandeAgenda = (Array.isArray(agendaBestand.items) ? agendaBestand.items : []).map(
    migreerAgendaItem
  );
  const teVerrijkenAgenda = wire.agendaTeVerrijken({
    ruweBerichten: ruwe,
    bronPerId,
    bestaand: bestaandeAgenda,
    max: inst.agendaDetailMax,
    nu,
  });
  console.log(
    `${teVerrijkenAgenda.length} agenda-item(s) krijgen een detailcontrole (maximaal ${inst.agendaDetailMax} unieke pagina’s).`
  );
  if (teVerrijkenAgenda.length) {
    try {
      const uniek = new Map(teVerrijkenAgenda.map(b => [b.bronId + "|" + b.url, b]));
      const detailUitslag = await haalTekst([...uniek.values()], opties);
      for (const b of teVerrijkenAgenda) {
        const detail = uniek.get(b.bronId + "|" + b.url);
        if (detail.detailUitgesteld || detail.detailVerbindingMislukt) continue;
        b.samenvatting = detail.samenvatting;
        if (detail.speeltijden) b.speeltijden = detail.speeltijden;
        b._verrijkt = true;
      }
      voegDetailDiagnostiekToe("agenda", detailUitslag);
    } catch (fout) {
      console.error(
        `Detailtekst voor de agenda ophalen mislukte (nieuwe poging bij de volgende agendaronde): ${
          fout.message
        }${oorzaakTekst(fout)}`
      );
    }
  }

  logFase("NH-ANP 4 — Nieuws: nieuwe en gewijzigde berichten");
  const berichtenBestand = await leesJson("berichten.json", { berichten: [] });
  // Samengestelde berichten (samengesteld.js) horen niet bij de gewone verwerking: ze worden
  // aan het eind uit data/samengesteld.json opnieuw in de stroom gezet.
  let bestaand = (Array.isArray(berichtenBestand.berichten) ? berichtenBestand.berichten : [])
    .filter((r) => r.bronId !== "samengesteld" && r.bronId !== "besluitenlijst" && r.bronId !== "verslag")
    .map(migreerBericht);
  const hersteldeTijden = await publicatietijd.herstelKaarten(bestaand, bronPerId,
    dag => tekstarchief.leesDag(path.join(gedeeld.DATA_MAP, "teksten"), dag));
  if (hersteldeTijden) runLog.tel("bronnen", "hersteldePublicatietijden", hersteldeTijden);

  // Opgeloste stroomstoringen (stroom-ernst.js): een storing die niet meer op de lijst staat en
  // waarvan de detailpagina zegt dat hij is opgelost, gaat uit de stroom. In tests (eigen scrape)
  // wordt niets opgehaald, tenzij de test zelf haalStoring meegeeft. Een fout stopt de run niet.
  const stroomAantallen = stroomErnst.aantallenUitScrape(ruwe, bronPerId);
  try {
    const haalStoring = deps.haalStoring || (deps.scrape ? null : (url) => haalOp(url, 2, { stil: true }));
    const o = await stroomErnst.verwijderOpgelost({
      bestaand,
      ruwe,
      bronPerId,
      haal: haalStoring,
      nu,
      gescraptBronnen: new Set(teScrapen.map((b) => b.id)),
    });
    bestaand = o.records;
    samenvatting.stroomOpgelost = o.stats;
    for (const w of o.verwijderd) console.log(`Stroomstoring uit de stroom gehaald (${w.reden}): ${w.url}`);
  } catch (fout) {
    console.error(`Opgeloste stroomstoringen weghalen mislukte (NH-ANP gaat door): ${fout.stack || fout.message}`);
  }
  const laatstePerUrl = new Map();
  for (const r of bestaand) {
    const sleutel = nieuwsSleutel(r.url);
    const v = laatstePerUrl.get(sleutel);
    if (!v || (r.versie || 1) > (v.versie || 1)) laatstePerUrl.set(sleutel, r);
  }

  const binnen = (b) => {
    const maxVooruit = bronPerId[b.bronId]?.soort === "agenda" ? AGENDA_MAX_VOORUIT_DAGEN_NHANP : 0;
    return binnenVenster(b.gepubliceerdOp, bronPerId[b.bronId], b.eindDatum, maxVooruit);
  };
  const uniekNaSamenvoegen = gedeeld.verwijderDubbelen(ruwe);
  meetVerwerkingsfase("uniekNaSamenvoegen", uniekNaSamenvoegen);
  const naAgendaFilter = uniekNaSamenvoegen.filter((b) => !gedeeld.isAgendaItem(b));
  meetVerwerkingsfase("naAgendaFilter", naAgendaFilter);
  const binnenPublicatievenster = naAgendaFilter.filter(binnen);
  meetVerwerkingsfase("binnenPublicatievenster", binnenPublicatievenster);
  const nieuwsRuw = binnenPublicatievenster.filter((b) => gedeeld.nietInToekomst(b.gepubliceerdOp));
  meetVerwerkingsfase("naToekomstfilter", nieuwsRuw);

  const teTekst = [];
  for (const b of nieuwsRuw) {
    const vorige = laatstePerUrl.get(nieuwsSleutel(b.url));
    if (!vorige) {
      teTekst.push(b);
      continue;
    }
    const jong = nu.getTime() - new Date(vorige.eerstGezienOp).getTime() < 24 * UUR_MS;
    const lang =
      nu.getTime() - new Date(vorige.gecontroleerdOp || vorige.eerstGezienOp).getTime() >=
      inst.versieControleUren * UUR_MS;
    const mislukt =
      !vorige.seed &&
      (vorige.controle === null || vorige.controle === "ai-fout") &&
      !vorige.ai &&
      !vorige.analyse;
    // Eén extra kans binnen het gewone venster, ook als de lijsttekst al door AI ging.
    // Een bijgewerkt liveblog kan ouder zijn dan de gebruikelijke 24 uur.
    // Alleen een nieuwe publicatietijd na de vorige controle, binnen het
    // bestaande nieuwsvenster, mag de normale versiecontrole opnieuw starten.
    const nieuwereFeed = b.tekstBron === "rss" && vorige.bronId === b.bronId &&
      Date.parse(b.gepubliceerdOp) > Math.max(Date.parse(vorige.tijd), Date.parse(vorige.gecontroleerdOp || vorige.eerstGezienOp));
    if (((jong || nieuwereFeed) && lang) || mislukt || vorige.detailHerstel === true) teTekst.push(b);
  }
  meetVerwerkingsfase("detailNodig", teTekst);
  const teTekstGekapt = teTekst.slice(0, inst.tekstMax);
  meetVerwerkingsfase("detailBinnenLimiet", teTekstGekapt);
  console.log(
    `${nieuwsRuw.length} berichten in het venster; tekst nodig voor ${teTekstGekapt.length}${
      teTekst.length > teTekstGekapt.length ? ` (van ${teTekst.length}, de rest volgt)` : ""
    }.`
  );
  if (teTekstGekapt.length) {
    try {
      const detailUitslag = await haalTekst(teTekstGekapt, { ...opties, maxTekens: NIEUWS_MAX_TEKENS });
      voegDetailDiagnostiekToe("nieuws", detailUitslag);
    } catch (fout) {
      console.error(
        `Tekst ophalen mislukte onverwacht (de berichten gaan door met de lijstgegevens): ${
          fout.message
        }${oorzaakTekst(fout)}`
      );
    }
  }

  // De artikelkop kan inmiddels meer bewijs bevatten dan de feed zelf.
  for (const b of teTekstGekapt) publicatietijd.corrigeerFeed(b, bronPerId[b.bronId]?.rssKlok);
  const feedItems = await leesJson("feed.json", []);
  const {
    nieuwe,
    bijgewerkteControle,
    stats: planStats,
  } = wire.planBerichten({
    vensterBerichten: teTekstGekapt,
    feedItems: Array.isArray(feedItems) ? feedItems : [],
    bestaand,
    nu,
  });
  meetVerwerkingsfase("inBerichtplanning", nieuwe.map((n) => n.record));
  for (const b of gecontroleerd) {
    const d = status.bronnen[b.id]?.diagnostiek;
    if (!d || b.soort === "agenda") continue;
    const meting = publicatietijd.meet(ruwePerBron[b.id] || []);
    const eerste = nieuwe.map(n => n.record).filter(r => r.bronId === b.id && r.versie === 1 && !r.seed &&
      r.eerstGezienOp === nu.toISOString() && r.publicatie?.precisie === "minuut" && r.heeftTijd && r.opgehaaldOp);
    const minuten = eerste.map(r => Math.round((Date.parse(r.opgehaaldOp) - Date.parse(r.tijd)) / 60000))
      .filter(m => Number.isFinite(m) && m >= 0);
    d.publicatie = { ...meting, gemeten: minuten.length, langsteMinuten: minuten.length ? Math.max(...minuten) : null };
    if (meting.toekomst || d.publicatie.langsteMinuten > 60) {
      runLog.regel("bronnen", "[" + b.id + "] Controleer publicatietijden " + JSON.stringify(d.publicatie));
    }
  }
  meetVerwerkingsfase("ongewijzigd", bijgewerkteControle);
  console.log(
    `Berichten: ${planStats.nieuw} nieuw, ${planStats.update} nieuwe versie(s), ${
      planStats.opnieuw
    } opnieuw voor AI, ` +
      `${planStats.ongewijzigd} ongewijzigd${
        bestaand.length === 0 ? `, ${planStats.seed} kale signalen uit de feed (eerste run)` : ""
      }.`
  );
  samenvatting.berichten = planStats;

  logFase("NH-ANP 5 — Meldingen en analyses");
  let verwerkt = nieuwe.map((n) => n.record);
  const run = { verzoeken: 0 };
  let kwaliteitRun = null;

  if (wachtLicht()) {
    console.warn(
      `Lichte modellen wachten tot ${wachtLicht()}. De berichten houden hun tag en checklist uit trefwoorden en patronen.`
    );
  } else {
    // Belangrijke berichten eerst; routine alleen als er ruimte over is.
    const wacht = wire.sorteerVoorAI(nieuwe.filter((n) => n.invoer));
    const cap = wacht.length; // aantal VERZOEKEN; in de praktijk minder, door het bundelen

    if (!apiKey) {
      if (wacht.length) console.log(`Geen API-sleutel: ${wacht.length} bericht(en) blijven kop + link (tag en checklist uit trefwoorden).`);
    } else if (wacht.length === 0) {
      console.log("Niets te schrijven.");
    } else {
      console.log(
        `AI voor ${wacht.length} bericht(en), ${BATCH_GROOTTE} per verzoek ` +
          `(vandaag al ${status.gemini.gebruikt} verzoeken; prompt ${PROMPT_VERSIE_WIRE}).`
      );
      const resultaten = await schrijf(
        wacht.map((n) => n.invoer),
        apiKey,
        cap,
        { tags: tagsVoorPrompt(RUBRIEKEN) }
      );

      // Het quotum telt beantwoorde verzoeken. Een eigen schrijf-functie (bijvoorbeeld
      // in een test) die dat niet meldt, wordt per geslaagd bericht geteld.
      const verzoeken =
        typeof resultaten.verzoeken === "number"
          ? resultaten.verzoeken
          : [...resultaten.values()].filter((r) => r.melding || r.onvoldoende).length;
      status.gemini.gebruikt += verzoeken;
      run.verzoeken += verzoeken;

      const quotaHit = [...resultaten.values()].find((r) => r.status === 429);
      if (quotaHit) {
        console.warn(`AI-quotum bereikt. Andere modellen houden hun eigen wachttijd`);
      }

      const bijId = new Map(nieuwe.map((n) => [n.record.id, n]));
      verwerkt = nieuwe.map((n) => {
        const x = bijId.get(n.record.id);
        return x.invoer ? wire.verwerkMelding(x, resultaten.get(x.invoer.id)) : x.record;
      });
      const telling = {};
      for (const r of verwerkt) if (r.controle) telling[r.controle] = (telling[r.controle] || 0) + 1;
      console.log(`Controle-uitkomsten: ${JSON.stringify(telling)}`);

      kwaliteitRun = kwaliteitVan(nieuwe, verwerkt, resultaten);
      logAiFouten(nieuwe, resultaten, runLog);
    }
  }
  const tagTelling = {};
  for (const r of verwerkt) {
    const sleutel = r.tagBron || "onbekend";
    tagTelling[sleutel] = (tagTelling[sleutel] || 0) + 1;
  }
  console.log(`Tags van nieuwe berichten, naar herkomst van de keuze: ${JSON.stringify(tagTelling)}`);

  let records = wire.voegBerichtenSamen(bestaand, [...verwerkt, ...bijgewerkteControle], nu);

  // Bronnen met alleenAgenda (De Orkaan): de berichten worden net als alle andere opgehaald en
  // geanalyseerd, maar zijn GEEN nieuws: ze leveren alleen agendapunten en termijnen op (NH-ANP 8).
  // Het veld alleenAgenda op het record zorgt dat de site ze weglaat (script.js) en dat
  // clusters, alerts en de rood-kandidaten ze overslaan. Voor de dossiers tellen ze WEL mee (signalering).
  // De vlag staat op het record zelf,
  // dus ook als de bron later uit de lijst gaat blijven oude records verborgen.
  const nieuwsRecord = (r) => !r.alleenAgenda;
  records = records.map((r) =>
    bronPerId[r.bronId] && bronPerId[r.bronId].alleenAgenda && !r.alleenAgenda ? { ...r, alleenAgenda: true } : r
  );

  logFase("NH-ANP 5b — Agenda-signalering (poort, daarna AI)");
  let agendaVoortgang = agendaSignalering.leesVoortgang(await leesJson("agenda-voortgang.json", null));
  try {
    const aiWacht = wachtLicht();
    const agendaCap = inst.agendaCap;
    let aiReden = null;
    if (!deps.signaleerAgenda && deps.scrape) aiReden = "test"; // tests geven zelf een AI mee of draaien zonder
    else if (!deps.signaleerAgenda && !apiKey) aiReden = "geen-sleutel";
    else if (aiWacht) aiReden = "quotum";
    else if (agendaCap === 0) aiReden = "uit";

    const archiefMap = path.join(gedeeld.DATA_MAP, "teksten");
    const uit = await agendaSignalering.draaiAgendaSignalering({
      nieuwe,
      records,
      voortgang: agendaVoortgang,
      nu,
      aiReden,
      cap: agendaCap,
      wachtMs: inst.agendaWachtMs,
      signaleer: deps.signaleerAgenda || ((items, opties) => agendaAI.signaleerAgendapunten(items, apiKey, opties.cap, opties)),
      haalArchiefTekst: async (entry) => {
        try {
          const dag = await tekstarchief.leesDag(archiefMap, entry.publicatieDag);
          const item = dag.items[`n:${entry.url}`];
          return item && item.tekst ? item.tekst : null;
        } catch {
          return null;
        }
      },
      bewaarTeksten: (regels) => tekstarchief.voegToe(archiefMap, regels, { vandaag: kalenderdagAmsterdam(nu.toISOString()) }),
    });
    records = uit.records;
    agendaVoortgang = uit.voortgang;
    status.gemini.gebruikt += uit.verzoeken;
    run.verzoeken += uit.verzoeken;
    if (uit.quotum) {
      console.warn(`AI-quotum bereikt bij de agenda-stap. Andere modellen houden hun eigen wachttijd`);
    }
    samenvatting.agendaSignalering = uit.stats;
    for (const [naam, waarde] of Object.entries(uit.stats)) runLog.zet("agenda-stap", naam, waarde);
  } catch (fout) {
    console.error(`Agenda-signalering mislukte (de berichten blijven staan, agendapunten volgen later): ${fout.stack || fout.message}`);
  }

  // Rechtspraak-items gebruiken de kop-only AI-modus en hebben daarom geen agenda-invoer.
  // Bewaar hun volledige API-tekst apart, zodat de nieuwskaart de uitspraaktekst kan tonen.
  try {
    const rechtspraakTeksten = nieuwe
      .filter((n) => n.archief && n.record && n.record.url && n.archief.tekst)
      .map((n) => ({
        k: `n:${n.record.url}`,
        url: n.record.url,
        bron: n.record.bronNaam || null,
        versie: n.record.versie || 1,
        methode: "rechtspraak-api",
        kop: n.record.kop || n.archief.titel,
        datum: n.archief.gepubliceerdOp || n.archief.publicatieDag,
        tekst: n.archief.tekst,
      }));
    if (rechtspraakTeksten.length) {
      await tekstarchief.voegToe(path.join(gedeeld.DATA_MAP, "teksten"), rechtspraakTeksten, {
        vandaag: kalenderdagAmsterdam(nu.toISOString()),
      });
    }
  } catch (fout) {
    console.warn(`Volledige Rechtspraak-teksten archiveren mislukte (de nieuwsberichten blijven staan): ${fout.message}`);
  }

  logFase("NH-ANP 6 — Dubbel nieuws");
  let resterendeClusters = inst.clusterCap;
  const leesClusterDag = dag => tekstarchief.leesDag(path.join(gedeeld.DATA_MAP, "teksten"), dag);
  let clusterResultaat = {
    clusterVan: new Map(),
    clusters: new Map(),
    beslissingen: status.clusterBeslissingen,
    stats: {},
  };
  try {
    {
      const clusterRuimte = inst.clusterCap; // verzoeken
      const vraagAI = apiKey && !wachtLicht()
        ? async (paren) => {
            const gevraagd = paren.slice(0, clusterRuimte * ZELFDE_PER_VERZOEK);
            const antwoorden = await beslisZelfde(gevraagd, apiKey, clusterRuimte);
            const verzoeken =
              typeof antwoorden.verzoeken === "number"
                ? antwoorden.verzoeken
                : [...antwoorden.values()].filter((v) => v !== null).length;
            status.gemini.gebruikt += verzoeken;
            run.verzoeken += verzoeken;
            resterendeClusters = Math.max(0, clusterRuimte - Math.ceil(gevraagd.length / ZELFDE_PER_VERZOEK));
            if (antwoorden.quotum) {
              console.warn(`AI-quotum bereikt bij het clusteren. Andere modellen houden hun eigen wachttijd`);
            }
            return antwoorden;
          }
        : undefined;
      clusterResultaat = await bouwClusters(records.filter(nieuwsRecord), {
        nu,
        beslissingen: status.clusterBeslissingen,
        leesArchiefDag: leesClusterDag,
        vraagAI,
        maxAI: vraagAI ? clusterRuimte * ZELFDE_PER_VERZOEK : 0,
      });
      status.clusterBeslissingen = clusterResultaat.beslissingen;
    }
    records = pasClustersToe(records, clusterResultaat.clusterVan);
    console.log(`Clusters: ${JSON.stringify(clusterResultaat.stats)}`);
    samenvatting.cluster = clusterResultaat.stats;
  } catch (fout) {
    console.error(`Clusteren mislukte (de stroom blijft ongegroepeerd): ${fout.stack || fout.message}`);
  }

  logFase(`NH-ANP 7 — Alerts (modus ${inst.alertModus})`);
  try {
    const metAlert = new Map(bepaalAlerts(records.filter(nieuwsRecord), clusterResultaat, inst.alertModus, nu).map((r) => [r.id, r]));
    records = records.map((r) => metAlert.get(r.id) || r);
    const nAlerts = records.filter((r) => r.alert || r.alertKandidaat).length;
    samenvatting.alerts = nAlerts;
    for (const r of records.filter((x) => x.alert || x.alertKandidaat)) {
      const a = r.alert || r.alertKandidaat;
      console.log(`  ${a.niveau.toUpperCase()} ${a.categorie}: ${r.kop.slice(0, 70)} — ${a.reden}`);
    }
    console.log(
      `${nAlerts} alert(s)${inst.alertModus === "log" ? " (alleen gelogd, niet getoond)" : ""}.`
    );
  } catch (fout) {
    console.error(`Alerts bepalen mislukte (de stroom gaat door zonder alerts): ${fout.stack || fout.message}`);
  }

  logFase("NH-ANP 8 — Agenda opbouwen en opslaan");
  // De camerareeksen schrijft de camerascraper (scrapers/camera.js) deze run of een eerdere.
  const cameraBestand = await leesJson("camera/reeksen.json", { reeksen: [] });
  const cameraReeksen = Array.isArray(cameraBestand && cameraBestand.reeksen) ? cameraBestand.reeksen : [];
  const agenda = wire.bouwAgenda({
    ruweBerichten: ruwe,
    bronPerId,
    bestaand: bestaandeAgenda,
    berichtRecords: records,
    onvolledig: new Set(foutPerBron.keys()),
    cameraReeksen,
    nu,
  });
  let agendaItems = agenda.items;

  // Het evenementenregister en de AI-controle op eerste-keer- en jubileumclaims (verwerking/agenda-claim.js).
  // Een fout hier stopt de run niet: de agenda blijft dan op het oordeel van het woordfilter staan.
  try {
    const vandaagDag = kalenderdagAmsterdam(nu.toISOString());
    const register = leesRegister(await leesJson("evenementen-register.json", null));
    const heeftFilter = (bronId) => wire.agendaFilterVoor(bronId, bronPerId[bronId]) === "eerste-of-jubileum";

    // Tegenbewijs: zag NH-ANP dit evenement al maanden geleden? Dat gaat als bewijs mee naar de AI.
    const tegen = agendaClaim.zetTegenbewijs(agendaItems, (item) => register.zoekEerdere(item.kop, item.startDag, standaardFilter.minimaleAfstandDagen));
    agendaItems = tegen.items;
    runLog.tel("agenda-claim", "metTegenbewijs", tegen.aantal);

    const claimWacht = wachtLicht();
    const claimCap = inst.agendaClaimCap;
    let claimReden = null;
    if (!deps.beoordeelClaims && deps.scrape) claimReden = "test"; // tests geven zelf een AI mee of draaien zonder
    else if (!deps.beoordeelClaims && !apiKey) claimReden = "geen-sleutel";
    else if (claimWacht) claimReden = "quotum";
    else if (claimCap === 0) claimReden = "uit";

    const kandidaten = agendaClaim.kiesClaimKandidaten(agendaItems, { vandaag: vandaagDag, max: Math.max(1, claimCap) * claimAI.MAX_PER_VERZOEK });
    runLog.tel("agenda-claim", "kandidaten", kandidaten.length);
    if (kandidaten.length && claimReden) {
      runLog.zet("agenda-claim", "aiOvergeslagen", claimReden);
      console.log(`Agenda-claims: ${kandidaten.length} item(s) wachten op de AI-controle (${claimReden}); ze staan er met het oordeel van het woordfilter.`);
    } else if (kandidaten.length) {
      const beoordeel = deps.beoordeelClaims || ((items, opties) => claimAI.beoordeelAgendaClaims(items, apiKey, opties.cap));
      const oordelen = await beoordeel(kandidaten, { cap: claimCap, nu });
      const verzoeken = (oordelen && oordelen.verzoeken) || 0;
      status.gemini.gebruikt += verzoeken;
      run.verzoeken += verzoeken;
      if (oordelen && oordelen.quotum) {
        console.warn(`AI-quotum bereikt bij de agenda-claims. Andere modellen houden hun eigen wachttijd`);
      }
      const toegepast = agendaClaim.pasOordelenToe(agendaItems, oordelen, { nu });
      agendaItems = toegepast.items;
      for (const [naam, waarde] of Object.entries(toegepast.stats)) runLog.tel("agenda-claim", naam, waarde);
      for (const item of agendaItems) {
        const ai = item.relevantie && item.relevantie.ai;
        if (ai && ai.oordeel === "nee" && ai.op === nu.toISOString()) runLog.voorbeeld("agenda-claim", { kop: String(item.kop).slice(0, 80), gevonden: item.relevantie.woorden, reden: ai.reden }, 12);
      }
      console.log(`Agenda-claims: ${JSON.stringify(toegepast.stats)} (${verzoeken} verzoek(en)).`);
    }

    // Wat het woordfilter zelf uitsloot (agenda-filter.js), met reden, zodat je kunt zien of dat klopt.
    const genegeerd = agendaItems.filter((i) => i.relevantie && Array.isArray(i.relevantie.genegeerd) && i.relevantie.genegeerd.length);
    runLog.zet("agenda-filter", "dooruitsluitingGenegeerd", genegeerd.length);
    for (const i of genegeerd.slice(0, 12)) runLog.voorbeeld("agenda-filter", { kop: String(i.kop).slice(0, 80), woorden: i.relevantie.genegeerd[0].woorden, reden: i.relevantie.genegeerd[0].reden }, 12);

    // Pas daarna het register bijwerken, zodat een evenement zichzelf nooit als tegenbewijs vindt.
    const reg = register.verwerk(agendaItems, { vandaag: vandaagDag, bronnenMetFilter: heeftFilter });
    const opgeruimd = register.opruimen(vandaagDag, EVENEMENTEN_REGISTER_DAGEN);
    runLog.zet("agenda-register", "evenementen", register.aantal);
    runLog.tel("agenda-register", "nieuw", reg.nieuw);
    runLog.tel("agenda-register", "opgeruimd", opgeruimd);
    await fsp.mkdir(gedeeld.DATA_MAP, { recursive: true });
    await fsp.writeFile(path.join(gedeeld.DATA_MAP, "evenementen-register.json"), register.naarTekst(vandaagDag), "utf-8");
  } catch (fout) {
    console.error(`Agenda-claims en register mislukten (de agenda blijft op het oordeel van het woordfilter): ${fout.stack || fout.message}`);
  }

  // Koppelen op harde sleutels (adres, ECLI, zaaknummer, OLO): een bekendmaking,
  // de hoorzitting erover en het besluit dat eruit volgt. Een fout hier mag de
  // run niet stoppen; dan blijven de koppelingen uit de bron staan.
  try {
    const gekoppeld = koppelDossiers(records, agendaItems);
    records = gekoppeld.records;
    agendaItems = gekoppeld.agendaItems;
    samenvatting.koppel = gekoppeld.stats;
    console.log(`Koppelingen op harde sleutels: ${JSON.stringify(gekoppeld.stats)}`);
  } catch (fout) {
    console.error(`Koppelen mislukte (berichten en agenda blijven ongekoppeld): ${fout.stack || fout.message}`);
  }
  records = wire.koppelAgendaAanBerichten(records, agendaItems);
  samenvatting.agenda = agenda.stats;
  console.log(`Agenda: ${JSON.stringify(agenda.stats)}`);

  // De bewijsstukken van Rodi en Zaanstad.nieuws worden in de prioriteitsfase opgehaald; het
  // samengestelde nieuws (fase 9b) gebruikt ze ook.
  let bewijsItemsRun = [];

  // Prioriteit: de modus staat in NHANP_PRIORITEIT_MODUS (uit, schaduw, aan; standaard
  // schaduw = rekenen en loggen, niets kleuren). Niet bij de tests (die geven scrape mee).
  if (prioriteit && !deps.scrape) {
    logFase("NH-ANP 9 — Prioriteit (rood)");
    try {
      // De AI-controle (alleen tegenhouden, nooit rood maken) gebruikt het gewone
      // quotum van NH-ANP. Zonder sleutel, bij een quotumstop of zonder dagruimte
      // beslist de berekening alleen.
      const aiVeto =
        apiKey && prioriteit.maakAiVeto && (!wachtZwaar() || !wachtLicht())
          ? prioriteit.maakAiVeto({
              // De rode controle beslist het persalarm en draait zelden: sterk model (Flash),
              // met het lichte model als terugval. Lukt geen van beide, dan beslist de berekening.
              roep: (prompt, sleutel, maxTokens) => roepGeminiWire(prompt, sleutel, maxTokens, { klasse: "zwaar", terugval: "licht" }),
              apiKey,
              ruimte: Infinity,
              telVerzoeken: (n) => {
                status.gemini.gebruikt += n;
                run.verzoeken += n;
              },
              bijQuotum: () => runLog.tel("ai", "quotumPrioriteit"),
            })
          : null;
      // Bewijsstukken van de bronnen met lijst "bewijs" (nu Rodi en Zaanstad.nieuws): alleen als aandachtsbewijs voor
      // de routes naar rood, nooit nieuws of agenda. Een fout hier stopt niets.
      let bewijsItems = [];
      const prioInst = prioriteit.leesInstellingen(env);
      if (prioInst.bewijs && prioInst.routesModus !== "uit") {
        try {
          const bewijsMap = prioriteit.mapVan(env);
          const { staat, voor } = await bewijsModule.leesBewijsStaat(bewijsMap);
          const b = await bewijsModule.haalBewijs({ staat, nu });
          await bewijsModule.schrijfBewijsStaat(bewijsMap, b.staat, voor);
          bewijsItems = b.items;
          bewijsItemsRun = b.items;
          samenvatting.bewijs = b.stats;
          console.log(`Bewijsbronnen: ${JSON.stringify(b.stats)}`);
        } catch (fout) {
          console.error(`Bewijsbronnen ophalen mislukte (de routes rekenen met wat al bewaard is): ${fout.stack || fout.message}`);
        }
      }
      // De AI helpt bij het indelen van losse stukken in verhalen. Het quotum wordt pas bij de
      // aanroep bepaald, want de controle hierboven kan er al verzoeken van hebben gebruikt.
      const aiVerhaal =
        apiKey && prioriteit.maakAiVerhaal && !wachtLicht()
          ? (invoer, o) =>
              prioriteit.maakAiVerhaal({
                roep: roepGeminiWire,
                apiKey,
                ruimte: Infinity,
                telVerzoeken: (n) => {
                  status.gemini.gebruikt += n;
                  run.verzoeken += n;
                },
                bijQuotum: () => runLog.tel("ai", "quotumPrioriteit"),
              })(invoer, o)
          : null;
      const uit = await prioriteit.draaiPrioriteit({
        aiVeto,
        aiVerhaal,
        bewijs: bewijsItems,
        records,
        agendaItems,
        ruwe,
        nu,
        env,
        bronPerId,
        cameraReeksen,
        nietOphalen: (bronId) => opties.nietOphalen({ bronId }),
      });
      records = uit.records;
      agendaItems = uit.agendaItems;
      samenvatting.prioriteit = uit.stats;
      console.log(`Prioriteit: ${JSON.stringify(uit.stats)}`);
    } catch (fout) {
      console.error(`Prioriteit bepalen mislukte (NH-ANP gaat door zonder rood): ${fout.stack || fout.message}`);
    }
  }

  // Jubileum van 50, 75 of 100 jaar: rood op een vaste regel (jubileum.js), los van
  // de prioriteitsmodule en haar modus. Een fout hier stopt de run niet.
  try {
    const j = jubileum.pasJubileumRoodToe({ records, agendaItems, nu });
    records = j.records;
    agendaItems = j.agendaItems;
    samenvatting.jubileum = j.stats;
  } catch (fout) {
    console.error(`Jubileumregel mislukte (NH-ANP gaat door zonder jubileum-rood): ${fout.stack || fout.message}`);
  }

  // Stroomstoringen (stroom-ernst.js): rood vanaf 80% van de grootste storing tot nu toe, voor alle
  // gemeenten samen. De piek staat in data/stroom-piek.json en gaat alleen omhoog. Een fout stopt de run niet.
  try {
    // De piek geldt voor alle gemeenten: de hoogste van de eigen piek en de gedeelde piek in data/.
    const eigenPiek = await leesJson(stroomErnst.PIEK_BESTAND, stroomErnst.leegPiek());
    const gedeeldePiek = stroomErnst.leesPiekUitMap(gemeentenModule.gedeeldeDataMap());
    const piekStaat = stroomErnst.hoogstePiek(eigenPiek, gedeeldePiek);
    const e = stroomErnst.pasStroomErnstToe({ records, bronPerId, aantallen: stroomAantallen, piekStaat, nu });
    records = e.records;
    samenvatting.stroomErnst = e.stats;
    // Eigen bestand bijhouden als de stand ervan niet meer klopt; de samenvoeg-stap maakt er data/stroom-piek.json van.
    if (e.piekGewijzigd || e.piekStaat.piek !== (eigenPiek && eigenPiek.piek)) {
      await schrijfJson(stroomErnst.PIEK_BESTAND, e.piekStaat);
      console.log(`Nieuwe stroomstoring-piek: ${e.piekStaat.piek} huishoudens (${e.piekStaat.titel || e.piekStaat.url})`);
    }
  } catch (fout) {
    console.error(`Ernst van stroomstoringen mislukte (NH-ANP gaat door): ${fout.stack || fout.message}`);
  }

  // Bronnen met altijdRood (bron-rood.js, bijvoorbeeld de stroomstoringen): elk bericht is
  // rood, los van de prioriteitsmodule. Draait na de prioriteit en het jubileum, zodat een
  // bericht dat daar al rood werd zijn eigen reden houdt. Een fout hier stopt de run niet.
  try {
    const b = bronRood.pasBronRoodToe({ records, bronPerId, nu });
    records = b.records;
    samenvatting.bronRood = b.stats;
  } catch (fout) {
    console.error(`Rood per bron mislukte (NH-ANP gaat door zonder): ${fout.stack || fout.message}`);
  }

  // Samengesteld nieuws (NH-ANP 9b, stap 3): nieuws dat binnen 72 uur op minstens twee van De Orkaan,
  // Rodi en Zaanstad Nieuws staat. De code geeft het signaal, een sterk model velt het oordeel en
  // schrijft kop en alinea's, de code controleert die tekst. Modus: NHANP_SAMENGESTELD_MODUS
  // (uit, schaduw = standaard: berekenen en bewaren, niet tonen, aan). Een fout hier stopt de run niet.
  const samenModus = samengesteldModule.leesModus(env);
  let samenRecords = [];
  let samenSignalen = [];
  if (samenModus === "uit") {
    // De workflow commit dit bestand altijd; het moet dus bestaan.
    try {
      const bestaandeStaat = await leesJson("samengesteld.json", samengesteldModule.leegStaat());
      await schrijfJson("samengesteld.json", { ...bestaandeStaat, modus: "uit" });
    } catch (fout) {
      console.error(`Bestand voor samengesteld nieuws bijwerken mislukte: ${fout.message}`);
    }
  } else if (!deps.scrape || deps.samengesteld) {
    logFase(`NH-ANP 9b — Samengesteld nieuws (modus ${samenModus})`);
    try {
      const testDeps = deps.samengesteld || {};
      const staatBestand = await leesJson("samengesteld.json", samengesteldModule.leegStaat());
      // Zonder bewijsstukken van deze run (prioriteit uit): lees wat bewijs.json al bewaard heeft.
      let stukkenBewijs = bewijsItemsRun;
      if (!stukkenBewijs.length && prioriteit && !testDeps.bewijsItems) {
        try {
          const { staat: bewijsStaat } = await bewijsModule.leesBewijsStaat(prioriteit.mapVan(env));
          stukkenBewijs = Object.values(bewijsStaat.items || {}).map((it) => ({ ...it, datum: it.datum || it.gezienOp }));
        } catch (fout) {
          console.error(`Bewijsstukken lezen voor samengesteld nieuws mislukte: ${fout.message}`);
        }
      }
      if (testDeps.bewijsItems) stukkenBewijs = testDeps.bewijsItems;
      const aiBeschikbaar = Boolean(apiKey) && !wachtZwaar();
      // Eén aanroep per kandidaat, door het sterke model (Flash) en zonder terugval op het lichte
      // model: een oordeel over "hetzelfde nieuwsfeit" wacht liever een run.
      const vraagAI =
        testDeps.vraagAI ||
        (aiBeschikbaar
          ? async (prompt) => {
              try {
                const antwoord = await roepGeminiWire(prompt, apiKey, 4096, { klasse: "zwaar", onderdeel: "samengesteld" });
                status.gemini.gebruikt += antwoord.verzoeken || 0;
                run.verzoeken += antwoord.verzoeken || 0;
                return antwoord;
              } catch (fout) {
                status.gemini.gebruikt += fout.verzoeken || 0;
                run.verzoeken += fout.verzoeken || 0;
                throw fout;
              }
            }
          : null);
      const uit = await samengesteldModule.draaiSamengesteld({
        ruwe,
        records,
        bewijsItems: stukkenBewijs,
        staat: staatBestand,
        nu,
        vraagAI: vraagAI || undefined,
        haalTekst: testDeps.haalTekst,
        wachtTot: wachtZwaar,
        leesArchiefDag: dag => tekstarchief.leesDag(path.join(gedeeld.DATA_MAP, "teksten"), dag),
        maxAI: samengesteldModule.leesMaxAI(env),
        kiesTag: (kop, tekst) => wire.kiesTag({ kop, tekst, standaard: "ALG" }).tag,
      });
      await schrijfJson("samengesteld.json", { ...uit.staat, modus: samenModus });
      samenvatting.samengesteld = { modus: samenModus, ...uit.stats };
      console.log(`Samengesteld nieuws: ${JSON.stringify(uit.stats)}`);
      for (const k of uit.kandidaten) {
        console.log(`  kandidaat ${k.id}${k.update ? " (bijwerken)" : ""}: ${k.media.join(" + ")} — ${k.koppen.map((x) => x.slice(0, 60)).join(" | ")}`);
      }
      runLog.zet("samengesteld", "modus", samenModus);
      runLog.zet("samengesteld", "stats", uit.stats);
      for (const [id, cijfers] of Object.entries(uit.staat.selectie.perBron)) {
        const bron = status.bronnen[id];
        if (bron) (bron.diagnostiek ||= {}).samengesteld = cijfers;
      }
      if (samenModus === "aan") {
        samenRecords = samengesteldModule.maakRecords(uit.staat);
        samenSignalen = samengesteldModule.maakSignalen(uit.staat, nu);
      }
    } catch (fout) {
      console.error(`Samengesteld nieuws mislukte (NH-ANP gaat door zonder): ${fout.stack || fout.message}`);
      try {
        const bestaandeStaat = await leesJson("samengesteld.json", samengesteldModule.leegStaat());
        await schrijfJson("samengesteld.json", { ...bestaandeStaat, modus: samenModus });
        if (samenModus === "aan") {
          samenRecords = samengesteldModule.maakRecords(bestaandeStaat);
          samenSignalen = samengesteldModule.maakSignalen(bestaandeStaat, nu);
        }
      } catch {
        // niets aan te doen
      }
    }
  } else {
    // Bij de tests (scrape meegegeven) draait de fase niet, maar het bestand moet bestaan.
    try {
      await schrijfJson("samengesteld.json", { ...(await leesJson("samengesteld.json", samengesteldModule.leegStaat())), modus: samenModus });
    } catch {
      // niets aan te doen
    }
  }

  // Besluitenlijst van de raadsvergadering (NH-ANP 9c, stap 4a): na een raadsvergadering van Zaanstad
  // (niet Zaanstad Beraad) komt de besluitenlijst online (PDF). De code deelt hem in blokken, een
  // sterk model schrijft per blok een alinea, de code controleert die, en het geheel wordt één bericht.
  // Modus: NHANP_BESLUITENLIJST_MODUS (uit, schaduw = standaard, aan). Een fout stopt de run niet.
  // Besluitenlijst en verslag lezen dezelfde vergadering binnen deze run.
  const haalVergaderpagina = besluitenlijstModule.deelVergaderpagina();
  const besluitModus = besluitenlijstModule.leesModus(env);
  let besluitRecords = [];
  const schrijfBesluitStaat = async (staat, extra = {}) => schrijfJson("besluitenlijsten.json", { ...staat, modus: besluitModus, ...extra });
  if (besluitModus === "uit" || (deps.scrape && !deps.besluitenlijst)) {
    // De workflow commit dit bestand altijd; het moet dus bestaan.
    try {
      await schrijfBesluitStaat(await leesJson("besluitenlijsten.json", besluitenlijstModule.leegStaat()));
    } catch (fout) {
      console.error(`Bestand voor besluitenlijsten bijwerken mislukte: ${fout.message}`);
    }
  } else {
    logFase(`NH-ANP 9c — Besluitenlijst raadsvergadering (modus ${besluitModus})`);
    const testDeps = deps.besluitenlijst || {};
    let bestaandeStaat = besluitenlijstModule.leegStaat();
    try {
      bestaandeStaat = await leesJson("besluitenlijsten.json", besluitenlijstModule.leegStaat());
      const aiBeschikbaar = Boolean(apiKey) && !wachtZwaar();
      // Flash (klasse zwaar), zonder terugval op het lichte model; bij quotum wacht de volgende run.
      const vraagAI =
        testDeps.vraagAI ||
        (aiBeschikbaar
          ? async (prompt) => {
              try {
                const antwoord = await roepGeminiWire(prompt, apiKey, 16384, { klasse: "zwaar", onderdeel: "besluitenlijst" });
                status.gemini.gebruikt += antwoord.verzoeken || 0;
                run.verzoeken += antwoord.verzoeken || 0;
                return antwoord;
              } catch (fout) {
                status.gemini.gebruikt += fout.verzoeken || 0;
                run.verzoeken += fout.verzoeken || 0;
                throw fout;
              }
            }
          : null);
      const uit = await besluitenlijstModule.draaiBesluitenlijst({
        ruwe,
        agendaItems,
        staat: bestaandeStaat,
        nu,
        vraagAI: vraagAI || undefined,
        haalHtml: testDeps.haalHtml || haalVergaderpagina,
        haalPdfTekst: testDeps.haalPdfTekst,
        maxAI: besluitenlijstModule.leesMaxAI(env),
      });
      await schrijfBesluitStaat(uit.staat);
      samenvatting.besluitenlijst = { modus: besluitModus, ...uit.stats };
      console.log(`Besluitenlijst: ${JSON.stringify(uit.stats)}`);
      runLog.zet("besluitenlijst", "modus", besluitModus);
      runLog.zet("besluitenlijst", "stats", uit.stats);
      for (const v of Object.values(uit.staat.vergaderingen)) {
        if (v.fout && v.status !== "klaar") runLog.zet("besluitenlijst", `${v.foutOp === nu.toISOString() ? "fout" : "bewaarde-melding"}-${v.id.slice(0, 8)}`, v.fout);
      }
      if (besluitModus === "aan") besluitRecords = besluitenlijstModule.maakRecords(uit.staat, { nu });
    } catch (fout) {
      console.error(`Besluitenlijst mislukte (NH-ANP gaat door zonder): ${fout.stack || fout.message}`);
      try {
        await schrijfBesluitStaat(bestaandeStaat);
        if (besluitModus === "aan") besluitRecords = besluitenlijstModule.maakRecords(bestaandeStaat, { nu });
      } catch {
        // niets aan te doen
      }
    }
  }

  // Verslag van de raadsvergadering (NH-ANP 9d, stap 4b): ongeveer een week na de vergadering komt het
  // woordelijke verslag online. Een sterk model kiest er de nieuwsonderwerpen uit (hooguit 15), schrijft per
  // onderwerp een kop en een alinea, en de code controleert elk bericht tegen de bronbeurten.
  // Modus: NHANP_VERSLAG_MODUS (uit, schaduw = standaard, aan). Een fout stopt de run niet.
  const verslagModus = verslagModule.leesModus(env);
  let verslagRecords = [];
  const schrijfVerslagStaat = async (staat, extra = {}) => schrijfJson("verslagen.json", { ...staat, modus: verslagModus, ...extra });
  if (verslagModus === "uit" || (deps.scrape && !deps.verslag)) {
    // De workflow commit dit bestand altijd; het moet dus bestaan.
    try {
      await schrijfVerslagStaat(await leesJson("verslagen.json", verslagModule.leegStaat()));
    } catch (fout) {
      console.error(`Bestand voor verslagen bijwerken mislukte: ${fout.message}`);
    }
  } else {
    logFase(`NH-ANP 9d — Verslag raadsvergadering (modus ${verslagModus})`);
    const testDeps = deps.verslag || {};
    let bestaandeStaat = verslagModule.leegStaat();
    try {
      bestaandeStaat = await leesJson("verslagen.json", verslagModule.leegStaat());
      const besluitStaat = testDeps.besluitStaat || (await leesJson("besluitenlijsten.json", besluitenlijstModule.leegStaat()));
      const aiBeschikbaar = Boolean(apiKey) && !wachtZwaar();
      // Flash (klasse zwaar), zonder terugval op het lichte model; bij quotum wacht de volgende run.
      const vraagAI =
        testDeps.vraagAI ||
        (aiBeschikbaar
          ? async (prompt) => {
              try {
                const antwoord = await roepGeminiWire(prompt, apiKey, 16384, { klasse: "zwaar", onderdeel: "verslag" });
                status.gemini.gebruikt += antwoord.verzoeken || 0;
                run.verzoeken += antwoord.verzoeken || 0;
                return antwoord;
              } catch (fout) {
                status.gemini.gebruikt += fout.verzoeken || 0;
                run.verzoeken += fout.verzoeken || 0;
                throw fout;
              }
            }
          : null);
      const uit = await verslagModule.draaiVerslag({
        ruwe,
        agendaItems,
        staat: bestaandeStaat,
        besluitStaat,
        nu,
        vraagAI: vraagAI || undefined,
        haalHtml: testDeps.haalHtml || haalVergaderpagina,
        haalPdfTekst: testDeps.haalPdfTekst,
        maxAI: verslagModule.leesMaxAI(env),
      });
      await schrijfVerslagStaat(uit.staat);
      samenvatting.verslag = { modus: verslagModus, ...uit.stats };
      console.log(`Verslag: ${JSON.stringify(uit.stats)}`);
      runLog.zet("verslag", "modus", verslagModus);
      runLog.zet("verslag", "stats", uit.stats);
      for (const v of Object.values(uit.staat.vergaderingen)) {
        if (v.fout && v.status !== "klaar") runLog.zet("verslag", `${v.foutOp === nu.toISOString() ? "fout" : "bewaarde-melding"}-${v.id.slice(0, 8)}`, v.fout);
      }
      if (verslagModus === "aan") verslagRecords = verslagModule.maakRecords(uit.staat, { nu });
    } catch (fout) {
      console.error(`Verslag mislukte (NH-ANP gaat door zonder): ${fout.stack || fout.message}`);
      try {
        await schrijfVerslagStaat(bestaandeStaat);
        if (verslagModus === "aan") verslagRecords = verslagModule.maakRecords(bestaandeStaat, { nu });
      } catch {
        // niets aan te doen
      }
    }
  }

  // Dossiers (NH-ANP 10): onderwerpen waar vaak over is bericht. Een fout hier stopt
  // de run niet.
  const dossierModus = ["uit", "log", "aan"].includes(String(env.NHANP_DOSSIER_MODUS || "").trim().toLowerCase())
    ? String(env.NHANP_DOSSIER_MODUS).trim().toLowerCase()
    : "log";
  if (dossierModus === "uit") {
    // De workflow commit deze bestanden altijd; ze moeten dus bestaan, ook als de dossiers uit staan.
    try {
      const bestaand = await leesJson("dossiers.json", { dossiers: [], afgewezen: {} });
      await schrijfJson("dossiers.json", { ...bestaand, modus: "uit" });
      await schrijfJson("stubs.json", await leesJson("stubs.json", { items: {} }));
    } catch (fout) {
      console.error(`Dossierbestanden bijwerken mislukte: ${fout.message}`);
    }
  } else {
    logFase(`NH-ANP 10 — Dossiers (modus ${dossierModus})`);
    try {
      const aiBeschikbaar = apiKey && !wachtLicht();
      // Eén aanroep per kandidaat, met hetzelfde dagquotum en dezelfde tellers als de rest.
      const vraagAI = aiBeschikbaar
        ? async (prompt) => {
            try {
              const antwoord = await roepGeminiWire(prompt, apiKey, 2048);
              status.gemini.gebruikt += antwoord.verzoeken || 0;
              run.verzoeken += antwoord.verzoeken || 0;
              return antwoord;
            } catch (fout) {
              status.gemini.gebruikt += fout.verzoeken || 0;
              run.verzoeken += fout.verzoeken || 0;
              throw fout;
            }
          }
        : null;
      // Dossiers zijn per gemeente (data/<gemeente>/dossiers.json). De regio-run houdt alleen stubs bij; een gemeente-run
      // leest daarnaast de stubs en agendapunten van de regio-run uit de vorige commit, maar alleen van regiobronnen die
      // EXPLICIET voor deze gemeente gelden (veld dekking in het bronbestand).
      const gemeenteId = gemeentenModule.STANDAARD_GEMEENTE;
      const isRegioRun = gemeenteId === "regio";
      const leesBestand = async (pad) => {
        try {
          return JSON.parse(await require("fs/promises").readFile(pad, "utf-8"));
        } catch (fout) {
          if (fout.code !== "ENOENT") console.error(`Dossiers: ${pad} kon niet gelezen worden (${fout.message}); de regiostukken ontbreken deze run.`);
          return null;
        }
      };
      let regioStubs = null;
      let regioAgendaItems = [];
      if (!isRegioRun && env.NHANP_APART) {
        const regioMap = gemeentenModule.regioDataMap();
        regioStubs = await leesBestand(path.join(regioMap, "stubs.json"));
        const regioAgenda = await leesBestand(path.join(regioMap, "agenda.json"));
        regioAgendaItems = regioAgenda && Array.isArray(regioAgenda.items) ? regioAgenda.items : [];
      }
      let gemeenteNaam = null;
      if (!isRegioRun) {
        try {
          gemeenteNaam = gemeentenModule.gemeente(gemeenteId).naam || null;
        } catch {
          gemeenteNaam = null;
        }
      }

      // Alles uit de signaleringsbronnen (lijst "signalering" of "bewijs": De Orkaan, Rodi, Zaanstad Nieuws, ...) telt
      // mee voor de dossiers, ook als het niet in de nieuwsstroom staat. Records met alleenAgenda doen dus mee; de
      // stukken van de bewijsbronnen komen als pseudo-berichten (kop, datum, link) uit het bewijsbestand.
      const signaleringIds = new Set(gemeentenModule.signaleringBronIds(gemeenteId));
      const dossierRecords = records
        .filter((r) => r.bronId !== "samengesteld") // het samengestelde bericht is dezelfde zaak als zijn onderdelen
        .map((r) => (signaleringIds.has(r.bronId) && !r.signalering ? { ...r, signalering: true } : r));
      let bewijsStukken = bewijsItemsRun;
      if (!bewijsStukken.length && prioriteit && signaleringIds.size && !deps.scrape) {
        try {
          const { staat: bewijsStaat } = await bewijsModule.leesBewijsStaat(prioriteit.mapVan(env));
          bewijsStukken = Object.values(bewijsStaat.items || {}).map((it) => ({ ...it, datum: it.datum || it.gezienOp }));
        } catch (fout) {
          console.error(`Dossiers: bewijsstukken lezen mislukte (ze tellen deze run niet mee): ${fout.message}`);
        }
      }
      const bekendeUrls = new Set(dossierRecords.map((r) => r.url));
      for (const it of bewijsStukken) {
        if (!it || !it.url || !it.titel || bekendeUrls.has(it.url)) continue;
        bekendeUrls.add(it.url);
        const sleutel = `bw-${require("crypto").createHash("sha1").update(it.url).digest("hex").slice(0, 10)}`;
        dossierRecords.push({
          id: `${sleutel}-v1`, groepId: sleutel, versie: 1, url: it.url, kop: it.titel, bronId: it.bron,
          bronNaam: gemeentenModule.kortNaamVan(it.bron, gemeenteId), tijd: it.datum || it.gezienOp || null,
          rubriek: it.rubriek || null, signalering: true,
        });
      }

      const uit = await dossiers.draaiDossiers({
        records: dossierRecords,
        nu,
        modus: dossierModus,
        stubsBestand: await leesJson("stubs.json", { items: {} }),
        dossiersBestand: await leesJson("dossiers.json", { dossiers: [], afgewezen: {} }),
        vraagAI,
        tags: tagsVoorPrompt(RUBRIEKEN),
        maxControles: aiBeschikbaar ? dossiers.INST.maxControlesPerRun : 0,
        gemeente: isRegioRun ? null : gemeenteId,
        gemeenteNaam,
        regioStubs,
        regioToegestaan: dossiers.regioBronToegestaan(gemeenteId, gemeentenModule.dekkingVan),
        agendaItems,
        regioAgendaItems,
        alleenStubs: isRegioRun,
      });
      await schrijfJson("stubs.json", uit.stubsBestand);
      await schrijfJson("dossiers.json", uit.dossiersBestand);
      samenvatting.dossiers = uit.stats;
      console.log(`Dossiers: ${JSON.stringify(uit.stats)}`);
    } catch (fout) {
      console.error(`Dossiers bepalen mislukte (NH-ANP gaat door zonder dossiers): ${fout.stack || fout.message}`);
    }
  }

  if (kwaliteitRun) {
    status.kwaliteit = bewaarKwaliteit(status.kwaliteit, kalenderdagAmsterdam(nu.toISOString()), kwaliteitRun);
    samenvatting.kwaliteit = kwaliteitRun;
    console.log(`Kwaliteit van deze run: ${JSON.stringify(kwaliteitRun)}`);
  }

  // Samengestelde berichten (alleen in modus "aan") erbij; voegBerichtenSamen sorteert en kapt af.
  if (samenRecords.length || besluitRecords.length || verslagRecords.length) records = wire.voegBerichtenSamen(records, [...samenRecords, ...besluitRecords, ...verslagRecords], nu);

  // Tweede Kamer-berichten houden hun bestaande verwerking; de rechtspraak-items zijn
  // hierboven al vóór de normale filters en Gemini aan de nieuwsverwerking aangeboden.
  if (officieleBronnenUit && officieleBronnenUit.nieuwsrecords.length) {
    records = wire.voegBerichtenSamen(records, officieleBronnenUit.nieuwsrecords, nu);
  }

  if (samenRecords.length) {
    try {
      const stats = {};
      records = await koppelSamengesteld(records, samenRecords, {
        stats, leesArchiefDag: leesClusterDag,
        nu, beslissingen: status.clusterBeslissingen,
        maxAI: resterendeClusters * ZELFDE_PER_VERZOEK,
        vraagAI: apiKey && !wachtLicht() ? async paren => {
          const uit = await beslisZelfde(paren, apiKey, resterendeClusters);
          run.verzoeken += uit.verzoeken || 0;
          status.gemini.gebruikt += uit.verzoeken || 0;
          return uit;
        } : null,
      });
      samenvatting.cluster.koppeling = stats;
      runLog.zet("samengesteld", "koppeling", stats);
      for (const [id, bron] of Object.entries(status.bronnen)) {
        if (bron.diagnostiek) delete bron.diagnostiek.koppeling;
        if (stats.perBron[id]) (bron.diagnostiek ||= {}).koppeling = stats.perBron[id];
      }
    } catch {
      runLog.tel("samengesteld", "koppelingMislukt");
    }
  }

  const gegenereerdOp = nu.toISOString();
  const agendaVandaag = kalenderdagAmsterdam(gegenereerdOp);
  for (const bron of gecontroleerd) {
    if (bronPerId[bron.id]?.soort !== "agenda") continue;
    const items = agendaItems.filter(i => i.afkomst === "bron" && i.bronId === bron.id && i.eindDag >= agendaVandaag);
    const wacht = items.filter(i => i.inAfwachting).length;
    // Een volle wachtrij mag geen dag kosten. Begrens het aantal snelle
    // herkansingen ook als de detailpagina's hardnekkig blijven falen.
    const inhalen = wacht && !foutPerBron.has(bron.id) && inst.agendaDetailMax > 0;
    status.bronnen[bron.id].diagnostiek.agenda = {
      ...(inhalen ? { inhaalpoging: vorigeInhaalpoging.get(bron.id) + 1 } : {}),
      filter: wire.agendaFilterVoor(bron.id, bronPerId[bron.id]),
      totaal: items.length,
      zichtbaar: items.filter(i => i.zichtbaar).length,
      wacht,
      metTijd: items.filter(i => i.heeftTijd).length,
    };
  }
  await schrijfJson("agenda.json", { gegenereerdOp, regelVersie: REGEL_VERSIE, items: agendaItems });
  await schrijfJson("agenda-voortgang.json", agendaVoortgang);
  await schrijfJson("berichten.json", {
    gegenereerdOp,
    promptVersie: PROMPT_VERSIE_WIRE,
    alertModus: inst.alertModus,
    prioSchaal:
      "1 = urgent, 2 = belangrijk, 3 = regulier, 4 = routine. De AI geeft nooit prio 1.",
    rubrieken: RUBRIEKEN,
    // De reeksen van cameratoezicht, voor de pop-up (alle besluiten van één plek).
    cameraReeksen,
    ...(samenSignalen.length ? { signalen: samenSignalen } : {}),
    berichten: records,
  });
  // Logboek: kerngetallen van de run zelf, dan wegschrijven (een fout hier stopt niets).
  runLog.zet("run", "berichten", records.length);
  runLog.zet("run", "agendaItems", agendaItems.length);
  runLog.zet("run", "aiVerzoeken", run.verzoeken);
  runLog.zet("run", "geminiDagGebruikt", status.gemini.gebruikt);
  const modelStaat = geefModelStaat();
  const verbruikDezeRun = geminiLimieten.geefStatistiek();
  if (verbruikDezeRun.length) {
    // Meten: wat heeft deze run per model en per taak echt verbruikt (verzoeken, tokens, piek per minuut)?
    runLog.zet("aiVerbruik", "verbruikDezeRun", verbruikDezeRun.map(({ taak, bucket, verzoeken, tokensIn, tokensUit, tokensDenk, piekVerzoeken, piekTokens }) => ({ taak, model: bucket, verzoeken, tokensIn, tokensUit, tokensDenk, piekVerzoekenPerMinuut: piekVerzoeken, piekTokensPerMinuut: piekTokens })));
    runLog.regel("aiVerbruik", `Verbruik deze run: ${geminiLimieten.statistiekTekst(verbruikDezeRun)}.`);
  }
  if (Object.keys(modelStaat.modellen).length) {
    // Alleen als er vandaag een model is gebruikt: anders krijgt het logboek een leeg AI-onderdeel.
    runLog.zet(
      "ai",
      "perModelVandaag",
      Object.fromEntries(Object.entries(modelStaat.modellen).map(([m, s]) => [m, s.wachtTot ? `${s.gebruikt} (wacht tot ${s.wachtTot})` : s.gebruikt]))
    );
  }
  // Koppel de verwerkingsfunnel en bestaande detailpagina-statistieken aan dezelfde bronstatus.
  for (const [id, fasen] of Object.entries(verwerkingsDiagnostiekPerBron)) {
    const bronStatus = status.bronnen[id];
    if (!bronStatus) continue;
    bronStatus.diagnostiek = {
      ...(bronStatus.diagnostiek || {}),
      verwerking: fasen,
      kwaliteit: meetKwaliteit({
        berichten: ruwePerBron[id] || [],
        verwerking: fasen,
        detail: detailDiagnostiekPerBron[id]?.nieuws,
        apart: opties.nietOphalen({ bronId: id }),
        vorige: vorigeKwaliteit.get(id),
      }),
    };
  }
  for (const [id, fasen] of Object.entries(detailDiagnostiekPerBron)) {
    const bronStatus = status.bronnen[id];
    if (!bronStatus) continue;
    bronStatus.diagnostiek = {
      ...(bronStatus.diagnostiek || {}),
      ...(fasen.nieuws ? { nieuwsDetail: fasen.nieuws } : {}),
      ...(fasen.agenda ? { agendaDetail: fasen.agenda } : {}),
    };
  }
  // Bronstatus: doen de bronnen het nog? Een fout hierin mag de run nooit stoppen.
  try {
    const bronView = bronstatus.bouwBronstatus({ bronnen, status, vorige: vorigeBronstatus, records, nu });
    await schrijfJson("bronstatus.json", bronView);
    runLog.zet("bronnen", "bronstatus", bronView.samenvatting);
  } catch (fout) {
    console.warn(`Bronstatus schrijven mislukt (de run gaat gewoon door): ${fout.message}`);
  }
  runLog.zet("run", "duurSeconden", Math.round((Date.now() - startRun) / 1000));
  runLog.drukAf();
  await schrijfJson("status.json", {
    gegenereerdOp,
    ...(env.GITHUB_RUN_ID ? { uitvoering: {
      id: env.GITHUB_RUN_ID, poging: env.GITHUB_RUN_ATTEMPT, gemeente: env.NHANP_GEMEENTE,
    } } : {}),
    alertModus: inst.alertModus,
    bronnen: status.bronnen,
    bronnenZonderRubriek: zonderRubriek,
    gemini: {
      ...status.gemini,
      wachtTot: null,
      wachtPerKlasse: { licht: wachtLicht(), zwaar: wachtZwaar() },
      fouten: modelStaat.fouten || [],
      modellen: modelStaat.modellen, // teller, tokens en wachttijd per teller (bucket), zie gemini.js
      aliassen: modelStaat.aliassen, // wat Google ons over -latest-namen vertelde (welk model erachter zit)
      verzoekenDezeRun: run.verzoeken,
    },
    clusterBeslissingen: status.clusterBeslissingen,
    kwaliteit: status.kwaliteit,
    laatsteRun: samenvatting,
  });
  await runLog.bewaar({ leesJson, schrijfJson });
  if (env.GITHUB_RUN_ID && env.GITHUB_RUN_ATTEMPT && env.NHANP_GEMEENTE) {
    require("./gereedschap/levering").maakPaklijst(gedeeld.DATA_MAP, runLog.opgeruimd);
  }
  runlog.stop();
  console.log(
    `Klaar: ${records.length} berichten, ${agendaItems.length} agenda-items, ${
      records.filter((r) => r.ai).length
    } met AI-kop, ${run.verzoeken} AI-verzoek(en).`
  );
  logDuur(startRun, "NH-ANP-run");
  return { records, agenda: agendaItems, status, samenvatting };
}

// Voert "werk" uit en schrijft ondertussen mee welke console.error-regels met "[bron-id]"
// beginnen. Veel scrapers vangen hun eigen fout op, melden die alleen zo en geven een lege
// lijst terug; zonder dit lijkt zo'n bron op een bron zonder nieuws. De regels worden
// gewoon doorgegeven aan de echte console, en luisteren mag nooit iets stoppen.
async function vangBronFouten(bronIds, werk) {
  const regelsPerBron = new Map(); // bron-id -> eerste foutregels (zonder [id]-voorvoegsel)
  const origineel = console.error;
  console.error = (...args) => {
    try {
      const tekst = args.map((a) => (typeof a === "string" ? a : String(a))).join(" ");
      const m = /^\[([^\]]+)\]\s*/.exec(tekst);
      if (m && bronIds.has(m[1])) {
        const lijst = regelsPerBron.get(m[1]) || [];
        if (lijst.length < 3) lijst.push(kortTekst(tekst.slice(m[0].length), 250));
        regelsPerBron.set(m[1], lijst);
      }
    } catch {
      // meeluisteren mag nooit het scrapen stoppen
    }
    return origineel.apply(console, args);
  };
  try {
    return { resultaat: await werk(), regelsPerBron };
  } finally {
    console.error = origineel;
  }
}

const pauzeer = (ms) => new Promise((klaar) => setTimeout(klaar, ms));

function kortTekst(tekst, max = 200) {
  const t = String(tekst == null ? "" : tekst).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// Waarom mislukte de AI voor een bericht? De reden staat in het antwoord van gemini.js,
// maar in het bericht zelf komt alleen "ai-fout". Deze indeling brengt de reden terug.
function aiFoutCategorie(res) {
  const tekst = String((res && res.fout) || "");
  if (res && Number.isInteger(res.status)) return `http-${res.status}`;
  if (/^leeg antwoord/.test(tekst)) return "leeg-antwoord";
  if (/geen geldige JSON/.test(tekst)) return "ongeldig-json";
  if (/^ontbreekt in het antwoord/.test(tekst)) return "ontbreekt-in-antwoord";
  if (/^onvolledig/.test(tekst)) return "onvolledig";
  if (/alle modellen faalden/.test(tekst)) return "alle-modellen-faalden";
  if (/time-?out|timed out|abort/i.test(tekst)) return "time-out";
  return "overig";
}

// Zet per soort AI-fout een regel in het logboek (met de volledige reden), plus een paar
// voorbeelden. Overgeslagen berichten (cap of quotum) zijn geen fout en worden alleen geteld.
function logAiFouten(nieuwe, resultaten, log) {
  const perReden = new Map(); // reden -> { categorie, aantal, bronnen }
  for (const n of nieuwe) {
    if (!n.invoer) continue;
    const res = resultaten.get(n.invoer.id);
    if (!res || !res.fout) continue;
    if (/^overgeslagen/.test(res.fout)) {
      log.tel("ai", "overgeslagen");
      continue;
    }
    const categorie = aiFoutCategorie(res);
    log.tel("ai", `fout-${categorie}`);
    const reden = kortTekst(res.fout, 450);
    const rij = perReden.get(reden) || { categorie, aantal: 0, bronnen: new Set() };
    rij.aantal++;
    rij.bronnen.add(n.record.bronId);
    perReden.set(reden, rij);
    log.voorbeeld("ai", { bron: n.record.bronId, kop: kortTekst(n.record.kop, 90), modus: n.invoer.modus, categorie, reden, status: res.status ?? null }, 8);
  }
  for (const [reden, rij] of perReden) {
    log.regel("ai", `${rij.aantal}x ${rij.categorie}: ${reden} (bronnen: ${[...rij.bronnen].join(", ")})`);
  }
}

// Wat de AI deze run deed, in getallen: de kwaliteitslog. Zo zie je over de
// dagen heen hoe vaak de cijfercontrole een melding afkeurt of een antwoord
// ontbreekt, en kun je de prompt daarop bijsturen.
function kwaliteitVan(nieuwe, verwerkt, resultaten) {
  const uit = {
    verzoeken: typeof resultaten.verzoeken === "number" ? resultaten.verzoeken : 0,
    berichten: 0,
    ok: 0,
    analyseOk: 0,
    cijfersAfgekeurd: 0,
    onvoldoende: 0,
    fout: 0,
    overgeslagen: 0,
    tagAi: 0,
    tagTrefwoord: 0,
    tagBron: 0,
    tagGeen: 0,
  };
  const recordPerId = new Map(verwerkt.map((r) => [r.id, r]));
  for (const n of nieuwe) {
    if (!n.invoer) continue;
    const res = resultaten.get(n.invoer.id);
    const rec = recordPerId.get(n.record.id);
    if (!res) continue;
    if (res.fout) {
      if (/^overgeslagen/.test(res.fout)) uit.overgeslagen++;
      else {
        uit.berichten++;
        uit.fout++;
      }
      continue;
    }
    uit.berichten++;
    if (res.onvoldoende) uit.onvoldoende++;
    else if (rec && rec.controle === "cijfers-afgekeurd") uit.cijfersAfgekeurd++;
    else if (rec && rec.controle === "analyse-ok") uit.analyseOk++;
    else if (rec && rec.controle === "cijfers-ok") uit.ok++;
    if (rec && rec.tagBron === "ai") uit.tagAi++;
    else if (rec && rec.tagBron === "trefwoord") uit.tagTrefwoord++;
    else if (rec && rec.tagBron === "bron") uit.tagBron++;
    else uit.tagGeen++;
  }
  return uit;
}

// Telt de run op bij de dag en bewaart de laatste KWALITEIT_DAGEN dagen.
function bewaarKwaliteit(huidig, dag, run) {
  const uit = { ...(huidig || {}) };
  const vorige = uit[dag] || {};
  const som = {};
  for (const [k, v] of Object.entries(run)) som[k] = (Number(vorige[k]) || 0) + v;
  som.runs = (Number(vorige.runs) || 0) + 1;
  uit[dag] = som;
  const dagen = Object.keys(uit).sort();
  for (const d of dagen.slice(0, Math.max(0, dagen.length - KWALITEIT_DAGEN))) delete uit[d];
  return uit;
}

module.exports = {
  draai,
  bepaalAlerts,
  isAanDeBeurt,
  bronInterval,
  leesInstellingen,
  migreerBericht,
  migreerAgendaItem,
  quotumDag,
  volgendeQuotumReset,
  wachtTotNaQuotum,
  kwaliteitVan,
  bewaarKwaliteit,
  aiFoutCategorie,
  logAiFouten,
  vangBronFouten,
};

if (require.main === module) {
  // Staan er nog databestanden onder de oude naam (zanp-status.json, ...), dan stoppen we. Anders begint deze
  // run met lege bestanden en schrijft die over het geleerde geheugen, de dossiers en de bronstatus heen.
  // Oplossing staat in de melding. Zie basis/oude-namen.js.
  const oudeBestanden = oudeNamen(gedeeld.DATA_MAP);
  if (oudeBestanden.length) {
    console.error(
      `NH-ANP stopt: in ${gedeeld.DATA_MAP} staan nog bestanden met de oude naam (${oudeBestanden.map((o) => o.oud).join(", ")}).\n` +
        "Draai eerst:  node kern/gereedschap/migreer-namen.js   (met --droog zie je wat er gebeurt)\n" +
        "Anders begint deze run met lege bestanden en gaat het geleerde geheugen verloren."
    );
    process.exit(1);
  }
  draai().catch((fout) => {
    console.error("NH-ANP-run mislukt:", fout.stack || fout.message);
    process.exit(1);
  });
}
