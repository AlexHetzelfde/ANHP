"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("../basis/hulpmiddelen");
const { testBron } = require("../gereedschap/bron-poort");
const { leidSelectorAf } = require("../gereedschap/detail-selector");
const intro = "De gemeente neemt volgende week een besluit over het plein in het centrum.";
const inhoud = "Het voorstel bevat plannen voor een grotere speeltuin en bomen. ".repeat(20).trim();
const artikel = (lead = intro) => `<article><header><h1>Titel</h1><p class="voorbeeld-article-lead">${lead}</p>
<div class="delen">Delen op sociale media</div></header>
<div class="voorbeeld-article-content"><p>${inhoud}</p></div>
<section class="voorbeeld-related"><a>Ander nieuws</a></section></article>`;

test("ontdekken en ophalen combineren alleen de eigen intro en hoofdtekst", () => {
  const html = '<header><p class="voorbeeld-article-lead">Een andere intro</p></header>' + artikel();
  const selector = leidSelectorAf(html).selector;
  assert.ok(selector);
  for (const detailSelector of [selector, "article", ".voorbeeld-article-content"]) {
    assert.equal(h.haalTekstUitHtml(html, {detailSelector}).tekst, intro + "\n\n" + inhoud);
  }
  assert.equal(h.haalTekstUitHtml(artikel(inhoud)).tekst, inhoud);
  const metBlok = html.replace(inhoud, '<div class="code-block"><div>Advertentie</div></div>' + inhoud);
  assert.equal(h.haalTekstUitHtml(metBlok).tekst, intro + "\n\n" + inhoud);
});

const bron = {id:"uitgever", naam:"Uitgever", type:"rss", url:"https://site.invalid/rss"};
const xml = tekst => '<rss version="2.0"><channel><title>Nieuws</title>' +
  [1,2,3].map(i=>`<item><title>Voorstel voor het park in buurt ${i}</title><link>https://site.invalid/${i}</link>
  <pubDate>${new Date().toUTCString()}</pubDate><description>${tekst}</description>
  <enclosure type="image/jpeg" url="https://site.invalid/foto.jpg"/></item>`).join("")+'</channel></rss>';

test("dubbele attributen in bericht-HTML worden geïsoleerd, fouten buiten het tekstveld blijven fouten",async()=>{
  const invoer = xml(`<div class="tekst"><p>${intro}</p></div><div class="tekst"><p>${inhoud}</p>
    <a target="_blank" target="_blank">Slot</a></div>`);
  const items = await h.parseerRssTekst(invoer, {...bron,rssTekstSelector:".tekst"});
  assert.equal(items.length,3);
  assert.ok(items.every(b=>b.samenvatting.startsWith(intro) && b.samenvatting.endsWith("Slot") && h.rssVolstaat(b)));
  assert.equal(h.rssVolstaat((await h.parseerRssTekst(invoer,bron))[0]),false);
  await assert.rejects(h.parseerRssTekst(invoer.replace("<item>",'<item id="1" id="2">'),bron));
  await assert.rejects(h.parseerRssTekst(invoer.slice(0,-14),bron));
});

test("een lange samenvatting met foto is geen bewijs, de volledige pagina wordt gelezen",async t=>{
  t.mock.method(global,"fetch",async()=>new Response(xml(inhoud)));
  for (const feedModus of [true,false]) {
    const o=await testBron(bron,{feedModus,tekstPauzeMs:0,haalTekst:async()=>({tekst:inhoud+" Nog een alinea."})});
    assert.equal(o.statistieken.rssControle.viaArtikel,3);
    assert.equal(o.statistieken.rssControle.volledig,false);
  }
  const b={bronId:"x",url:"https://site.invalid/1",samenvatting:inhoud,tekstBron:"rss",foto:"foto"};
  await h.vulBerichtenAanMetTekst([b],{haalTekst:async()=>({tekst:inhoud+" Slot."})});
  assert.equal(b.tekstBron,"artikel");
  assert.ok(b.samenvatting.endsWith("Slot."));
});

test("WordPress geeft zowel de losse intro als de volledige tekst, zonder afgekorte of dubbele intro",()=>{
  const {berichtTekst} = require("../scrapers/wp-rest");
  const wp = (inleiding, tekst) => berichtTekst({excerpt:{rendered:inleiding},content:{rendered:tekst}});
  assert.equal(wp(intro, "<p>"+inhoud+"</p>"), intro+"\n\n"+inhoud);
  assert.equal(wp(intro, "<p>"+intro+"</p><p>"+inhoud+"</p>"), intro+"\n\n"+inhoud);
  assert.equal(wp("De gemeente […]", "<p>"+inhoud+"</p>"), inhoud);
});

test("een onbereikbare detailpagina maakt een ongeteste lange feedtekst niet bewezen", async t => {
  t.mock.method(global, "fetch", async () => new Response(xml(inhoud)));
  const o = await testBron(bron, {feedModus:true, tekstPauzeMs:0, haalTekst:async()=>null});
  assert.equal(o.statistieken.rssControle.onbevestigd, 3);
  assert.equal(o.onbewezen, true);
  assert.equal(o.statistieken.rssControle.volledig, false);
});
