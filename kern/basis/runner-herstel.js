// De eerste job levert alleen ruwe lijsten. De gemeentejob blijft de enige
// schrijver van berichten, bronstatus, agenda en AI-verbruik.
const fs = require("node:fs/promises");
const { AsyncLocalStorage } = require("node:async_hooks");
const context = new AsyncLocalStorage();
const verslag = require("./leesverslag");
const typen = new Set(["rss", "wordpress-html", "gemini-recept", "generieke-lijst", "wp-rest"]);
const { bekend, verbindingsfout } = require("./verbinding");

function geschikt(b) {
  return typen.has(b.type) && b.soort !== "agenda" && !b.verzoek && (!b.ophaalroute || b.ophaalroute === "anhp-user-agent") &&
    !b.browser && !b.datumModus && /^https?:\/\//.test(b.url);
}

// Alleen directe GET's naar de geconfigureerde lijst. Een ander antwoord
// (ook een lege 200, HTTP-fout of certificaatfout) sluit overdracht uit.
function observeer(url, opties, fout, duurMs, eigenTimeout = false) {
  const c = context.getStore();
  if (!c || url !== c.url || opties.method || opties.body !== undefined) return;
  const meting = eigenTimeout && !fout?.status && !fout?.blokkade
    ? { code: "GEEN_HEADERS", netwerk: [] } : verbindingsfout(fout);
  if (!meting) {
    c.uitsluiten = true;
    return;
  }
  c.code ||= meting.code;
  if (Number.isSafeInteger(duurMs) && duurMs >= 0) {
    c.duurMs ||= [];
    if (c.duurMs.length < 6) c.duurMs.push(duurMs);
  }
  if (meting.netwerk.length) c.netwerk = [...new Set([...(c.netwerk || []), ...meting.netwerk])];
  c.mislukt = (c.mislukt || 0) + 1;
}

function sleutel(env) {
  return [env.GITHUB_RUN_ID, env.GITHUB_SHA, env.NHANP_GEMEENTE, env.NHANP_ALLES || ""].join("/");
}

async function lees(env) {
  if (!env.NHANP_INVOER) return new Map();
  try {
    const data = JSON.parse(await fs.readFile(env.NHANP_INVOER, "utf8"));
    if (data.sleutel !== sleutel(env) || !Array.isArray(data.lijsten)) throw Error("verkeerde run of gemeente");
    const map = new Map();
    for (const r of data.lijsten) {
      if (!r.id || map.has(r.id) || !Array.isArray(r.items) || r.items.some(b => b.bronId !== r.id) ||
          !Array.isArray(r.regels) || (r.herstel && (r.items.length || r.herstel !== "GEEN_HEADERS" && !bekend(r.herstel)))) {
        throw Error("ongeldige lijst");
      }
      map.set(r.id, r);
    }
    return map;
  } catch (e) {
    console.warn("Geen bruikbare voorronde, normale run:", e.message);
    return new Map();
  }
}

function maakRonde(env, invoer) {
  const metingen = new Map();
  const herstel = new Set();
  const bewaard = new Map();
  function selecteer(bronnen) {
    return bronnen.filter(b => {
      if (env.NHANP_UITVOER) return geschikt(b);
      const r = invoer.get(b.id);
      if (!r || !geschikt(b) || r.url !== b.url) return true;
      if (r.herstel) {
        herstel.add(b.id);
        console.log("Runnerherstel", b.id, r.herstel);
        return true;
      }
      bewaard.set(b.id, r);
      return false;
    });
  }
  function meet(b, werk) {
    if (!env.NHANP_UITVOER && !herstel.has(b.id)) return werk();
    if (!metingen.has(b.id)) {
      // De WP-scraper vraagt dezelfde lijst op met een extra parameter voor foto's.
      const url = b.type === "wp-rest" ? require("../scrapers/wp-rest").metEmbed(b.url) : b.url;
      metingen.set(b.id, { url, tweede: herstel.has(b.id), tijd: new Date().toISOString() });
    }
    return context.run(metingen.get(b.id), werk);
  }
  // Bij de eigen timer kan de limiet van de scraper al na twee pogingen
  // verstrijken. Het moment van uitval zegt niets over de oorzaak ervan.
  function directOverdragen(bron, blokkadeVoor) {
    const m = metingen.get(bron.id);
    const grens = m?.code === "GEEN_HEADERS" ? 2 : 3;
    return Boolean(env.NHANP_UITVOER && m?.mislukt >= grens && !m.uitsluiten && !blokkadeVoor(bron.url, true));
  }
  async function schrijf(bronnen, ruwe, fouten, regels, pogingen, agenda, blokkadeVoor) {
    const lijsten = bronnen.map(b => {
      const m = metingen.get(b.id);
      const items = ruwe.filter(r => r.bronId === b.id);
      const fout = fouten.get(b.id);
      const meldingen = regels.get(b.id) || [];
      const blokkade = blokkadeVoor(b.url, true);
      const herstel = !items.length && !blokkade && !m?.uitsluiten && m?.code &&
        (fout || meldingen.length) ? m.code : null;
      const documenten = items.map(i => [i.url, require("./overheid").documentUrl(i.url)]).filter(([,doc]) => doc);
      return { id: b.id, url: b.url, ...(documenten.length ? {documenten} : {}), tijd: m?.tijd, items, fout, regels: meldingen, herstel,
        ...(!fout && verslag.rssHersteld(b.id) ? { rssHtmlHersteld: true } : {}),
        ...(!fout && verslag.filterVoor(b.id) ? { filter: verslag.filterVoor(b.id) } : {}),
        ...(herstel ? { verbindingsfouten: m.mislukt, netwerk: m.netwerk, duurMs: m.duurMs } : {}),
        ...(b.type === "rss" && !fout ? { cacheLeeftijdSec: verslag.cacheLeeftijd(b.id), cacheDuurSec: verslag.cacheDuur(b.id) } : {}),
        ...(b.type === "rss" && !items.length && !fout && require("./leesverslag").neemGelezen(b.id) === 0 ? { legeFeed: true } : {}),
        agenda: agenda.get(b.id), pogingen: pogingen.get(b.id) || 1, blokkade };
    });
    console.log("Voorronde:", lijsten.length, "lijsten, herstel nodig:", lijsten.filter(x => x.herstel).map(x => x.id));
    await fs.writeFile(env.NHANP_UITVOER, JSON.stringify({ sleutel: sleutel(env), lijsten }));
  }
  function voegSamen(bronnen, ruwe, fouten, regels, pogingen, agenda) {
    // De lijst is al op een andere runner gelezen. Activeer dezelfde bewaarde
    // identificatie hier voor datum- en artikelverzoeken uit de bronconfiguratie.
    for (const bron of bronnen) {
      if (bewaard.has(bron.id) && bron.ophaalroute === "anhp-user-agent") {
        require("../scrapers/scraper-register").pasOphaalrouteToe(bron);
      }
    }
    for (const [id, r] of bewaard) {
      if (Array.isArray(r.documenten)) {
        for (const paar of r.documenten) {
          if (Array.isArray(paar)) require("./overheid").onthoud(paar[0], paar[1]);
        }
      }
      ruwe.push(...r.items);
      if (r.filter?.voor > 0 && !r.fout) verslag.meldFilter(id, r.filter);
      if (r.rssHtmlHersteld === true) verslag.meldRssHerstel(id);
      if (r.cacheLeeftijdSec !== undefined || r.cacheDuurSec !== undefined) verslag.meldCacheLeeftijd(id, r.cacheLeeftijdSec, r.cacheDuurSec);
      if (r.legeFeed === true && !r.items.length) require("./leesverslag").meldGelezen(id, 0);
      if (r.fout) fouten.set(id, r.fout);
      if (r.regels.length) regels.set(id, r.regels);
      if (r.agenda) agenda.set(id, r.agenda);
      if (r.pogingen > 1) pogingen.set(id, r.pogingen);
    }
    for (const id of herstel) {
      pogingen.set(id, invoer.get(id).pogingen + 1);
      console.log("Runnerherstel", id, "resultaten:", ruwe.filter(b => b.bronId === id).length);
    }
    if (bewaard.size) {
      const volgorde = new Map(bronnen.map((b, i) => [b.id, i]));
      ruwe.sort((a, b) => volgorde.get(a.bronId) - volgorde.get(b.bronId));
    }
  }
  // Tel de verschillende hosts van de overgedragen verbindingsfouten. Dit
  // bewijst samenloop binnen de voorronde, niet waar de storing is ontstaan.
  function diagnose(id) {
    if (!herstel.has(id)) return null;
    const hosts = new Set([...herstel].map(k => new URL(invoer.get(k).url).hostname));
    const tweede = metingen.get(id);
    return {
      eersteFout: invoer.get(id).herstel,
      ...(invoer.get(id).verbindingsfouten ? { verbindingsfouten: invoer.get(id).verbindingsfouten } : {}),
      hostsMetVerbindingsfout: hosts.size,
      ...(invoer.get(id).duurMs?.length ? { voorrondeMs: invoer.get(id).duurMs } : {}),
      ...(!tweede?.uitsluiten && tweede?.duurMs?.length ? { herstelMs: tweede.duurMs } : {}),
      ...(invoer.get(id).netwerk?.length ? { eersteNetwerk: invoer.get(id).netwerk } : {}),
      ...(!tweede?.uitsluiten && tweede?.netwerk?.length ? { tweedeNetwerk: tweede.netwerk } : {}),
      ...(!tweede?.uitsluiten && tweede?.code ? { tweedeFout: tweede.code } : {}),
    };
  }
  return { selecteer, meet, directOverdragen, schrijf, voegSamen, herstel, bewaard, diagnose };
}

module.exports = { geschikt, lees, maakRonde, observeer, tweedePoging: () => !!context.getStore()?.tweede };
