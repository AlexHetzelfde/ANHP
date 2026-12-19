// basis/tekstschoon.js
//
// Sites sturen soms onzichtbare tekens mee die in een titel niets te zoeken hebben: zachte afbreektekens
// (U+00AD, bijvoorbeeld "Zaan­stad" voor "Zaanstad"), tekens met breedte nul, een byte-order-mark of harde
// spaties. Ze breken zoeken, ontdubbelen en weergave. Eén keer opschonen, op één plek (het scraper-register),
// dekt daarom elke scraper, ook die van bronnen die we nog niet kennen.

// Onzichtbaar: zacht afbreekteken, zero-width space/non-joiner/joiner, word joiner, BOM, links-naar-rechts- en
// rechts-naar-links-merktekens, en de "invisible" bedieningstekens.
const ONZICHTBAAR = /[\u00AD\u200B\u200C\u200D\u200E\u200F\u2060\u2061-\u2064\uFEFF\u180E]/g;

// Spaties die geen gewone spatie zijn: harde spatie, smalle spaties, ideografische spatie, enzovoort.
const BIJZONDERE_SPATIES = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g;

/** Haalt onzichtbare tekens weg en maakt van elke soort witruimte één gewone spatie. Alleen voor losse regels (titels). */
function schoonRegel(tekst) {
  if (typeof tekst !== "string") return tekst;
  return tekst.replace(ONZICHTBAAR, "").replace(BIJZONDERE_SPATIES, " ").replace(/\s+/g, " ").trim();
}

/** Haalt alleen de onzichtbare tekens weg en laat regeleindes en opmaak staan. Voor lopende tekst. */
function schoonOnzichtbaar(tekst) {
  if (typeof tekst !== "string") return tekst;
  return tekst.replace(ONZICHTBAAR, "").replace(BIJZONDERE_SPATIES, " ");
}

/** Schoont de tekstvelden van één bericht op, op het bericht zelf: de titel als losse regel, de samenvatting alleen van onzichtbare tekens. Andere velden blijven ongemoeid. */
function schoonBericht(bericht) {
  if (!bericht || typeof bericht !== "object") return bericht;
  if (typeof bericht.titel === "string") bericht.titel = schoonRegel(bericht.titel);
  if (typeof bericht.samenvatting === "string") bericht.samenvatting = schoonOnzichtbaar(bericht.samenvatting);
  return bericht;
}

module.exports = { ONZICHTBAAR, schoonRegel, schoonOnzichtbaar, schoonBericht };
