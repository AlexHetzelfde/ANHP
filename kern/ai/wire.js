// verwerking/wire.js
//
// NH-ANP (2026-10-23, fase 2 op 2026-10-24): de persdienst-laag.
//
// Dit bestand maakt de inhoud van twee databestanden die de frontend leest:
//   data/berichten.json  de stroom: kop, korte tekst, rubriek, prio, versie,
//                        checklist, agendapunten, termijnen
//   data/agenda.json     de weekagenda: scrapete items (met het filter eerste
//                        keer of jubileum) plus agendapunten en termijnen die
//                        uit berichten komen
//
// Het bevat GEEN netwerk- of AI-aanroepen. Gemini zit in gemini.js
// (schrijfMeldingen); dit bestand bereidt voor en verwerkt het resultaat.
// Zonder API-sleutel werkt alles dus gewoon: dan staat in de stroom de
// originele kop zonder tekst.
//
// DRIE BEWUSTE KEUZES
//
// 1. Rubriek en standaardprio komen uit de BRON (rubrieken.js), niet uit de
//    AI. Dat is betrouwbaarder en uitlegbaar. De AI mag de prio alleen met
//    één stap bijstellen (begrensPrio) en geeft nooit prio 1: een flits is
//    een beslissing voor een mens.
//
// 2. De AI mag alleen herschrijven wat in de brontekst staat. Daar hoort een
//    harde controle bij: elk getal in de uitvoer moet ook in de bron staan
//    (cijfersKloppen). Faalt dat, dan blijft de originele kop staan en
//    krijgt het bericht controle: "cijfers-afgekeurd". Namen en plaatsen
//    worden NIET gecontroleerd; daarom staat in de frontend dat de kop door
//    de AI is geschreven. (De AI schrijft sinds 2026-11-11 alleen nog de kop;
//    de popup toont de volledige tekst uit het tekstarchief.)
//
// 3. Versies: een bericht is hetzelfde bericht als de url gelijk is. Is de
//    kop veranderd, of de brontekst merkbaar langer of korter geworden,
//    dan komt er een nieuw record bij met versie + 1. Het oude blijft staan
//    (zoals bij het ANP). Ruis zoals een reactieteller verandert de lengte
//    nauwelijks en telt dus niet. BEPERKING: dit werkt alleen voor berichten
//    die binnen het nieuwsvenster van de run vallen (circa twee dagen).

const crypto = require("crypto");
const { nieuwsSleutel } = require("../basis/publicatie-url");
const { TZ, kalenderdagAmsterdam, vandaagAmsterdam, dagVerschil } = require("../basis/hulpmiddelen");
const { profielVoor, RUBRIEKEN } = require("../basis/rubrieken");
const gemeenten = require("../basis/gemeenten");
const {
  REGEL_VERSIE,
  beoordeelAgendaRelevantie,
  datumUitTekst,
  klokUitTekst,
  termijnenUitTekst,
  titelGelijkenis,
} = require("../verwerking/agenda-regels");
const { neemAiOordeelOver } = require("../verwerking/agenda-claim");
const { isRegio } = require("../signalering/alert-regels");
const { locatieMetPlaats } = require("../verwerking/camera-reeks");
const { ONBEKEND, bepaalTag } = require("../verwerking/tags");
const { checklistUitPatronen } = require("../verwerking/patronen");
const spelling = require("./spelling");

// De tags (kolommen) uit config/rubrieken.json, zonder "Overig". Het veld "rubriek"
// van een bericht bevat de tag.
const TAG_CODES = RUBRIEKEN.map((r) => r.code).filter((c) => c !== ONBEKEND);
const TAG_NAMEN = Object.fromEntries(RUBRIEKEN.map((r) => [r.code, r.naam]));

const DAG_MS = 24 * 60 * 60 * 1000;

// Bewaartermijnen: zie basis/bewaartermijnen.js. De agenda loopt van vandaag tot AGENDA_VOORUIT_DAGEN vooruit; een
// item verdwijnt AGENDA_TERUG_DAGEN (= dagen na de einddatum) nadat het is afgelopen.
const { NIEUWS_BEWAAR_DAGEN, AGENDA_VOORUIT_DAGEN, AGENDA_NA_EINDDAG_DAGEN } = require("../basis/bewaartermijnen");
const AGENDA_TERUG_DAGEN = AGENDA_NA_EINDDAG_DAGEN;
const AGENDA_VERDWENEN_NA_DAGEN = 3;

const BERICHTEN_MAX_DAGEN = NIEUWS_BEWAAR_DAGEN; // gelijk aan de bewaartijd van de volledige teksten (tekstarchief.js); de stubs voor de dossiers (dossiers.js) blijven 60 dagen
const BERICHTEN_MAX_AANTAL = 1500;
const SEED_MAX_DAGEN = 7;

const MIN_TEKST_VOOR_AI = 80;
// Modus "kop" (2026-11-19): elk nieuwsbericht krijgt een AI-kop. Berichten die niet langs de
// AI gingen (geenAi: moties, schriftelijke vragen, aanbestedingen) krijgen alleen een kop en
// een soort. Twee bronnen blijven buiten: de stroomstoringkaart en de camerabesluiten, want hun
// kop is al een vaste, feitelijke regel uit de gegevens.
const MIN_TEKST_VOOR_KOP = 40;
const KOP_UITGESLOTEN_BRONNEN = new Set(gemeenten.bronIdsMetRol("geen-ai-kop"));
const SOORTEN = ["incident", "uitkomst", "gepland", "overig"];
// Hoeveel agendapunten één bericht hoogstens in de agenda zet (de AI-stap in
// functies/agenda-signalering.js vraagt er evenveel).
const MAX_AGENDAPUNTEN_PER_BERICHT = 8;
// Wat de kop-, tag- en checklistverzoeken van de AI per bericht te zien krijgen. De agenda-stap
// leest de volledige tekst: planBerichten geeft die apart mee (veld "agenda").
const AI_TEKST_MAX_TEKENS = 6000;
const TITEL_DUBBEL_DREMPEL = 0.5;
// Twee agendabronnen met (bijna) dezelfde naam op dezelfde dag zijn hetzelfde evenement. Strenger dan
// TITEL_DUBBEL_DREMPEL, want hier staan twee echte evenementen tegenover elkaar, geen kop en een evenementnaam.
const BRON_DUBBEL_DREMPEL = 0.85;
const AFGEKAPT_VANAF_TEKENS = 5900; // ARTIKEL_MAX_TEKENS is 6000
const MAX_KOP_TEKENS = 160;

// ---------------------------------------------------------------------------
// Kleine hulpfuncties
// ---------------------------------------------------------------------------

function korteId(tekst) {
  return crypto.createHash("sha1").update(String(tekst)).digest("hex").slice(0, 10);
}

// Kapt een tekst af op een woordgrens, zoals de tekststap dat deed toen de grens nog 6.000 was.
function kapAf(tekst, max) {
  if (tekst.length <= max) return tekst;
  const stuk = tekst.slice(0, max);
  const spatie = stuk.lastIndexOf(" ");
  return `${(spatie > max - 150 ? stuk.slice(0, spatie) : stuk).trim()}…`;
}

function opschonen(tekst) {
  return String(tekst ?? "").replace(/\s+/g, " ").trim();
}

function aantalWoorden(tekst) {
  const t = opschonen(tekst);
  return t ? t.split(" ").length : 0;
}

function schoneKop(titel) {
  const t = opschonen(titel);
  if (!t) return "(geen titel)";
  return t.length > MAX_KOP_TEKENS ? `${t.slice(0, MAX_KOP_TEKENS - 1).trimEnd()}…` : t;
}

function volgendeDag(dag, aantal) {
  const d = new Date(`${dag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + aantal);
  return d.toISOString().slice(0, 10);
}

// "HH:MM" op de Amsterdamse klok, of null bij een ongeldige datum.
function amsterdamTijd(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleTimeString("nl-NL", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

// Veel bronnen leveren alleen een datum; die staat dan op 00:00 Amsterdamse tijd.
function heeftEchteTijd(iso) {
  const t = amsterdamTijd(iso);
  return t !== null && t !== "00:00";
}

// Amsterdamse kalenderdag + klok → ISO (UTC). Rekent de zomer- en wintertijd uit.
function amsterdamNaarIso(dag, uur, minuut) {
  const [j, m, d] = dag.split("-").map(Number);
  const gok = Date.UTC(j, m - 1, d, uur, minuut);
  const getoond = new Intl.DateTimeFormat("sv-SE", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(gok));
  const [datumDeel, tijdDeel] = getoond.split(" ");
  const [uj, um, ud] = datumDeel.split("-").map(Number);
  const [uu, umin] = tijdDeel.split(":").map(Number);
  const verschil = Date.UTC(uj, um - 1, ud, uu, umin) - gok;
  return new Date(gok - verschil).toISOString();
}

// ---------------------------------------------------------------------------
// Tijd en status uit tekst (agenda)
// ---------------------------------------------------------------------------

const T = "(\\d{1,2})[:.](\\d{2})(?!\\d)";
const BEREIK_TIJD = new RegExp(`(?<![\\d:.])${T}\\s*(?:uur)?\\s*(?:-|–|—|tot)\\s*${T}`, "i");
const AANVANG_TIJD = new RegExp(`\\b(?:aanvang|om|vanaf|start(?:t)?(?:\\s+om)?|inloop)\\s*(?:om\\s*)?${T}`, "i");
const UUR_TIJD = new RegExp(`(?<![\\d:.])${T}\\s*uur`, "i");

function geldigeKlok(u, m) {
  return u >= 0 && u <= 23 && m >= 0 && m <= 59;
}

// Zoekt een begintijd (en eventueel eindtijd) in een stukje tekst.
// Geeft { start: [uur, min], eind: [uur, min] | null } of null.
function tijdUitTekst(tekst) {
  const t = opschonen(tekst);
  if (!t) return null;

  let m = t.match(BEREIK_TIJD);
  if (m && geldigeKlok(+m[1], +m[2]) && geldigeKlok(+m[3], +m[4])) {
    const start = [+m[1], +m[2]];
    const eind = [+m[3], +m[4]];
    const eindNaStart = eind[0] * 60 + eind[1] > start[0] * 60 + start[1];
    return { start, eind: eindNaStart ? eind : null };
  }
  m = t.match(AANVANG_TIJD);
  if (m && geldigeKlok(+m[1], +m[2])) return { start: [+m[1], +m[2]], eind: null };
  m = t.match(UUR_TIJD);
  if (m && geldigeKlok(+m[1], +m[2])) return { start: [+m[1], +m[2]], eind: null };
  return null;
}

const STATUS_PATRONEN = [
  ["VERVALLEN", /\b(vervalt|vervallen|afgelast|geannuleerd|gaat niet door)\b/i],
  ["VERPLAATST", /\bverplaatst\b/i],
  ["UITGESTELD", /\buitgesteld\b/i],
];

function statusUitTitel(titel) {
  const t = opschonen(titel);
  for (const [status, patroon] of STATUS_PATRONEN) {
    if (patroon.test(t)) return status;
  }
  return null;
}

// Hoorzittingen hebben titels als
// "2026-10-23 Vrijdag 23 oktober 2026 10:15 uur - Last onder dwangsom … - Stadhuis, Stadhuisplein 100, 1506 MZ Zaandam".
// De datum en tijd staan al in de agenda; het adres wordt de plaats.
const AGENDA_KOP_VOORVOEGSEL = /^\s*\d{4}-\d{2}-\d{2}\s+\p{L}+\s+\d{1,2}\s+\p{L}+\s+\d{4}\s+(?:om\s+)?\d{1,2}[:.]\d{2}\s*uur\s*[-–—]\s*/iu;
const POSTCODE = /\b\d{4}\s?[A-Z]{2}\b/;

function splitsAgendaTitel(titel) {
  let kop = opschonen(titel).replace(AGENDA_KOP_VOORVOEGSEL, "");
  let plaats = null;
  const idx = kop.lastIndexOf(" - ");
  if (idx > 0) {
    const staart = kop.slice(idx + 3).trim();
    if (POSTCODE.test(staart)) {
      plaats = staart;
      kop = kop.slice(0, idx).trim();
    }
  }
  return { kop: schoneKop(kop), plaats };
}

// ---------------------------------------------------------------------------
// Agenda
// ---------------------------------------------------------------------------

function maakAgendaItem(b, nu) {
  const profiel = profielVoor(b.bronId);
  const startDag = kalenderdagAmsterdam(b.gepubliceerdOp);
  if (!startDag) return null;

  const { kop, plaats } = splitsAgendaTitel(b.titel);
  let start;
  let eind = null;
  let heeftTijd = false;
  let tijdBron = "geen";

  const tijden = (b.speeltijden || []).filter(t => kalenderdagAmsterdam(t) === startDag);
  if (!heeftEchteTijd(b.gepubliceerdOp) && tijden.length === 1 && !b.alleenEinddag) {
    start = tijden[0];
    heeftTijd = true;
    tijdBron = "rooster";
  } else if (heeftEchteTijd(b.gepubliceerdOp)) {
    start = new Date(b.gepubliceerdOp).toISOString();
    heeftTijd = true;
    tijdBron = "veld";
  } else {
    const gevonden = !b.losseSpeeldag && !b.alleenEinddag && !b.speeltijden?.length && tijdUitTekst(`${b.titel || ""} ${b.samenvatting || ""}`);
    if (gevonden) {
      start = amsterdamNaarIso(startDag, gevonden.start[0], gevonden.start[1]);
      if (gevonden.eind) eind = amsterdamNaarIso(startDag, gevonden.eind[0], gevonden.eind[1]);
      heeftTijd = true;
      tijdBron = "tekst"; // uit de tekst gehaald: de frontend toont "±"
    } else {
      start = amsterdamNaarIso(startDag, 0, 0);
    }
  }

  if (b.eindDatum) {
    const e = new Date(b.eindDatum);
    if (!isNaN(e.getTime()) && e.getTime() > new Date(start).getTime()) eind = e.toISOString();
  }

  // Een eindtijd van precies 00:00 op een latere dag betekent: einde van de vorige dag.
  let eindDag = eind ? kalenderdagAmsterdam(eind) : startDag;
  if (eind && !b.eindInclusief && eindDag > startDag && amsterdamTijd(eind) === "00:00") eindDag = volgendeDag(eindDag, -1);
  if (eindDag < startDag) eindDag = startDag;

  return {
    id: korteId(`${b.url}|${startDag}`),
    url: b.url,
    kop: b.alleenEinddag ? "Laatste dag " + kop : kop,
    plaats: plaats || b.plaats || null,
    status: statusUitTitel(b.titel),
    rubriek: profiel.rubriek,
    herkomst: profiel.herkomst,
    afkomst: "bron",
    bronId: b.bronId,
    bronNaam: b.bronNaam,
    start,
    eind,
    startDag,
    eindDag,
    doorlopend: eindDag > startDag,
    heeftTijd,
    tijdBron,
    laatstGezienOp: nu.toISOString(),
  };
}

// Sommige agendabronnen plaatsen samenvattingsberichten tussen de echte evenementen (Waarheen heeft een bericht
// "Langlopende evenementen" dat alleen een lijst met andere evenementen is). Wat in het bronbestand bij
// profiel.negeerUrlPatronen staat (stukjes url, hoofdletters maken niet uit) komt nooit in de agenda.
function negeertUrl(bronId, url) {
  const patronen = profielVoor(bronId).negeerUrlPatronen;
  if (!Array.isArray(patronen) || !patronen.length || !url) return false;
  const u = String(url).toLowerCase();
  return patronen.some((p) => typeof p === "string" && p.trim() && u.includes(p.trim().toLowerCase()));
}

function agendaFilterVoor(id, bron) {
  return bron?.type === "ibabs-kalender" ? "alles" : profielVoor(id).agendaFilter;
}

function agendaItemsVanBronnen(ruweBerichten, bronPerId) {
  return ruweBerichten.filter((b) => {
    const bron = bronPerId[b.bronId];
    return bron && bron.soort === "agenda" && b.url && b.gepubliceerdOp && !negeertUrl(b.bronId, b.url);
  });
}

// Dezelfde URL en dag kunnen later een andere voorstelling krijgen.
function zelfdeAgendaBeoordeling(oud, item, filter) {
  return oud?.bronId === item.bronId && oud.kop === item.kop && !oud.inAfwachting &&
    oud.relevantie?.regelVersie === REGEL_VERSIE && oud.relevantie.filter === filter;
}

/**
 * Welke gescrapete agenda-items hebben nog een beoordeling nodig? Dat zijn
 * items van bronnen met agendaFilter "eerste-of-jubileum" waarvan de
 * opgeslagen beoordeling ontbreekt of van een oudere REGEL_VERSIE is.
 * Voor die items haalt nh-anp.js eenmalig de detailtekst op, want een
 * lijstregel van 250 tekens is te weinig om "eerste editie" te zien.
 * Dichtstbijzijnde datum eerst, hooguit "max" unieke detailpagina’s per run.
 */
function agendaTeVerrijken({ ruweBerichten, bronPerId, bestaand = [], max = 40, nu = new Date() }) {
  const vorige = new Map(bestaand.map((i) => [i.id, i]));
  const vandaag = kalenderdagAmsterdam(nu.toISOString());
  const eersteDag = volgendeDag(vandaag, -AGENDA_TERUG_DAGEN);
  const laatsteDag = volgendeDag(vandaag, AGENDA_VOORUIT_DAGEN);
  const kandidaten = [];
  const gezien = new Set();
  for (const b of agendaItemsVanBronnen(ruweBerichten, bronPerId)) {
    if (agendaFilterVoor(b.bronId, bronPerId[b.bronId]) !== "eerste-of-jubileum") continue;
    const item = maakAgendaItem(b, nu);
    if (!item || gezien.has(item.id)) continue; // dezelfde url op dezelfde dag staat soms dubbel in een lijst
    gezien.add(item.id);
    // Alleen items die straks ook in de agenda komen; anders vult een oud
    // item een plek die een komend evenement nodig heeft.
    if (item.eindDag < eersteDag || item.startDag > laatsteDag) continue;
    const oud = vorige.get(item.id);
    // Ook het filter moet kloppen: een item dat beoordeeld is toen de bron nog op "alles" stond, telt niet.
    const geldig = zelfdeAgendaBeoordeling(oud, item, "eerste-of-jubileum");
    const mistTijd = geldig && oud.zichtbaar && !oud.heeftTijd && !item.heeftTijd && !oud.tijdGecontroleerd && !b.alleenEinddag;
    if (!geldig || mistTijd) kandidaten.push({ b, item, mistTijd });
  }
  // Eerst wat vandaag en straks komt (dichtstbijzijnde datum eerst), daarna
  // wat al geweest is (meest recente eerst).
  kandidaten.sort((x, y) => {
    if (!!x.mistTijd !== !!y.mistTijd) return x.mistTijd ? 1 : -1;
    const xKomt = x.item.eindDag >= vandaag;
    const yKomt = y.item.eindDag >= vandaag;
    if (xKomt !== yKomt) return xKomt ? -1 : 1;
    if (xKomt) return x.item.startDag < y.item.startDag ? -1 : x.item.startDag > y.item.startDag ? 1 : 0;
    return x.item.startDag < y.item.startDag ? 1 : x.item.startDag > y.item.startDag ? -1 : 0;
  });
  const paginas = new Set();
  return kandidaten.map(k => k.b).filter(b => {
    const sleutel = b.bronId + "|" + b.url;
    if (paginas.has(sleutel)) return true;
    if (paginas.size >= max) return false;
    paginas.add(sleutel);
    return true;
  });
}

// Agendapunten en termijnen die uit berichten komen. Deze worden elke run
// opnieuw afgeleid uit de berichten zelf (nooit apart bewaard), zodat ze
// altijd kloppen met de laatste versie van het bericht.
function agendaItemsUitBerichten(records, nu) {
  const perGroep = new Map();
  for (const r of [...records].sort((a, b) => (a.versie || 1) - (b.versie || 1))) perGroep.set(r.groepId, r);
  const items = [];
  for (const r of perGroep.values()) {
    const basis = {
      url: r.url,
      rubriek: r.rubriek,
      herkomst: r.herkomst,
      bronId: r.bronId,
      bronNaam: r.bronNaam,
      berichtId: r.groepId,
      status: null,
      plaats: null,
      eind: null,
      doorlopend: false,
      relevantie: { zichtbaar: true, regel: "uit-bericht", woorden: null, regelVersie: REGEL_VERSIE },
      zichtbaar: true,
      inAfwachting: false,
      laatstGezienOp: nu.toISOString(),
    };
    (r.agendapunten || []).slice(0, MAX_AGENDAPUNTEN_PER_BERICHT).forEach((ap, i) => {
      items.push({
        ...basis,
        id: korteId(`${r.groepId}|ap${i}`),
        kop: ap.titel,
        plaats: ap.plaats || null,
        start: ap.start || amsterdamNaarIso(ap.dag, 0, 0),
        eind: ap.eind || null,
        startDag: ap.dag,
        eindDag: ap.dag,
        heeftTijd: Boolean(ap.start),
        tijdBron: ap.start ? "bericht" : "geen",
        afkomst: "bericht",
        zekerheid: ap.zekerheid || "afgeleid",
      });
    });
    (r.termijnen || []).forEach((t) => {
      items.push({
        ...basis,
        id: korteId(`${r.groepId}|termijn|${t.soort}|${t.dag}`),
        kop: `Laatste dag ${t.soort}: ${r.kop}`.slice(0, MAX_KOP_TEKENS),
        start: amsterdamNaarIso(t.dag, 0, 0),
        startDag: t.dag,
        eindDag: t.dag,
        heeftTijd: false,
        tijdBron: "geen",
        afkomst: "termijn",
        zekerheid: "letterlijk",
      });
    });
  }
  return items;
}

// Cameratoezicht: de dag NA het einde van elke reeks komt in de agenda, zodat je
// kijkt of het is verlengd. Net als de agendapunten uit berichten wordt dit elke
// run opnieuw afgeleid uit de reeksen (nooit apart bewaard): wordt de reeks
// verlengd, dan schuift het item naar de nieuwe einddatum.
const CAMERA_BRON_ID = gemeenten.bronIdsMetRol("camera")[0] || null; // de bron met de rol "camera"; zonder zo'n bron zijn er ook geen camerabesluiten

function agendaItemsUitCamera(reeksen, nu) {
  const profiel = profielVoor(CAMERA_BRON_ID);
  const items = [];
  for (const reeks of Array.isArray(reeksen) ? reeksen : []) {
    if (!reeks || !reeks.eind || !Array.isArray(reeks.besluiten) || !reeks.besluiten.length) continue;
    const dag = volgendeDag(reeks.eind, 1);
    const laatste = reeks.besluiten[reeks.besluiten.length - 1];
    items.push({
      id: korteId(`${reeks.id}|einde|${reeks.eind}`),
      url: laatste.url,
      kop: `Cameratoezicht ${locatieMetPlaats(reeks)}: periode afgelopen (t/m ${reeks.eind}), verlengd?`.slice(0, MAX_KOP_TEKENS),
      plaats: reeks.plaats || null,
      status: null,
      rubriek: profiel.rubriek,
      herkomst: profiel.herkomst,
      afkomst: "camera",
      bronId: CAMERA_BRON_ID,
      bronNaam: `Gemeente ${gemeenten.gemeente().naam}: cameratoezicht`,
      berichtId: korteId(laatste.url),
      reeksId: reeks.id,
      start: amsterdamNaarIso(dag, 0, 0),
      eind: null,
      startDag: dag,
      eindDag: dag,
      doorlopend: false,
      heeftTijd: false,
      tijdBron: "geen",
      relevantie: { zichtbaar: true, regel: "camera-einde", woorden: null, regelVersie: REGEL_VERSIE },
      zichtbaar: true,
      inAfwachting: false,
      zekerheid: "afgeleid",
      laatstGezienOp: nu.toISOString(),
    });
  }
  return items;
}

// Sleutel om namen van evenementen te vergelijken: kleine letters, zonder accenten, leestekens, emoji en
// dubbele spaties. "Kerstfeest bij Café Lamers!" en "kerstfeest bij cafe lamers" worden dezelfde sleutel.
function naamSleutel(kop) {
  return String(kop ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function dagenOverlappen(a, b) {
  return a.startDag <= b.eindDag && b.startDag <= a.eindDag;
}

// Twee losse sessies op dezelfde dag (andere begintijd) zijn geen dubbel. Bij een evenement van meer dagen
// en bij een item zonder echte tijd valt er niets te vergelijken.
function zelfdeBegintijd(a, b) {
  if (a.doorlopend || b.doorlopend || !a.heeftTijd || !b.heeftTijd) return true;
  return amsterdamTijd(a.start) === amsterdamTijd(b.start);
}

// Twee agendaitems uit bronnen: dezelfde naam (of vrijwel dezelfde) op dezelfde dag. Het maakt niet uit uit
// welke bron ze komen en of de link verschilt: sommige bronnen zetten één evenement onder twee links.
// Dezelfde naam op een andere dag is een evenement dat vaker plaatsvindt en dus geen dubbel.
function zelfdeBronEvenement(a, b) {
  if (a.url !== b.url && [a, b].every(i => /\/Agenda\/Index\//i.test(i.url))) return false;
  if (!dagenOverlappen(a, b) || !zelfdeBegintijd(a, b)) return false;
  const sa = naamSleutel(a.kop);
  const sb = naamSleutel(b.kop);
  if (!sa || !sb) return false;
  return sa === sb || titelGelijkenis(a.kop, b.kop) >= BRON_DUBBEL_DREMPEL;
}

// Een agendapunt uit een nieuwsbericht en een agendaitem uit een bron: dezelfde dag, en de koppen lijken op
// elkaar óf de evenementnaam beslaat het grootste deel van de kop van het bericht (of andersom). Een kop uit een artikel lijkt
// zelden woord voor woord op de naam in een agendabron, vandaar de tweede toets.
function nieuwsBetreftBron(nieuws, bron) {
  if (!(bron.startDag <= nieuws.startDag && nieuws.startDag <= bron.eindDag)) return false;
  if (titelGelijkenis(bron.kop, nieuws.kop) >= TITEL_DUBBEL_DREMPEL) return true;
  const nb = naamSleutel(bron.kop);
  const nn = naamSleutel(nieuws.kop);
  // De kortere naam moet minstens de helft van de woorden van de langere uitmaken. Anders hoort een algemene naam
  // als "Zaanstad Beraad" bij elke kop waarin hij voorkomt, ook bij één onderwerp van die vergadering, en zou het
  // nieuws-item de hele vergadering verbergen.
  const bevat = (groot, klein) =>
    klein.length >= 8 && klein.includes(" ") && ` ${groot} `.includes(` ${klein} `) && klein.split(" ").length / groot.split(" ").length >= 0.5;
  return bevat(nn, nb) || bevat(nb, nn);
}

// Welk van twee dubbele bronitems blijft staan: wat zichtbaar is, beoordeeld is, een echte tijd en een plaats heeft.
function itemKwaliteit(i) {
  return (i.zichtbaar ? 8 : 0) + (i.inAfwachting ? 0 : 4) + (i.heeftTijd ? 2 : 0) + (i.plaats ? 1 : 0);
}

// Vult alleen aan wat het doel mist; wat het doel zelf al heeft blijft staan. Tijden komen alleen mee als
// beide items op dezelfde dag beginnen, anders hoort de tijd bij een andere dag van het evenement.
function vulAan(doel, bron) {
  if (!doel.plaats && bron.plaats) doel.plaats = bron.plaats;
  if (!doel.status && bron.status) doel.status = bron.status; // bijvoorbeeld VERVALLEN
  if (bron.startDag === doel.startDag) {
    if (!doel.heeftTijd && bron.heeftTijd) {
      doel.start = bron.start;
      doel.heeftTijd = true;
      doel.tijdBron = bron.tijdBron;
    }
    if (doel.heeftTijd && !doel.eind && bron.eind && kalenderdagAmsterdam(bron.eind) === doel.startDag) doel.eind = bron.eind;
  }
  // Een nieuws-item krijgt ook de link naar de evenementpagina, zodat de lezer beide kan openen.
  if (doel.afkomst === "bericht" && bron.url && !doel.bronUrl) {
    doel.bronUrl = bron.url;
    doel.bronAgendaNaam = bron.bronNaam || null;
  }
}

// Een kopie zonder de samenvoeging van een vorige run: die wordt elke run opnieuw bepaald, zodat een item dat
// door een bericht verborgen was weer zichtbaar wordt als dat bericht uit de agenda verdwijnt.
function herstelSamenvoeging(i) {
  const kopie = { ...i };
  if (kopie.verborgenDoor) {
    kopie.zichtbaar = kopie.relevantie ? kopie.relevantie.zichtbaar !== false : false;
    delete kopie.verborgenDoor;
    delete kopie.samengevoegdMet;
  }
  return kopie;
}

/**
 * Haalt dubbelen uit de agenda, in drie stappen:
 *  1. Twee items uit bronnen met dezelfde naam op dezelfde dag (ook uit verschillende bronnen en met een
 *     andere link) worden één item. Het beste blijft staan en krijgt wat het mist van het andere. Dezelfde
 *     naam op een andere dag blijft staan.
 *  2. Staat een evenement ook in een agendapunt uit het nieuws, dan is dat nieuws-item leidend en blijft
 *     zichtbaar (het agendafilter geldt niet voor nieuws). Het bronitem wordt verborgen (verborgenDoor:
 *     "nieuws", samengevoegdMet: id) en wat het nieuws-item mist (tijd, plaats, status, link naar de
 *     evenementpagina) wordt uit het bronitem aangevuld.
 *  3. Hetzelfde evenement uit twee berichten: één keer tonen, het eerste bericht wint.
 * Het resultaat hangt alleen van de invoer af; er blijft niets van een vorige run hangen.
 * @param {object[]} items
 * @param {object} [teller]  krijgt bronDubbel (verwijderd) en metNieuwsSamengevoegd (verborgen)
 */
function ontdubbelAgenda(items, teller = {}) {
  teller.bronDubbel = 0;
  teller.metNieuwsSamengevoegd = 0;
  const werk = items.map(herstelSamenvoeging);

  // Stap 1: bron met bron.
  const bronnen = werk
    .filter((i) => i.afkomst === "bron")
    .sort((a, b) => itemKwaliteit(b) - itemKwaliteit(a) || (a.startDag < b.startDag ? -1 : a.startDag > b.startDag ? 1 : 0) || String(a.id).localeCompare(String(b.id)));
  const behouden = [];
  const weg = new Set();
  for (const b of bronnen) {
    const winnaar = behouden.find((w) => zelfdeBronEvenement(w, b));
    if (winnaar) {
      vulAan(winnaar, b);
      weg.add(b);
      teller.bronDubbel++;
    } else {
      behouden.push(b);
    }
  }

  // Stap 3 eerst: twee berichten over hetzelfde evenement.
  const berichten = [];
  for (const item of werk) {
    if (item.afkomst !== "bericht") continue;
    const eerder = berichten.find((u) => u.startDag === item.startDag && titelGelijkenis(u.kop, item.kop) >= TITEL_DUBBEL_DREMPEL);
    if (!eerder) berichten.push(item);
  }
  const berichtBlijft = new Set(berichten);

  // Stap 2: het nieuws-item is leidend.
  for (const nieuws of berichten) {
    for (const bron of behouden) {
      if (bron.verborgenDoor || !nieuwsBetreftBron(nieuws, bron)) continue;
      vulAan(nieuws, bron);
      bron.zichtbaar = false;
      bron.verborgenDoor = "nieuws";
      bron.samengevoegdMet = nieuws.id;
      teller.metNieuwsSamengevoegd++;
    }
  }

  return werk.filter((i) => (i.afkomst === "bron" ? !weg.has(i) : i.afkomst === "bericht" ? berichtBlijft.has(i) : true));
}

/**
 * Bouwt de agenda:
 *  1. alle gescrapete agenda-items (ook de komende weken), met het filter
 *     "eerste keer of jubileum" voor evenementenbronnen. De beoordeling
 *     wordt EENMAAL gedaan en bewaard; items zonder beoordeling staan op
 *     "inAfwachting" (verborgen) tot hun detailtekst is opgehaald. Items die
 *     afvallen blijven bewaard met zichtbaar: false;
 *     Bronitems met een url uit profiel.negeerUrlPatronen komen er nooit in;
 *  2. plus agendapunten en termijnen uit berichten;
 *  3. samengevoegd met de vorige agenda.json, met opruiming:
 *     - verlopen items (de einddatum is meer dan AGENDA_TERUG_DAGEN dagen geleden) gaan weg;
 *     - gescrapete toekomstige items die hun bron al
 *       AGENDA_VERDWENEN_NA_DAGEN dagen niet meer toont, gaan weg. Alleen
 *       als die bron deze run wel iets opleverde, zodat een kapotte scraper
 *       of een bron die deze run niet draaide een agenda nooit leegmaakt.
 */
function bouwAgenda({ ruweBerichten, bronPerId, onvolledig = new Set(), bestaand = [], berichtRecords = [], cameraReeksen = [], nu = new Date() }) {
  const vandaag = kalenderdagAmsterdam(nu.toISOString());
  const eersteDag = volgendeDag(vandaag, -AGENDA_TERUG_DAGEN);
  const laatsteDag = volgendeDag(vandaag, AGENDA_VOORUIT_DAGEN);
  const vorige = new Map(bestaand.map((i) => [i.id, i]));

  const nieuw = new Map();
  const bronnenMetItems = new Set();
  for (const b of agendaItemsVanBronnen(ruweBerichten, bronPerId)) {
    if (!onvolledig.has(b.bronId)) bronnenMetItems.add(b.bronId);
    const item = maakAgendaItem(b, nu);
    if (!item) continue;
    if (item.eindDag < eersteDag || item.startDag > laatsteDag) continue;

    const filter = agendaFilterVoor(b.bronId, bronPerId[b.bronId]);
    const oud = vorige.get(item.id);
    // De detailpagina wordt niet bij iedere ronde opnieuw opgehaald.
    if (!item.heeftTijd && !b._verrijkt && !b.alleenEinddag && !b.losseSpeeldag &&
        ["tekst", "rooster"].includes(oud?.tijdBron) && oud.bronId === b.bronId && oud.kop === item.kop) {
      item.start = oud.start;
      item.heeftTijd = true;
      item.tijdBron = oud.tijdBron;
      if (!item.eind && oud.eindDag === item.startDag) item.eind = oud.eind;
    }
    if (b._verrijkt || oud?.tijdGecontroleerd) item.tijdGecontroleerd = true;
    let relevantie;
    if (filter !== "eerste-of-jubileum") {
      relevantie = beoordeelAgendaRelevantie(item.kop, "", "alles");
    } else if (b._verrijkt) {
      const nieuw = beoordeelAgendaRelevantie(b.titel, b.samenvatting, filter);
      if (zelfdeAgendaBeoordeling(oud, item, filter) && nieuw.regel && nieuw.fragmentHash === oud.relevantie.fragmentHash) {
        relevantie = oud.relevantie;
      } else {
        relevantie = neemAiOordeelOver(nieuw, oud?.bronId === item.bronId && oud.kop === item.kop ? oud.relevantie : null);
      }
    } else if (zelfdeAgendaBeoordeling(oud, item, filter)) {
      relevantie = oud.relevantie;
    } else if (oud?.bronId === item.bronId && oud.kop === item.kop && oud.relevantie?.filter === filter && oud.relevantie.regel && !oud.inAfwachting) {
      // De regels zijn veranderd (een andere regelversie), maar de detailtekst is deze run nog niet binnen. Een
      // item dat eerder een treffer was blijft zichtbaar tot het opnieuw is beoordeeld, zodat het afstellen van
      // config/agenda-filter.json geen uren een gat in de agenda geeft. agendaTeVerrijken haalt het item opnieuw op.
      relevantie = oud.relevantie;
    } else {
      relevantie = null;
    }
    item.relevantie = relevantie;
    item.zichtbaar = relevantie ? relevantie.zichtbaar : false;
    item.inAfwachting = !relevantie;
    // Staat dezelfde url op dezelfde dag twee keer in een lijst, dan mag een
    // dubbel zonder beoordeling nooit de beoordeelde versie overschrijven.
    const eerder = nieuw.get(item.id);
    if (eerder && !(eerder.inAfwachting && relevantie)) continue;
    nieuw.set(item.id, item);
  }

  // Wat uit berichten komt, wordt elke run opnieuw afgeleid; de opgeslagen
  // kopieën van een vorige run laten we dus los.
  // Geen bovengrens: een datum uit een artikel mag zo ver vooruit staan als nodig.
  const uitBerichten = agendaItemsUitBerichten(berichtRecords, nu).filter((i) => i.eindDag >= eersteDag);
  const actieveBerichten = new Set(berichtRecords.map((r) => r.groepId));

  const uitCamera = agendaItemsUitCamera(cameraReeksen, nu).filter(
    (i) => i.eindDag >= eersteDag && i.startDag <= laatsteDag
  );

  const samen = new Map();
  const stats = {
    nieuw: 0,
    bijgewerkt: 0,
    behouden: 0,
    verdwenen: 0,
    verlopen: 0,
    uitBerichten: uitBerichten.length,
    uitCamera: uitCamera.length,
  };

  for (const oud of bestaand) {
    if (oud.afkomst === "camera") continue;
    // Een punt uit een artikel blijft staan als het bericht zelf al is opgeruimd. Staat het bericht
    // er nog wel, dan telt alleen wat hierboven opnieuw uit de nieuwste versie is afgeleid.
    if ((oud.afkomst === "bericht" || oud.afkomst === "termijn") && actieveBerichten.has(oud.berichtId)) continue;
    if (nieuw.has(oud.id)) continue;
    if (negeertUrl(oud.bronId, oud.url)) {
      stats.verdwenen++;
      continue;
    }
    if (oud.eindDag < eersteDag) {
      stats.verlopen++;
      continue;
    }
    const dagenNietGezien = (nu.getTime() - new Date(oud.laatstGezienOp).getTime()) / DAG_MS;
    if (oud.eindDag >= vandaag && bronnenMetItems.has(oud.bronId) && dagenNietGezien > AGENDA_VERDWENEN_NA_DAGEN) {
      stats.verdwenen++;
      continue;
    }
    samen.set(oud.id, oud);
    stats.behouden++;
  }
  for (const [id, item] of nieuw) {
    const oud = vorige.get(id);
    if (oud) stats.bijgewerkt++;
    else stats.nieuw++;
    samen.set(id, { ...item, eerstGezienOp: oud && oud.eerstGezienOp ? oud.eerstGezienOp : nu.toISOString() });
  }
  for (const item of [...uitBerichten, ...uitCamera]) {
    const oud = vorige.get(item.id);
    samen.set(item.id, { ...item, eerstGezienOp: oud && oud.eerstGezienOp ? oud.eerstGezienOp : nu.toISOString() });
  }

  const dubbel = {};
  const items = ontdubbelAgenda([...samen.values()], dubbel).sort((a, b) => {
    if (a.startDag !== b.startDag) return a.startDag < b.startDag ? -1 : 1;
    if (a.start !== b.start) return a.start < b.start ? -1 : 1;
    return a.kop.localeCompare(b.kop, "nl");
  });
  stats.dubbelVerwijderd = dubbel.bronDubbel;
  stats.metNieuwsSamengevoegd = dubbel.metNieuwsSamengevoegd;
  stats.zichtbaar = items.filter((i) => i.zichtbaar).length;
  stats.verborgen = items.filter((i) => !i.zichtbaar && !i.inAfwachting).length;
  stats.inAfwachting = items.filter((i) => i.inAfwachting).length;
  return { items, stats };
}

// Zet op elk bericht de ids van de agenda-items die ernaar verwijzen.
function koppelAgendaAanBerichten(records, agendaItems) {
  const perBericht = new Map();
  for (const i of agendaItems) {
    if (!i.berichtId) continue;
    if (!perBericht.has(i.berichtId)) perBericht.set(i.berichtId, []);
    perBericht.get(i.berichtId).push(i.id);
  }
  return records.map((r) => {
    const ids = perBericht.get(r.groepId);
    if (ids && ids.length) return { ...r, agendaIds: ids };
    if (r.agendaIds) {
      const { agendaIds, ...rest } = r;
      void agendaIds;
      return rest;
    }
    return r;
  });
}

// ---------------------------------------------------------------------------
// Berichten (de stroom)
// ---------------------------------------------------------------------------

// Is dit een nieuwe versie van een bericht dat we al hebben?
function isBijgewerkt(vorige, titel, lengte) {
  if (opschonen(titel) !== opschonen(vorige.bronTitel)) return true;
  const oud = vorige.bronLengte || 0;
  // Veel korter dan vorige keer: waarschijnlijk is het ophalen van de tekst
  // mislukt en zien we alleen de lijstregel. Geen nieuwe versie.
  if (oud > 0 && lengte < oud * 0.5) return false;
  return Math.abs(lengte - oud) > Math.max(120, oud * 0.08);
}

function publicatieDagVan(b) {
  return kalenderdagAmsterdam(b.gepubliceerdOp) || vandaagAmsterdam();
}

/**
 * De tag van een bericht: een geldige AI-tag, anders trefwoorden in kop en
 * begin van de tekst, anders de standaardtag van de bron, anders Overig.
 * Geeft { tag, bron } met bron "ai" | "trefwoord" | "bron" | "geen".
 */
function kiesTag({ kop, tekst = "", aiTag = null, standaard = ONBEKEND }) {
  return bepaalTag({ kop, tekst, aiTag, standaard, codes: TAG_CODES, namen: TAG_NAMEN });
}

function maakBerichtRecord(b, profiel, versie, tekst, nu, opties = {}) {
  const groepId = opties.groepId || korteId(b.url);
  const isUpdate = versie > 1;
  const tag = kiesTag({ kop: b.titel, tekst, standaard: profiel.rubriek });
  const record = {
    id: `${groepId}-v${versie}`,
    groepId,
    versie,
    url: b.url,
    kop: schoneKop(b.titel),
    tekst: null,
    rubriek: tag.tag,
    tagBron: tag.bron,
    herkomst: profiel.herkomst,
    prio: profiel.prio,
    // Bij een update is "tijd" het moment waarop wij de wijziging zagen.
    tijd: isUpdate ? nu.toISOString() : b.gepubliceerdOp,
    // Een datum uit de datumketen ("eerste gezien", zie basis/eerste-gezien.js) is het moment waarop wij het bericht zagen,
    // niet de publicatietijd: geen kloktijd tonen en het markeren, zodat niemand het voor een publicatiedatum aanziet.
    heeftTijd: isUpdate || (b.datumBron !== "eerste-gezien" &&
      (b.publicatie ? b.publicatie.precisie === "minuut" : heeftEchteTijd(b.gepubliceerdOp))),
    ...(b.publicatie && b.datumBron !== "eerste-gezien" ? { publicatie: { ...b.publicatie, tijd: b.gepubliceerdOp } } : {}),
    ...(Number.isFinite(Date.parse(b.opgehaaldOp)) ? { opgehaaldOp: b.opgehaaldOp } : {}),
    ...(b.datumBron === "eerste-gezien" && !isUpdate ? { tijdGeschat: true } : {}),
    woorden: opties.seed || !tekst ? null : aantalWoorden(tekst),
    afgekapt: tekst.length >= AFGEKAPT_VANAF_TEKENS,
    bronId: b.bronId,
    bronNaam: b.bronNaam,
    ai: false,
    controle: null,
    eerstGezienOp: nu.toISOString(),
    gecontroleerdOp: nu.toISOString(),
    bronTitel: opschonen(b.titel),
    bronLengte: tekst.length,
    ...(opties.seed ? { seed: true } : {}),
    ...(b.ruimVenster ? { ruimVenster: true } : {}),
  };
  // Moties (scrapers/moties.js): stemming en strekking komen kant en klaar uit de
  // scraper, staan altijd in hun vaste rubriek en gaan niet langs de AI. Ook
  // geen checklist, termijnen of agendapunten uit patronen: de tekst is een
  // motie, geen bekendmaking.
  if (b.stemming) record.stemming = b.stemming;
  if (b.itemId && /\/(?:Reports\/(?:Item|Document)|Document\/View)\//i.test(b.url)) record.ibabsItemId = b.itemId;
  if (b.aanbesteding) record.aanbesteding = b.aanbesteding; // TED/TenderNed (scrapers/ted.js, tenderned.js)
  if (b.vraag) record.vraag = b.vraag; // schriftelijke vragen (scrapers/schriftelijke-vragen.js): status gesteld of beantwoord
  if (b.camera) record.camera = b.camera; // cameratoezicht (scrapers/camera.js); de reeks staat in data/camera/reeksen.json
  if (b.strekking) record.strekking = b.strekking;
  if (Array.isArray(b.gemeenten)) record.gemeenten = [...new Set(b.gemeenten.filter((x) => typeof x === "string" && x))];
  if (typeof b.ecli === "string" && b.ecli) record.ecli = b.ecli;
  if (typeof b.documentSoort === "string" && b.documentSoort) record.documentSoort = b.documentSoort;
  if (b.vasteRubriek) {
    record.rubriek = b.vasteRubriek;
    record.tagBron = "bron";
  }
  if (b.geenAi) record.controle = "geen-ai";
  // Termijnen (zienswijze, bezwaar, beroep, inspraak) uit officiële bronnen.
  if (!opties.seed && !b.geenAi && (profiel.herkomst === "officieel" || profiel.herkomst === "organisatie")) {
    const termijnen = termijnenUitTekst(tekst, publicatieDagVan(b));
    if (termijnen.length) record.termijnen = termijnen;
  }
  // Zonder AI (geen sleutel, quotum op, aanroep mislukt) bepaalt code een eerste checklist.
  // Dezelfde controle als bij de AI-uitvoer geldt: getallen blijven alleen staan als ze in de
  // bron staan. Een latere AI-beoordeling vervangt deze versie (verwerkMelding). Agendapunten
  // komen hier NIET meer vandaan: die haalt de aparte stap in functies/agenda-signalering.js
  // uit het bericht, nadat het in de stroom staat.
  if (!opties.seed && !b.geenAi && tekst) {
    const bron = `${b.titel || ""} ${tekst}`;
    record.checklist = maakChecklist(
      checklistUitPatronen(bron, { nu, gepubliceerdOp: isUpdate ? nu.toISOString() : b.gepubliceerdOp }),
      bron
    );
    record.checklistBron = "patroon";
  }
  return record;
}

// De AI-aanroep voor dit bericht, of null. "volledig" schrijft een korte
// tekst; "analyse" haalt alleen checklist en agendapunten eruit (voor
// bronnen die we nooit herschrijven).
function maakInvoer(record, b, profiel, tekst) {
  let modus = null;
  if (b.geenAi) {
    // Geen analyse, wel een kop (modus "kop"), behalve de uitgesloten bronnen.
    if (!KOP_UITGESLOTEN_BRONNEN.has(b.bronId) && !b.camera && tekst.length >= MIN_TEKST_VOOR_KOP) modus = "kop";
  } else if (tekst.length >= MIN_TEKST_VOOR_AI) {
    const mag = profiel.herschrijf && profiel.herkomst !== "signaal";
    modus = mag ? "volledig" : "analyse";
  }
  if (!modus) return null;
  return {
    id: record.id,
    modus,
    titel: b.titel || "",
    tekst,
    bronNaam: b.bronNaam || "",
    gepubliceerdOp: b.gepubliceerdOp || "",
    publicatieDag: publicatieDagVan(b),
    standaardPrio: profiel.prio,
  };
}

// De invoer voor de agenda-stap (functies/agenda-signalering.js): kop en VOLLEDIGE tekst, of
// null voor berichten die er niet in meedoen (moties, vragen, aanbestedingen, camera,
// stroomstoringen: metadata, geen artikelen).
function maakAgendaInvoer(record, b, volledig) {
  if (b.geenAi || b.camera || KOP_UITGESLOTEN_BRONNEN.has(b.bronId) || !volledig) return null;
  return {
    id: record.id,
    titel: opschonen(b.titel),
    tekst: volledig,
    bronNaam: b.bronNaam || "",
    gepubliceerdOp: b.gepubliceerdOp || "",
    publicatieDag: publicatieDagVan(b),
  };
}

function wilOpnieuw(vorige, invoer) {
  if (!invoer || vorige.seed) return false;
  // Een bericht dat tot nu toe geen AI kreeg ("geen-ai") komt alsnog aan de beurt voor een kop,
  // zolang het in het venster valt (de achterstand van moties en vragen loopt zo vanzelf leeg).
  if (invoer.modus === "kop") {
    return !vorige.ai && (vorige.controle === null || vorige.controle === "ai-fout" || vorige.controle === "geen-ai");
  }
  if (!(vorige.controle === null || vorige.controle === "ai-fout")) return false;
  return invoer.modus === "volledig" ? !vorige.ai : !vorige.analyse;
}

/**
 * Bepaalt welke berichten nieuw zijn, een nieuwe versie hebben of opnieuw
 * een AI-poging nodig hebben. Geeft per bericht { record, invoer }. "invoer"
 * is gevuld als de AI er iets mee mag doen.
 *
 * "bijgewerkteControle" zijn bekende berichten die we deze run opnieuw
 * bekeken en ongewijzigd vonden; zij krijgen een nieuwe gecontroleerdOp.
 *
 * Bij de allereerste run (nog geen berichten.json) wordt de stroom aangevuld
 * met oudere feed-items als kale signalen (alleen kop), zodat het scherm niet
 * leeg begint.
 */
function planBerichten({ vensterBerichten, feedItems = [], bestaand = [], nu = new Date() }) {
  const laatste = new Map();
  for (const r of bestaand) {
    const sleutel = nieuwsSleutel(r.url);
    const v = laatste.get(sleutel);
    if (!v || r.versie > v.versie) laatste.set(sleutel, r);
  }

  const nieuwe = [];
  const bijgewerkteControle = [];
  const stats = { nieuw: 0, update: 0, opnieuw: 0, ongewijzigd: 0, seed: 0 };
  const gezien = new Set();

  for (const b of vensterBerichten) {
    const sleutel = nieuwsSleutel(b.url);
    if (!sleutel || gezien.has(sleutel)) continue;
    gezien.add(sleutel);

    const profiel = profielVoor(b.bronId);
    const volledig = opschonen(b.samenvatting);
    // Alles in het bericht zelf (versies, woordental, kop-, tag- en checklistverzoek) werkt
    // met de tekst op AI_TEKST_MAX_TEKENS, zoals altijd; alleen de agenda-stap ziet de rest.
    const tekst = kapAf(volledig, AI_TEKST_MAX_TEKENS);
    let vorige = laatste.get(sleutel);
    if (vorige?.detailHerstel) {
      // De eerste tekst was alleen een inleiding. Een aangevulde tekst onder
      // dezelfde kop is geen redactionele update en behoudt id en publicatietijd.
      vorige = { ...vorige };
      if (!b.detailUitgesteld) delete vorige.detailHerstel;
      if (b.tekstBron === "artikel" && b.bronId === vorige.bronId &&
          opschonen(b.titel) === opschonen(vorige.bronTitel) && tekst.length > vorige.bronLengte) {
        const record = maakBerichtRecord(b, profiel, vorige.versie, tekst, nu, { groepId: vorige.groepId });
        record.tijd = vorige.tijd;
        record.eerstGezienOp = vorige.eerstGezienOp;
        nieuwe.push({ record, invoer: maakInvoer(record, b, profiel, tekst), agenda: maakAgendaInvoer(record, b, volledig) });
        stats.opnieuw++;
        continue;
      }
    }

    let versie = 1;
    if (vorige) {
      if (!isBijgewerkt(vorige, b.titel, tekst.length)) {
        // Een eerdere AI-poging kan zijn mislukt (quotum, dagcap, geen
        // sleutel). Zo'n bericht proberen we opnieuw zolang het in het
        // venster valt, onder hetzelfde id. Afgekeurde of te korte teksten
        // niet: dat verandert bij een tweede poging niet.
        const invoer = maakInvoer(vorige, b, profiel, tekst);
        if (wilOpnieuw(vorige, invoer)) {
          nieuwe.push({ record: { ...vorige, gecontroleerdOp: nu.toISOString() }, invoer, agenda: null });
          stats.opnieuw++;
        } else {
          bijgewerkteControle.push({ ...vorige, gecontroleerdOp: nu.toISOString() });
          stats.ongewijzigd++;
        }
        continue;
      }
      versie = vorige.versie + 1;
      stats.update++;
    } else {
      stats.nieuw++;
    }

    const record = maakBerichtRecord(b, profiel, versie, tekst, nu, { groepId: vorige?.groepId });
    if (!vorige && (b.detailVerbindingMislukt || b.detailUitgesteld)) record.detailHerstel = true;
    const archief = ["rechtspraak-noord-holland", "raad-van-state"].includes(b.bronId)
      ? {
          titel: b.titel || "",
          tekst: volledig,
          gepubliceerdOp: b.gepubliceerdOp || "",
          publicatieDag: publicatieDagVan(b),
        }
      : null;
    nieuwe.push({
      record,
      invoer: maakInvoer(record, b, profiel, tekst),
      agenda: maakAgendaInvoer(record, b, volledig),
      ...(archief ? { archief } : {}),
    });
  }

  if (bestaand.length === 0) {
    const vandaag = vandaagAmsterdam();
    for (const item of feedItems) {
      const sleutel = nieuwsSleutel(item.url);
      if (!sleutel || gezien.has(sleutel) || item.soort === "agenda") continue;
      const leeftijd = dagVerschil(kalenderdagAmsterdam(item.gepubliceerdOp), vandaag);
      // 0 en 1 dag oud valt al in het venster van de run zelf.
      if (leeftijd === null || leeftijd < 2 || leeftijd > SEED_MAX_DAGEN) continue;
      gezien.add(sleutel);
      const profiel = profielVoor(item.bronId);
      const tekst = opschonen(item.samenvatting);
      nieuwe.push({
        record: maakBerichtRecord(item, profiel, 1, tekst, nu, { seed: true }),
        invoer: null,
        agenda: null,
      });
      stats.seed++;
    }
  }

  return { nieuwe, bijgewerkteControle, stats };
}

// ---------------------------------------------------------------------------
// De AI-uitvoer controleren en verwerken
// ---------------------------------------------------------------------------

function getallenIn(tekst) {
  return (String(tekst).match(/\d+(?:[.,]\d+)*/g) || []).map((token) => ({
    heel: token.replace(/\D/g, "").replace(/^0+(?=\d)/, ""),
    delen: token.split(/[.,]/).map((d) => d.replace(/^0+(?=\d)/, "")),
  }));
}

/**
 * Staat elk getal uit de uitvoer ook in de bron? "10.15" in de uitvoer is
 * goed als de bron "10:15" heeft; "09:00" in de bron dekt "9 uur".
 */
function cijfersKloppen(uitvoer, bron) {
  const toegestaan = new Set();
  for (const g of getallenIn(bron)) {
    toegestaan.add(g.heel);
    for (const deel of g.delen) toegestaan.add(deel);
  }
  return getallenIn(uitvoer).every(
    (g) => toegestaan.has(g.heel) || (g.delen.length > 1 && g.delen.every((d) => toegestaan.has(d)))
  );
}

// De AI mag de standaardprio van de bron met één stap bijstellen, nooit naar 1.
function begrensPrio(prio, standaard) {
  const laag = Math.max(2, standaard - 1);
  const hoog = Math.min(4, standaard + 1);
  if (!Number.isInteger(prio)) return standaard;
  return Math.min(hoog, Math.max(laag, prio));
}

// Alle getallen in een tekst als waarde, ook "2,5 miljoen" en "1.200.000".
function waardenInBron(bron) {
  const waarden = [];
  const re = /(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?\s*(miljoen|miljard|mln|mld|duizend)?/gi;
  const eenheden = { miljoen: 1e6, mln: 1e6, miljard: 1e9, mld: 1e9, duizend: 1e3 };
  let m;
  while ((m = re.exec(String(bron))) !== null) {
    const heel = Number(m[1].replace(/\./g, ""));
    const basis = m[2] ? Number(`${heel}.${m[2]}`) : heel;
    waarden.push(basis * (eenheden[(m[3] || "").toLowerCase()] || 1));
  }
  return waarden;
}

function getalStaatInBron(n, bron) {
  if (!Number.isFinite(n)) return false;
  const marge = Math.max(0.5, Math.abs(n) * 0.005);
  return waardenInBron(bron).some((w) => Math.abs(w - n) <= marge);
}

const BOOLEAN_VELDEN = ["gevaar", "evacuatieOfNlAlert", "gewondenOfDoden", "bestuurlijkeCrisis", "besluitMetGrootGevolg", "tijdkritisch"];
const GETAL_VELDEN = ["betrokkenen", "geldbedragEuro", "banen"];

/**
 * De checklist van de AI, gecontroleerd. Getallen blijven alleen staan als ze
 * in de bron voorkomen (ook als "2,5 miljoen"); getallen als woord ("twee
 * gewonden") tellen niet mee en worden null. Of iets in de regio speelt
 * bepaalt de code (alert-regels.js), niet de AI.
 */
function maakChecklist(raw, bron) {
  const r = raw && typeof raw === "object" ? raw : {};
  const uit = {};
  for (const veld of BOOLEAN_VELDEN) uit[veld] = r[veld] === true;
  for (const veld of GETAL_VELDEN) {
    const ruw = r[veld];
    const n = typeof ruw === "number" || typeof ruw === "string" ? Number(ruw) : NaN;
    uit[veld] = Number.isFinite(n) && getalStaatInBron(n, bron) ? n : null;
  }
  uit.inRegio = isRegio(bron);
  return uit;
}

function normaliseer(tekst) {
  return String(tekst ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Controleert de agendapunten van de AI. Een punt blijft alleen staan als de
 * datumtekst letterlijk in de bron staat, de datum te berekenen is (met
 * controle op de weekdag), en tijden en plaats ook in de bron voorkomen.
 */
function verifieerAgendapunten(raw, bron, publicatieDag) {
  if (!Array.isArray(raw)) return [];
  const hooi = normaliseer(bron);
  const uit = [];
  for (const ap of raw.slice(0, MAX_AGENDAPUNTEN_PER_BERICHT * 2)) {
    if (!ap || typeof ap.titel !== "string" || typeof ap.datumTekst !== "string") continue;
    if (!ap.titel.trim() || !hooi.includes(normaliseer(ap.datumTekst))) continue;
    const datum = datumUitTekst(ap.datumTekst, publicatieDag);
    if (!datum) continue;

    let start = null;
    let eind = null;
    if (typeof ap.tijd === "string" && ap.tijd.trim() && cijfersKloppen(ap.tijd, bron)) {
      const klok = klokUitTekst(ap.tijd);
      if (klok) start = amsterdamNaarIso(datum.dag, klok[0], klok[1]);
    }
    if (start && typeof ap.eindtijd === "string" && ap.eindtijd.trim() && cijfersKloppen(ap.eindtijd, bron)) {
      const klok = klokUitTekst(ap.eindtijd);
      if (klok) {
        const kandidaat = amsterdamNaarIso(datum.dag, klok[0], klok[1]);
        if (kandidaat > start) eind = kandidaat;
      }
    }
    const plaats =
      typeof ap.plaats === "string" && ap.plaats.trim() && hooi.includes(normaliseer(ap.plaats))
        ? ap.plaats.trim().slice(0, 80)
        : null;
    uit.push({ titel: schoneKop(ap.titel), dag: datum.dag, start, eind, plaats, zekerheid: datum.zekerheid });
    if (uit.length >= MAX_AGENDAPUNTEN_PER_BERICHT) break;
  }
  return uit;
}

/**
 * Het soort bericht van de AI (incident, uitkomst, gepland, overig), met een zin als bewijs.
 * Een soort anders dan "overig" telt alleen als de zin letterlijk in de bron staat (kop of
 * tekst); anders wordt het "overig". Geeft null als de AI niets bruikbaars gaf.
 */
function controleerType(type, bron) {
  if (!type || typeof type !== "object" || !SOORTEN.includes(type.soort)) return null;
  if (type.soort === "overig") return { soort: "overig" };
  const zin = String(type.zin || "").trim();
  if (zin.length < 12 || !normaliseer(bron).includes(normaliseer(zin))) return { soort: "overig", afgekeurd: type.soort };
  return { soort: type.soort, zin: zin.slice(0, 240) };
}

/**
 * Verwerkt het resultaat van Gemini voor één bericht.
 * resultaat: { melding: { kop?, prio?, tag?, checklist?, agendapunten? } }
 *          | { onvoldoende: true } | { fout }
 */
function verwerkMelding({ record, invoer }, resultaat) {
  if (!invoer || !resultaat) return record;
  if (resultaat.fout) return { ...record, controle: "ai-fout" };
  if (resultaat.onvoldoende) return { ...record, controle: "ai-onvoldoende-tekst" };

  const m = resultaat.melding;
  const bron = `${invoer.titel} ${invoer.tekst}`;

  // Modus "kop": alleen een kop en het soort. Tag, checklist, agendapunten en prio van het
  // bericht blijven zoals de scraper ze zette.
  if (invoer.modus === "kop") {
    if (!cijfersKloppen(m.kop, bron)) return { ...record, controle: "cijfers-afgekeurd" };
    const spelKop = spelling.controleerKop(m.kop, bron, record.kop);
    const typeKop = controleerType(m.type, bron);
    return {
      ...record,
      kop: schoneKop(spelKop.kop),
      ...(spelKop.status === "hersteld" || spelKop.status === "terugval" ? { kopSpelling: spelKop.status } : {}),
      ...(typeKop ? { persType: typeKop } : {}),
      ai: true,
      controle: "cijfers-ok",
    };
  }

  const basis = { ...record, checklist: maakChecklist(m.checklist, bron), checklistBron: "ai" };
  // Agendapunten laat deze stap met rust: de aparte agenda-stap zet ze op het record.

  // De tag: een geldige keuze van de AI wint; anders blijft wat trefwoorden of
  // de bron al kozen. Een tag buiten de lijst telt niet.
  const tag = kiesTag({
    kop: invoer.titel,
    tekst: invoer.tekst,
    aiTag: m.tag,
    standaard: profielVoor(record.bronId).rubriek,
  });
  basis.rubriek = tag.tag;
  basis.tagBron = tag.bron;

  if (invoer.modus === "analyse") return { ...basis, analyse: true, controle: "analyse-ok" };
  const type = controleerType(m.type, bron);
  if (type) basis.persType = type;

  // De AI schrijft sinds 2026-11-11 alleen nog een kop (geen samenvatting): de
  // cijfercontrole gaat dus over de kop.
  if (!cijfersKloppen(m.kop, bron)) return { ...basis, controle: "cijfers-afgekeurd" };

  // Woordcontrole op de kop (spelling.js): een woord dat nergens in de bron of het
  // woordenboek staat wordt hersteld, of de kop valt terug op de titel van de bron.
  const spel = spelling.controleerKop(m.kop, bron, record.kop);
  return {
    ...basis,
    kop: schoneKop(spel.kop),
    ...(spel.status === "hersteld" || spel.status === "terugval" ? { kopSpelling: spel.status } : {}),
    // Een samenvatting van een eerdere versie van de prompt verdwijnt hier; de
    // popup toont de volledige tekst uit het tekstarchief.
    tekst: null,
    prio: begrensPrio(m.prio, invoer.standaardPrio),
    ai: true,
    controle: "cijfers-ok",
  };
}

// ---------------------------------------------------------------------------
// Volgorde voor de AI
// ---------------------------------------------------------------------------

/**
 * Met een klein quotum komt niet elk bericht aan bod, dus de volgorde telt:
 *  1. officiële en signaalberichten met prio 3 of hoger (de checklists van
 *     signaalbronnen voeden de alerts);
 *  2. de rest van de officiële en signaalberichten;
 *  3. routine, zoals bekendmakingen, alleen als er ruimte over is.
 * Binnen een groep gaat het nieuwste bericht voor. Geeft een nieuwe lijst
 * terug; de invoer blijft ongewijzigd.
 */
function sorteerVoorAI(nieuwe) {
  const rang = (n) => {
    const r = n.record;
    const belangrijk = (r.prio ?? 4) <= 3;
    const wire = r.herkomst === "signaal" || r.herkomst === "officieel";
    return (belangrijk ? 0 : 2) + (wire ? 0 : 1);
  };
  return nieuwe
    .map((n, i) => ({ n, i, rang: rang(n) }))
    .sort((a, b) => a.rang - b.rang || new Date(b.n.record.tijd) - new Date(a.n.record.tijd) || a.i - b.i)
    .map((x) => x.n);
}

// ---------------------------------------------------------------------------
// Samenvoegen en opruimen
// ---------------------------------------------------------------------------

function nieuwsteEerst(a, b) {
  const ta = new Date(a.tijd).getTime();
  const tb = new Date(b.tijd).getTime();
  if (ta !== tb) return (isNaN(tb) ? 0 : tb) - (isNaN(ta) ? 0 : ta);
  const ga = new Date(a.eerstGezienOp).getTime();
  const gb = new Date(b.eerstGezienOp).getTime();
  if (ga !== gb) return (isNaN(gb) ? 0 : gb) - (isNaN(ga) ? 0 : ga);
  return (b.versie || 1) - (a.versie || 1);
}

// iBabs geeft een stuk eerst als /Reports/Item/<id>. Lukt het ophalen van de pdf, dan wordt de url die van het
// document. Mislukte dat een run eerder, dan staat hetzelfde stuk er twee keer: een kaal bericht (alleen de titel)
// en het volledige. Het kale bericht gaat eruit. Zelfde bron, titel en datum, en alleen als het bijna leeg is.
const IBABS_KAAL_MAX_WOORDEN = 15;

function zonderKaleIbabsDubbels(lijst) {
  const sleutel = (r) => `${r.bronId}|${String(r.bronTitel || r.kop || "").trim().toLowerCase()}|${r.tijd}`;
  const documenten = new Map();
  for (const r of lijst) {
    if (!/\/(Document\/View|Reports\/Document)\//i.test(r.url || "")) continue;
    const k = sleutel(r);
    if (!documenten.has(k)) documenten.set(k, new Map());
    documenten.get(k).set(r.url, r);
  }
  return lijst.filter(r => {
    const item = r.url?.match(/\/Reports\/Item\/([^?#/]+)/i);
    if (!item || (Number(r.woorden) || 0) >= IBABS_KAAL_MAX_WOORDEN) return true;
    const docs = documenten.get(sleutel(r));
    if (docs?.size !== 1) return true;
    const [doc] = docs.values();
    return Boolean(doc.ibabsItemId && doc.ibabsItemId !== (r.ibabsItemId || item[1]));
  });
}

function voegBerichtenSamen(bestaand, nieuwe, nu = new Date()) {
  const perId = new Map();
  for (const r of bestaand) perId.set(r.id, r);
  for (const r of nieuwe) {
    const oud = perId.get(r.id);
    // Behoud een eerdere goede bewerking als de AI tijdens artikelherstel uitvalt.
    if (oud?.detailHerstel && (oud.ai || oud.analyse) && !r.ai && !r.analyse) {
      const bewaard = { ...oud, gecontroleerdOp: r.gecontroleerdOp, bronLengte: r.bronLengte, woorden: r.woorden, afgekapt: r.afgekapt };
      if (!r.detailHerstel) delete bewaard.detailHerstel;
      perId.set(r.id, bewaard);
    } else perId.set(r.id, r);
  }

  const grens = nu.getTime() - BERICHTEN_MAX_DAGEN * DAG_MS;
  let lijst = [...perId.values()].filter((r) => {
    const t = new Date(r.tijd).getTime();
    // iBabs (ruimVenster): tel vanaf het moment dat wij het stuk zagen, anders verdwijnt een laat gepubliceerd
    // stuk meteen en komt het de volgende run opnieuw als nieuw binnen.
    return isNaN(t) || t >= grens || (r.ruimVenster === true && new Date(r.eerstGezienOp).getTime() >= grens);
  });
  lijst = zonderKaleIbabsDubbels(lijst);
  lijst.sort(nieuwsteEerst);
  if (lijst.length > BERICHTEN_MAX_AANTAL) lijst = lijst.slice(0, BERICHTEN_MAX_AANTAL);
  return lijst;
}

module.exports = {
  AGENDA_TERUG_DAGEN,
  AGENDA_VOORUIT_DAGEN,
  BERICHTEN_MAX_DAGEN,
  BERICHTEN_MAX_AANTAL,
  MIN_TEKST_VOOR_AI,
  MIN_TEKST_VOOR_KOP,
  MAX_AGENDAPUNTEN_PER_BERICHT,
  AI_TEKST_MAX_TEKENS,
  KOP_UITGESLOTEN_BRONNEN,
  controleerType,
  bouwAgenda,
  agendaFilterVoor,
  agendaTeVerrijken,
  koppelAgendaAanBerichten,
  planBerichten,
  verwerkMelding,
  voegBerichtenSamen,
  sorteerVoorAI,
  kiesTag,
  TAG_CODES,
  TAG_NAMEN,
  // hieronder alleen exporteren voor tests
  cijfersKloppen,
  begrensPrio,
  isBijgewerkt,
  tijdUitTekst,
  statusUitTitel,
  splitsAgendaTitel,
  amsterdamNaarIso,
  amsterdamTijd,
  heeftEchteTijd,
  maakBerichtRecord,
  aantalWoorden,
  maakAgendaItem,
  maakChecklist,
  verifieerAgendapunten,
  getalStaatInBron,
  agendaItemsUitBerichten,
  agendaItemsUitCamera,
  ontdubbelAgenda,
  naamSleutel,
  negeertUrl,
};
