// p2000/rood.js: de formule. Uitkomst per incident: "rood", "tonen" of "verbergen".
// Aanpassen? Alleen de lijsten en regels hieronder.
"use strict";

const INSTELLING = {
  roodUren: 4,            // zo lang na de laatste melding blijft iets rood
  ambulancesVoorRood: 3,  // zoveel ambulances op dezelfde straat = mogelijk meerdere slachtoffers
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

/** @param {Array} meldingen alle berichten van een incident (VWS-ritten zijn er al uit) */
function beoordeel(meldingen) {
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

  const ambulances = new Set(
    meldingen.filter((m) => m.dienst === "ambulance" && m.straat && !ZIEKENHUIS.test(m.omschrijving)).map((m) => m.omschrijving)
  ).size;
  if (ambulances >= INSTELLING.ambulancesVoorRood && !reanimatie) return uit("rood", `${ambulances} ambulances op dezelfde plek`);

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
  return uit("verbergen", "losse of routinemelding");
}

module.exports = { beoordeel, diensten, INSTELLING };
