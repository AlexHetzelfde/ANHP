// Bewaar hoogstens één eerder geteste alternatieve lijst. De hoofdbron blijft
// eigenaar van artikeltekst, filters, datumvenster en bericht-ID's.
const { kalenderdagAmsterdam } = require("./hulpmiddelen");
const machinaal = new Set(["rss", "wp-rest"]);
const velden = {
  rss: [], "wp-rest": [],
  "generieke-lijst": ["berichtSelector"],
  "gemini-recept": ["selectors"],
};

function geschikt(bron) {
  return machinaal.has(bron.type) && bron.soort !== "agenda" && !bron.datumModus &&
    !bron.verzoek && !bron.browser && !bron.datumVanDetail && !bron.datumAanvullen &&
    (!bron.ophaalroute || bron.ophaalroute === "anhp-user-agent");
}

function geldig(bron, reserve) {
  if (!geschikt(bron) || !reserve || typeof reserve.type !== "string" || !Object.hasOwn(velden, reserve.type) ||
      bron.type === reserve.type || typeof reserve.url !== "string") return false;
  const toegestaan = ["type", "url", ...velden[reserve.type]];
  if (Object.keys(reserve).some(k => !toegestaan.includes(k))) return false;
  if (reserve.type === "generieke-lijst" && !reserve.berichtSelector) return false;
  if (reserve.type === "gemini-recept" && !reserve.selectors?.itemSelector) return false;
  try {
    const a = new URL(bron.url), b = new URL(reserve.url);
    return ["http:", "https:"].includes(a.protocol) && a.origin === b.origin &&
      a.pathname + a.search !== b.pathname + b.search && !b.username && !b.password && !b.hash;
  } catch { return false; }
}

// Een algemene feed mag een themalijst niet verbreden. Vergelijk de nieuwste
// unieke links met de Nederlandse publicatiedag, ook als de lijstlengtes verschillen.
function sleutels(berichten, url) {
  const links = new Map();
  const origin = new URL(url).origin;
  for (const b of berichten) {
    let u;
    try { u = new URL(b.url); } catch { return null; }
    const dag = kalenderdagAmsterdam(b.gepubliceerdOp);
    if (!dag || typeof b.titel !== "string" || !b.titel.trim() || u.origin !== origin || u.username || u.password) return null;
    u.hash = "";
    const link = u.href;
    if (links.has(link)) return null;
    links.set(link, dag);
  }
  return [...links].sort(([a,x],[b,y]) => y.localeCompare(x) || a.localeCompare(b));
}

function kiesReserve(hoofd, kandidaten) {
  const bron = hoofd.bron;
  if (!geschikt(bron) || !hoofd.oordeel?.geslaagd || hoofd.oordeel.twijfel) return null;
  const a = sleutels(hoofd.oordeel.geldig || [], bron.url);
  if (!a || a.length < 3) return null;
  for (const {bron: k, oordeel: o} of kandidaten) {
    if (!o?.geslaagd || o.twijfel || o.infra || o.alleenKopEnLink || k.soort === "agenda" ||
        k.verzoek || k.browser || k.datumModus || k.datumVanDetail || k.datumAanvullen ||
        k.datumZonderJaar || k.datumUitUrl || k.ophaalroute || !Object.hasOwn(velden,k.type)) continue;
    const reserve = {type:k.type, url:k.url};
    for (const naam of velden[k.type]) reserve[naam] = k[naam];
    if (!geldig(bron, reserve)) continue;
    const b = sleutels(o.geldig || [], bron.url);
    if (!b || b.length < 3) continue;
    const n = Math.min(a.length,b.length);
    if (a.slice(0,n).every(([link,dag],i) => link === b[i][0] && dag === b[i][1])) return reserve;
  }
  return null;
}

async function metReserve(bron, scraper, scraperVoorType) {
  try {
    return await scraper(bron);
  } catch (fout) {
    const reserve = bron.reserveLijst;
    const intern = fout.status === 500 && fout.interneServerfout && !fout.wachtTot && !fout.blokkade;
    if ((!fout.onverwachteHtml && !intern) || !geldig(bron, reserve)) throw fout;
    const alternatief = { id:bron.id, naam:bron.naam, categorie:bron.categorie, ...reserve,
      paginering:{soort:"geen"} };
    try {
      const lees = scraperVoorType(reserve.type);
      const items = reserve.type === "generieke-lijst" ? await lees(alternatief, { meldOphaalfout: true }) : await lees(alternatief);
      const links = sleutels(items, bron.url);
      if (!links?.length || links.length !== items.length) throw new Error("geen betrouwbare lijst met unieke links en datums");
      console.log("[" + bron.id + "] " + fout.message + ". Reservelijst " + reserve.type + " gebruikt (" + items.length + " berichten).");
      return items.map(item => ({...item, viaReserve: {type:reserve.type, reden:fout.message}}));
    } catch (tweede) {
      const reden = require("./ophaalfout").foutLabel(tweede);
      const mis = new Error("Reservelijst " + reserve.type + " mislukt: " + tweede.message + ". Hoofdmethode: " + fout.message);
      mis.reserveMislukt = { type: reserve.type, reden, hoofd: require("./ophaalfout").foutLabel(fout) };
      throw mis;
    }
  }
}

module.exports = { geschikt, geldig, kiesReserve, metReserve };
