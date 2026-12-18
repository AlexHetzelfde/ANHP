// ai/gemini.js
//
// Roept Gemini aan voor de nieuwsdienst (NH-ANP) en is sinds 2026-12-18 ook de enige plek die Gemini
// aanroept voor Bron toevoegen/herstellen (taak "ontdekking", zie roepGeminiWire). De modellen, hun
// limieten en de verdeling over de taken staan in config/ai-modellen.json; gemini-limieten.js bewaakt
// de minuut- en daggrenzen VOOR elke aanroep, in plaats van pas na een 429.
//
// De nieuwsdienst doet:
//   1. schrijfMeldingen — twee modi: "volledig" schrijft bij een officiële bron
//      of een persbericht een korte, feitelijke kop en kiest prio, tag,
//      en checklist; "analyse" schrijft ook geen kop en haalt
//      alleen een tag en checklist uit de bron (artikelen van
//      andere redacties). Sinds 2026-11-11 schrijft de AI geen samenvatting
//      meer: de popup toont de volledige tekst uit het tekstarchief. Wie
//      volledig mag, bepaalt het profiel van de bron. De uitvoer wordt in wire.js
//      gecontroleerd tegen de bron.
//   2. beslisZelfdeNieuwsfeit — voor dubbel nieuws, alleen bij twijfelgevallen.
//
// Sinds 2026-11-27: de AI haalt in deze berichtverzoeken GEEN agendapunten meer uit de bron. Dat
// doet een aparte stap na de koppen (functies/agenda-signalering.js, prompt in ai/agenda-ai.js),
// alleen voor berichten waar code een toekomstige datum in zag, en met de volledige tekst.
//
// Sinds 2026-10-26:
//  - NH-ANP draait op gemini-flash-lite-latest (ruimer gratis quotum).
//  - Sinds 2026-11-19: een tijdelijke Google-fout (HTTP 500, 502, 503, 504) wordt in
//    roepGeminiWire tot twee keer opnieuw geprobeerd (na 3 s en 9 s); blijft Google
//    overbelast, dan stopt schrijfMeldingen na twee mislukte verzoeken achter elkaar.
//  - Stroomonderbreker: bij een 429 stopt schrijfMeldingen direct met
//    verdere batches, zodat we geen tijd en quota verspillen.
//
// Sinds 2026-10-29:
//  - NH-ANP werkt in batches: tot BATCH_GROOTTE berichten per verzoek, want het
//    quotum telt verzoeken (en tokens). De cap van schrijfMeldingen en
//    beslisZelfdeNieuwsfeit is dus een aantal VERZOEKEN. Het resultaat heeft
//    een eigenschap "verzoeken" met het aantal beantwoorde verzoeken.
//  - De melding bevat ook een tag (kolom) uit een gesloten lijst.
//
// Sinds 2026-11-14 (regio Midden-Noord-Holland): de pitchmachine is uit de repo
// gehaald. Het criteria-filter, de pitchprompts (beoordeelBerichten,
// genereerPitches) en de bijbehorende modellen zijn hier verwijderd.

// Sinds 2026-11-19: elk nieuwsbericht krijgt een AI-kop. Berichten die tot nu toe nooit langs
// de AI gingen (moties, schriftelijke vragen, aanbestedingen) krijgen de modus "kop": alleen een
// kop en het soort bericht. Alle modi met een kop geven ook "soort" (incident, uitkomst,
// gepland of overig) met een zin uit de bron als bewijs; de routes naar rood
// (prioriteit/routes.js) gebruiken dat om een incident of een uitkomst te herkennen.
const context = require("../basis/context");

const PROMPT_VERSIE_WIRE = "2026-11-27-batch-tekst6000-kop-soort-tag-checklist";

const SOORTEN = Object.freeze(["incident", "uitkomst", "gepland", "overig"]);

// NH-ANP gebruikt twee klassen modellen. Welke modellen dat zijn, en hun limieten, staan in
// config/ai-modellen.json (te wijzigen op GitHub, zonder code); de logica zit in gemini-limieten.js.
//   licht  koppen, tags, checklists, dubbel nieuws, verhalen indelen, dossiers, en Bron toevoegen/herstellen
//   zwaar  taken waar kwaliteit telt en die zelden voorkomen: de rode controle,
//          samengesteld nieuws, raadsverslagen (alleen de nieuwsdienst)
// Is een model vol (minuut of dag) of kapot, dan pakt roepGeminiWire het volgende in de keten.
// Aanpassen zonder bestand kan nog steeds in noodgevallen: de variabelen NHANP_MODELLEN_LICHT en
// NHANP_MODELLEN_ZWAAR (namen gescheiden door komma's) in de GitHub-instellingen winnen van het bestand.
const limieten = require("./gemini-limieten");

const MODELLEN = {
  get licht() {
    return limieten.ketenNamen("licht");
  },
  get zwaar() {
    return limieten.ketenNamen("zwaar");
  },
  get wire() {
    return this.licht; // oude naam: NH-ANP draaide eerst alleen op Flash-Lite
  },
};

const MIN_UITVOER_ZWAAR = 16384; // Flash-modellen "denken" eerst: ruimte voor het antwoord
const TIJDSLIMIET_MS = { licht: 90_000, zwaar: 180_000 };
const MAX_RONDES = 3; // zit alles tegen de minutegrens: hoogstens zo vaak wachten en opnieuw kijken
const KORTE_WACHT_MAX_MS = 75_000; // een wachttijd tot hier is "even wachten"; langer is "voor vandaag vol"

const TEMPERATUUR_WIRE = 0.1; // feiten overnemen, niet fantaseren
const PARALLEL = 3;

function ketenVoor(klasse) {
  const ingesteld = process.env[`NHANP_MODELLEN_${String(klasse).toUpperCase()}`];
  if (ingesteld && ingesteld.trim()) return ingesteld.split(",").map((m) => m.trim()).filter(Boolean);
  return limieten.ketenNamen(klasse);
}

function getalUitEnv(naam, standaard) {
  const v = process.env[naam];
  if (v === undefined || String(v).trim() === "") return standaard;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : standaard;
}

// Het gratis Gemini-quotum is van het hele project, niet van een gemeente. Draaien er meerdere gemeenten naast elkaar
// (een matrixjob per gemeente), dan deelt de plan-stap van de workflow het quotum: NHANP_AI_DEELS is het aantal
// gemeenten dat meedraait. Elke grens hieronder wordt daardoor gedeeld: de dagcap per model, de totale dagcap (in
// nh-anp.js), het minuutbudget en het aantal verzoeken tegelijk. Samen blijven de gemeenten dan
// binnen dezelfde limieten als een enkele run. Zonder de variabele (een gemeente, of lokaal) is het 1: niets verandert.
function deels(env = process.env) {
  const n = Math.floor(Number(env && env.NHANP_AI_DEELS));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

// Een deel van een dagcap: gedeeld door het aantal gemeenten, naar beneden afgerond maar minstens 1 (0 blijft 0:
// dat betekent "uit").
function deelVan(cap, env = process.env) {
  return cap === 0 ? 0 : Math.max(1, Math.floor(cap / deels(env)));
}

// Hoeveel verzoeken per dag we hoogstens aan één model vragen: de echte limiet van het model (config/ai-modellen.json),
// maal de veiligheid (standaard 80%) en het aandeel van de nieuwsdienst, gedeeld door het aantal gemeenten.
// NHANP_CAP_LICHT en NHANP_CAP_ZWAAR (GitHub-variabelen) winnen van het bestand, voor noodgevallen.
// Het model mag een alias zijn (-latest): de cap geldt voor de teller waaronder Google hem telt.
function capVoor(klasse, model) {
  const k = limieten.KLASSEN.includes(klasse) ? klasse : "licht";
  const ingesteld = process.env[`NHANP_CAP_${k.toUpperCase()}`];
  if (ingesteld !== undefined && String(ingesteld).trim() !== "") {
    const n = Number(ingesteld);
    if (Number.isFinite(n) && n >= 0) return deelVan(n);
  }
  return deelVan(limieten.dagplafond(limieten.bucketVan(model), k, "nieuwsdienst"));
}

// Hoeveel verzoeken tegelijk: de gemeenten samen blijven op hetzelfde aantal als een enkele run.
const parallel = () => Math.max(1, Math.floor(PARALLEL / deels()));

// ---------------------------------------------------------------------------
// Teller en onderbreker per model
// ---------------------------------------------------------------------------
// Per teller (bucket): hoeveel verzoeken vandaag beantwoord zijn, hoeveel tokens dat kostte en tot wanneer we
// het model overslaan (na een 429 of als de dagcap bereikt is). Een bucket is de naam waaronder Google een model
// telt: gemini-flash-lite-latest en gemini-3.5-flash-lite zijn dezelfde bucket en tellen dus niet dubbel.
// nh-anp.js laadt dit uit status.json bij de start van een run en bewaart het aan het eind.

let modelStaat = { dag: null, modellen: {} };
let wachtBerekening = (_tekst, nu) => new Date(nu.getTime() + 3600 * 1000).toISOString();
let beschikbaarLijst = null; // Set met modelnamen die Google kent, of null als dat niet is nagegaan
const gemeldeOntbrekend = new Set();
const gemeldeAliassen = new Set();
const gemeldeGroot = new Set();

function laadModelStaat(opgeslagen, { dag = null, nu = new Date(), wachtTotNaQuotum = null } = {}) {
  if (typeof wachtTotNaQuotum === "function") wachtBerekening = wachtTotNaQuotum;
  const oud = opgeslagen && typeof opgeslagen === "object" ? opgeslagen : {};
  const zelfdeDag = oud.dag != null && oud.dag === dag;
  limieten.zetAliassen(oud.aliassen); // wat eerdere runs over -latest-namen leerden
  modelStaat = { dag, modellen: {} };
  for (const [model, m] of Object.entries(oud.modellen || {})) {
    if (!m || typeof m !== "object") continue;
    const wachtTot = m.wachtTot && new Date(m.wachtTot) > nu ? m.wachtTot : null; // een wachttijd die loopt blijft gelden
    // Oudere statussen bewaarden de naam waarmee werd aangeroepen; dezelfde teller telt nu samen.
    const bucket = limieten.bucketVan(model);
    const doel = modelStaat.modellen[bucket] || (modelStaat.modellen[bucket] = { gebruikt: 0, wachtTot: null });
    if (zelfdeDag) {
      doel.gebruikt += Number(m.gebruikt) || 0;
      for (const veld of ["tokensIn", "tokensUit", "tokensDenk"]) {
        if (Number(m[veld]) > 0) doel[veld] = (doel[veld] || 0) + Number(m[veld]);
      }
    }
    if (wachtTot && (!doel.wachtTot || wachtTot > doel.wachtTot)) doel.wachtTot = wachtTot;
  }
}

function geefModelStaat() {
  return { ...JSON.parse(JSON.stringify(modelStaat)), aliassen: limieten.geefAliassen() };
}

function staatVan(bucket) {
  if (!modelStaat.modellen[bucket]) modelStaat.modellen[bucket] = { gebruikt: 0, wachtTot: null };
  return modelStaat.modellen[bucket];
}

/** Voor de tests: alles terug naar het begin. */
function resetModelStaat() {
  modelStaat = { dag: null, modellen: {} };
  beschikbaarLijst = null;
  gemeldeOntbrekend.clear();
  gemeldeAliassen.clear();
  gemeldeGroot.clear();
  limieten.resetAliassen();
  limieten.resetVensters();
  limieten.resetStatistiek();
}

/** "retry in 1h2m3s": zo leest wachtTotNaQuotum (nh-anp.js) een wachttijd. */
function wachtTekst(totIso, nu) {
  const sec = Math.max(1, Math.ceil((new Date(totIso).getTime() - nu.getTime()) / 1000));
  return `retry in ${Math.floor(sec / 3600)}h${Math.floor((sec % 3600) / 60)}m${sec % 60}s`;
}

// ---------------------------------------------------------------------------
// Welke modellen bestaan er? (één keer per run, alleen vanuit nh-anp.js)
// ---------------------------------------------------------------------------

const NIET_TEKSTMODEL = /(tts|image|live|audio|transcribe|embedding|robotics|computer|omni|lyria|genie)/;

/**
 * Zoekt voor een gewenste naam de echte naam. Bestaat de naam, dan is dat hem. Anders de
 * nieuwste naam die ermee begint ("gemini-3.6-flash" → "gemini-3.6-flash-preview-0915"),
 * zonder Lite-modellen als je om een gewoon model vraagt. Niets gevonden: null.
 */
function losOp(naam, beschikbaar) {
  if (!beschikbaar) return naam;
  if (beschikbaar.has(naam)) return naam;
  if (/-latest$/.test(naam)) return naam; // deze namen werken altijd, ook als de lijst ze niet noemt
  const lite = /lite/.test(naam);
  const kandidaten = [...beschikbaar]
    .filter((m) => m.startsWith(`${naam}-`) && !NIET_TEKSTMODEL.test(m) && (lite || !/lite/.test(m)))
    .sort();
  return kandidaten.length ? kandidaten[kandidaten.length - 1] : null;
}

/**
 * Vraagt Google welke modellen dit account kan gebruiken en bewaart de lijst voor
 * deze run. Mislukt het, dan werkt alles met de namen zoals ze staan. Geeft
 * { aantal, tekstmodellen } terug voor het logboek, of null.
 */
async function ontdekModellen(apiKey) {
  try {
    const namen = new Set();
    let pagina = "";
    for (let i = 0; i < 5; i++) {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200${pagina}`, {
        headers: { "x-goog-api-key": apiKey },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) return null;
      const json = await response.json();
      for (const m of json.models || []) {
        const methoden = m.supportedGenerationMethods || [];
        if (methoden.length && !methoden.includes("generateContent")) continue;
        namen.add(String(m.name || "").replace(/^models\//, ""));
      }
      if (!json.nextPageToken) break;
      pagina = `&pageToken=${encodeURIComponent(json.nextPageToken)}`;
    }
    namen.delete("");
    if (namen.size < 3) return null; // een lijst die zo klein is, klopt niet; dan blijven de namen staan
    beschikbaarLijst = namen;
    const tekstmodellen = [...namen].filter((m) => /flash|pro/.test(m) && !NIET_TEKSTMODEL.test(m)).sort();
    return { aantal: namen.size, tekstmodellen };
  } catch (fout) {
    console.warn(`  Modellenlijst van Google niet op te halen (${fout.message}); we gebruiken de namen zoals ze staan.`);
    return null;
  }
}

// De keten voor een klasse met de echte namen. Een naam die Google niet kent valt weg, en een
// naam die onder dezelfde teller valt als een eerdere (een -latest-alias naast het model zelf) ook:
// dezelfde bucket twee keer proberen is zinloos.
function werkKeten(klasse) {
  const uit = [];
  const buckets = new Set();
  for (const naam of ketenVoor(klasse)) {
    const echt = losOp(naam, beschikbaarLijst);
    if (!echt) {
      if (!gemeldeOntbrekend.has(naam)) {
        gemeldeOntbrekend.add(naam);
        console.warn(`  Gemini-model "${naam}" bestaat niet voor dit account; overgeslagen.`);
      }
      continue;
    }
    const bucket = limieten.bucketVan(echt);
    if (buckets.has(bucket) || uit.includes(echt)) continue;
    buckets.add(bucket);
    uit.push(echt);
  }
  return uit;
}


// Tijdelijke fouten van Google (overbelasting, storing): één verzoek mislukt dan,
// maar een paar seconden later lukt het vaak wel. Een 429 (quotum) valt hier
// bewust NIET onder: die heeft zijn eigen stroomonderbreker.
const HERPOGING_STATUSSEN = Object.freeze([500, 502, 503, 504]);
const HERPOGINGEN = 2; // extra pogingen per verzoek, dus hoogstens 3 aanroepen
const HERPOGING_PAUZE_MS = 3000; // pauze voor poging 2; daarna 3x zo lang (3 s, 9 s)
// Mislukken zoveel verzoeken achter elkaar (na alle pogingen) op een tijdelijke
// fout, dan start schrijfMeldingen / beslisZelfdeNieuwsfeit in deze run niets meer.
// De berichten blijven dan "overgeslagen" en komen bij de volgende run aan de beurt.
const OVERBELAST_STOP = 2;

/** Is dit een tijdelijke Google-fout waarbij een nieuwe poging zin heeft? */
function isTijdelijkeFout(fout) {
  return Boolean(fout) && HERPOGING_STATUSSEN.includes(fout.status);
}

/** Basispauze in ms. NHANP_AI_PAUZE_MS overschrijft de standaard (0 = niet wachten, voor tests). */
function herpogingPauzeMs() {
  const ingesteld = process.env.NHANP_AI_PAUZE_MS;
  if (ingesteld !== undefined && ingesteld !== "") {
    const n = Number(ingesteld);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return HERPOGING_PAUZE_MS;
}

const wacht = (ms) => (ms > 0 ? new Promise((klaar) => setTimeout(klaar, ms)) : Promise.resolve());

/**
 * Voert "poging" uit en probeert het bij een tijdelijke Google-fout (HTTP 500, 502,
 * 503, 504) opnieuw, met een oplopende pauze. Andere fouten (429, onbruikbaar antwoord,
 * netwerkfout) gaan meteen door. Bij een fout die na alle pogingen blijft staan,
 * krijgt de fout "tijdelijk = true", zodat de aanroeper kan zien dat het aan Google lag.
 */
async function metHerpogingen(model, poging) {
  const basis = herpogingPauzeMs();
  for (let nr = 0; ; nr++) {
    try {
      return await poging();
    } catch (fout) {
      if (!isTijdelijkeFout(fout)) throw fout;
      if (nr >= HERPOGINGEN) {
        fout.tijdelijk = true;
        throw fout;
      }
      const pauze = basis * 3 ** nr;
      console.warn(`  Gemini (${model}) tijdelijk niet beschikbaar (HTTP ${fout.status}); poging ${nr + 2}/${HERPOGINGEN + 1} over ${pauze / 1000} s.`);
      await wacht(pauze);
    }
  }
}

// ---------------------------------------------------------------------------
// Antwoord lezen
// ---------------------------------------------------------------------------

function parseAntwoord(tekst) {
  if (typeof tekst !== "string") return null;
  const schoon = tekst.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(schoon);
  } catch {
    const begin = schoon.indexOf("{");
    const eind = schoon.lastIndexOf("}");
    if (begin !== -1 && eind > begin) {
      try {
        return JSON.parse(schoon.slice(begin, eind + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// Melding voor de nieuwsdienst (NH-ANP)
// ---------------------------------------------------------------------------
//
// Twee modi per bericht:
//   "volledig"  kop, prio, tag + checklist (officiële en
//               organisatiebronnen die we mogen herschrijven); geen samenvatting
//   "analyse"   alleen tag + checklist, GEEN kop en geen tekst
//               (artikelen van andere redacties en onbekende bronnen)
//   "kop"       alleen kop + soort, geen tag of checklist (moties,
//               schriftelijke vragen, aanbestedingen: berichten waarvan de kop
//               uit de scraper komt en die nooit langs de AI gingen)
// Alles wat de AI teruggeeft wordt in wire.js gecontroleerd tegen de bron.
//
// BATCHES. Het gratis quotum telt verzoeken per minuut en per dag, én tokens per minuut (zie
// config/ai-modellen.json). Daarom gaan er per verzoek maximaal BATCH_GROOTTE berichten mee
// (van dezelfde modus), met hoogstens BATCH_TEKENS_PER_ITEM tekens brontekst per bericht. Elk
// bericht wordt apart gecontroleerd; een deels bruikbaar antwoord blijft
// bruikbaar en wat ontbreekt wordt bij een volgende run opnieuw geprobeerd.
//
// De functies hieronder gebruiken de aanroep roepGeminiWire.

const BATCH_GROOTTE = 6; // berichten per verzoek
const BATCH_TEKENS_PER_ITEM = 6000; // brontekst per bericht in een batch (de tekststap levert er hoogstens 6.000)
const MAX_OUTPUT_TOKENS_BATCH = 8192; // een batch heeft meer uitvoer nodig dan één bericht
const ZELFDE_PER_VERZOEK = 10; // twijfelparen per verzoek (dubbel nieuws)

/**
 * Eén Gemini-aanroep, met een eigen uitvoerlimiet. Dit is de ENIGE plek in het project die
 * generateContent aanroept: de nieuwsdienst (taak "nieuwsdienst") en Bron toevoegen/herstellen
 * (taak "ontdekking") gebruiken dezelfde keten, dezelfde tellers en dezelfde regels.
 * Geeft { data, tekst, verzoeken, model, modelVersie, klasse, bucket } terug; "verzoeken" telt de aanroepen die
 * Google heeft beantwoord (ook een antwoord dat geen geldige JSON bleek te zijn), want
 * die tellen mee voor het dagquotum. Een HTTP-fout telt niet.
 *
 * opties:
 *   klasse     "licht" (standaard) of "zwaar": kiest de reeks modellen uit config/ai-modellen.json
 *   terugval   een tweede klasse voor als de eerste helemaal vol of kapot is
 *   taak       "nieuwsdienst" (standaard) of "ontdekking": bepaalt welke klassen mogen en welk
 *              aandeel van de limieten de aanroep krijgt (config: taken)
 *   parseer    functie die het antwoord (tekst) tot data maakt; null = onbruikbaar, dan volgt het
 *              volgende model. Standaard: JSON lezen.
 *
 * KIEZEN VÓÓR DE AANROEP. Voor elk model in de keten kijkt de laag of de aanroep er nog bij past
 * in de laatste minuut (verzoeken en geschatte tokens, binnen het budget van deze taak) en in
 * de dag. Past hij niet, dan gaat hij naar het volgende model. Past hij nergens, dan wacht hij
 * tot de minuut weer ruimte geeft (hoogstens MAX_RONDES keer), in plaats van een 429 te vragen.
 *
 * FOUTEN. Een 429 wordt gelezen: "per dag" zet het model voor de rest van de quotumdag uit,
 * "per minuut" hooguit een minuut. Bij een tijdelijke Google-fout (HTTP 500, 502, 503, 504) probeert hij het
 * hoogstens HERPOGINGEN keer opnieuw, na 3 s en dan 9 s (zie metHerpogingen); daarna
 * volgt het volgende model. Een mislukte poging telt niet mee voor het dagquotum.
 * Blijft de fout staan, dan krijgt de fout "tijdelijk = true" en verandert de foutmelding niet.
 * Alleen als ALLE modellen falen komt er een fout, met status 429 als dat door het quotum kwam.
 * Elke aanroep heeft een tijdslimiet (licht 90 s, zwaar 180 s; NHANP_AI_TIMEOUT_MS).
 *
 * METEN. Elke beantwoorde aanroep schrijft een regel in het logboek: model, tokens in en uit, en wat er
 * de laatste minuut is verbruikt. Zo is zichtbaar wat het quotum opeet voordat er iets wordt ingekort.
 */
async function roepGeminiWire(prompt, apiKey, maxTokens = MAX_OUTPUT_TOKENS_BATCH, opties = {}) {
  const taak = opties.taak || "nieuwsdienst";
  const parseer = typeof opties.parseer === "function" ? opties.parseer : parseAntwoord;
  const gewenst = [opties.klasse === "zwaar" ? "zwaar" : "licht"];
  if (opties.terugval && !gewenst.includes(opties.terugval)) gewenst.push(opties.terugval === "zwaar" ? "zwaar" : "licht");
  const toegestaan = limieten.klassenVoorTaak(taak);
  const klassen = gewenst.filter((k) => toegestaan.includes(k));
  if (!klassen.length) {
    const fout = new Error(`taak "${taak}" mag klasse ${gewenst.join("/")} niet gebruiken (zie "taken" in config/ai-modellen.json)`);
    fout.verzoeken = 0;
    throw fout;
  }

  const klok = limieten.geefKlok();
  const wachten = limieten.wachtModus();
  const schatting = limieten.schatTokens(prompt);
  const telUitvoerMee = limieten.config().telUitvoerMee;

  let verzoeken = 0;
  let laatsteFout;
  let quotumGeraakt = false;
  let quotumTekst = "";
  const wachtTijden = [];
  const mislukt = []; // per model waarom het faalde, zodat de log niet alleen de laatste (vaak 404-)fout toont
  const uitgesloten = new Set(); // modellen die in deze aanroep een echte fout gaven: niet opnieuw proberen

  for (let ronde = 0; ronde < MAX_RONDES; ronde++) {
    let korteWacht = null; // ms tot het eerste model weer ruimte heeft, als dat binnen "even wachten" valt
    const korter = (ms) => {
      korteWacht = korteWacht === null ? ms : Math.min(korteWacht, ms);
    };
    quotumGeraakt = false;
    wachtTijden.length = 0;

    for (const klasse of klassen) {
      const keten = werkKeten(klasse);
      const uitvoer = klasse === "zwaar" ? Math.max(maxTokens, MIN_UITVOER_ZWAAR) : maxTokens;
      const limiet = getalUitEnv("NHANP_AI_TIMEOUT_MS", opties.tijdslimietMs || TIJDSLIMIET_MS[klasse]);
      for (let i = 0; i < keten.length; i++) {
        const model = keten[i];
        const sleutel = `${klasse}|${model}`;
        if (uitgesloten.has(sleutel)) continue;
        const bucket = limieten.bucketVan(model);
        const staat = staatVan(bucket);
        const nu = new Date(klok.nu());

        // 1. Dagcap en lopende wachttijd (bewaard in status.json)
        if (!(staat.wachtTot && new Date(staat.wachtTot) > nu) && staat.gebruikt >= capVoor(klasse, bucket)) {
          staat.wachtTot = wachtBerekening("per day", nu); // dagcap bereikt: tot de volgende quotumdag
          console.warn(`  Gemini (${bucket}) heeft de dagcap bereikt (${staat.gebruikt}); overgeslagen tot ${staat.wachtTot}.`);
        }
        if (staat.wachtTot && new Date(staat.wachtTot) > nu) {
          const rest = new Date(staat.wachtTot).getTime() - nu.getTime();
          quotumGeraakt = true;
          wachtTijden.push(staat.wachtTot);
          if (wachten && rest <= KORTE_WACHT_MAX_MS) korter(rest);
          continue;
        }

        // 2. De minutegrens: past deze aanroep er nog bij? (Alleen als we mogen wachten, zie wachtModus.)
        const bud = limieten.budget(bucket, klasse, taak, deels());
        if (wachten) {
          const p = limieten.past(bucket, schatting, bud, nu.getTime());
          if (!p.past) {
            quotumGeraakt = true;
            if (p.wachtMs === null) {
              wachtTijden.push(wachtBerekening("per day", nu)); // budget 0: dit model staat uit voor deze taak
            } else {
              wachtTijden.push(new Date(nu.getTime() + p.wachtMs).toISOString());
              korter(p.wachtMs);
            }
            continue;
          }
          if (schatting > bud.tpm && !gemeldeGroot.has(`${taak}|${bucket}`)) {
            gemeldeGroot.add(`${taak}|${bucket}`);
            console.warn(`  Gemini: een aanroep van ongeveer ${schatting} tokens is groter dan het minuutbudget van ${taak} voor ${bucket} (${bud.tpm}); kleinere invoer voorkomt dit.`);
          }
        }
        // Meteen in het venster zetten (zonder wachten ertussen): gelijktijdige aanroepen rekenen er dan mee.
        const reservering = limieten.reserveer(bucket, schatting);

        let uit;
        try {
          uit = await metHerpogingen(model, async () => {
            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                  temperature: TEMPERATUUR_WIRE,
                  responseMimeType: "application/json",
                  maxOutputTokens: uitvoer,
                },
              }),
              signal: AbortSignal.timeout(limiet),
            }).catch((fout) => {
              if (fout && (fout.name === "TimeoutError" || fout.name === "AbortError")) {
                throw new Error(`geen antwoord binnen ${Math.round(limiet / 1000)} s`);
              }
              throw fout;
            });
            if (!response.ok) {
              let foutTekst = `HTTP ${response.status}`;
              let googleFout = null;
              try {
                const foutJson = await response.json();
                if (foutJson.error) {
                  googleFout = foutJson.error;
                  if (foutJson.error.message) foutTekst += `: ${foutJson.error.message}`;
                }
              } catch {
                // geen JSON, laat de HTTP-status staan
              }
              const fout = new Error(foutTekst);
              fout.status = response.status;
              fout.googleFout = googleFout;
              throw fout;
            }
            verzoeken++;
            staat.gebruikt++;
            const antwoord = await response.json();
            meetAanroep({ antwoord, model, bucket, klasse, taak, staat, reservering, bud, schatting, telUitvoerMee });
            const kandidaat = antwoord && antwoord.candidates && antwoord.candidates[0];
            const delen = (kandidaat && kandidaat.content && kandidaat.content.parts) || [];
            const uitTekst = delen
              .filter((d) => !d.thought && typeof d.text === "string")
              .map((d) => d.text)
              .join("");
            if (!uitTekst) {
              throw new Error(`leeg antwoord (finishReason: ${(kandidaat && kandidaat.finishReason) || "onbekend"})`);
            }
            return { tekst: uitTekst, modelVersie: (antwoord && antwoord.modelVersion) || null };
          });
        } catch (fout) {
          laatsteFout = fout;
          mislukt.push({ model, tekst: fout.message, status: fout.status });
          if (fout.status === 429) {
            // Google zegt dat dit model vol zit: de aanroep blijft in het venster staan.
            const q = limieten.leesQuotumFout(fout.googleFout, fout.message);
            const klokNu = klok.nu();
            quotumGeraakt = true;
            quotumTekst = fout.message;
            fout.quotumSoort = q.soort;
            if (q.soort === "dag") {
              staat.wachtTot = wachtBerekening("per day", new Date(klokNu)); // voor de rest van de quotumdag
            } else if (q.soort === "minuut") {
              const rust = (q.wachtMs || 60_000) + 2000;
              staat.wachtTot = new Date(klokNu + rust).toISOString();
              if (wachten) korter(rust);
            } else {
              staat.wachtTot = wachtBerekening(fout.message, new Date(klokNu));
            }
            wachtTijden.push(staat.wachtTot);
            console.warn(`  Gemini (${model}) mislukte: ${fout.message}${q.soort === "minuut" ? " [minutegrens]" : q.soort === "dag" ? " [dagquotum]" : ""}`);
          } else {
            limieten.geefVrij(bucket, reservering); // een mislukte poging telt niet mee voor de minutegrens
            uitgesloten.add(sleutel);
            console.warn(`  Gemini (${model}) mislukte: ${fout.message}`);
          }
          continue;
        }
        const data = parseer(uit.tekst);
        if (data) {
          if (i > 0 || klasse !== klassen[0]) console.log(`  Gemini: reservemodel ${model} gebruikt (${klasse}).`);
          return { data, tekst: uit.tekst, verzoeken, model, bucket, modelVersie: uit.modelVersie, klasse };
        }
        laatsteFout = new Error("antwoord is geen geldige JSON");
        mislukt.push({ model, tekst: laatsteFout.message, status: undefined });
        uitgesloten.add(sleutel);
        console.warn(`  Gemini (${model}) gaf geen geldige JSON.`);
      }
    }

    // Niets gelukt. Zit het alleen aan de minutegrens, dan is even wachten genoeg.
    if (korteWacht !== null && wachten && ronde < MAX_RONDES - 1) {
      console.log(`  Gemini: alle beschikbare modellen zitten aan hun minutegrens; ${Math.ceil(korteWacht / 1000)} s wachten.`);
      await klok.wacht(korteWacht);
      continue;
    }
    break;
  }

  let fout;
  if (quotumGeraakt && !(laatsteFout && laatsteFout.tijdelijk)) {
    // Alle modellen waren vol. Een echte 429-melding van Google blijft staan (daar leest
    // nh-anp.js de wachttijd uit); anders maken we er een uit de vroegste wachttijd.
    const vroegste = wachtTijden.sort()[0];
    fout = new Error(quotumTekst || `HTTP 429: alle modellen zijn vol; ${vroegste ? wachtTekst(vroegste, new Date(klok.nu())) : "retry in 1h0m0s"}`);
    fout.status = 429;
  } else {
    fout = laatsteFout || new Error("alle modellen faalden");
    if (mislukt.length > 1) {
      // De laatste fout is vaak een 404 van een verdwenen reservemodel en zegt niets over waarom de eerste modellen
      // faalden. Toon de eerste echte fout vooraan, met alle pogingen erachter.
      const echt = mislukt.find((m) => m.status !== 404) || mislukt[mislukt.length - 1];
      const kort = (t) => String(t).replace(/\s+/g, " ").slice(0, 70);
      fout.message = `${echt.tekst} [alle pogingen: ${mislukt.map((m) => `${m.model}: ${kort(m.tekst)}`).join(" | ")}]`;
      fout.status = echt.status;
    }
  }
  fout.verzoeken = verzoeken;
  throw fout;
}

/**
 * Verwerkt wat Google over een beantwoorde aanroep meldt: past het minuutvenster aan met de echte tokens,
 * telt ze op in de teller van vandaag (status.json), leert welk model achter een -latest-naam zit en
 * schrijft één regel in het logboek.
 */
function meetAanroep({ antwoord, model, bucket, klasse, taak, staat, reservering, bud, schatting, telUitvoerMee }) {
  const gebruik = (antwoord && antwoord.usageMetadata) || {};
  const bekend = Number.isFinite(Number(gebruik.promptTokenCount));
  const tIn = bekend ? Number(gebruik.promptTokenCount) : schatting;
  const tUit = Number(gebruik.candidatesTokenCount) || 0;
  const tDenk = Number(gebruik.thoughtsTokenCount) || 0;
  if (bekend) limieten.pasAan(reservering, tIn + (telUitvoerMee ? tUit + tDenk : 0));

  if (tIn) staat.tokensIn = (staat.tokensIn || 0) + tIn;
  if (tUit) staat.tokensUit = (staat.tokensUit || 0) + tUit;
  if (tDenk) staat.tokensDenk = (staat.tokensDenk || 0) + tDenk;

  const stand = limieten.registreerGebruik({ taak, bucket, tokensIn: tIn, tokensUit: tUit, tokensDenk: tDenk });
  console.log(
    `  AI ${model}${bucket !== model ? ` (teller ${bucket})` : ""} [${taak}/${klasse}]: ${tIn} tokens in${bekend ? "" : " (geschat)"}, ${tUit} uit${tDenk ? `, ${tDenk} denk` : ""}; ` +
      `laatste minuut ${stand.verzoeken}/${bud.rpm} verzoeken en ${stand.tokens}/${bud.tpm} tokens.`
  );

  const geleerd = limieten.leerAlias(model, antwoord && antwoord.modelVersion);
  if (geleerd && !gemeldeAliassen.has(geleerd.alias)) {
    gemeldeAliassen.add(geleerd.alias);
    if (geleerd.gewijzigd) {
      // De naam wijst naar een ander model dan we dachten. Alleen deze aanroep, die net bewees waar hij bij hoort,
      // verhuist mee: wat eerder vandaag onder de oude teller is geteld kunnen we niet meer uit elkaar halen, en
      // eerdere aanroepen van het oude model zelf horen daar gewoon te blijven. Vanaf nu staat de alias bewaard.
      const doel = staatVan(geleerd.naar);
      staat.gebruikt = Math.max(0, staat.gebruikt - 1);
      doel.gebruikt += 1;
      for (const [veld, aantal] of [["tokensIn", tIn], ["tokensUit", tUit], ["tokensDenk", tDenk]]) {
        if (!aantal) continue;
        staat[veld] = Math.max(0, (staat[veld] || 0) - aantal);
        doel[veld] = (doel[veld] || 0) + aantal;
      }
      console.log(`  Gemini: ${geleerd.alias} blijkt ${geleerd.naar} te zijn (niet ${geleerd.van}); de tellers kloppen vanaf nu.`);
    } else {
      console.log(`  Gemini: ${geleerd.alias} is ${geleerd.naar} (door Google bevestigd).`);
    }
  }
}

const CHECKLIST_UITLEG = `CHECKLIST (feiten uit de bron; bij twijfel false of null):
- gevaar: true bij acuut gevaar voor mensen (brand, gaslek, instortingsgevaar, ernstig ongeval). Niet bij gewone wegwerkzaamheden.
- evacuatieOfNlAlert: true als er sprake is van ontruiming, evacuatie of een NL-Alert.
- gewondenOfDoden: true als er gewonden of doden worden genoemd.
- betrokkenen: het aantal getroffenen, gewonden of ontruimden als getal dat letterlijk in de bron staat, anders null.
- geldbedragEuro: een bedrag in euro dat letterlijk in de bron staat, in hele euro's (2,5 miljoen wordt 2500000), anders null.
- banen: het aantal banen dat verdwijnt of erbij komt, als getal dat letterlijk in de bron staat, anders null.
- bestuurlijkeCrisis: true bij aftreden of schorsing van een bestuurder, motie van wantrouwen, coalitiebreuk of integriteitsonderzoek naar bestuurders.
- besluitMetGrootGevolg: true bij een besluit dat veel inwoners direct raakt (sluiting van een voorziening, grote bouwplannen, belastingverhoging).
- tijdkritisch: true als het nu speelt of binnen enkele uren, en mensen direct moeten handelen.`;

const CHECKLIST_VOORBEELD = `"checklist": {
      "gevaar": false,
      "evacuatieOfNlAlert": false,
      "gewondenOfDoden": false,
      "betrokkenen": null,
      "geldbedragEuro": null,
      "banen": null,
      "bestuurlijkeCrisis": false,
      "besluitMetGrootGevolg": false,
      "tijdkritisch": false
    }`;

// Het soort bericht, met een bewijszin. Geen woordenlijst: de AI leest, de code controleert
// alleen dat de zin echt in de bron staat (wire.js).
const SOORT_UITLEG = `SOORT (kies precies één):
  incident: iets dat nu gebeurt of net gebeurd is en direct aandacht vraagt (ongeval, brand, stroomstoring, ontruiming, vermissing, grote politie-inzet, gewonden).
  uitkomst: de afloop of de beslissing van iets dat al langer speelde (uitspraak van een rechter, raadsbesluit, stemming, benoeming, aftreden, definitief besluit).
  gepland: een aankondiging van een vaste, geplande gebeurtenis in de toekomst (zitting, hoorzitting, stemming, opening, evenement).
  overig: alles anders, ook routine en gewone mededelingen. Twijfel je, kies dan overig.
SOORTZIN: kopieer bij incident, uitkomst en gepland LETTERLIJK één zin of zinsdeel uit de bron (titel of tekst) die je keuze onderbouwt. Bij overig: een lege tekst "".`;

// De tag (kolom) van een bericht: waar gaat het OVER, niet waar komt het
// vandaan. tags = [{ code, naam, hint }] uit config/rubrieken.json (zie tags.js).
function tagUitleg(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return "";
  const regels = tags.map((t) => `  ${t.code}: ${t.naam}${t.hint ? ` (${t.hint})` : ""}`).join("\n");
  return `TAG (kies precies één code uit deze lijst; het gaat erom waar het bericht OVER gaat, niet om de bron):
${regels}
  ALG: geen van bovenstaande past`;
}

function bronBlok(item, nr) {
  const tekst = (item.tekst || "").trim().slice(0, BATCH_TEKENS_PER_ITEM);
  return `BRON ${nr}:
Titel: ${item.titel || ""}
Bron: ${item.bronNaam || ""}
Datum: ${item.gepubliceerdOp || ""}
Tekst:
${tekst || "(geen tekst beschikbaar)"}`;
}

/**
 * Eén prompt voor een groep berichten van dezelfde modus. Het voorbeeld is
 * bewust verzonnen, zodat het model het niet overneemt.
 */
function bouwMeldingBatchPrompt(items, modus = "volledig", tags = []) {
  const n = items.length;
  if (modus === "kop") return bouwKopBatchPrompt(items);
  const volledig = modus !== "analyse";
  const tag = tagUitleg(tags);
  const tagVeld = tag ? `\n      "tag": "<code uit de lijst>",` : "";

  const intro = volledig
    ? `Je bent redacteur bij een ${context.nieuwsdienst()}, in de stijl van een persbureau: kort, feitelijk en neutraal.
Hieronder staan ${n} bron(nen). Schrijf voor ELKE bron een kop, kies een prio${tag ? ", een tag" : ""} en het soort bericht, en vul een checklist in. Je schrijft geen samenvatting: de lezer krijgt de volledige tekst van de bron te zien. Behandel elke bron los van de andere: gebruik voor een kop alleen de tekst van die ene bron.

kop
Eis: maximaal 14 woorden, tegenwoordige tijd, feitelijk. Noem wie of wat en de kern. Geen vraag, geen aanloktaal, geen uitroepteken.
Voorbeeld: "Fietspad langs de Vaart in ${context.gemeenteNaam()} twee weken dicht voor onderhoud"

prio
Een geheel getal van 2 tot en met 4:
  2: raakt veel inwoners of heeft direct gevolgen voor het dagelijks leven (verkeer, veiligheid, zorg, geld).
  3: relevant voor een kleinere groep, of een belangrijk besluit.
  4: routine of administratief (vergunning, bekendmaking, persbericht van een instelling).`
    : `Je analyseert berichten voor een ${context.nieuwsdienst()}. Hieronder staan ${n} bron(nen). Je schrijft zelf geen tekst: je ${tag ? "kiest een tag en " : ""}vult een checklist in. Behandel elke bron los van de andere.`;

  const regels = volledig
    ? `REGELS:
- Gebruik alleen wat in de bron staat. Staat iets er niet in, laat het dan weg. Verzin geen namen, getallen, data of plaatsen.
- Neem getallen letterlijk over; reken niets om en tel niets op.
- Is de brontekst te kort of te onduidelijk voor een kop, antwoord voor die bron dan {"nr": <nummer>, "onvoldoende": true}.
- Schrijf de kop in correct, helder Nederlands. Gebruik alleen woorden en namen zoals ze in de bron staan of gewone Nederlandse woorden; verzin geen woorden.`
    : `REGELS:
- Gebruik alleen wat in de bron staat. Verzin geen getallen, data of plaatsen.
- Is de brontekst te kort of te onduidelijk, antwoord voor die bron dan {"nr": <nummer>, "onvoldoende": true}.`;

  const voorbeeld = volledig
    ? `    {
      "nr": 1,
      "kop": "...",
      "prio": 3,${tagVeld}
      "soort": "overig",
      "soortZin": "",
      ${CHECKLIST_VOORBEELD}
    }`
    : `    {
      "nr": 1,${tagVeld}
      ${CHECKLIST_VOORBEELD}
    }`;

  return `${intro}

${tag ? `${tag}\n\n` : ""}${volledig ? `${SOORT_UITLEG}\n\n` : ""}${CHECKLIST_UITLEG}

${regels}

Geef ALLEEN geldige JSON terug, geen markdown-fences en geen andere tekst. Precies één object per bron, met het nummer van die bron, in dezelfde volgorde:
{
  "resultaten": [
${voorbeeld}
  ]
}

${items.map((item, i) => bronBlok(item, i + 1)).join("\n\n")}`;
}

// Modus "kop": alleen een kop en het soort bericht. Voor berichten waarvan de
// kop uit de scraper komt (moties, schriftelijke vragen, aanbestedingen).
function bouwKopBatchPrompt(items) {
  return `Je bent redacteur bij een ${context.nieuwsdienst()}, in de stijl van een persbureau: kort, feitelijk en neutraal.
Hieronder staan ${items.length} bron(nen). Schrijf voor ELKE bron een kop en geef het soort bericht. Behandel elke bron los van de andere: gebruik voor een kop alleen de tekst van die ene bron.

kop
Eis: maximaal 14 woorden, tegenwoordige tijd, feitelijk. Noem wie of wat en de kern. Geen vraag, geen aanloktaal, geen uitroepteken. Noem een uitkomst (aangenomen, verworpen, beantwoord) alleen als die in de bron staat.
Voorbeeld: "Gemeenteraad wil extra geld voor onderhoud van bruggen"

${SOORT_UITLEG}

REGELS:
- Gebruik alleen wat in de bron staat. Staat iets er niet in, laat het dan weg. Verzin geen namen, getallen, data of plaatsen.
- Neem getallen letterlijk over; reken niets om en tel niets op.
- Is de brontekst te kort of te onduidelijk voor een kop, antwoord voor die bron dan {"nr": <nummer>, "onvoldoende": true}.
- Schrijf de kop in correct, helder Nederlands. Gebruik alleen woorden en namen zoals ze in de bron staan of gewone Nederlandse woorden; verzin geen woorden.

Geef ALLEEN geldige JSON terug, geen markdown-fences en geen andere tekst. Precies één object per bron, met het nummer van die bron, in dezelfde volgorde:
{
  "resultaten": [
    { "nr": 1, "kop": "...", "soort": "overig", "soortZin": "" }
  ]
}

${items.map((item, i) => bronBlok(item, i + 1)).join("\n\n")}`;
}

// Geeft { onvoldoende: true } of { kop, prio, tag, checklist, type }
// terug (modus "analyse": { checklist, tag }), of null bij een
// onbruikbaar antwoord (modus "kop": { kop, type }). Een eventueel meegestuurde "tekst" wordt genegeerd. Checklist en tag
// gaan ongecontroleerd door; wire.js controleert ze tegen de bron en de lijst.
function valideerMelding(data, modus = "volledig") {
  if (!data || typeof data !== "object") return null;
  if (data.onvoldoende === true) return { onvoldoende: true };

  const checklist = data.checklist && typeof data.checklist === "object" ? data.checklist : null;
  const tag = typeof data.tag === "string" && data.tag.trim() ? data.tag.trim() : null;

  if (modus === "analyse") {
    if (!checklist) return null;
    return { checklist, tag };
  }

  if (typeof data.kop !== "string" || !data.kop.trim()) return null;
  const kop = data.kop.trim();
  if (kop.length > 160) return null;
  // Het soort: een onbekende waarde of een ontbrekende zin geeft geen soort (wire.js
  // controleert daarna of de zin in de bron staat).
  const soort = typeof data.soort === "string" ? data.soort.trim().toLowerCase() : "";
  const soortZin = typeof data.soortZin === "string" ? data.soortZin.trim().slice(0, 400) : "";
  const type = SOORTEN.includes(soort) ? { soort, zin: soortZin } : null;
  if (modus === "kop") return { kop, type };
  const prio = Number(data.prio);
  return {
    kop,
    prio: Number.isInteger(prio) ? prio : null,
    tag,
    checklist,
    type,
  };
}

// Groepeert items in batches van dezelfde modus, in de volgorde van de lijst
// (de lijst is al op belang gesorteerd). Een batch staat op de plek van zijn
// eerste item.
function maakBatches(items, grootte) {
  const batches = [];
  const open = { volledig: null, analyse: null, kop: null };
  for (const item of items) {
    const modus = item.modus === "analyse" ? "analyse" : item.modus === "kop" ? "kop" : "volledig";
    let batch = open[modus];
    if (!batch) {
      batch = { modus, items: [] };
      open[modus] = batch;
      batches.push(batch);
    }
    batch.items.push(item);
    if (batch.items.length >= grootte) open[modus] = null;
  }
  return batches;
}

/**
 * Schrijft meldingen of analyses voor een lijst items, in batches.
 *
 * @param {object[]} items  { id, modus, titel, tekst, bronNaam, gepubliceerdOp, ... }
 * @param {string}   apiKey
 * @param {number}   cap    hoogstens zoveel VERZOEKEN (niet berichten)
 * @param {object}   [opties] { tags: [{code,naam,hint}], batchGrootte }
 * @returns {Map} item.id naar { melding } | { onvoldoende: true } | { fout, status }.
 *   Op de Map staat ook "verzoeken": het aantal verzoeken dat Google beantwoordde
 *   (alleen die tellen voor het dagquotum).
 *
 * Items die niet aan bod kwamen (cap of quotum) krijgen { fout: "overgeslagen …" }
 * en worden bij een volgende run opnieuw geprobeerd.
 *
 * Stroomonderbreker: bij een 429 starten er geen nieuwe verzoeken meer.
 */
async function schrijfMeldingen(items, apiKey, cap, opties = {}) {
  const resultaten = new Map();
  resultaten.verzoeken = 0;
  if (!Array.isArray(items) || items.length === 0) return resultaten;

  const grootte = Math.max(1, opties.batchGrootte || BATCH_GROOTTE);
  const tags = opties.tags || [];
  const batches = maakBatches(items, grootte);
  const teDoen = batches.slice(0, Math.max(0, cap));

  let quotaHit = false;
  let overbelast = false; // Google gaf OVERBELAST_STOP keer achter elkaar een tijdelijke fout
  let tijdelijkAchtereen = 0;

  async function verwerkBatch(batch) {
    const prompt = bouwMeldingBatchPrompt(batch.items, batch.modus, tags);
    let antwoord;
    try {
      antwoord = await roepGeminiWire(prompt, apiKey);
    } catch (fout) {
      resultaten.verzoeken += fout.verzoeken || 0;
      for (const item of batch.items) resultaten.set(item.id, { fout: fout.message, status: fout.status });
      if (fout.status === 429) quotaHit = true;
      if (fout.tijdelijk && ++tijdelijkAchtereen >= OVERBELAST_STOP) overbelast = true;
      return;
    }
    tijdelijkAchtereen = 0;
    resultaten.verzoeken += antwoord.verzoeken;

    let lijst = [];
    if (Array.isArray(antwoord.data)) lijst = antwoord.data;
    else if (Array.isArray(antwoord.data.resultaten)) lijst = antwoord.data.resultaten;
    else if (batch.items.length === 1 && (antwoord.data.kop || antwoord.data.checklist || antwoord.data.onvoldoende)) {
      lijst = [{ ...antwoord.data, nr: 1 }]; // het model gaf één los object
    }
    const perNr = new Map();
    for (const r of lijst) {
      const nr = Number(r && r.nr);
      if (Number.isInteger(nr) && !perNr.has(nr)) perNr.set(nr, r);
    }

    batch.items.forEach((item, i) => {
      const r = perNr.get(i + 1);
      if (!r) {
        resultaten.set(item.id, { fout: "ontbreekt in het antwoord" });
        return;
      }
      const melding = valideerMelding(r, batch.modus);
      if (!melding) {
        resultaten.set(item.id, {
          fout: batch.modus === "analyse" ? "onvolledige analyse (checklist ontbreekt)" : "onvolledige melding (kop ontbreekt)",
        });
        return;
      }
      resultaten.set(item.id, melding.onvoldoende ? { onvoldoende: true } : { melding });
    });
  }

  for (let i = 0, p = parallel(); i < teDoen.length; i += p) {
    if (quotaHit || overbelast) break;
    await Promise.all(teDoen.slice(i, i + p).map(verwerkBatch));
    const gedaan = Math.min(i + p, teDoen.length);
    console.log(`  melding: ${gedaan}/${teDoen.length} verzoek(en), ${resultaten.size} bericht(en) verwerkt`);
  }
  if (overbelast) console.warn("  Gemini is overbelast: geen nieuwe verzoeken meer in deze run; de rest komt bij de volgende run.");

  for (const item of items) {
    if (!resultaten.has(item.id)) {
      resultaten.set(item.id, {
        fout: quotaHit
          ? "overgeslagen (quotum bereikt)"
          : overbelast
            ? "overgeslagen (Gemini overbelast, volgende run opnieuw)"
            : `overgeslagen (cap ${cap} verzoeken)`,
      });
    }
  }
  return resultaten;
}

// ---------------------------------------------------------------------------
// Dubbel nieuws: gaat het om hetzelfde nieuwsfeit?
// ---------------------------------------------------------------------------

function bouwZelfdeBatchPrompt(paren) {
  const blok = (x) => `Titel: ${x.titel || ""}\nBron: ${x.bronNaam || ""}\nTekst: ${(x.tekst || "").slice(0, 1500)}`;
  return `Hieronder staan ${paren.length} paar(en) berichten uit ${context.regio()}. Beoordeel elk paar los van de andere: gaat het om HETZELFDE nieuwsfeit, dus dezelfde gebeurtenis of hetzelfde besluit, ook als ze anders zijn geschreven?
Antwoord alleen "zelfde": true als het over dezelfde gebeurtenis gaat. Een vervolg, een reactie, een ander aspect of een soortgelijke maar andere gebeurtenis is "zelfde": false.

${paren
  .map((p, i) => `PAAR ${i + 1}\nBERICHT A\n${blok(p.a)}\n\nBERICHT B\n${blok(p.b)}`)
  .join("\n\n")}

Geef ALLEEN geldige JSON terug, geen markdown-fences en geen andere tekst. Precies één object per paar, met het nummer van het paar:
{ "antwoorden": [ { "nr": 1, "zelfde": true } ] }`;
}

/**
 * Beslist voor een lijst twijfelparen of ze hetzelfde nieuwsfeit zijn, tot
 * ZELFDE_PER_VERZOEK paren per verzoek.
 *
 * @param {object[]} paren  { sleutel, a, b }
 * @param {string}   apiKey
 * @param {number}   cap    hoogstens zoveel VERZOEKEN
 * @returns {Map} sleutel naar true | false | null (null bij een fout of
 *   overgeslagen). Op de Map staan ook "verzoeken" (beantwoorde verzoeken) en
 *   "quotum" (true bij een 429, met de melding in "quotumTekst"). Stopt bij een 429.
 */
async function beslisZelfdeNieuwsfeit(paren, apiKey, cap) {
  const uit = new Map();
  uit.verzoeken = 0;
  const lijst = paren || [];
  const groepen = [];
  for (let i = 0; i < lijst.length; i += ZELFDE_PER_VERZOEK) groepen.push(lijst.slice(i, i + ZELFDE_PER_VERZOEK));
  const teDoen = groepen.slice(0, Math.max(0, cap));

  let quotaHit = false;
  let overbelast = false; // OVERBELAST_STOP keer achter elkaar een tijdelijke Google-fout
  let tijdelijkAchtereen = 0;

  async function verwerkGroep(groep) {
    let antwoord;
    try {
      antwoord = await roepGeminiWire(bouwZelfdeBatchPrompt(groep), apiKey, 2048);
    } catch (fout) {
      uit.verzoeken += fout.verzoeken || 0;
      for (const paar of groep) uit.set(paar.sleutel, null);
      if (fout.status === 429) {
        quotaHit = true;
        uit.quotumTekst = fout.message;
      }
      if (fout.tijdelijk && ++tijdelijkAchtereen >= OVERBELAST_STOP) overbelast = true;
      return;
    }
    tijdelijkAchtereen = 0;
    uit.verzoeken += antwoord.verzoeken;
    let antwoorden = [];
    if (Array.isArray(antwoord.data)) antwoorden = antwoord.data;
    else if (Array.isArray(antwoord.data.antwoorden)) antwoorden = antwoord.data.antwoorden;
    else if (groep.length === 1 && typeof antwoord.data.zelfde === "boolean") antwoorden = [{ ...antwoord.data, nr: 1 }];
    const perNr = new Map();
    for (const a of antwoorden) {
      const nr = Number(a && a.nr);
      if (Number.isInteger(nr) && !perNr.has(nr)) perNr.set(nr, a);
    }
    groep.forEach((paar, i) => {
      const a = perNr.get(i + 1);
      uit.set(paar.sleutel, a && typeof a.zelfde === "boolean" ? a.zelfde : null);
    });
  }

  for (let i = 0, p = parallel(); i < teDoen.length; i += p) {
    if (quotaHit || overbelast) break;
    await Promise.all(teDoen.slice(i, i + p).map(verwerkGroep));
  }
  for (const paar of lijst) {
    if (!uit.has(paar.sleutel)) uit.set(paar.sleutel, null);
  }
  uit.quotum = quotaHit;
  return uit;
}

module.exports = {
  schrijfMeldingen,
  beslisZelfdeNieuwsfeit,
  roepGeminiWire, // ook voor de AI-controle van de prioriteitsfunctie (prioriteit/ai.js)
  ketenVoor,
  capVoor,
  deels,
  deelVan,
  laadModelStaat,
  geefModelStaat,
  resetModelStaat,
  ontdekModellen,
  losOp,
  BATCH_TEKENS_PER_ITEM,
  isTijdelijkeFout,
  HERPOGING_STATUSSEN,
  HERPOGINGEN,
  OVERBELAST_STOP,
  PROMPT_VERSIE_WIRE,
  MODELLEN,
  BATCH_GROOTTE,
  ZELFDE_PER_VERZOEK,
  bouwMeldingBatchPrompt,
  bouwKopBatchPrompt,
  SOORTEN,
  bouwZelfdeBatchPrompt,
  maakBatches,
  valideerMelding,
  parseAntwoord,
};
