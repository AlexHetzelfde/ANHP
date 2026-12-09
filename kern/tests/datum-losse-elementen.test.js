// Een agendakaart met begin- en einddatum in twee losse elementen: de einddatum mag niet verloren gaan.

const test = require("node:test");
const assert = require("node:assert/strict");
const cheerio = require("cheerio");
const { leesPagina } = require("../scrapers/gemini-recept");
const { kalenderdagAmsterdam } = require("../basis/hulpmiddelen");

const bron = (soort) => ({
  id: "t",
  naam: "Test",
  categorie: "lokaal",
  soort,
  selectors: { itemSelector: "a.event-card", titelSelector: "h2", linkSelector: "self", datumSelector: ".date" },
});
const kaart = (titel, datums) =>
  `<a class="event-card" href="/agenda/${titel.toLowerCase().replace(/\W+/g, "-")}/"><h2>${titel}</h2>${datums.map((d) => `<span class="date">${d}</span>`).join("")}</a>`;
const lees = async (soort, html) => leesPagina(cheerio.load(`<div>${html}</div>`), bron(soort), "https://waarheen.example/agenda/");
const dag = (iso) => kalenderdagAmsterdam(iso).slice(5);

test("agenda: begin- en einddatum in twee losse elementen geven een bereik", async () => {
  const [i] = await lees("agenda", kaart("2de Kans Kunst", ["12 dec", "13 dec"]));
  assert.equal(dag(i.gepubliceerdOp), "12-12");
  assert.equal(dag(i.eindDatum), "12-13");
});

test("agenda: één element met het hele bereik blijft werken", async () => {
  const [i] = await lees("agenda", kaart("Winterfair", ["11 dec 14 dec"]));
  assert.equal(dag(i.gepubliceerdOp), "12-11");
  assert.equal(dag(i.eindDatum), "12-14");
});

test("agenda: één datum geeft geen einddatum", async () => {
  const [i] = await lees("agenda", kaart("Lezing", ["12 dec"]));
  assert.equal(dag(i.gepubliceerdOp), "12-12");
  assert.equal(i.eindDatum, undefined);
});

test("nieuws: een tweede datumelement verandert niets: de eerste datum blijft de datum en er is geen einddatum", async () => {
  const [i] = await lees("nieuws", kaart("Bericht", ["12-12-2026", "13-12-2026"]));
  assert.equal(kalenderdagAmsterdam(i.gepubliceerdOp), "2026-12-12");
  assert.equal(i.eindDatum, undefined);
});
