// Expliciete browsersessie voor één bron. De aanroeper kiest welke artikelen
// binnen het nieuwsvenster vallen. Geen automatische routekeuze of herhalingen.
const cheerio = require("cheerio");
const { controleAanbieder, classificeerBlokkade, leesSignalen } = require("./blokkade");
const { haalTekstUitHtml, volgPaginas } = require("./hulpmiddelen");
const { probeerGeneriekePatronen } = require("../scrapers/generieke-lijst");

const { AsyncLocalStorage } = require("node:async_hooks");
const runs = new AsyncLocalStorage();

// Eén browser per run, met een geïsoleerde context per bron. Alleen starten
// als een scraper daadwerkelijk een Chromium-bron tegenkomt.
async function metChromiumRun(werk) {
  const run = { sessies: new Map() };
  try {
    return await runs.run(run, werk);
  } finally {
    if (run.browser) {
      const browser = await run.browser.catch(() => null);
      if (browser) await browser.close();
    }
  }
}

async function metChromium(bron, gebruik, opties = {}) {
  const run = runs.getStore();
  if (!run) return metChromiumRun(() => metChromium(bron, gebruik, opties));
  const sleutel = JSON.stringify([bron.id, bron.url, bron.berichtSelector, bron.detailSelector]);
  if (!run.sessies.has(sleutel)) run.sessies.set(sleutel, openSessie(run, bron, opties));
  return gebruik(await run.sessies.get(sleutel));
}

async function openSessie(run, bron, { timeoutMs = 20000 }) {
  const basis = new URL(bron.url);
  function controleerUrl(url) {
    const doel = new URL(url, basis);
    if (!["http:", "https:"].includes(doel.protocol) || doel.origin !== basis.origin || doel.username || doel.password) {
      throw new Error("Chromium verwacht een pagina van dezelfde bron");
    }
    return doel.href;
  }
  controleerUrl(basis);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("Ongeldige tijdslimiet");
  run.browser ||= require("playwright").chromium.launch();
  const browser = await run.browser;
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
  // Elke pagina heeft een eigen tabblad, maar deelt de cookies en lokale opslag van deze bron.
  async function lees(url, selector, lijst, klaarSelector) {
    const doel = controleerUrl(url);
    const pagina = await context.newPage();
    try {
      const einde = Date.now() + timeoutMs;
      const antwoord = await pagina.goto(doel, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      if (!antwoord) throw new Error("Geen HTTP-antwoord van de pagina");
      const status = antwoord.status();
      const headers = antwoord.headers();
      if (!antwoord.ok() || controleAanbieder(status, headers)) {
        const fout = new Error(`HTTP ${status} bij Chromium`);
        fout.status = status;
        const fragment = await pagina.evaluate(() => document.body?.textContent?.slice(0, 2048) || "").catch(() => "");
        fout.blokkade = classificeerBlokkade(leesSignalen({ status, headers }, fragment));
        if (fout.blokkade) fout.message += " — " + fout.blokkade.tekst;
        throw fout;
      }
      controleerUrl(pagina.url());
      // Bij inhoud die in delen verschijnt kan de bron een laatste element aanwijzen.
      if (klaarSelector) {
        await pagina.locator(klaarSelector).first().waitFor({ state: "visible", timeout: Math.max(1, einde - Date.now()) });
      }
      // Wacht op echte inhoud, ook als het raamwerk al lege containers heeft getekend.
      await pagina.waitForFunction(({ selector, lijst, minimum }) =>
        Array.from(document.querySelectorAll(selector)).filter(el => {
          if (!el.getClientRects().length) return false;
          if (!lijst) return (el.innerText || "").trim().length >= 100;
          const kop = el.querySelector("h1,h2,h3,h4");
          return kop?.innerText.trim().length >= 8 && !!el.querySelector("a[href]")?.getAttribute("href");
        }).length >= minimum, { selector, lijst, minimum: lijst && !bron.berichtSelector ? 3 : 1 }, { timeout: Math.max(1, einde - Date.now()) });
      // Een lege lijst kan in meerdere delen worden gevuld. Wacht tot de
      // gevonden links stabiel zijn, zonder afhankelijkheid van netwerkstilte.
      if (lijst && !klaarSelector) {
        let vorige = "";
        let stabielSinds = Date.now();
        while (Date.now() - stabielSinds < 500) {
          if (Date.now() >= einde) throw new Error("Time-out bij laden van de nieuwslijst");
          const links = await pagina.locator(selector).evaluateAll(els =>
            JSON.stringify(els.map(el => el.querySelector("a[href]")?.href)));
          if (links !== vorige) {
            vorige = links;
            stabielSinds = Date.now();
          }
          await new Promise(resolve => setTimeout(resolve, 125));
        }
      }
      return { html: await pagina.content(), url: controleerUrl(pagina.url()) };
    } finally {
      await pagina.close();
    }
  }

  async function haalLijst(url = bron.url) {
    const pagina = await lees(url, bron.berichtSelector || "article,.news-item,.nieuws-item,li.nieuwsitem,.card,.teaser,.list-item,li", true, bron.lijstKlaarSelector);
    const lijst = probeerGeneriekePatronen(cheerio.load(pagina.html), bron, { paginaUrl: pagina.url });
    if (!lijst) throw new Error("Geen bruikbare nieuwslijst in de gerenderde pagina");
    return { ...lijst, html: pagina.html };
  }

  // Dezelfde datumgrens, ontdubbeling en paginalimiet als bij gewone HTML.
  // Ook een laatste pagina met maar één bericht is geldig.
  async function haalBerichten() {
    const eerste = await haalLijst();
    const uit = await volgPaginas(bron, ($, paginaUrl, n) => {
      if (n === 1) return eerste.berichten;
      return probeerGeneriekePatronen($, bron, { selector: eerste.selector, paginaUrl, minimum: 1 })?.berichten || [];
    }, {
      eersteHtml: eerste.html,
      haal: async url => (await haalLijst(url)).html,
    });
    return uit.berichten;
  }

  async function haalTekst(url, opties = {}) {
    const detailSelector = opties.detailSelector || bron.detailSelector;
    const pagina = await lees(url, detailSelector || "article,main,[role=main]", false, bron.detailKlaarSelector);
    const resultaat = haalTekstUitHtml(pagina.html, { ...opties, detailSelector, baseUrl: pagina.url });
    if (!resultaat?.tekst) throw new Error("Geen bruikbare artikeltekst in de gerenderde pagina");
    return resultaat;
  }

  return { haalLijst, haalBerichten, haalTekst };
}

module.exports = { metChromium, metChromiumRun };
