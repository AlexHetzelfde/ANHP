// gereedschap/foto-ladder.js
//
// De foto-ladder van "Bron toevoegen": alleen als de gewone uitlezing bij een bron geen (geldige) foto's oplevert,
// zoekt dit bestand een route die dat wel doet, bewijst die, en geeft hem terug om vast te leggen in het bronbestand
// (bron.foto.route). De dagelijkse run speelt daarna alleen die route af.
//
// Het standaardgedrag verandert niet: een bron waarvan de foto's al goed binnenkomen, wordt hier niet aangeraakt.
//
// Trappen (elke trap alleen als de vorige niets opleverde):
//   1. de itemblokken op de lijstpagina: srcset (zorgvuldig gelezen), lazy-attributen, picture-bron, noscript
//   2. de berichtpagina's: JSON-LD en de eerste echte afbeelding in de artikeltekst
//   3. geen route: bron.foto.geen = true, zodat de waarschuwing niet bij elke controle terugkomt
// Elke gekozen route wordt eerst bewezen met een echte controle (geeft de url een afbeelding terug?).

const cheerio = require("cheerio");
const { haalFotoUitItem, haalOp } = require("../basis/hulpmiddelen");
const { meetItemRoutes, kiesBesteItemRoute, haalFotoUitHtmlViaRoute, DETAIL_ROUTES, beoordeelFotoUrl } = require("../basis/foto-routes");
const { controleerFotos: echteControle } = require("../basis/foto-controle");

const MAX_ITEMS = 12;
const DETAIL_STEEKPROEF = 3;
const MIN_DETAIL_TREFFERS = 2;
const DREMPEL_FOTODEKKING = 0.5; // onder dit deel met foto in de steekproef gaat de ladder aan

/** Moet de ladder draaien? Alleen als de gewone uitlezing te weinig of ongeldige foto's gaf. */
function fotoLadderNodig(oordeel, bron) {
  if (!oordeel || !oordeel.geslaagd) return false;
  if (bron && bron.foto && (bron.foto.route || bron.foto.geen)) return false; // al vastgelegd
  if (typeof oordeel.fotoDekking !== "number") return false; // de tekststap draaide niet: niets te beoordelen
  return oordeel.fotoDekking < DREMPEL_FOTODEKKING || oordeel.fotoOngeldig === true;
}

function itemSelectorVoor(bron) {
  if (bron.type === "gemini-recept" && bron.selectors && bron.selectors.itemSelector) return bron.selectors.itemSelector;
  if (bron.type === "generieke-lijst" && bron.berichtSelector) return bron.berichtSelector;
  if (bron.type === "wordpress-html") return "article, .post, .news-item";
  return null;
}

function vandaagTekst(nu = new Date()) {
  return nu.toISOString().slice(0, 10);
}

async function bewijsUrls(urls, opties) {
  const controle = opties.controleerFotos || echteControle;
  try {
    return await controle(urls, { referer: opties.referer, maximaal: 3 });
  } catch {
    return { gecontroleerd: 0, ok: 0, resultaten: [] };
  }
}

/**
 * Zoekt een foto-route voor deze bron.
 *
 * invoer: { bron, oordeel, html (de lijstpagina), url, haalHtml, controleerFotos, log, nu }
 * uitvoer: null als de ladder niet nodig is, anders
 *   { foto: { route, dekking, gemeten } | { geen: true, gemeten }, info: [], waarschuwingen: [], codes: [] }
 */
async function zoekFotoRoute({ bron, oordeel, html, url, haalHtml, controleerFotos, log = console, nu = new Date() }) {
  if (!fotoLadderNodig(oordeel, bron)) return null;
  const gemeten = vandaagTekst(nu);
  const info = [];
  const waarschuwingen = [];
  const codes = [];
  const opties = { controleerFotos, referer: url };

  log.log(
    `  Foto's: ${oordeel.fotoTekst || "te weinig foto's in de steekproef"}${oordeel.fotoOngeldig ? " (en niet alle urls geven een afbeelding)" : ""}. De foto-ladder zoekt een route die wel werkt.`
  );

  // Trap 1: de itemblokken op de lijstpagina.
  const selector = itemSelectorVoor(bron);
  if (selector && html) {
    try {
      const $ = cheerio.load(html);
      const elementen = $(selector).toArray().slice(0, MAX_ITEMS);
      const fotoSelector = (bron.selectors && bron.selectors.fotoSelector) || null;
      const fotoAttribuut = (bron.selectors && bron.selectors.fotoAttribuut) || null;
      if (elementen.length > 0) {
        const gewoon = elementen.map((el) => haalFotoUitItem($, el, fotoSelector, fotoAttribuut, url));
        // Gaf de echte controle aan dat de gewone foto-urls niet kloppen (bijvoorbeeld afgekapt), dan telt de gewone uitlezing
        // niet als "had al een foto": elke route die een geldige url geeft, is dan winst.
        const meting = meetItemRoutes($, elementen, { fotoSelector, baseUrl: url, gewoon: oordeel.fotoOngeldig ? [] : gewoon });
        const beste = kiesBesteItemRoute(meting);
        log.log(`    lijstroutes: ${meting.map((m) => `${m.route} ${m.geldig}/${m.totaal}`).join(", ")}`);
        if (beste) {
          const bewijs = await bewijsUrls(beste.voorbeelden, opties);
          if (bewijs.gecontroleerd === 0 || bewijs.ok > 0) {
            const dekking = Math.round((beste.geldig / beste.totaal) * 100) / 100;
            info.push(
              `Foto-route "${beste.route}" gekozen: ${beste.geldig} van ${beste.totaal} berichten op de lijst krijgen er een foto mee, waar de gewone uitlezing er ${gewoon.filter((g) => g && beoordeelFotoUrl(g).geldig).length} vond${bewijs.gecontroleerd ? `; ${bewijs.ok} van ${bewijs.gecontroleerd} gecontroleerde foto-urls geeft een afbeelding` : ""}.`
            );
            codes.push("foto-route-gekozen");
            return { foto: { route: beste.route, dekking, gemeten }, info, waarschuwingen, codes };
          }
          waarschuwingen.push(`De foto-route "${beste.route}" leverde urls op die geen afbeelding teruggeven; die is niet vastgelegd.`);
          codes.push("foto-route-ongeldig");
        }
      }
    } catch (fout) {
      log.log(`    lijstroutes onderzoeken mislukte: ${fout.message}`);
    }
  }

  // Trap 2: de berichtpagina's.
  const monsters = (oordeel.geldig || []).filter((b) => b && b.url).slice(0, DETAIL_STEEKPROEF);
  if (monsters.length > 0) {
    const paginas = [];
    for (const b of monsters) {
      try {
        const pagina = haalHtml ? await haalHtml(b.url) : await haalOp(b.url, 2, { stil: true });
        paginas.push({ url: b.url, html: pagina });
      } catch {
        // een pagina die niet te lezen is, telt niet mee
      }
    }
    for (const route of DETAIL_ROUTES) {
      const urls = [];
      for (const p of paginas) {
        const foto = haalFotoUitHtmlViaRoute(cheerio.load(p.html), route, { baseUrl: p.url, detailSelector: bron.detailSelector || null });
        if (foto) urls.push(foto);
      }
      log.log(`    detailroute ${route}: ${urls.length}/${paginas.length}`);
      if (paginas.length >= MIN_DETAIL_TREFFERS && urls.length >= MIN_DETAIL_TREFFERS) {
        const bewijs = await bewijsUrls(urls, opties);
        if (bewijs.gecontroleerd === 0 || bewijs.ok > 0) {
          info.push(`Foto-route "${route}" gekozen: ${urls.length} van ${paginas.length} berichtpagina's geven een foto${bewijs.gecontroleerd ? `; ${bewijs.ok} van ${bewijs.gecontroleerd} gecontroleerde foto-urls geeft een afbeelding` : ""}.`);
          codes.push("foto-route-gekozen");
          return { foto: { route, dekking: Math.round((urls.length / paginas.length) * 100) / 100, gemeten }, info, waarschuwingen, codes };
        }
      }
    }
  }

  // Trap 3: geen route.
  info.push('Er is geen route gevonden die foto\'s oplevert; de bron staat op "geen foto" (bron.foto.geen) en toont een grijs vak in de feed.');
  codes.push("foto-geen-route");
  return { foto: { geen: true, gemeten }, info, waarschuwingen, codes };
}

module.exports = { zoekFotoRoute, fotoLadderNodig, itemSelectorVoor, DREMPEL_FOTODEKKING };
