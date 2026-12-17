const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap(); // vóór het laden van nh-anp.js
const r = require("../basis/bronritme");
const z = require("../nh-anp");

const UUR = 3600 * 1000;
const DAG = 24 * UUR;
const START = new Date("2026-12-01T06:07:00Z");

// Een bron en een simulatie: elk uur een run. Per run draait de bron alleen als hij aan de beurt is
// (precies zoals nh-anp.js), en dan ziet de scrape de berichten die op dat moment al gepubliceerd zijn.
// publiceer(nu) geeft de nieuwe berichten die er op dat moment bij zijn gekomen (aantal).
function simuleer({ dagen, bron = { id: "b", soort: "nieuws" }, publiceer, alles = false }) {
  const status = { bronnen: {} };
  const publicaties = []; // { url, tijd }
  const geschiedenis = [];
  const scrapes = [];
  let teller = 0;
  for (let uur = 0; uur < dagen * 24; uur++) {
    const nu = new Date(START.getTime() + uur * UUR);
    const nieuw = publiceer(nu, uur);
    for (let i = 0; i < nieuw; i++) publicaties.push({ url: `https://x.nl/${teller++}`, gepubliceerdOp: nu.toISOString() });
    if (!z.isAanDeBeurt(bron, status, nu, alles)) continue;
    scrapes.push(nu);
    const vorig = status.bronnen[bron.id] || {};
    // De scraper ziet de berichten van de laatste 2 dagen (zoals het ophaalvenster in de echte scrapers).
    const items = publicaties.filter((p) => nu.getTime() - new Date(p.gepubliceerdOp).getTime() <= 2 * DAG);
    const res = vastOfBijwerk(bron, vorig, items, nu);
    status.bronnen[bron.id] = { laatsteScrape: nu.toISOString(), ...(res ? { ritme: res } : {}) };
    geschiedenis.push({ uur, niveau: r.effectiefNiveau(bron, res), snelheid: res && res.snelheid });
  }
  return { status, geschiedenis, scrapes, publicaties };
}
function vastOfBijwerk(bron, vorig, items, nu) {
  if (r.vastRitme(bron)) return vorig.ritme;
  return r.bijwerk({ vorig: vorig.ritme, items, gelukt: true, nu }).ritme;
}
const scrapesPerDag = (scrapes, vanDag, totDag) =>
  scrapes.filter((t) => t >= new Date(START.getTime() + vanDag * DAG) && t < new Date(START.getTime() + totDag * DAG)).length / (totDag - vanDag);
const niveauOp = (g, dag) => g.filter((x) => x.uur <= dag * 24).pop().niveau;

test("een nieuwe bron begint actief en draait elk uur mee, ook als hij nooit iets plaatst", () => {
  const { geschiedenis, scrapes } = simuleer({ dagen: 6, publiceer: () => 0 });
  assert.ok(geschiedenis.every((x) => x.niveau === r.ACTIEF), "de eerste week blijft elke bron actief");
  assert.equal(scrapes.length, 6 * 24, "elk uur een scrape");
});

test("een bron die niets plaatst wordt rustig en daarna extreem rustig, met 2x en dan 1x per dag", () => {
  const { geschiedenis, scrapes } = simuleer({ dagen: 30, publiceer: () => 0 });
  assert.equal(niveauOp(geschiedenis, 6), r.ACTIEF, "pas na 7 dagen waarnemen mag een bron omlaag");
  assert.equal(niveauOp(geschiedenis, 9), r.RUSTIG);
  assert.equal(niveauOp(geschiedenis, 20), r.EXTREEM);
  // Er is nooit een sprong van actief naar extreem in een run.
  const volgorde = geschiedenis.map((x) => x.niveau).filter((n, i, a) => i === 0 || n !== a[i - 1]);
  assert.deepEqual(volgorde, [r.ACTIEF, r.RUSTIG, r.EXTREEM]);
  const eersteRustig = geschiedenis.find((x) => x.niveau === r.RUSTIG).uur;
  const eersteExtreem = geschiedenis.find((x) => x.niveau === r.EXTREEM).uur;
  assert.ok(eersteExtreem - eersteRustig >= r.GRENZEN.MIN_VERBLIJF_DAGEN * 24, "minstens 3 dagen op rustig voor de volgende stap");
  assert.ok(Math.abs(scrapesPerDag(scrapes, 7, 10) - 2) < 0.7, `rustig: ~2 scrapes per dag (was ${scrapesPerDag(scrapes, 7, 10)})`);
  assert.ok(Math.abs(scrapesPerDag(scrapes, 22, 30) - 1) < 0.35, `extreem rustig: ~1 scrape per dag (was ${scrapesPerDag(scrapes, 22, 30)})`);
});

test("een bron die rustig is en weer veel plaatst gaat meteen terug naar actief (uitbarsting)", () => {
  // Dag 0-14 stil, op dag 16 komen er 5 berichten in een uur.
  const { geschiedenis } = simuleer({ dagen: 20, publiceer: (nu, uur) => (uur === 16 * 24 + 5 ? 5 : 0) });
  assert.notEqual(niveauOp(geschiedenis, 15), r.ACTIEF, "voor de uitbarsting stond hij op rustig of extreem rustig");
  const na = geschiedenis.filter((x) => x.uur > 16 * 24 + 5 && x.uur <= 16 * 24 + 5 + 30);
  assert.ok(na.some((x) => x.niveau === r.ACTIEF), "binnen een dag na de uitbarsting is hij weer actief");
});

test("een extreem rustige bron met 3 berichten in 2 dagen is meteen weer actief; met 1 bericht blijft hij extreem", () => {
  let status = null;
  const stil = r.bijwerk({ vorig: undefined, items: [], gelukt: true, nu: START }).ritme;
  stil.niveau = r.EXTREEM;
  stil.sinds = new Date(START.getTime() - 40 * DAG).toISOString();
  stil.sindsNiveau = new Date(START.getTime() - 20 * DAG).toISOString();
  const nu = new Date(START.getTime() + 1 * UUR);
  const een = r.bijwerk({ vorig: stil, items: [{ url: "https://x.nl/a", gepubliceerdOp: nu.toISOString() }], gelukt: true, nu });
  assert.equal(een.naar, r.EXTREEM, "een enkel bericht is geen reden om op te schuiven");
  const drie = r.bijwerk({
    vorig: stil,
    items: ["a", "b", "c"].map((k) => ({ url: `https://x.nl/${k}`, gepubliceerdOp: nu.toISOString() })),
    gelukt: true,
    nu,
  });
  assert.equal(drie.naar, r.ACTIEF);
  assert.match(drie.reden, /uitbarsting/);
  assert.equal(drie.veranderd, true);
  void status;
});

test("een bron die gestaag plaatst (elke dag iets) blijft actief", () => {
  const { geschiedenis } = simuleer({ dagen: 30, publiceer: (nu, uur) => (uur % 24 === 10 ? 1 : 0) });
  assert.ok(geschiedenis.every((x) => x.niveau === r.ACTIEF));
});

test("een bron die ongeveer elke 3 dagen iets plaatst wordt rustig maar niet extreem rustig", () => {
  const { geschiedenis } = simuleer({ dagen: 45, publiceer: (nu, uur) => (uur % 72 === 30 ? 1 : 0) });
  assert.equal(niveauOp(geschiedenis, 44), r.RUSTIG);
  assert.ok(!geschiedenis.some((x) => x.niveau === r.EXTREEM), "0,33 per dag is ruim boven de grens voor extreem rustig");
});

test("hysterese: een bron die om de twee weken een bericht plaatst springt niet bij elk bericht heen en weer", () => {
  const { geschiedenis } = simuleer({ dagen: 70, publiceer: (nu, uur) => (uur % (14 * 24) === 5 * 24 ? 1 : 0) });
  const wissels = geschiedenis.map((x) => x.niveau).filter((n, i, a) => i > 0 && n !== a[i - 1]).length;
  assert.ok(wissels <= 3, `weinig niveauwissels (was ${wissels})`);
});

test("een bron die plots minder plaatst zakt pas na genoeg waarnemen, ook als hij eerst heel druk was", () => {
  // 6 berichten per dag gedurende 10 dagen, daarna niets meer.
  const { geschiedenis } = simuleer({ dagen: 40, publiceer: (nu, uur) => (uur < 10 * 24 && uur % 4 === 0 ? 1 : 0) });
  assert.equal(niveauOp(geschiedenis, 10), r.ACTIEF);
  assert.equal(niveauOp(geschiedenis, 14), r.ACTIEF, "de recente drukte telt nog even mee (halfwaardetijd)");
  assert.notEqual(niveauOp(geschiedenis, 39), r.ACTIEF, "na een paar weken stilte is hij gezakt");
});

test("een mislukte scrape verandert het ritme niet (niet bijtellen, niet terugvallen)", () => {
  const eerste = r.bijwerk({ vorig: undefined, items: [{ url: "https://x.nl/1", gepubliceerdOp: START.toISOString() }], gelukt: true, nu: START }).ritme;
  const na = r.bijwerk({ vorig: eerste, items: [], gelukt: false, nu: new Date(START.getTime() + 20 * DAG) });
  assert.equal(na.ritme, eerste);
  assert.equal(na.veranderd, false);
  assert.equal(r.bijwerk({ vorig: undefined, items: [], gelukt: false, nu: START }).ritme, null, "een mislukte eerste scrape start geen waarneming");
});

test("de berichten van de eerste scrape zijn de uitgangssituatie, geen nieuws", () => {
  const items = Array.from({ length: 50 }, (_, i) => ({ url: `https://x.nl/${i}`, gepubliceerdOp: START.toISOString() }));
  const { ritme } = r.bijwerk({ vorig: undefined, items, gelukt: true, nu: START });
  assert.deepEqual(ritme.dagen, {});
  assert.equal(ritme.niveau, r.ACTIEF);
  assert.equal(Object.keys(ritme.sleutels).length, 50);
});

test("een oud bericht dat voor het eerst opduikt (diepere pagina) telt niet als nieuw; een bericht zonder datum wel", () => {
  const eerste = r.bijwerk({ vorig: undefined, items: [], gelukt: true, nu: START }).ritme;
  const nu = new Date(START.getTime() + 2 * UUR);
  const oud = { url: "https://x.nl/oud", gepubliceerdOp: new Date(nu.getTime() - 10 * DAG).toISOString() };
  const zonderDatum = { url: "https://x.nl/zonder-datum", titel: "Zonder datum" };
  const res = r.bijwerk({ vorig: eerste, items: [oud, zonderDatum, zonderDatum], gelukt: true, nu }).ritme;
  assert.equal(res.dagen[r.dagVan(nu)], 1, "alleen het bericht zonder datum telt, en maar een keer");
  // En ze komen de volgende keer niet opnieuw als nieuw binnen.
  const nog = r.bijwerk({ vorig: res, items: [oud, zonderDatum], gelukt: true, nu: new Date(nu.getTime() + UUR) }).ritme;
  assert.equal(nog.dagen[r.dagVan(nu)], 1);
});

test("de bewaarde staat blijft klein: oude dagen en sleutels worden opgeruimd en de sleutellijst is begrensd", () => {
  let ritme = r.bijwerk({ vorig: undefined, items: [], gelukt: true, nu: START }).ritme;
  for (let dag = 1; dag <= 60; dag++) {
    const nu = new Date(START.getTime() + dag * DAG);
    const items = Array.from({ length: 20 }, (_, i) => ({ url: `https://x.nl/${dag}-${i}`, gepubliceerdOp: nu.toISOString() }));
    ritme = r.bijwerk({ vorig: ritme, items, gelukt: true, nu }).ritme;
  }
  assert.ok(Object.keys(ritme.dagen).length <= r.GRENZEN.DAG_BEWAAR);
  assert.ok(Object.keys(ritme.sleutels).length <= 400);
});

test("vaste uitzonderingen: agenda blijft dagelijks, nooitVertragen blijft actief, ook na maanden stilte", () => {
  const agenda = { id: "a", soort: "agenda" };
  const storing = { id: "s", soort: "nieuws", nooitVertragen: true };
  assert.equal(r.vastRitme(agenda), "agenda");
  assert.equal(r.vastRitme(storing), "nooitVertragen");
  assert.equal(r.vastRitme({ id: "n", soort: "nieuws" }), null);
  const stilteRitme = { niveau: r.EXTREEM };
  assert.equal(r.effectiefNiveau(storing, stilteRitme), r.ACTIEF);
  assert.equal(z.bronInterval(agenda, {}), 20 * UUR);
  const { geschiedenis, status } = simuleer({ dagen: 20, bron: storing, publiceer: () => 0 });
  assert.ok(geschiedenis.every((x) => x.niveau === r.ACTIEF));
  assert.equal(status.bronnen.s.ritme, undefined, "vaste bronnen krijgen geen ritme");
});

test("elke bron wordt meegenomen: ook een bron van een andere gemeente of van _regio, zonder iets in te stellen", () => {
  // Het ritme hangt alleen aan de bron-id in status.json. Drie bronnen uit verschillende "gemeenten" in een run.
  const bronnen = [{ id: "zaanstad-x", soort: "nieuws" }, { id: "wormerland-y", soort: "nieuws" }, { id: "regio-z", soort: "nieuws" }];
  const status = { bronnen: {} };
  for (const b of bronnen) {
    const res = r.bijwerk({ vorig: status.bronnen[b.id] && status.bronnen[b.id].ritme, items: [], gelukt: true, nu: START });
    status.bronnen[b.id] = { laatsteScrape: START.toISOString(), ritme: res.ritme };
  }
  for (const b of bronnen) assert.equal(r.effectiefNiveau(b, status.bronnen[b.id].ritme), r.ACTIEF);
  // Een bron die later wordt toegevoegd begint zelf ook actief en draait direct mee.
  const nieuw = { id: "nieuwe-bron", soort: "nieuws" };
  assert.equal(z.isAanDeBeurt(nieuw, status, START, false), true);
  assert.equal(r.effectiefNiveau(nieuw, undefined), r.ACTIEF);
});

test("handmatig 'alles' draait ook rustige en extreem rustige bronnen mee", () => {
  const nu = new Date(START.getTime() + 5 * 60000);
  const status = { bronnen: { b: { laatsteScrape: START.toISOString(), ritme: { niveau: r.EXTREEM } } } };
  assert.equal(z.isAanDeBeurt({ id: "b", soort: "nieuws" }, status, nu, false), false);
  assert.equal(z.isAanDeBeurt({ id: "b", soort: "nieuws" }, status, nu, true), true);
});

test("planning: rustig komt na 12 uur aan de beurt, extreem rustig na 24 uur, ook als de run iets later begint", () => {
  const laatst = START;
  const rustig = { bronnen: { b: { laatsteScrape: laatst.toISOString(), ritme: { niveau: r.RUSTIG } } } };
  const extreem = { bronnen: { b: { laatsteScrape: laatst.toISOString(), ritme: { niveau: r.EXTREEM } } } };
  const b = { id: "b", soort: "nieuws" };
  const na = (uren) => new Date(laatst.getTime() + uren * UUR);
  assert.equal(z.isAanDeBeurt(b, rustig, na(10), false), false);
  assert.equal(z.isAanDeBeurt(b, rustig, na(12), false), true);
  assert.equal(z.isAanDeBeurt(b, extreem, na(20), false), false);
  assert.equal(z.isAanDeBeurt(b, extreem, na(23), false), true);
});

test("een bron met fouten wordt trager bekeken, maar zakt niet in ritme door die fouten", () => {
  const b = { id: "b", soort: "nieuws" };
  assert.equal(z.bronInterval(b, { opeenvolgendFout: 12, ritme: { niveau: r.ACTIEF } }), 6 * UUR, "foutbackoff tot hoogstens 6 uur");
  assert.equal(z.bronInterval(b, { opeenvolgendFout: 12, ritme: { niveau: r.RUSTIG } }), 12 * UUR, "nooit vaker dan het niveau toestaat, en nooit langer dan dat niveau");
  assert.equal(z.bronInterval(b, { opeenvolgendFout: 0, opeenvolgendLeeg: 40, ritme: { niveau: r.ACTIEF } }), 25 * 60000, "lege scrapes zonder fout vertragen niet");
});

test("de snelheid is een gewogen gemiddelde: recente dagen tellen zwaarder dan oude", () => {
  const nu = new Date("2026-12-20T20:00:00Z");
  const basis = { niveau: r.ACTIEF, sinds: "2026-12-01T00:00:00.000Z", sindsNiveau: "2026-12-01T00:00:00.000Z", sleutels: {} };
  const recent = r.snelheid({ ...basis, dagen: { "2026-12-19": 6, "2026-12-20": 2 } }, nu);
  const oud = r.snelheid({ ...basis, dagen: { "2026-12-05": 6, "2026-12-06": 2 } }, nu);
  assert.ok(recent > oud * 2, `recent (${recent}) telt veel zwaarder dan oud (${oud})`);
  assert.equal(r.snelheid({ ...basis, sinds: nu.toISOString(), dagen: {} }, nu), null, "nog geen volle dag waargenomen");
});

test("een echte run bewaart het ritme in status.json en toont het in bronstatus.json, voor elke bron die meedraaide", async () => {
  fs.rmSync(map, { recursive: true, force: true });
  fs.mkdirSync(map);
  const nu = new Date();
  const bericht = { bronId: "bekendmakingen", bronNaam: "Bron", url: "https://voorbeeld.nl/een", titel: "Een gewoon bericht over de gemeente", samenvatting: "Een gewoon bericht over de gemeente en haar inwoners.", gepubliceerdOp: nu.toISOString() };
  const draai = (extra) => z.draai({ nu: extra || nu, apiKey: null, env: {}, scrape: async () => [bericht], haalTekst: async () => {} });
  await draai();
  const status = leesData(map, "status.json");
  const ritme = status.bronnen.bekendmakingen.ritme;
  assert.ok(ritme, "het ritme staat bij de bron");
  assert.equal(ritme.niveau, r.ACTIEF, "een bron begint actief");
  assert.deepEqual(ritme.dagen, {}, "de berichten van de eerste keer kijken zijn de uitgangssituatie");
  const view = leesData(map, "bronstatus.json").bronnen.bekendmakingen;
  assert.equal(view.ritme.niveau, r.ACTIEF);
  // Elke bron die meedraaide heeft een ritme, behalve de vaste (agenda, nooitVertragen).
  for (const [id, t] of Object.entries(status.bronnen)) {
    const v = leesData(map, "bronstatus.json").bronnen[id];
    if (v && v.ritme.niveau !== "vast") assert.ok(t.ritme, `${id} heeft een ritme`);
  }
});
