const fs = require("node:fs");
const code = fs.readFileSync(__dirname + "/interface.integratie.js","utf8").split("for (const engine")[0];
const oud = eval(code.replace('path.resolve(__dirname, "../..")','path.resolve(__dirname, "../../voor")')+'\nstart');
const lokaal = eval(code.replace('2027-01-14T09:12:00Z','2027-01-01T22:42:00Z').replace('if (bestanden.has(naam))','if (bestanden.has(naam) || /^(data\\/|gemeenten)/.test(naam) && fs.existsSync(path.join(root, naam)))')+'\nstart');
eval(code + `
(async()=>{
const browser=await chromium.launch();
try {
for (const width of [1440,390]) {
const {page}=await start(browser,width,width===1440?900:810);
const before=width===1440?(await oud(browser,1440,900)).page:null;
for(const [naam,selector] of Object.entries({nieuws:"",bericht:".wire-kolom.actief .wire-kop",terug:'[data-actie="popup-sluit"]',agenda:"#tab-agenda",recht:"#tab-recht",dossiers:"#tab-dossiers",status:"#tab-bronstatus"})){
 if(selector)for(const p of [page,before].filter(Boolean))await p.locator(selector).first().click();
 if(naam==='bericht')for(const p of [page,before].filter(Boolean))await p.getByText(/^De brandweer is/).first().waitFor();
 if(naam==='terug')continue;
 if(before) console.log('GELIJK',naam,(await page.screenshot({animations:'disabled'})).equals(await before.screenshot({animations:'disabled'})));
 else console.log("BEELD"+width+naam+" "+(await page.screenshot({type:'jpeg',quality:76})).toString('base64'));
}
await page.close();
if(before)await before.close();
}
for(const width of [320,390,844]){
 const {page,fouten}=await lokaal(browser,width,width===844?390:810);
 for(const id of ['nieuwsdienst','agenda','recht','dossiers','bronstatus']){
 const tab=page.locator('#tab-'+id);
 if(!await tab.isVisible())continue;
 await tab.click();
 const meting=await page.evaluate(()=>{const lijst=[...document.querySelectorAll('body,.tabs,.paneel,.wire-item,.agenda-item,.agenda-tijd,.bronstatus-kaart,.dossier-kaart,.recht-item,.article__main,.wire-kop,.agenda-kop-knop,.wire-chips,.nieuws-regel')].filter(k=>k.clientWidth);return [lijst.length,...new Set(lijst.filter(k=>k.scrollWidth>k.clientWidth+1).map(k=>k.className))]});
 console.log('METING',width,id,meting.join(","),fouten.length)
 }
 await page.close();
}
}finally{await browser.close()}
})()
`);
