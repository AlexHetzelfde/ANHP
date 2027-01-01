const h=require('./basis/hulpmiddelen'), cheerio=require('cheerio')
async function meet() {
 const xml=await h.haalOp("https://vng.nl/rss/nieuws.xml");
 console.log("FEED",xml.length,[...new Set([...xml.matchAll(/<\/?([\w:.-]+)/g)].map(m=>m[1]))].join(','))
 try { const items=await h.parseerRssTekst(xml,{id:"vng-nieuws"});console.log("RSS",items.map(i=>[i.titel,i.samenvatting.length])) } catch(e) { console.log(e.message) }
 for(const url of ['https://vng.nl/nieuws','https://regiozaanstad.nl/nieuws/','https://regiozaanstad.nl/','https://regiozaanstad.nl/cameratoezicht-elzenstraat-wormerveer-opnieuw-verlengd/','https://vng.nl/nieuws/liveblog-veiligheidsincident-bij-bng']){
 try {const html=await h.haalOp(url);const $=cheerio.load(html);console.log("PAGINA",url,html.length,$('title').text().slice(0,90));
 for (let q of ['.rich-text','.rmn-card__full-link','.rmn-article-content','a[href*="liveblog-veiligheidsincident"]']){
 const els=$(q); if(!els.length)continue;
 console.log(q,els.length,els.slice(0,2).map((_,e)=>[[$(e).text().trim().length,$(e).parents().map((_,x)=>x.tagName+"."+x.attribs.class).get().slice(0,7)]]).get())
 }
 }catch(e){console.log("UITVAL",url,e.message.slice(0,165))}
 }
}
meet()
