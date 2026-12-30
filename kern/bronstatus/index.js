// bronstatus/index.js
//
// De signaleringsdienst voor bronnen: doen ze het nog? nh-anp.js roept bouwBronstatus() aan
// aan het eind van elke run en schrijft het resultaat naar data/<gemeente>/bronstatus.json.
// De website (tab "Bronstatus") en melding.js (samenvatting en GitHub-issues) lezen dat bestand.
//
// Er wordt hier niets opgehaald: de scrape zelf is de test. Dit bestand beoordeelt alleen
// wat nh-anp.js al weet. De tellers blijven in status.json staan; dit bestand is de
// uitleg erbij (status, reden, voorbeeld, wat je ermee kunt).

const { beoordeelBron } = require("./beoordeel");
const { duiding, classificeer } = require("./classificeer");
const { voorbeeldUitRecords, korteFout } = require("./voorbeeld");
const bronritme = require("../basis/bronritme");

// Bronnen waar automatisch herstellen (opnieuw ontdekken) niets kan doen: de eigen scrapers
// staan in gemeenten.EIGEN_SCRAPER_TYPES, dit zijn de gewone brontypes die niet herstelbaar zijn.
const NIET_HERSTELBAAR = new Set(["ibabs"]);

function standaardKan(bron) {
  let eigen = false;
  try {
    eigen = require("../basis/gemeenten").EIGEN_SCRAPER_TYPES.has(bron.type);
  } catch {
    // zonder bronbestanden geen oordeel: voorzichtig, dus niets toestaan
    return { herstellen: false, verwijderen: false, uitleg: "onbekend" };
  }
  let verwijderen = false;
  let uitleg = null;
  try {
    const b = require("../gereedschap/bron-verwijderbaar").beoordeel(bron.id);
    verwijderen = b.gevonden && !b.reden;
    if (!verwijderen) uitleg = b.reden;
  } catch (fout) {
    uitleg = `niet te beoordelen: ${fout.message}`;
  }
  const herstellen = !eigen && !NIET_HERSTELBAAR.has(bron.type);
  return { herstellen, verwijderen, ...(uitleg ? { uitleg } : {}) };
}

// Het ritme zoals het in de bronstatus komt. niveau: "actief", "rustig", "extreem-rustig", of "vast" voor
// agendabronnen en bronnen met nooitVertragen (die verschuiven niet).
function ritmeVoor(bron, tellers) {
  const vast = bronritme.vastRitme(bron);
  if (vast) return { niveau: "vast", reden: vast };
  const r = tellers.ritme;
  return {
    niveau: bronritme.effectiefNiveau(bron, r),
    snelheidPerDag: r && typeof r.snelheid === "number" ? r.snelheid : null,
    nieuwLaatste2Dagen: r ? r.nieuw48u || 0 : 0,
    laatsteNieuw: (r && r.laatsteNieuw) || null,
    sindsNiveau: (r && r.sindsNiveau) || null,
  };
}

// bronnen: lijst bronnen uit de bronbestanden ({ id, naam, type, soort, url, rustig }).
// status: wat nh-anp.js bijhoudt ({ bronnen: { [id]: tellers } }).
// vorige: het vorige bronstatus.json (of null), om te weten sinds wanneer een status geldt.
// records: de definitieve berichten, als terugval voor het voorbeeld.
function bouwBronstatus({ bronnen, status, vorige, records, nu, kan = standaardKan }) {
  const tijdstip = (nu || new Date()).toISOString();
  const uit = {};
  const teller = { totaal: 0, gezond: 0, letOp: 0, stuk: 0, onbekend: 0 };
  for (const bron of bronnen || []) {
    const tellers = status && status.bronnen && status.bronnen[bron.id];
    if (!tellers) continue; // nog nooit opgehaald (bijvoorbeeld landelijke bronnen)
    const { status: oordeel, reden } = beoordeelBron({ tellers, bron, nu: nu || new Date() });
    const vorig = vorige && vorige.bronnen && vorige.bronnen[bron.id];
    const zelfdeMelding = vorig && vorig.status === oordeel &&
      (vorig.reden?.categorie || null) === (reden?.categorie || null);
    const sinds = zelfdeMelding && vorig.sinds ? vorig.sinds : tijdstip;
    const mag = oordeel === "gezond" || oordeel === "onbekend" ? null : kan(bron);
    const diagnose = tellers.diagnostiek && typeof tellers.diagnostiek === "object" ? tellers.diagnostiek : {};
    const laatsteFout = tellers.laatsteFout && typeof tellers.laatsteFout === "object" ? tellers.laatsteFout : null;
    const diagnostiek = {
      ...diagnose,
      ...(Array.isArray(diagnose.meldingen) ? { meldingen: diagnose.meldingen.slice(0, 3).map((m) => korteFout(m)) } : {}),
      ...(laatsteFout ? {
        laatsteFout: {
          tijd: laatsteFout.tijd || null,
          bericht: korteFout(laatsteFout.bericht),
          categorie: classificeer(laatsteFout.bericht).categorie,
          duurSec: Number.isFinite(laatsteFout.duurSec) ? laatsteFout.duurSec : null,
          actueel: (Number(tellers.opeenvolgendFout) || 0) > 0,
        },
      } : {}),
    };
    uit[bron.id] = {
      id: bron.id,
      naam: bron.naam || bron.id,
      type: bron.type || null,
      soort: bron.soort || "nieuws",
      url: bron.url || null,
      status: oordeel,
      sinds,
      reden: reden && { ...reden, ...duiding(reden, { kan: mag, status: oordeel }) },
      laatsteScrape: tellers.laatsteScrape || null,
      laatsteSucces: tellers.laatsteSucces || (vorig && vorig.laatsteSucces) || null,
      gevonden: tellers.gevonden || 0,
      opeenvolgendLeeg: tellers.opeenvolgendLeeg || 0,
      opeenvolgendFout: tellers.opeenvolgendFout || 0,
      ...(Object.keys(diagnostiek).length ? { diagnostiek } : {}),
      // Alleen bij bronnen die hun lijst melden: kon de scraper de lijst lezen, los van of er nieuws was?
      ...(tellers.meldtLijst === true
        ? {
            meldtLijst: true,
            gezien: tellers.gezien || 0,
            laatsteLijstGelezen: tellers.laatsteLijstGelezen || null,
            opeenvolgendZonderLijst: tellers.opeenvolgendZonderLijst || 0,
          }
        : {}),
      laatsteBericht: tellers.laatsteBericht || voorbeeldUitRecords(records, bron.id) || null,
      // Hoe vaak de bron aan de beurt komt (basis/bronritme.js): het niveau dat nu geldt en waarom.
      ritme: ritmeVoor(bron, tellers),
      kan: mag,
    };
    teller.totaal += 1;
    const sleutel = oordeel === "letop" ? "letOp" : oordeel;
    teller[sleutel] += 1;
  }
  // Alleen gelijke meldingen uit dezelfde run en gemeente vergelijken.
  // Een gedeeld tijdstip bewijst geen gedeelde oorzaak.
  const groepen = new Map();
  for (const b of Object.values(uit)) {
    const run = b.diagnostiek?.actionsRunUrl;
    if (!run || !b.url || b.reden?.categorie !== "wachtpagina") continue;
    let host;
    try { host = new URL(b.url).hostname; } catch { continue; }
    if (!host) continue;
    if (!groepen.has(run)) groepen.set(run, { hosts: new Set(), bronnen: [] });
    const groep = groepen.get(run);
    groep.hosts.add(host);
    groep.bronnen.push(b);
  }
  for (const { hosts, bronnen } of groepen.values()) {
    if (hosts.size < 2) continue;
    for (const b of bronnen) {
      b.diagnostiek.hostsMetWachtpagina = hosts.size;
      b.reden.tekst += " In dezelfde run ontvingen we op " + hosts.size + " verschillende hosts een wachtpagina.";
    }
  }
  return { gegenereerdOp: tijdstip, samenvatting: teller, bronnen: uit };
}

module.exports = { bouwBronstatus, standaardKan, NIET_HERSTELBAAR };
