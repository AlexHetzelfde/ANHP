// scrapers/rss.js
//
// Scraapt een standaard RSS 2.0-feed (bijvoorbeeld NOS). Elk <item> wordt
// een apart, duidelijk gescheiden nieuwsbericht — dat "duidelijk scheiden"
// waar je om vroeg zit dus al in deze stap: elk RSS-<item> wordt precies
// één object in de output-array, nooit samengevoegd met een ander bericht.

const { haalOp, parseerRssTekst } = require("../basis/hulpmiddelen");

async function scrapeRss(bron, opties) {
  return require("../basis/antwoord").leesLijst(
    () => haalOp(bron.url), async (tekst, info) => {
      const items = await parseerRssTekst(tekst, bron);
      if (bron.id) require("../basis/leesverslag").meldCacheLeeftijd(bron.id, info.cacheLeeftijdSec, info.cacheDuurSec);
      // Alleen een daadwerkelijk herkende, lege feed. Een parser die aanwezige
      // items mist of een foutpagina ontvangt levert geen bewijs van leegte.
      if (bron.id && !items.length && /<(channel|feed)[\s>]/i.test(tekst) &&
          !/<(?:[\w-]+:)?(?:item|entry|html)\b/i.test(tekst)) {
        require("../basis/leesverslag").meldGelezen(bron.id, 0);
        // Geef alleen bewijs uit deze aanvraag mee aan de brontest.
        opties?.bijLegeFeed?.(info.cacheLeeftijdSec, info.cacheDuurSec);
      }
      return items;
    }, "Ongeldige RSS- of Atom-feed"
  );
}

module.exports = { scrapeRss };
