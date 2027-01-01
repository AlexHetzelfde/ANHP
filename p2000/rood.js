// p2000/rood.js: de formule. Uitkomst per incident: "rood", "tonen" of "verbergen".
// Aanpassen? Alleen de lijsten en regels hieronder.
"use strict";

const INSTELLING = {
  roodUren: 4,            // zo lang na de laatste melding blijft iets rood
  ambulancesVoorRood: 3,
  ambulanceMinuten: 15,   // één venster vanaf de eerste spoedrit, geen keten van losse ritten
};

// Zulke meldingen tellen niet mee als gebeurtenis en ook niet als "extra dienst".
const ROUTINE = /\boms\b|automatisch brandalarm|brandmeldinstallatie|nacontrole|liftopsluiting|tilassist|ass\.? ?ambu|dienstverlening|afhijs|dier (in|op|te) |meting/i;
const REANIMATIE = /reanimatie|hartstilstand|\(aed\)/i;
// Echte brand: "BR" of een woord dat op brand eindigt (woningbrand). Niet brandweer of een straat als Brandarisstraat.
const ECHTE_BRAND = /\bbr\b|brand\b/i;
const ZIEKENHUIS = /\bseh\b|ziekenhuis|medisch centrum|\bumc\b/i;

const ALTIJD_ROOD = [
  [/\bgrip ?[1-5]\b/i, "GRIP"],
  [/\(\s*(zeer )?(grote|groot|gr\.?) ?(br|brand)\b|^(zeer )?grote (\S*brand)/im, "grote brand"],
  [/\b(zware|zwaar) ?t?hv\b/i, "zware hulpverlening"],
  [/\bvos ?([1-7]|groot|klein)\b|\blvo\b(?! voorzorg)/i, "vliegtuigalarm"],
  [/explosie|ontploffing|instorting/i, "explosie of instorting"],
  [/schietpartij|schietincident|steekpartij|steekincident/i, "geweld"],
];

const MIDDEL = /\(\s*middel ?(br|brand)\b|middelbrand/i;
const BEBOUWING = /woning|gebouw|bijgebouw|industrie|bedrijf|school|zorg|ziekenhuis|winkel|horeca|bijeenkomst|agrarisch|stal\b|schip/i;

function diensten(meldingen) {
  return new Set(meldingen.map((m) => m.dienst).filter((d) => d !== "overig"));
}

function geplandVervoer(m) {
  return m.dienst === "ambulance" && (/^\s*B[12]\b/i.test(m.omschrijving) || /besteld (?:ambulance)?vervoer/i.test(m.titel));
}

// De voertuignummers staan na A0/A1/A2 en eventuele (DIA)-codes.
// Een ritnummer, postcode of herhaalde oproep is geen extra voertuig.
function spoedVoertuigen(m) {
  const match = /^\s*A[012]\s+(?:\([^)]*\)\s+)*((?:\d{2}-?\d{3}\b\s*)+)/i.exec(m.omschrijving);
  return match ? match[1].trim().split(/\s+/).map(n => n.replace("-", "")) : [];
}

function ambulanceInzet(meldingen) {
  const ritten = meldingen.filter(m => m.dienst === "ambulance" && m.straat && !ZIEKENHUIS.test(m.omschrijving)
    && /^\s*A[012]\b/i.test(m.omschrijving) && Number.isFinite(Date.parse(m.tijd)));
  let aantal = 0;
  for (const begin of ritten) {
    const voertuigen = new Set();
    for (const rit of ritten) {
      const ms = Date.parse(rit.tijd) - Date.parse(begin.tijd);
      if (ms < 0 || ms > INSTELLING.ambulanceMinuten * 60000) continue;
      if (begin.incidentId || rit.incidentId) {
        if (begin.incidentId !== rit.incidentId) continue;
      } else if (!begin.plaats || begin.plaats !== rit.plaats || begin.straat !== rit.straat) continue;
      for (const id of spoedVoertuigen(rit)) voertuigen.add(id);
    }
    aantal = Math.max(aantal, voertuigen.size);
  }
  return { aantal, ritten: ritten.length };
}

/** @param {Array} meldingen alle berichten van een incident (VWS-ritten zijn er al uit) */
function beoordeel(meldingen) {
  meldingen = meldingen.filter(m => !geplandVervoer(m));
  if (!meldingen.length) return { niveau: "verbergen", reden: "besteld vervoer" };
  const tekstVan = (lijst) => lijst.map((m) => `${m.titel}\n${m.omschrijving}`).join("\n");
  const alles = tekstVan(meldingen);
  const echt = meldingen.filter((m) => !ROUTINE.test(m.omschrijving));
  const tekst = tekstVan(echt);
  const d = diensten(echt);
  const heli = d.has("trauma") || /traumaheli|\bmmt\b|lifeliner/i.test(alles);
  const hulp = [...d].filter((x) => x !== "trauma");
  const prio1 = meldingen.some((m) => m.prio === 1);
  const reanimatie = REANIMATIE.test(alles);
  const uit = (niveau, reden) => ({ niveau, reden });

  // 1. Altijd rood
  if (meldingen.some((m) => m.grip > 0)) return uit("rood", "GRIP");
  for (const [regex, reden] of ALTIJD_ROOD) if (regex.test(tekst)) return uit("rood", reden);
  if (meldingen.some((m) => m.groot && m.prio === 1 && !/grote|groot/i.test(m.locatie))) return uit("rood", "groot incident volgens dashboard");

  const inzet = ambulanceInzet(echt);
  if (inzet.aantal >= INSTELLING.ambulancesVoorRood && !reanimatie) {
    return uit("rood", `${inzet.aantal} verschillende spoedambulances binnen ${INSTELLING.ambulanceMinuten} minuten`);
  }

  // 2. Gebeurtenissen
  const samen = hulp.length >= 2;
  // Een reanimatie is een privé medisch noodgeval: ook met traumahelikopter geen rood.
  const zwaar = heli && samen && !reanimatie ? "met traumahelikopter" : hulp.length >= 3 && !reanimatie ? "drie hulpdiensten" : null;

  if (/beknelling|bekneld/i.test(tekst)) return uit("rood", "beknelling");
  if (/(persoon|voertuig|auto) te water|waterongeval|drenkeling/i.test(tekst)) return uit(prio1 ? "rood" : "tonen", "te water");
  // "brandweer" is geen brand: anders wordt elke melding met de brandweer in de titel als brand beoordeeld.
  if (/\bbr\b|brand(?!weer)/i.test(tekst) && (!reanimatie || ECHTE_BRAND.test(tekst))) {
    if (heli && ECHTE_BRAND.test(tekst)) return uit("rood", "brand met traumahelikopter");
    if (zwaar) return uit("rood", `brand ${zwaar}`);
    if (MIDDEL.test(tekst) && BEBOUWING.test(tekst)) return uit("rood", "middelbrand in bebouwing");
    return uit("tonen", "brand");
  }
  if (/ongeval|ongeluk|aanrijding|botsing/i.test(tekst)) {
    if (heli || zwaar) return uit("rood", `ongeval ${zwaar || "met traumahelikopter"}`);
    return uit("tonen", "ongeval");
  }
  if (/gaslek|gaslucht|gev\.? ?stof|gevaarlijke stof|koolmonoxide/i.test(tekst)) return uit(samen ? "rood" : "tonen", "gas of gevaarlijke stof");
  if (/overval|achtervolging|vermist|zoekactie/i.test(tekst)) return uit(zwaar ? "rood" : "tonen", "politiemelding");

  // 3. Geen herkende gebeurtenis
  if (zwaar) return uit("rood", zwaar);
  if (reanimatie) return uit("verbergen", "reanimatie (medisch, geen nieuws)");
  if (heli) return uit("tonen", "traumahelikopter");
  if (samen) return uit("tonen", "meerdere hulpdiensten");
  if (inzet.ritten >= INSTELLING.ambulancesVoorRood) {
    return uit("tonen", `${inzet.ritten} spoedmeldingen, maximaal ${inzet.aantal} voertuigen bevestigd binnen ${INSTELLING.ambulanceMinuten} minuten`);
  }
  return uit("verbergen", "losse of routinemelding");
}

module.exports = { geplandVervoer, beoordeel, diensten, INSTELLING };
