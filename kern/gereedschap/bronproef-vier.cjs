const https=require("node:https")
const cheerio=require("cheerio")
const h=require("../basis/hulpmiddelen")
const {beschrijf,controleerArtikel}=require("../basis/antwoord")
const {leesSignalen,classificeerBlokkade}=require("../basis/blokkade")
const {probeerGeneriekePatronen}=require("../scrapers/generieke-lijst")
const {metEmbed}=require("../scrapers/wp-rest")
const log=(...x)=>console.log("PROEF",JSON.stringify(x))
function meet(b,rol,url) {
  const t=performance.now(), ms=()=>Math.round(performance.now()-t), m={}
  return new Promise(resolve=>{
    let klaar=false
    const eind=(code,body)=>{
      if(klaar)return
      klaar=true
      m.duur=ms()
      if(code)m.fout=code
      log(b.id,rol,m)
      resolve(body)
    }
    const req=https.get(url,{agent:false,signal:AbortSignal.timeout(20000),headers:{
      "User-Agent":b.ophaalroute==="anhp-user-agent"?"ANHP/1.0":h.GEBRUIKERSAGENT,
      Accept:"*/*","Accept-Language":"nl-NL,nl;q=0.9,en;q=0.8"
    }},res=>{
      m.headers=ms()
      m.status=res.statusCode
      m.type=res.headers["content-type"]?.split(";")[0]
      m.wacht=!!res.headers["retry-after"]
      let inhoud=""
      res.setEncoding("utf8")
      res.on("data",chunk=>{inhoud+=chunk;if(inhoud.length>6000000)req.destroy(Error("groot"))})
      res.on("error",e=>eind(e.code||e.name))
      res.on("end",()=>{
        m.vorm=beschrijf(inhoud)
        const klasse=classificeerBlokkade(leesSignalen({status:m.status,headers:res.headers},inhoud))
        if(klasse)m.soort=klasse.soort
        if(m.status!==200||klasse||m.wacht)return eind()
        eind(null,inhoud)
      })
    })
    req.on("socket",s=>{
      s.on("lookup",e=>{if(!e)m.dns=ms()})
      s.on("connect",()=>m.tcp=ms())
      s.on("secureConnect",()=>m.tls=ms())
    })
    req.on("error",e=>eind(e.code||e.name))
  })
}
async function run(id){
  const b={id,...require("../../gemeenten/"+(id==="vng-nieuws"?"_regio":"zaanstad")+"/bronnen/"+id+".json").scraper}
  const data=await meet(b,"lijst",b.url)
  if(!data)return
  if(b.type!=="rss"){
    const $=cheerio.load(data)
    const p=probeerGeneriekePatronen($,b)
    log(id,"opbouw",{links:$("main a[href]").length,artikelen:$("article").length,tijden:$("time").length,tabellen:$("table").length,activiteiten:$('[itemtype*="Event"]').length,feeds:$('link[type*="rss"],link[type*="atom"]').length,patroon:p?.berichten?.length||0,weekdagen:($("body").text().match(/maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag/gi)||[]).length,kloktijden:($("body").text().match(/\b\d\d?:\d\d\b/g)||[]).length,datums:($("body").text().match(/\b\d{1,2}\s+(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b/gi)||[]).length})
    return
  }
  const items=await h.parseerRssTekst(data,b)
  const xml=cheerio.load(data,{xmlMode:true})
  log(id,"feed",{aantal:items.length,nieuwste:items[0]?.gepubliceerdOp,lengte:items[0]?.samenvatting?.length,items:xml("item,entry").length,bijgewerkt:xml("lastBuildDate").first().text().slice(0,40),kanaal:!!xml("channel").length})
  if(id==="vng-nieuws"){
    const html=await meet(b,"overzicht","https://vng.nl/nieuws")
    if(html){const $=cheerio.load(html);log(id,"overzicht",{nieuwslinks:$('main a[href*="/nieuws/"]').length,datums:$("time[datetime]").slice(0,5).map((_,e)=>$(e).attr("datetime")?.slice(0,10)).get(),dagen:($("main").text().match(/\d{1,2} [a-z]+ 20\d\d/gi)||[]).slice(0,4)})}
    return
  }
  if(b.reserveLijst){
    const json=await meet(b,"reserve",metEmbed(b.reserveLijst.url))
    if(json?.trim().startsWith("[")){const r=JSON.parse(json);log(id,"vergelijk",{aantal:r.length,nieuwste:r[0]?.date,overlap:items.filter(i=>r.some(j=>j.link===i.url)).length})}
    else if(json)return
  }
  if(items.length&&new URL(items[0].url).origin===new URL(b.url).origin){
    const html=await meet(b,"artikel",items[0].url)
    if(html){
      const r=h.haalTekstUitHtml(html,{baseUrl:items[0].url,detailSelector:b.detailSelector})
      controleerArtikel(html,r)
      log(id,"detail",{selector:cheerio.load(html)(b.detailSelector).length,tekens:r?.tekst?.length||0,methode:r?.methode})
    }
  }
}
Promise.all(["archief-zaanstad-nieuws","zaanserfgoed-nieuws","vng-nieuws","de-zeskanter"].map(id=>run(id).catch(e=>{log(id,e.name,e.message.slice(0,100));process.exitCode=1})))
