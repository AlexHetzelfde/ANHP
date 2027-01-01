// signalering/cluster.js
//
// NH-ANP-fase 2 (2026-10-24): dubbel nieuws herkennen.
//
// Hetzelfde nieuwsfeit komt vaak via meerdere bronnen binnen (gemeente,
// De Orkaan, NHD). Deze module groepeert zulke berichten in een cluster.
// Er wordt NIETS verwijderd: elk bericht houdt zijn record en krijgt alleen
// een clusterId. De frontend toont één kaart per cluster (met de beste bron
// als primair en de overige als "ook gemeld door"). Zo is een foute match
// altijd terug te draaien.
//
// WERKING
//  1. Nieuwe vergelijkingen binnen 72 uur. Bevestigde paren blijven bij
//     elkaar zolang de twee versies in de stroom staan.
//  2. Gelijkenis = cosinus op TF-IDF van de woorden uit kop, tekst en
//     brontitel, plus een bonus voor gedeelde postcodes, ECLI-nummers,
//     grote getallen en bedragen.
//     Berichten van dezelfde bron worden nooit samengevoegd (sjabloontitels
//     van officiële bronnen lijken sterk op elkaar maar gaan over andere zaken).
//  3. Automatisch alleen bij identieke kop en substantiële tekst. Anders
//     beslist vanaf TWIJFEL_DREMPEL de AI (hooguit maxAI paren per run; de
//     antwoorden worden bewaard, zodat een paar nooit twee keer wordt
//     gevraagd). Eronder: niet hetzelfde.
//  4. Alle leden moeten paarsgewijs overeenkomen; clusterId = groepId van het oudste bericht.
//
// Een synthese wordt apart vergeleken, uitsluitend voor de weergave.

const { kalenderdagAmsterdam } = require("../basis/hulpmiddelen");
const { volledigeGroepen } = require("./groepen");
const { woordenVan } = require("../verwerking/agenda-regels");

const VENSTER_UREN = 72;
const AUTO_DREMPEL = 0.6;
const TWIJFEL_DREMPEL = 0.35;
const ENTITEIT_BONUS = 0.25;
const BESLISSING_BEWAAR_DAGEN = 7;

const HERKOMST_VOLGORDE = { officieel: 0, organisatie: 1, signaal: 2, onbekend: 3 };

function paarSleutel(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function documentTekst(r) {
  return `${r.kop || ""} ${r.kop || ""} ${r.bronTitel || ""} ${r.tekst || ""}`;
}

function entiteiten(r) {
  const t = `${r.kop || ""} ${r.bronTitel || ""} ${r.tekst || ""}`;
  const uit = new Set();
  for (const m of t.matchAll(/\b\d{4}\s?[A-Z]{2}\b/g)) uit.add(`pc:${m[0].replace(/\s/g, "")}`);
  for (const m of t.matchAll(/ECLI:[A-Z]{2}:[A-Z0-9]+:\d{4}:\d+/gi)) uit.add(`ecli:${m[0].toUpperCase()}`);
  for (const m of t.matchAll(/\b\d{1,3}(?:\.\d{3})+\b|\b\d{4,}\b/g)) {
    const n = m[0].replace(/\./g, "");
    if (/^(19|20)\d{2}$/.test(n)) continue; // jaartallen zeggen niets
    uit.add(`getal:${n}`);
  }
  for (const m of t.matchAll(/(\d+(?:,\d+)?)\s*(miljoen|miljard)/gi)) uit.add(`bedrag:${m[1]}${m[2].toLowerCase()}`);
  return uit;
}

function tfidfVectoren(docs) {
  const df = new Map();
  const termen = docs.map((d) => {
    const tf = new Map();
    for (const w of woordenVan(d)) tf.set(w, (tf.get(w) || 0) + 1);
    for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
    return tf;
  });
  const n = docs.length;
  return termen.map((tf) => {
    const v = new Map();
    let norm = 0;
    for (const [w, c] of tf) {
      const idf = Math.log((n + 1) / ((df.get(w) || 0) + 1)) + 1;
      const waarde = (1 + Math.log(c)) * idf;
      v.set(w, waarde);
      norm += waarde * waarde;
    }
    return { v, norm: Math.sqrt(norm) };
  });
}

function cosinus(a, b) {
  if (!a.norm || !b.norm) return 0;
  const [klein, groot] = a.v.size <= b.v.size ? [a.v, b.v] : [b.v, a.v];
  let punt = 0;
  for (const [w, x] of klein) {
    const y = groot.get(w);
    if (y) punt += x * y;
  }
  return punt / (a.norm * b.norm);
}

function nieuwsteVersies(records) {
  const perGroep = new Map();
  for (const r of records) {
    const v = perGroep.get(r.groepId);
    if (!v || (r.versie || 1) > (v.versie || 1)) perGroep.set(r.groepId, r);
  }
  return [...perGroep.values()];
}

/**
 * @param {object[]} records  alle berichten uit berichten.json
 * @param {object}   opties   {
 *   nu: Date,
 *   beslissingen: { [paarSleutel]: { zelfde: boolean, op: ISO } },
 *   vraagAI: async (paren: {sleutel, a, b}[]) => Map<sleutel, boolean|null>,
 *   maxAI: number
 * }
 * @returns {Promise<{ clusterVan: Map<groepId, clusterId>, clusters: Map<clusterId, groepId[]>,
 *                     beslissingen: object, stats: object }>}
 */
async function bouwClusters(records, opties = {}) {
  const nu = opties.nu || new Date();
  const grens = nu.getTime() - VENSTER_UREN * 3600 * 1000;
  const beslissingen = { ...(opties.beslissingen || {}) };
  const maxAI = opties.maxAI ?? 10;

  const recent = nieuwsteVersies(records);
  const actueel = recent.map(r => Date.parse(r.tijd) >= grens);
  const bewaarGrens = nu.getTime() - BESLISSING_BEWAAR_DAGEN * 24 * 3600 * 1000;
  for (const [sleutel, b] of Object.entries(beslissingen)) {
    if (!(Date.parse(b?.op) >= bewaarGrens)) delete beslissingen[sleutel];
  }

  const archiefStats = { uitArchief: 0, archiefFouten: 0 };
  const archief = await leesInleidingen(recent.filter((_, i) => actueel[i]), opties.leesArchiefDag, archiefStats);
  const tekst = r => r.tekst || archief.get(r.id) || "";
  const vectoren = tfidfVectoren(recent.map(documentTekst));
  const metTekst = tfidfVectoren(recent.map(r => [r.kop, tekst(r).slice(0, 800)].join(" ")));
  const ents = recent.map(entiteiten);

  const matches = [];
  const stats = { ...archiefStats, vergeleken: 0, automatisch: 0, aiGevraagd: 0, aiJa: 0, aiNee: 0, uitgesteld: 0 };
  const twijfel = [];

  for (let i = 0; i < recent.length; i++) {
    for (let j = i + 1; j < recent.length; j++) {
      const a = recent[i];
      const b = recent[j];
      if (a.groepId === b.groepId || a.bronId === b.bronId) continue;
      if (a.ecli && b.ecli && a.ecli !== b.ecli) continue;
      const sleutel = paarSleutel(a.id || a.groepId, b.id || b.groepId);
      // Oude beslissingen zonder versienummer gelden alleen voor de eerste versies.
      const eerder = beslissingen[sleutel] || ((a.versie || 1) === 1 && (b.versie || 1) === 1 &&
        beslissingen[paarSleutel(a.groepId, b.groepId)]);
      if (eerder) {
        if (eerder.zelfde) matches.push({ i, j, sim: 1 });
        continue;
      }
      if (!actueel[i] || !actueel[j]) continue;
      stats.vergeleken++;

      let sim = cosinus(vectoren[i], vectoren[j]);
      if (tekst(a) && tekst(b)) sim = Math.max(sim, cosinus(metTekst[i], metTekst[j]));
      if ([...ents[i]].some(e => ents[j].has(e))) sim = Math.min(1, sim + ENTITEIT_BONUS);

      // Een gedeelde sjabloonkop of een geldbedrag is geen zelfstandig bewijs.
      // Alleen letterlijk overeenkomende, substantiële tekst mag zonder model.
      if (sim >= AUTO_DREMPEL && tekst(a).trim().length >= 100 && tekst(a).length < 1500 && tekst(a) === tekst(b) && a.kop === b.kop) {
        matches.push({ i, j, sim });
        beslissingen[sleutel] = { zelfde: true, op: nu.toISOString(), methode: "gelijke-tekst" };
        stats.automatisch++;
      } else if (sim >= TWIJFEL_DREMPEL) {
        twijfel.push({ sleutel, sim, i, j });
      }
    }
  }

  // De AI beslist over de twijfelgevallen, de meest gelijkende eerst.
  twijfel.sort((x, y) => y.sim - x.sim);
  const teVragen = typeof opties.vraagAI === "function" ? twijfel.slice(0, maxAI) : [];
  stats.uitgesteld = Math.max(0, twijfel.length - teVragen.length);
  if (teVragen.length && typeof opties.vraagAI === "function") {
    const paren = teVragen.map(({ sleutel, i, j }) => ({
      sleutel,
      a: voorVergelijking(recent[i], tekst),
      b: voorVergelijking(recent[j], tekst),
    }));
    let antwoorden;
    try {
      antwoorden = await opties.vraagAI(paren);
    } catch {
      stats.aiFout = true;
      antwoorden = new Map();
    }
    stats.aiGevraagd = paren.length;
    for (const { sleutel, i, j, sim } of teVragen) {
      const zelfde = antwoorden.get(sleutel);
      if (zelfde === true || zelfde === false) {
        beslissingen[sleutel] = { zelfde, op: nu.toISOString() };
        if (zelfde) {
          matches.push({ i, j, sim });
          stats.aiJa++;
        } else {
          stats.aiNee++;
        }
      } else stats.uitgesteld++;
    }
  }

  // Clusters verzamelen; clusterId = groepId van het oudste bericht.
  const clusterVan = new Map();
  const clusters = new Map();
  for (const indices of volledigeGroepen(recent.length, matches)) {
    const leden = indices.map(i => recent[i]);
    leden.sort((x, y) => (x.eerstGezienOp < y.eerstGezienOp ? -1 : x.eerstGezienOp > y.eerstGezienOp ? 1 : x.groepId < y.groepId ? -1 : 1));
    const clusterId = leden[0].groepId;
    clusters.set(clusterId, leden.map((l) => l.groepId));
    for (const l of leden) clusterVan.set(l.groepId, clusterId);
  }
  stats.clusters = clusters.size;
  return { clusterVan, clusters, beslissingen, stats };
}

// Schrijft clusterId op alle versies van elk bericht; haalt het weg waar
// een bericht niet (meer) in een cluster zit.
function pasClustersToe(records, clusterVan) {
  return records.map((r) => {
    const id = clusterVan.get(r.groepId);
    if (id) return r.clusterId === id ? r : { ...r, clusterId: id };
    if (r.clusterId) {
      const { clusterId, ...rest } = r;
      void clusterId;
      return rest;
    }
    return r;
  });
}

// Per cluster: hoeveel onafhankelijke bronnen en is er een officiële bron bij?
function clusterContext(records, clusterVan, clusters) {
  const perGroep = new Map(nieuwsteVersies(records).map((r) => [r.groepId, r]));
  const uit = new Map();
  for (const [clusterId, groepIds] of clusters) {
    const leden = groepIds.map((g) => perGroep.get(g)).filter(Boolean);
    uit.set(clusterId, {
      aantalBronnen: new Set(leden.map((l) => l.bronId)).size,
      heeftOfficieleBron: leden.some((l) => l.herkomst === "officieel"),
    });
  }
  return uit;
}

// De beste bron van een cluster: officieel, dan organisatie, dan signaal;
// bij gelijkspel het oudste bericht. De frontend doet hetzelfde.
function kiesPrimair(leden) {
  return [...leden].sort((a, b) => {
    const h = (HERKOMST_VOLGORDE[a.herkomst] ?? 3) - (HERKOMST_VOLGORDE[b.herkomst] ?? 3);
    if (h !== 0) return h;
    return a.eerstGezienOp < b.eerstGezienOp ? -1 : 1;
  })[0];
}

module.exports = {
  bouwClusters,
  pasClustersToe,
  clusterContext,
  kiesPrimair,
  paarSleutel,
  AUTO_DREMPEL,
  TWIJFEL_DREMPEL,
  // ook gebruikt door samengesteld.js (zelfde gelijkenismaat voor nieuws uit verschillende media)
  tfidfVectoren,
  cosinus,
  entiteiten,
  ENTITEIT_BONUS,
};

function voorVergelijking(r, tekst) {
  return { titel: r.kop, tekst: tekst(r) || r.bronTitel, bronNaam: r.bronNaam, tijd: r.publicatie?.tijd || r.tijd };
}

// Lees per publicatiedag één keer. De volledige tekst blijft buiten berichten.json
// en het logboek. Het archief kan nog een vorige versie van dezelfde URL bevatten.
async function leesInleidingen(records, leesDag, stats) {
  const teksten = new Map();
  if (!leesDag) return teksten;
  const dagen = new Map();
  for (const r of records) {
    if (!r.url || r.tekst) continue;
    const dag = kalenderdagAmsterdam(r.tijd);
    if (!dag) continue;
    if (!dagen.has(dag)) dagen.set(dag, []);
    dagen.get(dag).push(r);
  }
  for (const [dag, lijst] of dagen) {
    let archief;
    try {
      archief = await leesDag(dag);
    } catch {
      stats.archiefFouten++;
      continue;
    }
    for (const r of lijst) {
      const item = archief?.items?.["n:" + r.url];
      if (!item?.tekst || !item.bron || (item.bron !== r.bronId && item.bron !== r.bronNaam) ||
          (item.versie || 1) !== (r.versie || 1)) continue;
      teksten.set(r.id, item.tekst.slice(0, 1500));
    }
  }
  stats.uitArchief = teksten.size;
  return teksten;
}

// Alleen voor de weergave. Een synthese is geen extra getuige voor het persalarm.
// Vergelijk met de volledige bewaarde stroom, ook als het origineel al ouder is dan 72 uur.
async function koppelSamengesteld(records, samen, {
  nu = new Date(), beslissingen = {}, vraagAI, maxAI = 10, leesArchiefDag, stats = {},
} = {}) {
  Object.assign(stats, { uitArchief: 0, archiefFouten: 0, viaTekst: 0, kandidaten: 0, gevraagd: 0,
    uitgesteld: 0, afgewezen: 0, gekoppeld: 0, perBron: {} });
  const origineel = nieuwsteVersies(records.filter(r => !r.alleenAgenda && !r.samengesteld));
  const syntheses = nieuwsteVersies(samen);
  const archief = await leesInleidingen(origineel, leesArchiefDag, stats);
  const tekst = r => r.tekst || archief.get(r.id) || "";
  const alle = [...origineel, ...syntheses];
  const titels = tfidfVectoren(alle.map(r => r.kop || r.bronTitel || ""));
  const metTekst = tfidfVectoren(alle.map(r => [r.kop, tekst(r).slice(0, 800)].join(" ")));
  const kandidaten = [];
  for (const [i, s] of syntheses.entries()) {
    const index = origineel.length + i;
    for (const [j, r] of origineel.entries()) {
      if (s.groepId === r.groepId) continue;
      const sleutel = paarSleutel(s.id, r.id);
      const kop = cosinus(titels[index], titels[j]);
      const inhoud = tekst(r) ? cosinus(metTekst[index], metTekst[j]) : 0;
      const sim = Math.max(kop, inhoud);
      // De samenstelling van de stroom verandert de scores. Een eerder
      // bevestigd paar blijft geldig, ook bij tijdelijke uitval van het archief.
      if (sim < TWIJFEL_DREMPEL && !beslissingen[sleutel]?.zelfde) continue;
      if (kop < TWIJFEL_DREMPEL && inhoud >= TWIJFEL_DREMPEL) stats.viaTekst++;
      kandidaten.push({ s, r, sim, sleutel });
    }
  }
  kandidaten.sort((a,b) => b.sim - a.sim);
  stats.kandidaten = kandidaten.length;
  const onbekend = kandidaten.filter(p => !beslissingen[p.sleutel]).slice(0, maxAI);
  if (vraagAI && onbekend.length) {
    const info = r => voorVergelijking(r, tekst);
    stats.gevraagd = onbekend.length;
    try {
      const antwoorden = await vraagAI(onbekend.map(p => ({ sleutel: p.sleutel, a: info(p.r), b: info(p.s) })));
      for (const { sleutel } of onbekend) {
        const zelfde = antwoorden.get(sleutel);
        if (typeof zelfde === "boolean") beslissingen[sleutel] = { zelfde, op: nu.toISOString() };
      }
    } catch {
      stats.aiFout = true;
    }
  }
  // Nooit twee bestaande groepen via een synthese verbinden.
  const koppelingen = new Map();
  for (const { s, r, sleutel } of kandidaten) {
    const bron = stats.perBron[r.bronId] ||= { kandidaten: 0, gekoppeld: 0, uitgesteld: 0 };
    bron.kandidaten++;
    if (beslissingen[sleutel]?.zelfde === false) {
      stats.afgewezen++;
      continue;
    }
    if (!beslissingen[sleutel]?.zelfde) {
      stats.uitgesteld++;
      bron.uitgesteld++;
      continue;
    }
    if (koppelingen.has(s.groepId)) continue;
    const id = r.clusterId || r.groepId;
    koppelingen.set(s.groepId, id);
    koppelingen.set(r.groepId, id);
    stats.gekoppeld++;
    bron.gekoppeld++;
  }
  return records.map(r => koppelingen.has(r.groepId) ? { ...r, clusterId: koppelingen.get(r.groepId) } : r);
}
module.exports.koppelSamengesteld = koppelSamengesteld;
