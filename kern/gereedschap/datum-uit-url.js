// gereedschap/datum-uit-url.js
//
// Staat de datum van een bericht in de url (/2026/11/20/titel, /20261120-titel, /2026-11-20-titel)? Dan hoeft de run niet
// van elk bericht de pagina op te halen om de datum te lezen: de url zegt het al, en een url verandert niet.
//
// "Bron toevoegen" zet bron.datumUitUrl alleen aan als dat bewezen is:
//  1. bijna alle berichten uit de lijst hebben een datum in de url (urlDekking), en
//  2. die datum komt overeen met de datum die de berichtpagina zelf geeft, bij een steekproef.
// Zo'n bron leest dus nooit een toevallig getal in een url als datum.

const { haalDatumUitUrlPad } = require("../basis/hulpmiddelen");
const { leesPublicatieDatum } = require("../basis/detail-datum");

const MIN_URL_DEKKING = 0.9;
const STEEKPROEF = 6;
const MIN_VERGELEKEN = 3;
const MIN_OVEREEN = 0.8;

/** Welk deel van de berichten heeft een datum in de url? */
function meetUrlDatums(berichten) {
  const lijst = (berichten || []).filter((b) => b && b.url);
  const metDatum = lijst.filter((b) => haalDatumUitUrlPad(b.url));
  return { totaal: lijst.length, metDatum: metDatum.length, dekking: lijst.length ? metDatum.length / lijst.length : 0 };
}

const dag = (iso) => (iso ? String(iso).slice(0, 10) : null);
const verschilDagen = (a, b) => Math.abs((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000);

/**
 * Bewijs: klopt de datum uit de url met die van de berichtpagina? Geeft { ok, vergeleken, overeen, reden }.
 * Een verschil van één dag telt als overeen (tijdzones: de pagina geeft 23:30, de url de volgende dag).
 */
async function bewijsDatumUitUrl(berichten, opties = {}) {
  const { haalHtml, steekproef = STEEKPROEF } = opties;
  const meting = meetUrlDatums(berichten);
  if (meting.dekking < MIN_URL_DEKKING) {
    return { ok: false, vergeleken: 0, overeen: 0, urlDekking: meting.dekking, reden: `slechts ${meting.metDatum} van ${meting.totaal} berichten hebben een datum in de url` };
  }
  const kandidaten = berichten.filter((b) => b && b.url && haalDatumUitUrlPad(b.url));
  const n = Math.min(steekproef, kandidaten.length);
  const monsters = n <= 1 ? kandidaten.slice(0, n) : Array.from({ length: n }, (_, i) => kandidaten[Math.round((i * (kandidaten.length - 1)) / (n - 1))]);
  let vergeleken = 0;
  let overeen = 0;
  for (const b of [...new Map(monsters.map((m) => [m.url, m])).values()]) {
    try {
      const html = haalHtml ? await haalHtml(b.url) : await require("../basis/hulpmiddelen").haalOp(b.url, 2, { stil: true });
      const gevonden = leesPublicatieDatum(html);
      if (!gevonden) continue;
      vergeleken++;
      const uitUrl = dag(haalDatumUitUrlPad(b.url));
      const uitPagina = dag(gevonden.datum);
      if (uitUrl && uitPagina && verschilDagen(uitUrl, uitPagina) <= 1) overeen++;
    } catch {
      // een pagina die niet te lezen is, telt niet mee
    }
  }
  if (vergeleken < MIN_VERGELEKEN) {
    return { ok: false, vergeleken, overeen, urlDekking: meting.dekking, reden: `slechts ${vergeleken} berichtpagina('s) gaven een datum om mee te vergelijken (minimaal ${MIN_VERGELEKEN})` };
  }
  const ok = overeen / vergeleken >= MIN_OVEREEN;
  return {
    ok,
    vergeleken,
    overeen,
    urlDekking: meting.dekking,
    reden: ok ? null : `de datum in de url komt maar bij ${overeen} van ${vergeleken} berichtpagina's overeen met de datum op de pagina`,
  };
}

module.exports = { MIN_URL_DEKKING, meetUrlDatums, bewijsDatumUitUrl };
