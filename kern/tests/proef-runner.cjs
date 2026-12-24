const fs = require('node:fs');
const assert = require('node:assert/strict');
process.env.NHANP_DATA_DIR = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'test-anhp-'));
const gemeenten = require('../basis/gemeenten');
const live = process.argv[2] === 'live';
const eerste = !!process.env.NHANP_UITVOER;
const ids = ['zaantheater-nl', 'zaanstad-gemeente-actueel', 'ggdzw-category', 'pactzaandamoost-nieuws','fietsersbond-zaanstreek'];
const bronnen = gemeenten.bronnenVoor().filter(b => ids.includes(b.id));
const lijst = live ? bronnen : bronnen.slice(0,3).map((b,i)=>({...b,type:'rss',url:'https://test.invalid/'+i}));
gemeenten.bronnenVoor = () => lijst;
const requests = [];
if (live && eerste) {
  const origineel = global.fetch;
  global.fetch = async (url,...args) => {
    if(url === lijst.find(b=>b.id==='zaantheater-nl').url)
      throw new TypeError('fetch failed',{cause:Object.assign(new Error('gesimuleerde verbindingsfout'),{code:'ETIMEDOUT'})});
    return origineel(url,...args);
  };
}
if (!live) global.fetch = async url => {
  requests.push(url);
  const nr = url.slice(-1);
  if (nr==='1' && eerste) throw new TypeError('fetch failed',{cause:Object.assign(new Error('connect'),{code:'ETIMEDOUT'})});
  if (nr==='2') return new Response('Forbidden',{status:403});
  return new Response('<rss version="2.0"><channel><title>Test</title>' + [nr,'samen'].map(k =>
    '<item><title>Nieuws '+k+'</title><link>https://test.invalid/bericht/'+k+'</link><pubDate>'+new Date().toUTCString()+'</pubDate><description>Inhoud van dit bericht</description></item>').join('')+'</channel></rss>');
};
const gedeeld = require('../basis/gedeeld');
const aanroepen = [];
require('../nh-anp').draai({
  apiKey:'', pauze:async()=>{}, haalTekst:async()=>({}),
  scrape:async (bs,opts)=>{aanroepen.push(...bs.map(b=>b.id));return gedeeld.scrapeAlleBronnen(bs,opts)}
}).then(result=>{
  const data = JSON.parse(fs.readFileSync(process.env.NHANP_UITVOER || process.env.NHANP_INVOER));
  console.log('PROEF', live, JSON.stringify({aanroepen,requests,uit:data.lijsten.map(l=>[l.id,l.items.length,l.herstel])}));
  assert.equal(data.lijsten.length,live ? 5 : 3);
  const verwacht = data.lijsten.filter(x=>x.herstel).map(x=>x.id);
  if (!live) assert.deepEqual(verwacht,[lijst[1].id]);
  if (!eerste) {
    assert.deepEqual(aanroepen,verwacht);
    const status = JSON.parse(fs.readFileSync(process.env.NHANP_DATA_DIR+'/status.json'));
    if (live) {
      console.log('HERSTEL-LIVE',status.bronnen['zaantheater-nl'].gevonden);
      assert.ok(verwacht.includes('zaantheater-nl'));
      assert.ok(status.bronnen['zaantheater-nl'].gevonden>0);
    }
    if (!live) {
      assert.deepEqual(requests,[lijst[1].url]);
      const urls=result.records.map(x=>x.url);
      console.log('URLS',urls);
      assert.equal(urls.length,3);
      assert.equal(new Set(urls).size,3);
    }
  }
}).catch(e=>{console.error(e);process.exitCode=1});
