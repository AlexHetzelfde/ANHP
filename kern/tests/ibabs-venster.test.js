"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { binnenVenster, vensterDagenVoor } = require("../basis/hulpmiddelen");
const wire = require("../ai/wire");

const dagenGeleden = (n) => new Date(Date.now() - n * 86400000).toISOString();

test("alleen iBabs krijgt 7 dagen; Rechtspraak volgt het gewone nieuwsvenster van vandaag en gisteren", () => {
  for (const type of ["ibabs", "ibabs-dashboard"]) {
    assert.strictEqual(vensterDagenVoor({ type }), 7);
    assert.ok(binnenVenster(dagenGeleden(6), { type }));
    assert.ok(!binnenVenster(dagenGeleden(9), { type }));
  }
  assert.strictEqual(vensterDagenVoor({ type: "rechtspraak-api" }), 1);
  assert.ok(binnenVenster(dagenGeleden(1), { type: "rechtspraak-api" }));
  assert.ok(!binnenVenster(dagenGeleden(2), { type: "rechtspraak-api" }));
  assert.ok(!binnenVenster(dagenGeleden(4), { type: "rss" }));
});

test("een laat gezien iBabs-stuk blijft bewaard vanaf het moment van zien", () => {
  const basis = { versie: 1, tijd: dagenGeleden(7.5), eerstGezienOp: dagenGeleden(0) };
  const uit = wire.voegBerichtenSamen([], [{ ...basis, id: "a", ruimVenster: true }, { ...basis, id: "b" }]);
  assert.deepStrictEqual(uit.map((r) => r.id), ["a"]);
});
