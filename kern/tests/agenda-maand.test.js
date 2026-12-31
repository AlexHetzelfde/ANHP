const test = require("node:test");
const assert = require("node:assert/strict");
const cheerio = require("cheerio");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap();
const nh = require("../nh-anp");
const wire = require("../ai/wire");
const { testBron } = require("../gereedschap/bron-poort");
const verslag = require("../basis/leesverslag");
const { scrapeIbabsKalender } = require("../scrapers/ibabs-kalender");
const { leesPagina } = require("../scrapers/gemini-recept");
const { probeerGeneriekePatronen } = require("../scrapers/generieke-lijst");
const { haalTekstUitHtml } = require("../basis/hulpmiddelen");
const nu = new Date("2026-12-30T23:15:00Z");
const bron = { id: "zaanstad-kalender", type: "ibabs-kalender", soort: "agenda", naam: "Raad", url: "https://raad.bestuurlijkeinformatie.nl/Calendar" };
const bronPerId = { [bron.id]: bron };
const rij = (id, dag, titel) => `<a class="calendar-item" href="/Agenda/Index/${id}">
  <div class="calendar-item-label">${titel}<span class="calendar-item-location">(Raadzaal)</span></div>
  <div class="sr-only">${dag}</div><div class="calendar-item-time">19:00 - 23:00</div></a>`;
const maand = inhoud => '<div class="calendar-month-row">' + inhoud + '</div>';
const start = '<div id="listViewContainer" data-url="/Calendar/GetMonthAgendas">' + maand(rij("a", "31 december 2026", "Bijeenkomst")) + '</div>';
const beraad = rij("b", "14 januari 2027", "Zaanstad Beraad");
const januari = maand(rij("c", "7 januari 2027", "Beraad GEANNULEERD") + beraad + beraad +
  rij("d", "14 januari 2027", "Zaanstad Beraad") + rij("e", "28 januari 2027", "Raadsvergadering"));
const haal = async url => url === bron.url ? start : januari;

test("jaarwisseling, laatste dag inbegrepen, annulering, twee parallelle zalen en geen dubbele links", async () => {
  const urls = [];
  const ruweBerichten = await scrapeIbabsKalender(bron, { nu, haal(url) { urls.push(url); return haal(url); } });
  assert.deepEqual(urls, [bron.url, "https://raad.bestuurlijkeinformatie.nl/Calendar/GetMonthAgendas?month=0&year=2027"]);
  assert.equal(ruweBerichten.length, 5);
  const { items } = wire.bouwAgenda({ nu, bronPerId, ruweBerichten });
  assert.equal(items.length, 4);
  assert.ok(items.every(i => i.zichtbaar && i.plaats === "Raadzaal"));
  assert.equal(items.find(i => i.startDag === "2027-01-07").status, "VERVALLEN");
  assert.equal(items.filter(i => i.start === "2027-01-14T18:00:00.000Z").length, 2);
  const later = wire.bouwAgenda({ nu: new Date("2027-01-14T10:00Z"), bronPerId, ruweBerichten });
  assert.ok(later.items.some(i => i.kop === "Raadsvergadering" && i.zichtbaar));
  assert.equal(wire.agendaFilterVoor("zaans-nl", bron), "alles");
  assert.equal(wire.agendaFilterVoor("zaans-nl", { type: "gemini-recept" }), "eerste-of-jubileum");
});

test("toevoegen en herstellen toetsen beide maanden, ook bij een verkeerde maand of onveilige koppeling", async () => {
  const goed = await testBron(bron, { nu, haalHtml: haal });
  assert.equal(goed.geslaagd, true, goed.redenen.join());
  for (const inhoud of [start, "<html>storing</html>", maand(beraad + '<a class="calendar-item"></a>')]) {
    const uit = await testBron(bron, { nu, haalHtml: url => url === bron.url ? start : inhoud });
    assert.equal(uit.uitgesteld, true);
    assert.equal(uit.geslaagd, false);
    assert.deepEqual(uit.codes, ["kalender-onvolledig"]);
  }
  const urls = [];
  await scrapeIbabsKalender(bron, { nu, haal(url) { urls.push(url); return start.replace("/Calendar/Get", "https://ander.nl/Get"); } });
  assert.deepEqual(urls, [bron.url]);
});

test("lege maand telt als gelezen, geen hernieuwde ontdekking zonder proefitems", async () => {
  verslag.vergeetGelezen([bron.id]);
  const leeg = '<select id="CurrentYear"><option selected value="2027"></option></select>' +
    '<select id="CurrentMonth"><option selected value="0"></option></select>' + maand("");
  const uit = await testBron(bron, { nu: new Date("2027-01-02T10:00Z"), haalHtml: () => leeg });
  assert.deepEqual(uit.codes, ["kalender-leeg"]);
  assert.equal(verslag.filterVoor(bron.id).bevestigdLeeg, true);
  assert.equal(verslag.lijstFout(bron.id), undefined);
});

test("dagrun bewaart eerder gelezen afspraken bij een storing en herstelt de kalenderstatus", async () => {
  const draai = async (tijd, ophalen) => nh.draai({ nu: tijd, env: { ALLES: "1" }, apiKey: null,
    scrape: async () => scrapeIbabsKalender(bron, { nu: tijd, haal: ophalen }), haalTekst: async () => {} });
  await draai(new Date("2026-12-26T09:00Z"), haal);
  await draai(nu, url => url === bron.url ? start : "storing");
  const status = () => leesData(map, "status.json").bronnen[bron.id];
  assert.deepEqual(status().diagnostiek.kalender.mislukt, ["2027-01"]);
  assert.equal(status().opeenvolgendFout, 1);
  assert.ok(leesData(map, "agenda.json").items.some(i => i.startDag === "2027-01-07"));
  assert.ok(nh.bronInterval(bron, status()) < nh.bronInterval(bron, {}));
  await draai(new Date(nu.getTime() + 1800000), haal);
  assert.equal(status().opeenvolgendFout, 0);
  assert.deepEqual(status().diagnostiek.kalender.geladen, ["2026-12", "2027-01"]);
  assert.equal(status().diagnostiek.agenda.zichtbaar, 4);
});

function kaart(datum, extra = "") {
  const bron = { id: "zaans-nl", soort: "agenda", selectors: {
    itemSelector: "article", titelSelector: "h3 a", linkSelector: "h3 a", datumSelector: ".date",
  } };
  const $ = cheerio.load(`<article><h3><a href="/concert">Jubileumconcert</a></h3><div class="date">${datum}</div>${extra}</article>`);
  return leesPagina($, bron, "https://zaal.nl/");
}

test("Zaans.nl geeft losse dagen, een einddag of een gedeeltelijke opsomming zonder verzonnen datums", () => {
  const data = kaart("30 december, 3 januari 2027 en 6 januari 2027");
  assert.deepEqual(data.map(b => wire.maakAgendaItem(b, nu).startDag), ["2026-12-30", "2027-01-03", "2027-01-06"]);
  assert.equal(kaart("30 december, 3 januari 2027 en nog 2 dagen").length, 2);
  assert.match(wire.maakAgendaItem(kaart("t/m 3 januari 2027")[0], nu).kop, /^Laatste dag /);
});

test("De Bieb en Waarheen leveren aparte tijdvelden, ook een enkele klok of einde na middernacht", () => {
  const bieb = kaart("", '<li data-icon-before="event">zaterdag 9 januari 2027</li><li data-icon-before="schedule">09:30 - 11:30</li>')[0];
  assert.equal(bieb.gepubliceerdOp, "2027-01-09T08:30:00.000Z");
  assert.equal(bieb.eindDatum, "2027-01-09T10:30:00.000Z");
  assert.equal(kaart("9 januari 2027", "<p>20:00</p>")[0].gepubliceerdOp, "2027-01-09T19:00:00.000Z");
  assert.equal(kaart("9 juli 2027", "<p>21:00 - 01:30</p>")[0].eindDatum, "2027-07-09T23:30:00.000Z");
  assert.equal(kaart("9 juli 2027", "<p>21:00</p><p>22:00</p>")[0].eindDatum, undefined);
  const meerdaags = kaart("18 dec 2026 3 jan 2027")[0];
  assert.equal(wire.maakAgendaItem(meerdaags, nu).eindDag, "2027-01-03");
});

test("Cultuurhuis combineert de twee 24-uursvelden met de juiste dagen", () => {
  const $ = cheerio.load(`<article><h2><a href="/x">Voorstelling</a></h2>
    <time datetime="2027-01-08">vrijdag</time><time class="event-time-12hr" datetime="2027-01-08">8:15 p.m.</time>
    <time class="event-time-24hr-start" datetime="2027-01-08">20:15</time>
    <time class="event-time-12hr-end" datetime="2027-01-08">22:15</time></article>`);
  const b = probeerGeneriekePatronen($, { soort: "agenda", berichtSelector: "article", url: "https://zaal.nl/" }).berichten[0];
  assert.equal(b.gepubliceerdOp, "2027-01-08T19:15:00.000Z");
  assert.equal(b.eindDatum, "2027-01-08T21:15:00.000Z");
});

test("alleen bijpassende speeltijd blijft na een volgende run bewaard, nieuwe lijsttijd gaat voor", () => {
  const b = kaart("9 januari 2027")[0];
  const html = `<script type="application/ld+json">[{"name":"Jubileumconcert","startDate":"2026-12-15T15:04:16+01:00",
    "eventSchedule":[{"startDate":"2027-01-08T10:00:00"},{"startDate":"2027-01-09T20:00:00"}]}]</script>`;
  const { speeltijden } = haalTekstUitHtml(html, { agenda: true, titel: b.titel });
  const bouw = (bericht, bestaand) => wire.bouwAgenda({ nu, ruweBerichten: [bericht], bestaand, bronPerId: { [b.bronId]: { soort: "agenda" } } }).items;
  const eerste = bouw({ ...b, speeltijden, _verrijkt: true });
  assert.equal(eerste[0].start, "2027-01-09T19:00:00.000Z");
  assert.equal(bouw(b, eerste)[0].start, eerste[0].start);
  assert.equal(bouw({ ...b, gepubliceerdOp: "2027-01-09T17:00:00Z" }, eerste)[0].start, "2027-01-09T17:00:00.000Z");
});

const mec = { id: "de-bovenkruier", url: "https://zaal.nl/programma/", soort: "agenda", type: "json-ld" };
const event = dag => `<script type="application/ld+json">{"@type":"Event","name":"Inloopspreekuur",
  "url":"/inloop","datePublished":"2020-01-01","startDate":"${dag}T10:00:00","endDate":"${dag}T11:00:00"}</script>`;
const eerste = `<div class="mec-load-more-button"></div><script>
  jQuery("#mec").mecListView({
    end_date: "2027-01-01",
    offset: "4",
    pagination: "loadmore",
    atts: "atts%5Bskin%5D=full_calendar",
    ajax_url: "/wp-admin/admin-ajax.php"
  });</script>${event("2026-12-31")}${event("2027-01-01")}`;

test("Meer laden leest terugkerende evenementen tot voorbij de laatste dag en deelt de detailcontrole", async () => {
  const { scrapeJsonLd } = require("../scrapers/json-ld");
  const urls = [];
  const ruweBerichten = await scrapeJsonLd(mec, { nu, pauzeMs: 0, haal(url, _, opties) {
    urls.push(url);
    if (url === mec.url) return eerste;
    assert.equal(url, "https://zaal.nl/wp-admin/admin-ajax.php");
    assert.equal(opties.methode, "POST");
    const zoek = new URLSearchParams(opties.body);
    assert.equal(zoek.get("action"), "mec_list_load_more");
    assert.equal(zoek.get("mec_start_date"), "2027-01-01");
    assert.equal(zoek.get("mec_offset"), "4");
    assert.equal(zoek.get("atts[skin]"), "full_calendar");
    return JSON.stringify({ html: event("2027-01-14") + event("2027-01-15"), end_date: "2027-01-15", offset: 1, count: 2 });
  } });
  assert.equal(urls.length, 2);
  assert.equal(ruweBerichten.length, 4);
  const arg = { nu, bronPerId: { [mec.id]: mec }, ruweBerichten };
  assert.deepEqual(wire.bouwAgenda(arg).items.map(i => i.start), ["2026-12-31T09:00:00.000Z", "2027-01-01T09:00:00.000Z", "2027-01-14T09:00:00.000Z"]);
  assert.equal(wire.agendaTeVerrijken({ ...arg, max: 1 }).length, 3);
  assert.equal(wire.agendaTeVerrijken({ ...arg, max: 0 }).length, 0);
  assert.ok(nh.bronInterval(mec, { diagnostiek: { agenda: { inhaalpoging: 1 } } }) < nh.bronInterval(mec, {}));
  assert.equal(nh.bronInterval(mec, { diagnostiek: { agenda: { inhaalpoging: 3 } } }), nh.bronInterval(mec, {}));
});

test("onleesbare vervolgpagina of andere host stelt toevoegen en herstellen uit", async () => {
  for (const html of [eerste, eerste.replace("/wp-admin/", "https://ander.nl/wp-admin/")]) {
    const urls = [];
    const uit = await testBron(mec, { nu, haalHtml(url) {
      urls.push(url);
      return url === mec.url ? html : "geen kalender";
    } });
    assert.ok(urls.every(u => u.startsWith("https://zaal.nl/")));
    assert.equal(uit.uitgesteld, true);
    assert.equal(uit.geslaagd, false);
    assert.equal(uit.geldig.length, 2);
    assert.deepEqual(uit.codes, ["kalender-onvolledig"]);
  }
});

test("tijdslimiet laat een overgeslagen activiteit open voor een nieuwe beoordeling", async () => {
  const { vulBerichtenAanMetTekst } = require("../basis/hulpmiddelen");
  const b = kaart("9 januari 2027")[0];
  const bronPerId = { [b.bronId]: { soort: "agenda" } };
  const meting = await vulBerichtenAanMetTekst([b], { bronVoor: () => bronPerId[b.bronId], maxSeconden: -1,
    haalTekst: async () => { throw new Error("geen verzoek verwacht"); } });
  assert.equal(meting.perBron[b.bronId].overgeslagen, 1);
  assert.equal(b.detailUitgesteld, true);
  const arg = { nu, ruweBerichten: [b], bronPerId };
  const bestaand = wire.bouwAgenda(arg).items;
  assert.equal(bestaand[0].inAfwachting, true);
  assert.equal(wire.agendaTeVerrijken({ ...arg, bestaand }).length, 1);
});
