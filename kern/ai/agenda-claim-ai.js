// ai/agenda-claim-ai.js
//
// NH-ANP: de AI-controle op agendapunten die het woordfilter (verwerking/agenda-filter.js) doorliet.
// De pure kant (kiezen, oordeel controleren, toepassen) staat in verwerking/agenda-claim.js.
//
// De AI krijgt per agendapunt alleen de titel, de datum, het gevonden woord en het stukje tekst rond die
// treffer (relevantie.fragment), en beantwoordt een vraag: gaat het over dit evenement zelf, en is het echt
// een eerste keer of een jubileum? Hij moet een zin uit het fragment letterlijk aanhalen. Staat die er niet,
// dan telt een "ja" niet (zie controleerOordeel).
//
// Eén verzoek bevat hooguit MAX_PER_VERZOEK agendapunten. Geen herhaalrondes: lukt een verzoek niet, dan
// blijft het item staan zonder oordeel en probeert de volgende run het opnieuw. Het model en de terugval
// komen uit ai/gemini.js (lichte keten). Een 429 stopt de rest van deze run.
//
// Niets hier is gemeentespecifiek; de nieuwsdienst in de prompt komt uit basis/context.js.

"use strict";

const { roepGeminiWire } = require("./gemini");
const context = require("../basis/context");
const { CLAIM_PROMPT_VERSIE } = require("../verwerking/agenda-claim");

const MAX_PER_VERZOEK = 8;
const MAX_UITVOER_TOKENS = 3000;

function blok(item, nr) {
  const register = item.tegenbewijs
    ? `\nRegister van NH-ANP: een gelijkende titel ("${item.tegenbewijs.titel}") stond al op ${item.tegenbewijs.dag}. Een evenement dat eerder plaatsvond is geen eerste keer.`
    : "";
  return `AGENDAPUNT ${nr}:
Titel: ${item.titel || ""}
Bron: ${item.bronNaam || ""}
Datum: ${item.startDag || ""}
Gevonden: "${item.woorden || ""}" (soort: ${item.regel})${register}
Fragment uit de tekst: ${item.fragment || ""}`;
}

/** De prompt voor een groep agendapunten. */
function bouwClaimPrompt(items) {
  return `Je controleert agendapunten voor een ${context.nieuwsdienst()}. Een woordfilter zocht in de tekst naar woorden als "voor het eerst", "debuut" en "jubileum". Jij beoordeelt of het agendapunt ZELF echt een eerste keer of een jubileum is. Behandel elk agendapunt los van de andere.

JA: de tekst zegt dat het evenement zelf (een festival, markt, tentoonstelling, bijeenkomst, wedstrijd, herdenking of voorstelling in deze vorm) voor het eerst plaatsvindt of voor het eerst op deze plek of in deze plaats, OF dat het evenement, de organisatie, de vereniging, het gebouw of de locatie een jubileum of lustrum viert, OF dat een gebeurtenis met een rond jaartal wordt herdacht.

NEE: het woord staat erin, maar het gaat om iets anders:
- het debuut, de première of het volgende programma van een artiest, cabaretier, band of gezelschap (een nieuwe show van een bekende artiest is geen eerste keer van het evenement);
- iets uit het verleden waar de tekst naar verwijst ("na het succes van zijn debuut", "sinds de eerste editie in 2019");
- een leeftijd, ervaring of jubileum van een persoon (huwelijk, dienstjaren, "heeft 25 jaar ervaring");
- een andere "eerste" in de tekst die niet over het evenement gaat (eerste bezoekers, eerste kaartverkoop);
- een andere film of voorstelling die ook te zien is, een aanbeveling of een gerelateerd evenement. Controleer of de zin over de opgegeven titel gaat.
- een personage dat in het verhaal iets voor het eerst doet, of een historische tijdsaanduiding zonder viering of herdenking.
- het woord heeft hier een andere betekenis.

TWIJFEL: het fragment is te kort of onduidelijk om te beslissen.

REGELS:
- Gebruik alleen het fragment en de gegevens hieronder. Verzin niets.
- Bij "ja" haal je de zin die het bewijst LETTERLIJK aan uit het fragment (dezelfde woorden, inclusief de gevonden woorden, geen eigen samenvatting).
- Staat bij een agendapunt dat een gelijkende titel al eerder bij ons stond, weeg dat dan zwaar mee.

Per agendapunt:
  "nr": het nummer
  "oordeel": "ja", "nee" of "twijfel"
  "soort": "eerste-keer", "jubileum" of "geen"
  "zin": de letterlijke zin uit het fragment (bij "nee" mag het null zijn)
  "reden": hooguit 15 woorden

Geef ALLEEN geldige JSON terug, geen markdown-fences en geen andere tekst:
{ "resultaten": [ { "nr": 1, "oordeel": "nee", "soort": "geen", "zin": null, "reden": "verwijst naar het vorige programma van de artiest" } ] }

${items.map((item, i) => blok(item, i + 1)).join("\n\n")}`;
}

function maakBatches(items, maxPerVerzoek = MAX_PER_VERZOEK) {
  const batches = [];
  for (let i = 0; i < items.length; i += maxPerVerzoek) batches.push(items.slice(i, i + maxPerVerzoek));
  return batches;
}

function lijstUitAntwoord(data, aantal) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.resultaten)) return data.resultaten;
  if (data && aantal === 1 && typeof data.oordeel === "string") return [{ ...data, nr: 1 }];
  return [];
}

/**
 * Laat de AI de agendapunten beoordelen.
 * @param {object[]} items   uit kiesClaimKandidaten: { id, titel, bronNaam, startDag, regel, woorden, fragment, tegenbewijs }
 * @param {string}   apiKey
 * @param {number}   cap     hoogstens zoveel VERZOEKEN
 * @returns {Map} item.id naar { oordeel, soort, zin, reden, model } | { fout }. Op de Map staan ook "verzoeken" (de
 *   beantwoorde verzoeken, die tellen voor het dagquotum), "quotum" (true bij een 429) en "quotumTekst".
 */
async function beoordeelAgendaClaims(items, apiKey, cap, opties = {}) {
  const uit = new Map();
  uit.verzoeken = 0;
  uit.quotum = false;
  uit.quotumTekst = "";
  if (!Array.isArray(items) || items.length === 0) return uit;

  const vraag = opties.roep || roepGeminiWire;
  const batches = maakBatches(items);
  let gestopt = false;

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    if (gestopt || i >= Math.max(0, cap)) break;
    let antwoord;
    try {
      antwoord = await vraag(bouwClaimPrompt(batch), apiKey, MAX_UITVOER_TOKENS, { klasse: "licht" });
    } catch (fout) {
      uit.verzoeken += fout.verzoeken || 0;
      for (const item of batch) uit.set(item.id, { fout: fout.message, status: fout.status });
      if (fout.status === 429) {
        uit.quotum = true;
        uit.quotumTekst = fout.message;
      }
      gestopt = true; // geen nieuwe verzoeken meer in deze run: de rest wacht tot de volgende
      continue;
    }
    uit.verzoeken += antwoord.verzoeken || 0;

    const perNr = new Map();
    for (const r of lijstUitAntwoord(antwoord.data, batch.length)) {
      const nr = Number(r && r.nr);
      if (Number.isInteger(nr) && !perNr.has(nr)) perNr.set(nr, r);
    }
    batch.forEach((item, j) => {
      const r = perNr.get(j + 1);
      if (!r) uit.set(item.id, { fout: "ontbreekt in het antwoord" });
      else uit.set(item.id, { oordeel: r.oordeel, soort: r.soort, zin: r.zin, reden: r.reden, model: antwoord.model || null });
    });
  }

  for (const item of items) {
    if (!uit.has(item.id)) uit.set(item.id, { fout: gestopt ? "overgeslagen (eerder verzoek mislukt)" : `overgeslagen (cap ${cap} verzoeken)` });
  }
  return uit;
}

module.exports = { beoordeelAgendaClaims, bouwClaimPrompt, maakBatches, MAX_PER_VERZOEK, CLAIM_PROMPT_VERSIE };
