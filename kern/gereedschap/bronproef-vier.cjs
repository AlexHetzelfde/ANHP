const cheerio=require("cheerio")
const h=require("../basis/hulpmiddelen")
const {scrapeAlleBronnen}=require("../basis/gedeeld")
const {beschrijf}=require("../basis/antwoord")
const lees=require("../basis/leesverslag")
const log=(...x)=>console.log("PROEF",JSON.stringify(x))
const bronnen=["de-zeskanter","zaanserfgoed-nieuws","vng-nieuws","archief-zaanstad-nieuws"].map(id=>({id,...require("../../gemeenten/"+(id==="vng-nieuws"?"_regio":"zaanstad")+"/bronnen/"+id+".json").scraper}))
const echt=global.fetch
let simulatie=0
global.fetch=async (url,opts)=>{
 const b=bronnen.find(b=>new URL(b.url).hostname===new URL(url).hostname)
 if(!b)throw Error("Geen ander domein")
 if(b.soort==="agenda"&&url!==b.url){simulatie++;return new Response("",{status:404})}
 const t=Date.now(), soort=url===b.url?"lijst":"reserve"
 try {
  const r=await echt(url,opts)
  log(b.id,soort,r.status,Date.now()-t,r.redirected)
  if(r.status===500){const txt=await r.clone().text();log(b.id,soort,"serverfout",beschrijf(txt),{wordpress:/wp-die-message|critical error|kritieke fout|database connection|internal_server_error/i.test(txt),json:r.headers.get("content-type")?.includes("json"),wacht:r.headers.has("retry-after")})}
  if(b.soort==="agenda"&&r.ok){
    const html=await r.clone().text(),$=cheerio.load(html)
    $("script,nav,header,footer,style").remove()
    const deel=$("main").length?$("main"):$("body")
    log(b.id,beschrijf(html),$("title").text().trim().slice(0,80),deel.text().replace(/\s+/g," ").trim().slice(0,230),deel.find("a[href]").toArray().map(e=>$(e).text().trim().slice(0,50)).slice(0,6))
  }
  return r
 } catch(e){log(b.id,soort,e.cause?.code||e.name,Date.now()-t);throw e}
}
Promise.all(bronnen.map(async b=>{
 if(b.ophaalroute)h.zetHostRoute(new URL(b.url).hostname,b.ophaalroute)
 const t=Date.now()
 const items=await scrapeAlleBronnen([b],{timeoutMs:45000})
 log(b.id,"resultaat",items.length,items[0]?.gepubliceerdOp,lees.neemGelezen(b.id),Date.now()-t,b.soort==="agenda"?{gesimuleerde404:simulatie,weekrooster:lees.isWeekrooster(b.id)}:null)
}))
