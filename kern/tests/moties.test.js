const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const map = require("./helpers").tijdelijkeDataMap();
const { scrapeMoties } = require("../scrapers/moties");
const { planBerichten } = require("../ai/wire");

function site() {
  const script = fs.readFileSync(path.resolve(__dirname, "../../script.js"), "utf8");
  return vm.runInNewContext(script.replace(/initialiseer\(\);\s*$/, "") +
    "\n({ state, zetBerichten, renderStemming, renderWireItem })");
}

test("nieuwsdienst toont alleen rode P2000- en stroommeldingen, ook na wijzigingen", () => {
  const { state, zetBerichten } = site();
  const berichten = [{ bronId: "ander", rubriek: "112", groepId: "ander" }];
  for (const bronId of ["p2000", "stroomstoringkaart"]) {
    berichten.push({ bronId, groepId: bronId, prio: 2 },
      { bronId, groepId: bronId + "rood", rood: { label: "ernstig" } },
      { bronId, groepId: bronId + "oud", rood: {}, versie: 1 },
      { bronId, groepId: bronId + "oud", versie: 2 });
  }
  const origineel = structuredClone(berichten);
  zetBerichten({ berichten });
  for (const lijst of [state.zichtbaar, state.berichten, [...state.perGroep.values()]]) {
    assert.deepEqual(Array.from(lijst, r => r.groepId), ["ander", "p2000rood", "stroomstoringkaartrood"]);
  }
  assert.deepEqual(berichten, origineel);
});

test("motie verschijnt voor de vergadering, daarna één bijgewerkte versie met uitslag", async t => {
  const bron = { id: "moties", naam: "Raad", url: "https://voorbeeld.nl/Reports/Details/" + "a".repeat(36) };
  const datum = dagen => new Date(Date.now() + dagen * 86400000).toISOString().slice(0, 10);
  let uitslag = "";
  let dag = 15;
  const rij = { DT_RowId: "row_1", title: "27M1 Motie Meer bomen", typeselectie: "Motie" };
  t.mock.method(global, "fetch", async (url, opts) => {
    if (opts.method === "POST") return Response.json({ recordsTotal: 1, data: [{ ...rij, datummotie: dag === null ? "" : datum(dag) }] });
    if (!url.includes("/Item/")) return new Response("");
    return new Response("<dt>Aanmaakdatum</dt><dd>" + datum(0) + "</dd><dt>Toelichting</dt><dd>" + "De raad verzoekt het college meer bomen te planten. ".repeat(10) +
      "</dd><dt>Uitslag</dt><dd>" + uitslag + "</dd>");
  });
  const bewaar = berichten => fs.writeFileSync(path.join(map, "berichten.json"), JSON.stringify({ berichten }));
  const { state, zetBerichten, renderStemming, renderWireItem } = site();
  uitslag = "Niet ingediend";
  assert.deepEqual(await scrapeMoties(bron), []);
  uitslag = "";
  dag = null;
  assert.equal((await scrapeMoties(bron))[0].stemming.uitslag, "ingediend");
  dag = 15;
  const eerste = planBerichten({ vensterBerichten: await scrapeMoties(bron) }).nieuwe[0].record;
  assert.equal(eerste.stemming.uitslag, "ingediend");
  assert.match(renderStemming(eerste), /nog geen definitieve stemuitslag/);
  assert.doesNotMatch(renderStemming(eerste), /Verworpen|stemming-balk/);
  assert.ok(eerste.strekking.tekst);
  bewaar([eerste]);
  assert.deepEqual(await scrapeMoties(bron), []);
  dag = -10;
  uitslag = "Aangenomen";
  const tweede = planBerichten({ vensterBerichten: await scrapeMoties(bron), bestaand: [eerste] }).nieuwe[0].record;
  assert.equal(tweede.versie, 2);
  assert.equal(tweede.stemming.uitslag, "aangenomen");
  assert.match(renderWireItem(tweede, "ALL"), /motie-aangenomen/);
  assert.doesNotMatch(renderWireItem({ ...tweede, rood: {} }, "ALL"), /motie-aangenomen/);
  assert.doesNotMatch(renderWireItem({ ...tweede, prio: 1 }, "ALL"), /motie-aangenomen/);
  zetBerichten({ berichten: [tweede, eerste] });
  assert.equal(state.zichtbaar.length, 1);
  assert.equal(state.zichtbaar[0], tweede);
  bewaar([tweede, eerste]);
  assert.deepEqual(await scrapeMoties(bron), []);
});
