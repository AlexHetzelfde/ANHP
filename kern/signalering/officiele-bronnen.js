"use strict";

// Bijzondere landelijke bronnen. Deze module wordt alleen vanuit de regionale run aangeroepen.
// Rechtspraak wordt apart opgeslagen; lokaal relevante uitspraken van Rechtbank Noord-Holland
// en Raad van State worden daarnaast als ruwe nieuwsberichten aan de normale verwerking gegeven.
// Tweede Kamer-berichten behouden hun bestaande recordroute.

const cheerio = require("cheerio");
const gemeentenModule = require("../basis/gemeenten");

const RECHTSPRAAK_ZOEK = "https://data.rechtspraak.nl/uitspraken/zoeken";
const RECHTSPRAAK_CONTENT = "https://data.rechtspraak.nl/uitspraken/content";
const TK_API = "https://gegevensmagazijn.tweedekamer.nl/OData/v5";
const VERZOEK_TIMEOUT_MS = 20000;
const RECHTSPRAAK_TERMIJN_DAGEN = 60;
const KAMER_TERMIJN_DAGEN = 90;
const RECHTSPRAAK_MAX_PER_RUN = 24;
const KAMER_MAX_PER_RUN = 12;
const RECHTSPRAAK_INDEX_MAX = 1000;
const KAMER_INDEX_MAX = 250;
const KAMER_MAX_PAGINAS = 4;
const MAX_TEKST = 18000;
const MAX_RECHTSPRAAK_NIEUWSTEKST = 150_000;
const MAX_PDF_BYTES = 12 * 1024 * 1024;
const BEWAAR_RECHT = 1200;
const BEWAAR_VERWERKT = 12000;

const RECHTSPRAAK_INSTANTIES = [
  { uri: "http://standaarden.overheid.nl/owms/terms/Rechtbank_Noord-Holland", naam: "Rechtbank Noord-Holland", bronId: "rechtspraak-noord-holland" },
  { uri: "http://standaarden.overheid.nl/owms/terms/Rechtbank_Amsterdam", naam: "Rechtbank Amsterdam" },
  { uri: "http://standaarden.overheid.nl/owms/terms/Raad_van_State", naam: "Raad van State", bronId: "raad-van-state" },
  { uri: "http://standaarden.overheid.nl/owms/terms/Gerechtshof_Amsterdam", naam: "Gerechtshof Amsterdam" },
];

const KAMER_SOORTEN = [
  "Brief regering",
  "Aanbiedingsbrief",
  "Schriftelijke vragen",
  "Antwoord schriftelijke vragen",
  "Antwoord schriftelijke vragen (nader)",
  "Brief derden (organisatie)",
  "Brief derden (particulieren)",
];

const slaap = (ms) => new Promise((klaar) => setTimeout(klaar, ms));

function normaliseer(tekst) {
  return String(tekst || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();
}

function tekstZonderNegeer(tekst) {
  let bron = normaliseer(tekst);
  for (const term of gemeentenModule.menuNegeer()) bron = bron.replaceAll(normaliseer(term), " ");
  return bron;
}

function termSleutel(tekst) {
  return " " + normaliseer(tekst).replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
}

function bevatTerm(tekst, term) {
  const bron = termSleutel(tekstZonderNegeer(tekst));
  const zoek = termSleutel(term);
  return zoek.trim().length > 0 && bron.includes(zoek);
}

function vindProvinciePlaatsen(tekst, gemeenten = gemeentenModule.gemeentenMenu()) {
  const config = gemeentenModule.leesConfig("noord-holland-plaatsen.json") || {};
  const uitConfig = Array.isArray(config.plaatsen) ? config.plaatsen : [];
  const uitGemeenten = gemeenten.flatMap((g) => [g.naam, ...(Array.isArray(g.plaatsen) ? g.plaatsen : [])]);
  const plaatsnamen = [...new Set([...uitConfig, ...uitGemeenten].filter((x) => typeof x === "string" && x.trim()))];
  const bron = termSleutel(tekstZonderNegeer(tekst));
  const contextNodig = config.contextNodig && typeof config.contextNodig === "object" ? config.contextNodig : {};
  return plaatsnamen.filter((plaats) => {
    const voorwaarden = contextNodig[plaats];
    const zoek = termSleutel(plaats);
    if (Array.isArray(voorwaarden) && voorwaarden.length) {
      return voorwaarden.some((voorwaarde) => bron.includes(termSleutel(voorwaarde) + zoek.trim() + " "));
    }
    return bron.includes(zoek);
  });
}

function vindANHPGemeenten(tekst, gemeenten = []) {
  const gevonden = [];
  for (const gemeente of gemeenten) {
    if (!gemeente || !gemeente.id) continue;
    const termen = [gemeente.naam, ...(Array.isArray(gemeente.plaatsen) ? gemeente.plaatsen : [])].filter(Boolean);
    if (termen.some((term) => bevatTerm(tekst, term))) gevonden.push(String(gemeente.id));
  }
  return [...new Set(gevonden)];
}

function isoDatum(waarde, fallback = null) {
  const tekst = String(waarde || "").trim();
  if (!tekst) return fallback;
  if (/^\d{4}-\d{2}-\d{2}/.test(tekst)) {
    const datum = new Date(tekst);
    return Number.isNaN(datum.getTime()) ? fallback : datum.toISOString();
  }
  const m = tekst.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (m) {
    const datum = new Date(m[3] + "-" + m[2] + "-" + m[1] + "T12:00:00Z");
    return Number.isNaN(datum.getTime()) ? fallback : datum.toISOString();
  }
  const datum = new Date(tekst);
  return Number.isNaN(datum.getTime()) ? fallback : datum.toISOString();
}

function xmlElementen($, namen) {
  const gezocht = new Set(namen.map((naam) => naam.toLowerCase()));
  const uit = [];
  $.root().find("*").each((_, el) => {
    const naam = String(el.tagName || el.name || "").split(":").pop().toLowerCase();
    if (!gezocht.has(naam)) return;
    const tekst = $(el).text().replace(/\s+/g, " ").trim();
    if (tekst) uit.push(tekst);
  });
  return uit;
}

function eersteNietLeeg(lijst, fallback = "") {
  return lijst.find((x) => String(x || "").trim()) || fallback;
}

function parseIndexFeed(xml, instantie = "", meting) {
  const $ = cheerio.load(String(xml || ""), { xmlMode: true });
  const uit = [];
  if (meting && !$.root().children().first().is("feed")) {
    throw new Error("Geen herkenbare Atom-lijst in de Rechtspraak-API.");
  }
  $("entry").each((_, entry) => {
    const node = $(entry);
    const id = node.children("id").first().text().trim() || node.find("id").first().text().trim();
    const inhoud = node.text();
    const ecliMatch = (id + " " + inhoud).match(/ECLI:NL:[A-Z0-9]+:\d{4}:\d+/i);
    if (!ecliMatch) return;
    uit.push({
      ecli: ecliMatch[0].toUpperCase(),
      titel: node.children("title").first().text().trim() || node.find("title").first().text().trim(),
      samenvatting: node.children("summary").first().text().trim() || node.find("summary").first().text().trim(),
      gewijzigdOp: isoDatum(node.children("updated").first().text(), null),
      instantie,
    });
  });
  if (meting) {
    // Een ontbrekende ECLI mag andere uitspraken niet uit de verwerking halen.
    const zonderNummer = $("entry").length - uit.length;
    if (zonderNummer && !uit.length) throw new Error("Opbouw van de Rechtspraak-lijst veranderd, uitspraak zonder herkenbaar nummer.");
    if (zonderNummer) meting.zonderNummer = zonderNummer;
    meting.rijen = uit.length;
  }
  return uit;
}

function rechtDatums(datumUitspraak, publicatie) {
  // Bij een onmogelijke volgorde weten we de publicatiedag niet zeker.
  if (publicatie && datumUitspraak && publicatie.slice(0, 10) < datumUitspraak.slice(0, 10)) {
    return { datumUitspraak, datumPublicatie: null, afwijkendeUitgifte: publicatie };
  }
  return { datumUitspraak, datumPublicatie: publicatie };
}

function parseUitspraak(xml, basis = {}) {
  const $ = cheerio.load(String(xml || ""), { xmlMode: true });
  const titels = xmlElementen($, ["title"]);
  const makers = xmlElementen($, ["creator", "author"]);
  const samenvattingen = xmlElementen($, ["abstract", "samenvatting", "inhoudsindicatie", "description"]);
  // De RDF-volgorde mag niet bepalen of een datum de uitspraak of de publicatie is.
  const dag = namen => xmlElementen($, namen).map(v => isoDatum(v)).find(Boolean) || null;
  const uitgesproken = dag(["datumuitspraak"]) || dag(["date"]);
  const uitgegeven = dag(["issued"]);
  const gepubliceerd = dag(["datumpublicatie", "dateavailable", "published"]);
  const titelDag = uitspraakUitTitel(eersteNietLeeg(titels, basis.titel || ""));
  // Oudere documenten leveren uitsluitend issued, zonder aparte metadata.
  const apart = uitgesproken || titelDag || gepubliceerd || $("rdf\\:RDF").length;
  const alles = $.root().text().replace(/\s+/g, " ").trim();
  return {
    ecli: basis.ecli || ((alles.match(/ECLI:NL:[A-Z0-9]+:\d{4}:\d+/i) || [])[0] || ""),
    titel: eersteNietLeeg(titels, basis.titel || ""),
    instantie: eersteNietLeeg(makers, basis.instantie || ""),
    samenvatting: eersteNietLeeg(samenvattingen, basis.samenvatting || ""),
    ...rechtDatums(uitgesproken || titelDag || (!apart ? uitgegeven : null), gepubliceerd || (apart ? uitgegeven : null)),
    tekst: alles,
  };
}

function isRaadVanState(uitspraak) {
  return /^ECLI:NL:RVS:/i.test(String(uitspraak && uitspraak.ecli || "")) ||
    /raad[ _]van[ _]state/i.test(String(uitspraak && uitspraak.instantie || ""));
}

function maakNieuwsRecord({ url, titel, tekst, gepubliceerdOp, documentDatum, publicatieDatum, bronId, bronNaam, gemeenten, ecli, soort, rubriek = "PRV" }, nu) {
  const wire = require("../ai/wire");
  const profiel = { rubriek, herkomst: "officieel", prio: 3, herschrijf: false };
  const invoer = {
    url,
    titel,
    gepubliceerdOp: isoDatum(gepubliceerdOp, nu.toISOString()),
    bronId,
    bronNaam,
    geenAi: true,
    vasteRubriek: rubriek,
    ...(!documentDatum && !publicatieDatum ? { datumBron: "eerste-gezien" } : {}),
    publicatie: { methode: publicatieDatum ? "kamer-publicatie" : "documentdatum", documentDatum,
      precisie: publicatieDatum && !publicatieDatum.includes("T00:00:00") ? "minuut" : "dag" },
  };
  const record = wire.maakBerichtRecord(invoer, profiel, 1, String(tekst || titel), nu);
  record.tekst = String(tekst || "").replace(/\s+/g, " ").trim().slice(0, 1600);
  record.gemeenten = [...new Set(gemeenten || [])];
  if (ecli) record.ecli = ecli;
  if (soort) record.documentSoort = soort;
  return record;
}

function maakUitspraakNieuwsBericht({ url, titel, tekst, gepubliceerdOp, bronId, bronNaam, gemeenten, ecli }, nu) {
  const inhoud = String(tekst || titel || "").replace(/\s+/g, " ").trim().slice(0, MAX_RECHTSPRAAK_NIEUWSTEKST);
  return {
    url,
    titel,
    samenvatting: inhoud,
    gepubliceerdOp: isoDatum(gepubliceerdOp, nu.toISOString()),
    bronId,
    bronNaam,
    geenAi: true,
    vasteRubriek: "REC",
    publicatie: { precisie: "dag", methode: "rechtspraak", origineel: gepubliceerdOp.slice(0, 10), tijdzone: null },
    gemeenten: [...new Set(gemeenten || [])],
    ecli,
    documentSoort: "Uitspraak",
  };
}

function rechtspraakUrl(ecli) {
  return "https://uitspraken.rechtspraak.nl/details?id=" + encodeURIComponent(ecli);
}

function uitspraakUitTitel(titel) {
  const match = String(titel || "").match(/^ECLI:[^,]+,\s*(\d{2})-(\d{2})-(\d{4})\s*\//i);
  if (!match) return null;
  const dag = match[3] + "-" + match[2] + "-" + match[1];
  const tijd = isoDatum(dag);
  return tijd?.startsWith(dag) ? tijd : null;
}

// Herstel het oude formaat uitsluitend bij twee onafhankelijke bevestigingen.
// Laat de verwerkingssleutels staan, zodat er geen nieuw nieuwsbericht ontstaat.
function herstelRechtItem(item) {
  if (item.afwijkendeUitgifte || !item.datumUitspraak || !item.titel?.startsWith(item.ecli + " ")) return item;
  const m = String(item.samenvatting || "").match(/^ECLI:\S+ text\/xml public (?<wijziging>\S+) (\d{4}-\d\d-\d\d) Raad voor de Rechtspraak nl .+? (\d{4}-\d\d-\d\d)\b/);
  const titelDag = uitspraakUitTitel(item.titel);
  if (!m || !item.samenvatting.startsWith(item.ecli + " ") || !titelDag ||
      isoDatum(m[2]) !== item.datumUitspraak || isoDatum(m[3]) !== titelDag) return item;
  if (item.datumPublicatie) {
    // De vroegere terugval op het wijzigingsmoment is alleen herkenbaar
    // wanneer die klok exact overeenkomt met de bewaarde XML-metadata.
    const tijd = require("../basis/publicatietijd").leesTijd(m.groups.wijziging, null, "wijziging");
    if (tijd.gepubliceerdOp !== item.datumPublicatie) return item;
  }
  return { ...item, ...rechtDatums(titelDag, item.datumUitspraak) };
}

function maakRechtItem(uitspraak, plaatsen, gemeenten) {
  return {
    id: uitspraak.ecli,
    ecli: uitspraak.ecli,
    titel: uitspraak.titel || uitspraak.ecli,
    instantie: uitspraak.instantie || (isRaadVanState(uitspraak) ? "Raad van State" : "Rechtspraak"),
    datumUitspraak: uitspraak.datumUitspraak || null,
    datumPublicatie: uitspraak.datumPublicatie || null,
    ...(uitspraak.afwijkendeUitgifte ? { afwijkendeUitgifte: uitspraak.afwijkendeUitgifte } : {}),
    samenvatting: String(uitspraak.samenvatting || "").slice(0, 1400),
    url: rechtspraakUrl(uitspraak.ecli),
    plaatsen: [...new Set(plaatsen || [])],
    gemeenten: [...new Set(gemeenten || [])],
    raadVanState: isRaadVanState(uitspraak),
  };
}

function bouwKamerQuery(vanaf, top = KAMER_INDEX_MAX, skip = 0) {
  const soorten = KAMER_SOORTEN.map((soort) => "Soort eq '" + soort.replace(/'/g, "''") + "'").join(" or ");
  const filter = "Verwijderd eq false and Kamer eq 'Tweede Kamer' and ApiGewijzigdOp ge " + vanaf + " and (" + soorten + ")";
  const params = new URLSearchParams();
  params.set("$filter", filter);
  params.set("$orderby", "ApiGewijzigdOp desc");
  params.set("$top", String(top));
  if (Number(skip) > 0) params.set("$skip", String(Number(skip)));
  params.set("$select", "Id,Soort,Titel,Onderwerp,Datum,Nummer,ApiGewijzigdOp,ContentType,Kamer,Verwijderd");
  // Publicaties zijn soms PDF, HTML of XML. De ruwe Document-resource is niet altijd een PDF.
  params.set("$expand", "HuidigeDocumentVersie($expand=DocumentPublicatie)");
  return TK_API + "/Document?" + params.toString();
}

function publicatiesVanKamerDocument(doc) {
  const versie = doc && doc.HuidigeDocumentVersie;
  const ruwe = versie && versie.DocumentPublicatie;
  const lijst = Array.isArray(ruwe) ? ruwe : ruwe && Array.isArray(ruwe.value) ? ruwe.value : [];
  const volgorde = { pdf: 0, html: 1, xml: 2 };
  return lijst
    .filter((item) => item && item.Id && !item.Verwijderd && Object.hasOwn(volgorde, String(item.DocumentType || "").toLowerCase()))
    .map((item) => ({
      id: String(item.Id),
      documentType: String(item.DocumentType || ""),
      contentType: String(item.ContentType || "").toLowerCase(),
      bestandsnaam: String(item.FileName || ""),
      url: String(item.Url || "").trim(),
      publicatieDatum: isoDatum(item.PublicatieDatum, null),
    }))
    .sort((a, b) => volgorde[a.documentType.toLowerCase()] - volgorde[b.documentType.toLowerCase()]);
}

function parseKamerDocument(doc) {
  if (!doc || !doc.Id || !doc.Soort) return null;
  const publicaties = publicatiesVanKamerDocument(doc);
  const publicatieDatum = publicaties.map(p => p.publicatieDatum).filter(Boolean).sort()[0] || null;
  return {
    id: String(doc.Id),
    soort: String(doc.Soort),
    titel: String(doc.Titel || doc.Onderwerp || doc.DocumentNummer || doc.Soort).trim(),
    onderwerp: String(doc.Onderwerp || "").trim(),
    documentNummer: String(doc.Nummer || doc.DocumentNummer || "").trim(),
    documentDatum: isoDatum(doc.Datum),
    publicatieDatum,
    datum: publicatieDatum || isoDatum(doc.Datum),
    gewijzigdOp: isoDatum(doc.ApiGewijzigdOp, null),
    contentType: String((publicaties[0] && publicaties[0].contentType) || doc.ContentType || "").toLowerCase(),
    publicaties,
  };
}

function kamerResourceUrl(document, publicatie = null) {
  const id = typeof document === "string" ? document : document && document.id;
  if (publicatie && publicatie.id) {
    return TK_API + "/DocumentPublicatie/" + encodeURIComponent(publicatie.id) + "/resource";
  }
  return TK_API + "/Document/" + encodeURIComponent(id) + "/resource";
}

function initialiseerStaat(staat, nu = new Date()) {
  const basis = staat && typeof staat === "object" ? staat : {};
  const opgeslagenStart = basis.startVanaf && Number.isFinite(Date.parse(basis.startVanaf))
    ? new Date(basis.startVanaf).toISOString()
    : null;
  return {
    // De allereerste regionale run is het nulpunt: geen historische startvulling.
    startVanaf: opgeslagenStart || nu.toISOString(),
    rechtspraakVerwerkt: basis.rechtspraakVerwerkt && typeof basis.rechtspraakVerwerkt === "object" ? { ...basis.rechtspraakVerwerkt } : {},
    // Aparte markering: oudere Rechtspraak-items kunnen al in het juridische overzicht staan
    // maar nog niet via de nieuwe API-route aan de Nieuwsdienst zijn aangeboden.
    rechtspraakNieuwsVerwerkt: basis.rechtspraakNieuwsVerwerkt && typeof basis.rechtspraakNieuwsVerwerkt === "object" ? { ...basis.rechtspraakNieuwsVerwerkt } : {},
    kamerVerwerkt: basis.kamerVerwerkt && typeof basis.kamerVerwerkt === "object" ? { ...basis.kamerVerwerkt } : {},
  };
}

function vanafVoorZoekvenster(startVanaf, nu, dagen) {
  const grensVenster = nu.getTime() - dagen * 86400000;
  const grensStart = Date.parse(startVanaf);
  return new Date(Math.max(grensVenster, Number.isFinite(grensStart) ? grensStart : nu.getTime())).toISOString();
}

function valtNaStart(datum, startVanaf) {
  const tijd = Date.parse(String(datum || ""));
  const start = Date.parse(String(startVanaf || ""));
  return Number.isFinite(tijd) && Number.isFinite(start) && tijd >= start;
}

// De API-publicatiedatum van uitspraken en Kamerstukken heeft soms alleen dagprecisie.
// De wijzigingsdatum wordt hierboven wél exact na het startmoment gefilterd. Vergelijk daarom
// de publicatiedag met de startdag: nieuwe publicaties op dezelfde kalenderdag blijven mogelijk,
// maar oudere dossiers die later opnieuw zijn bijgewerkt vallen af.
function valtPublicatieDagNaStart(datum, startVanaf) {
  const dag = datum && kalenderdagAmsterdam(datum);
  const startDag = startVanaf && kalenderdagAmsterdam(startVanaf);
  return /^\d{4}-\d{2}-\d{2}$/.test(dag) && /^\d{4}-\d{2}-\d{2}$/.test(startDag) && dag >= startDag;
}

function kalenderdagAmsterdam(datum) {
  const d = datum instanceof Date ? datum : new Date(datum);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
}

// De Nieuwsdienst neemt alleen echte publicatiedatums (of, als die ontbreken,
// de datum van de uitspraak) van vandaag en gisteren mee. Een API-wijzigingsdatum
// mag een ouder dossier nooit opnieuw als actueel nieuws laten verschijnen.
function binnenRechtspraakNieuwsvenster(datum, nu = new Date()) {
  const dag = kalenderdagAmsterdam(datum);
  const vandaag = kalenderdagAmsterdam(nu);
  if (!dag || !vandaag) return false;
  const verschil = (Date.parse(vandaag + "T00:00:00Z") - Date.parse(dag + "T00:00:00Z")) / 86400000;
  return Number.isInteger(verschil) && verschil >= 0 && verschil <= 1;
}

function beperkStaat(staat) {
  const beperk = (object) => Object.fromEntries(Object.entries(object || {}).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, BEWAAR_VERWERKT));
  return {
    startVanaf: staat.startVanaf,
    rechtspraakVerwerkt: beperk(staat.rechtspraakVerwerkt),
    rechtspraakNieuwsVerwerkt: beperk(staat.rechtspraakNieuwsVerwerkt),
    kamerVerwerkt: beperk(staat.kamerVerwerkt),
  };
}

async function haalTekst(url, fetchFn = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERZOEK_TIMEOUT_MS);
  try {
    const response = await fetchFn(url, {
      headers: { Accept: "application/atom+xml, application/xml, text/xml, application/json", "User-Agent": "NH-ANP/1.0" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function haalJson(url, fetchFn = fetch) {
  const tekst = await haalTekst(url, fetchFn);
  return JSON.parse(tekst);
}

async function haalDocumentTekst(url, fetchFn = fetch, publicatie = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERZOEK_TIMEOUT_MS);
  try {
    const response = await fetchFn(url, {
      headers: { Accept: "application/pdf, text/html, application/xml, text/xml, application/octet-stream", "User-Agent": "NH-ANP/1.0" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_PDF_BYTES) throw new Error("documentbestand is leeg of groter dan 12 MB");
    if (buffer.subarray(0, 5).toString() === "%PDF-") {
      const pdfParse = require("pdf-parse");
      const pdf = await pdfParse(buffer);
      const tekst = String(pdf.text || "").slice(0, MAX_TEKST);
      if (!tekst.trim()) throw new Error("PDF bevat geen uitleesbare tekst");
      return tekst;
    }

    const tekst = buffer.toString("utf8").replace(String.fromCharCode(0xFEFF), "");
    const schoon = tekst.trim();
    const contentType = String(response.headers && response.headers.get && response.headers.get("content-type") || "").toLowerCase();
    const documentType = String(publicatie && publicatie.documentType || "").toLowerCase();
    if (/^</.test(schoon) || contentType.includes("html") || contentType.includes("xml") || contentType.startsWith("text/")) {
      const $ = cheerio.load(tekst, { xmlMode: documentType === "xml" || contentType.includes("xml") });
      const inhoud = $.root().text().replace(/\s+/g, " ").trim().slice(0, MAX_TEKST);
      if (!inhoud) throw new Error("publicatie bevat geen leesbare tekst");
      return inhoud;
    }
    if (schoon.startsWith("{") || schoon.startsWith("[")) return schoon.slice(0, MAX_TEKST);
    const formaat = documentType || contentType || "onbekend formaat";
    throw new Error("documentformaat niet ondersteund (" + formaat + ")");
  } finally {
    clearTimeout(timer);
  }
}

async function verzamelRechtspraak({ nu, staat, recht, gemeenten, fetchFn, statistiek }) {
  const vanaf = vanafVoorZoekvenster(staat.startVanaf, nu, RECHTSPRAAK_TERMIJN_DAGEN).slice(0, 19);
  const kandidaten = new Map();
  for (const instantie of RECHTSPRAAK_INSTANTIES) {
    const meting = { detailFouten: 0 };
    if (instantie.bronId) statistiek.lijsten[instantie.bronId] = meting;
    try {
      const params = new URLSearchParams({
        modified: vanaf,
        max: String(RECHTSPRAAK_INDEX_MAX),
        sort: "DESC",
        return: "DOC",
        type: "Uitspraak",
        creator: instantie.uri,
      });
      const xml = await haalTekst(RECHTSPRAAK_ZOEK + "?" + params.toString(), fetchFn);
      const items = parseIndexFeed(xml, instantie.naam, meting);
      if (meting.zonderNummer) {
        statistiek.rechtspraakFouten.push(instantie.naam + " heeft " + meting.zonderNummer + " rij(en) zonder herkenbaar nummer.");
      }
      for (const item of items) {
        // De index kan ook oudere uitspraken tonen die later zijn aangepast.
        // Alleen items die sinds het startpunt zijn gewijzigd, zijn nieuw voor NH-ANP.
        if (!valtNaStart(item.gewijzigdOp, staat.startVanaf)) continue;
        const eerder = kandidaten.get(item.ecli);
        if (!eerder || String(item.gewijzigdOp) > String(eerder.gewijzigdOp)) kandidaten.set(item.ecli, item);
      }
    } catch (fout) {
      meting.fout = fout.message;
      statistiek.rechtspraakFouten.push(instantie.naam + ": " + fout.message);
    }
  }

  const isNieuwsInstantie = (item) =>
    item.instantie === "Rechtbank Noord-Holland" || isRaadVanState(item);
  const nieuw = [...kandidaten.values()]
    .filter((item) => {
      const versie = item.gewijzigdOp || "onbekend";
      const alVoorRechtVerwerkt = (staat.rechtspraakVerwerkt[item.ecli] || "") === versie;
      const alVoorNieuwsVerwerkt = (staat.rechtspraakNieuwsVerwerkt[item.ecli] || "") === versie;
      // Backfill één keer uitspraken die al in Recht stonden toen de RSS-route werd vervangen.
      return !alVoorRechtVerwerkt || (isNieuwsInstantie(item) && !alVoorNieuwsVerwerkt);
    })
    .sort((a, b) => String(b.gewijzigdOp).localeCompare(String(a.gewijzigdOp)))
    .slice(0, RECHTSPRAAK_MAX_PER_RUN);

  for (const basis of nieuw) {
    try {
      const xml = await haalTekst(RECHTSPRAAK_CONTENT + "?id=" + encodeURIComponent(basis.ecli), fetchFn);
      const uitspraak = parseUitspraak(xml, basis);
      // Een oud dossier dat na het startpunt opnieuw is aangepast, is geen nieuwe uitspraak.
      // Gebruik de publicatiedatum (met wijzigingsdatum als fallback) als extra controle.
      const publicatieMoment = uitspraak.datumPublicatie || uitspraak.datumUitspraak || basis.gewijzigdOp;
      if (!valtPublicatieDagNaStart(publicatieMoment, staat.startVanaf)) {
        staat.rechtspraakVerwerkt[basis.ecli] = basis.gewijzigdOp || "onbekend";
        if (isNieuwsInstantie(basis)) staat.rechtspraakNieuwsVerwerkt[basis.ecli] = basis.gewijzigdOp || "onbekend";
        statistiek.rechtspraakVerwerkt++;
        statistiek.rechtspraakOudGenegeerd++;
        continue;
      }
      const zoektekst = [uitspraak.titel, uitspraak.samenvatting, uitspraak.tekst].join(" ");
      const plaatsen = vindProvinciePlaatsen(zoektekst, gemeenten);
      const gekoppeldeGemeenten = vindANHPGemeenten(zoektekst, gemeenten);
      const rechtbankNoordHolland = basis.instantie === "Rechtbank Noord-Holland";
      const raadVanState = isRaadVanState(basis);
      if (plaatsen.length || rechtbankNoordHolland) {
        const item = maakRechtItem(uitspraak, plaatsen.length ? plaatsen : ["Noord-Holland"], gekoppeldeGemeenten);
        recht.set(item.ecli, item);
        // Uitspraken gaan als normale nieuws-invoer door de nieuwsfilters en Gemini.
        // Alleen zaken die aan een NH-ANP-gemeente zijn gekoppeld, worden nieuws.
        if (gekoppeldeGemeenten.length && (raadVanState || rechtbankNoordHolland)) {
          // Gebruik uitsluitend de echte publicatiedatum, of de uitspraakdatum als
          // publicatiedatum ontbreekt. De wijzigingsdatum van de API is hiervoor ongeschikt.
          const nieuwsDatum = uitspraak.datumPublicatie || uitspraak.datumUitspraak || null;
          if (!binnenRechtspraakNieuwsvenster(nieuwsDatum, nu)) {
            statistiek.rechtspraakNieuwsBuitenVenster++;
          } else {
            const isRvs = item.raadVanState;
            const bronNaam = isRvs ? "Raad van State" : "Rechtbank Noord-Holland";
            statistiek.uitspraakNieuwsberichten.push(maakUitspraakNieuwsBericht({
              url: item.url,
              titel: item.titel,
              tekst: uitspraak.tekst || uitspraak.samenvatting,
              gepubliceerdOp: nieuwsDatum,
              bronId: RECHTSPRAAK_INSTANTIES.find(i => i.naam === bronNaam).bronId,
              bronNaam,
              gemeenten: gekoppeldeGemeenten,
              ecli: item.ecli,
            }, nu));
            if (isRvs) statistiek.raadVanStateNieuws++;
            else statistiek.rechtbankNoordHollandNieuws++;
          }
        }
      }
      staat.rechtspraakVerwerkt[basis.ecli] = basis.gewijzigdOp || "onbekend";
      if (isNieuwsInstantie(basis)) staat.rechtspraakNieuwsVerwerkt[basis.ecli] = basis.gewijzigdOp || "onbekend";
      statistiek.rechtspraakVerwerkt++;
    } catch (fout) {
      const id = RECHTSPRAAK_INSTANTIES.find(i => i.naam === basis.instantie)?.bronId;
      if (id) statistiek.lijsten[id].detailFouten++;
      statistiek.rechtspraakFouten.push(basis.ecli + ": " + fout.message);
    }
    await slaap(120);
  }
  statistiek.rechtspraakIndex = kandidaten.size;
  statistiek.rechtspraakNieuw = nieuw.length;
}

async function verzamelTweedeKamer({ nu, staat, gemeenten, fetchFn, statistiek }) {
  const vanaf = vanafVoorZoekvenster(staat.startVanaf, nu, KAMER_TERMIJN_DAGEN);
  const documenten = new Map();
  try {
    for (let pagina = 0; pagina < KAMER_MAX_PAGINAS; pagina++) {
      const data = await haalJson(bouwKamerQuery(vanaf, KAMER_INDEX_MAX, pagina * KAMER_INDEX_MAX), fetchFn);
      const lijst = data && Array.isArray(data.value) ? data.value : [];
      for (const ruw of lijst) {
        const doc = parseKamerDocument(ruw);
        if (!doc) continue;
        const vorige = documenten.get(doc.id);
        if (!vorige || String(doc.gewijzigdOp) > String(vorige.gewijzigdOp)) documenten.set(doc.id, doc);
      }
      if (lijst.length < KAMER_INDEX_MAX) break;
    }
  } catch (fout) {
    statistiek.tweedeKamerFouten.push("Documentenlijst: " + fout.message);
    return;
  }

  // Ook documenten die al in de index staan maar vóór de startgrens zijn gewijzigd,
  // tellen niet mee als nieuwe stukken.
  for (const doc of documenten.values()) {
    const gewijzigdSindsStart = valtNaStart(doc.gewijzigdOp, staat.startVanaf);
    const gepubliceerdSindsStart = valtPublicatieDagNaStart(doc.datum || doc.gewijzigdOp, staat.startVanaf);
    if (!gewijzigdSindsStart || !gepubliceerdSindsStart) {
      staat.kamerVerwerkt[doc.id] = doc.gewijzigdOp || "onbekend";
      if (gewijzigdSindsStart && !gepubliceerdSindsStart) statistiek.tweedeKamerOudGenegeerd++;
    }
  }

  const nieuw = [...documenten.values()]
    .filter((doc) => valtNaStart(doc.gewijzigdOp, staat.startVanaf))
    .filter((doc) => valtPublicatieDagNaStart(doc.datum || doc.gewijzigdOp, staat.startVanaf))
    .filter((doc) => (staat.kamerVerwerkt[doc.id] || "") !== (doc.gewijzigdOp || "onbekend"))
    .sort((a, b) => String(b.gewijzigdOp).localeCompare(String(a.gewijzigdOp)))
    .slice(0, KAMER_MAX_PER_RUN);

  for (const doc of nieuw) {
    try {
      // Probeer eerst de officiële PDF-publicatie, daarna HTML en XML. De kale Document-resource
      // is alleen de terugval voor stukken zonder KOOP-publicatie.
      const pogingen = doc.publicaties.length
        ? [...doc.publicaties.map((publicatie) => ({ publicatie, url: kamerResourceUrl(doc, publicatie) })), { publicatie: null, url: kamerResourceUrl(doc) }]
        : [{ publicatie: null, url: kamerResourceUrl(doc) }];
      let tekst = "";
      let resourceUrl = "";
      let publicatieFout = null;
      for (const poging of pogingen) {
        try {
          tekst = await haalDocumentTekst(poging.url, fetchFn, poging.publicatie);
          resourceUrl = poging.publicatie && poging.publicatie.url ? poging.publicatie.url : poging.url;
          break;
        } catch (fout) {
          publicatieFout = fout;
        }
      }
      if (!tekst.trim()) throw publicatieFout || new Error("geen leesbare publicatie gevonden");
      const gekoppeldeGemeenten = vindANHPGemeenten([doc.titel, doc.onderwerp, tekst].join(" "), gemeenten);
      if (gekoppeldeGemeenten.length) {
        const datum = doc.datum || nu.toISOString();
        statistiek.nieuwsrecords.push(maakNieuwsRecord({
          url: resourceUrl,
          titel: doc.titel,
          tekst,
          gepubliceerdOp: datum,
          documentDatum: doc.documentDatum,
          publicatieDatum: doc.publicatieDatum,
          bronId: "tweede-kamer",
          bronNaam: "Tweede Kamer",
          gemeenten: gekoppeldeGemeenten,
          soort: doc.soort,
        }, nu));
        statistiek.tweedeKamerRelevant++;
      }
      staat.kamerVerwerkt[doc.id] = doc.gewijzigdOp || "onbekend";
      statistiek.tweedeKamerVerwerkt++;
    } catch (fout) {
      statistiek.tweedeKamerFouten.push(doc.id + ": " + fout.message);
    }
    await slaap(150);
  }
  statistiek.tweedeKamerIndex = documenten.size;
  statistiek.tweedeKamerNieuw = nieuw.length;
}

async function verzamelOfficieleBronnen(opties = {}) {
  const nu = opties.nu instanceof Date ? opties.nu : new Date();
  const fetchFn = opties.fetchFn || fetch;
  const gemeenten = Array.isArray(opties.gemeenten) ? opties.gemeenten : [];
  const staat = initialiseerStaat(opties.staat, nu);
  const rechtHuidig = opties.recht && Array.isArray(opties.recht.items) ? opties.recht.items : [];
  const recht = new Map(rechtHuidig.filter((x) => x && x.ecli).map((x) => [x.ecli, herstelRechtItem(x)]));
  const statistiek = {
    lijsten: {},
    rechtspraakIndex: 0,
    rechtspraakNieuw: 0,
    rechtspraakVerwerkt: 0,
    rechtspraakOudGenegeerd: 0,
    rechtspraakNieuwsBuitenVenster: 0,
    rechtspraakFouten: [],
    raadVanStateNieuws: 0,
    rechtbankNoordHollandNieuws: 0,
    uitspraakNieuwsberichten: [],
    tweedeKamerIndex: 0,
    tweedeKamerNieuw: 0,
    tweedeKamerVerwerkt: 0,
    tweedeKamerRelevant: 0,
    tweedeKamerOudGenegeerd: 0,
    tweedeKamerFouten: [],
    nieuwsrecords: [],
  };

  await verzamelRechtspraak({ nu, staat, recht, gemeenten, fetchFn, statistiek });
  await verzamelTweedeKamer({ nu, staat, gemeenten, fetchFn, statistiek });

  const rechtItems = [...recht.values()]
    .sort((a, b) => String(b.datumPublicatie || b.datumUitspraak || "").localeCompare(String(a.datumPublicatie || a.datumUitspraak || "")))
    .slice(0, BEWAAR_RECHT);

  return {
    staat: beperkStaat(staat),
    recht: { gegenereerdOp: nu.toISOString(), items: rechtItems },
    lijsten: statistiek.lijsten,
    nieuwsrecords: statistiek.nieuwsrecords,
    uitspraakNieuwsberichten: statistiek.uitspraakNieuwsberichten,
    statistiek: {
      rechtspraakIndex: statistiek.rechtspraakIndex,
      rechtspraakNieuw: statistiek.rechtspraakNieuw,
      rechtspraakVerwerkt: statistiek.rechtspraakVerwerkt,
      rechtspraakOudGenegeerd: statistiek.rechtspraakOudGenegeerd,
      rechtspraakNieuwsBuitenVenster: statistiek.rechtspraakNieuwsBuitenVenster,
      rechtspraakFouten: statistiek.rechtspraakFouten.slice(0, 8),
      raadVanStateNieuws: statistiek.raadVanStateNieuws,
      rechtbankNoordHollandNieuws: statistiek.rechtbankNoordHollandNieuws,
      tweedeKamerIndex: statistiek.tweedeKamerIndex,
      tweedeKamerNieuw: statistiek.tweedeKamerNieuw,
      tweedeKamerVerwerkt: statistiek.tweedeKamerVerwerkt,
      tweedeKamerRelevant: statistiek.tweedeKamerRelevant,
      tweedeKamerOudGenegeerd: statistiek.tweedeKamerOudGenegeerd,
      tweedeKamerFouten: statistiek.tweedeKamerFouten.slice(0, 8),
    },
  };
}

module.exports = {
  KAMER_SOORTEN,
  initialiseerStaat,
  vanafVoorZoekvenster,
  valtNaStart,
  valtPublicatieDagNaStart,
  binnenRechtspraakNieuwsvenster,
  RECHTSPRAAK_INSTANTIES,
  bouwKamerQuery,
  bevatTerm,
  vindProvinciePlaatsen,
  vindANHPGemeenten,
  parseIndexFeed,
  parseUitspraak,
  parseKamerDocument,
  publicatiesVanKamerDocument,
  kamerResourceUrl,
  isRaadVanState,
  maakRechtItem,
  herstelRechtItem,
  verzamelOfficieleBronnen,
};
