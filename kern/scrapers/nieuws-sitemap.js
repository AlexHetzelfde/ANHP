// scrapers/nieuws-sitemap.js
"use strict";

const cheerio = require("cheerio");
const {
  haalOp,
  binnenLeeftijdsgrens,
  haalTekstUitHtml,
  oorzaakTekst,
} = require("../basis/hulpmiddelen");

const ACCEPT = "application/xml,text/xml,application/rss+xml,text/html;q=0.9,*/*;q=0.8";
const SITEMAP_MAX_LEEFTIJD_DAGEN = 2;
const MAX_ARTIKELEN_PER_RUN = 40;

function aanvraagOpties(stil = true) {
  return {
    stil,
    timeoutMs: 20_000,
    headers: {
      Accept: ACCEPT,
      "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
    },
  };
}

function kindNaam(node) {
  return String((node && (node.name || node.tagName)) || "").toLowerCase();
}

function tekstUitKind($, element, lokaal) {
  const kind = (element && element.children || []).find((child) => {
    const naam = kindNaam(child);
    return naam === lokaal || naam.endsWith(":" + lokaal);
  });
  return kind ? $(kind).text().trim() : "";
}

function datumNaarIso(waarde) {
  if (!waarde) return null;
  const datum = new Date(String(waarde).trim());
  return Number.isNaN(datum.getTime()) ? null : datum.toISOString();
}

function zelfdeHost(url, hostname) {
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol) && parsed.hostname.toLowerCase() === hostname.toLowerCase();
  } catch {
    return false;
  }
}

function parseerSitemapIndex(xml, hostname) {
  const $ = cheerio.load(xml, { xmlMode: true });
  const sitemaps = [];

  $("sitemap").each((_, element) => {
    const locatie = tekstUitKind($, element, "loc");
    if (!locatie || !zelfdeHost(locatie, hostname)) return;
    sitemaps.push({
      url: locatie,
      lastmod: datumNaarIso(tekstUitKind($, element, "lastmod")),
    });
  });

  return sitemaps;
}

function parseerNieuwsSitemap(xml, hostname) {
  const $ = cheerio.load(xml, { xmlMode: true });
  const artikelen = [];

  $("url").each((_, element) => {
    const locatie = tekstUitKind($, element, "loc");
    if (!locatie || !isNieuwsArtikelUrl(locatie, hostname)) return;

    const publicatiedatum =
      datumNaarIso(tekstUitKind($, element, "publication_date")) ||
      datumNaarIso(tekstUitKind($, element, "lastmod"));

    artikelen.push({
      url: new URL(locatie).toString(),
      gepubliceerdOp: publicatiedatum,
      sitemapTitel: tekstUitKind($, element, "title") || null,
    });
  });

  return artikelen;
}

function isNieuwsArtikelUrl(url, hostname) {
  if (!zelfdeHost(url, hostname)) return false;
  try {
    const pad = new URL(url).pathname.replace(/\/+$/, "");
    return /^\/nieuws\/[^/]+(?:\/.*)?$/i.test(pad);
  } catch {
    return false;
  }
}

function binnenSitemapVenster(lastmod, nu = Date.now()) {
  if (!lastmod) return true;
  const tijd = new Date(lastmod).getTime();
  if (Number.isNaN(tijd)) return true;
  const leeftijd = (nu - tijd) / 86_400_000;
  return leeftijd >= -1 && leeftijd <= SITEMAP_MAX_LEEFTIJD_DAGEN;
}

function sorteerNieuwsteEerst(a, b) {
  return (Date.parse(b.gepubliceerdOp || "") || 0) - (Date.parse(a.gepubliceerdOp || "") || 0);
}

function titelUitPagina($, fallback) {
  const kop = $("main h1, main h2, article h1, article h2, h1, h2").first().text().trim();
  if (kop) return kop;
  const og = $('meta[property="og:title"]').attr("content");
  if (og) return og.trim();
  return fallback || "";
}

function maakAbsoluut(url, basis) {
  if (!url) return null;
  try {
    return new URL(url, basis).toString();
  } catch {
    return null;
  }
}

async function verwerkArtikel(bron, item) {
  const html = await haalOp(item.url, 2, aanvraagOpties(true));
  const $ = cheerio.load(html);
  const titel = titelUitPagina($, item.sitemapTitel);
  if (!titel) {
    console.warn("[" + bron.id + "] Artikel overgeslagen: geen titel gevonden op " + item.url + ".");
    return null;
  }

  const inhoud = haalTekstUitHtml(html, { baseUrl: item.url, titel });
  const tekst = inhoud && typeof inhoud.tekst === "string" ? inhoud.tekst.trim() : "";
  if (tekst.length < 100) {
    console.warn("[" + bron.id + "] Artikel overgeslagen: minder dan 100 tekens bruikbare tekst op " + item.url + ".");
    return null;
  }

  const fotoMeta = $('meta[property="og:image"]').attr("content") || $('meta[name="twitter:image"]').attr("content");
  const foto = maakAbsoluut((inhoud && inhoud.foto) || fotoMeta, item.url);

  return {
    bronId: bron.id,
    bronNaam: bron.naam,
    categorie: bron.categorie,
    titel,
    url: item.url,
    // De volledige tekst staat in samenvatting; geenTekstOphalen voorkomt een tweede detailverzoek.
    samenvatting: tekst.slice(0, 6000),
    tekstBron: "artikel",
    ...(foto ? { foto } : {}),
    gepubliceerdOp: item.gepubliceerdOp,
    opgehaaldOp: new Date().toISOString(),
  };
}

async function scrapeNieuwsSitemap(bron) {
  try {
    const basis = new URL(bron.url);
    const hostname = basis.hostname;
    const indexXml = await haalOp(bron.url, 2, aanvraagOpties(false));
    const alleSitemaps = parseerSitemapIndex(indexXml, hostname);
    const actueleSitemaps = alleSitemaps
      .filter((sitemap) => binnenSitemapVenster(sitemap.lastmod))
      .sort((a, b) => (Date.parse(b.lastmod || "") || 0) - (Date.parse(a.lastmod || "") || 0));

    console.log("[" + bron.id + "] Sitemap-index gelezen: " + alleSitemaps.length + " nieuwssitemap(s), " + actueleSitemaps.length + " recent gewijzigd (maximaal " + SITEMAP_MAX_LEEFTIJD_DAGEN + " dagen).");
    if (actueleSitemaps.length === 0) {
      console.log("[" + bron.id + "] Geen recent gewijzigde nieuwssitemap; geen oude artikelen opgehaald.");
      return [];
    }

    const kandidaten = [];
    for (const sitemap of actueleSitemaps) {
      try {
        const xml = await haalOp(sitemap.url, 2, aanvraagOpties(true));
        const items = parseerNieuwsSitemap(xml, hostname);
        const recent = items.filter((item) => item.gepubliceerdOp && binnenLeeftijdsgrens(item.gepubliceerdOp, 1));
        kandidaten.push(...recent);
        console.log("[" + bron.id + "] " + sitemap.url + ": " + items.length + " artikel-URL('s), " + recent.length + " binnen het nieuwsvenster.");
      } catch (fout) {
        console.warn("[" + bron.id + "] Nieuwssitemap " + sitemap.url + " kon niet worden gelezen: " + fout.message + oorzaakTekst(fout));
      }
    }

    const uniek = [...new Map(kandidaten.map((item) => [item.url, item])).values()]
      .sort(sorteerNieuwsteEerst)
      .slice(0, MAX_ARTIKELEN_PER_RUN);

    const berichten = [];
    for (const item of uniek) {
      try {
        const bericht = await verwerkArtikel(bron, item);
        if (bericht) berichten.push(bericht);
      } catch (fout) {
        console.warn("[" + bron.id + "] Artikelpagina kon niet worden gelezen (" + item.url + "): " + fout.message + oorzaakTekst(fout));
      }
    }

    console.log("[" + bron.id + "] " + berichten.length + " artikel(en) met bruikbare tekst opgehaald.");
    return berichten;
  } catch (fout) {
    console.error("[" + bron.id + "] Nieuws-sitemap-scraper mislukt: " + fout.message + oorzaakTekst(fout));
    return [];
  }
}

module.exports = {
  scrapeNieuwsSitemap,
  parseerSitemapIndex,
  parseerNieuwsSitemap,
  isNieuwsArtikelUrl,
  binnenSitemapVenster,
};
