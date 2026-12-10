// signalering/dossiers.js — doorlopende onderwerpen ("dossiers") in de nieuwsstroom
//
// Een dossier ontstaat als er over hetzelfde onderwerp vaak genoeg is bericht
// (bijvoorbeeld de busbrug). Een dossier verdwijnt NOOIT: het blijft bestaan als
// lijst van kop + datum + link (naar een nieuwsbericht of een agendapunt), ook
// nadat de tekst van de berichten na 14 dagen is verdwenen.
//
// DOSSIERS ZIJN PER GEMEENTE (data/<gemeente>/dossiers.json)
//   Elke gemeente-run maakt de dossiers van die gemeente. De pool waaruit hij
//   put, is zijn eigen stubs plus de stubs van de regio-run (data/regio/stubs.json,
//   uit de vorige commit), maar ALLEEN van regiobronnen die EXPLICIET voor deze
//   gemeente gelden (veld `dekking` in het bronbestand). Een bron met "*" telt
//   standaard niet (inst.sterTelt). De regio-run zelf houdt alleen stubs bij en
//   maakt geen dossiers. Het dossier-id bevat de gemeente, zodat dezelfde
//   onderwerpen in twee gemeenten niet over elkaar heen vallen als de site de
//   bestanden samenvoegt.
//
// HOE HET WERKT (elke run)
//   1. Stubs. Van elk bericht bewaren we een klein "stub" (kop, link, bron,
//      datum) 60 dagen, ook als het bericht zelf al uit berichten.json is.
//      Ook de signaleringsbronnen (De Orkaan, Rodi, Zaanstad Nieuws en elke
//      andere bron met lijst "signalering" of "bewijs") leveren stubs, ook als
//      hun berichten zelf niet in de nieuwsstroom staan. Ze tellen volledig mee.
//   2. Unieke verhalen. Berichten die over dezelfde gebeurtenis gaan (een
//      cluster uit cluster.js) of bijna dezelfde brontitel hebben (bij dezelfde
//      bron: de vier inwonersbrieven; bij verschillende bronnen: een strengere
//      drempel, zodat één gebeurtenis niet twee keer telt) tellen als één verhaal.
//   3. Kandidaat. Een zeldzaam woord dat in minstens 5 unieke verhalen staat,
//      verspreid over minstens 2 dagen, binnen 60 dagen, en dat nog bij geen
//      dossier hoort, is een kandidaat. De woorden worden telkens op stam
//      vergeleken (planten = plant). Agendapunten tellen hier niet mee.
//   4. Eén AI-controle per kandidaat (geen batch). De AI zegt of het echt één
//      onderwerp is, geeft het een naam en een tag en kiest 2 tot 3 zoekwoorden.
//      Het script controleert die zoekwoorden zelf tegen de koppen.
//   5. Daarna beslist alleen het script: een nieuw bericht (of agendapunt) hoort
//      bij een dossier als een zoekwoord in de kop staat, of twee verschillende
//      zoekwoorden in kop of brontitel.
//   6. Sorteren. Elk item krijgt `toegevoegdOp` (het moment dat het aan het dossier
//      werd gekoppeld; bij het aanmaken van een dossier de publicatiedatum, zodat
//      een nieuw dossier niet meteen bovenaan springt). Het dossier krijgt
//      `laatstToegevoegd` en de lijst staat op volgorde van het dossier dat het
//      laatst een item kreeg.
//
// ITEMS: { u: link, k: kop, n: bronnaam, b: bron-id, t: datum van het bericht (of
// de dag van het agendapunt), toegevoegdOp, y: "agenda" (alleen agendapunten),
// s: 1 (komt uit een signaleringsbron), r: 1 (komt uit een regiobron) }.
//
// MODUS (NHANP_DOSSIER_MODUS): "uit", "log" (standaard) of "aan". In "log" wordt
// alles berekend en bewaard, maar de frontend toont niets. Het bestand zegt in
// zijn veld `modus` welke stand het is.
//
// Deze module praat zelf niet met Google en niet met schijf: nh-anp.js geeft de
// AI-aanroep (vraagAI) en de bestanden mee en schrijft het resultaat weg. Alles
// komt in het logboek (runlog.js) onder "dossiers".

"use strict";

const crypto = require("crypto");
const runlog = require("../basis/runlog");
const gemeenten = require("../basis/gemeenten");
const context = require("../basis/context");
const spelling = require("../ai/spelling");
const { kalenderdagAmsterdam } = require("../basis/hulpmiddelen");

const DAG_MS = 24 * 3600 * 1000;

const INST = {
  stubDagen: 60,
  minVerhalen: 5,
  minDagen: 2,
  maxControlesPerRun: 3,
  hervraagNaExtra: 3, // een afgewezen kandidaat opnieuw bekijken bij minstens +3 verhalen...
  hervraagFactor: 1.5, // ...en minstens anderhalf keer zoveel (een vaste naam komt anders steeds terug)
  minInKop: 3, // het woord moet in minstens 3 koppen staan, niet alleen in brontitels
  gedektDeel: 0.6, // zoveel van de verhalen al in een dossier: geen nieuwe kandidaat
  samenvoegAls: 0.7, // twee woorden met zoveel gelijke verhalen zijn één kandidaat
  duplicaatDagen: 3,
  duplicaatGelijk: 0.8, // brontitels zo gelijk bij dezelfde bron: één verhaal
  duplicaatOverlapAndereBron: 0.5, // bij verschillende bronnen: deel van de kortste titel dat de andere titel ook bevat...
  duplicaatMinStammenAndereBron: 3, // ...en zoveel onderwerpwoorden (namen, plaatsen) hebben ze minstens gemeen
  sterTelt: false, // telt een regiobron met dekking "*" mee voor elke gemeente? Nee: alleen expliciet genoemd
  maxItemsInLog: 5, // zoveel regio-koppelingen per run als voorbeeld in het logboek
  maxKoppenInPrompt: 14,
};

// Routinebronnen leveren geen verhalen: een dossier "vergunning" is geen dossier.
const ROUTINE_BRONNEN = new Set(gemeenten.bronIdsMetRol("routine"));

// Functiewoorden, nieuwswoorden en plaatsnamen: geen onderwerp. De plaatsnamen (en de namen van de lokale media)
// komen uit de configuratie, zie basis/context.js.
const STOP = new Set([
  ...`waar wordt worden werd werden heeft hebben hadden deze dient dienen tegen onder boven naast tussen tijdens vanaf vanwege
  binnen buiten tijdelijk tijdelijke nieuwe eerste tweede derde laatste laatst meer minder weinig enkele andere anders alle
  omdat terwijl hoewel echter altijd nooit vandaag gisteren morgen woensdag donderdag vrijdag zaterdag zondag maandag
  dinsdag jaren maand weken dagen uren minuten gemeente gemeenten gemeenteraad college raadsleden provincie provinciale
  holland nederland nederlandse mogelijk mogelijke volgens meldt melden gemeld vraagt stuurt willen
  moeten kunnen gaan komt komen krijgt krijgen maakt maken geeft geven neemt nemen laten houdt houden zoekt zoeken
  vindt vinden start opent sluit dicht vrijwillige verder verdere eigen gaat blijft blijven wordt zegt vinden bezig
  nodig mensen inwoners bewoners bewoner inwoner brief aandacht voorstel besluit besluiten kennisgeving collegebericht
  besluitenlijst vergadering vergaderingen overleg bijeenkomst informatie nieuws bericht berichten update aangehouden
  verdachte politie brandweer ambulance gewonden
  januari februari april juni juli augustus september oktober november december
  noord nieuwsbrief motie moties amendement amendementen ingekomen stukken waarheen stelt voert verlengd
  verworpen aangenomen ingetrokken stichting stichtingen
  beschikbaar terug burgemeester vrouw vrouwen mannen vervoerregio`
    .split(/\s+/)
    .filter(Boolean),
  ...context.lokaleWoorden(),
]);

// ---------------------------------------------------------------------------
// Woorden en stammen
// ---------------------------------------------------------------------------

const KLINKERS = /[aeiou]$/;

// Eenvoudige stam: meervoud en verbuiging eraf (planten → plant, bruggen → brug).
function stam(woord) {
  let w = woord;
  if (w.length > 6 && w.endsWith("en")) {
    w = w.slice(0, -2);
    if (w.length >= 5 && w[w.length - 1] === w[w.length - 2] && !KLINKERS.test(w)) w = w.slice(0, -1);
  } else if (w.length > 6 && w.endsWith("e")) {
    w = w.slice(0, -1);
  } else if (w.length > 5 && w.endsWith("s")) {
    w = w.slice(0, -1);
  }
  return w.length >= 5 ? w : woord;
}

// Zoals stammen(), maar geeft per stam het woord zoals het in de tekst staat.
function stammenMetVorm(tekst) {
  const uit = new Map();
  for (const m of String(tekst || "").toLowerCase().matchAll(/\p{L}{5,}/gu)) {
    if (STOP.has(m[0])) continue;
    const s = stam(m[0]);
    if (!STOP.has(s) && !uit.has(s)) uit.set(s, m[0]);
  }
  return uit;
}

function stammen(tekst) {
  const uit = new Set();
  for (const m of String(tekst || "").toLowerCase().matchAll(/\p{L}{5,}/gu)) {
    if (STOP.has(m[0])) continue;
    const s = stam(m[0]);
    if (!STOP.has(s)) uit.add(s);
  }
  return uit;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let gemeen = 0;
  for (const x of a) if (b.has(x)) gemeen++;
  return gemeen / (a.size + b.size - gemeen);
}

function dagVan(iso) {
  try {
    return kalenderdagAmsterdam(iso) || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 1. Stubs
// ---------------------------------------------------------------------------

/**
 * Werkt het stubs-bestand bij met de berichten van deze run en ruimt oude stubs op.
 * Alleen de nieuwste versie per bericht (groepId) telt; routinebronnen niet.
 * @returns {{items: object, nieuw: number, bijgewerkt: number, verlopen: number}}
 */
function updateStubs(items, records, nu, inst = INST) {
  const uit = { ...(items || {}) };
  const laatste = new Map();
  for (const r of records) {
    const g = r.groepId || r.id;
    const o = laatste.get(g);
    if (!o || (r.versie || 1) > (o.versie || 1)) laatste.set(g, r);
  }
  let nieuw = 0;
  let bijgewerkt = 0;
  for (const [g, r] of laatste) {
    if (!r.url || !r.kop || ROUTINE_BRONNEN.has(r.bronId)) continue;
    const stub = {
      g,
      u: r.url,
      k: r.kop,
      bt: r.bronTitel && r.bronTitel !== r.kop ? r.bronTitel : "",
      b: r.bronId || "",
      n: r.bronNaam || "",
      t: r.tijd || r.eerstGezienOp || nu.toISOString(),
      c: r.clusterId || null,
      r: r.rubriek || null,
    };
    // Een stuk uit een signaleringsbron (De Orkaan, Rodi, Zaanstad Nieuws, ...) staat niet altijd in de
    // nieuwsstroom, maar telt wel mee. Het vlaggetje komt alleen op de stub als het waar is.
    if (r.signalering || r.alleenAgenda) stub.s = 1;
    if (!uit[g]) nieuw++;
    else if (JSON.stringify(uit[g]) !== JSON.stringify(stub)) bijgewerkt++;
    uit[g] = stub;
  }
  const grens = nu.getTime() - inst.stubDagen * DAG_MS;
  let verlopen = 0;
  for (const [g, s] of Object.entries(uit)) {
    if (Date.parse(s.t) < grens) {
      delete uit[g];
      verlopen++;
    }
  }
  return { items: uit, nieuw, bijgewerkt, verlopen };
}

// ---------------------------------------------------------------------------
// 2. Unieke verhalen
// ---------------------------------------------------------------------------

/**
 * Geeft per stub (groepId) een verhaalsleutel. Stubs in hetzelfde cluster delen
 * hem; zonder cluster delen bijna gelijke brontitels van dezelfde bron binnen
 * een paar dagen hem (een briefactie telt als één verhaal).
 * @returns {Map<string, string>}
 */
function verhaalSleutels(stubs, inst = INST) {
  const lijst = Object.values(stubs).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const sleutel = new Map();
  const reps = []; // verhalen zonder cluster: { s, stub, titel }
  for (const stub of lijst) {
    if (stub.c) {
      sleutel.set(stub.g, `c:${stub.c}`);
      continue;
    }
    const titel = stammen(stub.bt || stub.k);
    const tijd = Date.parse(stub.t);
    const gelijk = reps.find((r) => {
      if (Math.abs(tijd - Date.parse(r.stub.t)) > inst.duplicaatDagen * DAG_MS) return false;
      if (r.stub.b === stub.b) return r.titel.size >= 2 && titel.size >= 2 && jaccard(r.titel, titel) >= inst.duplicaatGelijk;
      // Verschillende bronnen (bijvoorbeeld een regiobron en een gemeentebron) die over dezelfde gebeurtenis
      // schrijven: alleen als de titels echt veel gemeen hebben, en genoeg onderwerpwoorden bevatten.
      // Jaccard is hier te streng: 'legt functie neer' en 'stapt op' delen geen woorden, maar de gedeelde naam,
      // functie en 'per direct' maken het wel duidelijk. Daarom: gedeeld aantal stammen t.o.v. de kortste titel.
      let gedeeld = 0;
      for (const w of titel) if (r.titel.has(w)) gedeeld++;
      const kortste = Math.min(r.titel.size, titel.size);
      return gedeeld >= inst.duplicaatMinStammenAndereBron && kortste > 0 && gedeeld / kortste >= inst.duplicaatOverlapAndereBron;
    });
    if (gelijk) {
      sleutel.set(stub.g, gelijk.s);
    } else {
      sleutel.set(stub.g, `g:${stub.g}`);
      reps.push({ s: `g:${stub.g}`, stub, titel });
    }
  }
  return sleutel;
}

// ---------------------------------------------------------------------------
// 3. Kandidaten
// ---------------------------------------------------------------------------

function verhalenVan(stubs, sleutels) {
  const verhalen = new Map();
  for (const stub of Object.values(stubs)) {
    const s = sleutels.get(stub.g);
    if (!verhalen.has(s)) verhalen.set(s, { s, stubs: [], kopWoorden: new Set(), alleWoorden: new Set(), dagen: new Set(), t: 0 });
    const v = verhalen.get(s);
    v.stubs.push(stub);
    for (const w of stammen(stub.k)) {
      v.kopWoorden.add(w);
      v.alleWoorden.add(w);
    }
    for (const w of stammen(stub.bt)) v.alleWoorden.add(w);
    const d = dagVan(stub.t);
    if (d) v.dagen.add(d);
    v.t = Math.max(v.t, Date.parse(stub.t));
  }
  return verhalen;
}

function dossierDekt(dossiers) {
  const termen = new Set();
  const urls = new Set();
  for (const d of dossiers) {
    for (const t of d.zoektermen || []) termen.add(stam(t.toLowerCase()));
    for (const i of d.items || []) urls.add(i.u);
    for (const u of d.uitgesloten || []) urls.add(u);
  }
  return { termen, urls };
}

/**
 * Zoekt woorden die in genoeg unieke verhalen staan en nog bij geen dossier horen.
 * @returns {{kandidaten: Array, verhalen: number, woorden: number}}
 */
function zoekKandidaten({ stubs, sleutels, dossiers, afgewezen = {}, inst = INST }) {
  const verhalen = verhalenVan(stubs, sleutels);
  const N = verhalen.size;
  const maxDf = Math.max(15, Math.round(N * 0.1));
  const dekt = dossierDekt(dossiers);

  const perWoord = new Map(); // woord -> Set(verhaalsleutels)
  const inKop = new Map(); // woord -> aantal verhalen met het woord in de kop
  const vormen = new Map(); // stam -> Map(vorm -> aantal): hoe het woord er in de koppen uitziet
  for (const v of verhalen.values()) {
    for (const stub of v.stubs) {
      for (const [st, vorm] of stammenMetVorm(stub.k)) {
        if (!vormen.has(st)) vormen.set(st, new Map());
        vormen.get(st).set(vorm, (vormen.get(st).get(vorm) || 0) + 1);
      }
    }
  }
  const vormVan = (st) => {
    const m = vormen.get(st);
    return m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0][0] : st;
  };
  for (const v of verhalen.values()) {
    for (const w of v.alleWoorden) {
      if (!perWoord.has(w)) perWoord.set(w, new Set());
      perWoord.get(w).add(v.s);
    }
    for (const w of v.kopWoorden) inKop.set(w, (inKop.get(w) || 0) + 1);
  }

  const mogelijk = [];
  for (const [woord, set] of perWoord) {
    if (set.size < inst.minVerhalen || set.size > maxDf) continue;
    if ((inKop.get(woord) || 0) < inst.minInKop) continue;
    if (dekt.termen.has(woord)) continue;
    const dagen = new Set();
    let alInDossier = 0;
    for (const s of set) {
      const v = verhalen.get(s);
      for (const d of v.dagen) dagen.add(d);
      if (v.stubs.some((x) => dekt.urls.has(x.u))) alInDossier++;
    }
    if (dagen.size < inst.minDagen) continue;
    if (alInDossier / set.size >= inst.gedektDeel) continue;
    const eerder = afgewezen[woord];
    if (eerder && set.size < Math.max(eerder.aantal + inst.hervraagNaExtra, Math.ceil(eerder.aantal * inst.hervraagFactor))) continue;
    mogelijk.push({ woord, set });
  }

  // Woorden die steeds in dezelfde verhalen staan, zijn één kandidaat.
  mogelijk.sort((a, b) => b.set.size - a.set.size || a.woord.localeCompare(b.woord));
  const gekozen = [];
  for (const m of mogelijk) {
    const dubbel = gekozen.find((g) => jaccard(g.set, m.set) >= inst.samenvoegAls);
    if (dubbel) dubbel.ook.push(m.woord);
    else gekozen.push({ ...m, ook: [] });
  }

  const kandidaten = gekozen.map((g) => {
    const lijst = [...g.set]
      .map((s) => verhalen.get(s))
      .sort((a, b) => b.t - a.t)
      .map((v) => {
        const nieuwste = v.stubs.slice().sort((a, b) => Date.parse(b.t) - Date.parse(a.t))[0];
        return { s: v.s, stubs: v.stubs, kop: nieuwste.k, bron: nieuwste.n || nieuwste.b, tijd: nieuwste.t, rubriek: nieuwste.r };
      });
    return { woord: g.woord, vorm: vormVan(g.woord), ook: g.ook.map(vormVan), aantal: lijst.length, verhalen: lijst };
  });
  kandidaten.sort((a, b) => b.aantal - a.aantal || Date.parse(b.verhalen[0].tijd) - Date.parse(a.verhalen[0].tijd));
  return { kandidaten, verhalen: N, woorden: perWoord.size };
}

// ---------------------------------------------------------------------------
// 4. De AI-controle
// ---------------------------------------------------------------------------

function tagRegels(tags) {
  return (tags || []).map((t) => `  ${t.code}: ${t.naam}`).join("\n");
}

function bouwDossierPrompt(kandidaat, tags, inst = INST, opties = {}) {
  const lijst = kandidaat.verhalen.slice(0, inst.maxKoppenInPrompt);
  const regels = lijst.map((v, i) => `${i + 1}. [${String(v.tijd).slice(0, 10)}, ${v.bron}] ${v.kop}`).join("\n");
  const ook = kandidaat.ook.length ? ` (en ${kandidaat.ook.map((o) => `"${o}"`).join(", ")})` : "";
  const voor = opties.gemeenteNaam ? `\nHet dossier is voor de gemeente ${opties.gemeenteNaam}. De berichten komen uit de bronnen van die gemeente en uit regionale bronnen die voor die gemeente gelden.\n` : "";
  return `Je helpt een ${context.redactie()} bij het bijhouden van dossiers: een doorlopend onderwerp waar op verschillende momenten over is bericht, zoals een bouwproject, een conflict, een besluit dat nog niet klaar is of een langlopend incident.
${voor}
Een rekenmodel vond ${kandidaat.aantal} berichten met het woord "${kandidaat.vorm || kandidaat.woord}"${ook}. Dit zijn de nieuwste ${lijst.length}:
${regels}

Beoordeel of een deel van deze berichten echt over één en hetzelfde doorlopende onderwerp gaat.

Antwoord "dossier": false als:
- de berichten het woord alleen toevallig delen en over verschillende zaken gaan;
- het gaat om een breed vak of een categorie (bijvoorbeeld verkeer, politie, weer, evenementen) in plaats van één concreet onderwerp;
- het routine of administratief is (vergunningen, bekendmakingen, agenda's, collegeberichten) zonder doorlopend verhaal.
Twijfel je, dan is het geen dossier.

TAG (kies precies één code uit deze lijst; het gaat erom waar het onderwerp OVER gaat):
${tagRegels(tags)}
  ALG: geen van bovenstaande past

Geef ALLEEN geldige JSON terug, geen markdown-fences en geen andere tekst:
{
  "dossier": true,
  "naam": "<korte naam van het onderwerp, maximaal 5 woorden>",
  "tag": "<code uit de lijst>",
  "zoektermen": ["<1 tot 3 woorden zoals ze in de koppen van dit onderwerp staan>"],
  "horenErbij": [<de nummers van de berichten die echt bij dit onderwerp horen>]
}
Is het geen dossier: { "dossier": false }`;
}

function meerderheid(waarden) {
  const tel = new Map();
  for (const w of waarden.filter(Boolean)) tel.set(w, (tel.get(w) || 0) + 1);
  return [...tel.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "ALG";
}

/**
 * Controleert het antwoord van de AI. Geeft { dossier: false, reden } of
 * { dossier: true, naam, tag, zoektermen, leden } terug, of null bij een
 * onbruikbaar antwoord (dan wordt niets onthouden en proberen we het later nog eens).
 */
function valideerDossierAntwoord(data, kandidaat, tags, inst = INST) {
  if (!data || typeof data !== "object") return null;
  if (data.dossier === false) return { dossier: false, reden: "ai-nee" };
  if (data.dossier !== true) return null;

  const naam = typeof data.naam === "string" ? data.naam.trim().replace(/\s+/g, " ") : "";
  if (naam.length < 3 || naam.length > 60) return null;

  const lijst = kandidaat.verhalen.slice(0, inst.maxKoppenInPrompt);
  const nummers = Array.isArray(data.horenErbij) ? data.horenErbij.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= lijst.length) : [];
  const leden = [...new Set(nummers)].map((n) => lijst[n - 1]);
  if (leden.length < inst.minVerhalen) return { dossier: false, reden: "te-weinig-bij-elkaar" };

  const codes = new Set((tags || []).map((t) => t.code).concat("ALG"));
  const tag = typeof data.tag === "string" && codes.has(data.tag.trim()) ? data.tag.trim() : meerderheid(leden.map((l) => l.rubriek));

  // De zoektermen van de AI moeten echt in de koppen van de gekozen berichten staan.
  const kopWoorden = leden.map((l) => stammen(l.kop));
  const verifieerd = [];
  for (const t of Array.isArray(data.zoektermen) ? data.zoektermen : []) {
    const w = String(t || "").toLowerCase().match(/\p{L}{4,}/gu);
    if (!w || w.length !== 1) continue;
    const s = stam(w[0]);
    if (kopWoorden.filter((k) => k.has(s)).length >= 3 && !verifieerd.some((v) => stam(v) === s)) verifieerd.push(w[0]);
  }
  if (!verifieerd.some((v) => stam(v) === kandidaat.woord)) verifieerd.unshift(kandidaat.vorm || kandidaat.woord);
  return { dossier: true, naam, tag, zoektermen: verifieerd.slice(0, 3), leden };
}

// ---------------------------------------------------------------------------
// 5. Koppelen en verval
// ---------------------------------------------------------------------------

function zoekStammen(dossier) {
  return (dossier.zoektermen || []).map((t) => stam(String(t).toLowerCase()));
}

function pastBij(dossier, stub) {
  const st = zoekStammen(dossier);
  if (!st.length) return false;
  const kop = stammen(stub.k);
  if (st.some((s) => kop.has(s))) return true;
  const alle = new Set([...kop, ...stammen(stub.bt)]);
  return st.filter((s) => alle.has(s)).length >= 2;
}

// Een item bewaart alleen wat blijft: kop, datum, link, bron. De tekst van het bericht staat er nooit in.
function itemVan(stub, toegevoegdOp) {
  const item = { u: stub.u, k: stub.k, n: stub.n, b: stub.b, t: stub.t, toegevoegdOp };
  if (stub.s) item.s = 1; // komt uit een signaleringsbron
  if (stub.rg) item.r = 1; // komt uit een regiobron
  return item;
}

function tijdVan(iso) {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

// Nieuwste eerst, op de datum van het bericht (bij een agendapunt: de dag van het agendapunt).
function sorteerItems(items) {
  return items.slice().sort((a, b) => tijdVan(b.t) - tijdVan(a.t));
}

/**
 * Rekent de samenvattende velden van een dossier opnieuw uit: de items op volgorde, `laatsteBericht` (het
 * nieuwste nieuwsbericht) en `laatstToegevoegd` (het laatste moment dat er iets aan het dossier is gekoppeld).
 * De lijst met dossiers staat op `laatstToegevoegd`.
 */
function herbereken(d) {
  d.items = sorteerItems(d.items || []);
  const nieuws = d.items.find((i) => i.y !== "agenda");
  d.laatsteBericht = nieuws ? nieuws.t : d.laatsteBericht || d.aangemaaktOp || null;
  const gekoppeld = d.items.map((i) => tijdVan(i.toegevoegdOp || i.t)).filter((ms) => ms > 0);
  d.laatstToegevoegd = gekoppeld.length ? new Date(Math.max(...gekoppeld)).toISOString() : d.laatstToegevoegd || d.aangemaaktOp || null;
  return d;
}

function sorteerDossiers(dossiers) {
  return dossiers.slice().sort((a, b) => tijdVan(b.laatstToegevoegd) - tijdVan(a.laatstToegevoegd) || tijdVan(b.laatsteBericht) - tijdVan(a.laatsteBericht) || String(a.naam).localeCompare(String(b.naam)));
}

/**
 * Voegt stubs die bij een dossier passen toe (alleen het script, geen AI).
 * Met `terugwerkend` krijgt een item als toegevoegdOp de datum van het bericht zelf (bij het aanmaken van een
 * dossier: de geschiedenis hoeft het dossier niet naar boven te halen). `bijToevoeging(dossier, item)` meldt elke koppeling.
 */
function koppelStubs(dossiers, stubs, nu = new Date(), { terugwerkend = false, bijToevoeging = null } = {}) {
  let toegevoegd = 0;
  for (const d of dossiers) {
    const bekend = new Set((d.items || []).filter((i) => i.y !== "agenda").map((i) => i.u));
    const uit = new Set(d.uitgesloten || []);
    for (const stub of Object.values(stubs)) {
      if (bekend.has(stub.u) || uit.has(stub.u)) continue;
      if (!pastBij(d, stub)) continue;
      const item = itemVan(stub, terugwerkend ? stub.t : nu.toISOString());
      d.items.push(item);
      bekend.add(stub.u);
      toegevoegd++;
      if (bijToevoeging) bijToevoeging(d, item);
    }
    herbereken(d);
  }
  return toegevoegd;
}

// Een agendapunt is een link met een dag. Hetzelfde adres kan op meer dan één dag in de agenda staan.
const agendaSleutel = (item) => `${item.u}|${String(item.t).slice(0, 10)}`;

function agendaItemVan(punt, nu) {
  const t = punt.start || (punt.startDag ? `${punt.startDag}T12:00:00.000Z` : null);
  const item = { u: punt.url, k: punt.kop, n: punt.bronNaam || punt.bronId || "", b: punt.bronId || "", t, toegevoegdOp: nu.toISOString(), y: "agenda" };
  if (punt.id) item.i = punt.id;
  if (punt._rg) item.r = 1;
  return item;
}

/**
 * Koppelt agendapunten aan bestaande dossiers (zelfde regel als bij berichten: een zoekwoord in de kop, of twee
 * verschillende). Agendapunten maken zelf nooit een dossier en tellen niet mee voor een kandidaat: een kalender vol
 * herhaalde evenementen zou anders onderwerpen opblazen. Doorlopende punten ("Langlopende evenementen") worden
 * overgeslagen. Het item bewaart kop, datum en link, ook als het punt later uit de agenda verdwijnt.
 */
function koppelAgenda(dossiers, agendaItems, nu = new Date(), { bijToevoeging = null } = {}) {
  const punten = (agendaItems || []).filter((p) => p && p.url && p.kop && p.zichtbaar !== false && !p.doorlopend && (p.start || p.startDag));
  let toegevoegd = 0;
  for (const d of dossiers) {
    const bekend = new Set((d.items || []).filter((i) => i.y === "agenda").map(agendaSleutel));
    const uit = new Set(d.uitgesloten || []);
    for (const punt of punten) {
      if (uit.has(punt.url)) continue;
      if (!pastBij(d, { k: punt.kop, bt: "" })) continue;
      const item = agendaItemVan(punt, nu);
      const sleutel = agendaSleutel(item);
      if (bekend.has(sleutel)) continue;
      d.items.push(item);
      bekend.add(sleutel);
      toegevoegd++;
      if (bijToevoeging) bijToevoeging(d, item);
    }
    herbereken(d);
  }
  return toegevoegd;
}

/**
 * De pool waaruit een gemeente haar dossiers maakt: haar eigen stubs plus de stubs van regiobronnen die
 * voor deze gemeente gelden (`toegestaan(bronId)`). Eén url komt maar één keer voor (de eigen stub wint).
 * @returns {{pool: object, regio: number}}
 */
function bouwPool(eigen, regio, toegestaan) {
  const pool = { ...eigen };
  const urls = new Set(Object.values(eigen).map((s) => s.u));
  let aantal = 0;
  for (const [g, s] of Object.entries(regio || {})) {
    if (pool[g] || !s || !s.u || urls.has(s.u)) continue;
    if (!toegestaan(s.b)) continue;
    pool[g] = { ...s, rg: 1 };
    urls.add(s.u);
    aantal++;
  }
  return { pool, regio: aantal };
}

/**
 * Maakt een functie die zegt of een regiobron voor deze gemeente geldt. `dekking` is het veld uit het
 * bronbestand: een gemeente-id, een lijst id's of "*". Alleen een expliciete vermelding telt, tenzij `sterTelt`.
 */
function regioBronToegestaan(gemeenteId, dekkingVan, inst = INST) {
  return (bronId) => {
    const dekking = dekkingVan(bronId);
    if (dekking === undefined || dekking === null) return false;
    const lijst = [].concat(dekking).map(String);
    if (lijst.includes(String(gemeenteId))) return true;
    return Boolean(inst.sterTelt) && lijst.includes("*");
  };
}

function maakDossier({ kandidaat, oordeel, stubs, nu, gemeente = null }) {
  const naamControle = spelling.controleerKop(oordeel.naam, kandidaat.verhalen.map((v) => v.kop).join(" "), capitaliseer(kandidaat.vorm || kandidaat.woord));
  const naam = naamControle.kop;
  const leden = new Set(oordeel.leden.map((l) => l.s));
  const items = [];
  const uitgesloten = [];
  for (const v of kandidaat.verhalen) {
    for (const stub of v.stubs) {
      // Terugwerkend: een nieuw dossier staat niet bovenaan alleen omdat het nu is aangemaakt.
      if (leden.has(v.s)) items.push(itemVan(stub, stub.t));
      else uitgesloten.push(stub.u);
    }
  }
  // Het id bevat de gemeente: dezelfde woorden in twee gemeenten zijn twee dossiers met een eigen id.
  const idBasis = gemeente ? `${gemeente}|${kandidaat.woord}` : kandidaat.woord;
  const dossier = {
    id: `d${crypto.createHash("sha1").update(idBasis).digest("hex").slice(0, 8)}`,
    gemeente: gemeente || null,
    naam,
    tag: oordeel.tag,
    zoektermen: oordeel.zoektermen,
    aangemaaktOp: nu.toISOString(),
    laatsteBericht: null,
    laatstToegevoegd: null,
    uitgesloten,
    items: sorteerItems(items),
  };
  dossier.laatsteBericht = dossier.items[0] ? dossier.items[0].t : nu.toISOString();
  koppelStubs([dossier], stubs, nu, { terugwerkend: true });
  herbereken(dossier);
  return { dossier, spellingStatus: naamControle.status };
}

function capitaliseer(w) {
  return w ? w[0].toUpperCase() + w.slice(1) : w;
}

// ---------------------------------------------------------------------------
// Alles samen
// ---------------------------------------------------------------------------

/**
 * @param {object} p
 * @param {Array}  p.records            alle berichten van deze run, ook die van signaleringsbronnen die niet in de
 *                                      nieuwsstroom staan (alleenAgenda), plus de stukken van bewijsbronnen als
 *                                      pseudo-berichten met `signalering: true`
 * @param {Date}   p.nu
 * @param {string} p.modus              "uit" | "log" | "aan"
 * @param {object} p.stubsBestand       { items } uit data/<gemeente>/stubs.json (alleen eigen stubs)
 * @param {object} p.dossiersBestand    { dossiers, afgewezen } uit data/<gemeente>/dossiers.json
 * @param {Function|null} p.vraagAI     async (prompt) => { data, verzoeken }; mag een fout met .status gooien
 * @param {Array}  p.tags               [{ code, naam }]
 * @param {number} p.maxControles       hoeveel AI-controles er deze run nog mogen
 * @param {string|null} p.gemeente      id van de gemeente van deze run (komt in elk dossier en in het id)
 * @param {string|null} p.gemeenteNaam  naam van de gemeente, voor in de AI-vraag
 * @param {object|null} p.regioStubs    { items } uit data/regio/stubs.json (vorige commit), of null
 * @param {Function} p.regioToegestaan  (bronId) => geldt deze regiobron expliciet voor deze gemeente? Zie regioBronToegestaan
 * @param {Array}  p.agendaItems        agendapunten van deze run (eigen gemeente)
 * @param {Array}  p.regioAgendaItems   agendapunten van de regio-run (alleen die van toegestane bronnen tellen)
 * @param {boolean} p.alleenStubs       de regio-run: stubs bijhouden, geen dossiers maken
 * @returns {Promise<{stubsBestand: object, dossiersBestand: object, stats: object, quotum: boolean}>}
 */
async function draaiDossiers({
  records, nu, modus = "log", stubsBestand, dossiersBestand, vraagAI = null, tags = [], maxControles = INST.maxControlesPerRun,
  gemeente = null, gemeenteNaam = null, regioStubs = null, regioToegestaan = () => false, agendaItems = [], regioAgendaItems = [],
  alleenStubs = false, log = runlog.huidig(), inst = INST,
}) {
  const stats = {
    stubsNieuw: 0, stubsVerlopen: 0, stubsTotaal: 0, stubsSignalering: 0, stubsRegio: 0, verhalen: 0, kandidaten: 0,
    aiControles: 0, aiJa: 0, aiNee: 0, aiFout: 0, nieuweDossiers: 0, itemsToegevoegd: 0, agendaToegevoegd: 0, regioItemsToegevoegd: 0, dossiersActief: 0,
  };
  let quotum = false;

  // 1. stubs (altijd: de regio-run bewaart ze voor de gemeenten)
  const stubRes = updateStubs((stubsBestand && stubsBestand.items) || {}, records, nu, inst);
  const stubs = stubRes.items;
  stats.stubsNieuw = stubRes.nieuw;
  stats.stubsVerlopen = stubRes.verlopen;
  stats.stubsTotaal = Object.keys(stubs).length;
  stats.stubsSignalering = Object.values(stubs).filter((s) => s.s).length;
  const stubsUit = { versie: 1, bijgewerkt: nu.toISOString(), items: stubs };

  const schrijfLog = () => {
    for (const [naam, waarde] of Object.entries(stats)) {
      if (["stubsTotaal", "stubsSignalering", "stubsRegio", "verhalen", "kandidaten", "dossiersActief"].includes(naam)) log.zet("dossiers", naam, waarde);
      else log.tel("dossiers", naam, waarde);
    }
    log.zet("dossiers", "modus", modus);
  };

  // De regio-run maakt zelf geen dossiers: die zijn per gemeente (de gemeente-runs lezen deze stubs).
  if (alleenStubs) {
    schrijfLog();
    return { stubsBestand: stubsUit, dossiersBestand: { versie: 1, modus, bijgewerkt: nu.toISOString(), dossiers: [], afgewezen: {} }, stats, quotum };
  }

  // bestaande dossiers. Een dossier verdwijnt nooit: ook zonder nieuwe berichten blijven kop, datum en link staan.
  // Oudere bestanden hadden nog geen gemeente en geen toegevoegdOp: die vullen we aan.
  let dossiers = ((dossiersBestand && dossiersBestand.dossiers) || []).map((d) => ({
    ...d,
    gemeente: d.gemeente || gemeente || null,
    items: (d.items || []).map((i) => ({ ...i, toegevoegdOp: i.toegevoegdOp || i.t })),
    uitgesloten: [...(d.uitgesloten || [])],
  }));
  const afgewezen = { ...((dossiersBestand && dossiersBestand.afgewezen) || {}) };
  for (const [woord, a] of Object.entries(afgewezen)) if (Date.parse(a.tijd) < nu.getTime() - inst.stubDagen * DAG_MS) delete afgewezen[woord];

  // De pool: eigen stubs plus de stubs van regiobronnen die expliciet voor deze gemeente gelden.
  const { pool, regio: regioAantal } = bouwPool(stubs, (regioStubs && regioStubs.items) || {}, regioToegestaan);
  stats.stubsRegio = regioAantal;

  // Elke koppeling met een regiobron komt als voorbeeld in het logboek, zodat de proefstand ("log") laat zien
  // wat er zonder AI-oordeel in een gemeentedossier terechtkomt.
  let regioVoorbeelden = 0;
  const bijToevoeging = (d, item) => {
    if (item.r) {
      stats.regioItemsToegevoegd++;
      if (regioVoorbeelden < inst.maxItemsInLog) {
        regioVoorbeelden++;
        log.voorbeeld("dossiers", { besluit: "regio-item gekoppeld", gemeente: gemeente || null, dossier: d.naam, bron: item.b, kop: item.k, soort: item.y === "agenda" ? "agendapunt" : "bericht" });
      }
    }
  };

  // 2 en 5. nieuwe berichten en agendapunten aan bestaande dossiers koppelen
  stats.itemsToegevoegd += koppelStubs(dossiers, pool, nu, { bijToevoeging });
  const agendaPool = [...(agendaItems || []), ...(regioAgendaItems || []).filter((p) => p && regioToegestaan(p.bronId)).map((p) => ({ ...p, _rg: true }))];
  stats.agendaToegevoegd += koppelAgenda(dossiers, agendaPool, nu, { bijToevoeging });
  const sleutels = verhaalSleutels(pool, inst);

  // 3 en 4. kandidaten en AI-controles
  const zoek = zoekKandidaten({ stubs: pool, sleutels, dossiers, afgewezen, inst });
  stats.verhalen = zoek.verhalen;
  stats.kandidaten = zoek.kandidaten.length;
  log.zet("dossiers", "kandidatenDezeRun", zoek.kandidaten.slice(0, 8).map((k) => `${k.woord} (${k.aantal})`));

  const teDoen = zoek.kandidaten.slice(0, Math.max(0, Math.min(maxControles, inst.maxControlesPerRun)));
  const teDoenLijst = zoek.kandidaten.slice(0, Math.max(0, Math.min(maxControles, inst.maxControlesPerRun)) + 12);
  let gedaan = 0;
  for (const kandidaat of teDoenLijst) {
    if (gedaan >= teDoen.length) break;
    if (!vraagAI || quotum) break;
    // Een eerdere kandidaat van deze run kan dit onderwerp al in een dossier hebben gezet.
    const dekt = dossierDekt(dossiers);
    const gedekt = kandidaat.verhalen.filter((v) => v.stubs.some((x) => dekt.urls.has(x.u))).length;
    if (dekt.termen.has(kandidaat.woord) || gedekt / kandidaat.aantal >= inst.gedektDeel) {
      log.tel("dossiers", "kandidaatAlGedekt");
      continue;
    }
    gedaan++;
    stats.aiControles++;
    let antwoord;
    try {
      antwoord = await vraagAI(bouwDossierPrompt(kandidaat, tags, inst, { gemeenteNaam }));
    } catch (fout) {
      stats.aiFout++;
      if (fout && fout.status === 429) {
        quotum = true;
        log.regel("dossiers", "AI-quotum bereikt tijdens de dossiercontrole; de rest wacht tot de volgende run.");
      } else {
        log.regel("dossiers", `AI-controle van "${kandidaat.woord}" mislukte (volgende run opnieuw): ${fout && fout.message}`);
      }
      continue;
    }
    const oordeel = valideerDossierAntwoord(antwoord && antwoord.data, kandidaat, tags, inst);
    if (!oordeel) {
      stats.aiFout++;
      log.regel("dossiers", `Onbruikbaar AI-antwoord voor "${kandidaat.woord}" (volgende run opnieuw).`);
      continue;
    }
    if (!oordeel.dossier) {
      stats.aiNee++;
      afgewezen[kandidaat.woord] = { aantal: kandidaat.aantal, tijd: nu.toISOString(), reden: oordeel.reden };
      log.voorbeeld("dossiers", { besluit: "geen dossier", woord: kandidaat.woord, aantal: kandidaat.aantal, reden: oordeel.reden, koppen: kandidaat.verhalen.slice(0, 4).map((v) => v.kop) });
      log.regel("dossiers", `Kandidaat "${kandidaat.woord}" (${kandidaat.aantal} verhalen): geen dossier (${oordeel.reden}).`);
      continue;
    }
    stats.aiJa++;
    const { dossier, spellingStatus } = maakDossier({ kandidaat, oordeel, stubs: pool, nu, gemeente });
    // Een nieuw dossier pakt ook meteen de agendapunten die erbij passen.
    stats.agendaToegevoegd += koppelAgenda([dossier], agendaPool, nu, { bijToevoeging });
    dossiers.push(dossier);
    stats.nieuweDossiers++;
    stats.itemsToegevoegd += dossier.items.filter((i) => i.y !== "agenda").length;
    log.voorbeeld("dossiers", { besluit: "nieuw dossier", gemeente: gemeente || null, naam: dossier.naam, tag: dossier.tag, zoektermen: dossier.zoektermen, berichten: dossier.items.length, regio: dossier.items.filter((i) => i.r).length, naamSpelling: spellingStatus, koppen: dossier.items.slice(0, 5).map((i) => i.k) });
    log.regel("dossiers", `NIEUW DOSSIER "${dossier.naam}" [${dossier.tag}] zoektermen: ${dossier.zoektermen.join(", ")} — ${dossier.items.length} berichten.`);
  }

  // Alles opnieuw rekenen: de volgorde van de dossiers is die van het laatst toegevoegde item.
  dossiers.forEach(herbereken);
  dossiers = sorteerDossiers(dossiers);
  stats.dossiersActief = dossiers.length;
  schrijfLog();
  log.zet("dossiers", "dossiers", dossiers.map((d) => `${d.naam} (${d.items.length})`));

  return {
    stubsBestand: stubsUit,
    dossiersBestand: { versie: 2, modus, gemeente: gemeente || null, bijgewerkt: nu.toISOString(), dossiers, afgewezen },
    stats,
    quotum,
  };
}

module.exports = {
  INST,
  ROUTINE_BRONNEN,
  stam,
  stammen,
  updateStubs,
  verhaalSleutels,
  zoekKandidaten,
  bouwDossierPrompt,
  valideerDossierAntwoord,
  koppelStubs,
  koppelAgenda,
  bouwPool,
  regioBronToegestaan,
  herbereken,
  sorteerDossiers,
  pastBij,
  maakDossier,
  draaiDossiers,
};
