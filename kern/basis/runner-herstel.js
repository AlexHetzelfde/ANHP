// De eerste job levert alleen ruwe lijsten. De gemeentejob blijft de enige
// schrijver van berichten, bronstatus, agenda en AI-verbruik.
const fs = require("node:fs/promises");
const { AsyncLocalStorage } = require("node:async_hooks");
const context = new AsyncLocalStorage();
const typen = new Set(["rss", "wordpress-html", "gemini-recept", "generieke-lijst", "wp-rest"]);
const netwerk = new Set(["ECONNREFUSED", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);

function geschikt(b) {
  return typen.has(b.type) && b.soort !== "agenda" && !b.verzoek && (!b.ophaalroute || b.ophaalroute === "anhp-user-agent") &&
    !b.browser && !b.datumModus && /^https?:\/\//.test(b.url);
}

// Alleen directe GET's naar de geconfigureerde lijst. Een ander antwoord
// (ook een lege 200, HTTP-fout of certificaatfout) sluit overdracht uit.
function observeer(url, opties, fout) {
  const c = context.getStore();
  if (!c || url !== c.url || opties.method || opties.body !== undefined) return;
  const oorzaak = fout?.cause;
  const codes = oorzaak?.errors?.length ? oorzaak.errors.map(e => e.code) : [oorzaak?.code];
  if (codes.every(code => netwerk.has(code))) {
    c.code ||= codes[0];
    // Node kan meerdere fouten per aanvraag teruggeven. Bewaar alleen
    // de adresfamilie en bekende foutcodes, nooit het adres zelf.
    for (const e of oorzaak.errors?.length ? oorzaak.errors : [oorzaak]) {
      const familie = require("node:net").isIP(e.address || "");
      if (!familie || e.syscall !== "connect") continue;
      c.netwerk ||= [];
      const regel = "IPv" + familie + " " + e.code;
      if (!c.netwerk.includes(regel)) c.netwerk.push(regel);
    }
    c.mislukt = (c.mislukt || 0) + 1;
  }
  else c.uitsluiten = true;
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
          !Array.isArray(r.regels) || (r.herstel && (r.items.length || !netwerk.has(r.herstel)))) {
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
  // Na drie bewezen verbindingsfouten op dezelfde GET heeft de voorronde
  // al drie keer gewacht. Laat dan de tweede runner de herkansing doen.
  function directOverdragen(bron, blokkadeVoor) {
    const m = metingen.get(bron.id);
    return Boolean(env.NHANP_UITVOER && m?.mislukt >= 3 && !m.uitsluiten && !blokkadeVoor(bron.url, true));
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
      return { id: b.id, url: b.url, tijd: m?.tijd, items, fout, regels: meldingen, herstel,
        ...(herstel ? { verbindingsfouten: m.mislukt, netwerk: m.netwerk } : {}),
        agenda: agenda.get(b.id), pogingen: pogingen.get(b.id) || 1, blokkade };
    });
    console.log("Voorronde:", lijsten.length, "lijsten, herstel nodig:", lijsten.filter(x => x.herstel).map(x => x.id));
    await fs.writeFile(env.NHANP_UITVOER, JSON.stringify({ sleutel: sleutel(env), lijsten }));
  }
  function voegSamen(bronnen, ruwe, fouten, regels, pogingen, agenda) {
    for (const [id, r] of bewaard) {
      ruwe.push(...r.items);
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
      ...(invoer.get(id).netwerk?.length ? { eersteNetwerk: invoer.get(id).netwerk } : {}),
      ...(!tweede?.uitsluiten && tweede?.netwerk?.length ? { tweedeNetwerk: tweede.netwerk } : {}),
      ...(!tweede?.uitsluiten && tweede?.code ? { tweedeFout: tweede.code } : {}),
    };
  }
  return { selecteer, meet, directOverdragen, schrijf, voegSamen, herstel, bewaard, diagnose };
}

module.exports = { geschikt, lees, maakRonde, observeer, tweedePoging: () => !!context.getStore()?.tweede };
