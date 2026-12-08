// voorbeeld.js
//
// Het "voorbeeld" bij een bronmelding: het laatste goede bericht van de bron, en een
// korte, schone versie van de laatste foutmelding. Zo kun je met één blik beoordelen of de
// bron echt kapot is. Het staat in een openbaar bestand, dus alles blijft kort en zonder opmaak.

function schoon(tekst, max) {
  const t = String(tekst == null ? "" : tekst)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const tijdVan = (r) => {
  const ms = Date.parse(r.gepubliceerdOp || r.tijd || r.opgehaaldOp || r.eerstGezienOp || "");
  return Number.isNaN(ms) ? 0 : ms;
};

// Nieuwste bericht uit een lijst records (ruwe scraper-uitvoer of definitieve berichten).
function kiesVoorbeeld(berichten) {
  const lijst = (Array.isArray(berichten) ? berichten : []).filter((r) => r && (r.titel || r.kop));
  if (!lijst.length) return null;
  const nieuwste = lijst.reduce((a, b) => (tijdVan(b) > tijdVan(a) ? b : a));
  const tijd = nieuwste.gepubliceerdOp || nieuwste.tijd || nieuwste.opgehaaldOp || nieuwste.eerstGezienOp || null;
  return { kop: schoon(nieuwste.titel || nieuwste.kop, 160), url: nieuwste.url || null, tijd };
}

function voorbeeldUitRecords(records, bronId) {
  return kiesVoorbeeld((records || []).filter((r) => r && r.bronId === bronId));
}

const korteFout = (bericht) => schoon(bericht, 200);

module.exports = { kiesVoorbeeld, voorbeeldUitRecords, korteFout, schoon };
