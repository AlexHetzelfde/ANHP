// Verbeteringen aan "Bron toevoegen" (ontdekking, poort, datumketen, receptenbibliotheek, extra HTML).
//
// De fixtures (tests/fixtures/d66-*) volgen de opbouw van een echte WordPress-subsite die doorgeplaatst landelijk nieuws
// toont, met drie soorten kaarten door elkaar, elk bericht dubbel in de HTML (desktop en mobiel), berichten zonder datum
// in de lijst, en oudere berichten die pas na "Meer laden" komen. Niets in de code kent deze site: de tests bewijzen dat de
// algemene aanpak ook hier werkt.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cheerio = require("cheerio");

const { rangschikRestTypes, paginaTypeHints, isNegeerType, MAX_KANDIDATEN_REST } = require("../gereedschap/bron-ontdekking");
const { beoordeelResultaat, bepaalScope, lijstPadVan, MIN_SCOPE_AANTAL } = require("../gereedschap/bron-poort");
const { feedKandidaten } = require("../scrapers/feed-varianten");
const { verrijkRecept } = require("../gereedschap/recept-varianten");
const { leesBibliotheek, kiesPassendeRecepten } = require("../gereedschap/recept-bibliotheek");
const { vulDatumsUitDetail, vulSteekproefAanvullend } = require("../basis/detail-datum");
const eersteGezien = require("../basis/eerste-gezien");
const { valideerBronnen } = require("../gereedschap/valideer-bronnen");
const { leesIssue, leesExtraHtml, LABELS } = require("../gereedschap/bron-formulier");
const { vindKandidaatBlokken } = require("../gereedschap/gemini-recept-lus");
const { leesItem } = require("../scrapers/gemini-recept");

const FIX = path.join(__dirname, "fixtures");
const lees = (naam) => fs.readFileSync(path.join(FIX, naam), "utf-8");
const PAGINA = lees("d66-lijst.html");
const MEER1 = lees("d66-meer-laden-1.html");
const MEER2 = lees("d66-meer-laden-2.html");
const URL_LIJST = "https://d66.nl/zaanstad/nieuws/";

// Het recept dat Gemini voor de eerste pagina schreef: twee kaartsoorten.
const RECEPT = {
  itemSelector: ".small-article-card, .mini-card",
  titelSelector: "h2",
  linkSelector: "self",
  datumSelector: ".block-point-of-view-grid-new__date, .mini-card__date",
  datumAttribuut: null,
  samenvattingSelector: ".mini-card__paragraph",
  fotoSelector: null,
  fotoAttribuut: null,
};

// ---------------------------------------------------------------- WordPress REST

test("REST: het gewone bericht staat vóór eigen berichttypes, en een type uit het pad of de pagina gaat voor", () => {
  const types = ["initiatieven", "parties", "archive", "post", "vacatures"].map((s) => ({ slug: s, restBase: s === "post" ? "posts" : s }));
  assert.equal(rangschikRestTypes(types, "/zaanstad/nieuws/")[0].slug, "post", "post hoort vooraan als niets anders past");
  assert.equal(rangschikRestTypes(types, "/regio/vacatures/")[0].slug, "vacatures", "een type uit het pad gaat vóór post");
  assert.equal(rangschikRestTypes(types, "/x/", new Set(["parties"]))[0].slug, "parties", "wat de pagina zelf noemt gaat voor");
  // Ook met veel eigen types blijft post binnen de limiet.
  const veel = Array.from({ length: 12 }, (_, i) => ({ slug: `type${i}`, restBase: `type${i}` })).concat({ slug: "post", restBase: "posts" });
  const eerste = rangschikRestTypes(veel, "/nieuws-zonder-match/").slice(0, MAX_KANDIDATEN_REST).map((t) => t.slug);
  assert.ok(eerste.includes("post"), "post valt niet af door de limiet");
});

test("REST: formulieren, sjablonen en menu's zijn nooit nieuws; echte berichttypes blijven staan", () => {
  for (const slug of ["eightshift-forms", "eightshift-forms-res", "wp_block", "wp_template", "nav_menu_item", "acf-field-group", "attachment"]) {
    assert.equal(isNegeerType(slug), true, slug);
  }
  for (const slug of ["post", "nieuws", "agenda", "evenement", "persbericht", "initiatieven", "vacatures"]) {
    assert.equal(isNegeerType(slug), false, slug);
  }
});

test("REST: de pagina zegt zelf welk berichttype de lijst toont", () => {
  const $ = cheerio.load(PAGINA);
  assert.deepEqual([...paginaTypeHints($)], ["post"], "data-post-type van het lijstblok telt, dat van de body (page) niet");
  assert.deepEqual([...paginaTypeHints(cheerio.load('<body class="post-type-archive-nieuws x"></body>'))], ["nieuws"]);
});

// ---------------------------------------------------------------- feeds

test("feeds: ook de feed van een subsite onder een tussenliggend pad wordt gezocht, dichtstbijzijnde eerst", () => {
  const kandidaten = feedKandidaten(URL_LIJST);
  assert.ok(kandidaten.includes("https://d66.nl/zaanstad/feed/"), "de feed van de subsite");
  assert.ok(kandidaten.includes("https://d66.nl/feed/"), "en de root blijft erbij");
  assert.ok(kandidaten.indexOf("https://d66.nl/zaanstad/feed/") < kandidaten.indexOf("https://d66.nl/feed/"), "subsite vóór de root");
});

// ---------------------------------------------------------------- dekking per scope

const bericht = (slug, dag, scope = "zaanstad/nieuws") => ({ titel: `Bericht ${slug}`, url: `https://d66.nl/${scope}/${slug}/`, gepubliceerdOp: `2026-12-${String(dag).padStart(2, "0")}T10:00:00.000Z` });
const lokaal = ["a", "b", "c", "d", "e", "f", "g"].map((s, i) => bericht(s, 10 + i));
const landelijk = ["x", "y", "z", "v", "w"].map((s, i) => bericht(s, 1 + i, "nieuws"));
const referentie = [...lokaal, ...landelijk].map((b) => ({ titel: b.titel, url: b.url }));
const REST = { id: "t", type: "wp-rest", url: "https://d66.nl/zaanstad/wp-json/wp/v2/posts?per_page=20" };

test("poort: een methode die alle berichten onder het lijstpad vindt slaagt, ook als doorgeplaatst nieuws ontbreekt", () => {
  const o = beoordeelResultaat(REST, lokaal, { siteUrl: URL_LIJST, verwacht: referentie, padKandidaten: [] });
  assert.equal(o.geslaagd, true, o.redenen.join(" | "));
  assert.ok(o.codes.includes("dekking-scope"));
  assert.equal(o.statistieken.scopeBinnen, 7);
  assert.equal(o.statistieken.scopeBuiten, 5);
  assert.ok(o.waarschuwingen.some((w) => /elders op de site/.test(w)), "de gebruiker hoort wat er ontbreekt");
});

test("poort: wie ook onder het lijstpad berichten mist, valt nog steeds af", () => {
  const o = beoordeelResultaat(REST, lokaal.slice(0, 3), { siteUrl: URL_LIJST, verwacht: referentie, padKandidaten: [] });
  assert.equal(o.geslaagd, false);
  assert.ok(o.codes.includes("dekking-laag"));
});

test("poort: te weinig berichten onder het pad om de scope te bewijzen: de gewone drempel blijft gelden", () => {
  assert.ok(MIN_SCOPE_AANTAL >= 3);
  const weinig = referentie.slice(0, 2).concat(landelijk.map((b) => ({ titel: b.titel, url: b.url })));
  const o = beoordeelResultaat(REST, lokaal.slice(0, 2), { siteUrl: URL_LIJST, verwacht: weinig, padKandidaten: [] });
  assert.equal(o.geslaagd, false);
  assert.ok(o.codes.includes("dekking-laag"));
});

test("poort: een startpagina heeft geen scope; het pad en de scope worden goed bepaald", () => {
  assert.equal(lijstPadVan("https://d66.nl/"), null);
  assert.equal(lijstPadVan(URL_LIJST), "d66.nl/zaanstad/nieuws");
  const s = bepaalScope(referentie, URL_LIJST);
  assert.equal(s.binnen.length, 7);
  assert.equal(s.buiten.length, 5);
  assert.equal(bepaalScope(referentie, "https://d66.nl/"), null);
});

test("poort: elke afkeuring heeft een vaste redencode naast de tekst", () => {
  const leeg = beoordeelResultaat(REST, [], { siteUrl: URL_LIJST });
  assert.deepEqual(leeg.codes, ["geen-berichten"]);
  const zonderDatum = beoordeelResultaat({ type: "generieke-lijst", url: URL_LIJST }, lokaal.map((b) => ({ ...b, gepubliceerdOp: null })), { siteUrl: URL_LIJST });
  assert.ok(zonderDatum.codes.includes("datum-fout"));
});

// ---------------------------------------------------------------- kaartsoorten uit extra HTML

test("de lijstpagina: het recept van de eerste pagina vindt de twee kaartsoorten die er staan", () => {
  const $ = cheerio.load(PAGINA);
  const urls = new Set();
  $(RECEPT.itemSelector).each((_, el) => {
    const { titel, link } = leesItem($, el, RECEPT, URL_LIJST);
    assert.ok(titel && link);
    urls.add(link);
  });
  assert.equal(urls.size, 12, "twaalf berichten, elk dubbel (desktop en mobiel)");
});

test("extra HTML: de tekstkaart na 'Meer laden' wordt aan het recept toegevoegd, met een bredere titelselector", () => {
  const uit = verrijkRecept(RECEPT, [MEER1, MEER2], { paginaUrl: URL_LIJST });
  assert.ok(uit, "er zijn berichten die het recept mist");
  assert.equal(uit.ongedekt, 0);
  assert.deepEqual(uit.toegevoegd.map((t) => t.selector), ["article.article-card"], "precies de kaartklasse, niet een raster- of linkklasse");
  assert.ok(!/--/.test(uit.selectors.itemSelector), "geen kleurvariant in de selector");
  assert.match(uit.selectors.titelSelector, /h3/);

  // Het uitgebreide recept leest nu álle berichten uit beide stukken, met een titel en een link.
  for (const html of [MEER1, MEER2]) {
    const $ = cheerio.load(html);
    const gelezen = new Set();
    $(uit.selectors.itemSelector).each((_, el) => {
      const { titel, link } = leesItem($, el, uit.selectors, URL_LIJST);
      assert.ok(titel && link, `titel en link ontbreken in ${$.html(el).slice(0, 80)}`);
      gelezen.add(link);
    });
    const verwacht = new Set($("a[href]").map((_, a) => $(a).attr("href")).get()); // ook het doorgeplaatste landelijke bericht
    assert.deepEqual([...gelezen].sort(), [...verwacht].sort());
  }
});

test("extra HTML: een recept dat alles al vindt blijft ongemoeid, ook het uitgebreide (idempotent)", () => {
  assert.equal(verrijkRecept(RECEPT, [PAGINA], { paginaUrl: URL_LIJST }), null);
  const eerste = verrijkRecept(RECEPT, [MEER1, MEER2], { paginaUrl: URL_LIJST });
  assert.equal(verrijkRecept(eerste.selectors, [MEER1, MEER2], { paginaUrl: URL_LIJST }), null);
});

test("extra HTML: doorgeplaatst nieuws van buiten het lijstpad en losse ruis worden niet als kaartsoort gezien", () => {
  const ruis = `<div><a href="https://d66.nl/nieuws/ergens-anders/">Landelijk bericht</a><a href="https://d66.nl/zaanstad/nieuws/?pagina=2">volgende</a></div>`;
  assert.equal(verrijkRecept(RECEPT, [ruis.repeat(3)], { paginaUrl: URL_LIJST }), null);
  assert.equal(verrijkRecept(RECEPT, [], { paginaUrl: URL_LIJST }), null);
  assert.equal(verrijkRecept(RECEPT, [MEER1], { paginaUrl: "https://d66.nl/" }), null, "een startpagina heeft geen lijstpad");
});

test("het formulier: extra HTML uit een issue komt als losse stukken terug, ook binnen een codeblok", () => {
  const body = `### Urls (één per regel)\n\nhttps://site.nl/nieuws\n\n### Extra HTML (optioneel)\n\n\`\`\`html\n${MEER1}\n=====\n${MEER2}\n\`\`\`\n`;
  const issue = leesIssue(body, { menu: [] });
  assert.equal(issue.extraHtml.length, 2);
  assert.match(issue.extraHtml[0], /article-card/);
  assert.deepEqual(leesExtraHtml("_No response_"), []);
  assert.deepEqual(leesExtraHtml(""), []);
  assert.ok(LABELS.extraHtml);
});

test("kandidaat-blokken: verschillende kaartsoorten door elkaar worden samengevoegd tot één komma-lijst", () => {
  const $ = cheerio.load(PAGINA + MEER1 + MEER2);
  const urls = $("a[href*='/zaanstad/nieuws/']").map((_, a) => $(a).attr("href")).get();
  const blokken = vindKandidaatBlokken($, urls, URL_LIJST);
  assert.ok(blokken.length > 0);
  const samen = blokken.find((b) => b.samengesteld);
  assert.ok(samen, `geen samengesteld blok in ${JSON.stringify(blokken.map((b) => b.selector))}`);
  assert.ok(samen.selector.includes(","), samen.selector);
  assert.ok(!/--/.test(samen.selector), "geen kleurvariant in de selector");
  assert.ok(samen.dekking >= Math.ceil(urls.length * 0.85));
});

// ---------------------------------------------------------------- receptenbibliotheek

function maakRepo(bronnen) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bibliotheek-"));
  for (const [gemeente, lijst] of Object.entries(bronnen)) {
    const map = path.join(root, "gemeenten", gemeente, "bronnen");
    fs.mkdirSync(map, { recursive: true });
    for (const b of lijst) fs.writeFileSync(path.join(map, `${b.id}.json`), JSON.stringify(b));
  }
  return root;
}
const bronBestand = (id, selectors, extra = {}) => ({ id, scraper: { type: "gemini-recept", url: `https://${id}.nl/nieuws`, selectors, ...extra } });

test("bibliotheek: bewezen recepten van bestaande bronnen worden gelezen; onbevestigde, andere types en dubbelen niet", () => {
  const root = maakRepo({
    zaanstad: [bronBestand("bron-a", RECEPT), bronBestand("bron-b", RECEPT), bronBestand("bron-c", { ...RECEPT, itemSelector: "li.x" }, { onbevestigd: true })],
    velsen: [{ id: "feed-bron", scraper: { type: "rss", url: "https://x.nl/feed" } }, { id: "kapot" }],
  });
  const bib = leesBibliotheek(root);
  assert.deepEqual(bib.map((r) => r.bronId), ["bron-a"], "bron-b is een dubbel recept, bron-c onbevestigd, de rest is geen selector-recept");
  assert.deepEqual(leesBibliotheek(path.join(os.tmpdir(), "bestaat-niet-" + Date.now())), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test("bibliotheek: een recept past alleen als het genoeg echte berichten vindt; een recept van alleen tags bewijst niets", () => {
  const $ = cheerio.load(PAGINA);
  const recepten = [
    { bronId: "zelfde-thema", selectors: RECEPT },
    { bronId: "alleen-tags", selectors: { ...RECEPT, itemSelector: "article" } },
    { bronId: "andere-site", selectors: { ...RECEPT, itemSelector: ".kaart-van-een-andere-site" } },
    { bronId: "te-weinig", selectors: { ...RECEPT, itemSelector: ".mini-card" } },
  ];
  const passend = kiesPassendeRecepten($, recepten, { paginaUrl: URL_LIJST });
  assert.deepEqual(passend.map((r) => r.bronId), ["zelfde-thema"]);
});

// ---------------------------------------------------------------- datumketen

const NU = new Date("2026-12-17T08:00:00Z");
const ARTIKEL = (datum) => `<html><head><meta property="article:published_time" content="${datum}"></head><body><h1>Titel</h1><p>tekst</p></body></html>`;
const ruwe = () => [
  { bronId: "keten", url: "https://s.nl/a", titel: "Met lijstdatum", gepubliceerdOp: "2026-12-16T10:00:00.000Z" },
  { bronId: "keten", url: "https://s.nl/b", titel: "Zonder lijstdatum", gepubliceerdOp: null },
  { bronId: "oud", url: "https://s.nl/c", titel: "Datum van de berichtpagina", gepubliceerdOp: "2020-01-01T00:00:00.000Z" },
];

test("datumketen: alleen berichten zonder lijstdatum gaan naar de berichtpagina; een lijstdatum blijft staan", async () => {
  const geopend = [];
  const haalHtml = async (url) => {
    geopend.push(url);
    return ARTIKEL("2026-12-12T09:00:00+01:00");
  };
  const berichten = ruwe();
  const bronnen = [{ id: "keten", datumAanvullen: ["detail", "eerste-gezien"] }, { id: "oud", datumVanDetail: true }];
  const uit = await vulDatumsUitDetail(berichten, bronnen, { items: {} }, { haalHtml, nu: NU, pauzeMs: 0 });
  assert.equal(berichten[0].gepubliceerdOp, "2026-12-16T10:00:00.000Z", "lijstdatum ongewijzigd");
  assert.equal(berichten[1].gepubliceerdOp.slice(0, 10), "2026-12-12");
  assert.equal(berichten[1].datumBron, "detail");
  assert.equal(berichten[2].gepubliceerdOp.slice(0, 10), "2026-12-12", "datumVanDetail werkt nog als altijd: de lijstdatum vervalt");
  assert.deepEqual(geopend.sort(), ["https://s.nl/b", "https://s.nl/c"], "het bericht met lijstdatum werd niet geopend");
  assert.equal(uit.perBron.keten.totaal, 1);
});

test("datumketen: de poort meet de steekproef alleen op berichten zonder lijstdatum", async () => {
  const berichten = ruwe().slice(0, 2);
  const r = await vulSteekproefAanvullend(berichten, { haalHtml: async () => ARTIKEL("2026-12-11T09:00:00+01:00"), nu: NU, pauzeMs: 0 });
  assert.deepEqual(r, { steekproef: 1, fouten: 0, gevonden: 1 });
  assert.equal(berichten[0].datumGemeten, undefined);
  assert.equal(berichten[1].datumGemeten, true);
  const o = beoordeelResultaat({ type: "gemini-recept", url: URL_LIJST, datumAanvullen: ["detail", "eerste-gezien"] }, berichten, { siteUrl: "https://s.nl/nieuws/" });
  assert.deepEqual(o.statistieken.aanvullen, { zonderLijstDatum: 1, steekproef: 1, metDetailDatum: 1 });
});

test("datumketen: een bericht dat ook op de berichtpagina geen datum heeft, krijgt de datum van de eerste keer gezien", () => {
  const bron = { id: "keten", datumAanvullen: ["detail", "eerste-gezien"], gezienBasis: { op: "2026-12-01T00:00:00.000Z", urls: [eersteGezien.sleutel("https://s.nl/oud-zonder-datum")] } };
  assert.equal(eersteGezien.isAanvullend(bron), true);
  assert.equal(eersteGezien.isAanvullend({ datumAanvullen: ["detail"] }), false);
  const staat = eersteGezien.leesStaat(null);
  const berichten = [
    { url: "https://s.nl/nieuw-zonder-datum", titel: "Nieuw zonder datum", gepubliceerdOp: null },
    { url: "https://s.nl/nieuw-met-datum", titel: "Nieuw met datum", gepubliceerdOp: "2026-12-16T00:00:00.000Z" },
    { url: "https://s.nl/oud-zonder-datum", titel: "Al bekend", gepubliceerdOp: null },
    { url: "https://s.nl/nieuw-zonder-datum", titel: "Nieuw zonder datum", gepubliceerdOp: null }, // dubbel (desktop en mobiel)
  ];
  const r = eersteGezien.verwerkAanvullend({ bron, berichten, staat, nu: NU });
  assert.equal(r.soort, "basis-uit-bronbestand");
  assert.equal(r.gedateerd, 2, "beide exemplaren van het nieuwe bericht");
  assert.equal(berichten[0].gepubliceerdOp, NU.toISOString());
  assert.equal(berichten[0].datumBron, "eerste-gezien");
  assert.equal(berichten[3].gepubliceerdOp, NU.toISOString());
  assert.equal(berichten[1].gepubliceerdOp, "2026-12-16T00:00:00.000Z", "een bericht met datum verandert niet");
  assert.equal(berichten[2].gepubliceerdOp, null, "een bekend bericht zonder datum blijft zonder datum");
  const onthouden = staat.bronnen.keten.urls;
  assert.ok(onthouden.includes(eersteGezien.sleutel("https://s.nl/nieuw-met-datum")), "ook berichten mét datum worden onthouden");

  // De tweede run: niets is nieuw meer.
  const tweede = [{ url: "https://s.nl/nieuw-zonder-datum", titel: "Nieuw zonder datum", gepubliceerdOp: null }];
  const r2 = eersteGezien.verwerkAanvullend({ bron, berichten: tweede, staat, nu: new Date(NU.getTime() + 86400000) });
  assert.equal(r2.gedateerd, 0);
  assert.equal(tweede[0].gepubliceerdOp, null);
});

test("datumketen: zonder basis wordt de eerste keer alleen onthouden; veel 'nieuwe' berichten zonder datum betekent dat de site veranderd is", () => {
  const bron = { id: "k2", datumAanvullen: ["eerste-gezien"] };
  const staat = eersteGezien.leesStaat(null);
  const eerste = [{ url: "https://s.nl/1", titel: "Een", gepubliceerdOp: null }];
  assert.equal(eersteGezien.verwerkAanvullend({ bron, berichten: eerste, staat, nu: NU }).soort, "eerste-keer");
  assert.equal(eerste[0].gepubliceerdOp, null);

  const veel = Array.from({ length: eersteGezien.MAX_NIEUW_PER_RUN + 1 }, (_, i) => ({ url: `https://s.nl/nieuw-${i}`, titel: `Nieuw ${i}`, gepubliceerdOp: null }));
  const r = eersteGezien.verwerkAanvullend({ bron, berichten: veel, staat, nu: NU });
  assert.equal(r.soort, "herbasis");
  assert.equal(r.gedateerd, 0);
  assert.ok(veel.every((b) => b.gepubliceerdOp === null));
  assert.equal(eersteGezien.verwerkAanvullend({ bron, berichten: [], staat, nu: NU }).soort, "leeg");
});

test("validatie: datumAanvullen mag alleen bij een lijst-scraper, niet bij een agenda en niet naast een andere datumroute", () => {
  const basis = { id: "v", type: "gemini-recept", url: URL_LIJST, selectors: RECEPT };
  assert.deepEqual(valideerBronnen([{ ...basis, datumAanvullen: ["detail", "eerste-gezien"], gezienBasis: { op: NU.toISOString(), urls: [] } }]), []);
  const fout = (extra, deel) => assert.ok(valideerBronnen([{ ...basis, ...extra }]).some((f) => deel.test(f)), JSON.stringify(extra));
  fout({ datumAanvullen: ["onzin"] }, /datumAanvullen/);
  fout({ datumAanvullen: [] }, /datumAanvullen/);
  fout({ datumAanvullen: ["detail"], soort: "agenda" }, /agenda/);
  fout({ datumAanvullen: ["detail"], datumVanDetail: true }, /kies één datumroute/);
  fout({ datumAanvullen: ["detail"], datumModus: "eerste-gezien" }, /kies één datumroute/);
  assert.ok(valideerBronnen([{ id: "r", type: "rss", url: "https://x.nl/feed", datumAanvullen: ["detail"] }]).some((f) => /kan niet bij type/.test(f)));
  fout({ gezienBasis: { op: NU.toISOString(), urls: [] } }, /gezienBasis/);
});

// ---------------------------------------------------------------- weergave

test("nieuwsdienst: een datum uit de datumketen ('eerste gezien') is geen publicatietijd en wordt gemarkeerd", () => {
  const wire = require("../ai/wire");
  const profiel = { herkomst: "lokaal", prio: 3, rubriek: "GEM" };
  const b = { url: "https://s.nl/a", titel: "Een bericht", bronId: "x", bronNaam: "X", gepubliceerdOp: "2026-12-16T09:15:00.000Z" };
  const tekst = "Dit is de tekst van het bericht. ".repeat(30);
  const gezien = wire.maakBerichtRecord({ ...b, datumBron: "eerste-gezien" }, profiel, 1, tekst, NU);
  assert.equal(gezien.tijdGeschat, true);
  assert.equal(gezien.heeftTijd, false, "geen kloktijd tonen voor een moment dat wij zelf bepaalden");
  assert.equal(gezien.tijd, b.gepubliceerdOp, "de dag blijft staan");

  const echt = wire.maakBerichtRecord({ ...b, datumBron: "detail" }, profiel, 1, tekst, NU);
  assert.equal(echt.tijdGeschat, undefined);
  assert.equal(echt.heeftTijd, true, "een datum van de berichtpagina blijft een gewone datum");
  assert.equal(wire.maakBerichtRecord(b, profiel, 1, tekst, NU).tijdGeschat, undefined, "bronnen zonder datumketen veranderen niet");
  assert.equal(wire.maakBerichtRecord({ ...b, datumBron: "eerste-gezien" }, profiel, 2, tekst, NU).tijdGeschat, undefined, "een update toont het moment van de wijziging, dat wél echt is");
});

// ---------------------------------------------------------------- terugkoppeling in het issue

test("issue-reactie: bij een bron met de datumketen staat er wat er met berichten zonder datum gebeurt; anders niet", () => {
  const { maakResultaat } = require("../gereedschap/voeg-bron-toe");
  const details = { bestand: "a.json", type: "gemini-recept", soort: "nieuws", rubriek: "GEM", herkomst: "lokaal", herschrijf: true, aantal: 12, binnenVenster: "1 van 12" };
  const reactie = (extra) => maakResultaat([{ status: "toegevoegd", id: "x", url: "https://s.nl/n", details: { ...details, ...extra } }]);
  assert.match(reactie({ datumAanvullen: ["detail", "eerste-gezien"] }), /eerst de berichtpagina, dan de eerste keer gezien/);
  assert.doesNotMatch(reactie({ datumAanvullen: null }), /eerste keer gezien/);
});

test("datumketen: een pagina die direct uit de cache komt kost geen wachttijd; een echt verzoek wel", async () => {
  const maak = () => Array.from({ length: 3 }, (_, i) => ({ bronId: "k", url: `https://s.nl/${i}`, titel: `B${i}`, gepubliceerdOp: null }));
  let begin = Date.now();
  await vulSteekproefAanvullend(maak(), { haalHtml: async () => ARTIKEL("2026-12-11T09:00:00+01:00"), nu: NU, pauzeMs: 400 });
  assert.ok(Date.now() - begin < 300, "uit de cache: geen pauzes");
  begin = Date.now();
  await vulSteekproefAanvullend(maak().slice(0, 1), { haalHtml: async () => { await new Promise((r) => setTimeout(r, 40)); return ARTIKEL("2026-12-11T09:00:00+01:00"); }, nu: NU, pauzeMs: 200 });
  assert.ok(Date.now() - begin >= 200, "een echt verzoek wacht wel");
});
