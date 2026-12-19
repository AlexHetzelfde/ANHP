// basis/foto-routes.js
//
// Hoe vind je de foto bij een bericht op een lijstpagina? Dat verschilt per site: de ene zet de url gewoon in
// <img src>, de andere laadt foto's pas bij het scrollen (lazy-loading) en zet de echte url in data-srcset, in een
// <picture>-bron of in een <noscript>-tweeling, met als src een leeg plaatje.
//
// De gewone uitlezing (haalFotoUitItem in hulpmiddelen.js) blijft het STANDAARDGEDRAG en verandert niet. Dit
// bestand bevat de trappen erboven. Een trap komt pas in beeld als de gewone uitlezing bij een bron geen geldige
// foto's oplevert; "Bron toevoegen" meet dan welke route het best werkt, legt die vast in het bronbestand
// (bron.foto.route) en de dagelijkse run speelt alleen die route af. Alles is gebaseerd op signalen in de pagina,
// nergens op een sitenaam.
//
// Routes op de lijstpagina (per bericht, vanuit het itemblok):
//   srcset           een gewone srcset, maar zorgvuldig gelezen: urls mogen komma's bevatten (zoals "fp-x:0.5,fp-y:0.5"
//                    of Cloudinary's "w_400,h_300"). De oude uitlezing kapt zo'n url bij de eerste komma af.
//   lazy-attributen  data-srcset, data-src, data-original en andere data-*-attributen met een foto-url erin
//   picture-bron     <picture><source srcset of data-srcset>
//   noscript         de <img> in de <noscript>-tweeling die lazy-loading-scripts meestal meeleveren
// Routes op de berichtpagina:
//   detail-json-ld     het veld "image" van de schema.org-gegevens (Article, NewsArticle, ...)
//   detail-afbeelding  de eerste echte afbeelding in de artikeltekst

const cheerio = require("cheerio");

const ITEM_ROUTES = ["srcset", "lazy-attributen", "picture-bron", "noscript"];
const DETAIL_ROUTES = ["detail-json-ld", "detail-afbeelding"];
const ALLE_ROUTES = [...ITEM_ROUTES, ...DETAIL_ROUTES];

const VOORKEUR_BREEDTE = 800; // voor een kaart in een lijst is ongeveer deze breedte genoeg

function maakAbsoluut(url, basis) {
  if (!url || typeof url !== "string") return null;
  const schoon = url.trim();
  if (!schoon) return null;
  if (!basis) return schoon;
  try {
    return new URL(schoon, basis).toString();
  } catch {
    return schoon;
  }
}

// ---------------------------------------------------------------------------
// srcset lezen zoals de HTML-standaard het voorschrijft
// ---------------------------------------------------------------------------

/**
 * Leest een srcset als lijst kandidaten {url, breedte, dichtheid}. Volgt de HTML-standaard: een url is alles tot de
 * eerstvolgende witruimte, dus een komma ín een url hoort bij die url. Alleen een komma na witruimte (of aan het
 * eind van de url) scheidt twee kandidaten.
 */
function parseSrcset(waarde) {
  const s = String(waarde || "");
  const kandidaten = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    if (i >= s.length) break;
    const start = i;
    while (i < s.length && !/\s/.test(s[i])) i++;
    let url = s.slice(start, i);
    let descriptor = "";
    if (url.endsWith(",")) {
      url = url.replace(/,+$/, "");
    } else {
      const beginDescriptor = i;
      while (i < s.length && s[i] !== ",") i++;
      descriptor = s.slice(beginDescriptor, i).trim();
    }
    if (!url) continue;
    const breedte = descriptor.match(/(^|\s)(\d+(?:\.\d+)?)w(\s|$)/);
    const dichtheid = descriptor.match(/(^|\s)(\d+(?:\.\d+)?)x(\s|$)/);
    kandidaten.push({
      url,
      breedte: breedte ? Number(breedte[2]) : null,
      dichtheid: dichtheid ? Number(dichtheid[2]) : null,
    });
  }
  return kandidaten;
}

/** Kiest uit de kandidaten er één: de breedte die het dichtst bij een kaartfoto ligt, anders de eerste. */
function kiesSrcsetUrl(kandidaten, voorkeur = VOORKEUR_BREEDTE) {
  if (!kandidaten || kandidaten.length === 0) return null;
  const metBreedte = kandidaten.filter((k) => k.breedte);
  if (metBreedte.length > 0) {
    return [...metBreedte].sort((a, b) => Math.abs(a.breedte - voorkeur) - Math.abs(b.breedte - voorkeur))[0].url;
  }
  const metDichtheid = kandidaten.filter((k) => k.dichtheid);
  if (metDichtheid.length > 0) {
    return [...metDichtheid].sort((a, b) => Math.abs(a.dichtheid - 1.5) - Math.abs(b.dichtheid - 1.5))[0].url;
  }
  return kandidaten[0].url;
}

// ---------------------------------------------------------------------------
// Beoordelen wat een bruikbare foto-url is
// ---------------------------------------------------------------------------

const PLACEHOLDER_NAAM = /(^|[/_.-])(blank|placeholder|spacer|pixel|1x1|loader|transparent)([/_.-]|\.[a-z]{3,4}(\?|$))/i;

/** Een plaatje dat een lazy-loading-script later vervangt: een data:-url of een bekend leeg-plaatje. */
function isPlaceholderUrl(url) {
  if (typeof url !== "string") return true;
  const u = url.trim();
  if (!u) return true;
  if (/^data:/i.test(u) || /^about:/i.test(u) || /^blob:/i.test(u)) return true;
  return PLACEHOLDER_NAAM.test(u.split("?")[0]);
}

/** Structurele controle zonder netwerk: absolute http(s)-url, geen placeholder. Zegt nog niet dat de afbeelding bestaat. */
function beoordeelFotoUrl(url) {
  if (typeof url !== "string" || !url.trim()) return { geldig: false, reden: "leeg" };
  if (isPlaceholderUrl(url)) return { geldig: false, reden: "placeholder" };
  let u;
  try {
    u = new URL(url.trim());
  } catch {
    return { geldig: false, reden: "geen-url" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { geldig: false, reden: "geen-http" };
  if (/[,;]$/.test(u.pathname) || u.pathname === "/") return { geldig: false, reden: "afgekapt" };
  return { geldig: true, reden: null };
}

// ---------------------------------------------------------------------------
// Routes op het itemblok
// ---------------------------------------------------------------------------

function vindImg($, el, fotoSelector) {
  if (!el) return null;
  if (!fotoSelector && $(el).is("img")) return $(el);
  let imgEl;
  if (fotoSelector && typeof fotoSelector === "string" && fotoSelector.trim()) {
    const selector = fotoSelector.trim();
    try {
      imgEl = $(el).is(selector) ? $(el) : $(el).find(selector).first();
    } catch {
      imgEl = $(el).find("img").first();
    }
  } else {
    imgEl = $(el).find("img").first();
  }
  return imgEl && imgEl.length > 0 ? imgEl : null;
}

function uitSrcsetWaarde(waarde) {
  return kiesSrcsetUrl(parseSrcset(waarde));
}

function routeSrcset($, el, fotoSelector) {
  const img = vindImg($, el, fotoSelector);
  if (!img) return null;
  const waarde = img.attr("srcset");
  return typeof waarde === "string" && waarde.trim() ? uitSrcsetWaarde(waarde) : null;
}

function routeLazyAttributen($, el, fotoSelector) {
  const img = vindImg($, el, fotoSelector);
  if (!img) return null;
  const attributen = (img.get(0) && img.get(0).attribs) || {};
  // Eerst alle data-*srcset-attributen, dan losse data-*-attributen met een url erin.
  for (const [naam, waarde] of Object.entries(attributen)) {
    if (/^data-.*srcset$/i.test(naam) && typeof waarde === "string" && waarde.trim()) {
      const url = uitSrcsetWaarde(waarde);
      if (url && !isPlaceholderUrl(url)) return url;
    }
  }
  for (const [naam, waarde] of Object.entries(attributen)) {
    if (/^data-.*(src|original|image|img|lazy)$/i.test(naam) && !/srcset$/i.test(naam) && typeof waarde === "string") {
      const w = waarde.trim();
      if (/^(https?:)?\/\//i.test(w) || /^\//.test(w)) {
        if (!isPlaceholderUrl(w)) return w;
      }
    }
  }
  return null;
}

function routePictureBron($, el, fotoSelector) {
  const img = vindImg($, el, fotoSelector);
  const picture = img ? img.closest("picture") : $(el).find("picture").first();
  const bronnen = picture && picture.length > 0 ? picture.find("source") : $(el).find("picture source");
  if (!bronnen || bronnen.length === 0) return null;
  const alle = [];
  const zonderAvif = [];
  bronnen.each((_, s) => {
    const attribs = s.attribs || {};
    const type = String(attribs.type || "").toLowerCase();
    for (const naam of Object.keys(attribs)) {
      if (/(^|-)srcset$/i.test(naam) && attribs[naam]) {
        const kandidaten = parseSrcset(attribs[naam]);
        alle.push(...kandidaten);
        if (!type.includes("avif")) zonderAvif.push(...kandidaten);
      }
    }
  });
  const url = kiesSrcsetUrl(zonderAvif.length > 0 ? zonderAvif : alle);
  return url && !isPlaceholderUrl(url) ? url : null;
}

function routeNoscript($, el, fotoSelector) {
  const knopen = $(el).find("noscript");
  for (let i = 0; i < knopen.length; i++) {
    const knoop = knopen.eq(i);
    // Zonder scripting leest cheerio de inhoud van <noscript> als tekst; met scripting als knopen. Beide kunnen.
    const html = knoop.html() || knoop.text() || "";
    if (!/<img/i.test(html)) continue;
    const $n = cheerio.load(html);
    const img = $n("img").first();
    if (img.length === 0) continue;
    const srcset = img.attr("srcset");
    const url = (srcset && uitSrcsetWaarde(srcset)) || img.attr("src");
    if (url && !isPlaceholderUrl(url)) return url.trim();
  }
  return null;
}

const ITEM_ROUTE_FUNCTIES = {
  srcset: routeSrcset,
  "lazy-attributen": routeLazyAttributen,
  "picture-bron": routePictureBron,
  noscript: routeNoscript,
};

/** De foto van één itemblok volgens één bekende route, als absolute url, of null. */
function haalFotoViaItemRoute($, el, fotoSelector, route, baseUrl) {
  const functie = ITEM_ROUTE_FUNCTIES[route];
  if (!functie) return null;
  const url = functie($, el, fotoSelector);
  return url ? maakAbsoluut(url, baseUrl) : null;
}

/**
 * Meet voor een reeks itemblokken wat elke route oplevert. `gewoon` is de uitkomst van de gewone uitlezing voor
 * hetzelfde blok (een url of null), zodat we weten of een route echt iets toevoegt.
 *
 * Geeft per route: hoeveel blokken een structureel geldige foto kregen, en een paar voorbeelden.
 */
function meetItemRoutes($, elementen, { fotoSelector = null, baseUrl = null, gewoon = [] } = {}) {
  const totaal = elementen.length;
  const uitkomst = [];
  for (const route of ITEM_ROUTES) {
    let geldig = 0;
    let extra = 0; // blokken waar de gewone uitlezing niets (geldigs) vond maar deze route wel
    const voorbeelden = [];
    elementen.forEach((el, index) => {
      const url = haalFotoViaItemRoute($, el, fotoSelector, route, baseUrl);
      if (url && beoordeelFotoUrl(url).geldig) {
        geldig++;
        if (!(gewoon[index] && beoordeelFotoUrl(gewoon[index]).geldig)) extra++;
        if (voorbeelden.length < 3) voorbeelden.push(url);
      }
    });
    uitkomst.push({ route, geldig, extra, totaal, voorbeelden });
  }
  return uitkomst;
}

/**
 * Kiest de beste route uit een meting: die met de meeste geldige foto's, mits die minstens `drempel` van de
 * blokken dekt en iets toevoegt aan de gewone uitlezing. Bij gelijke stand wint de route die eerder in ITEM_ROUTES staat.
 */
function kiesBesteItemRoute(meting, { drempel = 0.6 } = {}) {
  let beste = null;
  for (const m of meting) {
    if (m.totaal === 0 || m.extra === 0) continue;
    if (m.geldig / m.totaal < drempel) continue;
    if (!beste || m.geldig > beste.geldig) beste = m;
  }
  return beste;
}

// ---------------------------------------------------------------------------
// Routes op de berichtpagina
// ---------------------------------------------------------------------------

function urlsUitJsonLdImage(image) {
  if (!image) return [];
  if (typeof image === "string") return [image];
  if (Array.isArray(image)) return image.flatMap(urlsUitJsonLdImage);
  if (typeof image === "object") return urlsUitJsonLdImage(image.url || image.contentUrl || null);
  return [];
}

function verzamelJsonLdKnopen(data, uit = []) {
  if (!data) return uit;
  if (Array.isArray(data)) {
    for (const d of data) verzamelJsonLdKnopen(d, uit);
    return uit;
  }
  if (typeof data === "object") {
    uit.push(data);
    if (data["@graph"]) verzamelJsonLdKnopen(data["@graph"], uit);
  }
  return uit;
}

function detailJsonLd($, baseUrl) {
  const knopen = [];
  $('script[type="application/ld+json"]').each((_, s) => {
    try {
      verzamelJsonLdKnopen(JSON.parse($(s).contents().text()), knopen);
    } catch {
      // een kapotte JSON-LD-blok slaan we over
    }
  });
  const artikelTypes = /article|posting|news|webpage|event|report/i;
  const gesorteerd = [...knopen].sort((a, b) => Number(artikelTypes.test(String(b["@type"]))) - Number(artikelTypes.test(String(a["@type"]))));
  for (const knoop of gesorteerd) {
    for (const url of urlsUitJsonLdImage(knoop.image || knoop.thumbnailUrl)) {
      const abs = maakAbsoluut(url, baseUrl);
      if (abs && beoordeelFotoUrl(abs).geldig) return abs;
    }
  }
  return null;
}

const NIET_EEN_FOTO = /logo|icon|avatar|sprite|pixel|tracking|emoji|badge|share|social|favicon/i;

function detailAfbeelding($, baseUrl, detailSelector) {
  const bereiken = [];
  if (detailSelector && typeof detailSelector === "string" && detailSelector.trim()) bereiken.push(detailSelector.trim());
  bereiken.push("article", "main", '[role="main"]', ".content", "#content");
  for (const selector of bereiken) {
    let gevonden = null;
    try {
      $(selector).find("img").each((_, img) => {
        if (gevonden) return;
        const el = $(img);
        const breedte = Number(el.attr("width"));
        const hoogte = Number(el.attr("height"));
        if ((breedte && breedte < 200) || (hoogte && hoogte < 120)) return;
        const kenmerken = `${el.attr("class") || ""} ${el.attr("alt") || ""} ${el.attr("src") || ""}`;
        if (NIET_EEN_FOTO.test(kenmerken)) return;
        const url =
          routeLazyAttributen($, img, null) ||
          routeSrcset($, img, null) ||
          (el.attr("src") && !isPlaceholderUrl(el.attr("src")) ? el.attr("src") : null);
        const abs = url ? maakAbsoluut(url, baseUrl) : null;
        if (abs && beoordeelFotoUrl(abs).geldig) gevonden = abs;
      });
    } catch {
      continue;
    }
    if (gevonden) return gevonden;
  }
  return null;
}

/** De foto van een berichtpagina volgens een detailroute, als absolute url, of null. */
function haalFotoUitHtmlViaRoute($, route, { baseUrl = null, detailSelector = null } = {}) {
  if (route === "detail-json-ld") return detailJsonLd($, baseUrl);
  if (route === "detail-afbeelding") return detailAfbeelding($, baseUrl, detailSelector);
  return null;
}

module.exports = {
  ITEM_ROUTES,
  DETAIL_ROUTES,
  ALLE_ROUTES,
  parseSrcset,
  kiesSrcsetUrl,
  isPlaceholderUrl,
  beoordeelFotoUrl,
  haalFotoViaItemRoute,
  meetItemRoutes,
  kiesBesteItemRoute,
  haalFotoUitHtmlViaRoute,
};
