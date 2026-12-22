// gereedschap/bron-scoring.js
//
// De keuze tussen meerdere werkende methodes voor dezelfde bron.
//
// "Bron toevoegen" probeert elke methode (feed, WordPress-REST, JSON-LD, generieke patronen, het Gemini-recept,
// een platformadapter) en houdt ALLE die door de poort komen. Hier wordt de beste gekozen, in twee stappen:
//
//   1. Een deterministische SCORE per kandidaat (0 tot 100) uit gemeten feiten: hoeveel berichten hebben bruikbare
//      tekst, een leesbare datum, een foto; hoeveel van wat Gemini op de pagina ziet wordt teruggevonden; hoe stabiel
//      is de methode (een feed breekt minder snel dan een selector-recept).
//   2. GEMINI ALS SCHEIDSRECHTER krijgt het bewijs (cijfers en voorbeeldberichten per kandidaat) en kiest, met een reden.
//      Gemini mag alleen kiezen uit kandidaten die door de poort zijn gekomen én die niet ver onder de beste score
//      zitten (de veiligheidsmarge). Een antwoord buiten die lijst, of geen antwoord, betekent: de hoogste score wint.
//
// De poort (bron-poort.js) blijft het veto: een kandidaat die daar afvalt, komt hier nooit.
// Alles wat hier gebeurt komt in het logboek en in `keuzeVerslag`, dat in de uitkomst van het issue komt.

"use strict";
const { kalenderdagAmsterdam } = require("../basis/hulpmiddelen");

const VEILIGHEIDSMARGE = 0.75; // Gemini mag alleen kiezen uit kandidaten met minstens dit deel van de hoogste score
const MAX_VOORBEELDEN = 3;

// Hoe stabiel is een methode? Een feed of API verandert zelden; een selector-recept breekt als de site een ander
// sjabloon krijgt. Alleen een licht gewicht in de score: gemeten kwaliteit telt zwaarder.
const STABILITEIT = {
  rss: 1.0,
  "wp-rest": 1.0,
  "json-ld": 0.9,
  ibabs: 0.9,
  "ibabs-kalender": 0.9,
  "generieke-lijst": 0.6,
  "gemini-recept": 0.5,
};

const GEWICHTEN = { tekst: 30, datum: 20, volledigheid: 25, foto: 5, stabiliteit: 15 };
const afronden = (n) => Math.round(n * 10) / 10;
const tussen = (n, min = 0, max = 1) => Math.max(min, Math.min(max, n));

/**
 * Score van één kandidaat. Een kandidaat heeft: { stap, bron, oordeel, datumSoort }.
 *   stap       "feed", "wp-rest", "json-ld", "generiek", "gemini-poging-2", "ibabs-adapter", ...
 *   datumSoort "publicatie" (feed, REST) of "gebeurtenis" (selectors, JSON-LD)
 * ctx: { agenda: bool, maxAantal: number }
 * Geeft { score, delen, uitleg } (uitleg: korte zinnen, voor het logboek en voor Gemini).
 */
function scoreKandidaat(kandidaat, ctx = {}) {
  const { oordeel, bron } = kandidaat;
  const st = oordeel.statistieken || {};
  const uitleg = [];

  const tekst = typeof oordeel.tekstDekking === "number" ? oordeel.tekstDekking : 0.5;
  uitleg.push(typeof oordeel.tekstDekking === "number" ? `tekst bij ${Math.round(tekst * 100)}% van de steekproef` : "tekst niet gemeten");

  let datum = typeof st.datumDekking === "number" ? st.datumDekking : oordeel.aantal ? (st.metDatum || 0) / Math.max(1, st.geldig || oordeel.aantal) : 0;
  uitleg.push(`datum bij ${Math.round(datum * 100)}% van de berichten`);
  if (ctx.agenda && kandidaat.datumSoort === "publicatie") {
    datum *= 0.3;
    uitleg.push("publicatiedatum in plaats van de datum van het evenement (slecht voor een agenda)");
  }

  // Een datum die alleen van de berichtpagina's komt, is kwetsbaarder dan een datum in de lijst, in de url of in een feed:
  // elke run moet dan per bericht een pagina ophalen, en een aanpassing van die pagina breekt de datum. Licht weegt dat mee.
  if (bron && bron.datumVanDetail) {
    datum *= 0.85;
    uitleg.push("datum alleen via de berichtpagina's (kwetsbaarder dan een datum in de lijst, de url of een feed)");
  }

  const refDekking = typeof oordeel.dekking === "number" ? oordeel.dekking : null;
  const padDekking = typeof st.padDekking === "number" ? st.padDekking : null;
  const aantalRatio = ctx.maxAantal ? tussen((oordeel.aantal || 0) / ctx.maxAantal) : 1;
  let volledigheid;
  if (refDekking === null) {
    volledigheid = aantalRatio * 0.7; // zonder referentie is volledigheid niet bewezen: nooit het volle gewicht
    uitleg.push("volledigheid niet bewezen (geen referentielijst)");
  } else {
    const dekking = padDekking === null ? refDekking : refDekking * 0.6 + padDekking * 0.4;
    volledigheid = dekking * 0.7 + aantalRatio * 0.3;
    uitleg.push(
      `vindt ${Math.round(refDekking * 100)}% van wat Gemini op de pagina ziet${padDekking === null ? "" : `, ${Math.round(padDekking * 100)}% van de links onder hetzelfde pad`}, ${oordeel.aantal} bericht(en)`
    );
  }

  const foto = typeof oordeel.fotoDekking === "number" ? oordeel.fotoDekking : 0;
  const stabiliteit = STABILITEIT[bron.type] ?? 0.6;

  const delen = {
    tekst: afronden(tekst * GEWICHTEN.tekst),
    datum: afronden(tussen(datum) * GEWICHTEN.datum),
    volledigheid: afronden(tussen(volledigheid) * GEWICHTEN.volledigheid),
    foto: afronden(foto * GEWICHTEN.foto),
    stabiliteit: afronden(stabiliteit * GEWICHTEN.stabiliteit),
  };
  let score = Object.values(delen).reduce((a, b) => a + b, 0);

  const waarschuwingen = (oordeel.waarschuwingen || []).length;
  if (waarschuwingen) {
    const aftrek = Math.min(10, waarschuwingen * 2);
    score -= aftrek;
    uitleg.push(`${waarschuwingen} waarschuwing(en), aftrek ${aftrek}`);
  }
  if (oordeel.twijfel) {
    score -= 15;
    uitleg.push("twijfel (hoort mogelijk niet bij deze pagina), aftrek 15");
  }
  return { score: afronden(tussen(score, 0, 100)), delen, uitleg };
}

/**
 * Rangschikt kandidaten van hoog naar laag. Geeft nieuwe objecten met id (K1, K2, ...), score, delen en uitleg.
 * Bij gelijke score wint de stabielere methode, daarna de volgorde van binnenkomst (de eerder geteste).
 */
function rangschik(kandidaten, ctx = {}) {
  const maxAantal = Math.max(1, ...kandidaten.map((k) => k.oordeel.aantal || 0));
  return kandidaten
    .map((k, i) => {
      const s = scoreKandidaat(k, { ...ctx, maxAantal });
      return { ...k, volgorde: i, ...s };
    })
    .sort((a, b) => b.score - a.score || (STABILITEIT[b.bron.type] ?? 0.6) - (STABILITEIT[a.bron.type] ?? 0.6) || a.volgorde - b.volgorde)
    .map((k, i) => ({ ...k, id: `K${i + 1}` }));
}

const kort = (t, n) => String(t || "").replace(/\s+/g, " ").trim().slice(0, n);

function beschrijfKandidaat(k) {
  const o = k.oordeel;
  const voorbeelden = (o.geldig || [])
    .slice(0, MAX_VOORBEELDEN)
    .map((b) => {
      const datum = kalenderdagAmsterdam(b.gepubliceerdOp) || "geen datum";
      let pad = "";
      try {
        pad = new URL(b.url).pathname;
      } catch {
        pad = "";
      }
      return `      - "${kort(b.titel, 80)}" (${datum}, ${pad || "?"}, ${typeof b.tekstTekens === "number" ? `${b.tekstTekens} tekens tekst` : "tekst niet gemeten"})`;
    });
  return [
    `  ${k.id}. methode ${k.bron.type}${k.bron.url ? ` (${k.bron.url})` : ""}, via stap ${k.stap}`,
    `    score ${k.score}/100: ${k.uitleg.join("; ")}`,
    `    berichten: ${o.aantal}; datumsoort: ${k.datumSoort === "publicatie" ? "publicatiedatum" : "datum van het bericht of evenement"}`,
    ...((o.waarschuwingen || []).slice(0, 3).map((w) => `    waarschuwing: ${kort(w, 200)}`)),
    "    voorbeelden:",
    ...(voorbeelden.length ? voorbeelden : ["      (geen)"]),
  ].join("\n");
}

/**
 * De vraag aan Gemini. Alleen de kandidaten die al door de poort zijn komen erin; Gemini kiest, de code controleert.
 */
function bouwScheidsrechterPrompt({ url, platform, soortKeuze, geminiSoort, kandidaten }) {
  return [
    "Je helpt een nieuwsdienst die berichten van websites ophaalt. Voor DEZE bron werken meerdere ophaalmethodes.",
    "Elke methode is al gecontroleerd: ze vinden berichten met titel, link en datum. Kies de methode die de bron",
    "het beste, het volledigste en het stabielste weergeeft.",
    "",
    `Pagina: ${url}`,
    platform ? `Herkend platform: ${platform}` : "Platform: niet herkend",
    `Soort bron: ${soortKeuze === "agenda" ? "agenda (door de gebruiker gekozen)" : soortKeuze === "nieuws" ? "nieuws (door de gebruiker gekozen)" : `automatisch${geminiSoort ? `; jouw eerdere inschatting: ${geminiSoort}` : ""}`}`,
    "",
    "Kandidaten, met meetresultaten:",
    ...kandidaten.map(beschrijfKandidaat),
    "",
    "Regels voor je keuze:",
    "- Meer bruikbare tekst per bericht is beter: de tekst bepaalt of de nieuwsdienst iets met het bericht kan.",
    "- Een agenda moet de datum van het evenement hebben, niet de datum waarop het bericht geplaatst is.",
    "- Volledigheid gaat boven aantallen: een kandidaat die ook menu- of zijbalklinks als bericht telt is niet beter.",
    "- Bij gelijke kwaliteit is de stabielere methode (feed, API) beter dan een selector-recept.",
    "- De score is een hulpmiddel van de code; wijk er alleen van af met een goede reden op grond van de voorbeelden.",
    "",
    'Antwoord ALLEEN met JSON, zonder uitleg ervoor of erna: {"keuze":"K1","reden":"één of twee zinnen","volgorde":["K1","K2"]}',
    "keuze moet een van de genoemde ids zijn.",
  ].join("\n");
}

function leesJson(ruw) {
  if (ruw && typeof ruw === "object") return ruw;
  if (typeof ruw !== "string") return null;
  const schoon = ruw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(schoon);
  } catch {
    const b = schoon.indexOf("{");
    const e = schoon.lastIndexOf("}");
    if (b !== -1 && e > b) {
      try {
        return JSON.parse(schoon.slice(b, e + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Kiest de beste kandidaat. Geeft altijd een uitkomst zolang er minstens één kandidaat is:
 *   { gekozen, rangorde, methode: "enig"|"score"|"gemini", reden, geminiKeuze, afwijkend, verslag: [regels] }
 *
 * opties: { kandidaten, url, platform, soortKeuze, geminiSoort, agenda, vraag, log }
 *   vraag: async (prompt) => tekst (JSON), of null/undefined als Gemini niet beschikbaar is.
 */
async function kiesBeste(opties) {
  const { kandidaten, url, platform = null, soortKeuze = "auto", geminiSoort = null, agenda = false, vraag = null, log = console } = opties;
  const rangorde = rangschik(kandidaten, { agenda });
  const top = rangorde[0];
  const regels = [];
  const noteer = (t) => {
    regels.push(t);
    log.log(t);
  };

  noteer(`\nKeuze tussen ${rangorde.length} werkende methode(s):`);
  for (const k of rangorde) {
    noteer(`  ${k.id}  score ${String(k.score).padStart(5)}  ${k.bron.type.padEnd(16)} ${k.stap}  (${k.oordeel.aantal} bericht(en))`);
    noteer(`       ${k.uitleg.join("; ")}`);
  }

  if (rangorde.length === 1) {
    noteer("  Er is maar één werkende methode; die wordt gekozen.");
    return { gekozen: top, rangorde, methode: "enig", reden: "enige werkende methode", geminiKeuze: null, afwijkend: false, verslag: regels };
  }

  const toegestaan = rangorde.filter((k) => k.score >= top.score * VEILIGHEIDSMARGE);
  if (!vraag) {
    noteer("  Gemini is niet beschikbaar als scheidsrechter; de hoogste score wint.");
    return { gekozen: top, rangorde, methode: "score", reden: "hoogste score (Gemini niet beschikbaar)", geminiKeuze: null, afwijkend: false, verslag: regels };
  }
  if (toegestaan.length === 1) {
    noteer(`  Alleen ${top.id} zit binnen ${Math.round((1 - VEILIGHEIDSMARGE) * 100)}% van de hoogste score; Gemini hoeft niet te kiezen.`);
    return { gekozen: top, rangorde, methode: "score", reden: "ruim de hoogste score; de anderen zitten er te ver onder", geminiKeuze: null, afwijkend: false, verslag: regels };
  }

  const prompt = bouwScheidsrechterPrompt({ url, platform, soortKeuze, geminiSoort, kandidaten: toegestaan });
  noteer(`  Gemini kiest als scheidsrechter uit ${toegestaan.map((k) => k.id).join(", ")} (prompt van ${prompt.length} tekens).`);
  let antwoord = null;
  try {
    antwoord = leesJson(await vraag(prompt));
  } catch (fout) {
    noteer(`  Gemini gaf een fout: ${fout.message}; de hoogste score wint.`);
  }
  const keuze = antwoord && typeof antwoord.keuze === "string" ? antwoord.keuze.trim().toUpperCase() : null;
  const gekozen = keuze ? toegestaan.find((k) => k.id === keuze) : null;
  if (!gekozen) {
    noteer(`  Het antwoord van Gemini was niet bruikbaar (${antwoord ? `keuze ${JSON.stringify(antwoord.keuze)} staat niet in de lijst` : "geen JSON"}); de hoogste score (${top.id}) wint.`);
    return { gekozen: top, rangorde, methode: "score", reden: "hoogste score (antwoord van Gemini onbruikbaar)", geminiKeuze: null, afwijkend: false, verslag: regels };
  }
  const reden = kort(antwoord.reden, 400) || "geen reden gegeven";
  const afwijkend = gekozen.id !== top.id;
  noteer(`  Gemini kiest ${gekozen.id} (${gekozen.bron.type}): ${reden}${afwijkend ? ` — dit wijkt af van de hoogste score (${top.id}).` : "."}`);
  return { gekozen, rangorde, methode: "gemini", reden, geminiKeuze: gekozen.id, afwijkend, verslag: regels };
}

module.exports = { scoreKandidaat, rangschik, kiesBeste, bouwScheidsrechterPrompt, leesJson, VEILIGHEIDSMARGE, GEWICHTEN, STABILITEIT };
