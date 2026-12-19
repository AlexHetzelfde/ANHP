// basis/sitenaam.js
//
// Hoe heet de site? Voor een bron zonder opgegeven naam is de naam van de site beter dan een afkorting van de url.
// De site vertelt het zelf: og:site_name, application-name, of de <title> (vaak "Pagina | Sitenaam").
// Alles op signalen in de pagina, geen lijst met bekende sites.

const { schoonRegel } = require("./tekstschoon");

const MAX_TEKENS = 60;
const SCHEIDERS = /\s+[|\-–—·•:»]\s+/;
const GENERIEKE_DELEN = /^(home|homepage|startpagina|nieuws|nieuwsberichten|berichten|actueel|actualiteiten|agenda|archief|welkom|welkom op|blog|persberichten)$/i;

/** De naam van de site uit de pagina, of null als de pagina er niets zinnigs over zegt. */
function leesSiteNaam($) {
  const kandidaten = [];
  const og = $('meta[property="og:site_name"]').attr("content");
  if (og) kandidaten.push(og);
  const app = $('meta[name="application-name"]').attr("content");
  if (app) kandidaten.push(app);

  for (const k of kandidaten) {
    const schoon = schoonRegel(k);
    if (schoon && schoon.length >= 2 && schoon.length <= MAX_TEKENS && !GENERIEKE_DELEN.test(schoon)) return schoon;
  }

  const titel = schoonRegel($("title").first().text() || "");
  if (!titel) return null;
  const delen = titel.split(SCHEIDERS).map((d) => d.trim()).filter(Boolean);
  const bruikbaar = delen.filter((d) => d.length >= 2 && d.length <= MAX_TEKENS && !GENERIEKE_DELEN.test(d));
  if (bruikbaar.length === 0) return null;
  // De sitenaam staat meestal achteraan ("Nieuws | CDA Zaanstad"), soms voorop ("CDA Zaanstad - Nieuws").
  if (bruikbaar.length > 1) return bruikbaar[bruikbaar.length - 1];
  return bruikbaar[0];
}

module.exports = { leesSiteNaam };
