// voeg-bron-toe.js
//
// Voegt een of meer nieuwe bronnen toe aan de bronbestanden, en bewijst eerst voor elke bron dat hij
// werkt. Wordt gestart door de workflow "Bron toevoegen": vanuit het invulformulier (een GitHub-issue,
// ook via de popup op de website) of met de hand vanuit de Actions-tab voor één url.
//
// Hoe een rij bronnen wordt verwerkt:
//  - Eén bron per keer. Elke bron heeft een eigen bestand, maar na elke bron wordt het menubestand gemeenten.json
//    opnieuw gebouwd en worden alle bronnen samen gevalideerd, dus gelijktijdig verwerken geeft een wedstrijd.
//  - Eerst de feed-urls (die kosten geen AI-verzoek), daarna de gewone pagina's.
//  - Een regel mag een voorbeeldartikel hebben (7e veld): één artikel of kalenderitem van dezelfde site.
//    Daaruit leidt detail-selector.js af waar de tekst van een bericht staat (detailSelector). Die selector
//    wordt eerst bewezen op andere berichten van de bron; lukt dat niet, dan wordt er niets geschreven.
//    Kost geen AI-verzoek. Staat de bron er al en werkt hij, dan wordt alleen de detailSelector bijgewerkt.
//  - Elke bron heeft een eigen uitkomst: toegevoegd, vervangen, bijgewerkt, bestond al, twijfel, mislukt, ongeldig
//    of uitgesteld. Eén kapotte url stopt de rest niet.
//  - Zegt Gemini "HTTP 429" (quotum op), dan worden de nog niet verwerkte pagina's uitgesteld in plaats
//    van mislukt. Meer dan MAX_BRONNEN_PER_RUN (standaard 10) urls in één run: de rest wordt uitgesteld.
//  - Tussen twee pagina's die AI gebruikten wacht het script PAUZE_MS (standaard 3 seconden).
//
// Waar een nieuwe bron terechtkomt:
//  - Precies één gemeente gekozen en die heeft een eigen map (gemeenten/<id>/gemeente.json):
//    in gemeenten/<id>/bronnen/ van die gemeente (een bestand per bron, met lijst nieuws of agenda).
//  - Anders (meerdere gemeenten, "hele regio", een gemeente zonder eigen map, of geen gemeente
//    herkend): in gemeenten/_regio/. Die map haalt elke run mee, dus de bron wordt altijd opgehaald.
//  - De koppeling aan de gemeente(n) komt in het bronbestand zelf (veld dekking), zodat de website de berichten bij
//    de juiste gemeente toont. De instellingen (rubriek, herkomst, ...) komen in het veld profiel van
//    hetzelfde bestand.
//
// Gebruik (de workflow regelt dit via omgevingsvariabelen):
//   ISSUE_BODY       de tekst van het ingevulde formulier (zie bron-formulier.js)
//   BRONNEN_REGELS   regels in het formaat van bronnen-invoer.js, met GEMEENTEN, RUBRIEK, HERKOMST, SOORT
//                    als standaard
//   BRON_URL, BRON_ID, BRON_VOORBEELD  een enkele bron (de handmatige workflow)
//   node voeg-bron-toe.js <url> [bron-id] [categorie] [soort]   (oude manier, nog steeds mogelijk)
//   Verder: GEMEENTEN, RUBRIEK, HERKOMST, SOORT, AGENDA_FILTER, VERVANG, ACCEPTEER_TWIJFEL,
//   RESULTAAT_BESTAND (hier komt de uitkomst als tekst voor de reactie onder het issue),
//   GEMINI_API_KEY. De modellen staan in config/ai-modellen.json (de ontdekking mag alleen de lichte klasse).

"use strict";

const fs = require("fs");
const gemeenten = require("../basis/gemeenten");
const rubrieken = require("../basis/rubrieken");
const { schrijfBron, zetDetailSelector } = require("./bronnen-schrijver");
const { leesRegels, maakId } = require("./bronnen-invoer");
const { leesIssue } = require("./bron-formulier");
const { stelDekkingVoor } = require("./dekking");
const detailSelector = require("./detail-selector");
const { herkenPlatform } = require("./platform-herkenning");
const { normaliseerUrl, registreerbaarDomein } = require("./bron-poort");

const GELDIGE_HERKOMSTEN = ["signaal", "officieel", "organisatie"];
const GELDIGE_AGENDAFILTERS = ["alles", "eerste-of-jubileum"];
// Een nieuwe agendabron krijgt het jubileum/debuut-filter, tenzij de aanvrager het overslaat (formuliervakje of
// agenda_filter = alles in de handmatige workflow). Een bestaande bron houdt zijn eigen instelling.
const STANDAARD_AGENDAFILTER = "eerste-of-jubileum";
const STATUS_ICOON = { toegevoegd: "✓", vervangen: "✓", bijgewerkt: "✓", bestond: "–", twijfel: "⚠️", mislukt: "✗", ongeldig: "✗", uitgesteld: "⏸" };
const GESLAAGD = new Set(["toegevoegd", "vervangen", "bijgewerkt"]);

const wacht = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Bewaar de pagina waarop Bron toevoegen de berichten heeft herkend als de gekozen scraper een ander adres gebruikt
// (bijvoorbeeld een WordPress REST API of RSS-feed). Bron herstellen kan dan later opnieuw tegen dezelfde
// overzichtspagina controleren, in plaats van de homepage als onjuiste referentie te gebruiken.
function bewaarOntdekUrl(bron, opgegevenUrl) {
  if (!bron || !bron.url || !opgegevenUrl) return bron;
  try {
    const scraperUrl = new URL(bron.url);
    const ontdekUrl = new URL(opgegevenUrl);
    if (!["http:", "https:"].includes(scraperUrl.protocol) || !["http:", "https:"].includes(ontdekUrl.protocol)) return bron;
    const scraperDomein = registreerbaarDomein(scraperUrl.toString());
    const ontdekDomein = registreerbaarDomein(ontdekUrl.toString());
    if (!scraperDomein || scraperDomein !== ontdekDomein) return bron;
    if (normaliseerUrl(scraperUrl.toString()) === normaliseerUrl(ontdekUrl.toString())) return bron;
    return { ...bron, ontdekUrl: ontdekUrl.toString() };
  } catch {
    return bron;
  }
}

// De echte functies voor het ophalen en bewijzen van een bron. De tests geven eigen exemplaren mee.
function echteDeps() {
  const ontdekking = require("./bron-ontdekking");
  const poort = require("./bron-poort");
  return {
    ontdekBron: ontdekking.ontdekBron,
    maakRapport: ontdekking.maakRapport,
    isDirecteFeed: ontdekking.isDirecteFeed,
    GEMINI_VERPLICHT_MELDING: ontdekking.GEMINI_VERPLICHT_MELDING,
    testBron: poort.testBron,
    voorbeeldRegels: poort.voorbeeldRegels,
    normaliseerUrl: poort.normaliseerUrl,
    telBinnenVenster: poort.telBinnenVenster,
    beschrijfRitme: poort.beschrijfRitme,
    beoordeelAgendaRelevantie: require("../verwerking/agenda-regels").beoordeelAgendaRelevantie,
    haalHtml: (url) => require("../basis/hulpmiddelen").haalOp(url, 2, { stil: true, timeoutMs: 20_000 }),
    leidAfUitVoorbeeld: detailSelector.leidAfUitVoorbeeld,
    leidAfUitMeerdere: detailSelector.leidAfUitMeerdere,
    soortVoorbeeld: detailSelector.soortVoorbeeld,
    bewijsOpAndereBerichten: detailSelector.bewijsOpAndereBerichten,
    zetDetailSelector,
  };
}

// Bepaalt de NH-ANP-instellingen van de bron: wat je opgeeft, anders wat er al is, anders de veilige
// standaard (rubriek Zonder tag, herkomst onbekend, alleen kop en link).
function bepaalNhanpProfiel({ id, rubriek, herkomst, agendaFilter, soort, geenHerschrijf = false }) {
  const huidig = rubrieken.isBekendeBron(id) ? rubrieken.profielVoor(id) : null;
  const kies = (waarde, bestaandeWaarde, standaard) =>
    waarde && waarde !== "behouden" ? waarde : bestaandeWaarde !== undefined && bestaandeWaarde !== null ? bestaandeWaarde : standaard;

  const gekozenRubriek = kies(rubriek, huidig && huidig.rubriek, "ALG");
  const gekozenHerkomst = kies(herkomst, huidig && huidig.herkomst, "onbekend");
  const standaardFilter = gekozenRubriek === "GEM" && gekozenHerkomst === "officieel" ? "alles" : STANDAARD_AGENDAFILTER;
  const gekozenFilter = soort === "agenda" ? kies(agendaFilter, huidig && huidig.agendaFilter, standaardFilter) : undefined;
  const mag = gekozenHerkomst === "officieel" || gekozenHerkomst === "organisatie";
  // Een bron zonder bruikbare tekst ("alleen kop en link") mag niet door de AI worden herschreven: er is niets om te herschrijven.
  const herschrijf = geenHerschrijf ? false : huidig && huidig.herkomst === gekozenHerkomst ? huidig.herschrijf === true && mag : mag;
  const prio =
    huidig && huidig.herkomst === gekozenHerkomst && Number.isInteger(huidig.prio) ? huidig.prio : gekozenHerkomst === "organisatie" ? 4 : 3;
  return { rubriek: gekozenRubriek, herkomst: gekozenHerkomst, herschrijf, prio, ...(gekozenFilter ? { agendaFilter: gekozenFilter } : {}) };
}

// In welke map komt een nieuwe bron? Zie de uitleg bovenin.
function kiesMap(dekking) {
  return Array.isArray(dekking) && dekking.length === 1 && gemeenten.heeftEigenMap(dekking[0]) ? dekking[0] : gemeenten.REGIO;
}

const naamVan = (menu, id) => (menu.find((g) => g.id === id) || { naam: id }).naam;
const dekkingTekst = (menu, dekking) => (dekking === "*" ? "alle gemeenten" : dekking.map((id) => naamVan(menu, id)).join(", "));

// Verwerkt één regel. Geeft altijd een uitkomst terug, gooit nooit.
async function verwerkUrl(regel, ctx) {
  const uit = { nr: regel.nr, url: regel.url, id: regel.id || null, status: "mislukt", reden: "", info: [], waarschuwingen: [], voorbeelden: "", rapport: "" };
  try {
    await verwerk(regel, ctx, uit);
  } catch (fout) {
    uit.status = "mislukt";
    uit.reden = `Onverwachte fout: ${fout.message}`;
  }
  return uit;
}

async function verwerk(regel, basisCtx, uit) {
  // Opties op de regel zelf (kolom 9) komen bovenop de vinkjes van het formulier, alleen voor deze bron.
  const opties = regel.opties || [];
  const instellingen = {
    ...basisCtx.instellingen,
    ...(opties.includes("vervang") ? { vervang: true } : {}),
    ...(opties.includes("twijfel") ? { accepteerTwijfel: true } : {}),
    ...(opties.includes("alles") ? { agendaFilter: "alles" } : {}),
  };
  const ctx = { ...basisCtx, instellingen };
  const { deps, log, menu } = ctx;
  const alle = gemeenten.alleBronnen();

  // Welk id? Een zelfgekozen id, anders het id van de bron met dezelfde url, anders een nieuw id uit de domeinnaam.
  const metUrl = alle.find((x) => x.bron.url && deps.normaliseerUrl(x.bron.url) === deps.normaliseerUrl(regel.url));
  const id = regel.id || (metUrl ? metUrl.bron.id : maakId(regel.url, new Set(alle.map((x) => x.bron.id))));
  uit.id = id;
  if (metUrl && metUrl.bron.id !== id) {
    uit.status = "bestond";
    uit.reden = `Deze url staat al in de bronbestanden bij de bron "${metUrl.bron.id}". Gebruik dat id met "vervangen" aan om hem te vervangen.`;
    return;
  }
  const bestaand = (alle.find((x) => x.bron.id === id) || {}).bron || null;
  const voorbeeld = regel.voorbeeld || null;

  const rubriek = regel.rubriek || instellingen.rubriek || null;
  const herkomst = regel.herkomst || instellingen.herkomst || "behouden";
  const soort = regel.soort || instellingen.soort || "auto";
  // Een signaleringsbron is geen andere SCRAPER maar een ander DOEL: de bron wordt als nieuwsbron ontdekt en bewezen,
  // en daarna als signalering opgeslagen (lijst "signalering", alleenAgenda, herkomst signaal).
  const signalering = soort === "signalering" || bestaand?.alleenAgenda === true;
  const codes = rubrieken.RUBRIEKEN.map((r) => r.code);
  if (!bestaand && (!rubriek || rubriek === "behouden")) {
    uit.status = "ongeldig";
    uit.reden = `Kies een onderwerp voor een nieuwe bron (${codes.join(", ")}), in de keuzelijst of op de regel: url | gemeenten | WON.`;
    return;
  }
  if (rubriek && rubriek !== "behouden" && !codes.includes(rubriek)) {
    uit.status = "ongeldig";
    uit.reden = `Onderwerp "${rubriek}" bestaat niet. Kies uit: ${codes.join(", ")}.`;
    return;
  }
  if (bestaand && gemeenten.EIGEN_SCRAPER_TYPES.has(bestaand.type)) {
    uit.status = "ongeldig";
    uit.reden = `De bron "${id}" heeft een eigen scraper en kan hier niet worden vervangen.`;
    return;
  }

  const browserProbleem = require("./browsers").uitstel(bestaand);
  if (browserProbleem) {
    uit.status = "uitgesteld";
    uit.reden = browserProbleem;
    return;
  }
  if (bestaand) {
    log.log(`Er bestaat al een bron met id "${id}" (${bestaand.type}, ${bestaand.url}). Controleren...`);
    const oordeel = await deps.testBron(bestaand, { siteUrl: bestaand.url });
    // Een onbevestigde bron (toegevoegd toen de site zich niet liet lezen) is nooit bewezen: die wordt bij elke nieuwe
    // aanvraag opnieuw uitgezocht, ook zonder "vervangen".
    const vervang = instellingen.vervang === true || bestaand.onbevestigd === true;
    if (((oordeel.uitgesteld || oordeel.verbinding) && !instellingen.vervang) ||
        (!vervang && oordeel.infra && oordeel.codes?.includes("artikelcontrole-onvolledig"))) {
      uit.status = "uitgesteld";
      uit.reden = "Bestaande bron behouden. " + oordeel.redenen.join(" ");
      return;
    }
    if (oordeel.rssKlok && oordeel.rssKlok !== bestaand.rssKlok) {
      uit.waarschuwingen.push("Afwijkende RSS-klok bevestigd. Gebruik Bron herstellen om deze broninstelling bij te werken.");
    }
    if (oordeel.geslaagd && !vervang && voorbeeld) {
      await werkDetailSelectorBij({ regel, voorbeeld, id, bestaand, oordeel, ctx, uit });
      return;
    }
    if (oordeel.geslaagd && !vervang) {
      uit.status = "bestond";
      uit.reden = `De bestaande bron "${id}" werkt nog (${oordeel.aantal} bericht(en)). Zet "vervangen" aan om hem toch te vervangen.`;
      return;
    }
    uit.info.push(
      bestaand.onbevestigd === true
        ? "De bestaande bron was onbevestigd (de site liet zich bij het toevoegen niet lezen) en wordt nu opnieuw uitgezocht en bewezen."
        : oordeel.geslaagd
          ? "De bestaande bron werkte. Op verzoek zoeken we opnieuw."
          : `De bestaande bron kon niet worden bevestigd (${(oordeel.redenen && oordeel.redenen[0]) || "geen bruikbare berichten"}). We zoeken opnieuw.`
    );
  }

  let uitval = ctx.feedUitval?.get(regel.url);
  const isFeed = ctx.feedStatus.has(regel.url) ? ctx.feedStatus.get(regel.url)
    : await deps.isDirecteFeed(regel.url, null, false, v => { uitval = v; });
  if (!isFeed && require("../basis/overheid").zoekvraag(regel.url)) {
    uit.status = "uitgesteld";
    uit.reden = "De officiële zoekdienst en de oorspronkelijke feed leverden geen leesbare lijst. Probeer deze zoekvraag later opnieuw.";
    return;
  }
  // Een iBabs-rapport of -kalender heeft een eigen ontdekking zonder Gemini (zie ibabs-ontdekking.js).
  const platformVooraf = herkenPlatform({ url: regel.url });
  const eigenOntdekking = platformVooraf.platform !== null && platformVooraf.adapter === true;
  if (!isFeed && !eigenOntdekking && !instellingen.apiKey && uitval) {
    uit.status = "uitgesteld";
    uit.reden = require("../basis/verbinding").omschrijving(uitval) + " Het feedtype kon niet worden gecontroleerd.";
    return;
  }
  if (!isFeed && !eigenOntdekking && !instellingen.apiKey) {
    uit.status = "mislukt";
    uit.reden = deps.GEMINI_VERPLICHT_MELDING || "GEMINI_API_KEY ontbreekt. Voor een gewone HTML-pagina heeft het toevoegen van een bron Gemini nodig.";
    return;
  }
  if (!isFeed && !eigenOntdekking && ctx.breaker.gestopt) {
    uit.status = "uitgesteld";
    uit.reden = "Gemini meldde eerder in deze run dat het quotum op is (HTTP 429). Stuur deze url later opnieuw in.";
    return;
  }

  // Het voorbeeldartikel: daaruit leiden we af waar de tekst van een bericht staat. Dat kost geen AI-verzoek.
  // Het tekstvak is een extraatje, geen poort: lukt het niet, dan wordt de bron toch uitgezocht (zie hieronder) en wordt
  // het tekstvak daarna uit meerdere berichten van de bron geprobeerd. Een voorbeeld dat een document is (pdf, iBabs-bijlage)
  // heeft geen tekstvak en wordt niet als artikel behandeld.
  let afgeleid = null;
  let zoekTekstvakAlsnog = false;
  const bepaalVoorbeeldSoort = deps.soortVoorbeeld || detailSelector.soortVoorbeeld;
  if (voorbeeld) {
    const sv = bepaalVoorbeeldSoort(voorbeeld);
    if (sv.document) {
      uit.info.push(`Het voorbeeld is een ${sv.uitleg}, geen artikelpagina: daar valt geen tekstvak uit af te leiden. ${eigenOntdekking ? "Het wordt gebruikt om te bewijzen dat de bijlagen van dit platform te lezen zijn." : "Het wordt overgeslagen."}`);
    } else {
      const af = await deps.leidAfUitVoorbeeld(voorbeeld, { haalHtml: deps.haalHtml });
      if (af.fout) {
        log.log(`Het voorbeeldartikel gaf geen tekstvak: ${af.fout}`);
        uit.waarschuwingen.push(`${af.fout} De bron wordt toch uitgezocht; daarna wordt het tekstvak uit meerdere berichten van de bron afgeleid.`);
        zoekTekstvakAlsnog = true;
      } else {
        afgeleid = af;
        uit.info.push(`Tekstvak afgeleid uit het voorbeeldartikel: \`${af.selector}\` (${af.tekens} tekens).`);
        uit.waarschuwingen.push(...(af.waarschuwingen || []));
      }
    }
  }

  // De log doorgeven zodat een 429 van Gemini opvalt.
  ctx.breaker.zag429 = false;
  const kijkLog = {
    log: (...a) => {
      if (a.join(" ").includes("HTTP 429")) ctx.breaker.zag429 = true;
      log.log(...a);
    },
    warn: (...a) => (log.warn || log.log).apply(log, a),
    error: (...a) => (log.error || log.log).apply(log, a),
  };
  const gevonden = await deps.ontdekBron({
    url: regel.url,
    id,
    naam: regel.naam || (bestaand ? bestaand.naam : id),
    // Zonder opgegeven naam (en zonder bestaande bron) haalt de ontdekking de naam van de site zelf uit de pagina.
    naamAfleiden: !regel.naam && !bestaand,
    // Echt bewijs voor de foto's: kloppen de urls, en zo niet, is er een route die wel werkt (zie foto-ladder.js)?
    fotoLadder: true,
    categorie: instellingen.categorie || "lokaal",
    soort: signalering ? "nieuws" : soort,
    apiKey: instellingen.apiKey,
    detailSelector: afgeleid ? afgeleid.selector : bestaand ? bestaand.detailSelector : undefined,
    ...(bestaand?.rssTekstSelector && bestaand.url === regel.url ? { rssTekstSelector: bestaand.rssTekstSelector } : {}),
    voorbeeld: voorbeeld || undefined,
    extraHtml: instellingen.extraHtml && instellingen.extraHtml.length ? instellingen.extraHtml : undefined,
    log: kijkLog,
  });
  if (ctx.breaker.zag429) ctx.breaker.gestopt = true;

  const onvolledig = require("./browsers").uitstelOntdekking(gevonden);
  if (onvolledig) {
    uit.status = "uitgesteld";
    uit.reden = onvolledig;
    return;
  }
  if (!gevonden.bron) {
    uit.status = gevonden.uitgesteld ? "uitgesteld" : "mislukt";
    uit.reden = gevonden.fout || "Geen enkele methode kon deze bron bewijsbaar ophalen.";
    uit.rapport = deps.maakRapport ? String(deps.maakRapport({ url: regel.url, id, verslag: gevonden.verslag, fout: gevonden.fout, platform: gevonden.platform, keuze: gevonden.keuze }) || "").slice(0, 6000) : "";
    (gevonden.info || []).forEach((t) => uit.info.push(t));
    return;
  }
  if (gevonden.bron.type === "rss" && gevonden.oordeel?.statistieken?.rssControle?.onbevestigd > 0) {
    uit.status = "uitgesteld";
    uit.reden = "De feed levert links, maar niet voor elk getest bericht is de volledige tekst aangetoond. Probeer de nieuwspagina of geef een voorbeeldartikel mee.";
    return;
  }
  // Een onbereikbare website levert geen bewijs dat de opgeslagen methode verouderd is.
  if (bestaand && (gevonden.onbewezen || gevonden.bron.onbevestigd || gevonden.oordeel?.onbewezen)) {
    uit.status = "uitgesteld";
    uit.reden = "Bestaande bron behouden. De nieuwe methode is onbevestigd. " +
      (gevonden.onbewezenReden || gevonden.blokkade?.tekst || "Probeer het later opnieuw.");
    return;
  }
  if (gevonden.twijfelachtig && !instellingen.accepteerTwijfel) {
    uit.status = "twijfel";
    uit.reden = `Alleen een twijfelachtige kandidaat (${gevonden.bron.type}). Controleer de voorbeelden en voer de url opnieuw in met "twijfelgeval toevoegen" aangevinkt.`;
    uit.voorbeelden = gevonden.oordeel ? deps.voorbeeldRegels(gevonden.oordeel, 3).join("\n") : "";
    return;
  }

  // De ophaal-URL kan een API of feed zijn. Bewaar dan de oorspronkelijke overzichtspagina als aparte referentie.
  gevonden.bron = bewaarOntdekUrl(gevonden.bron, regel.url);
  if (bestaand && bestaand.ontdekUrl && !gevonden.bron.ontdekUrl) {
    gevonden.bron.ontdekUrl = bestaand.ontdekUrl;
  }
  if (gevonden.bron.ontdekUrl) {
    uit.info.push(`Overzichtspagina bewaard voor later bronherstel: ${gevonden.bron.ontdekUrl}.`);
  }

  // Platform en keuze: wat er is herkend en waarom deze methode is gekozen (het volledige logboek staat in de Action).
  if (gevonden.platform) uit.info.push(`Platform herkend: ${gevonden.platform.naam} (${gevonden.platform.bewijs.join("; ")}).`);
  (gevonden.info || []).forEach((t) => uit.info.push(t));
  if (gevonden.keuze && gevonden.keuze.rangorde && gevonden.keuze.rangorde.length > 1) {
    const door = gevonden.keuze.methode === "gemini" ? "Gemini als scheidsrechter" : "de hoogste score";
    uit.info.push(
      `${gevonden.keuze.rangorde.length} methodes werkten; gekozen door ${door}: ${gevonden.bron.type}. Reden: ${gevonden.keuze.reden}. ` +
        `Rangorde: ${gevonden.keuze.rangorde.map((k) => `${k.id} ${k.type} (${k.stap}) ${k.score}/100${k.gekozen ? " ← gekozen" : ""}`).join("; ")}.`
    );
    if (gevonden.keuze.afwijkend) uit.waarschuwingen.push("Gemini koos niet de methode met de hoogste score; de reden staat hierboven. Controleer de voorbeelden.");
  } else if (gevonden.keuze && gevonden.keuze.rangorde && gevonden.keuze.rangorde.length === 1) {
    uit.info.push(`Er werkte één methode: ${gevonden.bron.type} (${gevonden.keuze.rangorde[0].stap}).`);
  }
  if (gevonden.lijstAlleen) {
    uit.info.push('Toegevoegd als "alleen kop en link": de lijst, datums en links kloppen, maar op de berichtpagina\'s is geen bruikbare tekst gevonden.');
  }
  if (gevonden.onbewezen) {
    uit.waarschuwingen.push(
      `De site liet zich bij het toevoegen niet lezen (${gevonden.onbewezenReden}). De bron is toegevoegd ZONDER bewijs (onbevestigd): er is geen methode, tekstvak of datumcontrole getest. ` +
        `De dagelijkse run probeert hem gewoon met de generieke lijst-scraper. Een blokkade (403) verdwijnt meestal niet vanzelf, een serverfout (5xx) vaak wel. ` +
        `Levert de bron leeg op, dan zoekt "Bron herstellen" zelf verder; of start "Bron toevoegen" later opnieuw met hetzelfde id.`
    );
    if (gevonden.blokkade) {
      uit.info.push(
        `Blokkade herkend: ${gevonden.blokkade.tekst}. ${gevonden.blokkade.advies} Redencode: blokkade-${gevonden.blokkade.soort}.` +
          `${gevonden.blokkade.zekerheid ? ` Zekerheid: ${gevonden.blokkade.zekerheid}.` : ""}${gevonden.blokkade.bewijs ? ` Bewijs: ${gevonden.blokkade.bewijs}.` : ""} ` +
          `De bron staat als onbevestigd in het bronbestand; "Bron herstellen" probeert hem opnieuw te bewijzen en de bronstatus laat zien of de run hem wel kan lezen.`
      );
    }
  }
  if (Array.isArray(gevonden.bron.datumAanvullen) && gevonden.bron.datumAanvullen.length) {
    uit.info.push(
      "Een deel van de berichten heeft geen datum in de lijst. De dagelijkse run haalt die datum dan van de berichtpagina, en als ook daar niets staat, krijgt het bericht de datum van de dag waarop het voor het eerst op de lijst stond " +
        `(in de nieuwsdienst gemarkeerd met een *, zonder kloktijd). ${gevonden.bron.gezienBasis ? gevonden.bron.gezienBasis.urls.length : 0} bericht(en) zijn nu vastgelegd als bekend. Berichten met een datum in de lijst veranderen niet.`
    );
  }
  if (gevonden.bron.datumModus) {
    uit.info.push(
      `Bron zonder datums: de lijst klopt, maar er staat geen leesbare datum bij de berichten. ${gevonden.bron.gezienBasis ? gevonden.bron.gezienBasis.urls.length : 0} bericht(en) zijn nu vastgelegd en komen niet in de nieuwsdienst. ` +
        "Wat daarna nieuw op de lijst komt, krijgt de datum van de dag waarop de run het ziet."
    );
  }

  // Het tekstvak (detailSelector). Eerst het afgeleide uit het voorbeeld controleren op andere berichten; werkt dat niet
  // (of is er geen bruikbaar voorbeeld), dan wordt het uit meerdere berichten van de bron afgeleid; lukt ook dat niet, dan
  // gebruikt de bron de algemene tekstherkenning. Het tekstvak blokkeert de bron niet meer.
  const lijstItems = (gevonden.oordeel && gevonden.oordeel.geldig) || [];
  if ((afgeleid || zoekTekstvakAlsnog) && !gevonden.lijstAlleen && !eigenOntdekking && !gevonden.onbewezen) {
    let gekozenSelector = null;
    if (afgeleid) {
      const bewijs = await deps.bewijsOpAndereBerichten(afgeleid.selector, { items: lijstItems, uitgesloten: [voorbeeld, regel.url], haalHtml: deps.haalHtml });
      if (bewijs.ok) {
        gekozenSelector = afgeleid.selector;
        uit.info.push(`Tekstvak \`${afgeleid.selector}\` bewezen op ${bewijs.treffers} van ${bewijs.gecontroleerd} andere bericht(en).`);
        uit.waarschuwingen.push(...bewijs.waarschuwingen);
      } else {
        uit.waarschuwingen.push(`${redenSelectorFout(afgeleid.selector, bewijs).replace(/ Kies een ander voorbeeldartikel.*$/, "")} Het tekstvak wordt daarom opnieuw afgeleid uit meerdere berichten van de bron.`);
      }
    }
    if (!gekozenSelector && deps.leidAfUitMeerdere) {
      const meer = await deps.leidAfUitMeerdere(lijstItems, { uitgesloten: [voorbeeld, regel.url].filter(Boolean), haalHtml: deps.haalHtml });
      (meer.logregels || []).forEach((r) => log.log(r));
      if (meer.selector) {
        gekozenSelector = meer.selector;
        uit.info.push(`Tekstvak \`${meer.selector}\` afgeleid uit ${meer.bekeken} berichten van de bron (bruikbare tekst bij ${Math.round(meer.dekking * 100)}%).`);
        uit.waarschuwingen.push(...(meer.waarschuwingen || []));
      } else {
        uit.waarschuwingen.push(`Er is geen betrouwbaar tekstvak gevonden (${meer.fout}). De bron gebruikt de algemene tekstherkenning; controleer in de voorbeelden of de tekst goed is.`);
      }
    }
    if (gekozenSelector) gevonden.bron.detailSelector = gekozenSelector;
    else delete gevonden.bron.detailSelector;
  }

  // Een toelichting voor mensen in het bronbestand (de code negeert velden met een underscore): hoe is deze bron tot stand gekomen?
  {
    const delen = [`Toegevoegd via "Bron toevoegen" op ${new Date().toISOString().slice(0, 10)}`];
    if (gevonden.platform) delen.push(`platform ${gevonden.platform.naam}`);
    if (gevonden.keuze && gevonden.keuze.rangorde && gevonden.keuze.rangorde.length > 1) {
      delen.push(`gekozen uit ${gevonden.keuze.rangorde.length} werkende methodes door ${gevonden.keuze.methode === "gemini" ? "Gemini" : "de score"}: ${gevonden.keuze.reden}`);
    }
    if (gevonden.bron.datumZonderJaar) delen.push("datums staan zonder jaar: het jaar wordt afgeleid");
    if (gevonden.bron.datumVanDetail) delen.push("de datum komt van de berichtpagina");
    if (gevonden.bron.datumUitUrl) delen.push("de datum staat in de url van het bericht (bewezen tegen de berichtpagina's)");
    if (gevonden.bron.ophaalroute) delen.push(`de site liet zich alleen lezen via de route "${gevonden.bron.ophaalroute}" (ophaalroute)`);
    if (gevonden.bron.foto && gevonden.bron.foto.route) delen.push(`foto's via route "${gevonden.bron.foto.route}" (foto.route)`);
    if (gevonden.bron.foto && gevonden.bron.foto.geen) delen.push("geen foto-route gevonden (foto.geen): de bron toont een grijs vak");
    if (Array.isArray(gevonden.bron.datumAanvullen) && gevonden.bron.datumAanvullen.length) delen.push("berichten zonder datum in de lijst: eerst de berichtpagina, dan de datum van de eerste keer gezien (datumAanvullen)");
    if (gevonden.lijstAlleen) delen.push("geen bruikbare tekst op de berichtpagina's: alleen kop en link");
    if (gevonden.bron.datumModus) delen.push("geen leesbare datums: nieuwe berichten krijgen de datum van de run (datumModus eerste-gezien)");
    if (gevonden.onbewezen) delen.push(`de site liet zich niet lezen (${gevonden.onbewezenReden}): toegevoegd zonder bewijs (onbevestigd)`);
    gevonden.bron._opmerking = `${delen.join("; ")}.`;
  }

  // Uit welk issue komt deze bron? Na de eerste uurlijkse run zet eerste-run-rapport.js daar een korte controle onder.
  if (instellingen.issueNummer) {
    gevonden.bron.eersteRun = { issue: instellingen.issueNummer, sinds: new Date().toISOString().slice(0, 10) };
  }

  if (bestaand?.rssKlok && gevonden.bron.type === "rss" && gevonden.bron.url === bestaand.url) {
    gevonden.bron.rssKlok ||= bestaand.rssKlok;
  }
  if (bestaand && bestaand.rustig && !gevonden.bron.rustig) gevonden.bron.rustig = true;
  if (bestaand && bestaand.filterTermen && !gevonden.bron.filterTermen) gevonden.bron.filterTermen = bestaand.filterTermen;

  // Bij welke gemeente(n) hoort de bron? Gekozen, anders voorgesteld; bij een vervanging blijft de koppeling zoals hij is.
  let dekking = null;
  const gekozen = regel.gemeenten || instellingen.gemeenten;
  if (gekozen) {
    dekking = gekozen.includes("*") ? "*" : gekozen;
  } else if (!bestaand) {
    const voorstel = stelDekkingVoor({ url: regel.url, items: (gevonden.oordeel && gevonden.oordeel.geldig) || [], gemeenten: menu, negeer: ctx.negeer || [] });
    if (voorstel.gemeenten.length) {
      dekking = voorstel.gemeenten;
      uit.info.push(`Gemeente voorgesteld door NH-ANP (${voorstel.reden}).`);
    } else {
      uit.waarschuwingen.push(`Geen gemeente herkend (${voorstel.reden}): de berichten staan alleen bij "Alles" tot je de bron aan een gemeente koppelt.`);
    }
  }

  const doelMap = bestaand ? undefined : kiesMap(dekking);
  // Eén bestand per bron: de scraper, het profiel en de koppeling aan gemeenten worden in een keer geschreven.
  // Andermans artikelen: een signaleringsbron krijgt altijd herkomst "signaal" (alleen kop en link, nooit herschreven).
  const nhanp = bepaalNhanpProfiel({ id, rubriek, herkomst: signalering ? "signaal" : herkomst, agendaFilter: gevonden.bron.type === "ibabs-kalender" ? "alles" : instellingen.agendaFilter, soort: gevonden.bron.soort, geenHerschrijf: gevonden.lijstAlleen === true });
  if (signalering) {
    gevonden.bron.alleenAgenda = true;
    uit.info.push("Signaleringsbron voor agenda en dossiers. Vanaf twee verschillende media kan een overeenkomst meetellen voor samengesteld nieuws. Losse artikelen blijven buiten de nieuwsstroom.");
  }
  const { actie, bestand, map, dekking: koppeling } = await schrijfBron(gevonden.bron, gemeenten.STANDAARD_GEMEENTE, { doelMap, profiel: nhanp, ...(signalering ? { lijst: "signalering" } : {}), ...(dekking ? { dekking } : {}) });

  if (Array.isArray(dekking) && dekking.length === 1 && !gemeenten.heeftEigenMap(dekking[0]) && map === gemeenten.REGIO) {
    uit.info.push(`${naamVan(menu, dekking[0])} heeft nog geen eigen map: de bron staat in _regio, gekoppeld aan ${naamVan(menu, dekking[0])}.`);
  }
  if (nhanp.herkomst === "onbekend") uit.waarschuwingen.push("Herkomst is nog onbekend: de berichten komen zonder AI-tekst, alleen kop en link.");
  if (instellingen.categorie === "landelijk") uit.waarschuwingen.push("Een landelijke bron doet niet mee aan NH-ANP (die is regionaal) en levert dus niets op. Kies categorie lokaal.");

  const venster = deps.telBinnenVenster(gevonden.oordeel, gevonden.bron);
  // Zonder bewijs (geen berichten gezien) of zonder datums (de datum komt van de run) zegt het venster niets.
  if (venster.binnen === 0 && !gevonden.onbewezen && !gevonden.bron.datumModus) {
    uit.waarschuwingen.push(
      `Geen enkel van de ${venster.totaal} bewezen berichten valt binnen ${venster.vensterTekst}: vandaag zou deze bron dus niets opleveren. ${
        deps.beschrijfRitme && venster.ritme ? deps.beschrijfRitme(venster.ritme) : "Controleer in de voorbeelden of de datums goed gelezen zijn."
      }`
    );
  }
  if (gevonden.bron.soort === "agenda") {
    const items = (gevonden.oordeel && gevonden.oordeel.geldig) || [];
    const door = items.filter((b) => deps.beoordeelAgendaRelevantie(b.titel, b.samenvatting || "", nhanp.agendaFilter).zichtbaar).length;
    uit.info.push(`Agendafilter "${nhanp.agendaFilter}": ${door} van ${items.length} geteste item(s) zouden zichtbaar zijn.`);
    if (nhanp.agendaFilter === "eerste-of-jubileum" && items.length >= 10 && door / items.length < 0.05) {
      uit.waarschuwingen.push(`Bijna niets komt door het agendafilter (${door} van ${items.length}). Kies agendafilter "alles" om de agenda volledig te zien.`);
    }
  }
  if (gevonden.oordeel && Array.isArray(gevonden.oordeel.waarschuwingen)) uit.waarschuwingen.push(...gevonden.oordeel.waarschuwingen);

  uit.status = actie;
  uit.voorbeelden = deps.voorbeeldRegels(gevonden.oordeel, 5).join("\n");
  uit.details = {
    type: gevonden.bron.type,
    soort: signalering ? "signalering" : gevonden.bron.soort || "nieuws",
    bestand,
    map,
    gemeenten: koppeling ? dekkingTekst(menu, koppeling === "*" ? "*" : [].concat(koppeling)) : null,
    rubriek: nhanp.rubriek,
    herkomst: nhanp.herkomst,
    herschrijf: nhanp.herschrijf,
    prio: nhanp.prio,
    aantal: gevonden.oordeel ? gevonden.oordeel.aantal : 0,
    binnenVenster: `${venster.binnen} van ${venster.totaal}`,
    detailSelector: gevonden.bron.detailSelector || null,
    platform: gevonden.platform ? gevonden.platform.naam : null,
    lijstAlleen: gevonden.lijstAlleen === true,
    datumModus: gevonden.bron.datumModus || null,
    datumAanvullen: Array.isArray(gevonden.bron.datumAanvullen) && gevonden.bron.datumAanvullen.length ? gevonden.bron.datumAanvullen : null,
    onbewezen: gevonden.onbewezen === true,
  };
}

function redenSelectorFout(selector, bewijs) {
  const gemist = (bewijs.gemist || []).slice(0, 3).join(", ");
  return (
    `Het tekstvak \`${selector}\` werkt op het voorbeeldartikel, maar niet op de andere berichten van deze bron ` +
    `(${bewijs.treffers} van ${bewijs.gecontroleerd} gelukt${gemist ? `; mis bij ${gemist}` : ""}). ` +
    "Kies een ander voorbeeldartikel, of voer de bron opnieuw in zonder voorbeeldartikel (dan gebruikt NH-ANP de algemene tekstherkenning). Er is niets gewijzigd."
  );
}

// De bron staat er al en werkt; alleen het tekstvak (detailSelector) wordt bijgewerkt, de rest blijft.
async function werkDetailSelectorBij({ regel, voorbeeld, id, bestaand, oordeel, ctx, uit }) {
  const { deps } = ctx;
  const af = await deps.leidAfUitVoorbeeld(voorbeeld, { haalHtml: deps.haalHtml });
  if (af.fout) {
    uit.status = "mislukt";
    uit.reden = af.fout;
    return;
  }
  const bewijs = await deps.bewijsOpAndereBerichten(af.selector, {
    items: oordeel.geldig || [],
    uitgesloten: [voorbeeld, regel.url],
    haalHtml: deps.haalHtml,
  });
  if (!bewijs.ok) {
    uit.status = "mislukt";
    uit.reden = redenSelectorFout(af.selector, bewijs);
    return;
  }
  const { bestand, map } = await deps.zetDetailSelector(id, af.selector);
  uit.status = "bijgewerkt";
  uit.info.push(`De bron werkt nog; alleen het tekstvak is bijgewerkt${bestaand.detailSelector ? ` (was \`${bestaand.detailSelector}\`)` : ""}. Zet "vervangen" aan om de hele bron opnieuw te laten uitzoeken.`);
  uit.info.push(`Tekstvak \`${af.selector}\` bewezen op ${bewijs.treffers} van ${bewijs.gecontroleerd} andere bericht(en).`);
  uit.waarschuwingen.push(...(af.waarschuwingen || []), ...bewijs.waarschuwingen);
  uit.voorbeelden = deps.voorbeeldRegels(oordeel, 3).join("\n");
  uit.details = { type: bestaand.type, soort: bestaand.soort || "nieuws", bestand, map, detailSelector: af.selector, aantal: oordeel.aantal };
}

// Verwerkt de hele rij, één bron per keer. Geeft de uitkomsten in de volgorde van de invoer.
async function verwerkRij(regels, instellingen, ctx) {
  const maxPerRun = ctx.maxPerRun === undefined ? 10 : ctx.maxPerRun;
  const pauzeMs = ctx.pauzeMs === undefined ? 3000 : ctx.pauzeMs;
  const { deps } = ctx;
  const aanBod = regels.slice(0, maxPerRun);
  const teVeel = regels.slice(maxPerRun);

  // Welke urls zijn feeds? Die kosten geen AI-verzoek en gaan eerst.
  const feedStatus = new Map();
  const feedUitval = new Map();
  const bekendeFeeds = new Set(gemeenten.alleBronnen().filter(x => x.bron.ophaalroute === "anhp-user-agent").map(x => x.bron.url));
  for (const r of aanBod) {
    try {
      feedStatus.set(r.url, Boolean(await deps.isDirecteFeed(r.url, null, bekendeFeeds.has(r.url), v => feedUitval.set(r.url, v))));
    } catch {
      feedStatus.set(r.url, false);
    }
  }
  const volgorde = [...aanBod.filter((r) => feedStatus.get(r.url)), ...aanBod.filter((r) => !feedStatus.get(r.url))];

  const c = { ...ctx, instellingen, feedStatus, feedUitval, breaker: { gestopt: false, zag429: false } };
  const uitkomsten = [];
  for (let i = 0; i < volgorde.length; i++) {
    const regel = volgorde[i];
    const uit = await verwerkUrl(regel, c);
    uitkomsten.push(uit);
    const gebruikteAi = !feedStatus.get(regel.url) && !["uitgesteld", "ongeldig", "bestond", "bijgewerkt"].includes(uit.status);
    if (gebruikteAi && i < volgorde.length - 1 && pauzeMs > 0) await wacht(pauzeMs);
  }
  for (const r of teVeel) {
    uitkomsten.push({ nr: r.nr, url: r.url, id: r.id || null, status: "uitgesteld", reden: `Te veel urls in één run (maximaal ${maxPerRun}). Stuur deze opnieuw in.`, info: [], waarschuwingen: [], voorbeelden: "", rapport: "" });
  }
  return uitkomsten.sort((a, b) => (a.nr || 0) - (b.nr || 0));
}

const cel = (tekst) => String(tekst || "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

// De uitkomst als tekst voor de reactie onder het issue en de samenvatting van de run.
function maakResultaat(uitkomsten) {
  const geslaagd = uitkomsten.filter((u) => GESLAAGD.has(u.status)).length;
  const niet = uitkomsten.filter((u) => !GESLAAGD.has(u.status) && u.status !== "bestond").length;
  const bestond = uitkomsten.filter((u) => u.status === "bestond").length;
  const regels = [
    `### Bronnen toevoegen: ${geslaagd} gelukt${bestond ? `, ${bestond} bestond al` : ""}${niet ? `, ${niet} niet` : ""}`,
    "",
    "| | Bron | Uitkomst |",
    "|---|---|---|",
  ];
  for (const u of uitkomsten) {
    let tekst;
    if (u.status === "bijgewerkt") {
      const d = u.details || {};
      tekst = `Tekstvak bijgewerkt in \`${d.bestand}\`: \`${d.detailSelector}\`. De bron zelf is niet veranderd (type ${d.type}, ${d.soort}).`;
    } else if (GESLAAGD.has(u.status)) {
      const d = u.details || {};
      tekst =
        `${u.status === "toegevoegd" ? "Toegevoegd" : "Vervangen"} in \`${d.bestand}\` (type ${d.type}, ${d.soort}). ` +
        `Onderwerp ${d.rubriek}, herkomst ${d.herkomst}, ${d.herschrijf ? "AI-tekst toegestaan" : "alleen kop en link"}. ` +
        `${d.gemeenten ? `Gemeente: ${d.gemeenten}. ` : u.status === "vervangen" ? "Koppeling aan gemeenten ongewijzigd. " : "Geen gemeente gekoppeld. "}` +
        `${d.detailSelector ? `Tekstvak: \`${d.detailSelector}\`. ` : ""}` +
        (d.onbewezen
          ? "NIET bewezen: de site liet zich niet lezen (zie details). De dagelijkse run probeert hem gewoon."
          : d.datumModus
            ? `Bewezen met ${d.aantal} bericht(en). Zonder datums: de huidige berichten zijn vastgelegd, nieuwe krijgen de datum van de run.`
            : `Bewezen met ${d.aantal} bericht(en), ${d.binnenVenster} binnen het venster.${d.datumAanvullen ? " Berichten zonder datum in de lijst: eerst de berichtpagina, dan de eerste keer gezien." : ""}`);
    } else {
      tekst = u.reden;
    }
    regels.push(`| ${STATUS_ICOON[u.status] || "?"} ${cel(u.status)} | ${u.id ? `\`${cel(u.id)}\`<br>` : ""}${cel(u.url)} | ${cel(tekst)} |`);
  }
  for (const u of uitkomsten) {
    const delen = [...(u.info || []).map((t) => `- ${t}`), ...(u.waarschuwingen || []).map((t) => `- ⚠️ ${t}`)];
    if (u.voorbeelden) delen.push("", "```", u.voorbeelden, "```");
    if (u.rapport) delen.push("", "```", u.rapport, "```");
    if (delen.length) regels.push("", `<details><summary>Details: <code>${cel(u.id || u.url)}</code></summary>`, "", ...delen, "", "</details>");
  }
  const uitgesteld = uitkomsten.filter((u) => u.status === "uitgesteld");
  if (uitgesteld.length) regels.push("", "**Opnieuw in te sturen (uitgesteld):**", "", "```", ...uitgesteld.map((u) => u.url), "```");
  return regels.join("\n");
}

function leesInstellingen(env, vlaggen) {
  const kies = (naam, geldig, standaard) => {
    const w = (env[naam] || "").trim().toLowerCase();
    return w && w !== "behouden" ? w : standaard;
  };
  return {
    herkomst: kies("HERKOMST", GELDIGE_HERKOMSTEN, null),
    soort: kies("SOORT", ["auto", "nieuws", "agenda", "signalering"], null),
    agendaFilter: kies("AGENDA_FILTER", GELDIGE_AGENDAFILTERS, "behouden"),
    rubriek: (env.RUBRIEK || "").trim() && (env.RUBRIEK || "").trim() !== "behouden" ? env.RUBRIEK.trim().toUpperCase() : null,
    vervang: vlaggen.has("--vervang") || env.VERVANG === "true",
    accepteerTwijfel: vlaggen.has("--accepteer-twijfel") || env.ACCEPTEER_TWIJFEL === "true",
    apiKey: env.GEMINI_API_KEY,
    // Het issue waaruit deze run komt (alleen bij het formulier), voor het eerste-run-rapport.
    issueNummer: Number.isInteger(Number(env.ISSUE_NUMMER)) && Number(env.ISSUE_NUMMER) > 0 ? Number(env.ISSUE_NUMMER) : null,
    categorie: "lokaal",
  };
}

// Leest de invoer uit de omgeving. Geeft { tekst, instellingen, fouten }.
function leesInvoer(env, argv, menu) {
  const vlaggen = new Set(argv.filter((a) => a.startsWith("--")));
  const positioneel = argv.filter((a) => !a.startsWith("--"));
  const instellingen = leesInstellingen(env, vlaggen);
  const fouten = [];

  if (env.ISSUE_BODY) {
    const issue = leesIssue(env.ISSUE_BODY, { menu });
    fouten.push(...issue.fouten);
    Object.assign(instellingen, {
      gemeenten: issue.standaard.gemeenten,
      rubriek: issue.standaard.rubriek,
      herkomst: issue.standaard.herkomst && issue.standaard.herkomst !== "behouden" ? issue.standaard.herkomst : null,
      soort: issue.standaard.soort && issue.standaard.soort !== "auto" ? issue.standaard.soort : null,
      vervang: instellingen.vervang || issue.vervang,
      accepteerTwijfel: instellingen.accepteerTwijfel || issue.accepteerTwijfel,
      // Aangevinkt: filter overslaan. Niet aangevinkt: "behouden" (een bestaande bron houdt zijn instelling, een nieuwe krijgt de standaard).
      agendaFilter: issue.geenAgendaFilter ? "alles" : instellingen.agendaFilter,
      extraHtml: issue.extraHtml,
    });
    return { tekst: issue.tekst, instellingen, fouten };
  }

  // Een standaard voor gemeenten uit de omgeving (de handmatige workflow). Zonder GEMEENTEN stelt de tool de
  // gemeente(n) zelf voor uit de inhoud van de bron; er is geen vaste standaardgemeente.
  const gemeentenRuw = env.GEMEENTEN !== undefined ? env.GEMEENTEN : "voorstellen";
  const lees = require("./bronnen-invoer").leesGemeenten;
  if (gemeentenRuw.trim() && gemeentenRuw.trim().toLowerCase() !== "voorstellen") {
    const g = lees(gemeentenRuw, menu);
    if (g.fout) fouten.push(g.fout);
    else instellingen.gemeenten = g.lijst;
  } else {
    instellingen.gemeenten = null;
  }

  if (env.BRONNEN_REGELS) return { tekst: env.BRONNEN_REGELS, instellingen, fouten };
  const url = env.BRON_URL || positioneel[0];
  const id = env.BRON_ID || positioneel[1] || "";
  if (positioneel[2]) instellingen.categorie = positioneel[2];
  if (positioneel[3] && !instellingen.soort) instellingen.soort = positioneel[3].toLowerCase();
  const voorbeeld = (env.BRON_VOORBEELD || "").trim();
  const velden = [url, "", "", "", "", id];
  if (voorbeeld) velden.push(voorbeeld);
  return { tekst: url ? velden.join(" | ") : "", instellingen, fouten };
}

async function main() {
  const env = process.env;
  const menu = gemeenten.gemeentenMenu();
  const rubriekCodes = rubrieken.RUBRIEKEN.map((r) => r.code);
  const { tekst, instellingen, fouten } = leesInvoer(env, process.argv.slice(2), menu);

  const uitkomsten = [];
  const ongeldig = (url, reden) => uitkomsten.push({ nr: 0, url, id: null, status: "ongeldig", reden, info: [], waarschuwingen: [], voorbeelden: "", rapport: "" });
  for (const f of fouten) ongeldig("(instelling)", f);
  if (!["lokaal", "landelijk"].includes(instellingen.categorie)) ongeldig("(instelling)", `Categorie "${instellingen.categorie}" bestaat niet: kies lokaal of landelijk.`);
  const { regels, fouten: regelFouten } = leesRegels(tekst, { menu, rubriekCodes });
  for (const f of regelFouten) ongeldig(f.tekst, `Regel ${f.nr}: ${f.reden}`);
  if (!regels.length && !uitkomsten.length) ongeldig("(leeg)", "Er is geen url ingevoerd.");

  let verwerkt = [];
  if (regels.length) {
    console.log(`${regels.length} bron(nen) te verwerken, één voor één.`);
    verwerkt = await verwerkRij(regels, instellingen, {
      deps: echteDeps(),
      log: console,
      menu,
      negeer: gemeenten.menuNegeer(),
      maxPerRun: Number(env.MAX_BRONNEN_PER_RUN || 10),
      pauzeMs: env.PAUZE_MS !== undefined ? Number(env.PAUZE_MS) : 3000,
    });
  }
  const alle = [...uitkomsten, ...verwerkt].sort((a, b) => (a.nr || 0) - (b.nr || 0));

  for (const u of alle) console.log(`${STATUS_ICOON[u.status] || "?"} ${u.id || u.url}: ${u.status}${GESLAAGD.has(u.status) ? "" : ` - ${u.reden}`}`);
  for (const u of alle) for (const w of u.waarschuwingen || []) console.log(`::warning title=Bron ${u.id || u.url}::${String(w).replace(/\r?\n/g, " ")}`);

  const markdown = maakResultaat(alle);
  require("./bron-ontdekking").schrijfStapSamenvatting(markdown);
  if (env.RESULTAAT_BESTAND) fs.writeFileSync(env.RESULTAAT_BESTAND, `${markdown}\n`, "utf-8");

  const gelukt = alle.some((u) => GESLAAGD.has(u.status));
  const alleBestond = alle.length > 0 && alle.every((u) => u.status === "bestond");
  const allesGoed = alle.length > 0 && alle.every((u) => GESLAAGD.has(u.status) || u.status === "bestond");
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `alles_gelukt=${allesGoed}\ngeslaagd=${gelukt}\n`, "utf-8");
  if (gelukt || alleBestond) process.exit(0);
  console.error("\n✗ Er is geen enkele bron toegevoegd. Zie de uitkomst per bron hierboven.");
  process.exit(1);
}

if (require.main === module) {
  main().catch((fout) => {
    console.error(`\n✗ Onverwachte fout: ${fout.stack || fout.message}`);
    try {
      require("./bron-ontdekking").schrijfStapSamenvatting(`### ✗ Onverwachte fout\n\n\`\`\`\n${fout.message}\n\`\`\``);
      if (process.env.RESULTAAT_BESTAND) fs.writeFileSync(process.env.RESULTAAT_BESTAND, `### ✗ Onverwachte fout\n\n\`\`\`\n${fout.message}\n\`\`\`\n`, "utf-8");
    } catch {
      /* de samenvatting is een extraatje */
    }
    process.exit(1);
  });
}

module.exports = { verwerkRij, verwerkUrl, maakResultaat, leesInvoer, bepaalNhanpProfiel, kiesMap, echteDeps, bewaarOntdekUrl };
