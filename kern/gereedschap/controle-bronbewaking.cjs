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
async function meet(id, map, feed) {
  const bron = { id, ...require("../../gemeenten/"+map+"/bronnen/"+id+".json").scraper };
  if (feed) {
    // De gewone scraper heeft deze feed eerder op deze site aangetroffen.
    // Lees hem eenmalig, zonder de homepage of artikelpagina’s te bezoeken.
    const url = new URL(feed, bron.url);
    if (url.origin !== new URL(bron.url).origin) throw Error("Onverwachte feedhost");
    const xml = await lees(id, url.href);
    const $ = load(xml,{xmlMode:true});
    const items = await parseerRssTekst(xml, {...bron, type:"rss", url:url.href});
    log(id,{ xml:$("item,entry").length, parser:items.length, metDatum:items.filter(i=>i.gepubliceerdOp).length,
      nieuwste:items.map(i=>i.gepubliceerdOp).filter(Boolean).sort().at(-1),
      metTekst:items.filter(i=>i.samenvatting?.length>=100).length });
    return;
  }
  const html = await lees(id, bron.url);
  const $ = load(html, { xmlMode:bron.type==="rss" });
  if (bron.type === "rss") {
    const gelezen = await parseerRssTekst(html, bron);
    log(id, { xml:$("item,entry").length, parser:gelezen.length, recent:gelezen[0]?.gepubliceerdOp,
      kanaal:$("channel > link").first().text().split("?")[0].slice(0,90) });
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
    duur:verslag.cacheDuur(id), leeftijd:verslag.cacheLeeftijd(id), rooster:verslag.isWeekrooster(id) });
}
(async () => {
  const proeven = [
    ["wormerveer-heeft-meer","zaanstad","/feed/"],
    ["stroomstoringkaart","_regio"],["de-zeskanter","zaanstad"],["vng-nieuws","_regio"]
  ];
  for (const [id,map,feed] of proeven) {
    try { await meet(id,map,feed); } catch (e) { log(id,{ fout:e.cause?.code || e.message.slice(0,90) }); }
  }
})();
