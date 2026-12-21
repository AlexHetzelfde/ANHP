// kern/basis/firefox-ophalen.js
// Playwright/Firefox transport. Returns rendered HTML to the existing ANHP pipeline.
"use strict";
const DEFAULT_TIMEOUT_MS=45_000, DEFAULT_SETTLE_MS=process.env.NHANP_TEST_SNEL === "1" ? 100 : 1_800, DEFAULT_MEERLADEN_MAX=5, IDLE_CLOSE_MS=8_000;
let browserPromise=null, contextPromise=null, idleTimer=null, actieveVerzoeken=0;

function maakPlaywrightFout(fout){
  if(/executable doesn't exist|browserType\.launch/i.test(String(fout&&fout.message))){
    return new Error("Firefox kon niet starten. Installeer Firefox met 'npx playwright install --with-deps firefox'. Oorzaak: "+fout.message);
  }
  return fout;
}
async function contextVoorBrowser(){
  if(!browserPromise){
    browserPromise=(async()=>{const {firefox}=require("playwright");return firefox.launch({headless:true});})().catch(f=>{browserPromise=null;throw maakPlaywrightFout(f);});
  }
  const browser=await browserPromise;
  if(!contextPromise)contextPromise=browser.newContext({locale:"nl-NL",timezoneId:"Europe/Amsterdam",ignoreHTTPSErrors:false}).catch(f=>{contextPromise=null;throw f;});
  return contextPromise;
}
async function paginaSignalen(page){
  return page.evaluate(()=>{
    const title=document.title||"",body=(document.body?.innerText||"").slice(0,3000);
    const challengeElement=Boolean(document.querySelector("#challenge-form,#cf-challenge-running,.cf-browser-verification,[data-ray],input[name='cf-turnstile-response']"));
    return {title,body,challengeElement};
  });
}
function isCloudflareUitdaging(s){
  const t=(s.title||"")+" "+(s.body||"");
  return s.challengeElement||/just a moment|checking your browser|beveiliging wordt geverifieerd|performing security verification|challenge-platform|cf-chl-/i.test(t);
}
async function wachtOpUitdaging(page){
  let s=await paginaSignalen(page),einde=Date.now()+8000;
  while(isCloudflareUitdaging(s)&&Date.now()<einde){await page.waitForTimeout(500);s=await paginaSignalen(page);}
  return s;
}
async function klikMeerLaden(page,max,log){
  let vorige=(await page.locator("body").innerText().catch(()=>"")).length,gedaan=0;
  for(let poging=0;poging<max;poging++){
    const bediening=page.getByText(/meer laden/i);let gekozen=null;
    const aantal=Math.min(await bediening.count().catch(()=>0),8);
    for(let i=0;i<aantal;i++){const kandidaat=bediening.nth(i);try{if(await kandidaat.isVisible()&&await kandidaat.isEnabled()){gekozen=kandidaat;break;}}catch{}}
    if(!gekozen)break;
    try{
      await gekozen.click({timeout:6000});await page.waitForTimeout(900);
      const huidig=(await page.locator("body").innerText().catch(()=>"")).length;
      if(huidig<=vorige)break;vorige=huidig;gedaan++;
    }catch(f){if(log&&log.warn)log.warn('"Meer laden" stopte na '+gedaan+' klik(ken): '+f.message);break;}
  }
  if(gedaan&&log&&log.log)log.log('Firefox laadde extra lijstinhoud met '+gedaan+' klik(ken) op "Meer laden".');
  return gedaan;
}
function planAfsluiten(){
  if(actieveVerzoeken>0)return;
  if(idleTimer)clearTimeout(idleTimer);
  idleTimer=setTimeout(()=>{void sluitFirefox();},IDLE_CLOSE_MS);
  if(idleTimer.unref)idleTimer.unref();
}
async function haalViaFirefox(url,opties={}){
  let u;try{u=new URL(url);}catch{throw new Error("Firefox kreeg geen geldige url: "+url);}
  if(!["http:","https:"].includes(u.protocol))throw new Error("Firefox ondersteunt alleen http(s)-urls: "+url);
  if(idleTimer){clearTimeout(idleTimer);idleTimer=null;}
  actieveVerzoeken++;
  let page;
  try{
    const context=await contextVoorBrowser();page=await context.newPage();
    const timeoutMs=Math.max(10000,Number(opties.timeoutMs)||DEFAULT_TIMEOUT_MS);
    const response=await page.goto(url,{waitUntil:"domcontentloaded",timeout:timeoutMs});
    await page.waitForTimeout(Math.max(0,Number(opties.browserSettleMs)||DEFAULT_SETTLE_MS));
    await page.waitForLoadState("networkidle",{timeout:2500}).catch(()=>{});
    const signalen=await wachtOpUitdaging(page);
    if(isCloudflareUitdaging(signalen))throw new Error("Firefox kreeg voor "+url+" nog steeds een Cloudflare-uitdaging (HTTP "+(response?response.status():"onbekend")+").");
    const status=response?response.status():null;
    if(status!==null&&status>=400)throw new Error("Firefox kreeg HTTP "+status+" voor "+url+".");
    const max=Number.isInteger(opties.browser?.meerLadenMax)?Math.max(0,Math.min(20,opties.browser.meerLadenMax)):DEFAULT_MEERLADEN_MAX;
    if(max>0)await klikMeerLaden(page,max,opties.log);
    const html=await page.content();
    if(!html||html.length<50)throw new Error("Firefox kreeg geen bruikbare HTML terug voor "+url+".");
    return html;
  }catch(f){throw maakPlaywrightFout(f);}
  finally{
    if(page)await page.close().catch(()=>{});
    actieveVerzoeken=Math.max(0,actieveVerzoeken-1);
    if(actieveVerzoeken===0)planAfsluiten();
  }
}
async function sluitFirefox(){
  if(actieveVerzoeken>0)return;
  if(idleTimer){clearTimeout(idleTimer);idleTimer=null;}
  const cp=contextPromise,bp=browserPromise;contextPromise=null;browserPromise=null;
  if(cp){try{await(await cp).close();}catch{}}
  if(bp){try{await(await bp).close();}catch{}}
}
module.exports={haalViaFirefox,sluitFirefox,klikMeerLaden};
