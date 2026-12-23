"use strict";

// Tijdelijke live-diagnose voor Archief Zaanstad.
// Dit script schrijft niets naar de bronbestanden. Het vergelijkt de overzichtspagina
// met het concrete Joomla-RSS-endpoint vanaf de GitHub Actions-runner.

const {
  haalOp,
  gelukteRoute,
  zetHostRoute,
  wisHostRoutes,
} = require("../basis/hulpmiddelen");
const { scraperVoorType } = require("../scrapers/scraper-register");
const { haalViaFirefox, sluitFirefox } = require("../basis/firefox-ophalen");
const { ontdekBron } = require("./bron-ontdekking");
const { bewaarOntdekUrl } = require("./voeg-bron-toe");
const { bronNaarTekst } = require("./bronnen-schrijver");
const vm = require("node:vm");

const record = require("../../gemeenten/zaanstad/bronnen/archief-zaanstad-nieuws.json");
const bron = { id: record.id, ...record.scraper };
if (bron.type !== "rss") throw new Error("De kandidaatconfig moet type rss hebben.");
if (bron.ophaalroute !== "anhp-user-agent") throw new Error("De kandidaatconfig moet de bewezen ANHP/1.0-route vastleggen.");
const LIJST_URL = bron.ontdekUrl;
const FEED_URL = bron.url;
const HOST = new URL(FEED_URL).hostname;
const ANHP_UA = "ANHP/1.0";
const HERHALINGEN = 3;

const wacht = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function meetInhoud(tekst) {
  const rss = /<(rss|feed|rdf:RDF)[\s>]/i.test(tekst.slice(0, 2500));
  const items = (tekst.match(/<item(?:\s|>)/gi) || []).length;
  const alternate = /rel=["']alternate["'][^>]+(rss|atom)|type=["'][^"']*(rss|atom)/i.test(tekst);
  return {
    tekens: tekst.length,
    rss,
    items,
    linkNaarFeed: alternate,
    anubis: /within\.website|checking if you.?re human/i.test(tekst),
  };
}

async function probeer(label, url, ronde) {
  wisHostRoutes();
  console.log(`\n[LIVE] ${label} | ronde ${ronde}/${HERHALINGEN} | ${url}`);
  try {
    const tekst = await haalOp(url, 1, { timeoutMs: 15_000 });
    const route = gelukteRoute(HOST);
    console.log(`[LIVE-RESULT] OK | route=${route} | ${JSON.stringify(meetInhoud(tekst))}`);
    return { ok: true, route, ...meetInhoud(tekst) };
  } catch (fout) {
    console.log(`[LIVE-RESULT] FAIL | fout=${fout.message} | blokkade=${fout.blokkade?.soort || "geen"} | routes=${JSON.stringify(fout.probeerdeRoutes || ["direct"])}`);
    return { ok: false, fout: fout.message, blokkade: fout.blokkade?.soort || null, routes: fout.probeerdeRoutes || ["direct"] };
  }
}

async function probeerFirefox(label, url, verwachtRss = false) {
  console.log("[FIREFOX] " + label + " | " + url);
  try {
    const html = await haalViaFirefox(url, {
      timeoutMs: 20_000,
      browserSettleMs: 1_800,
      browser: { meerLadenMax: 0 },
    });
    const inhoud = meetInhoud(html);
    const bruikbaar = !inhoud.anubis && (!verwachtRss || (inhoud.rss && inhoud.items > 0));
    const uit = { ok: bruikbaar, ...inhoud };
    console.log("[LIVE-RESULT] FIREFOX " + label + " " + (bruikbaar ? "OK" : "ONBRUIKBAAR") + " | " + JSON.stringify(uit));
    return uit;
  } catch (fout) {
    const uit = { ok: false, fout: fout.message };
    console.log("[LIVE-RESULT] FIREFOX " + label + " FAIL | " + JSON.stringify(uit));
    return uit;
  }
}

async function main() {
  console.log("[LIVE] Archief Zaanstad diagnostiek");
  console.log(`[LIVE] Runner-tijd: ${new Date().toISOString()}`);
  console.log(`[LIVE] ANHP User-Agent: ${ANHP_UA}`);
  const resultaten = { lijst: [], feed: [], firefox: null, bronToevoegen: null, dagelijkseScraper: null, relay: null };

  for (let i = 1; i <= HERHALINGEN; i++) {
    resultaten.lijst.push(await probeer("overzichtspagina", LIJST_URL, i));
    await wacht(1000);
  }

  for (let i = 1; i <= HERHALINGEN; i++) {
    resultaten.feed.push(await probeer("Joomla RSS-feed", FEED_URL, i));
    await wacht(1000);
  }

  console.log("[LIVE] Firefox-proef op dezelfde twee Archief-URLs");
  resultaten.firefox = {
    lijst: await probeerFirefox("overzichtspagina", LIJST_URL),
    feed: await probeerFirefox("Joomla RSS-feed", FEED_URL, true),
  };
  await sluitFirefox();

  console.log("[LIVE] Volledige bronontdekking vanaf de oorspronkelijke overzichtspagina");
  wisHostRoutes();
  try {
    const ontdekking = await ontdekBron({
      url: LIJST_URL,
      id: bron.id,
      naam: bron.naam,
      categorie: bron.categorie,
      soort: "nieuws",
      vraagGemini: async () => "{}",
      log: {
        log: (...args) => console.log("[BRON-TOEVOEGEN]", ...args),
        warn: (...args) => console.warn("[BRON-TOEVOEGEN]", ...args),
        error: (...args) => console.error("[BRON-TOEVOEGEN]", ...args),
      },
    });
    if (!ontdekking.bron) {
      resultaten.bronToevoegen = {
        ok: false,
        fout: ontdekking.fout || "Geen bewezen bron gevonden.",
        onbewezen: ontdekking.onbewezen === true,
      };
      console.log("[LIVE-RESULT] BRON-TOEVOEGEN FAIL | " + JSON.stringify(resultaten.bronToevoegen));
    } else {
      const aangevuld = bewaarOntdekUrl(ontdekking.bron, LIJST_URL);
      const serialisatie = bronNaarTekst(aangevuld);
      const opgeslagen = vm.runInNewContext("[" + serialisatie + "]")[0];
      resultaten.bronToevoegen = {
        ok: opgeslagen.type === "rss" && opgeslagen.url === FEED_URL && opgeslagen.onbevestigd !== true && ontdekking.twijfelachtig !== true && (!opgeslagen.ophaalroute || opgeslagen.ophaalroute === "anhp-user-agent"),
        twijfelachtig: ontdekking.twijfelachtig === true,
        type: opgeslagen.type,
        url: opgeslagen.url,
        ophaalroute: opgeslagen.ophaalroute || null,
        ontdekUrl: opgeslagen.ontdekUrl || null,
        onbevestigd: opgeslagen.onbevestigd === true,
        verslag: (ontdekking.verslag || []).filter((v) => /feed|pagina-ophalen/.test(v.stap || "")).map((v) => ({
          stap: v.stap,
          kandidaat: v.kandidaat,
          uitkomst: v.uitkomst,
          codes: v.codes || [],
        })),
      };
      console.log("[LIVE-RESULT] BRON-TOEVOEGEN " + (resultaten.bronToevoegen.ok ? "OK" : "ANDERE UITKOMST") + " | " + JSON.stringify(resultaten.bronToevoegen));
      console.log("[LIVE] Geserialiseerde bron bevat vaste feed en route: " +
        serialisatie.includes('url: "' + FEED_URL + '"') + " / " +
        serialisatie.includes('ophaalroute: "anhp-user-agent"') + " / " +
        serialisatie.includes('ontdekUrl: "' + LIJST_URL + '"'));

      if (resultaten.bronToevoegen.ok) {
        wisHostRoutes();
        try {
          const berichten = await scraperVoorType(opgeslagen.type)(opgeslagen);
          resultaten.bronToevoegen.dagelijkseProef = {
            ok: berichten.length > 0,
            route: gelukteRoute(HOST),
            aantal: berichten.length,
          };
          console.log("[LIVE-RESULT] DAGELIJKSE-NA-ONTDEKKING " + (berichten.length > 0 ? "OK" : "LEEG") + " | " + JSON.stringify(resultaten.bronToevoegen.dagelijkseProef));
        } catch (fout) {
          resultaten.bronToevoegen.dagelijkseProef = {
            ok: false,
            fout: fout.message,
            blokkade: fout.blokkade?.soort || null,
          };
          console.log("[LIVE-RESULT] DAGELIJKSE-NA-ONTDEKKING FAIL | " + JSON.stringify(resultaten.bronToevoegen.dagelijkseProef));
        }
      } else {
        resultaten.bronToevoegen.dagelijkseProef = {
          ok: false,
          overgeslagen: true,
          reden: "Bron toevoegen heeft geen bewezen vaste RSS-configuratie teruggegeven.",
        };
        console.log("[LIVE-RESULT] DAGELIJKSE-NA-ONTDEKKING OVERGESLAGEN | " + JSON.stringify(resultaten.bronToevoegen.dagelijkseProef));
      }
    }
  } catch (fout) {
    resultaten.bronToevoegen = { ok: false, fout: fout.message };
    console.log("[LIVE-RESULT] BRON-TOEVOEGEN EXCEPTION | " + JSON.stringify(resultaten.bronToevoegen));
  }

  console.log("\n[LIVE] Simulatie dagelijkse scraper met vaste RSS-config en opgeslagen route");
  wisHostRoutes();
  try {
    const berichten = await scraperVoorType(bron.type)(bron);
    resultaten.dagelijkseScraper = {
      ok: true,
      route: gelukteRoute(HOST),
      aantal: berichten.length,
      nieuwste: berichten[0]?.titel || null,
    };
    console.log(`[LIVE-RESULT] DAGELIJKSE-SCRAPER OK | ${JSON.stringify(resultaten.dagelijkseScraper)}`);
  } catch (fout) {
    resultaten.dagelijkseScraper = {
      ok: false,
      fout: fout.message,
      blokkade: fout.blokkade?.soort || null,
      routes: fout.probeerdeRoutes || ["direct"],
    };
    console.log(`[LIVE-RESULT] DAGELIJKSE-SCRAPER FAIL | ${JSON.stringify(resultaten.dagelijkseScraper)}`);
  }

  console.log("[LIVE] Geïsoleerde relay-proef op exact hetzelfde RSS-adres");
  if (process.env.NHANP_RELAY_URL && process.env.NHANP_RELAY_TOKEN) {
    wisHostRoutes();
    zetHostRoute(HOST, "relay");
    try {
      const tekst = await haalOp(FEED_URL, 1, { timeoutMs: 15_000 });
      const route = gelukteRoute(HOST);
      resultaten.relay = { ok: route === "relay", route, ...meetInhoud(tekst) };
      console.log("[LIVE-RESULT] RELAY " + (route === "relay" ? "OK" : "NIET VIA RELAY") + " | " + JSON.stringify(resultaten.relay));
    } catch (fout) {
      resultaten.relay = {
        ok: false,
        fout: fout.message,
        blokkade: fout.blokkade?.soort || null,
        routeNaPoging: gelukteRoute(HOST),
      };
      console.log("[LIVE-RESULT] RELAY FAIL | " + JSON.stringify(resultaten.relay));
    }
  } else {
    resultaten.relay = { ok: false, nietBeschikbaar: true };
    console.log("[LIVE-RESULT] RELAY OVERGESLAGEN | geen relay-instellingen beschikbaar");
  }

  const samenvatting = {
    lijstGeslaagd: resultaten.lijst.filter((r) => r.ok).length,
    feedGeslaagd: resultaten.feed.filter((r) => r.ok).length,
    firefoxLijstGeslaagd: resultaten.firefox?.lijst?.ok === true,
    firefoxFeedGeslaagd: resultaten.firefox?.feed?.ok === true,
    bronToevoegenGeslaagd: resultaten.bronToevoegen?.ok === true,
    dagelijkseNaOntdekkingGeslaagd: resultaten.bronToevoegen?.dagelijkseProef?.ok === true,
    dagelijkseScraperGeslaagd: resultaten.dagelijkseScraper?.ok === true,
    relay: resultaten.relay,
    routesLijst: resultaten.lijst.map((r) => r.route || null),
    routesFeed: resultaten.feed.map((r) => r.route || null),
    dagelijkseScraper: resultaten.dagelijkseScraper,
  };
  console.log(`\n[LIVE-SAMENVATTING] ${JSON.stringify(samenvatting, null, 2)}`);
  // Dit is een diagnose, geen productie-healthcheck: een tijdelijk geblokkeerde site maakt de workflow niet rood.
}

main().catch((fout) => {
  console.error("[LIVE-DIAGNOSE-CRASH]", fout.stack || fout.message || String(fout));
  process.exitCode = 1;
});
