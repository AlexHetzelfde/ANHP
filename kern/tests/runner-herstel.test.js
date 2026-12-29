const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { maakRonde, observeer, lees, geschikt, tweedePoging } = require('../basis/runner-herstel');
const bron = { id: 'a', type: 'rss', url: 'https://voorbeeld.invalid/feed' };
const fout = code => ({ cause: { code } });

test('alleen gewone nieuwsbronnen met een GET gaan naar de eerste runner', () => {
  for (const type of ['rss', 'gemini-recept', 'wp-rest', 'wordpress-html', 'generieke-lijst']) {
    assert.ok(geschikt({ ...bron, type }));
  }
  for (const extra of [{ type:'moties' },{ soort:'agenda' },{ ophaalroute:'firefox' },
    { verzoek:{ methode:'POST' } },{ datumModus:'eerste-gezien' }]) {
    assert.ok(!geschikt({ ...bron, ...extra }));
  }
});

test('alleen een mislukte lijstverbinding krijgt herstel, ook bij parallel ophalen', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'runner-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const pad = path.join(dir,'lijsten.json');
  const env = { GITHUB_RUN_ID:'8', GITHUB_SHA:'abc', NHANP_GEMEENTE:'test' };
  const eerste = maakRonde({ ...env, NHANP_UITVOER:pad },new Map());
  const acties = [
    url => observeer(url, {}, {cause:{errors:[
      {syscall:'connect',address:'192.0.2.1',code:'ETIMEDOUT'},
      {syscall:'connect',address:'2001:db8::1',code:'ENETUNREACH'},
      {syscall:'connect',address:'192.0.2.2',code:'ETIMEDOUT'}
    ]}}),
    url => observeer(url, {}, fout('UND_ERR_CONNECT_TIMEOUT')),
    url => observeer(url, {}, fout('EAI_AGAIN')),
    url => observeer(url, {}, fout('CERT_HAS_EXPIRED')),
    url => observeer(url+'/detail', {}, fout('ETIMEDOUT')),
    url => observeer(url, {method:'POST'}, fout('ETIMEDOUT')),
    url => { observeer(url, {}, fout('ETIMEDOUT')); observeer(url, {}); },
    url => observeer(url, {}, fout('ETIMEDOUT')),
    url => observeer(url, {}, fout('ETIMEDOUT')),
    url => observeer(url, {}, fout('ETIMEDOUT')),
    url => observeer(url, {}, fout('ECONNREFUSED')),
  ];
  const bs = acties.map((_,i)=>({ ...bron, id:'b'+i, url:bron.url+i }));
  await Promise.all(bs.map((b,i)=>eerste.meet(b,async()=>{
    await Promise.resolve();
    acties[i](b.url);
  })));
  const fouten = new Map(bs.slice(0,9).map(b=>[b.id,{bericht:'fout'}]));
  fouten.set("b10",{bericht:"verbinding geweigerd vóór HTTP"});
  await eerste.schrijf(bs,[{bronId:'b7'}],fouten,new Map(),new Map(),new Map(),
    url=>url.endsWith('8') ? {soort:'weigering'} : null);
  const invoer = await lees({...env,NHANP_INVOER:pad});
  const tweede = maakRonde(env,invoer);
  assert.deepEqual(tweede.selecteer(bs),[...bs.slice(0,3),bs[10]]);
  assert.equal(tweede.meet(bs[0],tweedePoging),true);
  assert.deepEqual(tweede.diagnose('b0').eersteNetwerk,['IPv4 ETIMEDOUT','IPv6 ENETUNREACH']);
  assert.doesNotMatch(JSON.stringify(invoer.get('b0')), /192\.0\.2|2001:db8/);
  assert.equal(tweedePoging(),false);
  assert.equal((await lees({...env,NHANP_INVOER:pad,GITHUB_RUN_ID:'9'})).size,0);
  await fs.writeFile(pad, '{');
  assert.equal((await lees({...env,NHANP_INVOER:pad})).size,0);
});

test('de tweede run haalt alleen de uitgevallen lijst op en verwerkt dubbele URLs één keer', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nieuwsdienst-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const pad = path.join(dir,'lijsten.json');
  process.env.NHANP_DATA_DIR = dir;
  process.env.NHANP_GEMEENTE = 'zaanstad';
  process.env.NHANP_ROUTES = 'uit';
  process.env.NHANP_HERHAAL_PAUZE_MS = '0';
  const gemeenten = require('../basis/gemeenten');
  const lijst = ['normaal','verbinding','weigering','leeg'].map(id => ({
    id, naam:id, categorie:'lokaal', soort:'nieuws', type:'rss', url:'https://test.invalid/'+id
  }));
  lijst.push({ ...lijst[0], id:'wp', type:'wp-rest', url:'https://test.invalid/wp?_fields=title,link' });
  t.mock.method(gemeenten,'bronnenVoor',()=>lijst);
  let eerste = true;
  const aanvragen = [];
  t.mock.method(global,'fetch',async url=>{
    aanvragen.push(url);
    const id = url.split('/').pop();
    if (id.startsWith('wp?')) {
      assert.ok(url.includes('_embed=wp%3Afeaturedmedia'));
      if (eerste) throw new TypeError('fetch failed',{ cause: { code:'UND_ERR_CONNECT_TIMEOUT' } });
      return Response.json([{title:{rendered:'Aanvullend bericht'},link:'https://test.invalid/bericht/wp',date_gmt:new Date().toISOString()}]);
    }
    if (id==='verbinding' && eerste) {
      throw new TypeError('fetch failed',{ cause: Object.assign(new Error('connect'),{code:'ETIMEDOUT'}) });
    }
    if (id==='weigering') return new Response('Forbidden',{status:403});
    const regels = id==='leeg' ? [] : [id,'samen'];
    const items = regels.map(k => '<item><title>Nieuws '+k+'</title><link>https://test.invalid/bericht/'+k+
      '</link><pubDate>'+new Date().toUTCString()+'</pubDate><description>Inhoud</description></item>');
    return new Response('<rss version="2.0"><channel><title>Test</title>'+items.join('')+'</channel></rss>');
  });
  const gedeeld = require('../basis/gedeeld');
  const { draai } = require('../nh-anp');
  const run = env => draai({env:{NHANP_ALLES:'1',NHANP_GEMEENTE:'zaanstad',...env},
    apiKey:'', pauze:async()=>{}, scrape:gedeeld.scrapeAlleBronnen,
    haalTekst:(items,opties)=>require('../basis/hulpmiddelen').vulBerichtenAanMetTekst(items,{
      ...opties,pauzeMs:0,haalTekst:async()=>{throw new Error('HTTP 503')}
    })});
  await run({NHANP_UITVOER:pad});
  const data = JSON.parse(await fs.readFile(pad));
  assert.deepEqual(data.lijsten.filter(r=>r.herstel).map(r=>r.id),['verbinding','wp']);
  await assert.rejects(fs.access(path.join(dir,'berichten.json')), {code:'ENOENT'});
  eerste = false;
  aanvragen.length = 0;
  const resultaat = await run({NHANP_INVOER:pad});
  assert.deepEqual(aanvragen.sort(),[lijst[1].url,require('../scrapers/wp-rest').metEmbed(lijst[4].url)]);
  const urls = resultaat.records.map(r=>r.url);
  assert.equal(urls.length,4);
  assert.equal(new Set(urls).size,4);
  const status = JSON.parse(await fs.readFile(path.join(dir,'status.json'))).bronnen;
  assert.equal(status.verbinding.diagnostiek.runnerHerstel,true);
  assert.equal(status.verbinding.gevonden,2);
  assert.equal(status.wp.gevonden,1);
  assert.equal(status.wp.diagnostiek.verbinding.verbindingsfouten,3);
  assert.equal(status.wp.diagnostiek.verbinding.voorrondeMs.length,3);
  assert.ok(status.wp.diagnostiek.verbinding.voorrondeMs.every(ms=>Number.isSafeInteger(ms) && ms>=0));
  assert.equal(status.wp.diagnostiek.verbinding.herstelMs,undefined);
  assert.equal(status.wp.diagnostiek.pogingen,2);
  assert.equal(status.weigering.diagnostiek.uitkomst,'scrape-fout');
  assert.equal(status.leeg.gevonden,0);
  assert.equal(status.leeg.diagnostiek.uitkomst,"feed-leeg");
  assert.deepEqual(status.verbinding.diagnostiek.nieuwsDetail.foutredenen,{'HTTP 503':1});
  assert.equal(status.verbinding.diagnostiek.kwaliteit.categorie,'detail-mislukt');
});

test('herstel van een gewone GET behoudt de ANHP-identificatie', async t => {
  const b = { ...bron, url:'https://identificatie.invalid/feed', ophaalroute:'anhp-user-agent' };
  const ronde = maakRonde({}, new Map([[b.id, { url:b.url, herstel:'ETIMEDOUT' }]]));
  assert.ok(geschikt(b));
  ronde.selecteer([b]);
  const { haalOp, zetHostRoute } = require('../basis/hulpmiddelen');
  const oud = process.env.NHANP_ROUTES;
  t.after(() => { if (oud === undefined) delete process.env.NHANP_ROUTES; else process.env.NHANP_ROUTES = oud; });
  delete process.env.NHANP_ROUTES;
  zetHostRoute('identificatie.invalid',b.ophaalroute);
  const aanvragen = [];
  t.mock.method(global,'fetch',async (url,opties)=>{
    aanvragen.push(opties.headers['User-Agent']);
    return new Response('ok');
  });
  await ronde.meet(b,()=>haalOp(b.url));
  assert.deepEqual(aanvragen,['ANHP/1.0']);
});

test("herstel meet verschillende hosts en onderscheidt twee time-outs van een ontvangen antwoord", async () => {
  const bronnen = ['een','een','twee'].map((host,i)=>({...bron,id:String(i),url:'https://'+host+'.invalid/'+i}));
  const ronde = maakRonde({},new Map(bronnen.map(b=>[b.id,{url:b.url,herstel:'ETIMEDOUT'}])));
  ronde.selecteer(bronnen);
  await ronde.meet(bronnen[0],()=>observeer(bronnen[0].url,{},fout('ETIMEDOUT')));
  await ronde.meet(bronnen[1],()=>observeer(bronnen[1].url,{}));
  assert.deepEqual(ronde.diagnose('0'),{eersteFout:'ETIMEDOUT',hostsMetVerbindingsfout:2,tweedeFout:'ETIMEDOUT'});
  assert.deepEqual(ronde.diagnose('1'),{eersteFout:'ETIMEDOUT',hostsMetVerbindingsfout:2});
  assert.equal(ronde.diagnose('ander'),null);
});

test("officiële documentlink komt ook op de tweede runner bij het juiste bericht", async t => {
  const overheid = require("../basis/overheid");
  const url = "https://zoek.officielebekendmakingen.nl/gmb-2026-321.html";
  const doc = "https://repository.overheid.nl/frbr/officielepublicaties/gmb/2026/gmb-2026-321/1/html/gmb-2026-321.html";
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"runner-overheid-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const pad = path.join(dir,"lijst.json");
  const env = {GITHUB_RUN_ID:"9", GITHUB_SHA:"abc", NHANP_GEMEENTE:"test"};
  const eerste = maakRonde({...env,NHANP_UITVOER:pad},new Map());
  overheid.onthoud(url,doc);
  await eerste.schrijf([bron],[{bronId:bron.id,url}],new Map(),new Map(),new Map(),new Map(),()=>null);
  overheid.onthoud(url,doc.replace("/1/html/","/2/html/"));
  const tweede = maakRonde(env,await lees({...env,NHANP_INVOER:pad}));
  assert.deepEqual(tweede.selecteer([bron]),[]);
  const items = [];
  tweede.voegSamen([bron],items,new Map(),new Map(),new Map(),new Map());
  assert.equal(overheid.documentUrl(items[0].url),doc);
});
