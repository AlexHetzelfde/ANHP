// Tests voor de pure kant van de AI-controle (verwerking/agenda-claim.js) en de AI-module (ai/agenda-claim-ai.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("../verwerking/agenda-claim");
const ai = require("../ai/agenda-claim-ai");

const FRAGMENT = "Het gezelschap geeft zijn debuut in de Bullekerk. Kaarten via de website.";
function claimItem(o = {}) {
  return {
    id: o.id || "a1",
    kop: o.kop || "Debuut van Zaans toneelgezelschap",
    bronId: "zaans-nl",
    bronNaam: "Zaans.nl",
    afkomst: "bron",
    startDag: o.startDag || "2026-12-20",
    eindDag: o.eindDag || o.startDag || "2026-12-20",
    zichtbaar: true,
    inAfwachting: false,
    relevantie: { zichtbaar: true, regel: "eerste-keer", woorden: "debuut", regelVersie: "v", filter: "eerste-of-jubileum", fragment: FRAGMENT, fragmentHash: "abc", ...(o.relevantie || {}) },
  };
}
const nu = new Date("2026-12-11T10:00:00Z");

test("kandidaten: alleen claim-items zonder oordeel en niet verlopen, dichtstbijzijnde eerst", () => {
  const items = [
    claimItem({ id: "laat", startDag: "2026-12-30" }),
    claimItem({ id: "vroeg", startDag: "2026-12-12" }),
    claimItem({ id: "klaar", relevantie: { ai: { oordeel: "ja" } } }),
    claimItem({ id: "verlopen", startDag: "2026-12-01" }),
    { ...claimItem({ id: "zonderfilter" }), relevantie: { zichtbaar: true, regel: null, filter: "alles" } },
    { ...claimItem({ id: "uitbericht" }), afkomst: "bericht" },
  ];
  assert.deepEqual(c.kiesClaimKandidaten(items, { vandaag: "2026-12-11" }).map((k) => k.id), ["vroeg", "laat"]);
  assert.equal(c.kiesClaimKandidaten(items, { vandaag: "2026-12-11", max: 1 }).length, 1);
});

test("oordeel nee verbergt het item, ja en twijfel laten het staan, een fout verandert niets", () => {
  const items = [claimItem({ id: "n" }), claimItem({ id: "j" }), claimItem({ id: "t" }), claimItem({ id: "f" })];
  const oordelen = new Map([
    ["n", { oordeel: "nee", soort: "geen", zin: null, reden: "vorig programma", model: "m" }],
    ["j", { oordeel: "ja", soort: "eerste-keer", zin: "Het gezelschap geeft zijn debuut in de Bullekerk.", reden: "eerste optreden" }],
    ["t", { oordeel: "twijfel", reden: "onduidelijk" }],
    ["f", { fout: "ontbreekt in het antwoord" }],
  ]);
  const { items: uit, stats } = c.pasOordelenToe(items, oordelen, { nu });
  const per = Object.fromEntries(uit.map((i) => [i.id, i]));
  assert.deepEqual(stats, { ja: 1, nee: 1, twijfel: 1, fout: 1 });
  assert.equal(per.n.zichtbaar, false);
  assert.equal(per.n.relevantie.zichtbaar, false);
  assert.equal(per.n.relevantie.ai.promptVersie, c.CLAIM_PROMPT_VERSIE);
  assert.equal(per.j.zichtbaar, true);
  assert.equal(per.j.relevantie.ai.zinKlopt, true);
  assert.equal(per.t.zichtbaar, true);
  assert.equal(per.f.relevantie.ai, undefined, "bij een fout blijft het item wachten op de volgende run");
});

test("een ja zonder letterlijke zin uit de tekst telt als twijfel, niet als bewijs", () => {
  assert.equal(c.controleerOordeel({ oordeel: "ja", zin: "Dit staat er helemaal niet", reden: "x" }, FRAGMENT).oordeel, "twijfel");
  assert.equal(c.controleerOordeel({ oordeel: "ja", zin: null }, FRAGMENT).oordeel, "twijfel");
  assert.equal(c.controleerOordeel({ oordeel: "ja", zin: "“Het gezelschap geeft zijn debuut in de Bullekerk.”" }, FRAGMENT).oordeel, "ja", "aanhalingstekens en hoofdletters maken niet uit");
  assert.ok(c.controleerOordeel({ oordeel: "misschien" }, FRAGMENT).fout);
  assert.ok(c.controleerOordeel(null, FRAGMENT).fout);
});

test("een eerder oordeel blijft gelden bij dezelfde prompt en hetzelfde fragment, anders niet", () => {
  const oud = { fragmentHash: "abc", ai: { oordeel: "nee", promptVersie: c.CLAIM_PROMPT_VERSIE, reden: "r" } };
  const nieuw = { zichtbaar: true, regel: "eerste-keer", fragmentHash: "abc" };
  const behouden = c.neemAiOordeelOver(nieuw, oud);
  assert.equal(behouden.zichtbaar, false);
  assert.equal(behouden.ai.oordeel, "nee");
  assert.equal(c.neemAiOordeelOver({ ...nieuw, fragmentHash: "andere" }, oud).ai, undefined);
  assert.equal(c.neemAiOordeelOver(nieuw, { ...oud, ai: { ...oud.ai, promptVersie: "oud" } }).ai, undefined);
  assert.equal(c.neemAiOordeelOver({ zichtbaar: false, regel: null }, oud).zichtbaar, false, "geen treffer meer: het woordfilter beslist");
});

test("tegenbewijs komt in het item, alleen bij eerste-keer, en verdwijnt als het register niets meer vindt", () => {
  const items = [claimItem({ id: "e" }), claimItem({ id: "j", relevantie: { regel: "jubileum" } })];
  const zoek = () => ({ titel: "Wintermarkt Zaandijk", dag: "2026-01-10" });
  const m = c.zetTegenbewijs(items, zoek);
  assert.equal(m.aantal, 1);
  assert.deepEqual(m.items[0].relevantie.tegenbewijs, { titel: "Wintermarkt Zaandijk", dag: "2026-01-10" });
  assert.equal(m.items[0].relevantie.zichtbaar, true, "tegenbewijs verbergt niets: het gaat als bewijs naar de AI");
  assert.equal(m.items[1].relevantie.tegenbewijs, undefined);
  assert.equal(c.zetTegenbewijs(m.items, () => null).items[0].relevantie.tegenbewijs, undefined);
});

// ---------- de AI-module ----------

const kandidaat = (id, extra = {}) => ({ id, titel: `Titel ${id}`, bronNaam: "Zaans.nl", startDag: "2026-12-20", regel: "eerste-keer", woorden: "debuut", fragment: `Fragment ${id}`, tegenbewijs: null, ...extra });

test("de prompt bevat fragment, gevonden woord en het register-tegenbewijs, en vraagt om een letterlijke zin", () => {
  const p = ai.bouwClaimPrompt([kandidaat("a"), kandidaat("b", { tegenbewijs: { titel: "Wintermarkt Zaandijk", dag: "2026-01-10" } })]);
  assert.match(p, /^AGENDAPUNT 1:/m);
  assert.match(p, /Fragment uit de tekst: Fragment a/);
  assert.match(p, /Gevonden: "debuut"/);
  assert.match(p, /Wintermarkt Zaandijk"\) stond al op 2026-01-10/);
  assert.equal((p.match(/Register van NH-ANP/g) || []).length, 1, "alleen bij het item met tegenbewijs");
  assert.match(p, /LETTERLIJK/);
});

test("de AI-uitvoer wordt per agendapunt teruggegeven en de verzoeken tellen", async () => {
  const roep = async (prompt) => ({
    model: "testmodel",
    verzoeken: 1,
    data: { resultaten: [{ nr: 1, oordeel: "nee", soort: "geen", zin: null, reden: "vervolg" }, { nr: 2, oordeel: "ja", soort: "eerste-keer", zin: "Fragment b", reden: "ok" }] },
  });
  const uit = await ai.beoordeelAgendaClaims([kandidaat("a"), kandidaat("b"), kandidaat("c")], "sleutel", 3, { roep });
  assert.equal(uit.verzoeken, 1);
  assert.equal(uit.get("a").oordeel, "nee");
  assert.equal(uit.get("b").model, "testmodel");
  assert.match(uit.get("c").fout, /ontbreekt in het antwoord/);
});

test("de cap geldt per verzoek, en na een 429 volgen er geen verzoeken meer", async () => {
  const items = Array.from({ length: 20 }, (_, i) => kandidaat(`i${i}`));
  let aantal = 0;
  const roep = async () => {
    aantal++;
    throw Object.assign(new Error("quota"), { status: 429, verzoeken: 0 });
  };
  const uit = await ai.beoordeelAgendaClaims(items, "s", 5, { roep });
  assert.equal(aantal, 1);
  assert.equal(uit.quotum, true);
  assert.ok(items.every((i) => uit.get(i.id).fout));

  aantal = 0;
  const goed = async () => (aantal++, { verzoeken: 1, data: { resultaten: [] } });
  const beperkt = await ai.beoordeelAgendaClaims(items, "s", 2, { roep: goed });
  assert.equal(aantal, 2, "cap 2 verzoeken van 8 items");
  assert.match(beperkt.get("i19").fout, /overgeslagen \(cap 2/);
});

test("zonder kandidaten wordt er niets gevraagd", async () => {
  let aantal = 0;
  const uit = await ai.beoordeelAgendaClaims([], "s", 3, { roep: async () => (aantal++, {}) });
  assert.equal(aantal, 0);
  assert.equal(uit.verzoeken, 0);
});

test("een letterlijke passage zonder de treffer levert geen bewijs op", () => {
  for (const zin of [".", "…", "Kaarten via de website."]) {
    const { items } = c.pasOordelenToe([claimItem()], new Map([["a1", { oordeel: "ja", zin }]]));
    assert.equal(items[0].relevantie.ai.oordeel, "twijfel");
    assert.equal(items[0].relevantie.ai.zinKlopt, false);
  }
});

test("gewijzigd registerbewijs vraagt één nieuw oordeel, gelijk bewijs behoudt het oordeel", () => {
  const tegenbewijs = { titel: "Eerder", dag: "2025-01-01" };
  const i = claimItem({ relevantie: { tegenbewijs, ai: { oordeel: "ja" } } });
  assert.equal(c.zetTegenbewijs([i], () => ({ ...tegenbewijs })).items[0].relevantie.ai.oordeel, "ja");
  for (const bewijs of [null, { ...tegenbewijs, dag: "2025-02-01" }]) {
    const { items } = c.zetTegenbewijs([i], () => bewijs);
    assert.equal(c.kiesClaimKandidaten(items).length, 1);
    assert.equal(items[0].zichtbaar, true);
  }
});
