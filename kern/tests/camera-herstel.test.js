const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('een opgeslagen besluit maskeert geen feedfout en verschijnt na herstel maar één keer', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-herstel-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  process.env.NHANP_DATA_DIR = dir;
  process.env.NHANP_GEMEENTE = 'zaanstad';
  const gemeenten = require('../basis/gemeenten');
  const bron = {id:'zaanstad-camera', naam:'Camera', type:'camera', categorie:'lokaal', soort:'nieuws', url:'https://test.invalid/rss'};
  t.mock.method(gemeenten,'bronnenVoor',()=>[bron]);
  const {draai} = require('../nh-anp');
  const {scrapeAlleBronnen} = require('../basis/gedeeld');
  const dag = require('../basis/hulpmiddelen').vandaagAmsterdam();
  const url = 'https://test.invalid/besluit';
  const besluit = {url, titel:'Aanwijzingsbesluit cameratoezicht Markt te Zaandam', camera:'Markt', soort:'aanwijzing',
    plaats:'Zaandam', start:dag, eind:dag, pubdate:dag, redenCategorieen:['Overlast'], redenSamenvatting:'Overlast'};
  await fs.mkdir(path.join(dir,'camera'),{recursive:true});
  await fs.writeFile(path.join(dir,'camera','besluiten.json'), JSON.stringify({besluiten:{[url]:besluit}}));
  const xml = '<rss><channel><item><description>cameratoezicht</description><link>'+url+'</link><pubDate>'+dag+'</pubDate></item></channel></rss>';
  let antwoorden;
  t.mock.method(global,'fetch',async u=>{
    assert.equal(u,bron.url);
    const antwoord=antwoorden.shift();
    return typeof antwoord === 'number' ? new Response('',{status:antwoord}) : new Response(antwoord);
  });
  async function run(...reeks) {
    antwoorden = reeks;
    await draai({env:{NHANP_ALLES:'1',NHANP_GEMEENTE:'zaanstad'},apiKey:'',pauze:async()=>{},
      haalTekst:async()=>({}),scrape:scrapeAlleBronnen});
    assert.equal(antwoorden.length,0);
    return JSON.parse(await fs.readFile(path.join(dir,'status.json'))).bronnen[bron.id];
  }
  const start = await run(xml);
  assert.ok(start.laatsteSucces);
  const storing = await run(504,504);
  assert.equal(storing.diagnostiek.pogingen,2);
  assert.equal(storing.diagnostiek.uitkomst,'scrape-fout');
  assert.equal(storing.diagnostiek.uitOpslag,1);
  assert.equal(storing.opeenvolgendFout,1);
  assert.equal(storing.laatsteSucces,start.laatsteSucces);
  assert.equal(storing.laatsteLijstGelezen,start.laatsteLijstGelezen);
  const geweigerd = await run(403);
  assert.equal(geweigerd.diagnostiek.pogingen,1);
  assert.equal(geweigerd.opeenvolgendFout,2);
  const html = await run('<html>Geen feed</html>');
  assert.equal(html.opeenvolgendFout,3);
  const herstel = await run(503,xml);
  assert.equal(herstel.gevonden,1);
  assert.equal(herstel.diagnostiek.pogingen,2);
  assert.equal(herstel.diagnostiek.lijstRijen,1);
  assert.equal(herstel.opeenvolgendFout,0);
  assert.equal(herstel.diagnostiek.uitOpslag,undefined);
  assert.equal(herstel.diagnostiek.uitkomst,'berichten-gevonden');
});
