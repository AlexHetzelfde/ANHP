// Alleen metingen. Geen AI, opslag of productieacties.
const { load } = require("cheerio");
const { alleenWeekrooster } = require("../basis/weekrooster");
const { parseerRssTekst, GEBRUIKERSAGENT } = require("../basis/hulpmiddelen");
const { controleerLijst } = require("../basis/antwoord");
const { leesLijst } = require("../scrapers/stroomstoringen");
const { testBron } = require("./bron-poort");
const verslag = require("../basis/leesverslag");
const log = (id, x) => console.log("METING", id, JSON.stringify(x));
async function lees(id, url) {
  const start = Date.now();
  const r = await fetch(url, { signal: AbortSignal.timeout(18000), redirect: "manual", headers: { "User-Agent": GEBRUIKERSAGENT } });
  const html = await r.text();
  log(id, { status:r.status, ms:Date.now()-start, bytes:html.length, leeftijd:r.headers.get("age"),
    gewijzigd:r.headers.get("last-modified"), cache:r.headers.get("cache-control") });
  if (!r.ok) throw Error("HTTP " + r.status);
  controleerLijst(html);
  return html;
}
async function meet(id, map) {
  const bron = { id, ...require("../../gemeenten/"+map+"/bronnen/"+id+".json").scraper };
  const html = await lees(id, bron.url);
  const $ = load(html, { xmlMode:bron.type==="rss" });
  if (bron.type === "rss") {
    const gelezen = await parseerRssTekst(html, bron);
    log(id, { xml:$("item,entry").length, parser:gelezen.length, recent:gelezen[0]?.gepubliceerdOp,
      kanaal:$("channel > link").first().text().split("?")[0].slice(0,90) });
    const pagina = load(await lees(id, "https://vng.nl/nieuws"));
    const links = [...new Set(pagina("main a[href]").toArray().map(a=>new URL(pagina(a).attr("href"),bron.url))
      .filter(u=>u.origin===new URL(bron.url).origin && u.pathname.startsWith("/nieuws/")).map(u=>u.pathname))];
    log(id, { links:links.length, titels:links.slice(0,3), datums:pagina("main time").toArray().slice(0,4)
      .map(t=>pagina(t).attr("datetime") || pagina(t).text().trim().slice(0,35)),
      kalender:pagina('link[rel="alternate"][type*="xml"]').length });
  } else if (bron.soort === "agenda") {
    const tekst = $("main").text().replace(/\s+/g," ");
    log(id,{ rooster:alleenWeekrooster($), kalender:$('a[href*=".ics"],link[type*="calendar"],iframe').length,
      datums:$('time,[datetime],[data-date]').length, uitzonderingen:tekst.match(/oneven|even weken|vakantie|vervalt|gesloten|elke maand/gi) });
  } else {
    log(id,{ lijsten:$("ul.storingen").length, rijen:$("ul.storingen li").length, parser:leesLijst(html,bron.url).length });
    return;
  }
  const oordeel = await testBron(bron);
  log(id,{ uitgesteld:oordeel.uitgesteld, codes:oordeel.codes, aantal:oordeel.aantal,
    leeftijd:verslag.cacheLeeftijd(id), rooster:verslag.isWeekrooster(id) });
}
(async () => {
  for (const [id,map] of [["stroomstoringkaart","_regio"],["de-zeskanter","zaanstad"],["vng-nieuws","_regio"]]) {
    try { await meet(id,map); } catch (e) { log(id,{ fout:e.cause?.code || e.message.slice(0,90) }); }
  }
})();
