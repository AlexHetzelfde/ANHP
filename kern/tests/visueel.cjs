const fs = require("node:fs");
const code = fs.readFileSync(__dirname + "/interface.integratie.js","utf8");
eval(code.split("for (const engine")[0] + `
(async()=>{
const browser=await chromium.launch();
try {
for (const width of [390,320,844,1440]) {
const {page}=await start(browser,width,width===844?390:width===320?640:width===1440?900:810);
for(const [naam,selector] of Object.entries({nieuws:"",bericht:".wire-kolom.actief .wire-kop",terug:'[data-actie="popup-sluit"]',agenda:"#tab-agenda",status:"#tab-bronstatus",menu:"#mobiel-menu summary"})){
 if(naam==='menu'&&width===1440)continue;
 if(selector)await page.locator(selector).first().click();
 if(naam==='terug')continue;
 if(width===390||naam==='nieuws'||naam==='agenda'&&width===844){
 const img=await page.screenshot({type:'jpeg',quality:81});
 console.log("BEELD"+width+naam+" "+img.toString('base64'));
 }
}
await page.close();
}
}finally{await browser.close()}
})()
`);
