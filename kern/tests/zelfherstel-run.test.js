"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { controleer, rapporteer } = require("../gereedschap/runcontrole");
const { maakPaklijst, PAKLIJST } = require("../gereedschap/levering");
const { start, achterstallig } = require("../gereedschap/bewaak-runs");
const { voegSamen } = require("../gereedschap/voeg-resultaten-samen");
const { nodig, uitstel, installeer } = require("../gereedschap/browsers");
const uitvoering = { id: "111", poging: "2" };
const nu = Date.now() - 60000;
function map(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "controle-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}
function schrijf(pad, naam, info) {
  fs.mkdirSync(pad, {recursive:true});
  fs.writeFileSync(path.join(pad, naam + ".json"), JSON.stringify(info));
}
function maak(pad, gemeente, tijd, extra = {}) {
  const gegenereerdOp = new Date(tijd).toISOString();
  schrijf(pad, "berichten", {gegenereerdOp, berichten:[]});
  schrijf(pad, "agenda", {gegenereerdOp, items:[]});
  schrijf(pad, "status", {gegenereerdOp, bronnen:{}, uitvoering:{...uitvoering, gemeente}, ...extra});
  if (path.basename(pad).startsWith("poging-")) maakPaklijst(pad);
}

test("Browserinstallatie is begrensd en uitval isoleert alleen de betreffende route", () => {
  const b = [{ophaalroute:"firefox"}, {ophaalroute:"firefox"}, {}, {ophaalroute:"chromium"}];
  assert.deepEqual(nodig(b), ["firefox", "chromium"]);
  assert.deepEqual(nodig([{}]), []);
  const tijden = [];
  assert.equal(installeer("firefox", s => { tijden.push(s); return false; }), false);
  assert.deepEqual(tijden, [100]);
  const stappen = [true, false, true, true];
  assert.equal(installeer("chromium", () => stappen.shift()), true);
  assert.equal(stappen.length, 0);
  const env = {NHANP_BROWSER_UITVAL:"firefox"};
  assert.deepEqual(b.filter(x => !uitstel(x,env)), b.slice(2));
});

test("Zonder Firefox blijven de andere bronnen draaien en de uitgestelde agenda krijgt direct een nieuwe beurt", async t => {
  const dir = map(t);
  process.env.NHANP_DATA_DIR = dir;
  process.env.NHANP_GEMEENTE = "zaanstad";
  const gemeenten = require("../basis/gemeenten");
  const bronnen = ["normaal", "nieuw-browser", "ander-browser"].map(id =>
    ({id, naam:id, soort:"nieuws", categorie:"lokaal", type:"rss", url:"https://test.invalid/" + id}));
  Object.assign(bronnen[1], {ophaalroute:"firefox", soort:"agenda"});
  bronnen[2].ophaalroute = "chromium";
  t.mock.method(gemeenten, "bronnenVoor", () => bronnen);
  const { draai } = require("../nh-anp");
  const oud = {laatsteScrape:new Date(nu-300000).toISOString(), opeenvolgendFout:2};
  schrijf(dir,"status",{bronnen:{"nieuw-browser":oud}});
  const gezien = [];
  const run = (tijd,env) => draai({nu:new Date(tijd), apiKey:"", env:{...env, NHANP_GEMEENTE:"zaanstad",
    GITHUB_RUN_ID:"111", GITHUB_RUN_ATTEMPT:"2"}, scrape:async lijst => { gezien.push(...lijst.map(b => b.id)); return []; },
    haalTekst:async()=>{}, pauze:async()=>{}});
  await run(nu,{NHANP_BROWSER_UITVAL:"firefox",NHANP_ALLES:"1"});
  assert.deepEqual(gezien, ["normaal","ander-browser"]);
  const status = () => JSON.parse(fs.readFileSync(path.join(dir,"status.json")));
  const b = status().bronnen["nieuw-browser"];
  assert.equal(b.opeenvolgendFout, 2);
  assert.equal(b.laatsteScrape, oud.laatsteScrape);
  assert.deepEqual(status().laatsteRun.browserUitgesteld, ["nieuw-browser"]);
  assert.equal(controleer(dir,"zaanstad",uitvoering,null,nu),null);
  gezien.length=0;
  await run(nu+60000,{});
  assert.deepEqual(gezien, ["nieuw-browser"]);
  assert.equal(status().bronnen["nieuw-browser"].browserUitgesteld,undefined);
});

test("Afgebroken gemeentejob houdt vorige data, alleen verse geplande gemeenten tellen mee", t => {
  const dir = map(t), van = path.join(dir,"in"), naar = path.join(dir,"data");
  const plan = ["regio","haarlem","zaanstad"];
  maak(path.join(naar,"zaanstad"),"zaanstad",nu-7200000);
  maak(path.join(van,"poging-1-data-zaanstad"),"zaanstad",nu);
  for (const g of ["regio","haarlem"]) maak(path.join(van,"poging-2-data-"+g),g,nu);
  const uitvoer = path.join(dir,"uit");
  const resultaat = spawnSync(process.execPath,[path.resolve(__dirname,"../gereedschap/voeg-resultaten-samen.js"),
    "--van",van,"--naar",naar,"--controle"],{encoding:"utf8",env:{...process.env,
    NHANP_PLAN:JSON.stringify({gemeente:plan}),GITHUB_RUN_ID:"111",GITHUB_RUN_ATTEMPT:"2",
    GITHUB_OUTPUT:uitvoer,GITHUB_STEP_SUMMARY:path.join(dir,"verslag")}});
  assert.equal(resultaat.status,1);
  assert.match(resultaat.stderr,/zaanstad.*geen resultaat/);
  assert.match(fs.readFileSync(uitvoer,"utf8"),/aantal=2\nbijgewerkt=haarlem regio\ngemist=zaanstad/);
  assert.deepEqual(achterstallig(naar,plan,nu),["zaanstad"]);
  assert.deepEqual(rapporteer(naar,["regio"],{bijgewerkt:["regio"]},{}).achterstand,["zaanstad"]);
  maak(path.join(van,"poging-2-data-zaanstad"),"zaanstad",nu);
  const herstel = voegSamen(van,naar,["zaanstad"],uitvoering);
  assert.deepEqual(herstel.bijgewerkt,["zaanstad"]);
  assert.deepEqual(rapporteer(naar,["zaanstad"],herstel,{}).achterstand,[]);
  assert.deepEqual(achterstallig(naar,plan,nu),[]);
});

test("Verkeerde poging, oude data, gemengde tijdstempels en onleesbare bestanden worden geweigerd", t => {
  const dir = map(t);
  maak(dir,"test",nu);
  assert.match(controleer(dir,"test",uitvoering,nu,nu),/nieuwer/);
  for(const u of [{id:"112",poging:"2"},{id:"111",poging:"1"}]) assert.match(controleer(dir,"test",u,null,nu),/andere/);
  assert.match(controleer(dir,"ander",uitvoering,null,nu),/gemeente/);
  schrijf(dir,"agenda",{gegenereerdOp:new Date(nu-1).toISOString(),items:[]});
  assert.match(controleer(dir,"test",uitvoering,null,nu),/tijdstempels/);
  fs.rmSync(path.join(dir,"agenda.json"));
  assert.match(controleer(dir,"test",uitvoering,null,nu),/onleesbaar/);
});

test("Geen enkele gemeente geleverd blijft zichtbaar, een leeg plan start nooit alles", t => {
  const dir = map(t);
  const u = voegSamen(dir,dir,["regio","nieuw"],uitvoering);
  assert.equal(u.geweigerd.length,2);
  assert.deepEqual(rapporteer(dir,["regio","nieuw"],u,{}).gemist,["regio","nieuw"]);
  assert.equal(start("nh-anp-run.yml",[],{GITHUB_REF:"refs/heads/main"},nu,assert.fail),false);
});

test("Alleen ontbrekende gemeenten op main, geen lus of verdringing, stille P2000-feed blijft met rust", () => {
  const env = {GITHUB_REF:"refs/heads/main", GITHUB_RUN_ID:"111", NHANP_ALLES:"1"};
  const opdrachten = [];
  let runs = [{databaseId:111,status:"in_progress"}];
  const gh = (...args) => args[0]==="run" ? JSON.stringify(runs) : opdrachten.push(args);
  const startNieuws = extra => start("nh-anp-run.yml",["nieuw"],{...env,...extra},nu,gh);
  assert.equal(startNieuws({}),true);
  assert.deepEqual(opdrachten[0].slice(-6),["-f","inhaal=true","-f","gemeenten=nieuw","-f","alles=true"]);
  assert.equal(startNieuws({NHANP_INHAAL:"true"}),false);
  assert.equal(startNieuws({GITHUB_REF:"refs/heads/test"}),false);
  runs.push({databaseId:222,status:"queued"});
  assert.equal(startNieuws({}),false);
  runs=[{status:"completed",conclusion:"success",updatedAt:new Date(nu).toISOString()}];
  assert.equal(start("p2000-run.yml",[],env,nu,gh),false);
  assert.equal(start("p2000-run.yml",[],env,nu+46*60000,gh),true);
  assert.equal(opdrachten.length,2);
});

test("Na volledige stilstand halen bestaande nieuwslijsten in vanaf de vorige gemeenterun", () => {
  const { metInhaalvenster } = require("../basis/hulpmiddelen");
  const tijd = new Date("2026-12-30T12:00Z");
  const vorig = { laatsteSucces: "2026-12-25T10:00Z" };
  const dagen = (status, vorigeRun, soort = "nieuws") =>
    metInhaalvenster({ type: "rss", soort }, status, tijd, vorigeRun).inhaalDagen;
  assert.equal(dagen(vorig, "2026-12-27T09:00Z"), 3);
  assert.equal(dagen({ ...vorig, browserUitgesteld: {} }, "2026-12-30T09:00Z"), 5);
  assert.equal(dagen(vorig, "2026-12-29T23:00Z"), undefined);
  assert.equal(dagen(undefined, "2026-12-27T09:00Z"), undefined);
  assert.equal(dagen(vorig, "2026-12-27T09:00Z", "agenda"), undefined);
});

test("Een recente gemeente met een onvolledige levering blijft intact tot het herstel slaagt", t => {
  const dir = map(t), van = path.join(dir, "in"), naar = path.join(dir, "data");
  const oud = path.join(naar, "zaanstad"), bron = path.join(van, "poging-2-data-zaanstad");
  maak(oud, "zaanstad", nu - 60000);
  schrijf(oud, "gezien", { marker: "bewaren" });
  schrijf(path.join(oud, "teksten"), "2026-12-30", { items: { a: 1 } });
  const inhoud = () => fs.readdirSync(oud, { recursive: true, withFileTypes: true })
    .filter(d => d.isFile()).map(d => [d.name, fs.readFileSync(path.join(d.parentPath, d.name), "utf8")]).sort();
  const origineel = inhoud();
  maak(bron, "zaanstad", nu);
  const voeg = () => voegSamen(van, naar, ["zaanstad"], uitvoering);
  const weiger = reden => {
    const r = voeg();
    assert.deepEqual(r.bijgewerkt, []);
    assert.match(r.geweigerd[0].reden, reden);
    assert.deepEqual(inhoud(), origineel);
    return r;
  };
  // De drie kernbestanden hebben een geldige, maar al vóór verzending gekrompen paklijst.
  weiger(/vóór overdracht/);
  maakPaklijst(bron, ["gezien.json"]);
  weiger(/gezien.json/);
  fs.cpSync(path.join(oud, "teksten"), path.join(bron, "teksten"), { recursive: true });
  schrijf(bron, "gezien", { marker: "nieuw" });
  maakPaklijst(bron);
  const archief = path.join(bron, "teksten", "2026-12-30.json");
  fs.unlinkSync(archief);
  const fout = weiger(/na overdracht: teksten\/2026-12-30.json/);
  const verslag = rapporteer(naar, ["zaanstad"], fout, {});
  assert.match(verslag.redenen.zaanstad, /2026-12-30/);
  assert.deepEqual(achterstallig(naar, ["zaanstad"], nu), ["zaanstad"]);
  assert.deepEqual(rapporteer(naar, [], { bijgewerkt: [] }, {}).redenen, verslag.redenen);
  fs.copyFileSync(path.join(oud, "teksten", "2026-12-30.json"), archief);
  const herstel = voeg();
  assert.deepEqual(herstel.bijgewerkt, ["zaanstad"]);
  assert.deepEqual(rapporteer(naar, ["zaanstad"], herstel, {}).redenen, {});
  assert.deepEqual(achterstallig(naar, ["zaanstad"], nu), []);
  assert.equal(fs.existsSync(path.join(oud, PAKLIJST)), false);
});

test("Controleer ook nieuwe bestanden, inhoud, extra bestanden en de paklijst zelf", t => {
  const dir = map(t), bron = path.join(dir, "poging-2-data-nieuw"), naar = path.join(dir, "data");
  maak(bron, "nieuw", nu);
  const weiger = reden => {
    const r = voegSamen(dir, naar, ["nieuw"], uitvoering);
    assert.match(r.geweigerd[0].reden, reden);
    assert.equal(fs.existsSync(path.join(naar, "nieuw")), false);
  };
  schrijf(bron, "nieuw", { a: 1 });
  weiger(/extra bestanden/);
  maakPaklijst(bron);
  schrijf(bron, "nieuw", { a: 2 });
  weiger(/inhoud gewijzigd/);
  fs.unlinkSync(path.join(bron, "nieuw.json"));
  weiger(/ontbreekt na overdracht/);
  fs.writeFileSync(path.join(bron, PAKLIJST), "{");
  weiger(/onleesbare paklijst/);
  fs.unlinkSync(path.join(bron, PAKLIJST));
  weiger(/paklijst ontbreekt/);
});

test("Alleen door het tekstarchief opgeruimde dagen mogen uit de vorige levering verdwijnen", async t => {
  const dir = map(t), bron = path.join(dir, "poging-2-data-nieuw"), naar = path.join(dir, "data");
  const oud = path.join(naar, "nieuw");
  maak(oud, "nieuw", nu - 60000);
  maak(bron, "nieuw", nu);
  for (const map of [oud, bron]) {
    schrijf(path.join(map, "teksten"), "2026-12-01", { items: {} });
    schrijf(path.join(map, "teksten"), "2026-12-30", { items: {} });
  }
  const log = require("../basis/runlog").maakRunLog();
  await require("../verwerking/tekstarchief").ruimOp(path.join(bron, "teksten"), "2026-12-31", 14, log);
  maakPaklijst(bron);
  assert.equal(voegSamen(dir, naar, ["nieuw"], uitvoering).geweigerd.length, 1);
  maakPaklijst(bron, log.opgeruimd);
  assert.deepEqual(voegSamen(dir, naar, ["nieuw"], uitvoering).bijgewerkt, ["nieuw"]);
  assert.deepEqual(fs.readdirSync(path.join(oud, "teksten")), ["2026-12-30.json"]);
});
