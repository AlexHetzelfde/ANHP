// Uitvoeren in kern/ met node --test tests/interface.integratie.js
// De echte pagina met vaste voorbeelddata. Geen aanvragen aan productiediensten.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, webkit } = require("playwright");
const root = path.resolve(__dirname, "../..");
const nu = "2027-01-14T09:12:00Z";
const dag = "2027-01-14";
const basis = "http://localhost/ANHP/";
const bestanden = new Set(["index.html", "style.css", "script.js", "mobiel.js", "mobiel.css", "bron-popup.css", "bron-popup.js"]);

function voorbeeld() {
  const koppen = ["Brand in loods aan de Industrieweg in Assendelft", "Den Uylbrug dit weekend dicht voor autoverkeer",
    "Woningen in voormalig schoolgebouw in Krommenie", "Raad wil extra verlichting langs het fietspad",
    "Première van Zaanse film in het Zaantheater", "Provincie geeft subsidie voor natuurherstel"];
  const berichten = Array.from({ length: 38 }, (_, i) => ({
    id: "n" + i, groepId: "g" + i, gemeenten: ["zaanstad"], bronId: "bron" + i,
    kop: koppen[i] || "Nieuws uit de Zaanstreek over project " + i,
    tijd: new Date(Date.parse(nu) - 240000 - i * 960000).toISOString(), heeftTijd: true,
    url: "https://example.org/nieuws/" + i,
    prio: Math.min(i + 1, 4), versie: i === 1 ? 2 : 1, woorden: [27,286,36,95,178][i] || 70,
    rubriek: ["112","VER","WON","GEM","CUL","PRV"][i] || "VER",
    bronNaam: ["P2000","Gemeente Zaanstad","Samengesteld nieuws","Gemeenteraad","Zaantheater"][i] || "Provincie",
    ...(i === 0 ? { rood: { reden: "Grote inzet" } } : {}),
    ...(i === 1 ? { agendaIds: ["a3"] } : {}),
    ...(i === 2 ? { tekst: "Het schoolgebouw krijgt een nieuwe bestemming.", samengesteld: {
      bronnen: ["Lokale krant", "Omroep"].map((bronNaam, j) => ({ bronNaam, titel: koppen[2], datum: nu, url: "https://example.org/bron/" + j }))
    } } : {}),
    ...(i === 3 ? { stemming: { uitslag: "aangenomen" } } : {})
  }));
  const items = ["Opening expositie in het oude raadhuis", "Inloopavond in Krommenie", "Raadsvergadering Zaanstad", "Afsluiting Den Uylbrug", "Gefilterde voorstelling"].map((kop,i) => {
    const datum = i === 3 ? "2027-01-16" : dag;
    return { id: "a"+i, kop, gemeenten: ["zaanstad"], startDag: datum, eindDag: datum, start: datum + "T" + [10,18,19,12,20][i] + ":00:00Z",
      heeftTijd: true, bronNaam: "Gemeente Zaanstad", plaats: "Zaandam", zichtbaar: i !== 4, rubriek: "VER", berichtId: "g1" };
  });
  const bronnen = ["Gemeentearchief","Regionale nieuwsdienst","Theater"].map((naam,i) => ({
    id: "test"+i, naam, sinds: nu, laatsteScrape: nu, status: i === 2 ? "letop" : "stuk", reden: { tekst: "De website gaf een lege lijst terug." }
  }));
  return {
    "config/rubrieken.json": require("../../config/rubrieken.json"),
    "gemeenten.json": { gemeenten: [{ id: "zaanstad", naam: "Zaanstad" }, { id: "haarlem", naam: "Haarlem" }] },
    "data/mappen.json": ["regio"],
    "data/regio/berichten.json": { berichten, rubrieken: require("../../config/rubrieken.json").rubrieken, gegenereerdOp: nu },
    ["data/regio/teksten/" + dag + ".json"]: { items: {
      ["n:" + berichten[0].url]: { tekst: "De brandweer is met meerdere voertuigen uitgerukt. ".repeat(35) }
    } },
    "data/regio/agenda.json": { items },
    "data/regio/recht.json": { items: [{ titel: "Bestemmingsplan Zaanstad", gemeenten: ["zaanstad"], url: "https://example.org/uitspraak", datumPublicatie: dag }] },
    "data/regio/dossiers.json": { modus: "aan", dossiers: [{ id:"d1", naam:"Verkeer", titel:"Verkeer", laatstToegevoegd:nu, items:[{ t:nu, k:koppen[1], u:berichten[1].url }] }] },
    "data/regio/status.json": { gegenereerdOp: nu },
    "data/regio/bronstatus.json": { gegenereerdOp: nu, bronnen: Object.fromEntries(bronnen.map(b => [b.id,b])), samenvatting:{ stuk:2,letOp:1,gezond:0 } }
  };
}

async function start(browser, breedte, hoogte) {
  const page = await browser.newPage({ viewport: { width: breedte, height: hoogte }, hasTouch: breedte < 1000, isMobile: breedte < 1000,
    timezoneId: "Europe/Amsterdam", locale: "nl-NL" });
  page.setDefaultTimeout(5000);
  const fouten = [];
  page.on("pageerror", e => { fouten.push(e.message); console.error(e.message); });
  await page.clock.setFixedTime(new Date(nu));
  const data = voorbeeld();
  await page.route("**/*", route => {
    const url = route.request().url();
    if (!url.startsWith(basis)) return route.abort();
    const naam = url.slice(basis.length) || "index.html";
    if (bestanden.has(naam)) return route.fulfill({ path: path.join(root, naam) });
    return Object.hasOwn(data,naam) ? route.fulfill({ json: data[naam] }) : route.fulfill({ status:404 });
  });
  await page.goto(basis);
  await page.waitForSelector(".wire-kolom.actief .wire-kop");
  return { page, fouten, data };
}

async function past(page) {
  const breed = await page.evaluate(() => [...document.querySelectorAll("body,.base,.navigation-top,.tabs,.paneel,.wire-item,.article__main,.agenda-item,.bronstatus-kaart,.bron-kaart,.dossier-kaart,.recht-item")]
    .filter(x => x.clientWidth && x.scrollWidth > x.clientWidth + 1).map(x => x.className));
  assert.deepEqual(breed, []);
}

for (const engine of [chromium, webkit]) {
  test(engine.name() + " telefoon en desktop", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    for (const [width,height] of [[390,810],[320,640],[844,390],[1440,900]]) {
      await t.test(width+"×"+height, async () => {
        const {page, fouten, data} = await start(browser,width,height);
        const klik = selector => page.locator(selector).first().click();
        const lijst = page.locator(".wire-kolom.actief .wire-lijst");
        const mobiel = width < 1000;
        try {
          await past(page);
          assert.equal(await page.locator(".tabs").getAttribute("aria-orientation"), mobiel ? "horizontal" : "vertical");
          assert.equal(await page.locator("#mobiel-zoek").isVisible(), mobiel);
          assert.equal(await page.locator(".wire-kolom:visible").count(), mobiel ? 1 : 7);
          if (mobiel) {
            await klik(".wire-kolom.actief .chip-rood");
            assert.equal(await page.innerText(".wire-kolom.actief .label-uitleg[open] p"), "Grote inzet");
            await klik(".wire-kolom.actief .chip-rood");
          }
          await klik(".wire-kolom.actief .wire-kop");
          await page.getByText(/^De brandweer is/).first().waitFor();
          if (mobiel) await page.locator("#bericht-modal .article").evaluate(k => { k.scrollTop = 320; });
          await past(page);
          await klik('[data-actie="popup-volgende"]');
          assert.match(await page.innerText("#modal-titel"), /Den Uylbrug/);
          if (mobiel) assert.equal(await page.locator("#bericht-modal .article").evaluate(k => k.scrollTop), 0);
          await klik('[data-actie="popup-volgende"]');
          assert.equal(await page.locator("#modal-hoofd .wire-bron-tijd").count(), 2);
          assert.equal(await page.locator("#modal-hoofd .wire-bron-link").count(), 2);
          await past(page);
          await klik('[data-actie="popup-sluit"]');
          if (mobiel) {
            await page.locator("#wire-kolommen").evaluate(vak => {
              const tik = x => [{ clientX: x, clientY: 215 }];
              vak.dispatchEvent(Object.assign(new Event("touchstart"), { touches: tik(225) }));
              vak.dispatchEvent(Object.assign(new Event("touchend"), { changedTouches: tik(75) }));
            });
            assert.notEqual(await page.locator(".wire-kolom.actief").getAttribute("data-kolom"), "ALL");
            await klik('.kolom-tab[data-kolom="ALL"]');
            await klik("#mobiel-zoek");
            await page.fill(".wire-kolom.actief input", "Uylbrug");
            await page.waitForFunction(() => document.querySelectorAll(".wire-kolom.actief .wire-item").length === 1);
            await klik('.kolom-tab[data-kolom="WON"]');
            await klik('.kolom-tab[data-kolom="ALL"]');
            assert.equal(await page.inputValue(".wire-kolom.actief input"), "Uylbrug");
            await klik("#mobiel-zoek");
            await lijst.evaluate(k => { k.scrollTop = 500; });
            await klik('.kolom-tab[data-kolom="WON"]');
            await klik('.kolom-tab[data-kolom="ALL"]');
            assert.equal(await lijst.evaluate(k => k.scrollTop),500);
            const artikel = page.locator('.wire-kolom.actief [data-id="n6"]');
            const voor = (await artikel.boundingBox()).y;
            const berichten = data["data/regio/berichten.json"].berichten;
            berichten.unshift({...berichten[0],id:"nieuw",groepId:"nieuw"});
            await page.evaluate(() => ververs());
            assert.ok(Math.abs((await artikel.boundingBox()).y - voor) < 2);
            await klik("#tab-recht");
            await page.evaluate(() => ververs());
            await klik("#tab-nieuwsdienst");
            assert.ok(Math.abs((await artikel.boundingBox()).y - voor) < 2);
            await klik("#tab-nieuwsdienst");
            assert.equal(await lijst.evaluate(k => k.scrollTop), 0);
            await klik("#mobiel-menu > summary");
            await klik("#kolommenkiezer summary");
            assert.ok(await page.locator("#kolommen-opties").isVisible());
            await klik("#kolommenkiezer summary");
            await klik("#bron-knop");
            await page.locator(".bron-kaart").waitFor();
            await past(page);
            await klik(".bron-sluit");
            await klik('.kolom-tab[data-kolom="VER"]');
            await klik(".wire-kolom.actief .live-agenda");
            assert.ok(await page.locator("#agenda-filter").isVisible());
            await klik("#agenda-filter");
            await klik("#tab-nieuwsdienst");
          }
          await klik("#gemeentekiezer summary");
          await klik('.gemeente-optie input[value="zaanstad"]');
          assert.equal(await page.innerText("#gemeente-naam"),"Zaanstad");
          await klik("#tab-agenda");
          await past(page);
          assert.equal(await page.locator("#mobiel-zoek").isVisible(), false);
          if (mobiel) {
            await klik('#weekdagen [data-dag="2027-01-16"]');
            assert.equal(await page.locator("#weekdagen [aria-current]").getAttribute("data-dag"), "2027-01-16");
            await klik("#agenda-vandaag");
            assert.equal(await page.locator("#weekdagen [aria-current]").getAttribute("data-dag"), dag);
          }
          await klik("#agenda-alles");
          assert.ok(await page.getByText("Gefilterde voorstelling").isVisible());
          await klik(".agenda-kop-knop");
          await klik('[data-actie="agenda-popup-nav"]:enabled');
          await klik('[data-actie="popup-sluit"]');
          await klik("#tab-recht");
          await past(page);
          assert.ok(await page.locator(".recht-item").isVisible());
          await klik("#tab-dossiers");
          await klik(".dossier-kaart");
          await past(page);
          await klik(".dossier-knop");
          assert.match(await page.innerText("#modal-titel"), /Den Uylbrug/);
          await klik('[data-actie="popup-sluit"]');
          await klik('[data-actie="dossier-terug"]');
          await klik("#tab-bronstatus");
          if (mobiel) await klik(".bronstatus-kaart summary");
          await page.evaluate(() => ververs());
          assert.ok(await page.locator(".bronstatus-feiten").first().isVisible());
          await past(page);
          data["data/regio/dossiers.json"].modus = "uit";
          await page.evaluate(() => ververs());
          assert.equal(await page.locator("#tab-dossiers").isVisible(), false);
          if (mobiel) {
            data["data/regio/status.json"].gegenereerdOp = "2027-01-13T10:12:00Z";
            await page.evaluate(() => ververs());
            await klik("#tab-nieuwsdienst");
            await klik(".wire-kolom.actief .bijgewerkt.achter");
            assert.ok(await page.locator("#laatste-update.verouderd").isVisible());
            await klik("#mobiel-menu > summary");
            data["data/regio/berichten.json"].berichten = [];
            data["data/regio/agenda.json"].items = [];
            await page.evaluate(() => ververs());
            assert.ok(await page.locator("#mobiel-zoek").isDisabled());
            await klik("#tab-agenda");
            assert.equal(await page.locator("#weekdagen button").count(), 0);
          } else {
            await klik("#tab-nieuwsdienst");
            await page.setViewportSize({width: 390, height: 810});
            await page.locator("#mobiel-opties #bron-knop").waitFor({state:"attached"});
            await page.setViewportSize({width, height});
            await page.locator(".navigation-top > #bron-knop").waitFor();
            assert.equal(await page.locator("#bron-knop").count(), 1);
            assert.equal(await page.locator(".nieuws-dag").count(), 0);
          }
          assert.deepEqual(fouten, []);
        } finally { await page.close(); }
      });
    }
  });
}
