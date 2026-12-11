"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { scoreKandidaat, rangschik, kiesBeste, bouwScheidsrechterPrompt, leesJson } = require("../gereedschap/bron-scoring");

const stil = { log: () => {} };
const oordeel = (o = {}) => ({
  geslaagd: true,
  twijfel: false,
  aantal: 10,
  tekstDekking: 1,
  fotoDekking: 0,
  dekking: 1,
  waarschuwingen: [],
  statistieken: { datumDekking: 1, geldig: 10, metDatum: 10 },
  geldig: [{ titel: "Een titel", url: "https://x.nl/a/1", gepubliceerdOp: "2026-12-01T00:00:00.000Z", tekstTekens: 400 }],
  ...o,
});
const kand = (stap, type, o) => ({ stap, bron: { type, url: "https://x.nl" }, oordeel: oordeel(o), datumSoort: type === "rss" || type === "wp-rest" ? "publicatie" : "gebeurtenis" });

test("scoreKandidaat: meer tekst en datums geven een hogere score", () => {
  const goed = scoreKandidaat(kand("feed", "rss"), {});
  const slecht = scoreKandidaat(kand("feed", "rss", { tekstDekking: 0.2, statistieken: { datumDekking: 0.4, geldig: 10 } }), {});
  assert.ok(goed.score > slecht.score + 20, `${goed.score} vs ${slecht.score}`);
  assert.ok(goed.score <= 100);
});

test("scoreKandidaat: bij een agenda telt een publicatiedatum veel minder", () => {
  const feed = scoreKandidaat(kand("feed", "rss"), { agenda: true });
  const selector = scoreKandidaat(kand("generiek", "generieke-lijst"), { agenda: true });
  assert.ok(selector.score > feed.score, `${selector.score} vs ${feed.score}`);
  assert.ok(feed.uitleg.some((u) => /publicatiedatum/.test(u)));
});

test("scoreKandidaat: waarschuwingen en twijfel geven aftrek; een stabiele methode scoort iets hoger bij gelijke kwaliteit", () => {
  const schoon = scoreKandidaat(kand("a", "rss"), {}).score;
  assert.ok(scoreKandidaat(kand("a", "rss", { waarschuwingen: ["a", "b", "c"] }), {}).score < schoon);
  assert.ok(scoreKandidaat(kand("a", "rss", { twijfel: true }), {}).score < schoon - 10);
  assert.ok(scoreKandidaat(kand("a", "rss"), {}).score > scoreKandidaat(kand("a", "gemini-recept"), {}).score);
});

test("rangschik: hoogste score eerst, met ids K1, K2, ...", () => {
  const r = rangschik([kand("slecht", "generieke-lijst", { tekstDekking: 0.1 }), kand("goed", "rss")]);
  assert.equal(r[0].stap, "goed");
  assert.deepEqual(r.map((k) => k.id), ["K1", "K2"]);
});

test("kiesBeste: één kandidaat wordt zonder Gemini gekozen", async () => {
  let gebeld = 0;
  const uit = await kiesBeste({ kandidaten: [kand("feed", "rss")], url: "https://x.nl", vraag: async () => (gebeld++, "{}"), log: stil });
  assert.equal(uit.methode, "enig");
  assert.equal(gebeld, 0);
});

test("kiesBeste: Gemini kiest uit kandidaten binnen de veiligheidsmarge", async () => {
  const kandidaten = [kand("feed", "rss"), kand("generiek", "generieke-lijst", { tekstDekking: 0.9 })];
  let prompt = "";
  const uit = await kiesBeste({ kandidaten, url: "https://x.nl", vraag: async (p) => ((prompt = p), JSON.stringify({ keuze: "K2", reden: "betere voorbeelden" })), log: stil });
  assert.equal(uit.methode, "gemini");
  assert.equal(uit.gekozen.id, "K2");
  assert.equal(uit.afwijkend, true);
  assert.match(prompt, /K1\./);
  assert.match(prompt, /K2\./);
  assert.match(prompt, /voorbeelden:/);
});

test("kiesBeste: een kandidaat ver onder de beste kan niet door Gemini gekozen worden en wordt niet voorgelegd", async () => {
  const kandidaten = [kand("goed", "rss"), kand("slecht", "gemini-recept", { tekstDekking: 0, statistieken: { datumDekking: 0.6, geldig: 10 }, dekking: 0.3, aantal: 2 })];
  let gebeld = 0;
  const uit = await kiesBeste({ kandidaten, url: "https://x.nl", vraag: async () => (gebeld++, JSON.stringify({ keuze: "K2" })), log: stil });
  assert.equal(gebeld, 0, "met één toegestane kandidaat hoeft Gemini niet te kiezen");
  assert.equal(uit.gekozen.stap, "goed");
});

test("kiesBeste: onbruikbaar antwoord, fout of geen Gemini: de hoogste score wint", async () => {
  const kandidaten = [kand("a", "rss"), kand("b", "generieke-lijst", { tekstDekking: 0.95 })];
  for (const vraag of [async () => "geen json", async () => JSON.stringify({ keuze: "K7" }), async () => { throw new Error("quotum"); }, null]) {
    const uit = await kiesBeste({ kandidaten, url: "https://x.nl", vraag, log: stil });
    assert.equal(uit.methode, "score");
    assert.equal(uit.gekozen.id, "K1");
  }
});

test("leesJson: JSON met fences of omringende tekst", () => {
  assert.deepEqual(leesJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(leesJson('Hier: {"a":2} klaar'), { a: 2 });
  assert.equal(leesJson("niets"), null);
});

test("bouwScheidsrechterPrompt noemt de regels voor agenda's en geeft het antwoordformaat", () => {
  const p = bouwScheidsrechterPrompt({ url: "https://x.nl", platform: "WordPress", soortKeuze: "auto", geminiSoort: "nieuws", kandidaten: rangschik([kand("feed", "rss"), kand("g", "gemini-recept")]) });
  assert.match(p, /Een agenda moet de datum van het evenement hebben/);
  assert.match(p, /"keuze":"K1"/);
  assert.match(p, /WordPress/);
});
