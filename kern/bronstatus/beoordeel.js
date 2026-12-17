// beoordeel.js
//
// Hoe gezond is een bron? Eén bron op basis van de tellers die nh-anp.js al bijhoudt
// (status.json). Een enkele storing telt niet: de status springt pas na meerdere
// scrapes achter elkaar, anders raak je gewend aan meldingen die vanzelf weer weggaan.
//
// Let op: een bron die steeds niets oplevert wordt minder vaak opgehaald (zie bronInterval in
// nh-anp.js). "3 keer achter elkaar" kan dus dagen duren. Aanpassen kan hieronder.
//
// Twee manieren om te oordelen:
//  - Bronnen die hun lijst melden (tellers.meldtLijst, zie basis/leesverslag.js): "geen nieuws" is
//    gezond zolang de scraper rijen in de lijst blijft zien. Stuk wordt het pas bij fouten, of als
//    de lijst zelf niet meer te lezen is (geen enkele rij).
//  - Alle andere bronnen: het aantal lege scrapes achter elkaar, met drempels per niveau van het ritme (actief,
//    rustig, extreem rustig; zie basis/bronritme.js).

const { classificeer, CATEGORIEEN } = require("./classificeer");
const { korteFout } = require("./voorbeeld");

const FOUT_STUK = 3; // aantal fouten achter elkaar vanaf waar een bron "stuk" heet
const LEEG = {
  normaal: { letOp: 3, stuk: 10 }, // aantal lege scrapes achter elkaar
  rustig: { letOp: 14, stuk: 30 }, // rustige bronnen en agenda's publiceren nu eenmaal weinig
  extreem: { letOp: 30, stuk: 60 }, // extreem rustige bronnen (1x per dag, minder dan ~1 bericht per 10 dagen)
};
// Bronnen die hun lijst melden (basis/leesverslag.js): daar gaat het niet om nieuws maar om de vraag
// of de scraper de lijst nog kan lezen. Een lijst zonder één rij is nooit "rustig": de pagina of het
// rapport is veranderd, of de scraper kwam er niet meer bij. Daarom één drempel, ook voor rustige bronnen.
const LIJST = { letOp: 3, stuk: 10 }; // aantal scrapes achter elkaar zonder één gelezen rij

// Geeft { status, reden }. status: "gezond", "letop", "stuk" of "onbekend".
// reden is null bij een gezonde bron, anders { categorie, tekst, tijdelijk, nu?, hint? }.
function beoordeelBron({ tellers, bron }) {
  if (!tellers || !tellers.laatsteScrape) return { status: "onbekend", reden: null };
  // Het niveau komt uit het dynamische ritme (basis/bronritme.js): wat een bron de laatste tijd echt plaatst.
  // Het oude vlaggetje bron.rustig telt alleen nog mee zolang er geen ritme is (de eerste week van een bron
  // staat niet op rustig: die draait gewoon actief).
  const niveau = tellers.ritme && tellers.ritme.niveau;
  const agenda = Boolean(bron && bron.soort === "agenda");
  const drempel = niveau === "extreem-rustig" ? LEEG.extreem : niveau === "rustig" || agenda || (!niveau && bron && bron.rustig) ? LEEG.rustig : LEEG.normaal;
  const fouten = Number(tellers.opeenvolgendFout) || 0;
  const leeg = Number(tellers.opeenvolgendLeeg) || 0;
  const laatsteFout = tellers.laatsteFout || null;

  if (fouten > 0 && laatsteFout) {
    const c = classificeer(laatsteFout.bericht);
    return {
      status: fouten >= FOUT_STUK ? "stuk" : "letop",
      reden: { ...c, nu: korteFout(laatsteFout.bericht), aantal: fouten },
    };
  }
  // Bron die zijn lijst meldt: "geen nieuws" is hier gewoon gezond. Alleen een lijst zonder rijen niet.
  if (tellers.meldtLijst === true) {
    const zonderLijst = Number(tellers.opeenvolgendZonderLijst) || 0;
    if (zonderLijst < LIJST.letOp) return { status: "gezond", reden: null };
    const c = CATEGORIEEN["lijst-leeg"];
    const hint = laatsteFout ? classificeer(laatsteFout.bericht) : null;
    return {
      status: zonderLijst >= LIJST.stuk ? "stuk" : "letop",
      reden: {
        categorie: "lijst-leeg",
        tekst: c.tekst,
        tijdelijk: c.tijdelijk,
        aantal: zonderLijst,
        ...(tellers.laatsteLijstGelezen ? { laatsteLijstGelezen: tellers.laatsteLijstGelezen } : {}),
        ...(hint && hint.categorie !== "onbekend" ? { hint: { categorie: hint.categorie, tekst: hint.tekst, bericht: korteFout(laatsteFout.bericht), tijd: laatsteFout.tijd || null } } : {}),
      },
    };
  }
  if (leeg >= drempel.letOp) {
    const c = classificeer(null);
    // De foutmelding van een eerdere keer (die blijft in de status staan) is vaak de aanwijzing.
    const hint = laatsteFout ? classificeer(laatsteFout.bericht) : null;
    return {
      status: leeg >= drempel.stuk ? "stuk" : "letop",
      reden: {
        ...c,
        // Met een bekende foutmelding is "de site antwoordde maar niets gevonden" niet het hele verhaal.
        ...(hint && hint.categorie !== "onbekend" ? { tekst: `Levert al een tijd niets op. De laatst bekende foutmelding: ${hint.tekst.charAt(0).toLowerCase()}${hint.tekst.slice(1)}` } : {}),
        aantal: leeg,
        ...(hint ? { hint: { categorie: hint.categorie, tekst: hint.tekst, bericht: korteFout(laatsteFout.bericht), tijd: laatsteFout.tijd || null } } : {}),
      },
    };
  }
  return { status: "gezond", reden: null };
}

module.exports = { beoordeelBron, FOUT_STUK, LEEG, LIJST };
