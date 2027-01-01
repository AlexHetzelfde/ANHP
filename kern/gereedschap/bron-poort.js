// bronbeheer/bron-poort.js
//
// De "poort" waar elke nieuwe bron doorheen moet voordat 'ie in de bronbestanden
// komt. Dit is de plek waar "gelukt" wordt bewezen, niet aangenomen.
//
// Sinds de "schone tekst"-ronde (2026-10-13): controleerTekst geeft
// bron.detailSelector en b.titel door aan de tekststap.
//
// Sinds de "directe feed"-ronde (2026-10-13): de optie feedModus slaat de
// dekking-check tegen een Gemini-referentie over.
//
// Sinds de "id-titels-en-bronkwaliteit"-ronde (2026-10-16):
//  - Nieuwe check: als meer dan 30% van de titels op een ID lijkt
//    ("gmb-2026-485069", "ECLI:NL:RBNHO:..."), wordt de bron afgekeurd met
//    een duidelijke melding. Zonder deze check zou een bron als
//    officielebekendmakingen stil worden toegevoegd terwijl de AI alleen
//    een nietszeggende code te zien krijgt.

const { normaliseerUrl } = require("../basis/publicatie-url");
const { verbindingsfout, omschrijving } = require("../basis/verbinding");
const { foutLabel, beschrijfFouten } = require("../basis/ophaalfout");
const { scraperVoorType } = require("../scrapers/scraper-register");
const {
  LIJSTTEKST_GENOEG_TEKENS, rssVolstaat,
  isNetwerkFout,
  oorzaakTekst,
  vulBerichtenAanMetTekst,
  haalArtikelTekst,
  agendaUitDatums,
  binnenVenster,
  vensterDagenVoor,
  vandaagAmsterdam,
  dagVerschil,
  ID_TITEL_PATROON,
  paginaVerloopVan,
  wisPaginaVerloop,
  kalenderdagAmsterdam,
} = require("../basis/hulpmiddelen");
const { AGENDA_VOORUIT_DAGEN } = require("../basis/bewaartermijnen");
const { controleerFotos } = require("../basis/foto-controle");

const SELECTOR_TYPES = ["generieke-lijst", "gemini-recept"];

const MIN_DEKKING = 0.85;
const { vulSteekproef, vulSteekproefAanvullend } = require("../basis/detail-datum");
const MIN_DATUMDEKKING = 0.5;
const MIN_DETAIL_DATUMDEKKING = 0.8;
const MIN_ZELFDE_SITE = 0.5;
const WEINIG_BERICHTEN = 3;
// Een feed telt als volledig genoeg voor de dagelijkse run als hij minstens zoveel van de nieuwste berichten
// van de pagina kloppend dekt (zie het blok "dekking-feed-nieuwste" in beoordeelResultaat).
const MIN_FEED_NIEUWSTE = 5;
const MIN_TITEL_TEKENS = 4;
const TEKST_STEEKPROEF = 10;
const MIN_TEKST_TEKENS = 100;
const MIN_TEKST_DEKKING = 0.6;
const MAX_ID_TITEL_AANDEEL = 0.3;

// Dekking per scope: staan er berichten van buiten het pad van de lijstpagina in de referentie (bijvoorbeeld landelijke
// berichten die op een lokale pagina worden doorgeplaatst), dan wordt een methode die alleen de berichten onder het pad
// vindt (zoals de WordPress REST API van een subsite) niet daarop afgekeurd. Er moeten genoeg berichten onder het pad
// staan om het bewijs te dragen.
const MIN_SCOPE_AANTAL = 4;

const PADKANDIDATEN_MIN_AANTAL = 20;
const PADKANDIDATEN_MAX_DEKKING = 0.5;

const GENERIEKE_LINKTEKST = /^(lees\s+(meer|verder)|meer(\s+lezen|\s+info)?|read\s+more|klik\s+hier|bekijk|details?|»|›|>)$/i;

function registreerbaarDomein(url) {
  try {
    const labels = new URL(url).hostname.toLowerCase().replace(/^www\./, "").split(".");
    if (labels.length <= 2) return labels.join(".");
    const voorlaatste = labels[labels.length - 2];
    const langeTweeLetterEnding = labels[labels.length - 1].length === 2 && ["co", "com", "org", "net", "gov", "ac"].includes(voorlaatste);
    return labels.slice(langeTweeLetterEnding ? -3 : -2).join(".");
  } catch {
    return null;
  }
}

async function draaiScraper(bron, opties = {}) {
  const { bijLegeFeed, bijWeekrooster, bijLeegFilter } = typeof opties === "function" ? { bijLegeFeed: opties } : opties;
  const scraper = scraperVoorType(bron.type);
  if (!scraper) throw new Error(`Onbekend brontype "${bron.type}"`);
  // Alleen bij de brontest mogen oudere voorbeelden worden opgehaald.
  if (bron.type === "rss") return scraper(bron, { bijLegeFeed });
  if (bron.type === "ibabs-kalender" || (bron.type === "json-ld" && bron.soort === "agenda")) return scraper(bron, { haal: opties.haalHtml, nu: opties.nu, bijKalender: opties.bijKalender });
  if (bron.type === "stroomstoringen") return scraper(bron, { bijLeegFilter });
  if (bron.type === "nieuws-sitemap") return scraper(bron, require("../scrapers/nieuws-sitemap").PROEF);
  // De dagrun vangt logregels op. De brontest heeft de oorspronkelijke fout nodig.
  if (["generieke-lijst", "wordpress-html"].includes(bron.type)) return scraper(bron, { meldOphaalfout: true, bijWeekrooster });
  return scraper(bron, new Set());
}

function dagSleutel(iso) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** Het pad van de lijstpagina in genormaliseerde vorm (host/pad), of null voor een startpagina. */
function lijstPadVan(url) {
  const n = normaliseerUrl(url || "");
  if (!n) return null;
  const pad = n.replace(/\?.*$/, "");
  const deel = pad.replace(/^[^/]+/, "");
  return deel === "" || deel === "/" ? null : pad;
}

/** Splitst de referentie in berichten onder het pad van de lijstpagina en berichten daarbuiten. */
function bepaalScope(verwacht, siteUrl) {
  const pad = lijstPadVan(siteUrl);
  if (!pad) return null;
  const binnenPad = [];
  const buitenPad = [];
  for (const v of verwacht) {
    const n = normaliseerUrl(v.url || "");
    (n && n.startsWith(`${pad}/`) ? binnenPad : buitenPad).push(v);
  }
  return { binnen: binnenPad, buiten: buitenPad };
}

function beoordeelResultaat(bron, berichten, opties = {}) {
  const redenen = [];
  const waarschuwingen = [];
  const codes = []; // korte, vaste redencodes naast de tekst (dekking-laag, datum-fout, ...): te tellen en te herkennen
  const siteUrl = opties.siteUrl || bron.url;

  let zonderTitel = 0;
  let zonderLink = 0;
  let dubbel = 0;
  let idTitels = 0;
  const gezien = new Set();
  const geldig = [];
  for (const b of berichten || []) {
    const titel = (b.titel || "").replace(/\s+/g, " ").trim();
    if (titel.length < MIN_TITEL_TEKENS || GENERIEKE_LINKTEKST.test(titel)) {
      zonderTitel++;
      continue;
    }
    const genormaliseerd = normaliseerUrl(b.url || "");
    if (!genormaliseerd) {
      zonderLink++;
      continue;
    }
    const sleutel = bron.soort === "agenda" ? genormaliseerd + "|" + kalenderdagAmsterdam(b.gepubliceerdOp) : genormaliseerd;
    if (gezien.has(sleutel)) {
      dubbel++;
      continue;
    }
    if (ID_TITEL_PATROON.test(titel)) idTitels++;
    gezien.add(sleutel);
    geldig.push({ ...b, titel });
  }

  const aantal = geldig.length;
  const statistieken = { ruw: (berichten || []).length, geldig: aantal, zonderTitel, zonderLink, dubbel, idTitels };

  if (aantal === 0) {
    redenen.push(
      `Geen enkel bruikbaar bericht (${statistieken.ruw} ruwe items: ${zonderTitel} zonder echte titel, ${zonderLink} zonder geldige link, ${dubbel} dubbel).`
    );
    codes.push("geen-berichten");
    return { geslaagd: false, twijfel: false, rustig: false, aantal, redenen, waarschuwingen, codes, dekking: null, ontbrekend: [], geldig, statistieken };
  }
  if (dubbel) waarschuwingen.push(`${dubbel} dubbele verwijzing(en) tellen slechts één keer mee in de brontest en de verwerking.`);
  if (zonderTitel + zonderLink > 0) {
    waarschuwingen.push(`${zonderTitel + zonderLink} van ${statistieken.ruw} items overgeslagen (geen echte titel of geen geldige link).`);
  }
  // NIEUW: als meer dan 30% van de titels een ID is, is de scraper verkeerd
  // geconfigureerd. De bron wordt afgekeurd met een duidelijke melding,
  // zodat dit bij het toevoegen van een nieuwe bron meteen opvalt.
  if (idTitels / aantal > MAX_ID_TITEL_AANDEEL) {
    codes.push("titels-zijn-id");
    redenen.push(
      `${idTitels} van ${aantal} titels lijken op een ID (zoals "gmb-2026-485069" of "ECLI:NL:RBNHO:2026:9200") in plaats van een leesbare titel. De scraper pakt waarschijnlijk het verkeerde veld; de AI kan hier niets mee.`
    );
  }

  const eigenDomein = registreerbaarDomein(siteUrl);
  const opEigenSite = geldig.filter((b) => registreerbaarDomein(b.url) === eigenDomein).length;
  if (eigenDomein && opEigenSite / aantal < MIN_ZELFDE_SITE) {
    codes.push("andere-site");
    redenen.push(`Slechts ${opEigenSite} van ${aantal} links blijft op ${eigenDomein}; dit lijken geen berichten van deze bron.`);
  }

  // Bij datumVanDetail is alleen de steekproef gemeten (de dagelijkse run haalt de rest op), en die moet strenger slagen.
  const gemeten = bron.datumVanDetail ? geldig.filter((b) => b.datumGemeten) : geldig;
  const metDatum = gemeten.filter((b) => b.gepubliceerdOp && dagSleutel(b.gepubliceerdOp));
  const datumDekking = gemeten.length ? metDatum.length / gemeten.length : 0;
  statistieken.metDatum = metDatum.length;
  statistieken.datumDekking = datumDekking;
  // Een bron zonder datums (datumModus "eerste-gezien", zie basis/eerste-gezien.js) krijgt de datum van de run:
  // dan hoeft de lijst geen leesbare datum te tonen.
  const zonderDatums = bron.datumModus === "eerste-gezien";
  // Een bron met de datumketen (bron.datumAanvullen): berichten zonder datum in de lijst krijgen die van hun berichtpagina,
  // en anders de datum van de eerste keer gezien. Dat is hier geen reden tot afkeuren; het wordt alleen gemeten.
  const aanvullen = Array.isArray(bron.datumAanvullen) && bron.datumAanvullen.length > 0;
  if (zonderDatums) {
    statistieken.datumModus = "eerste-gezien";
  } else if (aanvullen) {
    const metLijstDatum = geldig.filter((b) => b.gepubliceerdOp && !b.datumGemeten).length;
    const opDetail = geldig.filter((b) => b.datumGemeten);
    statistieken.aanvullen = {
      zonderLijstDatum: aantal - metLijstDatum,
      steekproef: opDetail.length,
      metDetailDatum: opDetail.filter((b) => b.gepubliceerdOp && dagSleutel(b.gepubliceerdOp)).length,
    };
  } else if (bron.datumVanDetail && datumDekking < MIN_DETAIL_DATUMDEKKING) {
    codes.push("datum-fout");
    statistieken.datumFout = true;
    redenen.push(`Ook op de berichtpagina's is de datum niet betrouwbaar te lezen: ${metDatum.length} van ${gemeten.length} in de steekproef (minimaal ${Math.round(MIN_DETAIL_DATUMDEKKING * 100)}% nodig).`);
  } else if (!bron.datumVanDetail && datumDekking < MIN_DATUMDEKKING) {
    codes.push("datum-fout");
    statistieken.datumFout = true;
    redenen.push(
      `Slechts ${metDatum.length} van ${aantal} berichten hebben een leesbare datum. De dagelijkse run weert berichten zonder datum als "te oud", dus deze bron zou vrijwel niets opleveren. Staan de datums zonder jaar (zoals "30 sep")? Bij een nieuwslijst leidt "Bron toevoegen" het jaar zelf af (en probeert dat vóór het afkeurt); blijft het hierbij, dan staat er echt geen leesbare datum bij de berichten.`
    );
  } else if (metDatum.length < gemeten.length) {
    waarschuwingen.push(`${gemeten.length - metDatum.length} van ${gemeten.length} berichten hebben geen leesbare datum; die worden 's nachts als "te oud" geweerd.`);
  }
  const overheid = require("../basis/overheid");
  const perPublicatie = overheid.zoekvraag(bron.url) && metDatum.length > 0 &&
    metDatum.every(b => overheid.bevestigdeDag(b.url, kalenderdagAmsterdam(b.gepubliceerdOp)));
  const uniekeDagen = new Set(metDatum.map(b => perPublicatie ? kalenderdagAmsterdam(b.gepubliceerdOp) : dagSleutel(b.gepubliceerdOp)));
  if (zonderDatums) {
    // geen eisen aan datums
  } else if (perPublicatie && uniekeDagen.size === 1 && metDatum.length >= 2) {
    waarschuwingen.push("Gelijke publicatiedag per afzonderlijk document bevestigd via SRU.");
  } else if (bron.type !== "ibabs-kalender" && metDatum.length >= 5 && uniekeDagen.size === 1) {
    statistieken.datumGelijk = true;
    codes.push("datum-gelijk");
    redenen.push(`Alle ${metDatum.length} berichten hebben dezelfde datum (${[...uniekeDagen][0]}); waarschijnlijk wordt de datum van de pagina gepakt in plaats van die van elk bericht.`);
  } else if (metDatum.length >= 2 && uniekeDagen.size === 1) {
    waarschuwingen.push(`Alle ${metDatum.length} berichten met datum hebben dezelfde dag (${[...uniekeDagen][0]}); controleer of dat klopt.`);
  }
  const nu = Date.now();
  statistieken.toekomst = metDatum.filter((b) => new Date(b.gepubliceerdOp).getTime() > nu + 12 * 3600 * 1000).length;
  statistieken.agendaUitDatums = agendaUitDatums(geldig).reden;

  // Een directe feed heeft geen aparte referentielijst. De artikelproef volgt in voerBrontestUit.
  if (opties.feedModus) {
    const geslaagd = redenen.length === 0;
    const rustig = geslaagd && aantal < WEINIG_BERICHTEN;
    if (bron.type === "rss" && geldig.length) {
      const metInhoud = geldig.filter(b => b.tekstBron === "rss").length;
      const zelfstandig = geldig.filter(b => rssVolstaat(b, bron.detailSelector)).length;
      statistieken.rssZonderVerzoek = zelfstandig;
      waarschuwingen.push(`Bij ${zelfstandig} van ${geldig.length} berichten volstaan RSS-tekst en foto volgens de dagelijkse selectie. Dit bewijst niet dat alle tekst is overgenomen.`);
      statistieken.feedTekst = { totaal: geldig.length, metInhoud, detailGetest: false };
      waarschuwingen.push(`RSS bevat bij ${metInhoud} van ${geldig.length} berichten minstens ${LIJSTTEKST_GENOEG_TEKENS} tekens.`);
    }
    if (rustig) waarschuwingen.push(`Slechts ${aantal} bericht(en) in de feed; de bron krijgt rustig: true zodat de dagelijkse run dit niet als fout meldt.`);
    return { geslaagd, twijfel: false, rustig, aantal, redenen, waarschuwingen, codes, dekking: 1.0, ontbrekend: [], geldig, statistieken, feedModus: true };
  }

  let dekking = null;
  let ontbrekend = [];
  const verwacht = opties.verwacht || [];
  const totaalGezien = Number.isFinite(opties.totaalGezien) && opties.totaalGezien > 0 ? Math.floor(opties.totaalGezien) : null;
  if (totaalGezien) statistieken.totaalGezien = totaalGezien;

  if (verwacht.length > 0) {
    const gevondenSet = new Set(geldig.map((b) => normaliseerUrl(b.url)));
    const gevonden = verwacht.filter((v) => gevondenSet.has(normaliseerUrl(v.url)));
    ontbrekend = verwacht.filter((v) => !gevondenSet.has(normaliseerUrl(v.url)));
    dekking = gevonden.length / verwacht.length;
    statistieken.verwacht = verwacht.length;
    statistieken.gevondenVanVerwacht = gevonden.length;
    // Een feed levert meestal maar de nieuwste 10 of 20 berichten, terwijl de pagina er meer toont. Voor de dagelijkse
    // run (die alleen recente berichten ophaalt) is dat genoeg, mits de feed de NIEUWSTE berichten van de pagina
    // kloppend dekt: alle feed-items staan op de pagina, en de bovenste berichten van de pagina zitten er allemaal in.
    // Staat de pagina oudste-eerst, dan klopt dat niet en blijft de gewone eis gelden.
    const verwachtSet = new Set(verwacht.map((v) => normaliseerUrl(v.url)));
    const feedNieuwsteGedekt =
      dekking < MIN_DEKKING &&
      bron.type === "rss" &&
      gevonden.length >= MIN_FEED_NIEUWSTE &&
      geldig.every((b) => verwachtSet.has(normaliseerUrl(b.url))) &&
      verwacht.slice(0, gevonden.length).every((v) => gevondenSet.has(normaliseerUrl(v.url)));
    if (feedNieuwsteGedekt) {
      statistieken.dekkingFeedNieuwste = true;
      codes.push("dekking-feed-nieuwste");
      waarschuwingen.push(
        `De feed bevat de ${gevonden.length} nieuwste van de ${verwacht.length} berichten op de pagina. Dat is genoeg voor de dagelijkse run, die alleen recente berichten ophaalt; oudere berichten staan alleen op de pagina zelf.`
      );
    } else if (dekking < MIN_DEKKING) {
      // Eerst per scope kijken: vindt de methode vrijwel alle berichten onder het pad van de lijstpagina, en ontbreken alleen
      // berichten van daarbuiten (doorgeplaatst van een andere site of rubriek), dan is de lijst van deze bron wel volledig.
      const scope = bepaalScope(verwacht, siteUrl);
      const scopeGevonden = scope ? scope.binnen.filter((v) => gevondenSet.has(normaliseerUrl(v.url))).length : 0;
      const scopeDekking = scope && scope.binnen.length ? scopeGevonden / scope.binnen.length : 0;
      if (scope && scope.binnen.length >= MIN_SCOPE_AANTAL && scope.buiten.length > 0 && scopeDekking >= MIN_DEKKING) {
        statistieken.scopeBinnen = scope.binnen.length;
        statistieken.scopeBuiten = scope.buiten.length;
        statistieken.dekkingScope = scopeDekking;
        codes.push("dekking-scope");
        waarschuwingen.push(
          `Deze methode vindt ${gevonden.length} van de ${verwacht.length} berichten die Gemini op de pagina ziet, maar wel ${scopeGevonden} van de ${scope.binnen.length} onder ${lijstPadVan(siteUrl)}. De ${scope.buiten.length} andere staan elders op de site (waarschijnlijk doorgeplaatst, bijvoorbeeld landelijk nieuws) en horen niet bij deze bron.`
        );
      } else {
        codes.push("dekking-laag");
        redenen.push(`Deze methode vindt ${gevonden.length} van de ${verwacht.length} berichten die Gemini op de pagina ziet (minimaal ${Math.round(MIN_DEKKING * 100)}% nodig).`);
      }
    }
    // Pagina 1 met pagina 1 vergelijken: leest de scraper meerdere pagina's (een archief), dan zijn de extra berichten geen
    // menu-items, en telt alleen wat de eerste pagina oplevert.
    const verloop = paginaVerloopVan(bron.id);
    const gepagineerd = Boolean(verloop && verloop.paginas > 1 && verloop.eerstePagina);
    const vergelijkAantal = gepagineerd ? verloop.eerstePagina : aantal;
    if (gepagineerd) statistieken.paginas = verloop.paginas;
    if (SELECTOR_TYPES.includes(bron.type) && !bron.paginering && verwacht.length < 50 && vergelijkAantal > verwacht.length * 2 + 3) {
      waarschuwingen.push(`Het recept vindt ${vergelijkAantal} items${gepagineerd ? " op de eerste pagina" : ""}, Gemini ziet er maar ${verwacht.length}. Mogelijk worden ook menu- of zijbalk-items meegenomen.`);
    }
    const padKandidaten = opties.padKandidaten || [];
    if (padKandidaten.length >= 6) {
      const padGevonden = padKandidaten.filter((u) => gevondenSet.has(u)).length;
      const dekkingPad = padGevonden / padKandidaten.length;
      statistieken.padKandidaten = padKandidaten.length;
      statistieken.padDekking = dekkingPad;
      const padLijktOpBerichten = padKandidaten.length <= verwacht.length * 1.5 + 3;
      if (dekkingPad < PADKANDIDATEN_MAX_DEKKING && padKandidaten.length >= PADKANDIDATEN_MIN_AANTAL && padLijktOpBerichten) {
        codes.push("pad-dekking-laag");
        redenen.push(
          `Het recept vindt maar ${padGevonden} van de ${padKandidaten.length} links onder hetzelfde pad als de lijstpagina (${Math.round(dekkingPad * 100)}%). Dat zijn er bijna net zoveel als Gemini ziet, dus dit lijken echte berichtlinks: het recept mist waarschijnlijk een groot deel van de lijst.`
        );
      } else if (dekkingPad < PADKANDIDATEN_MAX_DEKKING) {
        waarschuwingen.push(
          `Op de pagina staan ${padKandidaten.length} links onder hetzelfde pad, het recept vindt er ${padGevonden}. Mogelijk mist het recept een deel van de lijst (of het zijn categorie- en filterlinks).`
        );
      }
    }
    if (totaalGezien && totaalGezien > verwacht.length * 1.5) {
      waarschuwingen.push(
        `Gemini zegt ${totaalGezien} berichten op de pagina te zien, maar noemde er ${verwacht.length} bij naam. Het recept is getest tegen die ${verwacht.length}; of het de andere ${totaalGezien - verwacht.length} ook vindt, is niet bewezen.`
      );
    }
  } else if (SELECTOR_TYPES.includes(bron.type) && aantal < WEINIG_BERICHTEN) {
    redenen.push(
      `Een selector-recept dat maar ${aantal} bericht(en) vindt, kan zonder referentielijst van Gemini niet gecontroleerd worden (toeval is dan niet uit te sluiten).`
    );
  }

  let twijfel = false;
  if (opties.zonderReferentie && verwacht.length === 0) {
    twijfel = true;
    waarschuwingen.push(
      `Gemini gaf geen lijst van berichten op de pagina (bijvoorbeeld omdat de berichten met JavaScript worden geladen). Daardoor is niet bewezen dat deze methode alle berichten vindt.`
    );
  }
  if (opties.paginaLinks && verwacht.length === 0) {
    const opPagina = geldig.filter((b) => opties.paginaLinks.has(normaliseerUrl(b.url))).length;
    statistieken.opPagina = opPagina;
    if (opPagina === 0) {
      twijfel = true;
      waarschuwingen.push(
        `Geen enkel bericht uit deze bron staat als link op de opgegeven pagina. Het kan een feed of API zijn die niet bij deze pagina hoort (bijvoorbeeld een algemene blog-feed naast een agenda).`
      );
    }
  }

  const geslaagd = redenen.length === 0;
  const rustig = geslaagd && aantal < WEINIG_BERICHTEN;
  if (rustig) waarschuwingen.push(`Slechts ${aantal} bericht(en) gevonden; de bron krijgt rustig: true zodat de dagelijkse run dit niet als fout meldt.`);

  return { geslaagd, twijfel: geslaagd && twijfel, rustig, aantal, redenen, waarschuwingen, codes, dekking, ontbrekend, geldig, statistieken };
}

// Hoe vaak plaatst deze bron, volgens de datums die we hebben? Voor een rustige bron zegt "niets binnen het venster"
// niets; voor een kapotte wel. Daarom meten we hoe oud het nieuwste bericht is en hoeveel dagen er gemiddeld tussen de
// berichten zitten (alleen met minstens drie datums).
function bepaalRitme(geldig) {
  const tijden = (geldig || [])
    .map((b) => (b.gepubliceerdOp ? Date.parse(b.gepubliceerdOp) : NaN))
    .filter(Number.isFinite)
    .sort((a, b) => b - a);
  if (tijden.length === 0) return null;
  const dag = 24 * 3600 * 1000;
  return {
    metDatum: tijden.length,
    nieuwsteDagen: Math.max(0, Math.floor((Date.now() - tijden[0]) / dag)),
    tussenpoosDagen: tijden.length >= 3 ? (tijden[0] - tijden[tijden.length - 1]) / dag / (tijden.length - 1) : null,
  };
}

/** Een zin over het ritme van de bron, voor onder de waarschuwing dat er niets binnen het venster valt. */
function beschrijfRitme(ritme) {
  if (!ritme) return "";
  const nieuwste = `Het nieuwste bericht is ${ritme.nieuwsteDagen} dag(en) oud`;
  if (ritme.tussenpoosDagen === null) return `${nieuwste}.`;
  const tussen = ritme.tussenpoosDagen < 1 ? "meerdere per dag" : `gemiddeld ongeveer één per ${Math.round(ritme.tussenpoosDagen)} dag(en)`;
  const rustig = ritme.nieuwsteDagen <= Math.max(14, ritme.tussenpoosDagen * 3);
  return `${nieuwste} en er verschijnt ${tussen}${rustig ? ": een rustige bron, niet per se een kapotte." : ": dat is langer dan je bij dit ritme verwacht, controleer of de bron nog actief is."}`;
}

function telBinnenVenster(oordeel, bron) {
  const geldig = oordeel.geldig || [];
  const vandaag = vandaagAmsterdam();
  const binnen = geldig.filter((b) => {
    if (bron.soort !== "agenda") return binnenVenster(b.gepubliceerdOp, bron, b.eindDatum);
    const start = kalenderdagAmsterdam(b.gepubliceerdOp);
    const eind = kalenderdagAmsterdam(b.eindDatum) || start;
    return start && eind >= vandaag && dagVerschil(vandaag, start) <= AGENDA_VOORUIT_DAGEN;
  }).length;
  const vensterTekst =
    bron.soort === "agenda"
      ? `het agenda-venster (vandaag tot en met ${AGENDA_VOORUIT_DAGEN} dagen vooruit, inclusief lopende evenementen)`
      : `het leeftijdsvenster (maximaal ${vensterDagenVoor(bron)} dagen oud)`;
  return { binnen, totaal: geldig.length, vensterTekst, ritme: bepaalRitme(geldig) };
}

function kiesSteekproef(lijst, aantal) {
  if (lijst.length <= aantal) return lijst.map((_, i) => i);
  const indexen = new Set();
  for (let i = 0; i < aantal; i++) indexen.add(Math.round((i * (lijst.length - 1)) / (aantal - 1)));
  return [...indexen];
}

// Types waarvan de scraper de tekst zelf levert (zelfde lijst als GEEN_TEKSTOPHAAL_TYPES in basis/gedeeld.js).
const TYPES_MET_EIGEN_TEKST_STANDAARD = new Set(["ibabs", "ibabs-dashboard", "moties", "schriftelijke-vragen", "camera", "ted", "tenderned", "stroomstoringen"]);
function typeMetEigenTekst(type) {
  try {
    return require("../basis/gedeeld").GEEN_TEKSTOPHAAL_TYPES.has(type);
  } catch {
    return TYPES_MET_EIGEN_TEKST_STANDAARD.has(type);
  }
}

async function controleerTekst(oordeel, bron, opties = {}) {
  const rss = bron.type === "rss" && bron.soort !== "agenda";
  const indexen = kiesSteekproef(oordeel.geldig, opties.feedModus ? 3 : TEKST_STEEKPROEF);
  const monsters = indexen.map((i) => ({
    ...oordeel.geldig[i],
    bronId: bron.id,
    ...(bron.detailSelector ? { detailSelector: bron.detailSelector } : {}),
    ...(bron.foto && bron.foto.route ? { fotoRoute: bron.foto.route } : {}),
  }));
  const lees = opties.haalTekst || haalArtikelTekst;
  const artikelen = new Map();
  let aanvragen = 0;
  const haalTekst = async (url, instellingen) => {
    aanvragen++;
    const uit = await lees(url, rss ? { ...instellingen, maxTekens: 150_000 } : instellingen);
    if (uit?.tekst?.length >= MIN_TEKST_TEKENS) artikelen.set(url, uit.tekst);
    return uit;
  };
  // Bronnen met een eigen tekstmethode (iBabs leest de pdf zelf, moties, camera, ...) of zonder tekstophalen
  // krijgen de tekst die hun scraper al meegeeft; er wordt dan niets bijgehaald dat die tekst overschrijft.
  const eigenTekst = typeMetEigenTekst(bron.type) || bron.geenTekstOphalen === true;
  const { perBron } = await vulBerichtenAanMetTekst(monsters, {
    nietOphalen: () => eigenTekst,
    haalTekst,
    log: { warn: () => {} },
    parallel: 1,
    pauzeMs: opties.tekstPauzeMs ?? 300,
  });
  const s = perBron[bron.id] || { totaal: monsters.length, metTekst: 0, metFoto: 0, opgehaald: 0, geenTekst: 0, fouten: 0, overgeslagen: 0 };

  let metTekst = 0;
  if (bron.type === "rss" && bron.soort !== "agenda") {
    const gelijk = t => String(t || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    let volledig = 0, viaArtikel = 0;
    for (const i of indexen) {
      const origineel = oordeel.geldig[i];
      const tekst = artikelen.get(origineel.url);
      if (rssVolstaat(origineel, bron.detailSelector)) volledig++;
      else if (tekst && gelijk(tekst) && gelijk(origineel.samenvatting).includes(gelijk(tekst))) volledig++;
      else if (tekst) viaArtikel++;
    }
    const totaal = indexen.length;
    oordeel.statistieken.rssControle = { totaal, aanvragen, metVolledigeFeed: volledig, viaArtikel,
      onbevestigd: totaal - volledig - viaArtikel, volledig: totaal > 0 && volledig === totaal };
    oordeel.waarschuwingen.push(`RSS-steekproef van ${totaal} berichten. ${volledig} met overeenkomende tekst of bewezen tekstvak, ${viaArtikel} met afzonderlijke artikeltekst, ${totaal - volledig - viaArtikel} onbevestigd.`);
    const proef = require("../basis/publicatietijd").toetsFeed(monsters);
    if (proef.bewezen) {
      oordeel.rssKlok = "Europe/Amsterdam";
      oordeel.waarschuwingen.push("Nederlandse kloktijd als UTC in " + proef.aantal + " verschillende artikelkoppen.");
    }
  }
  monsters.forEach((m, i) => {
    const tekens = (m.samenvatting || "").length;
    oordeel.geldig[indexen[i]].tekstTekens = tekens;
    oordeel.geldig[indexen[i]].foto = m.foto || oordeel.geldig[indexen[i]].foto || null;
    if (tekens >= MIN_TEKST_TEKENS) metTekst++;
  });
  const steekproef = monsters.length;
  const dekking = steekproef ? metTekst / steekproef : 0;
  oordeel.tekstDekking = dekking;
  oordeel.tekstTekst = `${metTekst} van ${steekproef} met tekst (steekproef)`;
  oordeel.statistieken.artikelPaginasMetTekst = artikelen.size;
  oordeel.statistieken.tekst = { steekproef, metTekst, opgehaald: s.opgehaald, geenTekst: s.geenTekst, fouten: s.fouten, overgeslagen: s.overgeslagen };

  const fotoDekking = steekproef ? s.metFoto / steekproef : 0;
  oordeel.fotoDekking = fotoDekking;
  oordeel.fotoTekst = `${s.metFoto} van ${steekproef} met foto (steekproef)`;
  oordeel.statistieken.foto = { steekproef, metFoto: s.metFoto };
  if (steekproef > 0 && s.metFoto === 0 && !(bron.foto && bron.foto.geen)) {
    oordeel.waarschuwingen.push(`Geen enkele foto in de steekproef van ${steekproef} bericht(en). De feed toont voor deze bron dan een grijs vak met een fotootje-icoon; dat is geen fout, maar wel een gemis.`);
  } else if (steekproef > 0 && fotoDekking < 0.5) {
    oordeel.waarschuwingen.push(`Slechts ${s.metFoto} van de ${steekproef} berichten in de steekproef hebben een foto; de rest krijgt een grijs vak in de feed.`);
  }

  // Echte controle op een paar foto's (alleen als de aanroeper dat vraagt: het kost verzoeken naar de beeldserver): geeft de
  // url een afbeelding terug? Een foto die er goed uitziet maar niets oplevert, valt hier op.
  if (opties.fotoControle) {
    const urls = monsters.map((m) => m.foto).filter(Boolean);
    if (urls.length > 0) {
      const controle = typeof opties.fotoControle === "function" ? opties.fotoControle : controleerFotos;
      try {
        const uitslag = await controle(urls, { referer: bron.url, maximaal: 3 });
        oordeel.statistieken.foto.gecontroleerd = uitslag.gecontroleerd;
        oordeel.statistieken.foto.werkend = uitslag.ok;
        if (uitslag.gecontroleerd > 0 && uitslag.ok < uitslag.gecontroleerd) {
          const fouten = (uitslag.resultaten || []).filter((r) => !r.ok);
          oordeel.fotoOngeldig = true;
          oordeel.codes = [...(oordeel.codes || []), "foto-ongeldig"];
          oordeel.waarschuwingen.push(
            `${uitslag.gecontroleerd - uitslag.ok} van de ${uitslag.gecontroleerd} gecontroleerde foto-urls geeft geen afbeelding terug (${fouten.map((f) => `${f.reden}: ${f.url}`).slice(0, 2).join("; ")}). De foto's in de feed worden dan een grijs vak.`
          );
        }
      } catch (fout) {
        oordeel.waarschuwingen.push(`De foto-controle kon niet worden uitgevoerd (${fout.message}).`);
      }
    }
  }

  // Een mislukte aanvraag bewijst niet dat de site geen artikeltekst aanbiedt.
  // Houd de bewezen tekstdekking aan wanneer de overige pagina's wél volstaan.
  const onvolledig = s.fouten > 0 || s.overgeslagen > 0;
  if (onvolledig) {
    const redenen = beschrijfFouten(s.foutredenen);
    if (redenen) oordeel.statistieken.tekst.foutredenen = s.foutredenen;
    if (s.rssNaFout) oordeel.waarschuwingen.push(s.rssNaFout + " berichten behouden RSS-tekst na artikeluitval. De volledige inhoud is niet bevestigd.");
    const melding = `Artikelcontrole onvolledig. Van ${steekproef} pagina's mislukten er ${s.fouten}${redenen ? " (" + redenen + ")" : ""}, ${s.overgeslagen} overgeslagen.`;
    oordeel.codes = [...(oordeel.codes || []), "artikelcontrole-onvolledig"];
    if (dekking < MIN_TEKST_DEKKING) {
      oordeel.infra = true;
      oordeel.geslaagd = oordeel.twijfel = oordeel.rustig = oordeel.alleenTekstFout = false;
      oordeel.redenen.push(melding + " De berichtpagina's waren niet allemaal bereikbaar. De tekstdekking is niet bewezen.");
      return oordeel;
    }
    oordeel.waarschuwingen.push(melding);
  }
  if (dekking >= MIN_TEKST_DEKKING) return oordeel;

  const details = [];
  if (s.geenTekst) details.push(`${s.geenTekst} pagina('s) zonder bruikbare tekst (bijvoorbeeld met JavaScript opgebouwd of een pdf)`);
  if (s.fouten) details.push(`${s.fouten} niet op te halen`);
  oordeel.geslaagd = false;
  oordeel.twijfel = false;
  oordeel.rustig = false;
  // Als dit de ENIGE reden is (de lijst zelf is in orde), kan de bron als "alleen kop en link" worden toegevoegd.
  oordeel.alleenTekstFout = oordeel.redenen.length === 0;
  oordeel.codes = [...(oordeel.codes || []), "tekst-ontbreekt"];
  oordeel.redenen.push(
    `Te weinig berichten leveren bruikbare tekst op: ${oordeel.tekstTekst}, minimaal ${Math.round(MIN_TEKST_DEKKING * 100)}% met ${MIN_TEKST_TEKENS} tekens of meer nodig${details.length ? ` (${details.join(", ")})` : ""}. Gemini zou van deze bron vooral titels zien en kan het gevolg voor mensen dan niet beoordelen.`
  );
  return oordeel;
}

async function testBron(bron, opties = {}) {
  if (bron.ophaalroute === "chromium") {
    const { metChromium } = require("../basis/chromium-ophalen");
    return metChromium(bron, sessie => voerBrontestUit(bron, { ...opties, haalTekst: sessie.haalTekst }));
  }
  return voerBrontestUit(bron, opties);
}

async function voerBrontestUit(bron, opties) {
  let berichten;
  if (bron && bron.id) wisPaginaVerloop(bron.id);
  try {
    let legeFeed;
    let weekrooster = false;
    let filter;
    let kalender;
    berichten = await draaiScraper(bron, {
      haalHtml: opties.haalHtml, nu: opties.nu,
      bijKalender(verslag) { kalender = verslag; },
      bijLegeFeed(cacheLeeftijdSec, cacheDuurSec) { legeFeed = { cacheLeeftijdSec, cacheDuurSec }; },
      bijWeekrooster() { weekrooster = true; },
      bijLeegFilter(code, reden) { filter = { code, reden }; },
    });
    if (kalender?.fout) {
      return { ...beoordeelResultaat(bron, berichten, opties), geslaagd: false, uitgesteld: true,
        codes: ["kalender-onvolledig"], redenen: ["Onvolledige evenementenkalender. " + kalender.fout] };
    }
    if (kalender?.mislukt && (kalender.mislukt.length || !berichten.length)) {
      const mist = kalender.mislukt.length > 0;
      return { ...beoordeelResultaat(bron, berichten, opties), geslaagd: false, uitgesteld: true,
        codes: [mist ? "kalender-onvolledig" : "kalender-leeg"],
        redenen: [mist ? "Kalender niet volledig gelezen voor " + kalender.mislukt.join(", ") : "Kalender gelezen zonder vergaderingen om te testen."] };
    }
    if (filter && !berichten.length) {
      return { ...beoordeelResultaat(bron, berichten, opties), uitgesteld: true,
        codes: [filter.code], redenen: [filter.reden] };
    }
    if (weekrooster && !berichten.length) {
      return { ...beoordeelResultaat(bron, berichten, opties), uitgesteld: true,
        codes: ["weekrooster"], redenen: [require("../basis/weekrooster").uitleg] };
    }
    if (legeFeed && !berichten.length) {
      const oordeel = beoordeelResultaat(bron, berichten, opties);
      const leeftijd = legeFeed.cacheLeeftijdSec;
      const duur = Number.isSafeInteger(legeFeed.cacheDuurSec) ? " Opgegeven cacheduur " + legeFeed.cacheDuurSec + " seconden." : "";
      const cache = Number.isSafeInteger(leeftijd) ? " De cache meldt een antwoord van " + leeftijd + " seconden oud." : "";
      return { ...oordeel, uitgesteld: true, codes: ["feed-leeg"],
        redenen: ["De feed is leesbaar maar bevat geen berichten. Probeer het opnieuw zodra er een bericht verschijnt." + cache + duur] };
    }
  } catch (fout) {
    const label = foutLabel(fout);
    const verbinding = verbindingsfout(fout);
    const infra = !!verbinding || isNetwerkFout(fout) || fout.onverwachteHtml === true || fout.controleSignaal === true ||
      /^(?:HTTP (?:401|403|408|429|5\d\d)|time-out|ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT)$/.test(label);
    return {
      geslaagd: false,
      infra,
      ...(verbinding ? { verbinding } : {}),
      ...(bron.type === "ibabs-kalender" || fout.controleSignaal || fout.rssStap || fout.blokkade?.soort === "anubis-uitdaging" ? { uitgesteld: true } : {}),
      twijfel: false,
      rustig: false,
      aantal: 0,
      codes: [fout.rssStap ? "rss-" + fout.rssStap.toLowerCase() : infra ? "site-onbereikbaar" : "scraper-fout", ...(label !== "onbekend" ? [(fout.fase || "lijst") + "-" + label.toLowerCase().replace(/ /g, "-")] : [])],
      redenen: [
        verbinding ? omschrijving(verbinding) + " De ophaalmethode kon niet worden beoordeeld." :
        fout.onverwachteHtml || fout.controleSignaal
          ? fout.message
          : infra
          ? `De pagina was tijdens het testen niet bereikbaar (${fout.message}${oorzaakTekst(fout)}). Dit zegt niets over het recept zelf.`
          : `De scraper zelf gaf een fout: ${fout.message}`,
      ],
      waarschuwingen: [],
      dekking: null,
      ontbrekend: [],
      geldig: [],
      statistieken: { ruw: 0, geldig: 0 },
    };
  }
  let detail = null;
  if (bron.datumVanDetail) detail = await vulSteekproef(berichten, { haalHtml: opties.haalHtml, pauzeMs: opties.tekstPauzeMs });
  else if (Array.isArray(bron.datumAanvullen) && bron.datumAanvullen.includes("detail")) {
    detail = await vulSteekproefAanvullend(berichten, { haalHtml: opties.haalHtml, pauzeMs: opties.tekstPauzeMs });
  }
  const oordeel = beoordeelResultaat(bron, berichten, opties);
  if (bron.soort !== "agenda") {
    const klok = require("../basis/publicatietijd");
    const meting = klok.meet(berichten);
    oordeel.statistieken.publicatie = meting;
    if (meting.toekomst) oordeel.waarschuwingen.push(meting.toekomst + " publicatietijd(en) liggen na de ophaaltijd. Controleer de tijdzone.");
    if (bron.type === "rss" && klok.toetsFeed(berichten).bewezen) oordeel.rssKlok = "Europe/Amsterdam";
  }
  if (detail && detail.steekproef > 0 && detail.fouten === detail.steekproef) oordeel.infra = true;
  // Een uitdrukkelijk aangeleverde feed kan als lijst werken ook wanneer
  // detailpagina’s onbereikbaar zijn. Rapporteer het tekstbewijs afzonderlijk.
  if (oordeel.geslaagd && opties.feedModus && bron.type === "rss" && bron.soort !== "agenda" && !opties.zonderTekstControle) {
    const proef = { ...oordeel, redenen: [], waarschuwingen: [], statistieken: {} };
    await controleerTekst(proef, bron, opties);
    oordeel.statistieken.rssControle = proef.statistieken.rssControle;
    oordeel.statistieken.feedTekst.detailGetest = proef.statistieken.rssControle.aanvragen > 0;
    oordeel.waarschuwingen.push(...proef.waarschuwingen);
  }
  if (oordeel.geslaagd && bron.type !== "ibabs-kalender" && !opties.zonderTekstControle && !opties.feedModus) {
    try {
      await controleerTekst(oordeel, bron, opties);
    } catch (fout) {
      oordeel.geslaagd = false;
      oordeel.infra = true;
      oordeel.codes = [...(oordeel.codes || []), "artikelcontrole-onvolledig"];
      oordeel.redenen.push(`De tekstcontrole kon niet worden uitgevoerd (${foutLabel(fout)}). De tekstdekking is niet bewezen.`);
    }
  }
  const bewijs = oordeel.statistieken.rssControle;
  if (bewijs && bewijs.onbevestigd > 0) {
    oordeel.onbewezen = true;
    oordeel.waarschuwingen.push("Volledige artikeltekst ontbreekt in een deel van de RSS-steekproef.");
  }
  return oordeel;
}

function voorbeeldRegels(oordeel, aantal = 3) {
  return oordeel.geldig
    .slice(0, aantal)
    .map((b, i) => {
      const delen = [`datum: ${kalenderdagAmsterdam(b.gepubliceerdOp) || "geen"}`];
      if (b.publicatie) delen.push(b.publicatie.precisie === "dag" ? "geen kloktijd" :
        "tijd: " + new Date(b.gepubliceerdOp).toLocaleTimeString("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit" }) + " NL");
      if (b.tekstTekens !== undefined) delen.push(`tekst: ${b.tekstTekens} tekens`);
      delen.push(`foto: ${b.foto ? "ja" : "nee"}`);
      return `  ${i + 1}. "${b.titel}" (${delen.join(", ")}) ${b.url}`;
    });
}

module.exports = {
  normaliseerUrl,
  lijstPadVan,
  bepaalScope,
  MIN_SCOPE_AANTAL,
  registreerbaarDomein,
  draaiScraper,
  beoordeelResultaat,
  testBron,
  controleerTekst,
  telBinnenVenster,
  bepaalRitme,
  beschrijfRitme,
  voorbeeldRegels,
  MIN_DEKKING,
  TEKST_STEEKPROEF,
  MIN_TEKST_TEKENS,
  MIN_TEKST_DEKKING,
  WEINIG_BERICHTEN,
  SELECTOR_TYPES,
};
