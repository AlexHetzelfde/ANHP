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
    url => observeer(url, {}, {cause:{errors:[{code:'ETIMEDOUT'},{code:'ENETUNREACH'}]}}),
    url => observeer(url, {}, fout('UND_ERR_CONNECT_TIMEOUT')),
    url => observeer(url, {}, fout('EAI_AGAIN')),
    url => observeer(url, {}, fout('CERT_HAS_EXPIRED')),
    url => observeer(url+'/detail', {}, fout('ETIMEDOUT')),
    url => observeer(url, {method:'POST'}, fout('ETIMEDOUT')),
    url => { observeer(url, {}, fout('ETIMEDOUT')); observeer(url, {}); },
    url => observeer(url, {}, fout('ETIMEDOUT')),
    url => observeer(url, {}, fout('ETIMEDOUT')),
    url => observeer(url, {}, fout('ETIMEDOUT')),
  ];
  const bs = acties.map((_,i)=>({ ...bron, id:'b'+i, url:bron.url+i }));
  await Promise.all(bs.map((b,i)=>eerste.meet(b,async()=>{
    await Promise.resolve();
    acties[i](b.url);
  })));
  const fouten = new Map(bs.slice(0,9).map(b=>[b.id,{bericht:'fout'}]));
  await eerste.schrijf(bs,[{bronId:'b7'}],fouten,new Map(),new Map(),new Map(),
    url=>url.endsWith('8') ? {soort:'weigering'} : null);
  const invoer = await lees({...env,NHANP_INVOER:pad});
  const tweede = maakRonde(env,invoer);
  assert.deepEqual(tweede.selecteer(bs),bs.slice(0,3));
  assert.equal(tweede.meet(bs[0],tweedePoging),true);
  assert.equal(tweedePoging(),false);
  assert.equal((await lees({...env,NHANP_INVOER:pad,GITHUB_RUN_ID:'9'})).size,0);
  await fs.writeFile(pad, '{');
  assert.equal((await lees({...env,NHANP_INVOER:pad})).size,0);
});
