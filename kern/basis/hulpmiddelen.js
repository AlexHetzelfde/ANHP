// kern/hulpmiddelen.js
// Gedeelde functies die door meerdere scrapers gebruikt worden.
//
// Sinds de "pitch-en-filter-uit-elkaar"-ronde (2026-10-22):
//  - ARTIKEL_MAX_TEKENS van 3.000 naar 6.000, zodat lange onderzoeksartikelen
//    niet worden afgekapt voordat de AI de conclusie ziet (afspraak 8).
//
// Sinds 2026-11-04 (NH-ANP-prioriteit):
//  - haalTekstUitHtml / haalArtikelTekst accepteren opties.maxTekens. Zonder
//    die optie blijft de grens ARTIKEL_MAX_TEKENS (6.000), dus de pitchrun en de
//    bestaande NH-ANP-tekststap werken ongewijzigd.
//
// Sinds 2026-10-26:
//  - binnenAgendaVenster en binnenVenster krijgen een maxVooruit-parameter.
//  - paginaVoorbij kijkt voor agenda-bronnen vooruit tot bron.maxVooruitDagen.
//  - De pitchrun gebruikt de default (0): alleen vandaag en gisteren.

const cheerio = require("cheerio");
const Parser = require("rss-parser");
const maakRssParser = () => new Parser({
  customFields: {
    item: [
      ["media:content", "mediaContent", { keepArray: true }],
      ["media:thumbnail", "mediaThumbnail", { keepArray: true }],
      ["content:encoded", "contentEncoded"],
    ],
  },
});
const tls = require("tls");
const crypto = require("crypto");
const { Agent } = require("undici");
const { controleAanbieder, maakHttpFout, isWeigering, isVasteBlokkade, beschrijfBlokkade, bewijsUit } = require("./blokkade");
const { ONZICHTBAAR } = require("./tekstschoon");
const { ITEM_ROUTES, DETAIL_ROUTES, haalFotoViaItemRoute, haalFotoUitHtmlViaRoute } = require("./foto-routes");

const GEBRUIKERSAGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const ANHP_USER_AGENT = "ANHP/1.0";

const TZ = "Europe/Amsterdam";
const MAX_LEEFTIJD_DAGEN = 1;

// iBabs-stukken worden soms later gevonden dan hun publicatiedatum. Alleen die bronsoorten
// krijgen een ruimer venster; Rechtspraak volgt het gewone nieuwsvenster van vandaag en gisteren.
const RUIMER_VENSTER_DAGEN = 7;
const RUIMER_VENSTER_TYPES = new Set(["ibabs", "ibabs-dashboard"]);
// Behoud de oude exportnaam voor eventuele bestaande afnemers.
const IBABS_VENSTER_DAGEN = RUIMER_VENSTER_DAGEN;

// Alleen gewone nieuwslijsten inhalen na aantoonbare uitval. Het venster
// blijft binnen de bewaartermijn zodat verlopen stukken niet opnieuw verschijnen.
function metInhaalvenster(bron, vorig, nu, vorigeRun) {
  // Bij volledige uitval stijgt geen enkele bronteller. Gebruik dan de
  // laatste gemeenterun als grens, ook bij een bron die weinig publiceert.
  const bronUitval = vorig?.opeenvolgendFout || vorig?.inhaalDagen || vorig?.browserUitgesteld;
  const vanaf = bronUitval && vorig.laatsteSucces ? vorig.laatsteSucces : vorigeRun;
  if (!vorig || !Number.isFinite(Date.parse(vanaf)) || bron.soort === "agenda" || bron.datumModus === "eerste-gezien" ||
      !["rss", "wp-rest", "wordpress-html", "gemini-recept", "generieke-lijst"].includes(bron.type)) return bron;
  const dagen = dagVerschil(kalenderdagAmsterdam(vanaf), kalenderdagAmsterdam(nu));
  if (!(dagen > MAX_LEEFTIJD_DAGEN)) return bron;
  const max = require("./bewaartermijnen").NIEUWS_BEWAAR_DAGEN - 1;
  return { ...bron, inhaalDagen: Math.min(max, dagen) };
}

function vensterDagenVoor(bron) {
  if (RUIMER_VENSTER_TYPES.has(bron?.type)) return RUIMER_VENSTER_DAGEN;
  return bron?.inhaalDagen || MAX_LEEFTIJD_DAGEN;
}

function debugDatum() {
  const v = process.env.DEBUG_DATUM;
  return v === "1" || v === "ja" || v === "true";
}

// ---------------------------------------------------------------------------
// Kalenderdag-helpers (Amsterdam)
// ---------------------------------------------------------------------------

function kalenderdagAmsterdam(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString("sv-SE", { timeZone: TZ });
}

function vandaagAmsterdam() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: TZ });
}

function dagVerschil(vanDag, totDag) {
  if (!vanDag || !totDag) return null;
  const a = new Date(vanDag + "T00:00:00Z").getTime();
  const b = new Date(totDag + "T00:00:00Z").getTime();
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

function kalenderdagMinDagen(dagen) {
  const vandaag = vandaagAmsterdam();
  const d = new Date(vandaag + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - dagen);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Vensters
// ---------------------------------------------------------------------------

function beginNieuwsVenster(nu = new Date()) {
  const beginVandaag = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()).getTime();
  return beginVandaag - MAX_LEEFTIJD_DAGEN * 24 * 60 * 60 * 1000;
}

function binnenLeeftijdsgrens(gepubliceerdOpIso, maxDagen = MAX_LEEFTIJD_DAGEN) {
  if (!gepubliceerdOpIso) return false;
  const dag = kalenderdagAmsterdam(gepubliceerdOpIso);
  if (!dag) return false;
  const verschil = dagVerschil(dag, vandaagAmsterdam());
  if (verschil === null) return false;
  return verschil >= 0 && verschil <= maxDagen;
}

const AGENDA_MAX_VERLEDEN_DAGEN = 0;
const AGENDA_MAX_VOORUIT_DAGEN = 0;

function binnenAgendaVenster(gepubliceerdOpIso, eindDatumIso, maxVooruit = 0) {
  if (!gepubliceerdOpIso) return false;
  const startDag = kalenderdagAmsterdam(gepubliceerdOpIso);
  if (!startDag) return false;
  const verschilStart = dagVerschil(startDag, vandaagAmsterdam());
  if (verschilStart === null) return false;
  return verschilStart <= AGENDA_MAX_VERLEDEN_DAGEN && verschilStart >= -maxVooruit;
}

function binnenVenster(gepubliceerdOpIso, bron, eindDatumIso, maxVooruit = 0) {
  return bron && bron.soort === "agenda"
    ? binnenAgendaVenster(gepubliceerdOpIso, eindDatumIso, maxVooruit)
    : binnenLeeftijdsgrens(gepubliceerdOpIso, vensterDagenVoor(bron));
}

function leeftijdInDagen(gepubliceerdOpIso) {
  if (!gepubliceerdOpIso) return null;
  const datum = new Date(gepubliceerdOpIso);
  if (isNaN(datum.getTime())) return null;
  return (Date.now() - datum.getTime()) / (24 * 60 * 60 * 1000);
}

// Een leesbare beschrijving van fout.cause. Niet elke cause is een Error: de XML-parser van rss-parser geeft een gewoon object
// ({ line, column, closeTag, openTag, ... }) zonder message, en String() daarvan is "[object Object]".
function beschrijfOorzaak(oorzaak) {
  if (typeof oorzaak !== "object") return String(oorzaak);
  if (oorzaak.message) return oorzaak.message;
  if (oorzaak instanceof Error) return String(oorzaak); // bijvoorbeeld "AggregateError"
  if (oorzaak.closeTag && oorzaak.openTag) return `sluittag </${oorzaak.closeTag}> terwijl <${oorzaak.openTag}> nog openstond`;
  try {
    const json = JSON.stringify(oorzaak);
    if (json && json !== "{}") return json.length > 200 ? `${json.slice(0, 200)}…` : json;
  } catch {
    // cirkelverwijzing of iets anders dat niet te serialiseren is: dan geen details
  }
  return "geen details beschikbaar";
}

function oorzaakTekst(fout) {
  if (fout?.wachttijdFase) return " — " + fout.wachttijdFase;
  const oorzaak = fout && fout.cause;
  if (!oorzaak) return "";
  const code = oorzaak.code ? ` [${oorzaak.code}]` : "";
  return ` — oorzaak: ${beschrijfOorzaak(oorzaak)}${code}`;
}

// ---------------------------------------------------------------------------
// Netwerk
// ---------------------------------------------------------------------------

const runnerHerstel = require("./runner-herstel");
const { foutLabel, beschrijfFouten } = require("./ophaalfout");
const dispatcherCache = new Map();

async function haalDispatcherVoorHost(hostname, url) {
  if (dispatcherCache.has(hostname)) return dispatcherCache.get(hostname);
  const reparatie = await probeerKetenTeRepareren(url).catch(() => null);
  const dispatcher = reparatie ? reparatie.dispatcher : null;
  dispatcherCache.set(hostname, dispatcher);
  return dispatcher;
}

async function probeerKetenTeRepareren(url) {
  const { hostname, port, protocol } = new URL(url);
  const tlsPoort = Number(port) || (protocol === "http:" ? 80 : 443);

  let leafCertRaw;
  try {
    leafCertRaw = await new Promise((resolve, reject) => {
      const socket = tls.connect(
        { host: hostname, port: tlsPoort, servername: hostname, rejectUnauthorized: false, timeout: 10_000 },
        () => {
          const cert = socket.getPeerCertificate(false);
          socket.end();
          resolve(cert && cert.raw);
        }
      );
      socket.on("error", reject);
      socket.on("timeout", () => {
        socket.destroy();
        reject(new Error("TLS-verbinding voor ketenreparatie liep vast op een timeout"));
      });
    });
  } catch {
    return null;
  }
  if (!leafCertRaw) return null;

  const extraCertificaten = [];
  const gebruikteUrls = [];
  let huidigCertRaw = leafCertRaw;
  const MAX_STAPPEN = 5;

  for (let stap = 0; stap < MAX_STAPPEN; stap++) {
    let x509;
    try {
      x509 = new crypto.X509Certificate(huidigCertRaw);
    } catch {
      break;
    }

    const infoAccess = x509.infoAccess || "";
    const match = infoAccess.match(/CA Issuers - URI:(\S+)/);
    if (!match) break;
    const issuerUrl = match[1];

    let issuerBuffer;
    try {
      const response = await fetch(issuerUrl);
      if (!response.ok) break;
      issuerBuffer = Buffer.from(await response.arrayBuffer());
    } catch {
      break;
    }

    let issuerPem;
    let issuerRaw;
    try {
      const tekst = issuerBuffer.toString("utf-8");
      if (tekst.includes("BEGIN CERTIFICATE")) {
        issuerPem = tekst;
        issuerRaw = new crypto.X509Certificate(tekst).raw;
      } else {
        const x = new crypto.X509Certificate(issuerBuffer);
        issuerPem = x.toString();
        issuerRaw = issuerBuffer;
      }
    } catch {
      break;
    }

    extraCertificaten.push(issuerPem);
    gebruikteUrls.push(issuerUrl);
    huidigCertRaw = issuerRaw;
  }

  if (extraCertificaten.length === 0) return null;

  const agent = new Agent({ connect: { ca: [...tls.rootCertificates, ...extraCertificaten] } });
  return { dispatcher: agent, issuerUrl: gebruikteUrls.join(" -> ") };
}

async function haalOpMetCookies(url, opties = {}, maxHops = 20) {
  const cookieJar = new Map();
  let huidigeUrl = url;

  for (let hop = 0; hop < maxHops; hop++) {
    const headers = { ...opties.headers };
    if (cookieJar.size > 0) {
      headers["Cookie"] = [...cookieJar].map(([naam, waarde]) => `${naam}=${waarde}`).join("; ");
    }
    const response = await fetch(huidigeUrl, { ...opties, headers, redirect: "manual" });

    const nieuweCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const regel of nieuweCookies) {
      const [naamWaarde] = regel.split(";");
      const gelijkteken = naamWaarde.indexOf("=");
      if (gelijkteken > 0) {
        cookieJar.set(naamWaarde.slice(0, gelijkteken).trim(), naamWaarde.slice(gelijkteken + 1).trim());
      }
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const locatie = response.headers.get("location");
      if (!locatie) throw new Error(`Redirect (${response.status}) zonder Location-header op ${huidigeUrl}`);
      huidigeUrl = new URL(locatie, huidigeUrl).toString();
      continue;
    }

    if (!response.ok) throw new Error(`HTTP ${response.status} voor ${huidigeUrl}`);
    require("./antwoord").noteerAntwoord(response);
    return await response.text();
  }
  throw new Error(`Ook mét cookies nog steeds meer dan ${maxHops} redirects — vermoedelijk een echte lus, geen sessieprobleem`);
}

// ---------------------------------------------------------------------------
// Datum-parsing
// ---------------------------------------------------------------------------

const NEDERLANDSE_MAANDEN = {
  januari: 0, februari: 1, maart: 2, april: 3, mei: 4, juni: 5,
  juli: 6, augustus: 7, september: 8, oktober: 9, november: 10, december: 11,
};

const MAANDEN_LANG = "januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december";
const MAANDEN_KORT = { jan: 0, feb: 1, mrt: 2, apr: 3, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, okt: 9, nov: 10, dec: 11 };
const MAAND_ALLES = `${MAANDEN_LANG}|jan|feb|mrt|apr|jun|jul|aug|sept?|okt|nov|dec`;

function haalDatumUitTekst(tekst, opties = {}) {
  if (!tekst) return null;
  const bronTekst = typeof tekst === "string" ? tekst : String(tekst);

  const iso = bronTekst.match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/);
  if (iso) {
    const d = new Date(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00`);
    if (!isNaN(d.getTime())) {
      if (debugDatum()) console.log(`[datum] ISO "${iso[0]}" → ${d.toISOString().slice(0, 10)}`);
      return d.toISOString();
    }
  }

  const dmj = bronTekst.match(/(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?!\d)/);
  if (dmj) {
    const dag = Number(dmj[1]);
    const maand = Number(dmj[2]) - 1;
    const jaar = Number(dmj[3]);
    const d = new Date(jaar, maand, dag);
    if (!isNaN(d.getTime()) && d.getMonth() === maand && d.getDate() === dag) {
      if (debugDatum()) console.log(`[datum] DMY "${dmj[0]}" → ${d.toISOString().slice(0, 10)}`);
      return d.toISOString();
    }
  }

  const nl = bronTekst.match(new RegExp(`(?<!\\d)(\\d{1,2})\\s+(${MAANDEN_LANG})\\s+(\\d{4})(?!\\d)`, "i"));
  if (nl) {
    const maand = NEDERLANDSE_MAANDEN[nl[2].toLowerCase()];
    const d = new Date(Number(nl[3]), maand, Number(nl[1]));
    if (!isNaN(d.getTime())) {
      if (debugDatum()) console.log(`[datum] NL "${nl[0]}" → ${d.toISOString().slice(0, 10)}`);
      return d.toISOString();
    }
  }

  if (opties.zonderJaar) return haalDatumZonderJaar(bronTekst, opties.nu, { verleden: opties.verleden === true });
  return null;
}

/**
 * Leest een datum uit het pad van een url waar die compact in staat, zoals
 * /artikel/20260528-titel-van-het-bericht (JJJJMMDD aan het begin van een
 * padonderdeel). Alleen voor bronnen die datumUitUrl aan hebben staan; de
 * gewone datumlezer kent deze notatie bewust niet (acht cijfers achter elkaar
 * kunnen van alles zijn).
 */
function haalDatumUitUrlPad(url) {
  let pad = String(url || "");
  try {
    pad = new URL(pad, "https://voorbeeld.invalid").pathname;
  } catch {
    /* geen geldige url: lees de tekst zoals hij is */
  }
  // Drie vormen waarin sites de datum in het pad zetten: compact (/20260528-titel), als mappen (/2026/11/20/titel, de
  // vorm van WordPress-permalinks) en met streepjes (/2026-11-20-titel).
  const m =
    pad.match(/(?:^|\/)(\d{4})(\d{2})(\d{2})(?=-|\/|$)/) ||
    pad.match(/(?:^|\/)(\d{4})\/(\d{1,2})\/(\d{1,2})(?=\/|$)/) ||
    pad.match(/(?:^|\/|-)(\d{4})-(\d{2})-(\d{2})(?=-|\/|$)/);
  if (!m) return null;
  const jaar = Number(m[1]);
  const maand = Number(m[2]);
  const dag = Number(m[3]);
  if (jaar < 2000 || jaar > 2100 || maand < 1 || maand > 12 || dag < 1 || dag > 31) return null;
  // Via de gewone datumlezer, zodat de uitkomst precies zo gevormd is als bij elke andere bron.
  return haalDatumUitTekst(`${m[1]}-${String(maand).padStart(2, "0")}-${String(dag).padStart(2, "0")}`);
}

function haalDatumZonderJaar(tekst, nu = new Date(), opties = {}) {
  if (!tekst) return null;
  const m = String(tekst).match(new RegExp(`(?<!\\d)(\\d{1,2})\\s*(${MAAND_ALLES})\\.?(?![a-z])`, "i"));
  if (!m) return null;
  const dag = Number(m[1]);
  const sleutel = m[2].toLowerCase();
  const maand = NEDERLANDSE_MAANDEN[sleutel] ?? MAANDEN_KORT[sleutel];
  if (maand === undefined || dag < 1 || dag > 31) return null;

  // Standaard (agenda's): het jaar waarmee de datum het dichtst bij vandaag ligt.
  // Met opties.verleden (nieuwslijsten): nooit in de toekomst. Een nieuwsbericht heeft geen datum van morgen,
  // dus "30 dec" op 10 januari is 30 december van vorig jaar. Een marge van een dag vangt tijdzones op.
  if (opties.verleden === true) {
    const grens = new Date(nu.getTime() + 24 * 3600 * 1000);
    for (const jaar of [nu.getFullYear(), nu.getFullYear() - 1, nu.getFullYear() - 2]) {
      const d = new Date(jaar, maand, dag);
      if (d.getMonth() !== maand) continue; // bijvoorbeeld 29 feb in een gewoon jaar
      if (d <= grens) return d.toISOString();
    }
    return null;
  }

  let beste = null;
  for (const jaar of [nu.getFullYear() - 1, nu.getFullYear(), nu.getFullYear() + 1]) {
    const d = new Date(jaar, maand, dag);
    if (d.getMonth() !== maand) continue;
    if (!beste || Math.abs(d - nu) < Math.abs(beste - nu)) beste = d;
  }
  return beste ? beste.toISOString() : null;
}

const AGENDA_AANDEEL_TOEKOMST = 0.5;
const AGENDA_MENGLIJST_MIN_TOEKOMST = 5;
const AGENDA_MENGLIJST_AANDEEL = 0.2;

function agendaUitDatums(berichten, nu = Date.now()) {
  const metDatum = berichten.filter((b) => tijdVan(b.gepubliceerdOp) !== null);
  const toekomst = metDatum.filter((b) => tijdVan(b.gepubliceerdOp) > nu + 12 * 3600 * 1000);
  const aandeel = metDatum.length ? toekomst.length / metDatum.length : 0;
  let reden = null;
  if (metDatum.length >= 3) {
    if (aandeel >= AGENDA_AANDEEL_TOEKOMST) {
      reden = `${toekomst.length} van de ${metDatum.length} datums liggen in de toekomst (de helft of meer)`;
    } else if (toekomst.length >= AGENDA_MENGLIJST_MIN_TOEKOMST && aandeel >= AGENDA_MENGLIJST_AANDEEL) {
      reden = `${toekomst.length} van de ${metDatum.length} datums liggen in de toekomst (een nieuwsbron heeft die niet; waarschijnlijk staan er ook afgelopen evenementen op de pagina)`;
    }
  }
  return { lijktOpAgenda: reden !== null, metDatum: metDatum.length, toekomst: toekomst.length, reden };
}

const BEREIK_REGEX = new RegExp(
  `(?<!\\d)(\\d{1,2})\\s*(${MAAND_ALLES})\\.?(?![a-z])(?:\\s*(\\d{4})(?!\\d))?` +
    `\\s*(?:-|–|—|t/m|tm|tot(?:\\s+en\\s+met)?)?\\s*` +
    `(\\d{1,2})\\s*(${MAAND_ALLES})\\.?(?![a-z])(?:\\s*(\\d{4})(?!\\d))?`,
  "i"
);

function haalDatumBereik(tekst, opties = {}) {
  if (!tekst) return null;
  const m = String(tekst).match(BEREIK_REGEX);
  if (!m) return null;
  const nu = opties.nu || new Date();

  const maandVan = (sleutel) => NEDERLANDSE_MAANDEN[sleutel.toLowerCase()] ?? MAANDEN_KORT[sleutel.toLowerCase()];
  const dagStart = Number(m[1]);
  const maandStart = maandVan(m[2]);
  const dagEind = Number(m[4]);
  const maandEind = maandVan(m[5]);
  if (maandStart === undefined || maandEind === undefined) return null;
  if (dagStart < 1 || dagStart > 31 || dagEind < 1 || dagEind > 31) return null;

  let start;
  if (m[3]) {
    start = new Date(Number(m[3]), maandStart, dagStart);
    if (start.getMonth() !== maandStart) return null;
  } else {
    const iso = haalDatumZonderJaar(`${dagStart} ${m[2]}`, nu);
    if (!iso) return null;
    start = new Date(iso);
  }

  let eind = new Date(m[6] ? Number(m[6]) : start.getFullYear(), maandEind, dagEind);
  if (eind.getMonth() !== maandEind) return { start: start.toISOString(), eind: null };
  if (eind < start && !m[6]) eind = new Date(start.getFullYear() + 1, maandEind, dagEind);

  const eenJaarNaStart = new Date(start.getFullYear() + 1, start.getMonth(), start.getDate());
  if (eind < start || eind > eenJaarNaStart || eind.getTime() === start.getTime()) return { start: start.toISOString(), eind: null };
  return { start: start.toISOString(), eind: eind.toISOString() };
}

function leesDatumEnEinde(kandidaten, opties = {}) {
  for (const [tekst, modus] of kandidaten) {
    if (!tekst) continue;
    if (opties.zonderJaar) {
      const bereik = haalDatumBereik(tekst, opties);
      if (bereik) {
        if (debugDatum()) console.log(`[datum] bereik (${modus}): "${String(tekst).slice(0, 80)}" → ${bereik.start} t/m ${bereik.eind || "(geen eind)"}`);
        return bereik;
      }
    }
    const datum = modus === "streng" ? parseerDatumTekst(tekst, opties) : haalDatumUitTekst(tekst, opties);
    if (datum) {
      if (debugDatum()) console.log(`[datum] match (${modus}): "${String(tekst).slice(0, 80)}" → ${datum.slice(0, 10)}`);
      return { start: datum, eind: null };
    }
  }
  if (debugDatum()) {
    const overzicht = kandidaten
      .map(([t, m]) => `${m}:${JSON.stringify(String(t || "").slice(0, 50))}`)
      .join(" | ");
    console.log(`[datum] geen match in kandidaten: ${overzicht}`);
  }
  return { start: null, eind: null };
}

function parseerDatumTekst(tekst, opties = {}) {
  if (tekst == null) return null;
  const t = String(tekst).trim();
  if (!t) return null;

  const dmj = t.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (dmj) {
    const d = new Date(Number(dmj[3]), Number(dmj[2]) - 1, Number(dmj[1]), Number(dmj[4] || 0), Number(dmj[5] || 0));
    if (!isNaN(d.getTime()) && d.getMonth() === Number(dmj[2]) - 1) return d.toISOString();
  }

  if (/\d{4}/.test(t)) {
    const d = new Date(t);
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  return haalDatumUitTekst(t, opties);
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

// De pauze voor de eerste herhaling van een mislukt verzoek (de tweede is dubbel zo lang). Alleen de tests zetten dit lager.
const HERHAAL_PAUZE_MS = Number(process.env.NHANP_HERHAAL_PAUZE_MS ?? 1000);

// ---------------------------------------------------------------------------
// Ophaalroutes
//
// Een site die ons met een 401/403 of 429 weigert, hoeft niet het eind te zijn. Na de gewone pogingen volgen,
// alleen bij zo'n weigering, alternatieve routes:
//   1. "browser-headers": hetzelfde verzoek met de koppen die een echte browser meestuurt.
//   2. "anhp-user-agent": bij 401/403 dezelfde aanvraag met de herkenbare User-Agent ANHP/1.0.
//   3. "relay": via een eigen doorgeefluik (bijvoorbeeld een Cloudflare Worker), alleen als NHANP_RELAY_URL en
//      NHANP_RELAY_TOKEN zijn ingesteld. Zie relay/LEESMIJ.md.
// Er staat nergens een hostnaam in: de route volgt uit wat de server zelf zegt. De route die werkte, onthouden
// we voor de rest van de run (en de ontdekking legt hem vast in het bronbestand als bron.ophaalroute, zodat de
// run niet elke keer opnieuw hoeft te proberen). NHANP_ROUTES=uit zet alle alternatieve routes uit.
// ---------------------------------------------------------------------------

function browserHeaders(url) {
  let origin = "";
  try {
    origin = new URL(url).origin;
  } catch {
    origin = "";
  }
  return {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-User": "?1",
    "Cache-Control": "max-age=0",
    ...(origin ? { "Referer": `${origin}/` } : {}),
  };
}

const hostRoutes = new Map(); // host -> browser-headers | anhp-user-agent | relay | firefox
const hostBrowserOpties = new Map(); // host -> bewezen browserinstellingen
const gelukteRoutes = new Map(); // host -> de route van het laatste geslaagde verzoek
const gemeldeFirefoxHosts = new Set(); // per host één logregel zodra een opgeslagen Firefox-route echt gebruikt is
const gemeldeAnhpHosts = new Set(); // per host één logregel zodra de opgeslagen ANHP/1.0-route echt gebruikt is
// url -> de laatste blokkade die deze run voor die url is vastgesteld (soort, zekerheid, bewijs). De scrapers vangen hun eigen
// fout op en loggen alleen een tekstregel; dit register houdt het gestructureerde oordeel vast voor de bronstatus (nh-anp.js).
// Een geslaagd verzoek voor dezelfde url wist de vermelding weer.
const blokkadePerUrl = new Map();
// Feedcheck, broncontrole en ontdekking kunnen kort na elkaar dezelfde URL opvragen.
const geweigerdeGets = new Map();

function registreerSucces(host, route, url) {
  gelukteRoutes.set(host, route);
  if (url) blokkadePerUrl.delete(url);
}

/** De blokkade die deze run voor een url is vastgesteld, of (bij een andere url van dezelfde host) de laatste van die host. */
function blokkadeVoor(url, exact = false) {
  if (!url) return null;
  if (blokkadePerUrl.has(url)) return blokkadePerUrl.get(url);
  if (exact) return null;
  try {
    const host = new URL(url).hostname;
    let gevonden = null;
    for (const b of blokkadePerUrl.values()) if (b.host === host) gevonden = b;
    return gevonden;
  } catch {
    return null;
  }
}

function zetHostRoute(host, route, browserOpties = null) {
  if (!host) return;
  if (!route || route === "direct") hostRoutes.delete(host);
  else hostRoutes.set(host, route);
  if (route === "firefox" && browserOpties && typeof browserOpties === "object") hostBrowserOpties.set(host, browserOpties);
  else if (route !== "firefox") hostBrowserOpties.delete(host);
}

function basisDomein(host) {
  const schoon = String(host || "").toLowerCase();
  if (!schoon || schoon.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(schoon)) return schoon;
  const labels = schoon.split(".");
  if (labels.length <= 2) return schoon;
  const voorlaatste = labels[labels.length - 2];
  const langeTweeLetterEnding = labels[labels.length - 1].length === 2 && ["co", "com", "org", "net", "gov", "ac"].includes(voorlaatste);
  return labels.slice(langeTweeLetterEnding ? -3 : -2).join(".");
}

function hostRoute(host) {
  const exact = hostRoutes.get(host);
  if (exact) return exact;
  const basis = basisDomein(host);
  if (basis && basis !== host) {
    const basisRoute = hostRoutes.get(basis);
    if (basisRoute === "firefox" || basisRoute === "anhp-user-agent") return basisRoute;
  }
  return null;
}

/** De route waarmee het laatste verzoek naar deze host lukte: direct, browser-headers, anhp-user-agent, relay of firefox. */
function gelukteRoute(host) {
  return gelukteRoutes.get(host) || "direct";
}

function gelukteHosts(route) {
  return [...gelukteRoutes.entries()].filter(([, gelukt]) => gelukt === route).map(([host]) => host);
}

function wisHostRoutes() {
  hostRoutes.clear();
  hostBrowserOpties.clear();
  gelukteRoutes.clear();
  gemeldeFirefoxHosts.clear();
  gemeldeAnhpHosts.clear();
  blokkadePerUrl.clear();
  geweigerdeGets.clear();
}

function relayBeschikbaar() {
  return Boolean(process.env.NHANP_RELAY_URL && process.env.NHANP_RELAY_TOKEN) && process.env.NHANP_ROUTES !== "uit";
}

function alternatieveRoutesAan(opties) {
  return process.env.NHANP_ROUTES !== "uit" && opties.alternatieven !== false && !opties.methode && opties.body === undefined;
}

// Eén verzoek, met tijdslimiet. Bij een mislukt antwoord komt er een fout met de blokkade-signalen erop; de MELDING
// blijft "HTTP <status> voor <url>", omdat andere code die tekst herkent.
async function eenVerzoek(fetchUrl, fetchOpties, timeoutMs, meldUrl = fetchUrl) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    const begin = performance.now();
    try {
      response = await fetch(fetchUrl, { ...fetchOpties, signal: controller.signal });
    } catch (fout) {
      // Alleen de eigen timer vóór ontvangst van de headers. Een trage body
      // of een HTTP-weigering mag nooit een extra aanvraag uitlokken.
      runnerHerstel.observeer(fetchUrl, fetchOpties, fout, Math.round(performance.now() - begin), controller.signal.aborted && fout.name === "AbortError");
      throw fout;
    }
    runnerHerstel.observeer(fetchUrl, fetchOpties);
    if (!response.ok || controleAanbieder(response.status, response.headers)) throw await maakHttpFout(response, meldUrl);
    require("./antwoord").noteerAntwoord(response);
    return await response.text();
  } catch (fout) {
    if (controller.signal.aborted && fout.name === "AbortError") {
      fout.wachttijdFase = response
        ? `time-out na ${timeoutMs} ms bij het lezen van het antwoord (HTTP ${response.status})`
        : `time-out na ${timeoutMs} ms vóór ontvangst van HTTP-headers`;
    }
    throw fout;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function haalViaRelay(url, opties, timeoutMs) {
  const basis = process.env.NHANP_RELAY_URL;
  const token = process.env.NHANP_RELAY_TOKEN;
  const doel = `${basis}${basis.includes("?") ? "&" : "?"}url=${encodeURIComponent(url)}`;
  const accept = (opties.headers && (opties.headers.Accept || opties.headers.accept)) || "*/*";
  // Het token gaat alleen in de kop mee en komt nooit in een melding terecht: foutmeldingen noemen de doel-url.
  return eenVerzoek(doel, { headers: { "X-Relay-Token": token, "Accept": accept } }, timeoutMs, url);
}

// Een HTTP 200 met een controle- of wachtpagina bewijst geen werkende route.
// Geef het antwoord ongewijzigd aan de parser voor de juiste foutcategorie.
// Sla de route niet op en probeer bij een controlescherm geen volgende route.
function bruikbaarRouteAntwoord(tekst) {
  if (typeof tekst !== "string" || !tekst.trim()) return false;
  try {
    require("./antwoord").controleerLijst(tekst);
    return true;
  } catch {
    return false;
  }
}

async function probeerAlternatieveRoutes(url, hostname, fout, opties, timeoutMs, standaardHeaders, dispatcher, vasteRoute) {
  const probeerd = [];
  const stil = Boolean(opties.stil);

  // Alleen een Cloudflare-JavaScriptuitdaging activeert automatisch Firefox.
  if (opties.firefoxFallback === true && fout.blokkade && fout.blokkade.soort === "cloudflare-uitdaging" && vasteRoute !== "firefox") {
    probeerd.push("firefox");
    try {
      const { haalViaFirefox } = require("./firefox-ophalen");
      const tekst = await haalViaFirefox(url, { ...opties, timeoutMs });
      if (!bruikbaarRouteAntwoord(tekst)) return { tekst };
      registreerSucces(hostname, "firefox", url);
      hostRoutes.set(hostname, "firefox");
      // Artikelpagina's staan geregeld op het hoofddomein terwijl de nieuwslijst op een subdomein staat.
      // Onthoud de Firefox-route daarom ook voor het registrabele domein en zijn subdomeinen.
      const basis = basisDomein(hostname);
      if (basis && basis !== hostname) {
        registreerSucces(basis, "firefox");
        hostRoutes.set(basis, "firefox");
        if (opties.browser && typeof opties.browser === "object") hostBrowserOpties.set(basis, opties.browser);
      }
      if (!stil) console.log('Route "firefox" werkte voor ' + hostname + ' na de Cloudflare-JavaScriptuitdaging.');
      return { tekst };
    } catch (f) { if (!stil) console.warn('Route "firefox" hielp niet voor ' + url + ': ' + f.message); }
  }

  if (vasteRoute !== "browser-headers" && fout.blokkade && fout.blokkade.soort !== "te-druk") {
    probeerd.push("browser-headers");
    try {
      const fetchOpties = { headers: { ...standaardHeaders, ...browserHeaders(url), ...(opties.headers || {}) } };
      if (dispatcher) fetchOpties.dispatcher = dispatcher;
      const tekst = await eenVerzoek(url, fetchOpties, timeoutMs);
      if (!bruikbaarRouteAntwoord(tekst)) return { tekst };
      registreerSucces(hostname, "browser-headers", url);
      hostRoutes.set(hostname, "browser-headers");
      if (!stil) console.log(`Route "browser-headers" werkte voor ${hostname} (direct was geweigerd: ${fout.blokkade.soort}).`);
      return { tekst };
    } catch (f) {
      if (!stil) console.warn(`Route "browser-headers" hielp niet voor ${url}: ${f.message}`);
    }
  }

  // Een deel van de sites weigert de standaardbrowser-Agent, maar accepteert een herkenbare, eerlijke
  // identificatie van de nieuwsaggregator. Dit is een generieke fallback: geen domeinnaam of scraper-type.
  // Alleen bij 401/403 proberen; bij 429/5xx lost een andere User-Agent het probleem niet netjes op.
  const huidigeUserAgent = (opties.headers && (opties.headers["User-Agent"] || opties.headers["user-agent"])) || standaardHeaders["User-Agent"];
  if ([401, 403].includes(fout.status) && huidigeUserAgent !== ANHP_USER_AGENT && vasteRoute !== "anhp-user-agent") {
    probeerd.push("anhp-user-agent");
    try {
      const fetchOpties = { headers: { ...standaardHeaders, ...(opties.headers || {}), "User-Agent": ANHP_USER_AGENT } };
      if (dispatcher) fetchOpties.dispatcher = dispatcher;
      const tekst = await eenVerzoek(url, fetchOpties, timeoutMs);
      if (!bruikbaarRouteAntwoord(tekst)) return { tekst };
      registreerSucces(hostname, "anhp-user-agent", url);
      hostRoutes.set(hostname, "anhp-user-agent");
      // Bewaar de route ook op het registrabele hoofddomein: lijst- en artikelpagina's kunnen
      // bijvoorbeeld op www.example.nl en example.nl staan.
      const basis = basisDomein(hostname);
      if (basis && basis !== hostname) {
        registreerSucces(basis, "anhp-user-agent");
        hostRoutes.set(basis, "anhp-user-agent");
      }
      if (!stil) console.log(`Route "anhp-user-agent" werkte voor ${hostname} na HTTP ${fout.status}.`);
      return { tekst };
    } catch (f) {
      if (!stil) console.warn(`Route "anhp-user-agent" hielp niet voor ${url}: ${f.message}`);
    }
  }

  if (relayBeschikbaar() && vasteRoute !== "relay") {
    probeerd.push("relay");
    try {
      const tekst = await haalViaRelay(url, opties, timeoutMs);
      if (!bruikbaarRouteAntwoord(tekst)) return { tekst };
      registreerSucces(hostname, "relay", url);
      hostRoutes.set(hostname, "relay");
      if (!stil) console.log(`Route "relay" werkte voor ${hostname} (direct was geweigerd: ${fout.blokkade.soort}).`);
      return { tekst };
    } catch (f) {
      if (!stil) console.warn(`Route "relay" hielp niet voor ${url}: ${f.message}`);
    }
  }

  fout.probeerdeRoutes = ["direct", ...probeerd];
  return null;
}

// Een server kan ook bij een 5xx een expliciete wachttijd geven.
// Deel die binnen deze run met de feedcheck en andere paden van dezelfde origin.
const uitstelPerOrigin = new Map();

function onthoudWachttijd(url, fout) {
  const waarde = fout.signalen?.headers?.["retry-after"]?.trim();
  if (!waarde || !["te-druk", "overbelast"].includes(fout.blokkade?.soort)) return;
  const nu = Date.now();
  const tot = /^\d+$/.test(waarde) ? nu + Number(waarde) * 1000
    : /^[A-Za-z]/.test(waarde) ? Date.parse(waarde) : NaN;
  if (!Number.isSafeInteger(tot) || tot <= nu) return;
  const origin = new URL(url).origin;
  if (tot > (uitstelPerOrigin.get(origin)?.tot || 0)) uitstelPerOrigin.set(origin, { tot, fout });
  fout.wachtTot = tot;
}

function controleerWachttijd(url) {
  const origin = new URL(url).origin;
  const uitstel = uitstelPerOrigin.get(origin);
  if (uitstel && uitstel.tot > Date.now()) throw uitstel.fout;
  if (uitstel) uitstelPerOrigin.delete(origin);
}

async function haalOpEcht(url, pogingen = 3, opties = {}) {
  const herstel = runnerHerstel.tweedePoging();
  const routeToegestaan = alternatieveRoutesAan(opties);
  if (herstel) {
    pogingen = 1;
    opties = { ...opties, alternatieven: false };
  }
  let laatsteFout;
  let dispatcher;
  const timeoutMs = opties.timeoutMs || 20_000;
  const { hostname } = new URL(url);
  const routesAan = alternatieveRoutesAan(opties);
  const route = routeToegestaan ? (hostRoute(hostname) || (opties.identificeerAnhp ? "anhp-user-agent" : null)) : null;
  // Houd bij herstel dezelfde ANHP-identificatie, zonder alternatieve routes.
  const vasteRoute = herstel && route !== "anhp-user-agent" ? null : route;

  const standaardHeaders = {
    "User-Agent": GEBRUIKERSAGENT,
    "Accept": "*/*",
    "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
  };
  if (vasteRoute === "browser-headers") Object.assign(standaardHeaders, browserHeaders(url));
  if (vasteRoute === "anhp-user-agent") {
    standaardHeaders["User-Agent"] = ANHP_USER_AGENT;
    if (!gemeldeAnhpHosts.has(hostname)) {
      gemeldeAnhpHosts.add(hostname);
      console.log(`[${hostname}] Opgeslagen ANHP/1.0-route daadwerkelijk gebruikt.`);
    }
  }

  // Een eerder bewezen Firefox-route wordt direct hergebruikt. Faalt Firefox, dan mag HTTP nog proberen.
  if (vasteRoute === "firefox") {
    try {
      const { haalViaFirefox } = require("./firefox-ophalen");
      const tekst = await haalViaFirefox(url, { ...opties, browser: opties.browser || hostBrowserOpties.get(hostname) || undefined, timeoutMs });
      if (!bruikbaarRouteAntwoord(tekst)) return tekst;
      registreerSucces(hostname, "firefox", url);
      if (!gemeldeFirefoxHosts.has(hostname)) {
        gemeldeFirefoxHosts.add(hostname);
        console.log(`[${hostname}] Opgeslagen Firefox-route daadwerkelijk gebruikt.`);
      }
      return tekst;
    } catch (firefoxFout) {
      // Een fout op één artikelpagina mag de bewezen hostroute niet wissen: die pagina kan
      // ontbreken terwijl de volgende artikelen wel bereikbaar zijn. Pas na een latere succesvolle
      // Firefox-aanroep wordt de route opnieuw bevestigd; de HTTP-routes blijven als vangnet bestaan.
      if (!opties.stil || process.env.NHANP_DEBUG_FIREFOX === "1") {
        console.warn("Opgeslagen Firefox-route faalde voor " + url + ": " + firefoxFout.message + "; probeer bestaande routes.");
      }
    }
  }

  // Een route die al bewezen werkt (relay) gaat voor; lukt hij toch niet, dan volgt het gewone verzoek.
  if (vasteRoute === "relay" && relayBeschikbaar()) {
    try {
      const tekst = await haalViaRelay(url, opties, timeoutMs);
      if (!bruikbaarRouteAntwoord(tekst)) return tekst;
      registreerSucces(hostname, "relay", url);
      return tekst;
    } catch (relayFout) {
      if (!opties.stil) console.warn(`Via de relay mislukt voor ${url}: ${relayFout.message}; probeer direct.`);
    }
  }

  dispatcher = dispatcherCache.get(hostname) || undefined;

  for (let poging = 1; poging <= pogingen; poging++) {
    try {
      const fetchOpties = { headers: standaardHeaders };
      // Alleen voor bronnen die een POST nodig hebben (bron.verzoek in de bronbestanden);
      // zonder deze opties verandert er niets aan een gewoon GET-verzoek.
      if (opties.methode) fetchOpties.method = opties.methode;
      if (opties.body !== undefined) fetchOpties.body = opties.body;
      if (opties.headers) fetchOpties.headers = { ...standaardHeaders, ...opties.headers };
      if (vasteRoute === "anhp-user-agent") fetchOpties.headers["User-Agent"] = ANHP_USER_AGENT;
      if (dispatcher) fetchOpties.dispatcher = dispatcher;
      const tekst = await eenVerzoek(url, fetchOpties, timeoutMs);
      const gebruikteRoute = ["browser-headers", "anhp-user-agent"].includes(vasteRoute) ? vasteRoute : "direct";
      if (!bruikbaarRouteAntwoord(tekst)) return tekst;
      registreerSucces(hostname, gebruikteRoute, url);
      if (opties.identificeerAnhp && gebruikteRoute === "anhp-user-agent") zetHostRoute(hostname, gebruikteRoute);
      return tekst;
    } catch (fout) {
      laatsteFout = fout;
      onthoudWachttijd(url, fout);
      if (fout.wachtTot) break;

      if (
        fout.cause &&
        fout.cause.code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" &&
        !dispatcherCache.get(hostname)
      ) {
        console.warn(`Certificaatketen van ${url} is onvolledig — probeer het ontbrekende tussencertificaat zelf op te halen...`);
        const nieuweDispatcher = await haalDispatcherVoorHost(hostname, url);
        if (nieuweDispatcher) {
          console.warn(`Ontbrekend tussencertificaat gevonden voor ${hostname}; deze wordt voor de rest van de run hergebruikt.`);
          dispatcher = nieuweDispatcher;
          continue;
        }
      }

      if (fout.cause && fout.cause.message === "redirect count exceeded") {
        console.warn(`${url} stuurt eindeloos door (waarschijnlijk is een sessie-cookie vereist) — probeer met cookie-ondersteuning...`);
        try {
          const cookieOpties = { headers: standaardHeaders };
          if (dispatcher) cookieOpties.dispatcher = dispatcher;
          return await haalOpMetCookies(url, cookieOpties);
        } catch (cookieFout) {
          laatsteFout = cookieFout;
          console.warn(`Cookie-ondersteuning hielp niet: ${cookieFout.message}`);
        }
      }

      // Bij een herkende blokkade staat de uitleg al in fout.blokkade; de regel per poging blijft daarom kort.
      const toelichting = fout.blokkade ? ` [${fout.blokkade.soort}]` : oorzaakTekst(fout);
      if (!opties.stil) console.warn(`Poging ${poging}/${pogingen} mislukt voor ${url}: ${fout.message}${toelichting}`);

      // Een bewuste weigering (Cloudflare, firewall) verandert niet door hetzelfde verzoek te herhalen.
      if (fout.blokkade?.stopHerhaling || isVasteBlokkade(fout.blokkade)) break;

      if (poging < pogingen) {
        await nieuweWacht(HERHAAL_PAUZE_MS * poging);
      }
    }
  }

  if (laatsteFout && laatsteFout.blokkade) {
    if (!laatsteFout.wachtTot && routesAan && isWeigering(laatsteFout.blokkade)) {
      const alt = await probeerAlternatieveRoutes(url, hostname, laatsteFout, opties, timeoutMs, standaardHeaders, dispatcher, vasteRoute);
      if (alt) return alt.tekst;
    }
    // Vastleggen voor de bronstatus, na alle alternatieve routes: dit is de blokkade waar we echt niet doorheen kwamen.
    const b = laatsteFout.blokkade;
    blokkadePerUrl.set(url, {
      host: hostname,
      soort: b.soort,
      leverancier: b.leverancier || null,
      zekerheid: b.zekerheid || null,
      bewijs: b.bewijs || (laatsteFout.signalen ? bewijsUit(laatsteFout.signalen) : null),
      routes: laatsteFout.probeerdeRoutes || ["direct"],
    });
    if (!opties.stil) console.warn(`Blokkade bij ${hostname}: ${beschrijfBlokkade(b)}${b.zekerheid ? ` (zekerheid: ${b.zekerheid}${b.bewijs ? `; bewijs: ${b.bewijs}` : ""})` : ""}`);
  }
  throw laatsteFout;
}

let responsCache = null;

function startResponsCache() {
  responsCache = process.env.RESPONSCACHE === "uit" ? null : new Map();
}

function stopResponsCache() {
  responsCache = null;
}

async function haalOp(url, pogingen = 3, opties = {}) {
  // Een POST met een andere body is een ander verzoek: de body hoort bij de cachesleutel.
  const sleutel = opties.body !== undefined ? `${opties.methode || "POST"} ${url}\n${opties.body}` : url;
  const ophalen = () => haalZonderResponsCache(url, pogingen, opties);
  return responsCache ? require("./antwoord").metResponsCache(responsCache, sleutel, ophalen) : ophalen();
}

async function haalZonderResponsCache(url, pogingen, opties) {
  controleerWachttijd(url);
  const get = !opties.methode && opties.body === undefined;
  const vorig = get && geweigerdeGets.get(url);
  if (vorig && vorig.tot > Date.now()) throw vorig.fout;
  if (vorig) geweigerdeGets.delete(url);
  let tekst;
  try {
    tekst = get
      ? await require("./overheid").lees(url, adres => haalOpEcht(adres, adres === url ? pogingen : 1, opties))
      : await haalOpEcht(url, pogingen, opties);
  } catch (fout) {
    if (get && fout.blokkade?.stopHerhaling) geweigerdeGets.set(url, { tot: Date.now() + 60000, fout });
    throw fout;
  }
  return tekst;
}

function isNetwerkFout(fout) {
  if (!fout) return false;
  const codes = ["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT"];
  const cause = fout.cause;
  const gevonden = [fout.code, cause && cause.code, ...((cause && cause.errors) || []).map((e) => e && e.code)];
  if (gevonden.some((c) => codes.includes(c))) return true;
  return /fetch failed|aborted|timed out|timeout|HTTP (403|429|5\d\d)\b/i.test(String(fout.message));
}

function nieuweWacht(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Foto's
// ---------------------------------------------------------------------------

function urlUitMediaKnoop(knoop) {
  if (!knoop) return null;
  if (typeof knoop === "string") return knoop;
  if (Array.isArray(knoop)) {
    for (const k of knoop) {
      const u = urlUitMediaKnoop(k);
      if (u) return u;
    }
    return null;
  }
  if (knoop.$ && typeof knoop.$.url === "string") return knoop.$.url;
  if (typeof knoop.url === "string") return knoop.url;
  return null;
}

function haalFotoUitRssItem(item) {
  if (!item) return null;
  if (item.enclosure && typeof item.enclosure.url === "string") return item.enclosure.url;
  const mediaContent = urlUitMediaKnoop(item.mediaContent);
  if (mediaContent) return mediaContent;
  const mediaThumbnail = urlUitMediaKnoop(item.mediaThumbnail);
  if (mediaThumbnail) return mediaThumbnail;
  const content = item.contentEncoded || item.content || "";
  const imgMatch = String(content).match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch) return imgMatch[1];
  return null;
}

function haalFotoUitHtml($) {
  const og = $('meta[property="og:image"]').attr("content") || $('meta[property="og:image:secure_url"]').attr("content");
  if (og) return og.trim();
  const tw = $('meta[name="twitter:image"]').attr("content") || $('meta[name="twitter:image:src"]').attr("content");
  if (tw) return tw.trim();
  const link = $('link[rel="image_src"]').attr("href");
  if (link) return link.trim();
  return null;
}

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

// `route` is de foto-route die "Bron toevoegen" voor deze bron heeft vastgelegd (bron.foto.route). Zonder route, of
// als de route niets oplevert, geldt precies de gewone uitlezing hieronder: het standaardgedrag verandert niet.
function haalFotoUitItem($, el, fotoSelector, fotoAttribuut, baseUrl, route) {
  if (!el) return null;
  if (route && ITEM_ROUTES.includes(route)) {
    const viaRoute = haalFotoViaItemRoute($, el, fotoSelector || null, route, baseUrl);
    if (viaRoute) return viaRoute;
  }

  let imgEl;
  if (fotoSelector && typeof fotoSelector === "string" && fotoSelector.trim()) {
    const selector = fotoSelector.trim();
    imgEl = $(el).is(selector) ? $(el) : $(el).find(selector).first();
  } else {
    imgEl = $(el).find("img").first();
  }
  if (!imgEl || imgEl.length === 0) return null;

  const attributen =
    fotoAttribuut && typeof fotoAttribuut === "string" && fotoAttribuut.trim()
      ? [fotoAttribuut.trim()]
      : ["src", "data-src", "data-lazy-src", "data-original"];

  const bruikbaar = (waarde) => typeof waarde === "string" && waarde.trim() && !/^data:/i.test(waarde.trim());

  for (const naam of attributen) {
    const waarde = imgEl.attr(naam);
    if (bruikbaar(waarde)) return maakAbsoluut(waarde, baseUrl);
  }

  const srcset = imgEl.attr("srcset");
  if (typeof srcset === "string" && srcset.trim()) {
    const eerste = srcset.split(",")[0].trim().split(/\s+/)[0];
    if (bruikbaar(eerste)) return maakAbsoluut(eerste, baseUrl);
  }

  return null;
}

// ---------------------------------------------------------------------------
// ID-titels
// ---------------------------------------------------------------------------

const ID_TITEL_PATROON = /^(?:[a-z]{2,5}-\d{4}-\d+\s*[:\-].*|[a-z]{2,5}-\d{4}-\d+|ECLI:[A-Z]{2}:[A-Z]+:\d{4}:\d+)$/i;

function titelIsId(titel) {
  if (!titel) return true;
  const t = String(titel).trim();
  if (t.length < 3) return true;
  return ID_TITEL_PATROON.test(t);
}

function kiesRssTitel(item) {
  const titel = (item.title || "").trim();
  if (!titelIsId(titel)) return titel;

  const kandidaten = [item.description, item.summary, item.contentSnippet, item.content];
  for (const ruw of kandidaten) {
    if (!ruw) continue;
    const plat = String(ruw).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (plat.length < 10) continue;
    const zonderId = plat.replace(/^[a-z]{2,5}-\d{4}-\d+\s*[:\-]\s*/i, "").trim();
    if (zonderId.length >= 10) return zonderId.slice(0, 200);
  }
  return titel;
}

// ---------------------------------------------------------------------------
// RSS
// ---------------------------------------------------------------------------

function logRssDatums(bronId, items) {
  const perDag = new Map();
  for (const item of items) {
    const dag = kalenderdagAmsterdam(item.gepubliceerdOp);
    if (dag) perDag.set(dag, (perDag.get(dag) || 0) + 1);
  }
  if (perDag.size === 0) {
    console.log(`[${bronId}] RSS: ${items.length} items, geen leesbare datums.`);
    return;
  }
  const gesorteerd = [...perDag.entries()].sort();
  if (gesorteerd.length === 1) {
    console.log(`[${bronId}] RSS: ${items.length} items, alle op ${gesorteerd[0][0]} (${gesorteerd[0][1]}x).`);
  } else {
    const eerste = gesorteerd[0];
    const laatste = gesorteerd[gesorteerd.length - 1];
    console.log(`[${bronId}] RSS: ${items.length} items, van ${eerste[0]} (${eerste[1]}x) t/m ${laatste[0]} (${laatste[1]}x).`);
  }
}

// Bewaar ook lange RSS-inhoud. Een feed kan zowel een korte beschrijving
// als een apart content:encoded-veld bevatten. Gebruik de rijkste tekst.
function rssInhoud(item, selector) {
  function lees(waarde) {
    if (typeof waarde !== "string") return "";
    if (!/<[a-z][^>]*>/i.test(waarde)) return maakSchoneTekst(waarde);
    const $ = cheerio.load(waarde);
    $("script,style,noscript,template,iframe").remove();
    $("p,li,div,h1,h2,h3,h4,h5,h6,br,section,tr").after("\n");
    return $("body").text().split("\n").map(maakSchoneTekst).filter(Boolean).join("\n\n");
  }
  // Alleen na vergelijking met de originele artikelen instellen. Als de
  // structuur verdwijnt, valt dit bericht terug op de gewone artikelstap.
  if (selector) {
    for (const html of [item.contentEncoded, item["content:encoded"], item.content]) {
      if (typeof html !== "string" || !html.includes("<")) continue;
      const $ = cheerio.load(html);
      const blokken = $(selector).map((_, el) => lees($(el).html())).get().filter(Boolean);
      if (blokken.length >= 2 && blokken.some(b => b.length >= LIJSTTEKST_GENOEG_TEKENS)) {
        return { tekst: blokken.join("\n\n").slice(0, 150_000), rssTekstvak: true };
      }
    }
  }
  const beschrijving = lees(item.content || item.contentSnippet);
  const inhoud = lees(item.contentEncoded || item["content:encoded"]);
  const tekst = inhoud.length > beschrijving.length ? inhoud : beschrijving;
  return { tekst: tekst.slice(0, 150_000) };
}

async function parseerRssTekst(tekst, bron) {
  const { feed, hersteld } = await require("./rss-xml").leesFeed(maakRssParser, tekst);
  try {
    const items = (feed.items || []).map((item) => {
      const foto = haalFotoUitRssItem(item);
      const { tekst, rssTekstvak } = rssInhoud(item, bron.rssTekstSelector);
      const klok = require("./publicatietijd");
      const tijd = klok.leesTijd(item.pubDate || item.isoDate, item.isoDate || item.pubDate, "rss");
      if (bron.soort !== "agenda") {
        tijd.samenvatting = tekst;
        klok.corrigeerFeed(tijd, bron.rssKlok);
      }
      return {
        bronId: bron.id,
        bronNaam: bron.naam,
        categorie: bron.categorie,
        titel: kiesRssTitel(item),
        url: item.link || "",
        ...tijd,
        samenvatting: tekst,
        ...(rssTekstvak ? { rssTekstvak: true } : {}),
        ...(tekst.length >= LIJSTTEKST_GENOEG_TEKENS ? { tekstBron: "rss" } : {}),
        ...(foto ? { foto } : {}),
        opgehaaldOp: new Date().toISOString(),
      };
    });
    if (items.length > 0 && bron && bron.id) {
      logRssDatums(bron.id, items);
      if (hersteld) {
        require("./leesverslag").meldRssHerstel(bron.id);
        console.log("[" + bron.id + "] RSS: ingesloten HTML geïsoleerd, alle " + items.length + " berichten opnieuw gelezen.");
      }
    }
    return items;
  } catch {
    throw Object.assign(new Error("Fout bij het verwerken van RSS-berichten"), { rssStap: "berichtverwerking" });
  }
}

// ---------------------------------------------------------------------------
// Paginering
// ---------------------------------------------------------------------------

const MAX_PAGINAS = Number(process.env.MAX_PAGINAS || 10);
const PAGINA_PAUZE_MS = Number(process.env.PAGINA_PAUZE_MS || 500);

function tijdVan(iso) {
  const t = new Date(iso).getTime();
  return isNaN(t) ? null : t;
}

function lijstRichting(berichten, standaard) {
  const tijden = berichten.map((b) => tijdVan(b.gepubliceerdOp)).filter((t) => t !== null);
  let op = 0;
  let neer = 0;
  for (let i = 1; i < tijden.length; i++) {
    if (tijden[i] > tijden[i - 1]) op++;
    else if (tijden[i] < tijden[i - 1]) neer++;
  }
  return op > neer ? "oplopend" : neer > op ? "aflopend" : standaard;
}

function beschrijfDatumVerdeling(berichten) {
  const perDag = new Map();
  for (const b of berichten) {
    const dag = kalenderdagAmsterdam(b.gepubliceerdOp);
    if (dag) perDag.set(dag, (perDag.get(dag) || 0) + 1);
  }
  if (perDag.size === 0) return "geen datums";
  const gesorteerd = [...perDag.entries()].sort();
  if (gesorteerd.length <= 4) {
    return gesorteerd.map(([d, n]) => `${d} (${n}x)`).join(", ");
  }
  const eerste = gesorteerd[0];
  const laatste = gesorteerd[gesorteerd.length - 1];
  return `${eerste[0]} (${eerste[1]}x) t/m ${laatste[0]} (${laatste[1]}x)`;
}

function paginaVoorbij(bron, paginaBerichten, nu = Date.now()) {
  const metDatum = paginaBerichten.filter((b) => tijdVan(b.gepubliceerdOp) !== null);
  if (metDatum.length === 0) return "geen enkel bericht op deze pagina heeft een datum (zulke berichten worden toch geweerd)";

  const vandaag = vandaagAmsterdam();
  const eerste = metDatum[0];
  const laatste = metDatum[metDatum.length - 1];
  const eersteDag = kalenderdagAmsterdam(eerste.gepubliceerdOp);
  const laatsteDag = kalenderdagAmsterdam(laatste.gepubliceerdOp);

  if (bron.soort === "agenda") {
    const maxVooruit = bron.maxVooruitDagen || 0;
    const horizon = kalenderdagMinDagen(-maxVooruit);
    const richting = lijstRichting(metDatum, "oplopend");
    if (richting === "oplopend" && eersteDag > horizon) {
      return `agenda is voorbij het venster (eerste evenement op deze pagina: ${eersteDag}, horizon: ${horizon})`;
    }
    if (richting === "aflopend" && laatsteDag < vandaag) {
      return `agenda is voorbij het venster (laatste evenement op deze pagina: ${laatsteDag}, al voorbij)`;
    }
    return null;
  }

  const grensDag = kalenderdagMinDagen(vensterDagenVoor(bron));
  if (lijstRichting(metDatum, "aflopend") === "aflopend" && laatsteDag < grensDag) {
    return `berichten zijn ouder dan het nieuwsvenster (laatste op deze pagina: ${laatsteDag}, grens ${grensDag})`;
  }
  return null;
}

function vindVolgendePagina($, paginaUrl, huidigNummer, paginering) {
  if (paginering && paginering.soort === "geen") return null;

  const absoluut = (href) => {
    try {
      const u = new URL(href, paginaUrl);
      return ["http:", "https:"].includes(u.protocol) ? u.toString() : null;
    } catch {
      return null;
    }
  };

  if (paginering && paginering.soort === "patroon" && paginering.patroon) {
    return absoluut(paginering.patroon.replace("{n}", String(huidigNummer + 1)));
  }
  if (paginering && paginering.soort === "volgende-link" && paginering.selector) {
    const el = $(paginering.selector).first();
    const href = el.is("a[href]") ? el.attr("href") : el.find("a[href]").first().attr("href");
    return href ? absoluut(href) : null;
  }

  const relNext = $('link[rel~="next"], a[rel~="next"]').first().attr("href");
  if (relNext) return absoluut(relNext);

  const volgende = huidigNummer + 1;
  let gevonden = null;
  $("a[href]").each((_, a) => {
    if (gevonden) return;
    const href = $(a).attr("href");
    const abs = absoluut(href);
    if (!abs) return;
    const u = new URL(abs);
    const padMatch = u.pathname.match(/\/(?:page|pagina|p)\/(\d+)\/?$/i);
    const queryNummer = ["page", "pagina", "paged", "p"].map((k) => u.searchParams.get(k)).find((v) => v && /^\d+$/.test(v));
    if ((padMatch && Number(padMatch[1]) === volgende) || (queryNummer && Number(queryNummer) === volgende)) gevonden = abs;
  });
  return gevonden;
}

// Hoeveel pagina's de laatste leesronde van een bron las en hoeveel berichten pagina 1 had. De poort van "Bron
// toevoegen" gebruikt dit om pagina 1 met pagina 1 te vergelijken, en niet een heel archief met één pagina.
const paginaVerloop = new Map();

function paginaVerloopVan(bronId) {
  return paginaVerloop.get(bronId) || null;
}

function wisPaginaVerloop(bronId) {
  paginaVerloop.delete(bronId);
}

async function volgPaginas(bron, leesPagina, opties = {}) {
  // Een bron zonder datums (datumModus "eerste-gezien") leest alleen pagina 1: er is geen datum om op te stoppen,
  // en nieuw staat bovenaan (zie basis/eerste-gezien.js).
  const zonderDatums = bron.datumModus === "eerste-gezien";
  const { log = console, maxPaginas = zonderDatums ? 1 : MAX_PAGINAS, pauzeMs = PAGINA_PAUZE_MS, haal = haalOp } = opties;
  const alle = [];
  const gezienBerichtUrls = new Set();
  const bezocht = new Set();
  let paginaUrl = bron.url;
  let html = opties.eersteHtml !== undefined ? opties.eersteHtml : await haal(bron.url);
  let reden = null;
  let n = 1;
  let eerstePaginaAantal = null;

  for (; ; n++) {
    bezocht.add(paginaUrl);
    const $ = cheerio.load(html);
    let pagina;
    try {
      pagina = (await leesPagina($, paginaUrl, n)) || [];
    } catch (fout) {
      if (n === 1) throw fout;
      reden = `pagina ${n} lezen mislukte: ${fout.message}`;
      log.warn(`[${bron.id}] ${reden}. Doorgaan met de ${alle.length} berichten van de eerste ${n - 1} pagina('s).`);
      n--;
      break;
    }
    if (n === 1) eerstePaginaAantal = pagina.length;
    const sleutel = b => bron.soort === "agenda" ? b.url + "|" + kalenderdagAmsterdam(b.gepubliceerdOp) : b.url;
    const nieuw = pagina.filter((b) => b.url && !gezienBerichtUrls.has(sleutel(b)));
    nieuw.forEach((b) => gezienBerichtUrls.add(sleutel(b)));
    alle.push(...nieuw);

    log.log(`[${bron.id}] pagina ${n}: ${pagina.length} bericht(en), ${nieuw.length} nieuw; datums: ${beschrijfDatumVerdeling(pagina)}.`);

    if (pagina.length === 0) {
      if (n === 1) {
        const { controleerLijst, beschrijf } = require("./antwoord");
        controleerLijst(html);
        log.warn(`[${bron.id}] Geen bruikbare lijstitems op pagina 1 (${beschrijf(html)}).`);
      }
      reden = n === 1 ? "pagina 1 bevat geen berichten" : `pagina ${n} bevat geen berichten`;
      break;
    }
    if (nieuw.length === 0) {
      reden = `pagina ${n} bevat niets nieuws (waarschijnlijk dezelfde pagina als de vorige)`;
      break;
    }
    const voorbij = paginaVoorbij(bron, pagina);
    if (voorbij) {
      reden = voorbij;
      break;
    }
    if (n >= maxPaginas) {
      if (zonderDatums && opties.maxPaginas === undefined) {
        reden = "bron zonder datums: alleen pagina 1 wordt gelezen";
        break;
      }
      reden = `harde bovengrens van ${maxPaginas} pagina's bereikt (instelbaar met MAX_PAGINAS) — er zijn mogelijk nog meer berichten`;
      log.warn(`[${bron.id}] ${reden}.`);
      break;
    }

    const volgende = vindVolgendePagina($, paginaUrl, n, bron.paginering);
    if (!volgende) {
      reden = "geen volgende pagina";
      break;
    }
    if (bezocht.has(volgende)) {
      reden = `volgende pagina (${volgende}) is al gelezen`;
      break;
    }

    await nieuweWacht(pauzeMs);
    try {
      html = await haal(volgende, 2, { stil: true });
    } catch (fout) {
      if (/HTTP 404/.test(fout.message)) {
        reden = `pagina ${n + 1} bestaat niet (404): einde van de lijst`;
      } else {
        reden = `pagina ${n + 1} ophalen mislukte: ${fout.message}${oorzaakTekst(fout)}`;
        log.warn(`[${bron.id}] ${reden}. Doorgaan met de ${alle.length} berichten van de eerste ${n} pagina('s).`);
      }
      break;
    }
    paginaUrl = volgende;
  }

  log.log(`[${bron.id}] ${n} pagina('s) gelezen, ${alle.length} bericht(en); gestopt omdat: ${reden}.`);
  if (bron.id) paginaVerloop.set(bron.id, { paginas: n, eerstePagina: eerstePaginaAantal, totaal: alle.length });
  return { berichten: alle, paginas: n, reden };
}

// ---------------------------------------------------------------------------
// Artikeltekst
// ---------------------------------------------------------------------------

const ARTIKEL_TIMEOUT_MS = Number(process.env.ARTIKELTEKST_TIMEOUT_MS || 30_000);
const ARTIKEL_TOTAAL_TIMEOUT_MS = Number(process.env.ARTIKELTEKST_TOTAAL_TIMEOUT_MS || 90_000);
const ARTIKEL_PARALLEL = Number(process.env.ARTIKELTEKST_PARALLEL || 4);
const ARTIKEL_PAUZE_MS = Number(process.env.ARTIKELTEKST_PAUZE_MS || 2_500);
const ARTIKEL_MAX_SECONDEN = Number(process.env.ARTIKELTEKST_MAX_SECONDEN || 1_800);
const MAX_NETWERKFOUTEN_ACHTEREEN = Number(process.env.ARTIKELTEKST_MAX_NETWERKFOUTEN || 5);

// Afspraak 8: van 3.000 naar 6.000, zodat lange onderzoeksartikelen niet
// worden afgekapt voordat de AI de conclusie ziet.
const ARTIKEL_MAX_TEKENS = 6000;
const LIJSTTEKST_GENOEG_TEKENS = 600;
const MIN_BRUIKBARE_TEKST_TEKENS = 100;

const ARTIKEL_WEG =
  'script, style, noscript, svg, iframe, nav, footer, header, aside, form, button, select, ' +
  '[role="navigation"], [role="banner"], [role="contentinfo"], ' +
  ".breadcrumb, .breadcrumbs, .share, .social, .cookie, .cookies, #cookie, .related, .comments, .news-related-wrap";

const ARTIKEL_INHOUD_SELECTORS = [
  "body > .officiele-publicatie",
  ".text-content-section",
  ".aandachtstekst__tekst",
  ".entry-content",
  ".post-content",
  ".article-content",
  ".article-body",
  ".node__content",
  ".content-main",
  "article",
  '[role="main"]',
  "main",
  "#content",
  ".content",
];

function maakSchoneTekst(tekst) {
  return String(tekst || "").replace(ONZICHTBAAR, "").replace(/\s+/g, " ").trim();
}

function kortAf(tekst, max) {
  if (tekst.length <= max) return tekst;
  const stuk = tekst.slice(0, max);
  const laatsteSpatie = stuk.lastIndexOf(" ");
  return `${(laatsteSpatie > max - 150 ? stuk.slice(0, laatsteSpatie) : stuk).trim()}…`;
}

function stripDubbeleTitel(tekst, titel) {
  const t = maakSchoneTekst(titel);
  if (!t || t.length < 12) return tekst;
  const prefix = tekst.slice(0, t.length);
  if (prefix.toLowerCase() === t.toLowerCase()) {
    return tekst.slice(t.length).replace(/^[\s\-–—:.,;•·]+/, "").trim();
  }
  return tekst;
}

function haalTekstUitHtml(html, opties = {}) {
  if (!html || String(html).startsWith("%PDF-")) return null;
  const $ = cheerio.load(html);

  const speeltijden = opties.agenda ? require("./agendakaart").speelTijden($, opties.titel) : [];
  let foto = haalFotoUitHtml($);
  // Een vastgelegde detailroute (bron.foto.route) vult alleen aan waar de gewone uitlezing niets vond.
  if (!foto && opties.fotoRoute && DETAIL_ROUTES.includes(opties.fotoRoute)) {
    foto = haalFotoUitHtmlViaRoute($, opties.fotoRoute, { baseUrl: opties.baseUrl || null, detailSelector: opties.detailSelector || null });
  }

  const metaTeksten = [$('meta[property="og:description"]').attr("content"), $('meta[name="description"]').attr("content")]
    .map(maakSchoneTekst)
    .sort((a, b) => b.length - a.length);

  // De publicatie staat binnen een paginabreed formulier. Bewaar alleen
  // het document voordat navigatie en formulieren worden verwijderd.
  const publicatie = $("#broodtekst .officiele-publicatie").first();
  if (publicatie.length && /^https:\/\/zoek\.officielebekendmakingen\.nl\//.test(opties.baseUrl || "")) {
    $("body").empty().append(publicatie);
  }
  require("./artikelblokken").bereidArtikelVoor($);
  $(ARTIKEL_WEG).remove();
  // Eerst de witruimte uit de HTML-bron gelijkmaken, daarna alleen bij blokken een regeleinde.
  $("body").find("*").addBack().contents().each((_, n) => {
    if (n.type === "text") n.data = n.data.replace(/\s+/g, " ");
  });
  $("p, li, h1, h2, h3, h4, h5, h6, br, div, tr, section").after("\n");
  $("h1, h2, h3, h4, h5, h6").before("\n");

  const kandidaten = [];
  if (opties.detailSelector && typeof opties.detailSelector === "string" && opties.detailSelector.trim()) {
    kandidaten.push(opties.detailSelector.trim());
  }
  kandidaten.push(...ARTIKEL_INHOUD_SELECTORS);

  let tekst = null;
  for (const selector of kandidaten) {
    let langste = "";
    try {
      $(selector).each((_, el) => {
        const t = $(el).text().split("\n").map(maakSchoneTekst).filter(Boolean).join("\n\n");
        if (t.length > langste.length) langste = t;
      });
    } catch {
      continue;
    }
    if (langste.length >= MIN_BRUIKBARE_TEKST_TEKENS) {
      const schoon = opties.titel ? stripDubbeleTitel(langste, opties.titel) : langste;
      // maxTekens: alleen de prioriteitsfunctie van NH-ANP geeft dit mee; zonder blijft het 6.000.
      tekst = kortAf(schoon, opties.maxTekens || ARTIKEL_MAX_TEKENS);
      break;
    }
  }
  if (!tekst && metaTeksten[0] && metaTeksten[0].length >= MIN_BRUIKBARE_TEKST_TEKENS) {
    const schoon = opties.titel ? stripDubbeleTitel(metaTeksten[0], opties.titel) : metaTeksten[0];
    tekst = kortAf(schoon, opties.maxTekens || ARTIKEL_MAX_TEKENS);
  }

  if (!tekst && !foto && !speeltijden.length) return null;
  return {
    ...(speeltijden.length ? { speeltijden } : {}),
    tekst: tekst || "",
    methode: tekst ? "artikel" : "alleen-foto",
    ...(foto ? { foto } : {}),
  };
}

async function haalRechtspraakTekst(url, maxTekens = ARTIKEL_MAX_TEKENS) {
  const match = String(url).match(/[?&]id=(ECLI:[^&]+)/);
  if (!match) return null;
  const ecli = decodeURIComponent(match[1]);
  const apiUrl = `https://data.rechtspraak.nl/uitspraken/content?id=${encodeURIComponent(ecli)}`;
  try {
    const xml = await haalOp(apiUrl, 2, { stil: true });
    const $ = cheerio.load(xml, { xmlMode: true });
    const volledig = $("uitspraak").text().replace(/\s+/g, " ").trim();
    const indicatie = $("inhoudsindicatie").text().replace(/\s+/g, " ").trim();
    const tekst = volledig.length >= MIN_BRUIKBARE_TEKST_TEKENS ? volledig : indicatie;
    if (!tekst || tekst.length < MIN_BRUIKBARE_TEKST_TEKENS) return null;
    return { tekst: kortAf(tekst, maxTekens), methode: "artikel" };
  } catch (fout) {
    console.log(`[rechtspraak] Kon ${apiUrl} niet ophalen: ${fout.message}`);
    return null;
  }
}

function metTijdslimiet(belofte, ms, melding) {
  belofte.catch(() => {});
  let timer;
  const limiet = new Promise((_, afwijzen) => {
    timer = setTimeout(() => afwijzen(new Error(melding)), ms);
  });
  return Promise.race([belofte, limiet]).finally(() => clearTimeout(timer));
}

async function haalArtikelTekst(url, opties = {}) {
  if (!url || /\.(pdf|docx?|xlsx?|pptx?|zip|jpe?g|png|gif)(\?|#|$)/i.test(url)) return null;

  if (/rechtspraak\.nl\/(?:uitspraak|inziendocument)\?/.test(url)) {
    const resultaat = await haalRechtspraakTekst(url, opties.maxTekens || ARTIKEL_MAX_TEKENS);
    if (resultaat) return resultaat;
  }

  try {
    const html = await metTijdslimiet(
      haalOp(url, 2, { stil: true, timeoutMs: ARTIKEL_TIMEOUT_MS }),
      ARTIKEL_TOTAAL_TIMEOUT_MS,
      `timeout na ${ARTIKEL_TOTAAL_TIMEOUT_MS / 1000}s bij het ophalen van ${url}`
    );
    const resultaat = haalTekstUitHtml(html, { baseUrl: url, ...opties });
    require("./antwoord").controleerArtikel(html, resultaat);
    if (!resultaat) {
      console.log(`[tekst] Geen bruikbare tekst of foto op ${url} (HTML: ${html.length} tekens).`);
    }
    return resultaat;
  } catch (fout) {
    console.log(`[tekst] Kon ${url} niet ophalen: ${fout.message}${oorzaakTekst(fout)}`);
    throw fout;
  }
}

function hostVan(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "onbekend";
  }
}

// Dezelfde keuze bij ontdekking en in de dagelijkse tekststap.
function rssVolstaat(b, selector, grens = LIJSTTEKST_GENOEG_TEKENS) {
  return b.tekstBron === "rss" && b.rssTekstvak === true && !!b.foto && !b.detailSelector && !selector &&
    (b.samenvatting || "").length >= grens &&
    !/(?:…|\.{3}|lees (?:meer|verder)|read more|continue reading)[\s»›→.]*$/i.test(b.samenvatting);
}

async function vulBerichtenAanMetTekst(berichten, opties = {}) {
  const {
    nietOphalen = () => false,
    haalTekst = haalArtikelTekst,
    log = console,
    lijsttekstGenoeg = LIJSTTEKST_GENOEG_TEKENS,
    parallel = ARTIKEL_PARALLEL,
    pauzeMs = ARTIKEL_PAUZE_MS,
    maxSeconden = ARTIKEL_MAX_SECONDEN,
    detailSelectorVoor = null,
    // De vastgelegde foto-route van de bron van een bericht (bron.foto.route); zonder deze optie verandert er niets.
    fotoRouteVoor = null,
    // Geen afkapping op ARTIKEL_MAX_TEKENS (6.000): nh-anp.js geeft dit mee voor het nieuws, zodat de
    // agenda-stap de volledige tekst ziet. Zonder blijft het zoals het was.
    maxTekens = null,
  } = opties;

  const perBron = {};
  const stat = (id) => (perBron[id] ||= { totaal: 0, metTekst: 0, metFoto: 0, opgehaald: 0, geenTekst: 0, fouten: 0, overgeslagen: 0 });

  const perHost = new Map();
  for (const b of berichten) {
    const tekstGenoeg = (b.samenvatting || "").length >= lijsttekstGenoeg;
    const heeftFoto = Boolean(b.foto);
    const rss = b.tekstBron === "rss";
    const selector = b.detailSelector || detailSelectorVoor?.(b);
    if (rss ? rssVolstaat(b, selector, lijsttekstGenoeg) : tekstGenoeg && heeftFoto && !selector) {
      if (rss) {
        const s = stat(b.bronId);
        s.rssZonderVerzoek = (s.rssZonderVerzoek || 0) + 1;
      }
      if (!b.tekstBron) b.tekstBron = "lijst";
      continue;
    }
    if (nietOphalen(b)) {
      if (!b.tekstBron) b.tekstBron = "lijst";
      continue;
    }
    const host = hostVan(b.url);
    if (!perHost.has(host)) perHost.set(host, []);
    perHost.get(host).push(b);
  }

  const einde = Date.now() + maxSeconden * 1000;
  let tijdOp = false;

  async function verwerkHost(host, lijst) {
    let netwerkFoutenAchtereen = 0;
    let hostGestopt = false;
    let alleenVerbinding = true;
    const oorzakenReeks = new Set();
    for (let i = 0; i < lijst.length; i++) {
      const b = lijst[i];
      const s = stat(b.bronId);
      if (hostGestopt) {
        s.overgeslagen++;
        if (opties.bronVoor?.(b)?.soort === "agenda") b.detailUitgesteld = true;
        if (alleenVerbinding) {
          b.detailUitgesteld = true;
          s.naVerbindingsstop = (s.naVerbindingsstop || 0) + 1;
        }
        if (!b.tekstBron) b.tekstBron = "lijst";
        continue;
      }
      if (Date.now() > einde) {
        tijdOp = true;
        s.overgeslagen++;
        if (opties.bronVoor?.(b)?.soort === "agenda") b.detailUitgesteld = true;
        if (!b.tekstBron) b.tekstBron = "lijst";
        continue;
      }
      try {
        const detailSelector =
          b.detailSelector ?? (typeof detailSelectorVoor === "function" ? detailSelectorVoor(b) : null);
        const fotoRoute = b.fotoRoute ?? (typeof fotoRouteVoor === "function" ? fotoRouteVoor(b) : null);
        const bron = opties.bronVoor?.(b);
        const leesTekst = bron?.ophaalroute === "chromium"
          ? (url, instellingen) => require("./chromium-ophalen").metChromium(bron, sessie => sessie.haalTekst(url, instellingen))
          : haalTekst;
        const uit = await leesTekst(b.url, { titel: b.titel, ...(bron?.soort === "agenda" ? { agenda: true } : {}), detailSelector, ...(fotoRoute ? { fotoRoute } : {}), ...(maxTekens ? { maxTekens } : {}) });
        netwerkFoutenAchtereen = 0;
        alleenVerbinding = true;
        oorzakenReeks.clear();
        if (uit?.speeltijden) b.speeltijden = uit.speeltijden;
        if (uit && uit.foto && !b.foto) {
          b.foto = uit.foto;
        }
        if (uit && uit.tekst && uit.tekst.length > (b.samenvatting || "").length) {
          b.samenvatting = uit.tekst;
          b.tekstBron = "artikel";
          s.opgehaald++;
        } else {
          if (!b.tekstBron) b.tekstBron = "lijst";
          s.geenTekst++;
        }
      } catch (fout) {
        s.fouten++;
        if (b.tekstBron === "rss" && b.samenvatting) s.rssNaFout = (s.rssNaFout || 0) + 1;
        const label = foutLabel(fout);
        const meting = require("./verbinding").verbindingsfout(fout);
        if (meting?.netwerk.length) {
          s.verbindingssignalen = [...new Set([...(s.verbindingssignalen || []), ...meting.netwerk])];
        }
        s.foutredenen ||= {};
        s.foutredenen[label] = (s.foutredenen[label] || 0) + 1;
        // Alleen een aantoonbare verbindingsfout. HTTP-antwoorden (ook 403 en 429)
        // vallen buiten dit herstel, net als een ontbrekende selector.
        const codes = fout.cause?.errors?.length ? fout.cause.errors.map(e => e.code) : [fout.cause?.code || fout.code];
        const verbinding = codes.every(code => /^(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|SOCKET))$/.test(code));
        if (!fout.status && !fout.blokkade && !/HTTP \d{3}/i.test(fout.message) &&
            (verbinding || fout.name === "AbortError" || /^timeout na /i.test(fout.message))) b.detailVerbindingMislukt = true;
        if (!b.tekstBron) b.tekstBron = "lijst";
        if (s.fouten <= 5) log.warn(`[${b.bronId}] Tekst/foto ophalen mislukt voor ${b.url}: ${fout.message}${oorzaakTekst(fout)} — het bericht gaat door met de lijstgegevens.`);
        // Een stop na uitsluitend verbindingsfouten laat nog niet bezochte
        // URL's in aanmerking komen. Geen extra poging bij HTTP of TLS.
        if (isNetwerkFout(fout) || b.detailVerbindingMislukt) {
          netwerkFoutenAchtereen++;
          oorzakenReeks.add(label);
          alleenVerbinding = alleenVerbinding && !!b.detailVerbindingMislukt;
        } else {
          netwerkFoutenAchtereen = 0;
          oorzakenReeks.clear();
          alleenVerbinding = true;
        }
        if (netwerkFoutenAchtereen >= MAX_NETWERKFOUTEN_ACHTEREEN) {
          hostGestopt = true;
          log.warn(`[${b.bronId}] ${MAX_NETWERKFOUTEN_ACHTEREEN} mislukte artikelverzoeken achter elkaar bij ${host} (${[...oorzakenReeks].join(", ")}). De overige berichten houden hun lijstgegevens.`);
        }
      }
      if (i < lijst.length - 1 && !hostGestopt) await nieuweWacht(pauzeMs);
    }
  }

  const wachtrij = [...perHost.entries()];
  const werkers = Array.from({ length: Math.max(1, Math.min(parallel, wachtrij.length)) }, async () => {
    while (wachtrij.length > 0) {
      const [host, lijst] = wachtrij.shift();
      await verwerkHost(host, lijst);
    }
  });
  await Promise.all(werkers);
  if (tijdOp) log.warn(`De tekststap stopte na ${maxSeconden}s; de overige berichten houden hun lijstgegevens.`);

  for (const b of berichten) {
    const s = stat(b.bronId);
    s.totaal++;
    if (["artikel", "rss"].includes(b.tekstBron) && (b.samenvatting || "").length >= MIN_BRUIKBARE_TEKST_TEKENS) s.metTekst++;
    if (b.foto) s.metFoto++;
  }
  return { perBron, tijdOp };
}

function tekstDekkingTekst(s) {
  return `${s.metTekst} van ${s.totaal} met artikeltekst`;
}

function tekstStatistiekRegel(s) {
  const uitLijst = Math.max(0, s.totaal - s.opgehaald);
  const delen = [`${s.opgehaald} van de berichtpagina`];
  if (uitLijst > 0) delen.push(`${uitLijst} uit de lijst`);
  if (s.geenTekst) delen.push(`${s.geenTekst} pagina('s) zonder bruikbare tekst`);
  if (s.fouten) delen.push(`${s.fouten} mislukt` + (s.foutredenen ? " (" + beschrijfFouten(s.foutredenen) + ")" : ""));
  if (s.overgeslagen) delen.push(`${s.overgeslagen} overgeslagen`);
  if (s.rssZonderVerzoek) delen.push(s.rssZonderVerzoek + " met RSS-tekst en foto zonder artikelverzoek");
  if (s.rssNaFout) delen.push(s.rssNaFout + " met RSS-tekst na artikeluitval");
  if (s.naVerbindingsstop) delen.push(`${s.naVerbindingsstop} na verbindingsuitval`);
  if (s.metFoto) delen.push(`${s.metFoto} met foto`);
  return `${s.metTekst} van ${s.totaal} met artikeltekst (${delen.join(", ")})`;
}

module.exports = {
  haalOp,
  paginaVerloopVan,
  wisPaginaVerloop,
  zetHostRoute,
  gelukteRoute,
  gelukteHosts,
  wisHostRoutes,
  blokkadeVoor,
  startResponsCache,
  stopResponsCache,
  isNetwerkFout,
  parseerRssTekst,
  rssVolstaat,
  oorzaakTekst,
  probeerKetenTeRepareren,
  haalOpMetCookies,
  haalDatumUitTekst,
  haalDatumZonderJaar,
  haalDatumBereik,
  leesDatumEnEinde,
  agendaUitDatums,
  parseerDatumTekst,
  GEBRUIKERSAGENT,
  ANHP_USER_AGENT,
  controleerWachttijd,
  onthoudWachttijd,
  TZ,
  MAX_LEEFTIJD_DAGEN,
  IBABS_VENSTER_DAGEN,
  vensterDagenVoor,
  metInhaalvenster,
  AGENDA_MAX_VERLEDEN_DAGEN,
  AGENDA_MAX_VOORUIT_DAGEN,
  kalenderdagAmsterdam,
  vandaagAmsterdam,
  dagVerschil,
  kalenderdagMinDagen,
  binnenLeeftijdsgrens,
  binnenAgendaVenster,
  binnenVenster,
  beginNieuwsVenster,
  leeftijdInDagen,
  volgPaginas,
  haalDatumUitUrlPad,
  paginaVoorbij,
  vindVolgendePagina,
  MAX_PAGINAS,
  haalTekstUitHtml,
  stripDubbeleTitel,
  haalArtikelTekst,
  haalRechtspraakTekst,
  vulBerichtenAanMetTekst,
  tekstDekkingTekst,
  tekstStatistiekRegel,
  haalFotoUitRssItem,
  haalFotoUitHtml,
  haalFotoUitItem,
  maakAbsoluut,
  ARTIKEL_MAX_TEKENS,
  LIJSTTEKST_GENOEG_TEKENS,
  MIN_BRUIKBARE_TEKST_TEKENS,
  ID_TITEL_PATROON,
  titelIsId,
  kiesRssTitel,
};
