const h=require('./basis/hulpmiddelen'), cheerio=require('cheerio'), assert=require('node:assert/strict')
const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'')
async function meet(id){
 const bron=require('./basis/gemeenten').alleBronnen().find(x=>x.bron.id===id).bron
 let api
 if(id==='regiozaanstad') api=JSON.parse(await h.haalOp(require('./scrapers/wp-rest').metEmbed(bron.url)))
 const items=await require('./gereedschap/bron-poort').draaiScraper(bron)
 console.log("METING",id,items.length,items.slice(0,4).map(b=>[b.gepubliceerdOp,b.url]))
 let n=0
 if(id==='vng-nieuws'){
 const xml=await h.haalOp(bron.url)
 for (const [i,raw] of xml.split('<item>').slice(1).entries()){
 const $=cheerio.load(raw.split('<description>')[1].split('</description>')[0])
 const blokken=$('.rich-text').toArray().map(e=>norm($(e).text()))
 const tekst=norm(items[i].samenvatting)
 console.log('VNG',items[i].titel,blokken.map(a=>a.length),tekst.length,items[i].rssTekstvak,items[i].samenvatting.length)
 if(blokken.length>=2 && blokken.every(a=>tekst.includes(a)) && items[i].rssTekstvak)n++
 }
 }else{
 for(const b of items.slice(0,5)){
 try {
 const html=await h.haalOp(b.url), $=cheerio.load(html)
 const intro=norm($('.rmn-article-lead').text()), inhoud=norm($('.rmn-article-content').text())
 const tijd=$('.rmn-article-header time').attr('datetime')
 const tekst=norm(h.haalTekstUitHtml(html,{detailSelector:bron.detailSelector,titel:b.titel}).tekst)
 const post=api.find(x=>x.link===b.url)
 const wp=norm(cheerio.load(post.content.rendered).text())
 const excerpt=norm(cheerio.load(post.excerpt.rendered).text())
 let i=0
 while (i<wp.length && wp[i]===inhoud[i]) i++
 console.log('WP',wp.length,excerpt.length,wp===inhoud,excerpt===intro,wp===intro+inhoud,inhoud.slice(i,i+inhoud.length-wp.length),inhoud.replace('advertentie','')===wp)
 const nodes=$('.rmn-article-content').find('*').filter((_,el)=>norm($(el).text())==='advertentie')
 console.log('LABEL',nodes.toArray().map(el=>[el.tagName,el.attribs.class]))
 console.log('API-TEKST',norm(b.samenvatting).length,norm(b.samenvatting)===intro+wp)
 const ok=!!intro&&!!inhoud&&tekst===intro+wp && norm(b.samenvatting)===tekst && inhoud.replace("advertentie","")===wp&&Date.parse(tijd)===Date.parse(b.gepubliceerdOp)
 console.log("REGIO",b.titel,tekst.length,intro.length,inhoud.length,tijd,ok)
 if(ok)n++
 }catch(e){console.log('UITVAL',e.message.slice(0,150))}
 }
 }
 assert.ok(n>=3,'Minder dan drie volledige artikelen voor '+id)
}
Promise.allSettled(['vng-nieuws','regiozaanstad'].map(meet)).then(res=>{for(let r of res)if(r.reason){console.log(r.reason);process.exitCode=1}})
