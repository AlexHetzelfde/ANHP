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
  if (m.vorm.endsWith("wachtpagina")) {
    const tags=load(t)("*").toArray().map(e=>e.name).join("/");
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
  m.bareAmpersands=(t.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g,"").match(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g)||[]).length;
  try {
    const items=await parseerRssTekst(t,bron);
    m.gelezen=items.length;
    m.bruikbaar=items.filter(i=>i.titel&&i.url&&i.gepubliceerdOp).length;
  } catch(e) {
    const fout=String(e.message);
    m.fout=/^(?:Invalid character in entity name|Invalid character entity|Unencoded <|Unexpected close tag|Unmatched closing tag|Non-whitespace before first tag|Unclosed root tag|Unexpected end|Invalid attribute name|Invalid tagname|Feed not recognized as RSS|Unquoted attribute value)/.exec(fout)?.[0] || e.name;
    // Geen ingesloten tekst of URL’s loggen. Alleen de vorm van velden.
    const blokken=t.match(/<item\b[^>]*>[\s\S]*?<\/item>/ig)||[];
    m.velden=blokken.map(b=>[...b.matchAll(/<(title|link|guid|pubDate|description|content:encoded)\b[^>]*>([\s\S]*?)<\/\1>/ig)].map(([,naam,v])=>[naam,v.length,/<!\[CDATA\[/.test(v),[...new Set(v.match(/<\/?[\w:-]+/g))].slice(0,24),v.match(/&\w+;/g)?.length]));
    const rij=t.split("\n")[Number(fout.match(/Line: (\d+)/)?.[1])];
    if(rij)m.rij=Array.from(rij.matchAll(/<\/?[\w:-]+/g),x=>[x.index,x[0]]).slice(0,42);
    for(const veld of ["description","content:encoded"]) {
      const kaal=t.replace(new RegExp("<"+veld+"\\\\b[^>]*>[\\\\s\\\\S]*?</"+veld+">","ig"),"<"+veld+">test</"+veld+">");
      if(kaal!==t)try {m["zonder-"+veld]=(await parseerRssTekst(kaal,bron)).length;}catch{m["zonder-"+veld]=false;}
    }
    m.locatie=/Line: \d+\s+Column: \d+/.exec(fout)?.[0];
    m.stap=String(e.stack).split("\n").filter(x=>/^\s+at /.test(x)).slice(0,5).map(x=>x.match(/([\w.-]+\.js:\d+:\d+)/)?.[1]);
  }
}
(async()=>{
  for (const id of ["vng-nieuws","wormerveer-heeft-meer","zaanserfgoed-nieuws","zaanstad-christenunie-nieuws","archief-zaanstad-nieuws","de-zeskanter"]) {
    const map=id==="vng-nieuws"?"_regio":"zaanstad";
    const {scraper}=require("../../gemeenten/"+map+"/bronnen/"+id+".json");
    const start=Date.now(), m={id};
    try {await onderzoek({id,...scraper},m);}
    catch(e){m.fout=e.cause?.code||e.name;}
    console.log("PROBE",JSON.stringify({...m,ms:Date.now()-start}));
  }
})();
