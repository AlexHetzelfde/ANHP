// detail-selector.js: uit één voorbeeldartikel afleiden waar de tekst staat, en bewijzen dat dat klopt.

const test = require("node:test");
const assert = require("node:assert/strict");
const ds = require("../gereedschap/detail-selector");

const LANG = "Dit is een lange alinea met echte tekst over een bericht uit de regio, lang genoeg om als artikeltekst te tellen. ";
const pagina = (binnen, { voor = "", na = "" } = {}) =>
  `<html><body><header><nav><a href="/">Home</a> <a href="/nieuws">Nieuws</a></nav></header>${voor}<main>${binnen}</main>${na}<footer><a href="/c">Contact</a><a href="/p">Privacy</a></footer></body></html>`;

test("afleiden: een tekstvak met een vaste klasse geeft tag.klasse, zonder menu en voet", () => {
  const r = ds.leidSelectorAf(pagina(`<h1>Kop</h1><div class="news-content"><p>${LANG.repeat(3)}</p><p>${LANG}</p></div>`));
  assert.equal(r.fout, undefined);
  assert.equal(r.selector, "div.news-content");
  assert.ok(r.tekens >= 300);
  assert.ok(ds.tekstBijSelector(pagina(`<div class="news-content"><p>${LANG}</p></div>`), r.selector) >= ds.MIN_TEKENS);
});

test("afleiden: een id wint, en gegenereerde klassen (css-1a2b3c) worden niet gebruikt", () => {
  const a = ds.leidSelectorAf(pagina(`<article id="inhoud" class="css-9x8y7z"><p>${LANG.repeat(3)}</p></article>`));
  assert.equal(a.selector, "#inhoud");
  const b = ds.leidSelectorAf(pagina(`<section class="css-9x8y7z"><div class="tekst-blok"><p>${LANG.repeat(3)}</p></div></section>`));
  assert.ok(!/css-9x8y7z/.test(b.selector), b.selector);
  assert.equal(ds.tekstBijSelector(pagina(`<div class="tekst-blok"><p>${LANG}</p></div>`), b.selector) >= ds.MIN_TEKENS, true);
});

test("afleiden: te weinig tekst, een PDF of een pagina vol links geeft een duidelijke fout", async () => {
  assert.match(ds.leidSelectorAf(pagina("<p>kort</p>")).fout, /./);
  const links = Array.from({ length: 30 }, (_, i) => `<li><a href="/x${i}">Een link met wat tekst erin nummer ${i}</a></li>`).join("");
  assert.ok(ds.leidSelectorAf(pagina(`<ul class="lijst">${links}</ul>`)).fout);
  const r = await ds.leidAfUitVoorbeeld("https://a.nl/bijlage.pdf", { haalHtml: async () => "" });
  assert.match(r.fout, /./);
  const r2 = await ds.leidAfUitVoorbeeld("https://a.nl/x", { haalHtml: async () => { throw new Error("HTTP 404"); } });
  assert.match(r2.fout, /kon niet worden opgehaald: HTTP 404/);
});

test("bewijs: genoeg treffers is ok, te weinig niet, onbereikbaar telt niet mee, uitgesloten urls worden overgeslagen", async () => {
  const goed = pagina(`<div class="news-content"><p>${LANG}</p></div>`);
  const slecht = pagina(`<div class="anders"><p>${LANG}</p></div>`);
  const items = ["a", "b", "c", "d"].map((x) => ({ url: `https://s.nl/${x}` }));
  const haal = (kaart) => async (url) => {
    if (!(url in kaart)) throw new Error("HTTP 500");
    return kaart[url];
  };

  const ok = await ds.bewijsOpAndereBerichten("div.news-content", { items: items.slice(0, 3), haalHtml: haal({ "https://s.nl/a": goed, "https://s.nl/b": goed, "https://s.nl/c": slecht }), max: 3 });
  assert.equal(ok.ok, true);
  assert.equal(ok.treffers, 2);
  assert.equal(ok.gecontroleerd, 3);

  const niet = await ds.bewijsOpAndereBerichten("div.news-content", { items: items.slice(0, 3), haalHtml: haal({ "https://s.nl/a": slecht, "https://s.nl/b": slecht, "https://s.nl/c": slecht }), max: 3 });
  assert.equal(niet.ok, false);
  assert.equal(niet.gemist.length, 3);

  const onbereikbaar = await ds.bewijsOpAndereBerichten("div.news-content", { items, haalHtml: haal({}) });
  assert.equal(onbereikbaar.ok, true);
  assert.equal(onbereikbaar.gecontroleerd, 0);
  assert.match(onbereikbaar.waarschuwingen[0], /alleen bewezen op het voorbeeldartikel/);

  const gevraagd = [];
  await ds.bewijsOpAndereBerichten("div.news-content", { items, uitgesloten: ["https://s.nl/a", "https://www.s.nl/b/"], haalHtml: async (u) => { gevraagd.push(u); return goed; } });
  assert.deepEqual(gevraagd.sort(), ["https://s.nl/c", "https://s.nl/d"]);
});

// Artikeltekst die niet in alinea's maar los in div's staat (page builders als Divi, tekst uit Word geplakt),
// met een zijbalk met links en reacties in lijstitems. Gemodelleerd op protestantse-gemeente-zaandam.nl.
const DIV_TEKST = "Op 1e Kerstdag nemen we je mee op reis door de donkere nacht, op weg naar Bethlehem, met veel enthousiaste gemeenteleden. ";
const zijbalk =
  `<div id="sidebar"><div class="widget"><h4>Recente berichten</h4><ul><li><a href="/a">Een eerder bericht</a></li><li><a href="/b">Nog een bericht</a></li></ul></div>` +
  `<div class="widget"><h4>Recente reacties</h4><ul><li>Marijke Stavast op <a href="/c">Busreis 14 mei 2024</a></li><li>Jan Willem Hart op <a href="/d">Inleiding voor woensdag</a></li></ul></div></div>`;
const divArtikel = (extra = "") =>
  pagina(
    `<div id="content-area"><div id="left-area"><article><p class="post-meta">door Redactie | 4 12 2026 | Nieuws</p>` +
      `<div class="entry-content"><div class="et_pb_text_inner">` +
      `<div><b>Vier Kerst met ons mee! ${DIV_TEKST}</b></div><div>${DIV_TEKST}${DIV_TEKST}</div><div><br></div><div>${DIV_TEKST}<b>8</b> tot maar liefst <b>80</b> jaar.</div>${extra}` +
      `</div></div></article></div>${zijbalk}</div>`
  );

test("afleiden: tekst die los in div's staat (zonder alinea's) geeft het tekstvak, niet de zijbalk", () => {
  const r = ds.leidSelectorAf(divArtikel());
  assert.equal(r.fout, undefined);
  assert.equal(r.selector, "div.et_pb_text_inner");
  assert.ok(r.tekens >= 400, String(r.tekens));
  assert.ok(ds.tekstBijSelector(divArtikel(), r.selector) >= ds.MIN_TEKENS);
  assert.equal(ds.tekstBijSelector(divArtikel(), r.selector) < ds.tekstBijSelector(divArtikel(), "#content-area"), true);
});

test("afleiden: losse tekst in div's telt niet dubbel mee bij alinea's, en zonder tekst blijft de fout", () => {
  // Gewone alinea's: hetzelfde resultaat als voorheen.
  const r = ds.leidSelectorAf(pagina(`<div class="news-content"><div class="kop">Kop</div><p>${LANG.repeat(3)}</p></div>`));
  assert.equal(r.selector, "div.news-content");
  // Een pagina met alleen menu-achtige div's en korte tekst blijft een fout geven.
  assert.ok(ds.leidSelectorAf(pagina(`<div class="x"><div>Kort</div><div>Ook kort</div></div>`)).fout);
  // Een zijbalk met alleen links in div's levert geen tekstvak op.
  const links = Array.from({ length: 20 }, (_, i) => `<div><a href="/x${i}">Een link met wat tekst erin nummer ${i}</a></div>`).join("");
  assert.ok(ds.leidSelectorAf(pagina(`<div class="lijst">${links}</div>`)).fout);
});
