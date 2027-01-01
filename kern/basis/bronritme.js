// basis/bronritme.js
//
// Hoe vaak komt een bron aan de beurt? Dat bepaalt NH-ANP zelf, per bron, bij elke run opnieuw.
// Er is niets per bron in te stellen en niets per gemeente: elke bron die in een bronbestand staat
// (van welke gemeente ook, of van _regio) wordt vanzelf meegenomen.
//
// Drie niveaus:
//
//   actief          elke reguliere run (nieuwsdienst ook bij een laag publicatietempo)
//   rustig          2 keer per dag   (elke 12 uur)
//   extreem-rustig  1 keer per dag   (elke 24 uur)
//
// Een nieuwe bron begint als "actief". Daarna kijkt NH-ANP bij elke scrape hoeveel NIEUWE berichten
// de bron plaatst en schuift hem op of neer volgens de formule hieronder.
//
// ---------------------------------------------------------------------------------------------
// De formule
// ---------------------------------------------------------------------------------------------
//
// 1. Meten. Bij elke geslaagde scrape tellen we de berichten die we nog niet kenden (herkend aan hun
//    url, anders hun titel) en die niet ouder zijn dan MAX_NIEUW_LEEFTIJD_DAGEN. Die tellen we per dag
//    (Nederlandse kalenderdag) en bewaren we DAG_BEWAAR dagen. We meten dus wat de bron PUBLICEERT, niet
//    hoe vaak wij kijken: een bron die we nog maar een keer per dag ophalen verandert daardoor niet van
//    "snelheid", en het ritme kan niet in een vicieuze cirkel raken.
//
// 2. De snelheid (berichten per dag). Een gewogen gemiddelde waarin recente dagen zwaarder tellen:
//
//        snelheid = som( aantal_dag * gewicht_dag ) / som( waargenomen_deel_dag * gewicht_dag )
//        gewicht_dag = 0.5 ^ ( leeftijd_in_dagen / HALFWAARDE_DAGEN )
//
//    Een dag van HALFWAARDE_DAGEN geleden telt dus half zo zwaar als vandaag. Zo reageert de snelheid
//    binnen een paar dagen op een verandering, maar slaat ze niet om door een enkele stille dag.
//
// 3. Het niveau, met trap-op-trap-af (hysterese: omhoog gaat bij een andere grens dan omlaag, anders
//    zou een bron bij elk bericht heen en weer springen):
//
//        omlaag:   actief -> rustig            als snelheid < ACTIEF_NAAR_RUSTIG        (minder dan ~3,5 per week)
//                  rustig -> extreem-rustig    als snelheid < RUSTIG_NAAR_EXTREEM       (minder dan ~1 per 10 dagen)
//        omhoog:   extreem-rustig -> rustig    als snelheid >= EXTREEM_NAAR_RUSTIG
//                  rustig -> actief            als snelheid >= RUSTIG_NAAR_ACTIEF       (ongeveer elke dag iets)
//        uitbarsting: >= BURST_ACTIEF nieuwe berichten in de laatste 2 dagen -> meteen actief
//                     >= BURST_RUSTIG                                          -> minstens rustig
//
//    Omlaag gaat voorzichtig: pas na MIN_OBSERVATIE_DAGEN dagen waarnemen, hooguit een stap per run, en pas
//    nadat het huidige niveau al MIN_VERBLIJF_DAGEN duurt. Omhoog gaat meteen: een bron die weer druk wordt
//    mag nooit lang gemist worden.
//
// 4. Fouten. Een scrape die mislukt zegt niets over de snelheid. Dan blijft het ritme precies zoals het was
//    (niet bijtellen, niet terugvallen). Een bron met een fout wordt dus niet minder vaak bekeken omdat hij
//    stuk is; voor kapotte bronnen is er de bronstatus en de vertraging bij fouten in nh-anp.js.
//
// Uitzonderingen (vast, niet dynamisch): agendabronnen houden hun vaste dagelijkse ritme, en een bron met
// `nooitVertragen` blijft altijd actief (weinig maar tijdgevoelig nieuws, zoals stroomstoringen en moties).
//
// Alle grenzen staan hieronder op een plek. Aanpassen kan alleen hier.

"use strict";

const crypto = require("crypto");

const UUR_MS = 3600 * 1000;
const DAG_MS = 24 * UUR_MS;

const ACTIEF = "actief";
const RUSTIG = "rustig";
const EXTREEM = "extreem-rustig";
const NIVEAUS = [ACTIEF, RUSTIG, EXTREEM];

// Nominaal interval per niveau. Actief heeft er geen: dat is "elke run" (zie nh-anp.js, INTERVAL_SNEL_MS).
const INTERVAL_MS = { [RUSTIG]: 12 * UUR_MS, [EXTREEM]: 24 * UUR_MS };

const TIJDZONE = "Europe/Amsterdam";

const DAG_BEWAAR = 28; // dagen waarvan we de dagtellers bewaren
const HALFWAARDE_DAGEN = 7; // een dag van 7 dagen geleden telt half zo zwaar
const MIN_OBSERVATIE_DAGEN = 7; // eerder gaat een bron niet omlaag: eerst genoeg gezien
const MIN_VERBLIJF_DAGEN = 3; // zo lang moet een niveau duren voor de volgende stap omlaag
const MAX_NIEUW_LEEFTIJD_DAGEN = 3; // een "nieuw" bericht dat ouder is, is een oud bericht dat we voor het eerst zien
const SLEUTEL_BEWAAR_DAGEN = 30;
const SLEUTEL_MAX = 400;

// Grenzen, in nieuwe berichten per dag.
const ACTIEF_NAAR_RUSTIG = 0.5;
const RUSTIG_NAAR_EXTREEM = 0.1;
const EXTREEM_NAAR_RUSTIG = 0.25;
const RUSTIG_NAAR_ACTIEF = 1.0;
// Uitbarsting: aantal nieuwe berichten in de laatste twee kalenderdagen.
const BURST_ACTIEF = 3;
const BURST_RUSTIG = 2;

// ---------------------------------------------------------------------------------------------
// Kleine hulpjes
// ---------------------------------------------------------------------------------------------

const dagFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: TIJDZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const tijdFormat = new Intl.DateTimeFormat("en-GB", { timeZone: TIJDZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// "2026-12-17" (Nederlandse kalenderdag).
function dagVan(datum) {
  return dagFormat.format(datum);
}

// Dagnummer, zodat we dagen kunnen aftrekken zonder zomertijd-gedoe.
function dagNummer(dag) {
  const [j, m, d] = dag.split("-").map(Number);
  return Math.round(Date.UTC(j, m - 1, d) / DAG_MS);
}

// Welk deel van de Nederlandse kalenderdag is verstreken (minstens 0,25: een vroege run mag een dag niet extreem
// laten uitvallen door te delen door bijna niets).
function dagDeel(nu) {
  const [u, m] = tijdFormat.format(nu).split(":").map(Number);
  return Math.max(0.25, Math.min(1, (u * 60 + m) / 1440));
}

function sleutelVan(item) {
  const basis = String((item && (item.url || item.titel)) || "").trim().toLowerCase();
  if (!basis) return null;
  return crypto.createHash("sha1").update(basis).digest("hex").slice(0, 10);
}

function itemTijd(item) {
  const t = new Date((item && (item.gepubliceerdOp || item.tijd)) || NaN).getTime();
  return Number.isNaN(t) ? null : t;
}

// ---------------------------------------------------------------------------------------------
// Vaste uitzonderingen
// ---------------------------------------------------------------------------------------------

// Is het ritme van deze bron vast (niet dynamisch)? Geeft de reden terug, of null.
function vastRitme(bron) {
  if (!bron) return null;
  if (bron.nooitVertragen) return "nooitVertragen";
  if (bron.soort === "agenda") return "agenda";
  return null;
}

// Het niveau dat nu geldt voor het plannen. Zonder ritme (nieuwe bron, of nog nooit gelukt): actief.
function effectiefNiveau(bron, ritme) {
  if (vastRitme(bron) === "nooitVertragen") return ACTIEF;
  if (vastRitme(bron) === "agenda") return null; // vast dagelijks, zie nh-anp.js
  // Het publicatietempo blijft beschikbaar voor brongezondheid. Een stille
  // nieuwslijst kan het volgende halfuur een belangrijk bericht publiceren.
  if (bron?.nieuwsdienst) return ACTIEF;
  return ritme && NIVEAUS.includes(ritme.niveau) ? ritme.niveau : ACTIEF;
}

// Nominaal interval in ms voor een niveau, of null voor actief.
function intervalVoor(niveau) {
  return Object.prototype.hasOwnProperty.call(INTERVAL_MS, niveau) ? INTERVAL_MS[niveau] : null;
}

// ---------------------------------------------------------------------------------------------
// Meten
// ---------------------------------------------------------------------------------------------

function leegRitme(nu) {
  const iso = nu.toISOString();
  return { niveau: ACTIEF, sinds: iso, sindsNiveau: iso, dagen: {}, sleutels: {}, laatsteNieuw: null, snelheid: null, nieuw48u: 0 };
}

// Snelheid in nieuwe berichten per dag, of null zolang er nog geen volle dag is waargenomen.
// De dag van de eerste waarneming telt niet mee (we zagen er maar een stuk van, en de berichten van de eerste
// keer kijken zijn de uitgangssituatie, geen nieuws).
function snelheid(ritme, nu) {
  const vandaag = dagNummer(dagVan(nu));
  const basis = dagNummer(dagVan(new Date(ritme.sinds)));
  const eerste = Math.max(basis + 1, vandaag - (DAG_BEWAAR - 1));
  if (eerste > vandaag) return null;
  let teller = 0;
  let noemer = 0;
  for (let d = eerste; d <= vandaag; d++) {
    const leeftijd = vandaag - d;
    const gewicht = 0.5 ** (leeftijd / HALFWAARDE_DAGEN);
    const dagTekst = dagVan(new Date(d * DAG_MS + 12 * UUR_MS)); // middag UTC: valt overal op dezelfde datum
    const deel = leeftijd === 0 ? dagDeel(nu) : 1;
    teller += (Number(ritme.dagen[dagTekst]) || 0) * gewicht;
    noemer += deel * gewicht;
  }
  return noemer > 0 ? teller / noemer : null;
}

// Nieuwe berichten in vandaag en gisteren.
function nieuwLaatsteTweeDagen(ritme, nu) {
  const vandaag = dagVan(nu);
  const gisteren = dagVan(new Date(nu.getTime() - DAG_MS));
  return (Number(ritme.dagen[vandaag]) || 0) + (Number(ritme.dagen[gisteren]) || 0);
}

// ---------------------------------------------------------------------------------------------
// Het niveau bepalen
// ---------------------------------------------------------------------------------------------

// Geeft { niveau, reden } voor een ritme met bijgewerkte tellers. Zuiver: geen bijwerkingen.
function bepaalNiveau(ritme, nu) {
  const huidig = NIVEAUS.includes(ritme.niveau) ? ritme.niveau : ACTIEF;
  const s = snelheid(ritme, nu);
  const burst = nieuwLaatsteTweeDagen(ritme, nu);
  const dagenWaargenomen = Math.floor((nu.getTime() - new Date(ritme.sinds).getTime()) / DAG_MS);
  const dagenOpNiveau = Math.floor((nu.getTime() - new Date(ritme.sindsNiveau || ritme.sinds).getTime()) / DAG_MS);
  const getal = s === null ? "nog onbekend" : `${s.toFixed(2)} per dag`;

  // Omhoog: meteen.
  if (burst >= BURST_ACTIEF && huidig !== ACTIEF) {
    return { niveau: ACTIEF, reden: `uitbarsting: ${burst} nieuwe berichten in 2 dagen (snelheid ${getal})` };
  }
  if (burst >= BURST_RUSTIG && huidig === EXTREEM) {
    return { niveau: RUSTIG, reden: `${burst} nieuwe berichten in 2 dagen (snelheid ${getal})` };
  }
  if (s !== null) {
    if (huidig === EXTREEM && s >= EXTREEM_NAAR_RUSTIG) {
      const naarActief = s >= RUSTIG_NAAR_ACTIEF;
      return { niveau: naarActief ? ACTIEF : RUSTIG, reden: `snelheid ${getal} (grens omhoog ${naarActief ? RUSTIG_NAAR_ACTIEF : EXTREEM_NAAR_RUSTIG})` };
    }
    if (huidig === RUSTIG && s >= RUSTIG_NAAR_ACTIEF) {
      return { niveau: ACTIEF, reden: `snelheid ${getal} (grens omhoog ${RUSTIG_NAAR_ACTIEF})` };
    }
  }

  // Omlaag: voorzichtig (genoeg waargenomen, niveau al even aan, hooguit een stap).
  if (s !== null && dagenWaargenomen >= MIN_OBSERVATIE_DAGEN && dagenOpNiveau >= MIN_VERBLIJF_DAGEN) {
    if (huidig === ACTIEF && s < ACTIEF_NAAR_RUSTIG) {
      return { niveau: RUSTIG, reden: `snelheid ${getal}, onder ${ACTIEF_NAAR_RUSTIG}` };
    }
    if (huidig === RUSTIG && s < RUSTIG_NAAR_EXTREEM) {
      return { niveau: EXTREEM, reden: `snelheid ${getal}, onder ${RUSTIG_NAAR_EXTREEM}` };
    }
  }

  return { niveau: huidig, reden: null };
}

// ---------------------------------------------------------------------------------------------
// Bijwerken na een scrape
// ---------------------------------------------------------------------------------------------

// vorig:  het ritme van de vorige run (of undefined voor een nieuwe bron)
// items:  de berichten die de scrape van deze bron opleverde (ruwe berichten)
// gelukt: false als de scrape een fout gaf. Dan blijft alles zoals het was.
// Geeft { ritme, veranderd, van, naar, reden }. ritme is null als er nog niets te bewaren valt.
function bijwerk({ vorig, items, gelukt, nu }) {
  if (!gelukt) return { ritme: vorig || null, veranderd: false };
  const vandaag = dagVan(nu);
  const lijst = Array.isArray(items) ? items : [];

  // De eerste keer: alles wat er staat is de uitgangssituatie, geen nieuws.
  if (!vorig || typeof vorig !== "object" || !vorig.sinds) {
    const nieuw = leegRitme(nu);
    for (const item of lijst) {
      const k = sleutelVan(item);
      if (k) nieuw.sleutels[k] = vandaag;
    }
    return { ritme: nieuw, veranderd: false };
  }

  const ritme = {
    ...vorig,
    dagen: { ...(vorig.dagen || {}) },
    sleutels: { ...(vorig.sleutels || {}) },
  };
  const grens = nu.getTime() - MAX_NIEUW_LEEFTIJD_DAGEN * DAG_MS;
  let nieuw = 0;
  for (const item of lijst) {
    const k = sleutelVan(item);
    if (!k || ritme.sleutels[k]) continue;
    ritme.sleutels[k] = vandaag;
    const t = itemTijd(item);
    // Zonder datum tellen we het bericht als nieuw; met datum alleen als het echt recent is.
    if (t === null || t >= grens) nieuw += 1;
  }
  if (nieuw > 0) {
    ritme.dagen[vandaag] = (Number(ritme.dagen[vandaag]) || 0) + nieuw;
    ritme.laatsteNieuw = nu.toISOString();
  }

  // Opruimen: oude dagen en sleutels weg, de sleutellijst begrensd.
  const vandaagNr = dagNummer(vandaag);
  for (const d of Object.keys(ritme.dagen)) if (vandaagNr - dagNummer(d) >= DAG_BEWAAR) delete ritme.dagen[d];
  for (const [k, d] of Object.entries(ritme.sleutels)) if (vandaagNr - dagNummer(d) >= SLEUTEL_BEWAAR_DAGEN) delete ritme.sleutels[k];
  const sleutels = Object.entries(ritme.sleutels);
  if (sleutels.length > SLEUTEL_MAX) {
    sleutels.sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)); // nieuwste eerst
    ritme.sleutels = Object.fromEntries(sleutels.slice(0, SLEUTEL_MAX));
  }

  const oordeel = bepaalNiveau(ritme, nu);
  const van = NIVEAUS.includes(vorig.niveau) ? vorig.niveau : ACTIEF;
  const veranderd = oordeel.niveau !== van;
  ritme.snelheid = (() => {
    const s = snelheid(ritme, nu);
    return s === null ? null : Math.round(s * 1000) / 1000;
  })();
  ritme.nieuw48u = nieuwLaatsteTweeDagen(ritme, nu);
  ritme.niveau = oordeel.niveau;
  if (veranderd) ritme.sindsNiveau = nu.toISOString();
  return { ritme, veranderd, van, naar: oordeel.niveau, reden: oordeel.reden };
}

module.exports = {
  ACTIEF,
  RUSTIG,
  EXTREEM,
  NIVEAUS,
  INTERVAL_MS,
  GRENZEN: {
    DAG_BEWAAR,
    HALFWAARDE_DAGEN,
    MIN_OBSERVATIE_DAGEN,
    MIN_VERBLIJF_DAGEN,
    MAX_NIEUW_LEEFTIJD_DAGEN,
    ACTIEF_NAAR_RUSTIG,
    RUSTIG_NAAR_EXTREEM,
    EXTREEM_NAAR_RUSTIG,
    RUSTIG_NAAR_ACTIEF,
    BURST_ACTIEF,
    BURST_RUSTIG,
  },
  vastRitme,
  effectiefNiveau,
  intervalVoor,
  snelheid,
  bepaalNiveau,
  bijwerk,
  sleutelVan,
  dagVan,
};
