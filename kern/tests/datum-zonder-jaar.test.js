"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { haalDatumZonderJaar, haalDatumUitTekst } = require("../basis/hulpmiddelen");
const lokaal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("verleden: een datum zonder jaar is nooit in de toekomst (30 dec gelezen op 10 jan is vorig jaar)", () => {
  const nu = new Date(2027, 0, 10, 12, 0, 0);
  assert.equal(lokaal(new Date(haalDatumZonderJaar("30 dec", nu, { verleden: true }))), "2026-12-30");
  assert.equal(lokaal(new Date(haalDatumZonderJaar("5 jan", nu, { verleden: true }))), "2027-01-05");
});

test("verleden: een datum van vandaag of morgen (tijdzonemarge) telt nog mee", () => {
  const nu = new Date(2026, 11, 10, 12, 0, 0);
  assert.equal(lokaal(new Date(haalDatumZonderJaar("10 dec", nu, { verleden: true }))), "2026-12-10");
  assert.equal(lokaal(new Date(haalDatumZonderJaar("11 dec", nu, { verleden: true }))), "2026-12-11");
  assert.equal(lokaal(new Date(haalDatumZonderJaar("20 dec", nu, { verleden: true }))), "2025-12-20");
});

test("zonder verleden-optie blijft het agenda-gedrag: het jaar dat het dichtst bij vandaag ligt", () => {
  const nu = new Date(2026, 11, 10, 12, 0, 0);
  assert.equal(lokaal(new Date(haalDatumZonderJaar("20 dec", nu))), "2026-12-20");
  assert.equal(lokaal(new Date(haalDatumZonderJaar("15 jan", nu))), "2027-01-15");
});

test("haalDatumUitTekst geeft verleden door", () => {
  const nu = new Date(2027, 0, 10, 12, 0, 0);
  const uit = haalDatumUitTekst("Geplaatst op 30 dec", { zonderJaar: true, verleden: true, nu });
  assert.equal(lokaal(new Date(uit)), "2026-12-30");
});
