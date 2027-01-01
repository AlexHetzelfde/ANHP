// valideer-bronnen.js
//
// Controleert de scrapers in de bronbestanden van alle gemeenten (gemeenten/*/bronnen/ en
// _regio) op fouten vóór elke commit. Bronnen met een eigen scraper worden niet gecontroleerd.
//
// Sinds de "schone tekst"-ronde (2026-10-13): "detailSelector" wordt
// gevalideerd als geldige CSS-selector (of null/weggelaten).
//
// Sinds de "id-titels-en-bronkwaliteit"-ronde (2026-10-16):
//  - paginering.soort "geen" wordt geaccepteerd: bronnen die alleen pagina 1
//    willen lezen (zoals wetenregelgeving) kunnen dat expliciet aangeven.
//    Zonder deze toevoeging faalde valideer-bronnen.js op die configuratie.

const cheerio = require("cheerio");
// Alle gemeenten en _regio, niet alleen de standaardgemeente: een bron in een andere map moet ook gecontroleerd worden.
const bronnen = require("../basis/gemeenten").gewoneBronnenAlle();
const { geldigeTypes, scraperVoorType } = require("../scrapers/scraper-register");
const { normaliseerUrl, registreerbaarDomein } = require("./bron-poort");

function geldigeCssSelector(selector) {
  try {
    cheerio.load("<div></div>")(selector);
    return true;
  } catch {
    return false;
  }
}

function valideerBronnen(lijst) {
  const fouten = [];
  const gezienIds = new Map();
  const gezienUrls = new Map();

  lijst.forEach((bron, i) => {
    const label = bron.id || `(bron zonder id, positie ${i})`;

    if (!bron.id) {
      fouten.push(`${label}: mist een "id".`);
    } else if (gezienIds.has(bron.id)) {
      fouten.push(`"${bron.id}" komt dubbel voor (posities ${gezienIds.get(bron.id)} en ${i}) — welke van de twee draait, is dan afhankelijk van toeval/volgorde.`);
    } else {
      gezienIds.set(bron.id, i);
    }

    if (!bron.type) {
      fouten.push(`${label}: mist een "type".`);
    } else if (!scraperVoorType(bron.type)) {
      fouten.push(`${label}: type "${bron.type}" bestaat niet. Geldige types: ${geldigeTypes().join(", ")}.`);
    }

    if (!bron.url) {
      fouten.push(`${label}: mist een "url".`);
    } else {
      try {
        const parsed = new URL(bron.url);
        if (!["http:", "https:"].includes(parsed.protocol)) {
          fouten.push(`${label}: url "${bron.url}" is geen http(s)-adres.`);
        } else {
          const genormaliseerd = normaliseerUrl(bron.url);
          if (gezienUrls.has(genormaliseerd)) {
            fouten.push(`${label}: dezelfde url als bron "${gezienUrls.get(genormaliseerd)}" (${genormaliseerd}) — de pagina wordt dubbel opgehaald. Haal een van de twee weg.`);
          } else {
            gezienUrls.set(genormaliseerd, bron.id || label);
          }
        }
      } catch {
        fouten.push(`${label}: url "${bron.url}" is geen geldige url.`);
      }
    }

    if (bron.ontdekUrl !== undefined && bron.ontdekUrl !== null) {
      try {
        const ontdek = new URL(bron.ontdekUrl);
        if (!["http:", "https:"].includes(ontdek.protocol)) {
          fouten.push(`${label}: "ontdekUrl" moet een http(s)-adres zijn.`);
        } else if (!registreerbaarDomein(bron.url) || registreerbaarDomein(bron.url) !== registreerbaarDomein(bron.ontdekUrl)) {
          fouten.push(`${label}: "ontdekUrl" moet bij hetzelfde domein horen als de scraper-url.`);
        }
      } catch {
        fouten.push(`${label}: "ontdekUrl" is geen geldige http(s)-url.`);
      }
    }

    if (bron.rssTekstSelector !== undefined && (bron.type !== "rss" ||
        typeof bron.rssTekstSelector !== "string" || !bron.rssTekstSelector.trim() || !geldigeCssSelector(bron.rssTekstSelector))) {
      fouten.push(`${label}: rssTekstSelector vereist een RSS-bron en een geldige CSS-selector.`);
    }
    if (bron.detailSelector !== undefined && bron.detailSelector !== null) {
      if (typeof bron.detailSelector !== "string" || !bron.detailSelector.trim()) {
        fouten.push(`${label}: "detailSelector" moet een niet-lege CSS-selector zijn (${JSON.stringify(bron.detailSelector)}).`);
      } else if (!geldigeCssSelector(bron.detailSelector)) {
        fouten.push(`${label}: "detailSelector" is geen geldige CSS-selector (${JSON.stringify(bron.detailSelector)}).`);
      }
    }

    if (bron.reserveLijst !== undefined) {
      if (!require("../basis/reservelijst").geldig(bron, bron.reserveLijst)) {
        fouten.push(label + ": ongeldige reservelijst, controleer methode en herkomst.");
      } else {
        const reserve = { id: label + " (reserve)", ...bron.reserveLijst };
        fouten.push(...valideerBronnen([reserve]));
      }
    }

    if (bron.berichtSelector !== undefined && bron.berichtSelector !== null) {
      if (typeof bron.berichtSelector !== "string" || !bron.berichtSelector.trim()) {
        fouten.push(`${label}: "berichtSelector" moet een niet-lege CSS-selector zijn (${JSON.stringify(bron.berichtSelector)}).`);
      } else if (!geldigeCssSelector(bron.berichtSelector)) {
        fouten.push(`${label}: "berichtSelector" is geen geldige CSS-selector (${JSON.stringify(bron.berichtSelector)}).`);
      }
    }

    if (bron.type === "gemini-recept" && !bron.selectors) {
      fouten.push(`${label}: type "gemini-recept" maar geen "selectors" aanwezig — deze bron zou 0 berichten opleveren.`);
    }

    if (bron.type === "moties" && !/Reports\/Details\/[a-f0-9-]{36}/i.test(bron.url || "")) {
      fouten.push(`${label}: type "moties" heeft een iBabs-rapport-url nodig (…/Reports/Details/<id>) — deze bron zou 0 berichten opleveren.`);
    }

    if (bron.type === "ibabs") {
      if (!/Reports\/Details\/[a-f0-9-]{36}/i.test(bron.url || "")) {
        fouten.push(`${label}: type "ibabs" heeft een iBabs-rapport-url nodig (…/Reports/Details/<id>) — deze bron zou 0 berichten opleveren.`);
      }
      const cfg = bron.ibabs;
      if (cfg !== undefined) {
        if (!cfg || typeof cfg !== "object" || !Array.isArray(cfg.kolommen) || cfg.kolommen.length === 0 || cfg.kolommen.some((k) => !k || typeof k.data !== "string" || !k.data)) {
          fouten.push(`${label}: "ibabs.kolommen" moet een lijst zijn van objecten met een "data"-naam.`);
        } else {
          if (cfg.titelVeld !== undefined && (typeof cfg.titelVeld !== "string" || !cfg.titelVeld)) fouten.push(`${label}: "ibabs.titelVeld" moet een veldnaam zijn.`);
          if (cfg.sorteerRichting !== undefined && !["asc", "desc"].includes(cfg.sorteerRichting)) fouten.push(`${label}: "ibabs.sorteerRichting" moet asc of desc zijn.`);
          if (cfg.sorteerKolom !== undefined && !cfg.kolommen.some((k) => k.data === cfg.sorteerKolom)) fouten.push(`${label}: "ibabs.sorteerKolom" (${JSON.stringify(cfg.sorteerKolom)}) staat niet in de kolommen.`);
          for (const lijstNaam of ["datumVelden", "samenvattingVelden"]) {
            if (cfg[lijstNaam] !== undefined && (!Array.isArray(cfg[lijstNaam]) || cfg[lijstNaam].some((v) => typeof v !== "string"))) fouten.push(`${label}: "ibabs.${lijstNaam}" moet een lijst met veldnamen zijn.`);
          }
        }
      }
    }
    for (const vlag of ["datumZonderJaar", "datumVanDetail", "datumUitUrl", "geenTekstOphalen", "onbevestigd"]) {
      if (bron[vlag] !== undefined && typeof bron[vlag] !== "boolean") fouten.push(`${label}: "${vlag}" moet true of false zijn.`);
    }
    // Velden die "Bron toevoegen" vastlegt na bewijs (zie foto-routes.js, blokkade.js en eerste-run-rapport.js).
    if (bron.datumUitUrl === true && ![ "generieke-lijst", "gemini-recept" ].includes(bron.type)) {
      fouten.push(`${label}: "datumUitUrl" kan niet bij type "${bron.type}" (alleen generieke-lijst en gemini-recept lezen de datum uit de url).`);
    }
    if (bron.datumUitUrl === true && bron.datumVanDetail === true) {
      fouten.push(`${label}: "datumUitUrl" kan niet samen met "datumVanDetail": kies één datumroute.`);
    }
    if (bron.ophaalroute !== undefined && !["browser-headers", "anhp-user-agent", "relay", "firefox", "chromium"].includes(bron.ophaalroute)) {
      fouten.push(`${label}: "ophaalroute" moet "browser-headers", "anhp-user-agent", "relay", "firefox" of "chromium" zijn (${JSON.stringify(bron.ophaalroute)}).`);
    }
    if (bron.ophaalroute === "chromium" && (bron.type !== "generieke-lijst" || !bron.berichtSelector)) {
      fouten.push(`${label}: Chromium vereist een generieke lijst met berichtSelector.`);
    }
    if (bron.ophaalrouteDomeinen !== undefined) {
      if (!Array.isArray(bron.ophaalrouteDomeinen) || bron.ophaalrouteDomeinen.some((h) => typeof h !== "string" || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(h))) {
        fouten.push(`${label}: "ophaalrouteDomeinen" moet een lijst met geldige hostnamen zijn.`);
      } else if (bron.ophaalrouteDomeinen.length && !["firefox", "anhp-user-agent"].includes(bron.ophaalroute)) {
        fouten.push(`${label}: "ophaalrouteDomeinen" kan alleen samen met ophaalroute "firefox" of "anhp-user-agent".`);
      }
    }
    if (bron.browser !== undefined) {
      const b = bron.browser;
      if (!b || typeof b !== "object" || Array.isArray(b) || (b.meerLadenMax !== undefined && (!Number.isInteger(b.meerLadenMax) || b.meerLadenMax < 0 || b.meerLadenMax > 20))) {
        fouten.push(`${label}: "browser" moet een object zijn met "meerLadenMax" als geheel getal van 0 t/m 20.`);
      }
    }
    if (bron.foto !== undefined) {
      const f = bron.foto;
      const { ALLE_ROUTES } = require("../basis/foto-routes");
      if (!f || typeof f !== "object" || Array.isArray(f)) {
        fouten.push(`${label}: "foto" moet { route, dekking, gemeten } of { geen: true } zijn.`);
      } else if (f.geen === true) {
        if (f.route !== undefined) fouten.push(`${label}: "foto" kan niet tegelijk "geen" en een route hebben.`);
      } else if (!ALLE_ROUTES.includes(f.route)) {
        fouten.push(`${label}: "foto.route" moet een van ${ALLE_ROUTES.join(", ")} zijn (${JSON.stringify(f.route)}).`);
      }
    }
    if (bron.eersteRun !== undefined) {
      const e = bron.eersteRun;
      if (!e || typeof e !== "object" || !Number.isInteger(e.issue) || e.issue < 1 || (e.sinds !== undefined && Number.isNaN(Date.parse(e.sinds)))) {
        fouten.push(`${label}: "eersteRun" moet { issue: nummer, sinds: datum } zijn.`);
      }
    }
    if (bron.onbevestigdSinds !== undefined && Number.isNaN(Date.parse(bron.onbevestigdSinds))) {
      fouten.push(`${label}: "onbevestigdSinds" moet een datum zijn.`);
    }
    // Bronnen zonder datums (zie basis/eerste-gezien.js): alleen een lijst-scraper kan dit, en de basis moet een lijst url's zijn.
    if (bron.datumModus !== undefined) {
      if (bron.datumModus !== "eerste-gezien") fouten.push(`${label}: "datumModus" moet "eerste-gezien" zijn (${JSON.stringify(bron.datumModus)}).`);
      else if (!["generieke-lijst", "gemini-recept", "json-ld", "wordpress-html"].includes(bron.type)) fouten.push(`${label}: "datumModus" kan niet bij type "${bron.type}".`);
      else if (bron.soort === "agenda") fouten.push(`${label}: "datumModus" kan niet bij een agenda: daar telt de datum van het evenement.`);
    }
    // De datumketen (zie basis/detail-datum.js en basis/eerste-gezien.js): lijstdatum, dan de berichtpagina, dan de datum van de
    // eerste keer gezien. Alleen voor een lijst-scraper, nooit voor een agenda, en niet naast een andere datumroute.
    if (bron.datumAanvullen !== undefined) {
      const toegestaan = ["detail", "eerste-gezien"];
      if (!Array.isArray(bron.datumAanvullen) || bron.datumAanvullen.length === 0 || bron.datumAanvullen.some((s) => !toegestaan.includes(s))) {
        fouten.push(`${label}: "datumAanvullen" moet een lijst zijn met "detail" en/of "eerste-gezien" (${JSON.stringify(bron.datumAanvullen)}).`);
      } else if (![ "generieke-lijst", "gemini-recept", "json-ld", "wordpress-html" ].includes(bron.type)) {
        fouten.push(`${label}: "datumAanvullen" kan niet bij type "${bron.type}".`);
      } else if (bron.soort === "agenda") {
        fouten.push(`${label}: "datumAanvullen" kan niet bij een agenda: daar telt de datum van het evenement.`);
      } else if (bron.datumVanDetail === true || bron.datumModus !== undefined) {
        fouten.push(`${label}: "datumAanvullen" kan niet samen met "datumVanDetail" of "datumModus": kies één datumroute.`);
      }
    }
    if (bron.gezienBasis !== undefined) {
      const b = bron.gezienBasis;
      if (!b || typeof b !== "object" || !Array.isArray(b.urls) || b.urls.some((u) => typeof u !== "string") || (b.op !== undefined && Number.isNaN(Date.parse(b.op)))) {
        fouten.push(`${label}: "gezienBasis" moet { op: datum, urls: [url's] } zijn.`);
      } else if (bron.datumModus !== "eerste-gezien" && !(Array.isArray(bron.datumAanvullen) && bron.datumAanvullen.includes("eerste-gezien"))) {
        fouten.push(`${label}: "gezienBasis" hoort alleen bij datumModus "eerste-gezien" of datumAanvullen met "eerste-gezien".`);
      }
    }

    if (bron.type === "json-api" && !(bron.json && bron.json.titelVeld && bron.json.linkVeld)) {
      fouten.push(`${label}: type "json-api" mist "json" met minstens "titelVeld" en "linkVeld" — deze bron zou 0 berichten opleveren.`);
    }
    if (bron.selectors !== undefined) {
      const sel = bron.selectors;
      if (!sel || typeof sel !== "object" || Array.isArray(sel)) {
        fouten.push(`${label}: "selectors" moet een object zijn.`);
      } else {
        for (const sleutel of ["itemSelector", "titelSelector", "linkSelector", "datumSelector", "samenvattingSelector", "fotoSelector"]) {
          const waarde = sel[sleutel];
          if (waarde === undefined || waarde === null || (sleutel === "linkSelector" && waarde === "self")) continue;
          if (typeof waarde !== "string" || !geldigeCssSelector(waarde)) fouten.push(`${label}: selectors.${sleutel} is geen geldige CSS-selector (${JSON.stringify(waarde)}).`);
        }
        for (const sleutel of ["datumAttribuut", "fotoAttribuut"]) {
          const waarde = sel[sleutel];
          if (waarde === undefined || waarde === null) continue;
          if (typeof waarde !== "string" || !waarde.trim()) fouten.push(`${label}: selectors.${sleutel} moet een niet-lege attribuutnaam zijn (${JSON.stringify(waarde)}).`);
        }
        if (bron.type === "gemini-recept" && (typeof sel.itemSelector !== "string" || !sel.itemSelector.trim())) {
          fouten.push(`${label}: type "gemini-recept" mist selectors.itemSelector — deze bron zou 0 berichten opleveren.`);
        }
      }
    }
    if (bron.paginering !== undefined) {
      const p = bron.paginering;
      if (!p || typeof p !== "object") {
        fouten.push(`${label}: "paginering" moet een object zijn.`);
      } else if (p.soort === "patroon") {
        if (typeof p.patroon !== "string" || !p.patroon.includes("{n}")) fouten.push(`${label}: paginering.patroon moet de tekst {n} bevatten (de plek van het paginanummer).`);
      } else if (p.soort === "volgende-link") {
        if (typeof p.selector !== "string" || !geldigeCssSelector(p.selector)) fouten.push(`${label}: paginering.selector is geen geldige CSS-selector.`);
      } else if (p.soort === "geen") {
        // Expliciet "geen paginering": niets te valideren. De scraper leest
        // dan alleen de eerste pagina.
      } else {
        fouten.push(`${label}: paginering.soort "${p.soort}" bestaat niet (kies patroon, volgende-link of geen).`);
      }
    }
    if (bron.soort !== undefined && bron.soort !== "agenda") {
      fouten.push(`${label}: soort "${bron.soort}" bestaat niet. Laat "soort" weg voor gewoon nieuws, of gebruik "agenda".`);
    }
    if (bron.rustig !== undefined && typeof bron.rustig !== "boolean") {
      fouten.push(`${label}: "rustig" moet true of false zijn.`);
    }
    if (bron.categorie !== undefined && !["lokaal", "landelijk"].includes(bron.categorie)) {
      fouten.push(`${label}: categorie "${bron.categorie}" bestaat niet (kies lokaal of landelijk).`);
    }
  });

  return fouten;
}

if (require.main === module) {
  const fouten = valideerBronnen(bronnen);
  console.log(`${bronnen.length} bronnen gecontroleerd.`);
  if (fouten.length === 0) {
    console.log("✓ Geen problemen gevonden.");
    process.exit(0);
  }
  console.error(`✗ ${fouten.length} probleem/problemen gevonden in de bronbestanden:`);
  for (const fout of fouten) console.error(`  - ${fout}`);
  process.exit(1);
}

module.exports = { valideerBronnen };
