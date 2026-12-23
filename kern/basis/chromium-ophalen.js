// Expliciete browsersessie voor één bron. De aanroeper kiest welke artikelen
// binnen het nieuwsvenster vallen. Geen automatische routekeuze of herhalingen.
const cheerio = require("cheerio");
const { controleAanbieder, classificeerBlokkade, leesSignalen } = require("./blokkade");
const { haalTekstUitHtml } = require("./hulpmiddelen");
const { probeerGeneriekePatronen } = require("../scrapers/generieke-lijst");

async function metChromium(bron, gebruik, { timeoutMs = 20000 } = {}) {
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
  const browser = await require("playwright").chromium.launch();
  try {
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
    try {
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
          await pagina.waitForFunction(({ selector, lijst }) =>
            Array.from(document.querySelectorAll(selector)).some(el => {
              if (!el.getClientRects().length) return false;
              if (!lijst) return (el.innerText || "").trim().length >= 100;
              const kop = el.querySelector("h1,h2,h3,h4");
              return kop?.innerText.trim().length >= 8 && !!el.querySelector("a[href]")?.getAttribute("href");
            }), { selector, lijst }, { timeout: Math.max(1, einde - Date.now()) });
          return { html: await pagina.content(), url: controleerUrl(pagina.url()) };
        } finally {
          await pagina.close();
        }
      }

      async function haalLijst(url = bron.url) {
        const pagina = await lees(url, bron.berichtSelector || "article,.news-item,.nieuws-item,li.nieuwsitem,.card,.teaser,.list-item,li", true, bron.lijstKlaarSelector);
        const lijst = probeerGeneriekePatronen(cheerio.load(pagina.html), bron, { paginaUrl: pagina.url });
        if (!lijst) throw new Error("Geen bruikbare nieuwslijst in de gerenderde pagina");
        return lijst;
      }

      async function haalTekst(url, opties = {}) {
        const detailSelector = opties.detailSelector || bron.detailSelector;
        const pagina = await lees(url, detailSelector || "article,main,[role=main]", false, bron.detailKlaarSelector);
        const resultaat = haalTekstUitHtml(pagina.html, { ...opties, detailSelector, baseUrl: pagina.url });
        if (!resultaat?.tekst) throw new Error("Geen bruikbare artikeltekst in de gerenderde pagina");
        return resultaat;
      }

      return await gebruik({ haalLijst, haalTekst });
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

module.exports = { metChromium };
