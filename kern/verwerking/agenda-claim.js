// verwerking/agenda-claim.js
//
// De pure kant van de AI-controle op agendapunten die het woordfilter (agenda-filter.js) doorliet.
// Geen netwerk, geen AI: alleen kiezen wat gecontroleerd moet worden, een oordeel controleren en toepassen.
// De AI zelf zit in ai/agenda-claim-ai.js.
//
// WAAROM. Een woordfilter ziet geen verschil tussen "dit is ons debuut" en "na het succes van ons debuut".
// De AI leest alleen het stukje tekst rond de treffer (relevantie.fragment) en zegt:
//   ja       de tekst zegt dat dit evenement zelf voor het eerst is of een jubileum viert
//   nee      het woord staat er, maar het gaat om iets anders (de treffer valt af)
//   twijfel  de tekst is onduidelijk (het item blijft zichtbaar; de redactie beslist)
//
// Het oordeel wordt EENMAAL bewaard in item.relevantie.ai, zolang de prompt en het fragment gelijk blijven.
// Er is geen AI of geen quotum? Dan staat het item er gewoon met het oordeel van het woordfilter, en komt de
// controle later alsnog. Een item verdwijnt dus nooit omdat de AI er niet was.
//
// ELKE GEMEENTE. Niets hier is gemeentespecifiek. Wat gecontroleerd wordt, volgt uit relevantie.filter, en
// dat komt uit het profiel van de bron (agendaFilter "eerste-of-jubileum"). Een agendabron in een andere
// gemeente krijgt dezelfde controle zodra haar profiel dat filter heeft. Een bron zonder filter in haar profiel
// blijft op "alles" staan en wordt niet gecontroleerd.

"use strict";

const CLAIM_PROMPT_VERSIE = "2026-12-31-claim-2";
const OORDELEN = ["ja", "nee", "twijfel"];
const CLAIM_REGELS = ["eerste-keer", "jubileum"];
const MAX_REDEN_TEKENS = 200;

const isClaimItem = (item) =>
  Boolean(
    item &&
      item.afkomst === "bron" &&
      item.relevantie &&
      item.relevantie.filter === "eerste-of-jubileum" &&
      CLAIM_REGELS.includes(item.relevantie.regel) &&
      item.relevantie.fragment
  );

/** Neemt een eerder AI-oordeel over als de prompt en het fragment ongewijzigd zijn (bespaart verzoeken). */
function neemAiOordeelOver(nieuw, oud) {
  if (!nieuw || !nieuw.regel || !oud || !oud.ai) return nieuw;
  if (oud.ai.promptVersie !== CLAIM_PROMPT_VERSIE) return nieuw;
  if (!oud.fragmentHash || oud.fragmentHash !== nieuw.fragmentHash) return nieuw;
  return metOordeel(oud.tegenbewijs ? { ...nieuw, tegenbewijs: oud.tegenbewijs } : nieuw, oud.ai);
}

function metOordeel(relevantie, ai) {
  return { ...relevantie, ai, zichtbaar: ai.oordeel !== "nee" };
}

/**
 * Welke items moeten nog door de AI? Eerst wat het eerst komt. Items zonder AI-oordeel, nog niet verlopen.
 * @returns {object[]} { id, titel, bronNaam, startDag, regel, woorden, fragment, tegenbewijs }
 */
function kiesClaimKandidaten(items, { vandaag, max = 40 } = {}) {
  return (items || [])
    .filter((i) => isClaimItem(i) && !i.relevantie.ai && !i.inAfwachting && (!vandaag || !i.eindDag || i.eindDag >= vandaag))
    .sort((a, b) => (a.startDag < b.startDag ? -1 : a.startDag > b.startDag ? 1 : a.id < b.id ? -1 : 1))
    .slice(0, Math.max(0, max))
    .map((i) => ({
      id: i.id,
      titel: i.kop,
      bronNaam: i.bronNaam || i.bronId || "",
      startDag: i.startDag,
      regel: i.relevantie.regel,
      woorden: i.relevantie.woorden,
      fragment: i.relevantie.fragment,
      tegenbewijs: i.relevantie.tegenbewijs || null,
    }));
}

/**
 * Zet bij items met een eerste-keer-claim op: wat het register eerder zag. zoek(item) geeft { titel, dag } of null.
 * Het tegenbewijs verandert niets aan zichtbaar: het gaat als bewijs mee naar de AI en blijft in het item staan.
 */
function zetTegenbewijs(items, zoek) {
  let aantal = 0;
  const uit = (items || []).map((item) => {
    if (!isClaimItem(item) || item.relevantie.regel !== "eerste-keer") return item;
    const gevonden = zoek(item);
    const huidig = item.relevantie.tegenbewijs || null;
    if (!gevonden && !huidig) return item;
    if (gevonden) aantal++;
    if (gevonden && huidig && gevonden.titel === huidig.titel && gevonden.dag === huidig.dag) return item;
    const relevantie = { ...item.relevantie };
    // Het bewijs is gewijzigd. Laat de zichtbaarheid staan tot de AI opnieuw heeft gekeken.
    delete relevantie.ai;
    if (gevonden) relevantie.tegenbewijs = { titel: gevonden.titel, dag: gevonden.dag };
    else delete relevantie.tegenbewijs;
    return { ...item, relevantie };
  });
  return { items: uit, aantal };
}

const normaal = (t) =>
  String(t == null ? "" : t)
    .toLowerCase()
    .replace(/[“”"'’‘`…]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Controleert een AI-oordeel tegen het fragment. Geeft { oordeel, soort, zin, reden, zinKlopt } of { fout }. */
function controleerOordeel(ruw, fragment, woorden = "") {
  if (!ruw || typeof ruw !== "object") return { fout: "geen oordeel in het antwoord" };
  const oordeel = String(ruw.oordeel || "").toLowerCase().trim();
  if (!OORDELEN.includes(oordeel)) return { fout: `onbekend oordeel "${ruw.oordeel}"` };
  const zin = typeof ruw.zin === "string" && ruw.zin.trim() ? ruw.zin.trim() : null;
  const reden = typeof ruw.reden === "string" ? ruw.reden.trim().slice(0, MAX_REDEN_TEKENS) : "";
  const soort = ["eerste-keer", "jubileum", "geen"].includes(ruw.soort) ? ruw.soort : null;
  const citaat = normaal(zin);
  const zinKlopt = /[\p{L}\d]/u.test(citaat) && normaal(fragment).includes(citaat) && citaat.includes(normaal(woorden));
  // Een "ja" moet een letterlijke zin uit de tekst hebben. Anders is het geen bewijs maar een bewering.
  if (oordeel === "ja" && !zinKlopt) return { oordeel: "twijfel", soort, zin, reden: "Geen letterlijk citaat met de gevonden woorden", zinKlopt: false };
  return { oordeel, soort, zin, reden, zinKlopt };
}

/**
 * Past de oordelen toe. oordelen: Map item.id naar { oordeel, ... } of { fout }. Items zonder oordeel blijven staan.
 * @returns {{ items: object[], stats: { ja, nee, twijfel, fout } }}
 */
function pasOordelenToe(items, oordelen, { nu = new Date(), model = null } = {}) {
  const stats = { ja: 0, nee: 0, twijfel: 0, fout: 0 };
  const uit = (items || []).map((item) => {
    const o = oordelen && oordelen.get ? oordelen.get(item.id) : null;
    if (!o) return item;
    if (o.fout) {
      stats.fout++;
      return item;
    }
    if (!isClaimItem(item)) return item;
    const gecontroleerd = controleerOordeel(o, item.relevantie.fragment, item.relevantie.woorden);
    if (gecontroleerd.fout) {
      stats.fout++;
      return item;
    }
    stats[gecontroleerd.oordeel]++;
    const ai = {
      oordeel: gecontroleerd.oordeel,
      soort: gecontroleerd.soort,
      zin: gecontroleerd.zin,
      reden: gecontroleerd.reden,
      zinKlopt: gecontroleerd.zinKlopt,
      model: o.model || model || null,
      op: nu.toISOString(),
      promptVersie: CLAIM_PROMPT_VERSIE,
    };
    const relevantie = metOordeel(item.relevantie, ai);
    return { ...item, relevantie, zichtbaar: relevantie.zichtbaar };
  });
  return { items: uit, stats };
}

module.exports = {
  CLAIM_PROMPT_VERSIE,
  CLAIM_REGELS,
  OORDELEN,
  isClaimItem,
  neemAiOordeelOver,
  metOordeel,
  kiesClaimKandidaten,
  zetTegenbewijs,
  controleerOordeel,
  pasOordelenToe,
};
