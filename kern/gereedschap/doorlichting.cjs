// Een gewoon GET-verzoek per geconfigureerd adres, zonder publiceren of omleidingen.
// Alleen structurele kenmerken, aantallen en bekende foutsoorten naar het log.
const {load} = require("cheerio");
const {createHash} = require("node:crypto");
const {parseerRssTekst,GEBRUIKERSAGENT} = require("../basis/hulpmiddelen");
const {beschrijf,controleerLijst} = require("../basis/antwoord");
const {alleenWeekrooster} = require("../basis/weekrooster");

async function onderzoek(bron, m) {
  const r = await fetch(bron.url,{redirect:"manual",signal:AbortSignal.timeout(18000),headers:{"User-Agent":GEBRUIKERSAGENT}});
  const t = await r.text();
  Object.assign(m,{status:r.status,bytes:Buffer.byteLength(t),age:r.headers.get("age"),
    type:r.headers.get("content-type")?.split(";")[0],vorm:beschrijf(t),anubis:/anubis/i.test(t)});
  if (!r.ok) return;
  if (m.vorm.startsWith("HTML")) {
    const doc=load(t);
    m.titels=doc("title").toArray().map(el=>doc(el).text().trim().match(/even geduld|just a moment|loader|please wait|loading|moment geduld|momentje|wachten|checking|verification|controle|bezig/ig));
    m.elementen=["svg","main","article","p","form","script","a"].map(tag=>doc(tag).length);
    const tags=doc("*").toArray().map(e=>e.name).join("/");
    if (m.titels.some(v=>v?.includes("Loader"))) m.opbouw=tags.slice(0,200);
    m.structuur=createHash("sha256").update(tags).digest("hex").slice(0,16);
  }
  controleerLijst(t);
  const xml=bron.type==="rss";
  const $=load(t,{xmlMode:xml});
  if (!xml) {
    m.rooster=alleenWeekrooster($);
    m.datums=$("time,[datetime],[data-date],[itemprop=startDate]").length;
    m.evenementen=/"startDate"\s*:/.test($('script[type="application/ld+json"]').text());
    m.artikelen=$("article").length;
    m.alternatieven=[...new Set($("a[href],link[rel~=alternate]").toArray().map(el=>{
      try {
        const u=new URL($(el).attr("href"),bron.url);
        if(u.origin===new URL(bron.url).origin && /feed|rss|\.ics|nieuws|agenda|activiteit|evenement|kalender|programma|\.pdf/i.test(u.pathname))
          return u.pathname.slice(0,100);
      } catch {}
    }).filter(Boolean))].slice(0,15);
    return;
  }
  m.rijen=$("item,entry").length;
  m.datums=$("item > pubDate,entry > published").toArray().map(e=>Date.parse($(e).text())).filter(Number.isFinite).map(n=>new Date(n).toISOString().slice(0,10));
  const items=await parseerRssTekst(t,bron);
  m.gelezen=items.length;
  m.bruikbaar=items.filter(i=>i.titel&&i.url&&i.gepubliceerdOp).length;
  m.tekst=items.map(i=>i.samenvatting.length);
  m.hersteld=require("../basis/leesverslag").rssHersteld(bron.id);
  if(m.hersteld) m.metFoto=items.filter(i=>i.foto).length;
}
(async()=>{
  for (const id of ["vng-nieuws","wormerveer-heeft-meer","zaanserfgoed-nieuws","zaanstad-christenunie-nieuws","archief-zaanstad-nieuws","de-zeskanter","regiozaanstad","de-lorzie","de-pelikaan","fronik-buurtboerderij"]) {
    const map=id==="vng-nieuws"?"_regio":"zaanstad";
    const {scraper}=require("../../gemeenten/"+map+"/bronnen/"+id+".json");
    const start=Date.now(), m={id};
    try {await onderzoek({id,...scraper},m);}
    catch(e){
      m.fout=e.cause?.code||e.name;
      m.verbinding=require("../basis/verbinding").verbindingsfout(e)?.netwerk;
    }
    console.log("PROBE",JSON.stringify({...m,ms:Date.now()-start}));
  }
})();
