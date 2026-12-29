const https=require("node:https")
const cheerio=require("cheerio")
const h=require("../basis/hulpmiddelen")
const {alleenWeekrooster}=require("../basis/weekrooster")
const {leesSignalen,classificeerBlokkade}=require("../basis/blokkade")
const log=(...x)=>console.log("PROEF",JSON.stringify(x))
async function meet(id){
 const b={id,...require("../../gemeenten/"+(id==="vng-nieuws"?"_regio":"zaanstad")+"/bronnen/"+id+".json").scraper}
 const start=performance.now(),ms=()=>Math.round(performance.now()-start)
 const m={pogingen:[]}
 let data="", uit
 try {
 await new Promise((ok,fout)=>{
 const req=https.get(b.url,{agent:false,signal:AbortSignal.timeout(20000),headers:{
 "User-Agent":b.ophaalroute==="anhp-user-agent"?h.ANHP_USER_AGENT:h.GEBRUIKERSAGENT,
 "Accept":"*/*","Accept-Language":"nl-NL,nl;q=0.9,en;q=0.8"
 }},res=>{
  uit=res
  m.headers=ms()
  m.status=res.statusCode
  res.setEncoding("utf8")
  res.on("data",s=>{data+=s;if(data.length>3000000)req.destroy(Error("te groot"))})
  res.on("error",fout)
  res.on("end",ok)
 })
 req.on("socket",s=>{
   s.on("lookup",(err,adres,f)=>{if(!err)m.dns??=ms()})
   s.on("connectionAttempt",(_,p,f)=>m.pogingen.push([f,ms()]))
   s.on("connectionAttemptTimeout",(_,p,f)=>m.pogingen.push([f,ms(),"timeout"]))
   s.on("connectionAttemptFailed",(_,p,f,e)=>m.pogingen.push([f,ms(),e.code]))
   s.on("connect",()=>{m.tcp=ms();m.familie=s.remoteFamily})
   s.on("secureConnect",()=>{m.tls=ms();m.protocol=s.getProtocol()})
 })
 req.on("error",fout)
 })
 m.duur=ms()
 if(id==="vng-nieuws")log(id,"cache",uit.headers["age"],uit.headers["date"],uit.headers["last-modified"],(uit.headers["cache-control"]||"").match(/(?:s-maxage|max-age|stale-if-error)=\d+/g))
 if (/<html\b/i.test(data)) {
 const $=cheerio.load(data)
 log(id,"pagina",{vorm:require("../basis/antwoord").beschrijf(data),titel:$("title").text().slice(0,60),titels:$("title").length,artikelen:$("article").length,main:$("main").length,links:$("a[href]").length,refresh:$("meta[http-equiv=refresh]").length,script:$("script").length})
 }
 const blokkade=classificeerBlokkade(leesSignalen({status:m.status,headers:uit.headers},data))
 if(blokkade)m.signaal=blokkade.soort
 if(m.status!==200||blokkade){
  log(id,"antwoord",require("../basis/antwoord").beschrijf(data),{wp:/wp-die-message|critical error|kritieke fout|database connection|internal_server_error/i.test(data),wachttijd:!!uit.headers["retry-after"]})
  return
 }
 if(b.soort==="agenda"){
  const $=cheerio.load(data)
  const tekst=$("main").text().toLowerCase()
  log(id,"agenda",{week:alleenWeekrooster($),uitzondering:/vakantie|niet door|vervall|gesloten/.test(tekst),maand:/maand/.test(tekst),oneven:/oneven/.test(tekst),ics:$('a[href*=".ics"],a[href^="webcal:"],link[type*="calendar"]').length,gestructureerd:/RRULE:|eventSchedule|"startDate"|startTime|VEVENT|recurrenceRule/i.test(data),titel:$("title").text().slice(0,55)})
 }else{
  const rss=await h.parseerRssTekst(data,b)
  const $=cheerio.load(data,{xmlMode:true})
  log(id,"feed",{bytes:Buffer.byteLength(data),xml:$("item,entry").length,gelezen:rss.length,nieuwste:rss[0]?.gepubliceerdOp,cache:uit.headers["age"],bijgewerkt:uit.headers["last-modified"],ttl:$("ttl").text().slice(0,16),kanaal:$("channel").length})
 }
 }catch(e){m.fout=e.code||e.name;m.duur=ms()}
 finally{log(id,m)}
}
Promise.all(["zaanserfgoed-nieuws","vng-nieuws","de-zeskanter"].map(meet))
