// ai/gemini-limieten.js
//
// De gedeelde kant van alle Gemini-aanroepen in dit project. Twee plekken roepen Gemini aan
// (de nieuwsdienst en Bron toevoegen/herstellen) en ze delen één sleutel en dus één quotum.
// Dit bestand is het enige dat weet welke modellen er zijn en wat hun grenzen zijn:
//
//   - leest config/ai-modellen.json (modellen, klassen, limieten, aandelen per taak);
//   - zet een modelnaam om naar zijn "bucket" (de teller waar Google hem onder telt), zodat
//     gemini-flash-lite-latest en gemini-3.5-flash-lite niet twee keer meetellen;
//   - houdt per bucket bij wat er de laatste minuut is gevraagd (verzoeken en tokens) en zegt
//     VÓÓR een aanroep of die er nog bij past (binnen "veiligheid", standaard 80% van de limiet);
//   - leest een 429 van Google: ging het om de minuut (even wachten) of om de dag (model uit)?
//   - telt wat er echt verbruikt is (tokens in/uit) zodat de logs laten zien wat het quotum opeet.
//
// Er staat bewust niets in dit bestand per bron of per gemeente: wat hier geregeld is, geldt
// voor elke bron die nu bestaat en voor elke die er later bij komt.
//
// DELEN TUSSEN PROCESSEN. De matrixjobs van de nieuwsdienst en de ontdekking draaien op aparte
// computers en zien elkaars minutetellers niet. Daarom krijgt elke taak een VAST aandeel van de
// limieten (config: taken.<naam>.aandeel), en de nieuwsdienst deelt het zijne nog eens door het
// aantal gemeenten dat tegelijk draait (NHANP_AI_DEELS). Zo kunnen ze elkaar niet in de weg zitten
// zonder dat ze iets van elkaar hoeven te weten.
"use strict";

const fs = require("fs");
const path = require("path");

const CONFIG_PAD = path.join(__dirname, "..", "..", "config", "ai-modellen.json");
const MINUUT_MS = 60_000;
const QUOTUM_TZ = "America/Los_Angeles"; // Google telt de dag vanaf middernacht Pacific (zoals nh-anp.js)
const KLASSEN = Object.freeze(["licht", "zwaar"]);

// Wordt alleen gebruikt als config/ai-modellen.json ontbreekt of kapot is: dan werkt alles gewoon door.
const NOOD_CONFIG = Object.freeze({
  veiligheid: 0.8,
  tekensPerToken: 3.5,
  telUitvoerMee: false,
  taken: {
    nieuwsdienst: { klassen: ["licht", "zwaar"], aandeel: 0.6, verdeeldOverGemeenten: true },
    ontdekking: { klassen: ["licht"], aandeel: 0.4, verdeeldOverGemeenten: false },
  },
  standaardLimieten: {
    licht: { verzoekenPerMinuut: 15, tokensPerMinuut: 250000, verzoekenPerDag: 500 },
    zwaar: { verzoekenPerMinuut: 5, tokensPerMinuut: 250000, verzoekenPerDag: 20 },
  },
  modellen: [
    { id: "gemini-3.5-flash-lite", klasse: "licht" },
    { id: "gemini-3.1-flash-lite", klasse: "licht" },
    { id: "gemini-flash-lite-latest", klasse: "licht", isAliasVan: "gemini-3.5-flash-lite" },
    { id: "gemini-3.8-flash", klasse: "zwaar" },
    { id: "gemini-3.6-flash", klasse: "zwaar" },
    { id: "gemini-flash-latest", klasse: "zwaar", isAliasVan: "gemini-3.8-flash" },
  ],
});

// ---------------------------------------------------------------------------
// Klok (vervangbaar voor tests)
// ---------------------------------------------------------------------------

const echteKlok = { nu: () => Date.now(), wacht: (ms) => new Promise((klaar) => setTimeout(klaar, ms)) };
let klok = echteKlok;
const zetKlok = (nieuw) => {
  klok = nieuw || echteKlok;
};
const geefKlok = () => klok;

/**
 * Mogen we wachten en de minutegrens bewaken? Niet in de tests van dit project (die gebruiken
 * een nep-Google zonder echte limieten en mogen niet minuten stilstaan). Voor je eigen tests:
 * NHANP_AI_MINUUTLIMIET=1 zet het aan, NHANP_AI_PAUZE_MS=0 of =0 voor MINUUTLIMIET zet het uit.
 */
function wachtModus(env = process.env) {
  if (env.NHANP_AI_MINUUTLIMIET === "1") return true;
  if (env.NHANP_AI_MINUUTLIMIET === "0") return false;
  if (env.NHANP_AI_PAUZE_MS === "0") return false;
  if (env.NODE_TEST_CONTEXT) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Configuratie
// ---------------------------------------------------------------------------

function getal(x, standaard, min = 0) {
  const n = Number(x);
  return Number.isFinite(n) && n >= min ? n : standaard;
}

function leesLimieten(o) {
  if (!o || typeof o !== "object") return null;
  const rpm = Number(o.verzoekenPerMinuut);
  const tpm = Number(o.tokensPerMinuut);
  const rpd = Number(o.verzoekenPerDag);
  if (![rpm, tpm, rpd].every((n) => Number.isFinite(n) && n >= 0)) return null;
  return { rpm, tpm, rpd };
}

/** Maakt van de ruwe JSON een veilige, volledige configuratie. Fouten geven een waarschuwing, geen crash. */
function normaliseer(raw, waarschuw = () => {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const veiligheid = Math.min(1, getal(r.veiligheid, 0.8, 0.1));

  const standaard = {};
  for (const klasse of KLASSEN) {
    standaard[klasse] = leesLimieten(r.standaardLimieten && r.standaardLimieten[klasse]) || leesLimieten(NOOD_CONFIG.standaardLimieten[klasse]);
  }

  const taken = {};
  for (const [naam, t] of Object.entries(r.taken && typeof r.taken === "object" ? r.taken : {})) {
    if (!t || typeof t !== "object") continue;
    const klassen = (Array.isArray(t.klassen) ? t.klassen : []).filter((k) => KLASSEN.includes(k));
    if (!klassen.length) {
      waarschuw(`taak "${naam}" heeft geen geldige klassen; genegeerd.`);
      continue;
    }
    taken[naam] = { klassen, aandeel: getal(t.aandeel, 1, 0.0001), verdeeldOverGemeenten: t.verdeeldOverGemeenten === true };
  }

  const perId = {};
  const volgorde = { licht: [], zwaar: [] };
  const aliassen = {};
  for (const m of Array.isArray(r.modellen) ? r.modellen : []) {
    if (!m || typeof m.id !== "string" || !m.id.trim()) continue;
    const id = m.id.trim();
    if (!KLASSEN.includes(m.klasse)) {
      waarschuw(`model "${id}": klasse moet "licht" of "zwaar" zijn; overgeslagen.`);
      continue;
    }
    if (perId[id]) {
      waarschuw(`model "${id}" staat twee keer in het bestand; de tweede is genegeerd.`);
      continue;
    }
    const alias = typeof m.isAliasVan === "string" && m.isAliasVan.trim() && m.isAliasVan.trim() !== id ? m.isAliasVan.trim() : null;
    let limieten = leesLimieten(m);
    if (!alias && !limieten) {
      if (m.verzoekenPerMinuut !== undefined || m.tokensPerMinuut !== undefined || m.verzoekenPerDag !== undefined) {
        waarschuw(`model "${id}": de limieten zijn geen getallen; de standaard van klasse ${m.klasse} geldt.`);
      }
      limieten = null; // valt terug op de standaard van de klasse
    }
    perId[id] = { id, klasse: m.klasse, limieten, alias };
    volgorde[m.klasse].push(id);
    if (alias) aliassen[id] = alias;
  }
  // Een keten mag nooit leeg zijn: ontbreekt een klasse, dan geldt de nood-lijst voor die klasse.
  for (const klasse of KLASSEN) {
    if (volgorde[klasse].length) continue;
    waarschuw(`geen enkel model voor klasse ${klasse}; de ingebouwde lijst geldt.`);
    for (const m of NOOD_CONFIG.modellen.filter((x) => x.klasse === klasse)) {
      perId[m.id] = { id: m.id, klasse, limieten: null, alias: m.isAliasVan || null };
      volgorde[klasse].push(m.id);
      if (m.isAliasVan) aliassen[m.id] = m.isAliasVan;
    }
  }
  // Een alias moet naar een bestaand model of naar een naam wijzen; een lus (a -> b -> a) is onzin.
  for (const [a, b] of Object.entries(aliassen)) {
    if (aliassen[b] === a) {
      waarschuw(`"${a}" en "${b}" verwijzen naar elkaar; "${a}" telt als eigen model.`);
      delete aliassen[a];
      perId[a].alias = null;
    }
  }

  const heeftTaken = Object.keys(taken).length > 0;
  return {
    veiligheid,
    tekensPerToken: getal(r.tekensPerToken, 3.5, 1),
    telUitvoerMee: r.telUitvoerMee === true,
    taken: heeftTaken ? taken : JSON.parse(JSON.stringify(NOOD_CONFIG.taken)),
    standaard,
    perId,
    volgorde,
    aliassen,
    ids: new Set(Object.keys(perId)),
  };
}

let cfg = null;
let configWaarschuwd = false;

function laadConfig(pad = CONFIG_PAD) {
  const waarschuw = (tekst) => console.warn(`  config/ai-modellen.json: ${tekst}`);
  try {
    cfg = normaliseer(JSON.parse(fs.readFileSync(pad, "utf-8")), waarschuw);
  } catch (fout) {
    if (!configWaarschuwd) {
      configWaarschuwd = true;
      console.warn(`  config/ai-modellen.json niet te lezen (${fout.message}); de ingebouwde modellenlijst geldt.`);
    }
    cfg = normaliseer(NOOD_CONFIG);
  }
  return cfg;
}

const config = () => cfg || laadConfig();

/** Voor de tests: een eigen configuratie in plaats van het bestand. */
function zetConfig(raw) {
  cfg = normaliseer(raw, () => {});
  return cfg;
}
function resetConfig() {
  cfg = null;
  configWaarschuwd = false;
}

/** De modellen van een klasse, in de volgorde van het bestand. */
const ketenNamen = (klasse) => [...(config().volgorde[klasse] || config().volgorde.licht)];

/** Welke klassen mag een taak gebruiken? Een taak die niet in het bestand staat mag alles. */
function klassenVoorTaak(taak) {
  const t = config().taken[taak];
  return t ? [...t.klassen] : [...KLASSEN];
}

// ---------------------------------------------------------------------------
// Aliassen en buckets
// ---------------------------------------------------------------------------

// Wat we tijdens een run (of een eerdere run) van de antwoorden van Google leerden:
// "gemini-flash-lite-latest" bleek gemini-3.5-flash-lite te zijn. Dat wint van het configbestand.
let geleerd = {};

const schoon = (naam) => String(naam || "").replace(/^models\//, "");

/** De naam, of de langste id uit het configbestand waar hij een versie van is (…-preview-0915). */
function zonderAlias(naam) {
  const n = schoon(naam);
  const c = config();
  if (c.ids.has(n)) return n;
  let beste = null;
  for (const id of c.ids) {
    if (!n.startsWith(`${id}-`)) continue;
    const rest = n.slice(id.length + 1);
    if (!/lite/.test(id) && /^lite/.test(rest)) continue; // een Lite-variant is geen gewoon Flash-model
    if (!beste || id.length > beste.length) beste = id;
  }
  return beste || n;
}

/** De teller waaronder Google deze modelnaam telt. */
function bucketVan(naam) {
  let n = schoon(naam);
  for (let i = 0; i < 4; i++) {
    const volgende = geleerd[n] || config().aliassen[n];
    if (!volgende || volgende === n) break;
    n = schoon(volgende);
  }
  return zonderAlias(n);
}

/**
 * Leert uit een antwoord (modelVersion) welk model achter een -latest-naam zit. Geeft
 * { alias, van, naar, gewijzigd } terug als er iets te leren viel, anders null.
 */
function leerAlias(aanroepNaam, modelVersie) {
  const alias = schoon(aanroepNaam);
  const echt = schoon(modelVersie);
  if (!/^gemini-/.test(echt) || alias === echt) return null;
  if (!/-latest$/.test(alias) && !config().aliassen[alias]) return null;
  const naar = zonderAlias(echt);
  const van = bucketVan(alias);
  geleerd[alias] = naar;
  return { alias, van, naar, gewijzigd: van !== naar };
}

const zetAliassen = (obj) => {
  geleerd = {};
  if (!obj || typeof obj !== "object") return;
  for (const [a, b] of Object.entries(obj)) if (typeof a === "string" && typeof b === "string" && a && b) geleerd[a] = b;
};
const geefAliassen = () => ({ ...geleerd });

function resetAliassen() {
  geleerd = {};
}

// ---------------------------------------------------------------------------
// Limieten en budgetten
// ---------------------------------------------------------------------------

function klasseRaden(bucket) {
  const m = config().perId[bucket];
  if (m) return m.klasse;
  return /lite/.test(bucket) ? "licht" : "zwaar";
}

/** De echte limieten van een bucket: uit het bestand, anders de standaard van de klasse. */
function limietenVan(bucket, klasse) {
  const m = config().perId[bucket];
  if (m && m.limieten) return m.limieten;
  return config().standaard[klasse || klasseRaden(bucket)] || config().standaard.licht;
}

/**
 * Welk deel van een model is voor deze taak? Het aandeel is een gewicht ten opzichte van alle
 * taken die dezelfde klasse mogen gebruiken. Mag alleen de nieuwsdienst zwaar, dan is zwaar
 * helemaal voor hem (1). Een taak die niet in het bestand staat krijgt alles (1).
 */
function aandeelVoor(taak, klasse) {
  const taken = config().taken;
  const t = taken[taak];
  if (!t) return 1;
  if (!t.klassen.includes(klasse)) return 0;
  let som = 0;
  for (const x of Object.values(taken)) if (x.klassen.includes(klasse)) som += x.aandeel;
  return som > 0 ? t.aandeel / som : 1;
}

const verdeeld = (taak) => Boolean(config().taken[taak] && config().taken[taak].verdeeldOverGemeenten);

/**
 * Wat deze taak in dit proces hoogstens van een bucket mag vragen: de limiet, maal de
 * veiligheid, maal het aandeel van de taak, gedeeld door het aantal gemeenten dat tegelijk
 * draait (alleen voor taken die dat zeggen). Een limiet van 0 betekent: model uit.
 */
function budget(bucket, klasse, taak, deelsAantal = 1) {
  const L = limietenVan(bucket, klasse);
  const f = (config().veiligheid * aandeelVoor(taak, klasse)) / (verdeeld(taak) ? Math.max(1, Math.floor(deelsAantal) || 1) : 1);
  return {
    rpm: L.rpm === 0 ? 0 : Math.max(1, Math.floor(L.rpm * f)),
    tpm: L.tpm === 0 ? 0 : Math.max(1000, Math.floor(L.tpm * f)),
    rpd: L.rpd === 0 ? 0 : Math.max(1, Math.floor(L.rpd * f)),
    limieten: L,
  };
}

/** Het dagplafond voor de nieuwsdienst, vóór het delen door de gemeenten (dat doet de aanroeper met deelVan). */
function dagplafond(bucket, klasse, taak = "nieuwsdienst") {
  return Math.floor(limietenVan(bucket, klasse).rpd * config().veiligheid * aandeelVoor(taak, klasse));
}

/** Een eerste schatting van de invoer van een aanroep, in tokens. Achteraf geldt wat Google meldt. */
const schatTokens = (tekst) => Math.ceil(String(tekst || "").length / config().tekensPerToken);

/**
 * Hoeveel tekens HTML (of andere invoer) een taak per aanroep hoogstens mag meesturen, zodat
 * één aanroep nooit alleen al het minuutbudget opeet. We rekenen met 60% van het kleinste
 * minuutbudget in de keten; de rest is voor de instructies en eventuele feedback in de prompt.
 */
function maxInvoerTekens(taak, deelsAantal = 1) {
  const klasse = klassenVoorTaak(taak)[0] || "licht";
  let kleinste = Infinity;
  for (const id of ketenNamen(klasse)) {
    const b = budget(bucketVan(id), klasse, taak, deelsAantal);
    if (b.tpm > 0) kleinste = Math.min(kleinste, b.tpm);
  }
  if (!Number.isFinite(kleinste)) return 150_000;
  return Math.floor(kleinste * 0.6 * config().tekensPerToken);
}

// ---------------------------------------------------------------------------
// Het minuutvenster per bucket
// ---------------------------------------------------------------------------

const vensters = new Map(); // bucket -> [{ t, tokens }]

function venster(bucket, nu) {
  const lijst = (vensters.get(bucket) || []).filter((e) => nu - e.t < MINUUT_MS);
  vensters.set(bucket, lijst);
  return lijst;
}

function minuutStand(bucket, nu = klok.nu()) {
  const lijst = venster(bucket, nu);
  return { verzoeken: lijst.length, tokens: lijst.reduce((som, e) => som + e.tokens, 0) };
}

/**
 * Past een aanroep van "schatting" tokens er nog bij? { past: true }, of { past: false, wachtMs }
 * met de tijd tot er genoeg ruimte is (wachtMs null: het budget is 0, dus nooit). Een aanroep die
 * alleen al groter is dan het hele minuutbudget mag als er verder niets loopt: wachten helpt dan niet.
 */
function past(bucket, schatting, bud, nu = klok.nu()) {
  if (bud.rpm === 0 || bud.tpm === 0) return { past: false, wachtMs: null };
  const lijst = venster(bucket, nu);
  const somTokens = (l) => l.reduce((som, e) => som + e.tokens, 0);
  const past1 = (l) => l.length + 1 <= bud.rpm && (l.length === 0 || somTokens(l) + schatting <= bud.tpm);
  if (past1(lijst)) return { past: true };
  const rest = [...lijst].sort((a, b) => a.t - b.t);
  while (rest.length) {
    const eerste = rest.shift();
    if (past1(rest)) return { past: false, wachtMs: Math.max(0, eerste.t + MINUUT_MS - nu) + 250 };
  }
  return { past: true };
}

/** Zet een aanroep alvast in het venster (met de schatting), zodat gelijktijdige aanroepen ermee rekenen. */
function reserveer(bucket, schatting) {
  const e = { t: klok.nu(), tokens: schatting };
  const lijst = vensters.get(bucket) || [];
  lijst.push(e);
  vensters.set(bucket, lijst);
  return e;
}
const pasAan = (e, tokens) => {
  if (e && Number.isFinite(tokens)) e.tokens = tokens;
};
function geefVrij(bucket, e) {
  const lijst = vensters.get(bucket);
  if (!lijst || !e) return;
  const i = lijst.indexOf(e);
  if (i >= 0) lijst.splice(i, 1);
}
function resetVensters() {
  vensters.clear();
}

// ---------------------------------------------------------------------------
// Een 429 lezen
// ---------------------------------------------------------------------------

/** "retry in 1h2m3s" of "34.5s" naar milliseconden, of null. */
function leesWachttijdMs(tekst) {
  const s = String(tekst || "");
  const m = s.match(/retry in\s+((?:\d+(?:\.\d+)?\s*[hms]\s*)+)/i) || s.match(/retry(?:Delay)?"?\s*:?\s*"?((?:\d+(?:\.\d+)?\s*[hms]\s*)+)/i);
  if (!m) return null;
  const uren = Number((m[1].match(/(\d+(?:\.\d+)?)\s*h/i) || [])[1] || 0);
  const minuten = Number((m[1].match(/(\d+(?:\.\d+)?)\s*m/i) || [])[1] || 0);
  const seconden = Number((m[1].match(/(\d+(?:\.\d+)?)\s*s/i) || [])[1] || 0);
  const ms = Math.ceil(((uren * 60 + minuten) * 60 + seconden) * 1000);
  return ms > 0 ? ms : null;
}

/**
 * Wat bedoelt Google met deze 429? googleFout is het "error"-object uit het antwoord (met
 * details en quotaId's als Google die meegeeft), tekst de melding.
 *   "dag"     het dagquotum is op: het model gaat voor de rest van de quotumdag uit
 *   "minuut"  de minutegrens: even wachten (wachtMs) en het nog eens proberen
 *   "onbekend" Google zegt het niet; dan geldt de oude voorzichtige aanpak
 */
function leesQuotumFout(googleFout, tekst = "") {
  const details = googleFout && typeof googleFout === "object" ? googleFout.details || [] : [];
  const brandstof = `${JSON.stringify(details)} ${tekst} ${googleFout && googleFout.message ? googleFout.message : ""}`;
  const dag = /PerDay|per\s*day|daily/i.test(brandstof);
  const minuut = /PerMinute|per\s*minute/i.test(brandstof);
  let wachtMs = null;
  for (const d of Array.isArray(details) ? details : []) {
    if (d && typeof d.retryDelay === "string") wachtMs = leesWachttijdMs(`retry in ${d.retryDelay}`) || wachtMs;
  }
  if (wachtMs === null) wachtMs = leesWachttijdMs(tekst);
  let soort = "onbekend";
  if (dag) soort = "dag";
  else if (minuut) soort = "minuut";
  else if (wachtMs !== null && wachtMs <= 120_000) soort = "minuut";
  return { soort, wachtMs };
}

// ---------------------------------------------------------------------------
// Meten
// ---------------------------------------------------------------------------

const statistiek = new Map(); // "taak|bucket" -> getallen
let verbruikBijAfsluitenGeregistreerd = false;

/** Dag volgens Google (middernacht Pacific), als "2026-12-18". */
function quotumDagVan(datum = new Date(klok.nu())) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: QUOTUM_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(datum);
}

/** Houdt bij wat een beantwoorde aanroep kostte. Geeft de stand van de minuut terug voor het logboek. */
function registreerGebruik({ taak, bucket, tokensIn = 0, tokensUit = 0, tokensDenk = 0 }) {
  const sleutel = `${taak}|${bucket}`;
  const s = statistiek.get(sleutel) || { taak, bucket, verzoeken: 0, tokensIn: 0, tokensUit: 0, tokensDenk: 0, piekVerzoeken: 0, piekTokens: 0 };
  s.verzoeken += 1;
  s.tokensIn += tokensIn;
  s.tokensUit += tokensUit;
  s.tokensDenk += tokensDenk;
  const stand = minuutStand(bucket);
  s.piekVerzoeken = Math.max(s.piekVerzoeken, stand.verzoeken);
  s.piekTokens = Math.max(s.piekTokens, stand.tokens);
  statistiek.set(sleutel, s);
  if (taak === "ontdekking") registreerVerbruikBijAfsluiten();
  return stand;
}

const geefStatistiek = () => [...statistiek.values()].map((s) => ({ ...s }));
const resetStatistiek = () => statistiek.clear();

/** Een zin voor het logboek: wat is er in deze run per model verbruikt? */
function statistiekTekst(rijen = geefStatistiek()) {
  return rijen
    .map((s) => `${s.bucket} [${s.taak}]: ${s.verzoeken} verzoek(en), ${s.tokensIn} tokens in, ${s.tokensUit} uit${s.tokensDenk ? `, ${s.tokensDenk} denk` : ""}, piek ${s.piekVerzoeken}/min en ${s.piekTokens} tokens/min`)
    .join(" | ");
}

// ---------------------------------------------------------------------------
// Verbruik van de ontdekking, voor de nieuwsdienst
// ---------------------------------------------------------------------------
// Bron toevoegen en herstellen draaien niet bij elke run mee. Hun verbruik gaat naar een klein eigen
// bestand (data/ai-verbruik-ontdekking.json), zodat de nieuwsdienst het kan laten zien zonder
// dat er commits op status.json botsen. De grenzen zelf liggen vast in de aandelen hierboven.

function schrijfOntdekkingVerbruik(pad = process.env.AI_VERBRUIK_BESTAND) {
  if (!pad) return false;
  const rijen = geefStatistiek().filter((s) => s.taak === "ontdekking");
  if (!rijen.length) return false;
  const dag = quotumDagVan();
  let bestaand = {};
  try {
    bestaand = JSON.parse(fs.readFileSync(pad, "utf-8"));
  } catch {
    bestaand = {};
  }
  const modellen = bestaand && bestaand.dag === dag && bestaand.modellen && typeof bestaand.modellen === "object" ? bestaand.modellen : {};
  for (const r of rijen) {
    const m = modellen[r.bucket] || { verzoeken: 0, tokensIn: 0, tokensUit: 0, piekTokensPerMinuut: 0 };
    m.verzoeken += r.verzoeken;
    m.tokensIn += r.tokensIn;
    m.tokensUit += r.tokensUit;
    m.piekTokensPerMinuut = Math.max(m.piekTokensPerMinuut || 0, r.piekTokens);
    modellen[r.bucket] = m;
  }
  fs.mkdirSync(path.dirname(pad), { recursive: true });
  fs.writeFileSync(pad, `${JSON.stringify({ dag, bijgewerktOp: new Date().toISOString(), modellen }, null, 2)}\n`, "utf-8");
  return true;
}

function registreerVerbruikBijAfsluiten() {
  if (verbruikBijAfsluitenGeregistreerd || !process.env.AI_VERBRUIK_BESTAND) return;
  verbruikBijAfsluitenGeregistreerd = true;
  process.on("exit", () => {
    try {
      schrijfOntdekkingVerbruik();
    } catch {
      // het verbruik bewaren is een extra; het mag een run nooit laten falen
    }
  });
}

/** Het bewaarde verbruik van de ontdekking voor een quotumdag, of null. */
function leesOntdekkingVerbruik(pad, dag) {
  try {
    const j = JSON.parse(fs.readFileSync(pad, "utf-8"));
    if (!j || j.dag !== dag || !j.modellen) return null;
    return j;
  } catch {
    return null;
  }
}

function verbruikTekst(j) {
  if (!j || !j.modellen) return "";
  return Object.entries(j.modellen)
    .map(([m, v]) => `${m}: ${v.verzoeken} verzoek(en), ${v.tokensIn} tokens in, ${v.tokensUit} uit, piek ${v.piekTokensPerMinuut || 0} tokens/min`)
    .join(" | ");
}

module.exports = {
  KLASSEN,
  MINUUT_MS,
  CONFIG_PAD,
  NOOD_CONFIG,
  normaliseer,
  laadConfig,
  config,
  zetConfig,
  resetConfig,
  ketenNamen,
  klassenVoorTaak,
  zonderAlias,
  bucketVan,
  leerAlias,
  zetAliassen,
  geefAliassen,
  resetAliassen,
  limietenVan,
  aandeelVoor,
  budget,
  dagplafond,
  schatTokens,
  maxInvoerTekens,
  minuutStand,
  past,
  reserveer,
  pasAan,
  geefVrij,
  resetVensters,
  leesWachttijdMs,
  leesQuotumFout,
  quotumDagVan,
  registreerGebruik,
  geefStatistiek,
  resetStatistiek,
  statistiekTekst,
  schrijfOntdekkingVerbruik,
  leesOntdekkingVerbruik,
  verbruikTekst,
  wachtModus,
  zetKlok,
  geefKlok,
};
