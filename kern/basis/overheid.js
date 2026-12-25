// Dezelfde CQL-zoekvraag via de officiële hergebruikdienst van Overheid.nl.
// Publieke links blijven de sleutel voor deduplicatie en camerareeksen.
const cheerio = require("cheerio");
const zoek = "https://zoek.officielebekendmakingen.nl";
const repository = "https://repository.overheid.nl";
const documenten = new Map();
const publicatiedagen = new Map();

function zoekvraag(url) {
  if (typeof url !== "string" || !url.startsWith(zoek + "/rss?")) return null;
  try {
    const u = new URL(url);
    const q = u.searchParams.get("q");
    if (u.searchParams.size !== 1 || !q || /\bsortby\b/i.test(q)) return null;
    return /\bc\.product-area\s*==\s*"officielepublicaties"/i.test(q) ? q : null;
  } catch { return null; }
}

function geldig(link, doc) {
  const match = /^([a-z]+)-(\d{4})-(\d+)\.html$/.exec(link.slice(zoek.length + 1));
  if (!link.startsWith(zoek + "/") || !match || typeof doc !== "string") return false;
  const [bestand, reeks, jaar] = match;
  const pad = repository + "/frbr/officielepublicaties/" + reeks + "/" + jaar + "/" + bestand.slice(0,-5) + "/";
  return doc.startsWith(pad) && /^\d+$/.test(doc.slice(pad.length).split("/")[0]) &&
    doc === pad + doc.slice(pad.length).split("/")[0] + "/html/" + bestand;
}

function onthoud(link, doc) {
  if (typeof link === "string" && geldig(link, doc)) documenten.set(link, doc);
}

function documentUrl(link) {
  return documenten.get(link);
}

function publicatietijd(dag) {
  const d = new Date(dag + "T00:00:00Z");
  if (!/^\d{4}-\d\d-\d\d$/.test(dag) || !Number.isFinite(+d) || d.toISOString().slice(0,10) !== dag) throw Error("ongeldige publicatiedag");
  const uren = Number(new Intl.DateTimeFormat("nl-NL", {timeZone:"Europe/Amsterdam",hour:"2-digit",hourCycle:"h23"}).format(d));
  return new Date(+d - uren * 3600000).toUTCString();
}

function alsRss(xml) {
  const $ = cheerio.load(xml, {xml:true});
  const records = $("sru\\:record");
  const aantal = $("sru\\:numberOfRecords").first().text().trim();
  if (!/^\d+$/.test(aantal) || !records.length || records.length !== Math.min(150, Number(aantal)) ||
      !/<\/(?:\w+:)?searchRetrieveResponse>\s*$/.test(xml)) throw Error("lege of onvolledige SRU-respons");
  const rss = cheerio.load('<rss version="2.0"><channel><title>Officiële publicaties</title></channel></rss>', {xml:true});
  const gevonden = new Map();
  records.each((_, el) => {
    const veld = naam => $(el).find(naam.replace(":", "\\:")).first().text().trim();
    const id = veld("dcterms:identifier");
    const link = veld("gzd:preferredUrl");
    const titel = veld("dcterms:title");
    const doc = veld('[manifestation="html"]');
    if (!titel || link !== zoek + "/" + id + ".html" || gevonden.has(link) || !geldig(link,doc)) throw Error("afwijkende publicatie of documentlink");
    const dag = veld("dcterms:available");
    gevonden.set(link, {doc, dag});
    const item = rss("<item/>");
    const velden = {title:id, description:titel, link, pubDate:publicatietijd(dag)};
    for (const [naam, waarde] of Object.entries(velden)) item.append(rss("<" + naam + "/>").text(waarde));
    rss("channel").append(item);
  });
  for (const [link, {doc, dag}] of gevonden) {
    onthoud(link, doc);
    publicatiedagen.set(link, dag);
  }
  console.log("[overheid] SRU gelezen, officiële documenten gekoppeld:", gevonden.size);
  return rss.xml();
}

async function lees(url, ophalen) {
  const q = zoekvraag(url);
  const doc = documentUrl(url);
  if (q || doc) {
    try {
      if (doc) {
        const html = await ophalen(doc);
        const $ = cheerio.load(html);
        const id = $('meta[name="DC.identifier"],meta[property="DC.identifier"]').attr("content");
        if (!id || url !== zoek + "/" + id + ".html" || !$("#broodtekst .officiele-publicatie p").length) throw Error("documentidentiteit of tekst ontbreekt");
        console.log("[overheid] Document gelezen via repository", id);
        return html;
      }
      const params = new URLSearchParams({query:q + " sortBy dt.available/sort.descending", maximumRecords:150});
      return alsRss(await ophalen(repository + "/sru?" + params));
    } catch (e) {
      console.warn("[overheid]", doc ? "Document" : "SRU", "mislukt, oorspronkelijke URL geprobeerd:", e.status || e.code || e.name || "onbekende fout");
    }
  }
  return ophalen(url);
}

function bevestigdeDag(link, dag) {
  return Boolean(dag && publicatiedagen.get(link) === dag);
}

module.exports = { bevestigdeDag, zoekvraag, lees, alsRss, documentUrl, onthoud };
