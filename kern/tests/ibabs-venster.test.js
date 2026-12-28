"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { binnenVenster, vensterDagenVoor } = require("../basis/hulpmiddelen");
const wire = require("../ai/wire");

const dagenGeleden = (n) => new Date(Date.now() - n * 86400000).toISOString();

test("iBabs en de Rechtspraak-API krijgen automatisch 7 dagen, andere bronnen niet", () => {
  for (const type of ["ibabs", "ibabs-dashboard", "rechtspraak-api"]) {
    assert.strictEqual(vensterDagenVoor({ type }), 7);
    assert.ok(binnenVenster(dagenGeleden(6), { type }));
    assert.ok(!binnenVenster(dagenGeleden(9), { type }));
  }
  assert.ok(!binnenVenster(dagenGeleden(4), { type: "rss" }));
});

test("een laat gezien iBabs-stuk blijft bewaard vanaf het moment van zien", () => {
  const basis = { versie: 1, tijd: dagenGeleden(7.5), eerstGezienOp: dagenGeleden(0) };
  const uit = wire.voegBerichtenSamen([], [{ ...basis, id: "a", ruimVenster: true }, { ...basis, id: "b" }]);
  assert.deepStrictEqual(uit.map((r) => r.id), ["a"]);
});
