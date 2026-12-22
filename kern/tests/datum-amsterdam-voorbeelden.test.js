"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { kalenderdagAmsterdam } = require("../basis/hulpmiddelen");
const { voorbeeldRegels } = require("../gereedschap/bron-poort");
const { bouwScheidsrechterPrompt } = require("../gereedschap/bron-scoring");
const { bouwFeedback } = require("../gereedschap/gemini-recept-lus");

const artikel = {
  titel: "Voorbeeldbericht",
  url: "https://voorbeeld.nl/nieuws/voorbeeldbericht",
  gepubliceerdOp: "2026-12-21T23:30:00.000Z",
  tekstTekens: 240,
  foto: false,
};

test("kalenderdagAmsterdam gebruikt de Nederlandse kalenderdag rond middernacht", () => {
  // In UTC is het nog 21 december; in Amsterdam is het al 22 december.
  assert.equal(kalenderdagAmsterdam("2026-12-21T23:30:00.000Z"), "2026-12-22");
  // Ook in de zomertijd wordt de lokale kalenderdag gebruikt (UTC+2).
  assert.equal(kalenderdagAmsterdam("2026-07-14T22:30:00.000Z"), "2026-07-15");
  // Jaarwisseling: de lokale datum wordt 1 januari, ook al is het in UTC nog 31 december.
  assert.equal(kalenderdagAmsterdam("2026-12-31T23:30:00.000Z"), "2027-01-01");
  // Een expliciete tijdzone-offset wordt als hetzelfde tijdstip geïnterpreteerd.
  assert.equal(kalenderdagAmsterdam("2027-01-01T00:30:00+01:00"), "2027-01-01");
  // Een datum zonder tijd blijft dezelfde kalenderdatum.
  assert.equal(kalenderdagAmsterdam("2026-12-22"), "2026-12-22");
  assert.equal(kalenderdagAmsterdam("geen datum"), null);
});

test("bron-poort toont de Amsterdamse kalenderdag in de voorbeeldregels", () => {
  const regels = voorbeeldRegels({ geldig: [artikel] });
  assert.match(regels[0], /datum: 2026-12-22/);
});

test("bron-scoring geeft de Amsterdamse kalenderdag door aan Gemini", () => {
  const kandidaat = {
    id: "K1",
    stap: "feed",
    bron: { type: "rss", url: "https://voorbeeld.nl/nieuws/" },
    oordeel: { aantal: 1, geldig: [artikel], waarschuwingen: [] },
    score: 90,
    uitleg: [],
    datumSoort: "publicatie",
  };
  const prompt = bouwScheidsrechterPrompt({
    url: "https://voorbeeld.nl/nieuws/",
    platform: "WordPress",
    soortKeuze: "auto",
    geminiSoort: "nieuws",
    kandidaten: [kandidaat],
  });
  assert.match(prompt, /\(2026-12-22,/);
});

test("Gemini-receptfeedback gebruikt de Amsterdamse kalenderdag", () => {
  const feedback = bouwFeedback({
    poging: 1,
    model: "licht",
    v: { route: "selectors", toelichting: "test", kandidaat: null, probleem: null },
    resultaat: {
      oordeel: {
        redenen: [],
        aantal: 1,
        geldig: [artikel],
        ontbrekend: [],
        statistieken: {},
      },
    },
    $: null,
    url: "https://voorbeeld.nl/nieuws/",
    verwacht: [],
    padKandidaten: [],
  });
  assert.equal(feedback.voorbeeldGevonden[0].datum, "2026-12-22");
});
