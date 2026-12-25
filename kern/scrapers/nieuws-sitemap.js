// scrapers/nieuws-sitemap.js
"use strict";

const { meldGelezen } = require("../basis/leesverslag");
const PROEF = Symbol("artikelsteekproef");
const cheerio = require("cheerio");
const {
  haalOp,
  haalDatumUitTekst,
  kalenderdagAmsterdam,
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
      heeftPublicatiedatum: Boolean(datumNaarIso(tekstUitKind($, element, "publication_date"))),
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

// lastmod is een wijzigingsdatum. Een oud bericht kan vandaag opnieuw zijn opgeslagen.
function publicatieUitPagina($) {
  const meta = datumNaarIso($('meta[property="article:published_time"], meta[itemprop="datePublished"]').first().attr("content") ||
    $('time[itemprop="datePublished"], time[pubdate]').first().attr("datetime"));
  if (meta) return meta;
  for (const el of $("main div, main span, main time, article time, main p").slice(0, 60).toArray()) {
    if ($(el).closest(".prose, .entry-content, footer, aside").length) continue;
    if ($(el).children().length) continue;
    const t = $(el).text().trim().replace(/^(?:geplaatst|gepubliceerd)(?: op)?\s*:?\s*/i, "");
    if (!/^\d{1,2} [a-z]+ (?:['’]\d{2}|\d{4})$/i.test(t)) continue;
    const datum = haalDatumUitTekst(t.replace(/['’](\d{2})$/, "20$1"));
    if (datum) return datum;
  }
  return null;
}

async function verwerkArtikel(bron, item) {
  const html = await haalOp(item.url, 2, aanvraagOpties(true));
  const $ = cheerio.load(html);
  const titel = titelUitPagina($, item.sitemapTitel);
  if (!titel) {
    console.warn("[" + bron.id + "] Artikel overgeslagen: geen titel gevonden op " + item.url + ".");
    return null;
  }

  const paginaDatum = item.heeftPublicatiedatum ? null : publicatieUitPagina($);
  const gepubliceerdOp = paginaDatum && kalenderdagAmsterdam(paginaDatum) !== kalenderdagAmsterdam(item.gepubliceerdOp)
    ? paginaDatum : item.gepubliceerdOp;
  // Een afgebakende tekstkolom voorkomt dat de rubriek, kop en fotocredits
  // uit de omringende pagina als artikeltekst worden meegeleverd.
  const kolom = "main .prose";
  const detailSelector = bron.detailSelector || ($(kolom).length === 1 && $(kolom).find("p").length ? kolom : undefined);
  const inhoud = haalTekstUitHtml(html, { baseUrl: item.url, titel, detailSelector });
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
    gepubliceerdOp,
    opgehaaldOp: new Date().toISOString(),
  };
}

function kiesSitemaps(index) {
  const nieuws = index.filter(s => /(?:^|[-_/])(?:nieuws|news|articles?|posts?)(?:[-_.\/]|$)/i.test(new URL(s.url).pathname.split("/").pop()));
  const lijst = (nieuws.length ? nieuws : index).slice().sort((a,b) =>
    (Date.parse(b.lastmod) || 0) - (Date.parse(a.lastmod) || 0) ||
    b.url.localeCompare(a.url, "en", { numeric: true }));
  const actueel = lijst.filter(s => binnenSitemapVenster(s.lastmod));
  // Ook bij een stille bron controleren we één echte nieuwslijst. Een personenlijst
  // of een oude, onbekende archiefmap is daarvoor geen bewijs.
  return actueel.length ? actueel : nieuws.length ? lijst.slice(0, 1) : [];
}

async function scrapeNieuwsSitemap(bron, modus) {
  const proef = modus === PROEF;
  if (!proef) meldGelezen(bron.id, 0);
  try {
    const { hostname, origin } = new URL(bron.url);
    const index = await require("../basis/antwoord").leesLijst(
      () => haalOp(bron.url, 2, aanvraagOpties(false)),
      xml => {
        const links = parseerSitemapIndex(xml, hostname).filter(s => new URL(s.url).origin === origin);
        if (!links.length) throw new Error("Geen bruikbare sitemap-index");
        return links;
      }, "Geen bruikbare sitemap-index"
    );
    const selectie = kiesSitemaps(index);
    const rijen = new Map();
    let mislukt = false;
    let eersteFout;
    function noteerFout(stap, fout) {
      mislukt = true;
      if (!eersteFout) eersteFout = { stap, fout };
      console.error("[" + bron.id + "] " + stap + " mislukt: " + fout.message + oorzaakTekst(fout));
    }
    for (const sitemap of selectie) {
      try {
        const deel = await haalOp(sitemap.url, 2, aanvraagOpties());
        if (!/<urlset[\s>]/i.test(deel)) throw new Error("Geen XML-urlset");
        const items = parseerNieuwsSitemap(deel, hostname);
        const geldig = items.filter(b => b.gepubliceerdOp && new URL(b.url).origin === origin);
        for (const b of geldig) {
          if (!rijen.has(b.url) || b.gepubliceerdOp > rijen.get(b.url).gepubliceerdOp) rijen.set(b.url, b);
        }
        console.log("[" + bron.id + "] " + sitemap.url + ": " + geldig.length + " gedateerde nieuwslinks.");
      } catch (fout) {
        noteerFout("Nieuwssitemap", fout);
      }
    }
    const kandidaten = [...rijen.values()].filter(b => proef || binnenLeeftijdsgrens(b.gepubliceerdOp, 1))
      .sort(sorteerNieuwsteEerst).slice(0, proef ? 5 : MAX_ARTIKELEN_PER_RUN);
    const berichten = [];
    for (const item of kandidaten) {
      try {
        const bericht = await verwerkArtikel(bron, item);
        if (!bericht) throw new Error("Geen titel of bruikbare tekst voor " + item.url);
        if (proef || binnenLeeftijdsgrens(bericht.gepubliceerdOp, 1)) berichten.push(bericht);
      } catch (fout) {
        noteerFout("Artikelpagina", fout);
      }
    }
    if (proef && eersteFout) {
      const { stap, fout } = eersteFout;
      const label = require("../basis/ophaalfout").foutLabel(fout);
      const e = new Error("Onvolledige sitemapsteekproef (" + stap + ", " + label + ")", { cause: fout.cause });
      e.status = fout.status;
      e.fase = stap === "Artikelpagina" ? "artikel" : "deelsitemap";
      throw e;
    }
    if (!proef && !mislukt) meldGelezen(bron.id, rijen.size);
    console.log("[" + bron.id + "] " + rijen.size + " gelezen, " + berichten.length + (proef ? " voorbeelden." : " binnen het nieuwsvenster."));
    return berichten;
  } catch (fout) {
    if (proef) throw fout;
    console.error("[" + bron.id + "] Sitemap-index mislukt: " + fout.message + oorzaakTekst(fout));
    return [];
  }
}

module.exports = {
  PROEF, kiesSitemaps, publicatieUitPagina,
  scrapeNieuwsSitemap, parseerSitemapIndex, parseerNieuwsSitemap, isNieuwsArtikelUrl, binnenSitemapVenster,
};
