// script.js — front-end logica
//
// Leest statische JSON-bestanden die de GitHub Actions-workflows verversen:
//   data/<map>/berichten.json     de nieuwsstroom (ANHP, elk half uur)
//   data/<map>/agenda.json        de weekagenda (ANHP, elk half uur)
//   data/<map>/status.json   laatste ANHP-run en bronstatus (voor de statusregel)
//   data/<map>/dossiers.json  de dossiers van die gemeente (onderwerpen waar vaak over is bericht);
//                           de tab en het dossierblok verschijnen pas als het
//                           veld "modus" op "aan" staat (NHANP_DOSSIER_MODUS)
//   data/<map>/teksten/JJJJ-MM-DD.json   de volledige teksten per publicatiedag
//                           (14 dagen); de pop-up laadt het bestand van de dag
//                           van het bericht pas als je het bericht opent
//   gemeenten.json          de gemeenten van het gemeentemenu (eenmalig geladen)
//
// De tabs verversen zichzelf elke 5 minuten zolang de pagina zichtbaar is.
//
// Opzet (ANHP, indeling van het ANP-nieuwsscherm, 2026-10-30):
//  - Nieuwsdienst: een kolom van 20rem per tag plus een totaalkolom (naar het ANP).
//    Elke kolom heeft een zoek-icoon (opent een eigen zoekveld) en een menu (⋮) en
//    toont standaard de laatste drie dagen
//    (zoeken doorzoekt alles, "Oudere berichten" laat de rest zien). Dubbel
//    nieuws staat als één bericht met "ook gemeld door"; berichten over dezelfde
//    zaak (zelfde adres, ECLI, zaaknummer) verwijzen naar elkaar. Alerts staan
//    in een rode of oranje regel bovenaan. Kolommen zijn aan en uit te zetten
//    (wordt onthouden); op een telefoon kies je één kolom met tabs.
//  - Agenda: "‹ Vandaag ›" en zeven dagkolommen (maandag tot en met zondag; op
//    een telefoon onder elkaar). Wat het agendafilter wegliet staat achter de
//    kleine knop "+N gefilterd" (of #agenda?alles=1). Een T bij een agendapunt
//    opent het bericht erover.
//  - Week en agendafilter staan in de url (#agenda?week=1&alles=1).
//  - Bericht: een klik op een kop (of op een T bij een agendapunt, of op een
//    "zie ook") opent het bericht in een pop-up naast de stroom, zoals bij het
//    ANP: kop, meta-regel, tekst en een zijbalk met vorige/volgende, print, mail,
//    versies, tags en gerelateerde berichten. Esc, de sluitknop of een klik
//    naast de pop-up sluit hem.
//  - Gemeentemenu (Nieuwsdienst, Agenda en Dossiers): "Gemeente: Alles" bovenaan, met alle
//    gemeenten uit gemeenten.json. De keuze geldt voor alle drie de tabs en wordt onthouden.
//    Dossiers zijn per gemeente (veld gemeente in elk dossier); bij "Alles" staan ze allemaal in de lijst.
//    Een bericht of agendapunt hoort bij een gemeente als de kop, plaats of tekst de
//    gemeente of een van haar plaatsen noemt, of als de bron aan de gemeente gekoppeld is
//    (met "*" in gemeenten.json aan alle gemeenten).
//  - escapeHtml escapet ook aanhalingstekens; links zijn alleen http(s).

const TIJDZONE = "Europe/Amsterdam";
const TABS = ["nieuwsdienst", "recht", "agenda", "dossiers", "bronstatus"];
const VERVERS_MS = 5 * 60 * 1000;
const VEROUDERD_MINUTEN = 90;

const ZOEK_SVG =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>';
const MENU_SVG =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>';
const PIJL_SVG =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z"/></svg>';
const KLOK_SVG =
  '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" focusable="false">'
  + '<circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/>'
  + '<path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

const SVG_OMHOOG =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z"/></svg>';
const SVG_OMLAAG =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z"/></svg>';
const SVG_PRINT =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-1-9H6v4h12V3z"/></svg>';
const SVG_MAIL =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/></svg>';
const SVG_SLUIT =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';

// Voorkeuren in de browser. Mag falen (privé-modus, geblokkeerde opslag).
// De sleutels heetten tot december 2026 zanp-<naam>; nu nhanp-<naam>. Heeft een bezoeker nog een waarde onder de
// oude sleutel, dan nemen we die één keer over onder de nieuwe, zodat niemand zijn kolommen, weggeklikte alerts
// of gekozen gemeente kwijtraakt. TIJDELIJK: deze overname kan weg als de oude sleutels niet meer voorkomen.
function leesOpslag(sleutel, standaard) {
  try {
    let waarde = window.localStorage.getItem(sleutel);
    if (waarde === null && sleutel.startsWith("nhanp-")) {
      const oudeSleutel = "zanp-" + sleutel.slice("nhanp-".length);
      waarde = window.localStorage.getItem(oudeSleutel);
      if (waarde !== null) {
        window.localStorage.setItem(sleutel, waarde);
        window.localStorage.removeItem(oudeSleutel);
      }
    }
    return waarde === null ? standaard : JSON.parse(waarde);
  } catch {
    return standaard;
  }
}

function bewaarOpslag(sleutel, waarde) {
  try {
    window.localStorage.setItem(sleutel, JSON.stringify(waarde));
  } catch {
    /* niet erg: de voorkeur geldt dan alleen voor dit bezoek */
  }
}

const state = {
  bronstatus: null, // uit bronstatus.json
  berichten: [],
  zichtbaar: [], // berichten na het samenvoegen van dubbel nieuws
  perGroep: new Map(),
  rubrieken: [],
  alertModus: "log",
  berichtenGegenereerdOp: null,
  agenda: [],
  agendaPerId: new Map(),
  overigeJubilea: new Map(),
  status: null,
  agendaOffset: 0,
  agendaDag: null, // dag waar de agenda naartoe moet scrollen, eenmalig
  agendaRubriek: "",
  agendaToonAlles: false,
  zoek: {}, // kolomcode -> zoektekst
  zoekOpen: new Set(), // kolommen waar het zoekveld open staat
  oudere: new Set(), // kolommen waar ook de berichten van vóór de laatste drie dagen staan
  mobileKolom: "ALL",
  kolommenUit: new Set(leesOpslag("nhanp-kolommen-uit", [])),
  weggeklikt: new Set(leesOpslag("nhanp-alerts-weg", [])),
  bezoekStart: leesOpslag("nhanp-laatst-bezocht", null),
  actieveTab: "nieuwsdienst",
  recht: [], // uitspraken uit data/regio/recht.json
  dossiers: null, // inhoud van data/<map>/dossiers.json
  dossierOpen: null, // id van het dossier dat in de tab open staat
  popup: null, // { id, kolom } zolang de pop-up open staat
  cameraReeksen: [], // reeksen van cameratoezicht (uit berichten.json), voor de pop-up
  gemeente: leesOpslag("nhanp-gemeente", "alles"), // gekozen gemeente-id, of "alles"
  gemeenten: { lijst: [], negeer: [], bronnen: {} }, // uit gemeenten.json
};

// ---------------------------------------------------------------------------
// Algemene hulpfuncties
// ---------------------------------------------------------------------------

// De gegevens van de gemeente die de site toont: data/<gemeente>/.
// Elke gemeente en de regio hebben een eigen map; data/mappen.json zegt welke er zijn.
async function laadSamen(bestand) {
  const mappen = await laadJson("data/mappen.json");
  const delen = await Promise.all(mappen.map((m) => laadJson(`data/${m}/${bestand}`).catch(() => null)));
  // P2000 heeft een eigen map (p2000/) en eigen workflow; alleen de berichten doen mee.
  const p2000 = bestand === "berichten.json" ? await laadJson("p2000/data/berichten.json").catch(() => null) : null;
  // regio eerst: bij dezelfde url wint die (oude regioberichten staan nog even in gemeentemappen)
  const goed = mappen.map((m, i) => [m, delen[i]]).filter(([, d]) => d).sort((a, b) => (b[0] === "regio") - (a[0] === "regio")).map(([, d]) => d);
  if (p2000 && goed.length) goed.push(p2000);
  if (!goed.length && bestand !== "status.json") throw new Error(`${bestand} kon niet geladen worden`);
  const samen = goed.length ? goed.reduce(voegSamen) : {};
  if (bestand === "status.json") {
    const controle = await laadJson("data/runcontrole.json").catch(() => null);
    const achterstand = new Set(Array.isArray(controle?.achterstand) ? controle.achterstand : []);
    samen.perGemeente = mappen.map((naam, i) => ({
      naam, tijd: delen[i]?.gegenereerdOp, gemist: achterstand.has(naam), reden: controle?.redenen?.[naam],
      uitgesteld: delen[i]?.laatsteRun?.browserUitgesteld || [],
    }));
    for (const naam of achterstand) {
      if (!mappen.includes(naam)) samen.perGemeente.push({ naam, gemist: true, reden: controle?.redenen?.[naam], uitgesteld: [] });
    }
  }
  return samen;
}

function voegSamen(a, b, sleutel) {
  if (Array.isArray(a) && Array.isArray(b)) {
    const kenmerk = (x) => (x && typeof x === "object" ? (x.url ? `${x.url}|${x.versie || x.startDag || ""}` : x.id || x.code || JSON.stringify(x)) : x);
    const gezien = new Set(a.map(kenmerk));
    const uit = [...a, ...b.filter((x) => !gezien.has(kenmerk(x)))];
    return sleutel === "berichten" ? uit.sort((x, y) => String(y.tijd).localeCompare(String(x.tijd))) : uit;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const uit = { ...a };
    for (const k of Object.keys(b)) uit[k] = k in a ? voegSamen(a[k], b[k], k) : b[k];
    return uit;
  }
  if (sleutel === "gegenereerdOp") return String(a) > String(b) ? a : b;
  return a ?? b;
}

async function laadJson(pad) {
  // "no-cache": de browser vraagt de server of het bestand veranderd is en
  // krijgt anders een snelle 304 terug. Zo kost verversen elke 5 minuten weinig.
  const response = await fetch(pad, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Kon ${pad} niet laden (HTTP ${response.status})`);
  return response.json();
}

function escapeHtml(tekst) {
  return String(tekst ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Alleen http(s)-links; alles anders (javascript:, data:) wordt "#".
function veiligeUrl(url) {
  try {
    const u = new URL(url, window.location.href);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "#";
  } catch {
    return "#";
  }
}

function formatteerDatum(isoTekst) {
  if (!isoTekst) return "datum onbekend";
  const datum = new Date(isoTekst);
  if (isNaN(datum.getTime())) return "datum onbekend";

  const tijdInAmsterdam = datum.toLocaleTimeString("nl-NL", {
    timeZone: TIJDZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const isMiddernacht = tijdInAmsterdam === "00:00";

  const opties = {
    day: "numeric",
    month: "short",
    timeZone: TIJDZONE,
  };
  if (!isMiddernacht) {
    opties.hour = "2-digit";
    opties.minute = "2-digit";
  }
  return datum.toLocaleString("nl-NL", opties);
}

// Kalenderdag (JJJJ-MM-DD) op de Amsterdamse klok.
function dagVan(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString("sv-SE", { timeZone: TIJDZONE });
}

function vandaagDag() {
  return dagVan(new Date().toISOString());
}

function tijdVan(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("nl-NL", { timeZone: TIJDZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

function dagPlus(dag, aantal) {
  const d = new Date(`${dag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + aantal);
  return d.toISOString().slice(0, 10);
}

function datumKort(dag) {
  return new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", timeZone: "UTC" });
}

function dagMetWeekdag(dag) {
  return new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function dagLabel(dag) {
  const vandaag = vandaagDag();
  if (dag === vandaag) return "Vandaag";
  if (dag === dagPlus(vandaag, -1)) return "Gisteren";
  return dagMetWeekdag(dag);
}

function maandagVan(dag) {
  const d = new Date(`${dag}T12:00:00Z`);
  return dagPlus(dag, -((d.getUTCDay() + 6) % 7));
}

function isoWeekNummer(dag) {
  const d = new Date(`${dag}T12:00:00Z`);
  const donderdag = new Date(d);
  donderdag.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
  const jaarStart = new Date(Date.UTC(donderdag.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((donderdag - jaarStart) / 86400000 - 3 + ((jaarStart.getUTCDay() + 6) % 7)) / 7);
}

function minutenVan(iso) {
  const [u, m] = tijdVan(iso).split(":").map(Number);
  return u * 60 + m;
}

function foutmeldingHtml(fout, onderwerp) {
  return `<p class="foutmelding">${escapeHtml(onderwerp)} kon niet geladen worden: ${escapeHtml(fout.message)}</p>`;
}

function nogGeenDataHtml(fout, bericht) {
  // Voor de eerste workflow-run bestaat het bestand nog niet (HTTP 404).
  if (/404/.test(fout.message)) return `<p class="leeg">${escapeHtml(bericht)}</p>`;
  return foutmeldingHtml(fout, "De gegevens");
}

// ---------------------------------------------------------------------------
// Tabs en url
// ---------------------------------------------------------------------------

// Telefoon en desktop delen de data, acties, filters en geopende berichten.
const mobiel = globalThis.anhpMobiel;

function parseHash() {
  const h = window.location.hash.slice(1);
  const i = h.indexOf("?");
  return { tab: i < 0 ? h : h.slice(0, i), params: new URLSearchParams(i < 0 ? "" : h.slice(i + 1)) };
}

function schrijfHash() {
  const p = new URLSearchParams();
  if (state.actieveTab === "agenda") {
    if (state.agendaOffset) p.set("week", String(state.agendaOffset));
    if (state.agendaRubriek) p.set("r", state.agendaRubriek);
    if (state.agendaToonAlles) p.set("alles", "1");
  }
  const tekst = p.toString();
  history.replaceState(null, "", `#${state.actieveTab}${tekst ? `?${tekst}` : ""}`);
}

function pasParamsToe(tab, params) {
  if (tab === "agenda") {
    const week = Number(params.get("week"));
    state.agendaOffset = Number.isInteger(week) ? Math.max(-104, Math.min(104, week)) : 0;
    state.agendaRubriek = params.get("r") || "";
    state.agendaToonAlles = params.get("alles") === "1";
  }
}

function toonTab(naam, opties = {}) {
  const gekozen = TABS.includes(naam) && (naam !== "dossiers" || dossiersAan()) ? naam : "nieuwsdienst";
  if (state.actieveTab === "nieuwsdienst" && gekozen !== state.actieveTab) mobiel?.bewaarPosities();
  state.actieveTab = gekozen;
  for (const tab of TABS) {
    const knop = document.getElementById(`tab-${tab}`);
    const paneel = document.getElementById(`paneel-${tab}`);
    const actief = tab === gekozen;
    knop.setAttribute("aria-selected", actief ? "true" : "false");
    knop.tabIndex = actief ? 0 : -1;
    paneel.hidden = !actief;
  }
  const kiezer = document.getElementById("kolommenkiezer");
  if (kiezer) kiezer.hidden = gekozen !== "nieuwsdienst";
  zetGemeenteKiezerZichtbaar();
  mobiel?.tab();
  if (opties.schrijfHash !== false) schrijfHash();
}

function koppelTabs() {
  const knoppen = TABS.map((t) => document.getElementById(`tab-${t}`));
  knoppen.forEach((knop, index) => {
    knop.addEventListener("click", () => toonTab(knop.dataset.tab));
    knop.addEventListener("keydown", (e) => {
      const vooruit = e.key === "ArrowRight" || e.key === "ArrowDown";
      const terug = e.key === "ArrowLeft" || e.key === "ArrowUp";
      if (!vooruit && !terug) return;
      e.preventDefault();
      // De tab Dossiers is verborgen zolang de dossiers niet aan staan.
      const zichtbaar = knoppen.filter((k) => !k.hidden);
      const nu = Math.max(0, zichtbaar.indexOf(knop));
      const volgende = (nu + (vooruit ? 1 : -1) + zichtbaar.length) % zichtbaar.length;
      toonTab(zichtbaar[volgende].dataset.tab);
      zichtbaar[volgende].focus();
    });
  });
  window.addEventListener("hashchange", () => {
    const { tab, params } = parseHash();
    pasParamsToe(tab, params);
    toonTab(tab, { schrijfHash: false });
    if (tab === "nieuwsdienst") renderWire();
    if (tab === "agenda") renderAgenda();
    if (tab === "recht") renderRecht();
  });
  const { tab, params } = parseHash();
  pasParamsToe(tab, params);
  toonTab(tab, { schrijfHash: false });
}

// ---------------------------------------------------------------------------
// Gemeentemenu
// ---------------------------------------------------------------------------

const GEMEENTE_ALLES = "alles";
const GEEN_GEMEENTEN = new Set();
let gemeenteCache = new WeakMap(); // bericht of agendapunt -> Set met gemeente-id's

function escapeRegExp(tekst) {
  return String(tekst).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Leest gemeenten.json. Een gemeente telt als genoemd bij de naam of een van haar
// plaatsen, los van een letter ervoor of erna (Alkmaar, Alkmaarse, niet Alkmaarder
// of Hoogkarspel). Hoofdlettergevoelig: Edam is een plaats, edam een kaas.
function zetGemeenten(data) {
  const lijst = data && Array.isArray(data.gemeenten) ? data.gemeenten.filter((g) => g && g.id && g.naam) : [];
  const negeer = data && Array.isArray(data.negeer) ? data.negeer : [];
  const bronnen = data && data.bronnen && typeof data.bronnen === "object" ? data.bronnen : {};
  state.gemeenten = {
    lijst: lijst.map((g) => {
      const namen = [...new Set([g.naam, ...(Array.isArray(g.plaatsen) ? g.plaatsen : [])].map(String).filter(Boolean))]
        .sort((a, b) => b.length - a.length)
        .map(escapeRegExp);
      return {
        id: String(g.id),
        naam: String(g.naam),
        regex: new RegExp(`(?<![\\p{L}\\p{N}])(?:${namen.join("|")})(?:se)?(?![\\p{L}\\p{N}])`, "u"),
      };
    }),
    negeer: negeer.map((n) => new RegExp(escapeRegExp(n), "gi")),
    bronnen,
  };
  gemeenteCache = new WeakMap();
  if (state.gemeente !== GEMEENTE_ALLES && !state.gemeenten.lijst.some((g) => g.id === state.gemeente)) {
    state.gemeente = GEMEENTE_ALLES;
  }
}

function gemeentenVan(item) {
  if (!state.gemeenten.lijst.length) return GEEN_GEMEENTEN;
  const bekend = gemeenteCache.get(item);
  if (bekend) return bekend;
  const gevonden = new Set();
  if (Array.isArray(item.gemeenten)) {
    for (const id of item.gemeenten) if (state.gemeenten.lijst.some((g) => g.id === String(id))) gevonden.add(String(id));
    gemeenteCache.set(item, gevonden);
    return gevonden;
  }
  let tekst = `${item.kop || ""} ${item.plaats || ""} ${item.tekst || ""}`;
  for (const n of state.gemeenten.negeer) tekst = tekst.replace(n, " ");
  for (const g of state.gemeenten.lijst) {
    if (g.regex.test(tekst)) gevonden.add(g.id);
  }
  // Een bron die aan "*" is gekoppeld (gemeenten.json), staat bij alle gemeenten.
  const gekoppeld = [].concat(state.gemeenten.bronnen[item.bronId] || []).map(String);
  if (gekoppeld.includes("*")) {
    for (const g of state.gemeenten.lijst) gevonden.add(g.id);
  } else {
    for (const id of gekoppeld) gevonden.add(id);
  }
  gemeenteCache.set(item, gevonden);
  return gevonden;
}

function gemeenteZichtbaar(item) {
  return state.gemeente === GEMEENTE_ALLES || gemeentenVan(item).has(state.gemeente);
}

function gemeenteNaam() {
  const g = state.gemeenten.lijst.find((x) => x.id === state.gemeente);
  return g ? g.naam : "Alles";
}

function renderGemeenteKiezer() {
  const kiezer = document.getElementById("gemeentekiezer");
  const container = document.getElementById("gemeente-opties");
  if (!kiezer || !container) return;
  const opties = [{ id: GEMEENTE_ALLES, naam: "Alles" }, ...state.gemeenten.lijst];
  container.innerHTML = opties
    .map(
      (o) => `
      <label class="vinkje gemeente-optie${o.id === state.gemeente ? " actief" : ""}">
        <input type="radio" name="gemeente" data-actie="gemeente-kies" value="${escapeHtml(o.id)}"${o.id === state.gemeente ? " checked" : ""}>
        <span>${escapeHtml(o.naam)}</span>
      </label>${o.id === GEMEENTE_ALLES ? '<div class="gemeente-scheiding" aria-hidden="true"></div>' : ""}`
    )
    .join("");
  const naam = document.getElementById("gemeente-naam");
  if (naam) naam.textContent = gemeenteNaam();
  zetGemeenteKiezerZichtbaar();
}

// Het menu staat er alleen als er gemeenten zijn. Het geldt voor Nieuwsdienst, Agenda en Dossiers.
function zetGemeenteKiezerZichtbaar() {
  const kiezer = document.getElementById("gemeentekiezer");
  if (!kiezer) return;
  kiezer.hidden = state.gemeenten.lijst.length === 0;
}

function kiesGemeente(id) {
  const geldig = id === GEMEENTE_ALLES || state.gemeenten.lijst.some((g) => g.id === id);
  mobiel?.wisPosities();
  state.gemeente = geldig ? id : GEMEENTE_ALLES;
  bewaarOpslag("nhanp-gemeente", state.gemeente);
  const kiezer = document.getElementById("gemeentekiezer");
  if (kiezer) kiezer.removeAttribute("open");
  renderGemeenteKiezer();
  renderWire();
  renderAgenda();
  sluitOnzichtbaarDossier();
  renderDossiers();
  renderRecht();
}

// ---------------------------------------------------------------------------
// Nieuwsdienst
// ---------------------------------------------------------------------------

const HERKOMST_RANG = { officieel: 0, organisatie: 1, signaal: 2, onbekend: 3 };

// Oude data heeft het veld "soort" in plaats van "herkomst".
function herkomstVan(r) {
  return r.herkomst || r.soort || "onbekend";
}

function kiesPrimair(leden) {
  return [...leden].sort((a, b) => {
    const h = (HERKOMST_RANG[herkomstVan(a)] ?? 3) - (HERKOMST_RANG[herkomstVan(b)] ?? 3);
    if (h !== 0) return h;
    return String(a.eerstGezienOp) < String(b.eerstGezienOp) ? -1 : 1;
  })[0];
}

// Alternatieve verwijzingen van één raadsbron blijven via de pop-up leesbaar.
// Bundel alleen bij een eenduidig besluit of een bijbehorende documentpagina.
function bundelRaadsstukken(lijst) {
  const moties = new Map();
  const documenten = new Map();
  const varianten = new Map();
  const verborgen = new Set();
  const sleutel = r => JSON.stringify([r.bronId, r.bronTitel || r.kop, r.tijd]);
  function koppel(hoofd, ander) {
    if (ander.rood || ander.alert || ander.ookGemeld) return;
    if (!varianten.has(hoofd)) varianten.set(hoofd, []);
    varianten.get(hoofd).push(ander.id);
    verborgen.add(ander);
  }
  for (const r of lijst) {
    const s = r.stemming;
    if (s?.code && s.vergaderdatum && s.uitslag && r.bronId) {
      const k = JSON.stringify([r.bronId, s.vergaderdatum, s.code, s.uitslag, s.voorPct, s.tegenPct, r.kop]);
      if (moties.has(k)) koppel(moties.get(k), r);
      else moties.set(k, r);
    } else if (/\/(Document\/View|Reports\/Document)\//i.test(r.url || "")) {
      const k = sleutel(r);
      documenten.set(k, documenten.has(k) ? null : r);
    }
  }
  for (const r of lijst) {
    if (r.stemming || !r.bronId || !r.tijd) continue;
    const item = r.url?.match(/\/Reports\/Item\/([^?#/]+)/i);
    if (!item) continue;
    const doc = documenten.get(sleutel(r));
    if (!doc || !(doc.woorden > (r.woorden || 0))) continue;
    if (doc.ibabsItemId ? doc.ibabsItemId === (r.ibabsItemId || item[1]) : r.woorden <= 20) koppel(doc, r);
  }
  return lijst.filter(r => !verborgen.has(r)).map(r => varianten.has(r) ? { ...r, bronvarianten: varianten.get(r) } : r);
}

// Zet de berichten in de state en voegt dubbel nieuws samen: per cluster blijft
// het bericht van de beste bron over, met een lijst "ook gemeld door".
function zetBerichten(data) {
  const d = data || {};
  // Records met alleenAgenda (De Orkaan) bestaan alleen voor de agenda: nooit tonen als nieuws.
  state.berichten = (Array.isArray(d.berichten) ? d.berichten : []).filter((r) => !r.alleenAgenda);
  state.rubrieken = Array.isArray(d.rubrieken) ? d.rubrieken : [];
  state.alertModus = d.alertModus === "aan" ? "aan" : "log";
  state.berichtenGegenereerdOp = d.gegenereerdOp || null;
  state.cameraReeksen = Array.isArray(d.cameraReeksen) ? d.cameraReeksen : [];

  const nieuwste = new Map();
  for (const r of state.berichten) {
    const v = nieuwste.get(r.groepId);
    if (!v || (r.versie || 1) > (v.versie || 1)) nieuwste.set(r.groepId, r);
  }
  // Alleen de rode meldingen van deze twee bronnen horen in de nieuwsdienst.
  // Eerst de nieuwste versie kiezen, zodat een oude rode versie niet terugkomt.
  const melding = (r) => r.bronId === "p2000" || r.bronId === "stroomstoringkaart";
  for (const [id, r] of nieuwste) {
    if (melding(r) && !r.rood) nieuwste.delete(id);
  }
  state.berichten = state.berichten.filter((r) => !melding(r) || (r.rood && nieuwste.has(r.groepId)));
  state.perGroep = nieuwste;

  const perCluster = new Map();
  for (const r of nieuwste.values()) {
    if (!r.clusterId) continue;
    if (!perCluster.has(r.clusterId)) perCluster.set(r.clusterId, []);
    perCluster.get(r.clusterId).push(r);
  }
  const primair = new Map();
  const ook = new Map();
  for (const [clusterId, leden] of perCluster) {
    if (leden.length < 2) continue;
    const p = kiesPrimair(leden);
    primair.set(clusterId, p.groepId);
    ook.set(p.groepId, leden.filter(l => l.groepId !== p.groepId).map(l => ({
      bronNaam: l.bronNaam, url: l.url, kop: l.kop,
      ...(l.samengesteld ? { samenId: l.id, tekst: l.tekst } : {}),
    })));
  }
  state.zichtbaar = state.berichten
    // Eén kaart per publicatie. De pop-up leest de versiegeschiedenis uit state.berichten.
    .filter((r) => !r.groepId || nieuwste.get(r.groepId) === r)
    .filter((r) => !r.clusterId || !primair.has(r.clusterId) || primair.get(r.clusterId) === r.groepId)
    .map((r) => (ook.has(r.groepId) ? { ...r, ookGemeld: ook.get(r.groepId) } : r));
  state.zichtbaar = bundelRaadsstukken(state.zichtbaar);
  // Alleen voor de weergave. Een onbeoordeeld signaal heeft geen artikel of prioriteit.
  if (Array.isArray(d.signalen) && d.signalen.length) {
    const gepubliceerd = new Set(state.berichten.flatMap(r => (r.samengesteld?.bronnen || []).map(b => b.url)));
    for (const s of d.signalen) {
      if (!Array.isArray(s.bronnen) || s.bronnen.length < 2 || s.bronnen.some(b => gepubliceerd.has(b.url))) continue;
      state.zichtbaar.push({
        ...s, signaal: true, groepId: s.id, rubriek: "ALG", heeftTijd: true,
        kop: s.bronnen.map(b => b.titel).join(" · "),
        bronNaam: "Onbeoordeeld signaal " + s.bronnen.map(b => b.bronNaam).join(" "),
      });
    }
    state.zichtbaar.sort((a, b) => Date.parse(b.tijd) - Date.parse(a.tijd));
  }
}

// De laatste drie dagen (vandaag en twee dagen terug) staan standaard in de kolom.
const WIRE_DAGEN = 2;

// Berichten van één kolom. Zoeken doorzoekt alles; zonder zoeken staan de oudere
// berichten achter "Oudere berichten". `ouder` is het aantal dat nu verborgen is.
function kolomBerichten(code) {
  const zoek = String(state.zoek[code] || "").trim().toLowerCase();
  const ondergrens = zoek || state.oudere.has(code) ? null : dagPlus(vandaagDag(), -WIRE_DAGEN);
  const lijst = [];
  let ouder = 0;
  for (const r of state.zichtbaar) {
    if (code !== "ALL" && r.rubriek !== code) continue;
    if (!gemeenteZichtbaar(r)) continue;
    if (ondergrens && (dagVan(r.tijd) || "") < ondergrens) {
      ouder++;
      continue;
    }
    if (zoek) {
      const ook = (r.ookGemeld || []).flatMap(x => [x.bronNaam, x.kop, x.tekst]).join(" ");
      const hooi = `${r.kop} ${r.tekst || ""} ${r.bronNaam || ""} ${ook}`.toLowerCase();
      if (!hooi.includes(zoek)) continue;
    }
    lijst.push(r);
  }
  return { lijst, ouder, zoekt: Boolean(zoek) };
}

// --- alerts -----------------------------------------------------------------

function actieveAlerts() {
  if (state.alertModus !== "aan") return [];
  const nu = Date.now();
  return state.zichtbaar
    .filter((r) => r.alert && new Date(r.alert.tot).getTime() > nu)
    .sort((a, b) => {
      if (a.alert.niveau !== b.alert.niveau) return a.alert.niveau === "rood" ? -1 : 1;
      return String(b.alert.aangemaaktOp) < String(a.alert.aangemaaktOp) ? -1 : 1;
    });
}

function alertSleutel(r) {
  return `${r.groepId}|${r.alert.aangemaaktOp}|${r.alert.niveau}`;
}

function renderAlertBalk() {
  const container = document.getElementById("alert-balk");
  const lijst = actieveAlerts().filter((r) => !state.weggeklikt.has(alertSleutel(r)));
  container.innerHTML = lijst
    .map((r) => {
      const rood = r.alert.niveau === "rood";
      return `
        <div class="alert alert-${rood ? "rood" : "oranje"}">
          <button type="button" class="alert-open" data-actie="open-bericht" data-id="${escapeHtml(r.id)}">
            <strong class="alert-label">${rood ? "ALERT" : "Mogelijk groot"}</strong>
            <span class="alert-kop">${escapeHtml(r.kop)}</span>
            <span class="alert-reden">${escapeHtml(r.alert.reden)}</span>
          </button>
          <button type="button" class="alert-sluit" data-actie="sluit-alert" data-sleutel="${escapeHtml(alertSleutel(r))}" aria-label="Alert sluiten">×</button>
        </div>`;
    })
    .join("");
}

// --- kolommen ---------------------------------------------------------------

// Alle kolommen die er kunnen zijn: totaal + rubrieken met berichten (zonder ALG).
function alleKolommen() {
  const lijst = [{ code: "ALL", naam: "ANHP totaal" }];
  for (const rubriek of state.rubrieken) {
    // ALG (geen tag) is geen kolom: die berichten staan alleen in ANHP totaal.
    if (rubriek.code === "ALG") continue;
    if (state.zichtbaar.some((r) => r.rubriek === rubriek.code)) lijst.push(rubriek);
  }
  return lijst;
}

// De kolommen die de gebruiker niet heeft uitgezet; nooit nul.
function getoondeKolommen() {
  const alle = alleKolommen();
  const aan = alle.filter((k) => !state.kolommenUit.has(k.code));
  return aan.length ? aan : alle.slice(0, 1);
}

function renderKolommenKiezer() {
  const container = document.getElementById("kolommen-opties");
  const aan = new Set(getoondeKolommen().map((k) => k.code));
  container.innerHTML = alleKolommen()
    .map(
      (k) => `
      <label class="vinkje">
        <input type="checkbox" data-actie="kolom-aan" data-kolom="${escapeHtml(k.code)}"${aan.has(k.code) ? " checked" : ""}>
        <span>${escapeHtml(k.naam)}</span>
      </label>`
    )
    .join("");
}

function renderKolomTabs() {
  const container = document.getElementById("kolom-tabs");
  const kolommen = getoondeKolommen();
  if (!kolommen.some((k) => k.code === state.mobileKolom)) state.mobileKolom = kolommen[0].code;
  container.innerHTML = kolommen
    .map(
      (k) =>
        `<button type="button" class="kolom-tab${k.code === state.mobileKolom ? " actief" : ""}" data-actie="kolom-tab" data-kolom="${escapeHtml(k.code)}" aria-pressed="${k.code === state.mobileKolom}">${escapeHtml(k.naam)}</button>`
    )
    .join("");
}

// --- agenda van vandaag, voor de balk bovenaan een kolom -----------------------

function agendaItemZichtbaar(i, toonAlles) {
  // Een bronitem dat ook in een nieuwsbericht staat, is daarin samengevoegd en blijft altijd verborgen.
  if (i.verborgenDoor) return false;
  return toonAlles || (i.zichtbaar !== false && !i.inAfwachting);
}

// Een evenement van meer dan één dag (doorlopend) staat alleen op zijn eerste dag in de agenda: de dagen erna
// zouden steeds hetzelfde evenement herhalen. Het label "Doorlopend" noemt de einddatum.
function agendaOpDag(i, dag) {
  return i.doorlopend ? i.startDag === dag : i.startDag <= dag && dag <= i.eindDag;
}

// Valt het item (volgens dezelfde regel) op minstens één dag tussen eerste en laatste?
function agendaInPeriode(i, eerste, laatste) {
  return i.doorlopend ? eerste <= i.startDag && i.startDag <= laatste : i.startDag <= laatste && i.eindDag >= eerste;
}

// Alleen de weergave bundelen. Bewaar alle afzonderlijke beoordelingen en bronlinks.
// Dezelfde vereniging kan op dezelfde datum meerdere voorstellingen geven.
function bundelJubilea(items, overige = new Map()) {
  const groepen = new Map();
  for (const i of items) {
    const r = i.relevantie;
    if (i.afkomst !== "bron" || r?.filter !== "eerste-of-jubileum" || r.regel !== "jubileum" ||
        i.doorlopend || !i.startDag || !i.url || !agendaItemZichtbaar(i, false)) continue;
    const tekst = (r.fragment || "").toLowerCase();
    const jaren = new Set([...tekst.matchAll(/\b(\d{1,3})[ -]+(?:jaar|jarig(?:e)?\s+(?:jubileum|bestaan))\b/g)].map(m => m[1]));
    const zalen = new Set(tekst.match(/\b[a-z]{3,}(?:theater|schouwburg|kerk|museum|concertzaal)\b/g));
    if (jaren.size !== 1 || zalen.size !== 1) continue;
    const naam = i.kop.toLowerCase().replace(/\b\d{1,3}[ -]+(?:jaar|jarig(?:e)?\s+(?:jubileum|bestaan))\b/g, " ").replace(/\s+/g, " ").trim();
    if (naam.length < 8) continue;
    const sleutel = JSON.stringify([naam, ...jaren, ...zalen, i.startDag, i.rubriek, i.status || "", i.plaats || ""]);
    if (!groepen.has(sleutel)) groepen.set(sleutel, []);
    groepen.get(sleutel).push(i);
  }
  const weg = new Set();
  for (const groep of groepen.values()) {
    if (groep.length < 2) continue;
    const tijden = new Set();
    for (const i of groep) {
      if (i.heeftTijd) tijden.add(tijdVan(i.start));
      for (const m of i.relevantie.fragment.matchAll(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/g)) tijden.add(m[1].padStart(2, "0") + ":" + m[2]);
    }
    if (tijden.size !== 1) continue;
    const beste = groep.find(i => i.heeftTijd && i.rood) || groep.find(i => i.heeftTijd) || groep.find(i => i.rood) || groep[0];
    const rest = groep.filter(i => i !== beste);
    overige.set(beste.id, rest);
    for (const i of rest) weg.add(i);
  }
  return items.filter(i => !weg.has(i));
}

function agendaVandaagInfo(rubriekCode) {
  const vandaag = vandaagDag();
  const items = bundelJubilea(state.agenda.filter(
    (i) =>
      agendaItemZichtbaar(i, false)
      && gemeenteZichtbaar(i)
      && agendaOpDag(i, vandaag)
      && i.status !== "VERVALLEN"
      && (!rubriekCode || i.rubriek === rubriekCode)
  ));
  const metTijd = items.filter((i) => i.heeftTijd && i.startDag === vandaag);
  let bereik = "";
  if (metTijd.length > 0) {
    // Een eindtijd op een latere dag (doorlopend evenement) hoort niet in
    // het bereik van vandaag; dan telt alleen de begintijd.
    const eindVandaag = (i) => (i.eind && dagVan(i.eind) === vandaag ? i.eind : i.start);
    const eerste = metTijd.reduce((a, b) => (a.start < b.start ? a : b));
    const laatste = metTijd.reduce((a, b) => (eindVandaag(a) > eindVandaag(b) ? a : b));
    const eind = tijdVan(eindVandaag(laatste));
    bereik = tijdVan(eerste.start) === eind ? tijdVan(eerste.start) : `${tijdVan(eerste.start)} – ${eind}`;
  }
  return { aantal: items.length, bereik };
}

// --- Dossiers --------------------------------------------------------------------

// data/<map>/dossiers.json: onderwerpen waar vaak over is bericht, PER GEMEENTE (elk dossier heeft een veld
// gemeente; de gemeentekiezer filtert dossiers net als nieuws en agenda). Een dossier verdwijnt nooit: van elk
// bericht of agendapunt bewaart het kop, datum, link en bron; de volledige tekst staat alleen in de pop-up zolang
// het bericht in berichten.json staat (14 dagen). De lijst staat op het dossier dat het laatst een item kreeg
// (laatstToegevoegd); dossiers zonder nieuwe items voor langer dan DOSSIER_SLAPEND_DAGEN staan onder "Oudere dossiers".
const DOSSIER_SLAPEND_DAGEN = 90;

function dossiersAan() {
  return Boolean(state.dossiers && state.dossiers.modus === "aan" && Array.isArray(state.dossiers.dossiers));
}

// Het moment van het laatste toegevoegde item (of, bij een oud bestand, het laatste bericht).
function dossierLaatst(d) {
  const ms = Date.parse(d && (d.laatstToegevoegd || d.laatsteBericht));
  return Number.isFinite(ms) ? ms : 0;
}

function zetDossiers(data) {
  state.dossiers = data && typeof data === "object" ? data : null;
  // De bestanden van de mappen zijn samengevoegd; de volgorde van de lijst bepalen we hier opnieuw.
  if (state.dossiers && Array.isArray(state.dossiers.dossiers)) {
    state.dossiers = { ...state.dossiers, dossiers: state.dossiers.dossiers.slice().sort((a, b) => dossierLaatst(b) - dossierLaatst(a)) };
  }
  const knop = document.getElementById("tab-dossiers");
  if (knop) knop.hidden = !dossiersAan();
  if (!dossiersAan() && state.actieveTab === "dossiers") toonTab("nieuwsdienst");
  sluitOnzichtbaarDossier();
  renderDossiers();
}

// Hetzelfde filter als nieuws en agenda: bij "Alles" alle dossiers, anders die van de gekozen gemeente.
// Een dossier uit een ouder bestand zonder gemeente blijft zichtbaar.
function dossierZichtbaar(d) {
  return state.gemeente === GEMEENTE_ALLES || !d.gemeente || d.gemeente === state.gemeente;
}

function zichtbareDossiers() {
  return dossiersAan() ? state.dossiers.dossiers.filter(dossierZichtbaar) : [];
}

function sluitOnzichtbaarDossier() {
  if (state.dossierOpen && !zichtbareDossiers().some((d) => d.id === state.dossierOpen)) state.dossierOpen = null;
}

function dossierGemeenteNaam(d) {
  const g = d && d.gemeente ? state.gemeenten.lijst.find((x) => x.id === d.gemeente) : null;
  return g ? g.naam : "";
}

// Het bericht (nieuwste versie) bij een link, als het nog in berichten.json staat.
function berichtVanUrl(url) {
  return state.berichten.filter((x) => x.url === url).sort((a, b) => (b.versie || 1) - (a.versie || 1))[0] || null;
}

function dossiersVan(r) {
  if (!dossiersAan() || !r || !r.url) return [];
  return zichtbareDossiers().filter((d) => (d.items || []).some((i) => i.u === r.url));
}

function dossierTagNaam(code) {
  const rubriek = state.rubrieken.find((x) => x.code === code);
  return code && code !== "ALG" ? (rubriek ? rubriek.naam : code) : "";
}

// Eén regel in een dossier. Staat het bericht nog in de app, dan opent het in de
// pop-up (met volledige tekst); anders is het een link naar het bericht zelf.
// Een agendapunt en een stuk uit een signaleringsbron (staat nooit in de stroom) zijn altijd een link.
function dossierItemHtml(item, huidigeUrl) {
  const dag = item.t ? dagVan(item.t) : "";
  const kop = escapeHtml(item.k || "");
  const chips =
    (item.y === "agenda" ? '<span class="chip dossier-chip">Agenda</span>' : "") +
    (item.s ? '<span class="chip dossier-chip">Signalering</span>' : "") +
    (item.r ? '<span class="chip dossier-chip">Regio</span>' : "");
  const label = `<span class="dossier-datum">${escapeHtml(dag ? datumKort(dag) : "")}</span><span class="dossier-bron">${escapeHtml(item.n || item.b || "")}</span>${chips}`;
  if (huidigeUrl && item.u === huidigeUrl && item.y !== "agenda") {
    return `<li class="dossier-item dossier-huidig" aria-current="true">${label}<span class="dossier-kop">${kop}</span></li>`;
  }
  const record = item.y === "agenda" ? null : berichtVanUrl(item.u);
  if (record) {
    return `<li class="dossier-item">${label}<button type="button" class="dossier-kop dossier-knop" data-actie="open-bericht" data-id="${escapeHtml(record.id)}">${kop}</button></li>`;
  }
  const oud = item.y === "agenda" || item.s ? "" : '<span class="dossier-oud">tekst niet meer bewaard</span>';
  return `<li class="dossier-item">${label}<a class="dossier-kop" href="${escapeHtml(veiligeUrl(item.u))}" target="_blank" rel="noopener">${kop} ↗</a>${oud}</li>`;
}

// Het blok rechts in de pop-up: het dossier waar dit bericht bij hoort, met de andere verhalen.
function renderDossierBlok(r) {
  const MAX = 10;
  return dossiersVan(r)
    .map((d) => {
      const items = d.items || [];
      const getoond = items.slice(0, MAX);
      const meer = items.length - getoond.length;
      return `<section class="modal-blok dossier-blok">
        <p class="modal-blok-titel">Dossier</p>
        <p class="dossier-naam">${escapeHtml(d.naam)}</p>
        <p class="dossier-meta">${items.length} items</p>
        <ul class="dossier-items">${getoond.map((i) => dossierItemHtml(i, r.url)).join("")}</ul>
        ${meer > 0 ? `<p class="dossier-meta">en nog ${meer} eerdere items</p>` : ""}
        <button type="button" class="knop knop-klein" data-actie="open-dossier" data-id="${escapeHtml(d.id)}">Open dossier</button>
      </section>`;
    })
    .join("");
}

function dossierFotoUrl(d) {
  // Foto's zijn optioneel en moeten altijd een herkomst hebben. De huidige scraper levert nog geen beeld-URL's.
  if (!d || !String(d.afbeeldingBron || "").trim()) return "";
  return veiligeUrl(String(d.afbeeldingUrl || "").trim());
}

function dossierFotoHtml(d, detail = false) {
  const url = dossierFotoUrl(d);
  const alt = escapeHtml((d && (d.afbeeldingAlt || d.naam)) || "Dossierbeeld");
  const inhoud = url
    ? '<img src="' + escapeHtml(url) + '" alt="' + alt + '" loading="lazy" decoding="async">'
    : '<span class="dossier-beeld-placeholder" aria-hidden="true"><span>NH-ANP</span><strong>DOSSIER</strong></span>';
  return '<span class="' + (detail ? "dossier-detail-beeld" : "dossier-kaart-beeld") + '">' + inhoud + "</span>";
}

function dossierFotoBronHtml(d) {
  const url = dossierFotoUrl(d);
  if (!url) return "";
  const bron = escapeHtml(String(d.afbeeldingBron || "").trim());
  const bronUrl = veiligeUrl(String(d.afbeeldingBronUrl || "").trim());
  return '<p class="dossier-foto-bron">Beeld: ' +
    (bronUrl ? '<a href="' + escapeHtml(bronUrl) + '" target="_blank" rel="noopener">' + bron + "</a>" : bron) +
    "</p>";
}

function dossierKaartHtml(d, ouder = false) {
  const tag = dossierTagNaam(d.tag);
  const gemeente = state.gemeente === GEMEENTE_ALLES ? dossierGemeenteNaam(d) : "";
  const laatst = dossierLaatst(d) ? dagVan(new Date(dossierLaatst(d)).toISOString()) : "";
  const items = d.items || [];
  const nieuwste = items[0] || null;
  const status = ouder ? "Ouder dossier" : "Actueel gevolgd";
  return '<li><button type="button" class="dossier-kaart" data-actie="open-dossier" data-id="' + escapeHtml(d.id) + '">' +
    dossierFotoHtml(d) +
    '<span class="dossier-kaart-tekst">' +
      '<span class="dossier-kaart-badges">' +
        '<span class="dossier-status ' + (ouder ? "dossier-status-oud" : "dossier-status-actief") + '">' + status + "</span>" +
        (tag ? '<span class="chip chip-tag">' + escapeHtml(tag) + "</span>" : "") +
        (gemeente ? '<span class="chip dossier-chip">' + escapeHtml(gemeente) + "</span>" : "") +
      "</span>" +
      '<span class="dossier-naam">' + escapeHtml(d.naam) + "</span>" +
      '<span class="dossier-meta">' + items.length + " berichten" + (laatst ? " · laatst bijgewerkt " + escapeHtml(datumKort(laatst)) : "") + "</span>" +
      (nieuwste && nieuwste.k ? '<span class="dossier-kaart-laatste"><strong>Nieuwste bericht:</strong> ' + escapeHtml(nieuwste.k) + "</span>" : "") +
    "</span></button></li>";
}

function zetRecht(data) {
  state.recht = data && Array.isArray(data.items) ? data.items : [];
}

function renderRecht() {
  const vak = document.getElementById("recht-inhoud");
  if (!vak) return;
  const items = state.recht
    .filter((item) => state.gemeente === GEMEENTE_ALLES || (Array.isArray(item.gemeenten) && item.gemeenten.includes(state.gemeente)))
    .slice()
    .sort((a, b) => String(b.datumPublicatie || b.datumUitspraak || "").localeCompare(String(a.datumPublicatie || a.datumUitspraak || "")));
  const voor = state.gemeente === GEMEENTE_ALLES ? "Noord-Holland" : gemeenteNaam();
  if (!items.length) {
    vak.innerHTML = '<section class="recht-overzicht-kop"><p class="recht-bovenregel">NH-ANP · JURIDISCHE UITSPRAKEN</p><h2>Recht</h2><p class="uitleg">Er zijn nog geen relevante uitspraken gevonden voor ' + escapeHtml(voor) + '. De regionale run haalt gepubliceerde uitspraken periodiek op.</p></section>';
    return;
  }
  vak.innerHTML = '<section class="recht-overzicht-kop"><p class="recht-bovenregel">NH-ANP · JURIDISCHE UITSPRAKEN</p><h2>Recht</h2><p class="uitleg">Gepubliceerde uitspraken met een relatie tot ' + escapeHtml(voor) + '. De uitspraak opent bij de oorspronkelijke publicatie.</p><p class="recht-aantal">' + items.length + (items.length === 1 ? ' uitspraak' : ' uitspraken') + '</p></section>' +
    '<ul class="recht-lijst">' + items.map((item) => {
      const dag = iso => new Date(iso).toLocaleDateString("nl-NL", { timeZone: TIJDZONE, day: "numeric", month: "short", year: "numeric" });
      const meta = [item.instantie, item.datumUitspraak && "Uitspraak " + dag(item.datumUitspraak),
        item.datumPublicatie && "Gepubliceerd " + dag(item.datumPublicatie),
        item.afwijkendeUitgifte && "Publicatiedatum onzeker", item.ecli].filter(Boolean).map(escapeHtml).join(" · ");
      const label = item.raadVanState ? 'Raad van State' : 'Rechtspraak';
      const url = veiligeUrl(item.url || '');
      return '<li class="recht-item"><div class="recht-item-meta"><span class="recht-label">' + escapeHtml(label) + '</span><span>' + meta + '</span></div><h3><a href="' + escapeHtml(url) + '" target="_blank" rel="noopener">' + escapeHtml(item.titel || item.ecli || 'Uitspraak') + '</a></h3>' +
        (item.samenvatting ? '<p>' + escapeHtml(item.samenvatting) + '</p>' : '') +
        '<a class="recht-open" href="' + escapeHtml(url) + '" target="_blank" rel="noopener">Lees uitspraak ↗</a></li>';
    }).join('') + '</ul>';
}

function renderDossiers() {
  const vak = document.getElementById("dossiers-inhoud");
  if (!vak) return;
  if (!dossiersAan()) {
    vak.innerHTML = '<p class="laden">Dossiers laden…</p>';
    return;
  }
  const alle = zichtbareDossiers();
  const open = state.dossierOpen ? alle.find((d) => d.id === state.dossierOpen) : null;
  const grens = Date.now() - DOSSIER_SLAPEND_DAGEN * 24 * 3600 * 1000;

  if (open) {
    const tag = dossierTagNaam(open.tag);
    const gemeente = dossierGemeenteNaam(open);
    const ouder = dossierLaatst(open) < grens;
    // De opgeslagen items zijn al op datum gesorteerd; voor een tijdlijn tonen we de geschiedenis van oud naar nieuw.
    const items = (open.items || []).slice().sort((a, b) => (Date.parse(a.t) || 0) - (Date.parse(b.t) || 0));
    const oudste = items[0] || null;
    const nieuwste = items[items.length - 1] || null;
    const periode = oudste && nieuwste
      ? datumKort(dagVan(oudste.t)) + " – " + datumKort(dagVan(nieuwste.t))
      : "";
    vak.innerHTML =
      '<div class="dossier-detail-nav">' +
        '<button type="button" class="knop knop-klein" data-actie="dossier-terug">‹ Alle dossiers</button>' +
        '<span class="dossier-status ' + (ouder ? "dossier-status-oud" : "dossier-status-actief") + '">' + (ouder ? "Ouder dossier" : "Actueel gevolgd") + "</span>" +
      "</div>" +
      '<header class="dossier-detail-kop">' +
        '<div class="dossier-detail-tekst">' +
          '<p class="dossier-bovenregel">NH-ANP · DOSSIER</p>' +
          "<h2>" + escapeHtml(open.naam) + "</h2>" +
          '<div class="dossier-detail-badges">' +
            (tag ? '<span class="chip chip-tag">' + escapeHtml(tag) + "</span>" : "") +
            (gemeente ? '<span class="chip dossier-chip">' + escapeHtml(gemeente) + "</span>" : "") +
          "</div>" +
          '<p class="dossier-detail-meta">' + items.length + " berichten" + (periode ? " · " + escapeHtml(periode) : "") + "</p>" +
        "</div>" +
        dossierFotoHtml(open, true) +
      "</header>" +
      dossierFotoBronHtml(open) +
      '<section class="dossier-tijdlijn-sectie">' +
        '<div class="dossier-tijdlijn-kop"><h3>Ontwikkelingen</h3><span>' + items.length + " " + (items.length === 1 ? "vermelding" : "vermeldingen") + "</span></div>" +
        (items.length
          ? '<ul class="dossier-items dossier-tijdlijn">' + items.map((i) => dossierItemHtml(i, null)).join("") + "</ul>"
          : '<p class="uitleg">Er zijn nog geen berichten aan dit dossier gekoppeld.</p>') +
      "</section>" +
      '<p class="dossier-bewaar-uitleg">Dit dossier blijft bewaard, ook als er een tijd geen nieuws verschijnt. Oudere berichtteksten kunnen verlopen; titel, datum, bron en link blijven beschikbaar.</p>';
    return;
  }

  if (!alle.length) {
    const voor = state.gemeente !== GEMEENTE_ALLES ? " voor " + escapeHtml(gemeenteNaam()) : "";
    vak.innerHTML =
      '<section class="dossier-overzicht-kop"><p class="dossier-bovenregel">NH-ANP · ONDERWERPEN VOLGEN</p><h2>Dossiers</h2>' +
      '<p class="uitleg">Er zijn nog geen dossiers' + voor + ". Losse berichten blijven gewoon nieuws; een dossier ontstaat pas als een onderwerp in meerdere afzonderlijke verhalen terugkomt.</p></section>";
    return;
  }

  const actief = alle.filter((d) => dossierLaatst(d) >= grens);
  const ouder = alle.filter((d) => dossierLaatst(d) < grens);
  vak.innerHTML =
    '<section class="dossier-overzicht-kop">' +
      '<p class="dossier-bovenregel">NH-ANP · ONDERWERPEN VOLGEN</p>' +
      "<h2>Dossiers</h2>" +
      '<p class="uitleg">Een overzicht van onderwerpen waarover meerdere keren is bericht. Open een dossier om de ontwikkelingen in tijdvolgorde te bekijken.</p>' +
      '<div class="dossier-statistieken"><span><strong>' + actief.length + "</strong> actueel gevolgd</span><span><strong>" + ouder.length + "</strong> oudere dossiers</span></div>" +
    "</section>" +
    (actief.length
      ? '<ul class="dossier-lijst">' + actief.map((d) => dossierKaartHtml(d, false)).join("") + "</ul>"
      : '<p class="uitleg">Er zijn momenteel geen recent bijgewerkte dossiers.</p>') +
    (ouder.length
      ? '<details class="dossier-ouder"><summary><span>Oudere dossiers</span><span class="dossier-ouder-aantal">' + ouder.length + '</span></summary><ul class="dossier-lijst">' +
          ouder.map((d) => dossierKaartHtml(d, true)).join("") + "</ul></details>"
      : "") +
    '<p class="dossier-bewaar-uitleg">Oudere dossiers worden niet verwijderd. Ze blijven hier beschikbaar; alleen de indeling tussen actueel en ouder verandert.</p>';
}

// --- bronstatus: doen de bronnen het nog? -------------------------------------------
// data/<map>/bronstatus.json, elk uur geschreven door kern/bronstatus.

const STANDAARD_REPO = "AlexHetzelfde/ANHP";

function repoSlug() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  const repo = location.pathname.split("/").filter(Boolean)[0];
  return m && repo ? `${m[1]}/${repo}` : STANDAARD_REPO;
}

// Opent het GitHub-formulier "Bron verwijderen", met de bron al ingevuld. Verwijderen gebeurt daar
// pas na bevestiging, en alleen door de eigenaar of een medewerker van de repo.
function verwijderBronLink(id) {
  const q = new URLSearchParams({ template: "bron-verwijderen.yml", title: `Bron verwijderen: ${id}`, "verwijder-ids": id });
  return `https://github.com/${repoSlug()}/issues/new?${q.toString()}`;
}

function bronstatusLijst(status) {
  const bronnen = state.bronstatus && state.bronstatus.bronnen && typeof state.bronstatus.bronnen === "object" ? Object.values(state.bronstatus.bronnen) : [];
  return bronnen.filter((b) => b && b.status === status).sort((a, b) => String(a.naam).localeCompare(String(b.naam), "nl"));
}

function bronDiagnostiekHtml(bron) {
  const d = bron && bron.diagnostiek;
  if (!d || typeof d !== "object") return "";
  const labels = {
    "scrape-fout": "De scrape is met een fout geëindigd.",
    "berichten-met-meldingen": "Er zijn berichten gevonden, maar de scraper meldde ook problemen.",
    "berichten-gevonden": "De scraper heeft berichten teruggegeven.",
    "lijst-gefilterd": "De lijst is gelezen. Geen enkele rij voldeed aan het filter.",
    "lijst-bevestigd-leeg": "De lijst is herkenbaar en bevat geen actuele meldingen.",
    "weekrooster": "De agenda toont een weekrooster zonder concrete evenementdatums.",
    "feed-leeg": "De RSS- of Atom-feed is leesbaar en bevat geen berichten.",
    "lijst-gelezen-geen-nieuwe-links": "De lijst is gelezen. Alle links waren al bekend.",
    "lijst-gelezen-geen-resultaten": "De lijst is gelezen, maar de scraper gaf daarna geen berichten terug (bijvoorbeeld door filters).",
    "melding-zonder-resultaten": "De scraper meldde een probleem en gaf geen berichten terug.",
    "geen-resultaten": "De scraper gaf geen berichten terug; voor dit type is geen lijstmeting beschikbaar.",
  };
  const feiten = [];
  if (d.koppeling) {
    const k = d.koppeling;
    feiten.push(["Dubbel met samengesteld nieuws", k.kandidaten + " vergeleken, " + k.gekoppeld +
      " gekoppeld, " + k.uitgesteld + " in afwachting"]);
  }
  if (d.samengesteld) {
    const s = d.samengesteld;
    feiten.push(["Samengesteld nieuws (96 uur)", s.stukken + " artikelen, " + s.metTekst + " met tekst of inleiding, " +
      s.inGroep + " in een combinatie, " + (s.wachtend || 0) + " in afwachting"]);
  }
  if (d.kalender?.paginas) feiten.push(["Kalenderpagina’s gelezen", String(d.kalender.paginas)]);
  if (d.kalender?.geladen) {
    feiten.push(["Kalendermaanden gelezen", d.kalender.geladen.join(", ") || "geen"]);
    if (d.kalender.mislukt.length) feiten.push(["Ontbrekende maanden", d.kalender.mislukt.join(", ")]);
  }
  if (d.agenda) {
    feiten.push(["Agendafilter", d.agenda.filter || "alles"]);
    feiten.push(["Agenda vanaf vandaag", d.agenda.zichtbaar + " van " + d.agenda.totaal + " zichtbaar, " +
      d.agenda.wacht + " in afwachting, " + d.agenda.metTijd + " met tijd"]);
  }
  if (Number.isSafeInteger(d.cacheLeeftijdSec)) feiten.push(["Leeftijd RSS-antwoord", duurTekst(Math.floor(d.cacheLeeftijdSec / 60))]);
  if (Number.isSafeInteger(d.cacheDuurSec)) feiten.push(["Opgegeven cacheduur", d.cacheDuurSec % 60 === 0 ? duurTekst(d.cacheDuurSec / 60) : d.cacheDuurSec + " seconden"]);
  if (Number.isSafeInteger(d.hostsMetWachtpagina)) feiten.push(["Hosts met een wachtpagina in deze run", String(d.hostsMetWachtpagina)]);
  if (d.filter) {
    feiten.push(["Na het filter", d.filter.na + " van " + d.filter.voor]);
    if (d.filter.zonderDetail) feiten.push(["Zonder detailgegevens", String(d.filter.zonderDetail)]);
  }
  if (d.reserveMislukt?.type) {
    feiten.push(["Hoofdmethode mislukt", d.reserveMislukt.hoofd]);
    feiten.push(["Reserve ook mislukt", d.reserveMislukt.type + " (" + d.reserveMislukt.reden + ")"]);
  }
  if (d.reserveLijst?.type) {
    feiten.push(["Reservelijst gebruikt", d.reserveLijst.type]);
    feiten.push(["Reden voor overschakelen", d.reserveLijst.reden]);
  }
  if (d.publicatie) {
    const p = d.publicatie;
    feiten.push(["Publicatiedatums", p.metTijd + " met tijd, " + p.alleenDag + " alleen dag, " + p.geschat + " geschat"]);
    if (p.toekomst) feiten.push(["Later dan het ophaalmoment", String(p.toekomst)]);
    if (p.gemeten) feiten.push(["Publicatie tot ophalen", "Hoogstens " + p.langsteMinuten + " min bij " + p.gemeten + " nieuwe berichten met tijd"]);
  }
  if (d.runnerHerstel) {
    feiten.push(["Herstelpoging", "Op een tweede GitHub-runner"]);
    const v = d.verbinding;
    if (v?.eersteFout) feiten.push(["Verbinding in de voorronde", Array.isArray(v.eersteNetwerk) ? v.eersteNetwerk.join(", ") : v.eersteFout]);
    if (v?.verbindingsfouten) feiten.push(["Mislukte verbindingen in de voorronde", String(v.verbindingsfouten)]);
    if (v?.hostsMetVerbindingsfout) feiten.push(["Hosts met verbindingsuitval in deze voorronde", String(v.hostsMetVerbindingsfout)]);
    if (Array.isArray(v?.voorrondeMs)) feiten.push(["Duur per mislukt verzoek", v.voorrondeMs.join(" / ") + " ms"]);
    if (Array.isArray(v?.herstelMs)) feiten.push(["Duur mislukte herstelpoging", v.herstelMs.join(" / ") + " ms"]);
    if (v?.tweedeFout) feiten.push(["Verbinding bij herstel", Array.isArray(v.tweedeNetwerk) ? v.tweedeNetwerk.join(", ") : v.tweedeFout]);
  }
  if (d.kwaliteit?.links) {
    feiten.push(["Unieke links zonder datum", d.kwaliteit.zonderDatum + " van " + d.kwaliteit.links]);
    if (d.kwaliteit.nieuwste) feiten.push(["Nieuwste datum op de lijst", formatteerDatum(d.kwaliteit.nieuwste)]);
    if (d.kwaliteit.apart) feiten.push(["Artikeltekst", "Deze bron gebruikt geen aparte artikelcontrole."]);
    if (d.kwaliteit.aantal) feiten.push(["Opeenvolgende kwaliteitsafwijkingen", String(d.kwaliteit.aantal)]);
  }
  if (d.laatstePoging) feiten.push(["Laatste poging", formatteerDatum(d.laatstePoging)]);
  if (d.uitkomst) feiten.push(["Uitkomst", labels[d.uitkomst] || d.uitkomst]);
  if (Number.isFinite(Number(d.ruweBerichten))) feiten.push(["Berichten teruggegeven door scraper", String(Number(d.ruweBerichten))]);
  if (Number.isFinite(Number(d.lijstRijen))) feiten.push(["Rijen in oorspronkelijke lijst", String(Number(d.lijstRijen))]);
  if (Number.isFinite(Number(d.pogingen))) feiten.push(["Scrape-pogingen", String(Number(d.pogingen))]);
  const detailRegel = (naam, s) => {
    if (!s || typeof s !== "object") return "";
    const n = (sleutel) => Number(s[sleutel]) || 0;
    const redenen = Object.entries(s.foutredenen || {}).map(([reden, aantal]) =>
      (Number(aantal) || 0) + "× " + escapeHtml(reden)).join(", ");
    return "<p><strong>" + escapeHtml(naam) + "</strong> " + n("totaal") + " berichten, " +
      n("opgehaald") + " met langere artikeltekst, " + n("fouten") + " fouten" +
      (redenen ? " (" + redenen + ")" : "") +
      (Array.isArray(s.verbindingssignalen) ? " [" + escapeHtml(s.verbindingssignalen.join(", ")) + "]" : "") + ", " +
      n("geenTekst") + " zonder extra tekst, " + n("overgeslagen") + " overgeslagen" +
      (n("naVerbindingsstop") ? " (waarvan " + n("naVerbindingsstop") + " na verbindingsuitval)" : "") + ".</p>";
  };
  const lf = d.laatsteFout;
  const laatsteFout = lf && lf.bericht
    ? "<p><strong>" + (lf.actueel ? "Fout in de huidige foutenreeks" : "Laatst bekende fout") +
      ":</strong> <code>" + escapeHtml(lf.bericht) + "</code> (" + escapeHtml(lf.categorie || "onbekend") +
      (lf.duurSec != null ? ", " + escapeHtml(String(lf.duurSec)) + " seconden" : "") +
      (lf.tijd ? ", " + escapeHtml(formatteerDatum(lf.tijd)) : "") + ").</p>"
    : "";
  const meldingen = Array.isArray(d.meldingen) ? d.meldingen.filter(Boolean).slice(0, 3) : [];
  const meldingenHtml = meldingen.length
    ? "<p><strong>Meldingen van de scraper:</strong></p><ul>" + meldingen.map((m) => "<li><code>" + escapeHtml(m) + "</code></li>").join("") + "</ul>"
    : "";
  const runUrl = d.actionsRunUrl ? veiligeUrl(d.actionsRunUrl) : null;
  const runLink = runUrl ? '<p><a href="' + escapeHtml(runUrl) + '" target="_blank" rel="noopener">Open de volledige GitHub Actions-run ↗</a></p>' : "";
  const v = d.verwerking && typeof d.verwerking === "object" ? d.verwerking : null;
  const verwerkingsStappen = v ? [
    ["Uit de scraper", "opgehaald"],
    ["Na samenvoegen en ontdubbelen", "uniekNaSamenvoegen"],
    ["Na uitsluiten van agenda-items", "naAgendaFilter"],
    ["Binnen publicatievenster", "binnenPublicatievenster"],
    ["Na toekomstfilter", "naToekomstfilter"],
    ["Detailtekst nodig", "detailNodig"],
    ["Detailtekst binnen runlimiet", "detailBinnenLimiet"],
    ["In berichtverwerking", "inBerichtplanning"],
    ["Ongewijzigd gecontroleerd", "ongewijzigd"],
  ].filter(([, sleutel]) => Number.isFinite(Number(v[sleutel]))) : [];
  const verwerkingsHtml = verwerkingsStappen.length
    ? '<p><strong>Verwerkingsfunnel</strong></p><dl class="bronstatus-feiten">' +
      verwerkingsStappen.map(([label, sleutel]) => "<div><dt>" + escapeHtml(label) + "</dt><dd>" + escapeHtml(String(Number(v[sleutel]))) + "</dd></div>").join("") +
      "</dl>"
    : "";
  if (!feiten.length && !laatsteFout && !meldingenHtml && !d.nieuwsDetail && !d.agendaDetail && !runLink && !verwerkingsHtml) return "";
  return '<details class="bronstatus-techniek bronstatus-diagnostiek"><summary>Diagnostiek laatste poging</summary>' +
    (feiten.length ? '<dl class="bronstatus-feiten">' + feiten.map(([k, v]) => "<div><dt>" + escapeHtml(k) + "</dt><dd>" + escapeHtml(v) + "</dd></div>").join("") + "</dl>" : "") +
    verwerkingsHtml + (d.kwaliteit?.apart ? "" : detailRegel("Nieuwsdetailpagina's", d.nieuwsDetail)) + detailRegel("Agendadetailpagina's", d.agendaDetail) +
    laatsteFout + meldingenHtml + runLink + "</details>";
}

// Een kapotte bron: alles wat je nodig hebt om zelf te beoordelen of het echt een fout is.
function bronKaartHtml(b) {
  const r = b.reden || {};
  const kan = b.kan || {};
  const feiten = [];
  feiten.push(["Sinds", formatteerDatum(b.sinds)]);
  feiten.push(["Laatst goed opgehaald", b.meldtLijst ? (b.laatsteLijstGelezen ? formatteerDatum(b.laatsteLijstGelezen) : "nog nooit gelukt (sinds de lijstcontrole)") : b.laatsteSucces ? formatteerDatum(b.laatsteSucces) : "onbekend (nog niet bijgehouden)"]);
  if (b.meldtLijst) feiten.push(["Rijen in de lijst (laatste poging)", String(b.gezien || 0)]);
  feiten.push(["Laatste poging", formatteerDatum(b.laatsteScrape)]);
  const lb = b.laatsteBericht;
  const berichtHtml = lb && lb.kop
    ? `${lb.url ? `<a href="${escapeHtml(veiligeUrl(lb.url))}" target="_blank" rel="noopener">${escapeHtml(lb.kop)} ↗</a>` : escapeHtml(lb.kop)}${lb.tijd ? ` <span class="bronstatus-klein">(${escapeHtml(formatteerDatum(lb.tijd))})</span>` : ""}`
    : "geen bekend";
  const nu = r.nu
    ? { label: "Wat er nu terugkomt", html: `<code>${escapeHtml(r.nu)}</code>` }
    : r.hint && r.hint.bericht
      ? { label: "Laatst bekende foutmelding", html: `<code>${escapeHtml(r.hint.bericht)}</code>${r.hint.tijd ? ` <span class="bronstatus-klein">(${escapeHtml(formatteerDatum(r.hint.tijd))})</span>` : ""}` }
      : null;
  // Een bewuste blokkade (bot-controle, firewall) is geen storing: eigen label, en de zekerheid met het bewijs erbij.
  const bl = r.categorie === "vaste-blokkade" ? r.blokkade || {} : null;
  if (bl) {
    if (bl.zekerheid) feiten.push(["Zekerheid", { bevestigd: "bevestigd (de site meldt het zelf)", sterk: "sterk (kenmerken en uitdagingspagina)", waarschijnlijk: "waarschijnlijk" }[bl.zekerheid] || bl.zekerheid]);
    if (bl.sinds) feiten.push(["Geblokkeerd sinds", `${formatteerDatum(bl.sinds)} (${bl.opeenvolgend || 1}x achter elkaar)`]);
    feiten.push(["Aanhoudend?", bl.aanhoudend ? "ja, gaat niet vanzelf over" : "nog niet zeker"]);
    if (bl.bewijs) feiten.push(["Bewijs", bl.bewijs]);
  }
  const blokkadeChip = bl ? ` <span class="chip bronstatus-chip-blokkade" title="${escapeHtml(bl.aanhoudend ? "Aanhoudende blokkade" : "Blokkade, nog niet zeker aanhoudend")}">${escapeHtml(bl.leverancier ? `${bl.leverancier}-blokkade` : "blokkade")}${bl.aanhoudend ? " · aanhoudend" : ""}</span>` : "";
  const acties = [];
  if (b.url) acties.push(`<a href="${escapeHtml(veiligeUrl(b.url))}" target="_blank" rel="noopener">Open de bron ↗</a>`);
  if (kan.verwijderen) acties.push(`<a href="${escapeHtml(verwijderBronLink(b.id))}" target="_blank" rel="noopener">Bron verwijderen ↗</a>`);
  let noot = "";
  if (r.actie) noot = ""; // oudere bronstatus.json zonder advies krijgt nog de korte noot
  else if (kan.herstellen === false && kan.verwijderen === false) noot = "Deze bron heeft een eigen scraper (code): herstellen of verwijderen kan niet vanaf hier en vraagt een aanpassing in de code.";
  else if (kan.herstellen && r.categorie === "leeg") noot = "Dagelijks zoekt het systeem zelf naar een werkende manier om deze bron op te halen. Dat levert een voorstel op GitHub op dat jij kunt goedkeuren.";
  return `
    <article class="bronstatus-kaart bronstatus-${escapeHtml(b.status)}">
      <div class="bronstatus-kop"><strong>${escapeHtml(b.naam)}</strong> <span class="chip bronstatus-chip-${escapeHtml(b.status)}">${b.status === "stuk" ? "stuk" : "let op"}</span>${blokkadeChip} <code class="bronstatus-id">${escapeHtml(b.id)}</code></div>
      <p class="bronstatus-reden">${escapeHtml(r.tekst || "Reden onbekend.")}</p>
      ${r.actie ? `<p class="bronstatus-advies"><strong>Wat doe jij:</strong> ${escapeHtml(r.actie)}</p>` : ""}
      <dl class="bronstatus-feiten">
        ${feiten.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}
        <div><dt>Laatste goede bericht</dt><dd>${berichtHtml}</dd></div>
      </dl>
      ${bronDiagnostiekHtml(b)}
      ${r.oorzaak || nu ? `<details class="bronstatus-techniek"><summary>Oorzaak en foutmelding</summary>${r.oorzaak ? `<p>${escapeHtml(r.oorzaak)}</p>` : ""}${nu ? `<p>${escapeHtml(nu.label)}: ${nu.html}</p>` : ""}</details>` : ""}
      ${acties.length ? `<p class="bronstatus-acties">${acties.join(" · ")}</p>` : ""}
      ${noot ? `<p class="uitleg">${escapeHtml(noot)}</p>` : ""}
    </article>`;
}

function renderBronstatus() {
  const vak = document.getElementById("bronstatus-inhoud");
  if (!vak) return;
  const achter = (state.status?.perGemeente || []).filter(g => g.gemist);
  const waarschuwing = achter.map(g =>
    `<p class="bronstatus-reden" role="status">⚠ ${escapeHtml(g.naam)} · ${escapeHtml(g.reden || "Levering ontbreekt")}.${g.tijd ? " Laatste geldige gegevens van " + escapeHtml(formatteerDatum(g.tijd)) + "." : ""}</p>`
  ).join("");
  const view = state.bronstatus;
  const teken = document.getElementById("bronstatus-teken");
  const geopend = mobiel?.openBronnen(vak);
  const stuk = bronstatusLijst("stuk");
  const letop = bronstatusLijst("letop");
  if (teken) {
    teken.hidden = !(stuk.length || letop.length || achter.length);
    teken.textContent = String(stuk.length || "!");
    teken.classList.toggle("tab-teken-let-op", !stuk.length);
    teken.title = achter.length ? "Gegevens van een gemeente ontbreken" : stuk.length ? `${stuk.length} bron(nen) stuk` : "Een bron vraagt aandacht";
  }
  if (!view || !view.bronnen) {
    vak.innerHTML = '<h2>Bronstatus</h2>' + waarschuwing + '<p class="uitleg">De bronstatus verschijnt na de eerstvolgende run van de workflow.</p>';
    return;
  }
  const gezond = bronstatusLijst("gezond");
  const s = view.samenvatting || {};
  vak.innerHTML = `
    <h2>Bronstatus</h2>
    ${waarschuwing}
    <p class="uitleg">Elke bron heeft een eigen controleschema. Een leesbare lijst zonder relevante berichten kan gezond zijn. Bij <strong>let op</strong> is de controle onvolledig of vraagt de inhoud aandacht. Bij <strong>stuk</strong> lukt het herhaaldelijk niet om de bron te lezen of berichten te vinden. Bijgewerkt ${escapeHtml(formatteerDatum(view.gegenereerdOp))}.</p>
    <p class="bronstatus-samenvatting"><strong>${s.stuk || 0}</strong> stuk · <strong>${s.letOp || 0}</strong> let op · <strong>${s.gezond || 0}</strong> gezond</p>
    ${stuk.length || letop.length ? [...stuk, ...letop].map(bronKaartHtml).join("") : achter.length ? "" : '<p class="bronstatus-allesgoed">Alle bronnen doen het.</p>'}
    ${gezond.length ? `<details class="bronstatus-gezond"><summary>Gezonde bronnen (${gezond.length})</summary><ul>${gezond.map((b) => `<li><span>${escapeHtml(b.naam)}</span> <span class="bronstatus-klein">laatst opgehaald ${escapeHtml(formatteerDatum(b.laatsteScrape))}${b.laatsteBericht && b.laatsteBericht.kop ? `, laatste bericht: ${escapeHtml(b.laatsteBericht.kop)}` : ""}</span>${bronDiagnostiekHtml(b)}</li>`).join("")}</ul></details>` : ""}`;
  mobiel?.bronnen(vak, s, geopend, view.gegenereerdOp);
}

// Waarschuwing bij een bericht uit een bron die nu niet werkt: er kan nieuwer nieuws zijn dat we missen.
function bronStukTekst(bronId) {
  const b = state.bronstatus && state.bronstatus.bronnen && state.bronstatus.bronnen[bronId];
  return b && b.status === "stuk" ? "Deze bron werkt nu niet goed: er kan nieuwer nieuws zijn dat we missen. Zie het tabblad Bronstatus." : "";
}

// --- volledige tekst uit het tekstarchief ----------------------------------------

// data/<map>/teksten/JJJJ-MM-DD.json: per publicatiedag één bestand, pas geladen als
// een bericht van die dag wordt geopend. Een bestand blijft onthouden; staat het
// bericht er niet in en is het bestand ouder dan een minuut, dan halen we het
// opnieuw op (ANHP schrijft elk uur nieuwe teksten bij).
const tekstBestanden = new Map(); // dag -> { tijd, belofte }
const TEKSTBESTAND_VERS_MS = 60 * 1000;

async function zoekInTekstBestand(dag, sleutel) {
  const haal = () => {
    const invoer = { tijd: Date.now(), belofte: laadSamen(`teksten/${dag}.json`).catch(() => null) };
    tekstBestanden.set(dag, invoer);
    return invoer;
  };
  const uitBestand = (bestand) => (bestand && bestand.items && bestand.items[sleutel]) || null;
  let invoer = tekstBestanden.get(dag) || haal();
  let item = uitBestand(await invoer.belofte);
  if (!item && Date.now() - invoer.tijd > TEKSTBESTAND_VERS_MS) item = uitBestand(await haal().belofte);
  return item;
}

// De dagen waarop de tekst van dit bericht kan staan: de dag van het bericht zelf en
// die van zijn nieuwste versie (bij een nieuwe versie is de tijd het moment van de
// wijziging, en de archieftekst is die van de nieuwste versie).
function tekstDagenVoor(r) {
  const dagen = [];
  const voeg = (iso) => {
    const d = iso ? dagVan(iso) : null;
    if (d && !dagen.includes(d)) dagen.push(d);
  };
  voeg(r.tijd);
  const nieuwste = state.berichten
    .filter((x) => x.groepId === r.groepId)
    .sort((a, b) => (b.versie || 1) - (a.versie || 1))[0];
  if (nieuwste) voeg(nieuwste.tijd);
  voeg(r.eerstGezienOp);
  return dagen;
}

async function haalVolledigeTekst(r) {
  if (!r.url) return null;
  for (const dag of tekstDagenVoor(r)) {
    const item = await zoekInTekstBestand(dag, `n:${r.url}`);
    if (item && item.tekst) return item;
  }
  return null;
}

// De dagen waarop de tekst van een agenda-item kan staan. De eerste is de regel van de kern
// (agendaArchiefDag in kern/signalering/prioriteit/tekst.js): de startdag, behalve als het item
// al bezig was toen het voor het eerst werd gezien. De andere twee zijn reserve, voor teksten die
// onder een andere dag zijn opgeslagen. Verander je de regel in de kern, verander hem dan hier mee.
function agendaTekstDagen(item) {
  const dagen = [];
  const voeg = (d) => {
    if (d && !dagen.includes(d)) dagen.push(d);
  };
  const gezien = item.eerstGezienOp ? dagVan(item.eerstGezienOp) : null;
  voeg(gezien && item.startDag && gezien > item.startDag ? gezien : item.startDag || gezien);
  voeg(item.startDag);
  voeg(gezien);
  return dagen;
}

// Items uit een bericht of termijn hebben geen eigen pagina: hun tekst is die van het bericht
// (n:<url>, onder de dag van het bericht). Alle andere items staan onder a:<id>.
async function haalAgendaTekst(item) {
  if ((item.afkomst === "bericht" || item.afkomst === "termijn") && item.berichtId) {
    const record = state.perGroep.get(item.berichtId);
    if (record) return haalVolledigeTekst(record);
  }
  const sleutel = item.afkomst === "bron" ? `a:${item.id}` : item.url ? `n:${item.url}` : null;
  if (!sleutel) return null;
  for (const dag of agendaTekstDagen(item)) {
    const gevonden = await zoekInTekstBestand(dag, sleutel);
    if (gevonden && gevonden.tekst) return gevonden;
  }
  return null;
}

// Alinea's gescheiden door een lege regel; regels die met "• " beginnen worden een lijst.
function tekstNaarHtml(tekst) {
  const alineas = String(tekst || "")
    .split(/\n{2,}/)
    .map((a) => a.trim())
    .filter(Boolean);
  const uit = [];
  let lijst = [];
  const sluitLijst = () => {
    if (lijst.length) uit.push(`<ul>${lijst.join("")}</ul>`);
    lijst = [];
  };
  for (const a of alineas) {
    if (a.startsWith("• ")) {
      lijst.push(`<li>${escapeHtml(a.slice(2))}</li>`);
    } else {
      sluitLijst();
      uit.push(`<p>${escapeHtml(a)}</p>`);
    }
  }
  sluitLijst();
  return uit.join("");
}

function renderGeenVolledigeTekst(r) {
  const reden = r.seed ? "<p>Dit bericht is bij de start van de nieuwsdienst overgenomen uit de feed.</p>" : "";
  const knop = r.url
    ? `<p><a class="knop knop-klein" href="${escapeHtml(veiligeUrl(r.url))}" target="_blank" rel="noopener">Naar de bron ↗</a></p>`
    : "";
  return `<p class="wire-tekst-melding">Volledige tekst niet beschikbaar.</p>${reden}${knop}`;
}

// Vult het tekstvak van de pop-up. Een fout of een ontbrekende tekst geeft de
// terugval: de kop (staat al boven), de melding en een knop naar de bron.
async function vulVolledigeTekst(r) {
  const hoofd = document.getElementById("modal-hoofd");
  const vak = hoofd && hoofd.querySelector(`[data-wire-tekst="${CSS.escape(r.id)}"]`);
  if (!vak) return;
  let item = null;
  try {
    item = await haalVolledigeTekst(r);
  } catch {
    item = null;
  }
  // De pop-up kan intussen een ander bericht tonen.
  if (!vak.isConnected || !state.popup || state.popup.soort === "agenda" || state.popup.id !== r.id) return;
  if (item && item.tekst) {
    const nieuwer = (item.versie || 1) > (r.versie || 1);
    vak.innerHTML =
      (nieuwer ? '<p class="wire-tekst-melding">Dit is de tekst van een nieuwere versie van het bericht.</p>' : "") +
      tekstNaarHtml(item.tekst);
  } else {
    vak.innerHTML = renderGeenVolledigeTekst(r);
  }
}

// Vult het tekstvak van de agenda-pop-up, op dezelfde manier als vulVolledigeTekst bij nieuws.
async function vulAgendaTekst(item, dag) {
  const hoofd = document.getElementById("modal-hoofd");
  const vak = hoofd && hoofd.querySelector(`[data-agenda-tekst="${CSS.escape(item.id)}"]`);
  if (!vak) return;
  let gevonden = null;
  try {
    gevonden = await haalAgendaTekst(item);
  } catch {
    gevonden = null;
  }
  // De pop-up kan intussen een ander agendapunt (of een bericht) tonen.
  const p = state.popup;
  if (!vak.isConnected || !p || p.soort !== "agenda" || p.id !== item.id || (p.dag || item.startDag) !== dag) return;
  vak.innerHTML = gevonden && gevonden.tekst ? tekstNaarHtml(gevonden.tekst) : renderGeenVolledigeTekst(item);
}

// --- één bericht ---------------------------------------------------------------

// Samengesteld nieuws (scraper/samengesteld.js): een kop en één of twee alinea's, door de AI
// geschreven uit publicaties van meerdere lokale media, met links naar alle publicaties.
function publicatieLinks(bronnen) {
  return bronnen
    .map((b) => {
      const d = new Date(b.datum);
      const wanneer = isNaN(d.getTime())
        ? ""
        : ` <span class="wire-bron-tijd">(${escapeHtml(d.toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TIJDZONE }))})</span>`;
      return `<li><a class="wire-bron-link" href="${escapeHtml(veiligeUrl(b.url))}" target="_blank" rel="noopener">${escapeHtml(b.bronNaam || "bron")}: ${escapeHtml(b.titel || "artikel")} ↗</a>${wanneer}</li>`;
    })
    .join("");
}

function renderSamengesteld(r) {
  const bronnen = Array.isArray(r.samengesteld && r.samengesteld.bronnen) ? r.samengesteld.bronnen : [];
  const delen = [tekstNaarHtml(r.tekst)];
  delen.push(
    `<p><span class="wire-label ai">AI</span>Samengesteld door AI uit ${bronnen.length} publicaties van lokale media. Controleer de feiten via de bronnen voor gebruik.</p>`
  );
  if (bronnen.length) {
    const items = publicatieLinks(bronnen);
    delen.push(`<p>Gepubliceerd door:</p><ul>${items}</ul>`);
  }
  if (r.versie > 1) {
    const datum = new Date(r.bijgewerktOp || r.gecontroleerdOp);
    const wanneer = Number.isFinite(datum.getTime()) ? datum.toLocaleString("nl-NL", {
      day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: TIJDZONE,
    }) : "";
    delen.push(`<p>Bijgewerkt ${escapeHtml(wanneer)}. Er is een publicatie bijgekomen. De tijd in de lijst is die van de eerste versie.</p>`);
  }
  return delen.join("");
}

// Besluitenlijst van de raadsvergadering (scraper/besluitenlijst.js): één alinea per besluit,
// door de AI geschreven uit de officiële besluitenlijst en door de code gecontroleerd.
function renderBesluitenlijst(r) {
  const b = r.besluitenlijst || {};
  const delen = [tekstNaarHtml(r.tekst)];
  const door = b.alineasDoorCode ? ` ${b.alineasDoorCode} van de ${b.aantalBlokken} alinea's zijn kale regels die de code zelf uit de lijst haalde.` : "";
  delen.push(
    `<p><span class="wire-label ai">AI</span>Alinea's door AI geschreven uit de officiële besluitenlijst; getallen, namen en stemuitslagen zijn door de code gecontroleerd.${escapeHtml(door)} Controleer bij twijfel de lijst zelf.</p>`
  );
  const links = [];
  if (b.pdfUrl) links.push(`<li><a class="wire-bron-link" href="${escapeHtml(veiligeUrl(b.pdfUrl))}" target="_blank" rel="noopener">${escapeHtml(b.docNaam || "Besluitenlijst (pdf)")} ↗</a></li>`);
  if (b.vergaderUrl) links.push(`<li><a class="wire-bron-link" href="${escapeHtml(veiligeUrl(b.vergaderUrl))}" target="_blank" rel="noopener">Vergadering en stukken op iBabs ↗</a></li>`);
  if (links.length) delen.push(`<p>Bron:</p><ul>${links.join("")}</ul>`);
  return delen.join("");
}

// Verslag van de raadsvergadering (scraper/verslag.js): per onderwerp een kop en een alinea, door de AI
// geschreven uit het woordelijke verslag en door de code gecontroleerd.
function renderVerslag(r) {
  const v = r.verslag || {};
  const delen = [tekstNaarHtml(r.tekst)];
  delen.push(
    `<p><span class="wire-label ai">AI</span>Door AI geschreven uit het woordelijke verslag van de raadsvergadering${v.datum ? ` van ${escapeHtml(v.datum)}` : ""}; getallen, namen en datums zijn door de code gecontroleerd tegen de tekst van het verslag. Controleer bij twijfel het verslag zelf.</p>`
  );
  const links = [];
  if (v.pdfUrl) links.push(`<li><a class="wire-bron-link" href="${escapeHtml(veiligeUrl(v.pdfUrl))}" target="_blank" rel="noopener">${escapeHtml(v.docNaam || "Verslag (pdf)")} ↗</a></li>`);
  if (v.vergaderUrl) links.push(`<li><a class="wire-bron-link" href="${escapeHtml(veiligeUrl(v.vergaderUrl))}" target="_blank" rel="noopener">Vergadering en stukken op iBabs ↗</a></li>`);
  if (links.length) delen.push(`<p>Bron:</p><ul>${links.join("")}</ul>`);
  return delen.join("");
}

function renderWireDetail(r) {
  if (r.samengesteld) return renderSamengesteld(r);
  if (r.besluitenlijst) return renderBesluitenlijst(r);
  if (r.verslag) return renderVerslag(r);
  const delen = [];
  if (r.alert && state.alertModus === "aan") {
    delen.push(`<p><span class="wire-label waarschuwing">${r.alert.niveau === "rood" ? "Alert" : "Mogelijk groot"}</span>${escapeHtml(r.alert.reden)}</p>`);
  }

  const herkomst = herkomstVan(r);
  if (r.stemming) {
    delen.push(renderStemming(r));
  } else if (r.camera) {
    delen.push(renderCamera(r));
  } else if (r.aanbesteding) {
    delen.push(renderAanbesteding(r));
  } else {
    // De volledige, opgeschoonde tekst uit het tekstarchief. Het vak wordt na het
    // tonen van de pop-up gevuld (vulVolledigeTekst), zodat de pop-up meteen opent.
    delen.push(`<div class="wire-volledig" data-wire-tekst="${escapeHtml(r.id)}"><p class="wire-tekst-melding">Volledige tekst laden…</p></div>`);
    // Een korte toelichting bij de kop of de herkomst.
    if (r.ai && r.kopSpelling !== "terugval") {
      delen.push('<p><span class="wire-label ai">AI</span>De kop is automatisch geschreven uit de bron. Controleer de feiten voor gebruik.</p>');
    } else if (herkomst === "signaal") {
      delen.push('<p><span class="wire-label signaal">Signaal</span>Artikel of agenda van een andere redactie: alleen de kop en een link. Lees het artikel via de bron.</p>');
    } else if (r.controle === "cijfers-afgekeurd") {
      delen.push('<p><span class="wire-label waarschuwing">Afgekeurd</span>De AI-kop bevatte een getal dat niet in de bron staat. Dit is de originele kop.</p>');
    } else if (r.controle === "ai-onvoldoende-tekst") {
      delen.push("<p>De brontekst was te kort voor de AI om een kop te schrijven. Dit is de originele kop.</p>");
    } else if (herkomst === "onbekend") {
      delen.push("<p>Alleen de kop en een link: deze bron heeft nog geen profiel (instellingen) in zijn bronbestand.</p>");
    }
  }

  if (r.versie > 1) {
    delen.push("<p>Nieuwe versie van een eerder bericht. De tijd is het moment waarop de wijziging is opgemerkt.</p>");
  }
  delen.push(`<p>Bron: <a class="wire-bron-link" href="${escapeHtml(veiligeUrl(r.url))}" target="_blank" rel="noopener">${escapeHtml(r.bronNaam || "bron")} ↗</a></p>`);
  for (const id of r.bronvarianten || []) {
    delen.push(`<button type="button" class="chip chip-bericht" data-actie="open-bericht" data-id="${escapeHtml(id)}">Andere vermelding bij dezelfde bron</button>`);
  }
  if (r.ookGemeld && r.ookGemeld.length) {
    const links = r.ookGemeld
      .map((o) => o.samenId
        ? `<button type="button" class="chip chip-bericht" data-actie="open-bericht" data-id="${escapeHtml(o.samenId)}">Lees samengesteld bericht en alle bronnen</button>`
        : `<a class="wire-bron-link" href="${escapeHtml(veiligeUrl(o.url))}" target="_blank" rel="noopener">${escapeHtml(o.bronNaam || "bron")} ↗</a>`)
      .join(", ");
    delen.push(`<p>Ook gemeld door: ${links}</p>`);
  }
  return delen.join("");
}

// --- Cameratoezicht -------------------------------------------------------------

const CAMERA_SOORT = { aanwijzing: "Aanwijzing", extra: "Extra camera's", verlenging: "Verlenging" };

function datumLang(dag) {
  return new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// De reeks (alle besluiten van dezelfde plek) waar dit bericht bij hoort, en zijn plek erin.
function cameraReeksVan(r) {
  for (const reeks of state.cameraReeksen) {
    const besluit = (reeks.besluiten || []).find((b) => b.url === r.url);
    if (besluit) return { reeks, besluit };
  }
  return null;
}

function renderCamera(r) {
  const c = r.camera || {};
  const gevonden = cameraReeksVan(r);
  const rij = (label, waarde) => (waarde ? `<div class="stemming-rij"><dt>${label}</dt><dd>${waarde}</dd></div>` : "");
  const plek = [c.locatie ? escapeHtml(c.locatie) : "", c.plaats ? escapeHtml(c.plaats) : ""].filter(Boolean).join(", ");
  const periode = c.start && c.eind ? `${escapeHtml(datumLang(c.start))} t/m ${escapeHtml(datumLang(c.eind))}` : "";
  const positie = gevonden ? `${gevonden.besluit.nr}e van ${gevonden.reeks.aantal} besluit${gevonden.reeks.aantal === 1 ? "" : "en"} voor deze plek` : "";
  const redenen = Array.isArray(c.redenCategorieen) && c.redenCategorieen.length ? c.redenCategorieen.map(escapeHtml).join(", ") : "";
  return (
    `<section class="stemming">` +
    `<p><span class="wire-label ${gevonden && gevonden.besluit.nr === 1 && c.soort === "aanwijzing" ? "waarschuwing" : "signaal"}">Cameratoezicht</span>` +
    `<strong>${escapeHtml(CAMERA_SOORT[c.soort] || "Besluit")}</strong></p>` +
    `<dl class="stemming-lijst">` +
    rij("Plek", plek) +
    rij("Periode", periode) +
    rij("In de reeks", escapeHtml(positie)) +
    rij("Aanleiding", redenen) +
    `</dl>` +
    (c.redenSamenvatting ? `<p class="stemming-aanleiding">${escapeHtml(c.redenSamenvatting)}</p>` : "") +
    `<p class="stemming-bron">Besluit uit officielebekendmakingen.nl (officiële bron).</p>` +
    `</section>`
  );
}

const AANBESTEDING_SOORT = {
  aankondiging: "Aankondiging van een opdracht",
  vooraankondiging: "Vooraankondiging",
  marktconsultatie: "Marktconsultatie",
  gunning: "Gunning",
  "zonder-gunning": "Afgerond zonder gunning",
  ingetrokken: "Ingetrokken",
  wijziging: "Wijziging",
  "voornemen-zonder-aanbesteding": "Voornemen tot gunning zonder aanbesteding",
  overig: "Publicatie",
};

function aanbestedingEuro(n) {
  const x = Number(n);
  return Number.isFinite(x) && x > 0 ? `€ ${Math.round(x).toLocaleString("nl-NL")}` : "";
}

// Aanbesteding uit TED of TenderNed: soort, bedragen, winnaar en sluitingsdatum.
function renderAanbesteding(r) {
  const a = r.aanbesteding || {};
  const rij = (label, waarde) => (waarde ? `<div class="stemming-rij"><dt>${label}</dt><dd>${waarde}</dd></div>` : "");
  const winnaars = Array.isArray(a.winnaars) && a.winnaars.length ? a.winnaars.map(escapeHtml).join(", ") : "";
  const bronNaam = a.bron === "ted" ? "TED (Europese databank)" : "TenderNed";
  const markering = a.soort === "gunning" ? "signaal" : a.soort === "zonder-gunning" || a.soort === "ingetrokken" ? "waarschuwing" : "";
  return (
    `<section class="stemming">` +
    `<p><span class="wire-label ${markering}">Aanbesteding</span><strong>${escapeHtml(AANBESTEDING_SOORT[a.soort] || "Publicatie")}</strong></p>` +
    `<dl class="stemming-lijst">` +
    rij("Opdracht", a.naam ? escapeHtml(a.naam) : "") +
    rij("Opdrachtgever", a.koper ? escapeHtml(a.koper) : "") +
    rij("Geraamde waarde", escapeHtml(aanbestedingEuro(a.geraamdeWaarde))) +
    rij("Gegunde waarde", escapeHtml(aanbestedingEuro(a.gegundeWaarde))) +
    rij("Winnaar", winnaars) +
    rij("Sluitingsdatum", a.sluitingsdatum ? escapeHtml(datumLang(a.sluitingsdatum)) : "") +
    rij("Procedure", a.procedure ? escapeHtml(a.procedure) : "") +
    rij("Type publicatie", a.typePublicatie ? escapeHtml(a.typePublicatie) : "") +
    `</dl>` +
    (a.soort === "zonder-gunning" ? `<p class="stemming-aanleiding">Het bericht meldt geen winnaar en geen gegund bedrag. Lees de bron om te zien waarom.</p>` : "") +
    `<p class="stemming-bron">Publicatie uit ${bronNaam} (officiële bron).</p>` +
    `</section>`
  );
}

// Zijbalk van de pop-up: de tijdlijn van één aanbesteding (aankondiging, gunning, wijziging).
function renderAanbestedingTijdlijn(r) {
  const t = r.aanbesteding && Array.isArray(r.aanbesteding.tijdlijn) ? r.aanbesteding.tijdlijn : [];
  if (t.length < 2) return "";
  const nieuwsteVan = (url) => {
    let beste = null;
    for (const x of state.perGroep.values()) if (x.url === url) beste = x;
    return beste;
  };
  const leden = t
    .map((p) => {
      const tekst = `${datumKort(p.datum)} ${AANBESTEDING_SOORT[p.soort] || "Publicatie"}`;
      if (p.url === r.url) return `<span class="chip chip-bericht chip-actief" aria-current="true">${escapeHtml(tekst)}</span>`;
      const record = nieuwsteVan(p.url);
      if (record) return `<button type="button" class="chip chip-bericht" data-actie="open-bericht" data-id="${escapeHtml(record.id)}">${escapeHtml(tekst)}</button>`;
      return `<a class="chip chip-bericht" href="${escapeHtml(veiligeUrl(p.url))}" target="_blank" rel="noopener">${escapeHtml(tekst)} ↗</a>`;
    })
    .join("");
  return `<section class="modal-blok"><p class="modal-blok-titel">Verloop van deze aanbesteding</p><div class="wire-chips wire-chips-kolom">${leden}</div></section>`;
}

// Zijbalk van de pop-up: alle besluiten van dezelfde plek, om tussen te navigeren.
function renderCameraReeks(r) {
  const gevonden = cameraReeksVan(r);
  if (!gevonden) return "";
  const { reeks } = gevonden;
  const nieuwsteVan = (url) => {
    let beste = null;
    for (const x of state.perGroep.values()) if (x.url === url) beste = x;
    return beste;
  };
  const leden = reeks.besluiten
    .map((b) => {
      const huidig = b.url === r.url;
      const tekst = `${b.nr}. ${CAMERA_SOORT[b.soort] || "Besluit"} ${datumKort(b.start)} – ${datumKort(b.eind)}`;
      const record = nieuwsteVan(b.url);
      if (huidig) return `<span class="chip chip-bericht chip-actief" aria-current="true">${escapeHtml(tekst)}</span>`;
      if (record) return `<button type="button" class="chip chip-bericht" data-actie="open-bericht" data-id="${escapeHtml(record.id)}">${escapeHtml(tekst)}</button>`;
      return `<a class="chip chip-bericht" href="${escapeHtml(veiligeUrl(b.url))}" target="_blank" rel="noopener" title="Dit besluit staat niet meer in de stroom: open de bron">${escapeHtml(tekst)} ↗</a>`;
    })
    .join("");
  const plek = reeks.plaats ? `${reeks.locatie} (${reeks.plaats})` : reeks.locatie;
  return (
    `<section class="modal-blok"><p class="modal-blok-titel">Reeks: ${escapeHtml(plek)}</p>` +
    `<p class="modal-blok-tekst">${reeks.aantal} besluit${reeks.aantal === 1 ? "" : "en"}, ${escapeHtml(datumKort(reeks.start))} t/m ${escapeHtml(datumKort(reeks.eind))}</p>` +
    `<div class="wire-chips wire-chips-kolom">${leden}</div></section>`
  );
}

// Een motie waarover gestemd is: uitslag, balk voor/tegen, fracties, indiener
// en de strekking (wat de motie vraagt). Alles komt uit scrapers/moties.js.
function renderStemming(r) {
  const s = r.stemming || {};
  const k = r.strekking || {};
  const gestemd = ["aangenomen", "verworpen"].includes(s.uitslag);
  const status = new Map([
    ["aangenomen", "Aangenomen"], ["verworpen", "Verworpen"],
    ["ingediend", "Ingediend · nog geen definitieve stemuitslag bekend"],
    ["aangehouden", "Aangehouden"], ["ingetrokken", "Ingetrokken"],
  ]).get(s.uitslag) || "Status onbekend";
  const voor = gestemd && Number.isFinite(s.voorPct) ? Math.max(0, Math.min(100, s.voorPct)) : null;
  const tegen = voor === null ? null : 100 - voor;
  const lijst = (a) => (Array.isArray(a) && a.length ? a.map(escapeHtml).join(", ") : "");
  const rij = (label, waarde) => (waarde ? `<div class="stemming-rij"><dt>${label}</dt><dd>${waarde}</dd></div>` : "");

  const wanneer = [];
  if (s.vergadering) wanneer.push(escapeHtml(s.vergadering));
  if (s.vergaderdatum) wanneer.push(escapeHtml(datumKort(s.vergaderdatum)));
  const agendapunt = [s.agendapunt ? escapeHtml(s.agendapunt) : "", wanneer.length ? `(${wanneer.join(", ")})` : ""].filter(Boolean).join(" ");

  const indiener = [s.indiener ? escapeHtml(s.indiener) : "", lijst(s.fracties) ? `(${lijst(s.fracties)})` : ""].filter(Boolean).join(" ");

  const balk =
    voor === null
      ? ""
      : `<div class="stemming-balk" role="img" aria-label="${voor}% voor, ${tegen}% tegen">` +
        `<span class="stemming-voor" style="width: ${voor}%"></span><span class="stemming-tegen" style="width: ${tegen}%"></span></div>` +
        `<p class="stemming-pct"><span>${voor}% voor</span><span>${tegen}% tegen</span></p>`;

  let strekking = "";
  if (k.tekst) {
    const titel = k.bron === "begin" ? "Begin van de motietekst" : "Strekking";
    strekking =
      `<div class="stemming-strekking">` +
      (k.aanleiding ? `<p class="stemming-aanleiding">${escapeHtml(k.aanleiding)}</p>` : "") +
      `<p><span class="wire-label">${titel}</span>${escapeHtml(k.tekst)}</p></div>`;
  } else {
    strekking = "<p>De tekst van de motie kon niet worden gelezen. Open de bron voor de strekking.</p>";
  }

  return (
    `<section class="stemming">` +
    `<p><span class="wire-label ${gestemd ? `stemming-${s.uitslag}` : ""}">${gestemd ? "Stemming" : "Status"}</span>` +
    `<strong>${status}</strong></p>` +
    balk +
    `<dl class="stemming-lijst">` +
    rij("Voor", lijst(s.fractiesVoor)) +
    rij("Tegen", lijst(s.fractiesTegen)) +
    rij("Indiener", indiener) +
    rij("Mede-ondertekend", (Array.isArray(s.medeondertekenaars) && s.medeondertekenaars.length ? s.medeondertekenaars.map(escapeHtml).join("; ") : "")) +
    rij("Agendapunt", agendapunt) +
    `</dl>` +
    strekking +
    `<p class="stemming-bron">Motiegegevens uit iBabs (officiële bron).</p>` +
    `</section>`
  );
}

// Chips onder de meta-regel: wie meldt het nog meer, wat staat ervan in de
// agenda en welke berichten gaan over dezelfde zaak.
function renderWireChips(r) {
  const chips = [];
  if (r.ookGemeld && r.ookGemeld.length) {
    const namen = r.ookGemeld.map((o) => o.bronNaam).filter(Boolean);
    chips.push(`<span class="chip chip-ook" title="Dezelfde gebeurtenis, andere bron">ook: ${escapeHtml(namen.slice(0, 2).join(", "))}${namen.length > 2 ? ` +${namen.length - 2}` : ""}</span>`);
  }
  for (const id of (r.agendaIds || []).slice(0, 2)) {
    const item = state.agendaPerId.get(id);
    if (!item) continue;
    const termijn = item.afkomst === "termijn";
    const tekst = termijn
      ? `${item.kop.split(":")[0]} ${datumKort(item.startDag)}`
      : `Agenda: ${datumKort(item.startDag)}${item.heeftTijd ? ` ${tijdVan(item.start)}` : ""}`;
    chips.push(`<button type="button" class="chip chip-agenda" data-actie="naar-agenda" data-dag="${escapeHtml(item.startDag)}">${escapeHtml(tekst)}</button>`);
  }
  for (const id of (r.gerelateerd || []).slice(0, 3)) {
    const ander = state.perGroep.get(id);
    if (!ander || ander.groepId === r.groepId) continue;
    const kort = String(ander.kop || "").length > 34 ? `${String(ander.kop).slice(0, 33)}…` : String(ander.kop || "");
    chips.push(`<button type="button" class="chip chip-bericht" data-actie="open-bericht" data-id="${escapeHtml(ander.id)}" title="Zelfde zaak: ${escapeHtml(ander.kop || "")}">zie ook: ${escapeHtml(kort)}</button>`);
  }
  return chips.length ? `<div class="wire-chips">${chips.join("")}</div>` : "";
}

function renderWireItem(r, kolomCode) {
  if (r.signaal) {
    const eerste = r.bronnen[0];
    return `<details class="wire-item wire-signaal">
      <summary><span class="wire-label">Onbeoordeeld</span> ${escapeHtml(tijdVan(r.tijd))} · ${escapeHtml(eerste.bronNaam)} · ${escapeHtml(eerste.titel)}</summary>
      <p>Deze publicaties lijken op elkaar. Of ze over hetzelfde nieuwsfeit gaan, is nog niet gecontroleerd.</p>
      <ul>${publicatieLinks(r.bronnen)}</ul>
    </details>`;
  }
  const dag = dagVan(r.tijd);
  const tijd = r.heeftTijd ? tijdVan(r.tijd) : "–";
  const woorden = r.woorden == null ? "–" : `${r.woorden}${r.afgekapt ? "+" : ""}`;
  const prio = Number.isInteger(r.prio) ? r.prio : 3;
  const geel = r.stemming?.uitslag === "aangenomen" && !r.rood && prio !== 1;
  const heeftAlert = r.alert && state.alertModus === "aan" && new Date(r.alert.tot).getTime() > Date.now();
  const isNieuw = state.bezoekStart && String(r.eerstGezienOp) > state.bezoekStart;
  const roodLabel = r.rood?.label || (mobiel?.actief && r.rood?.reden ? "Waarom rood?" : "");
  const mobielBoven = mobiel?.actief ? mobiel.bovenregel(r, { tijd, prio, geel, isNieuw }) : "";
  // In de totaalkolom staat de tag erbij; in een tagkolom is dat overbodig.
  const tag = kolomCode === "ALL" && r.rubriek && r.rubriek !== "ALG" ? `<div class="meta-tag"><dt>tag</dt><dd>${escapeHtml(r.rubriek)}</dd></div>` : "";
  return `
    <article data-groep="${escapeHtml(r.groepId || r.id)}" class="wire-item prioriteit-${prio}${geel ? " motie-aangenomen" : ""}${r.rood ? " rood-prio" : ""}${heeftAlert ? ` heeft-alert alert-${r.alert.niveau}` : ""}" data-id="${escapeHtml(r.id)}"${r.rood ? ` title="${escapeHtml(r.rood.reden || "Groot onderwerp")}"` : ""}>
      ${mobielBoven}
      <div class="title-row">
        <button type="button" class="wire-kop" aria-haspopup="dialog">${isNieuw && !mobielBoven ? '<span class="nieuw-stip">nieuw</span> ' : ""}${escapeHtml(r.kop)}${r.versie > 1 ? ` <span class="versie-suffix">(${r.samengesteld ? "bijgewerkt" : r.versie})</span>` : ""}</button>
        ${roodLabel ? `<span class="chip chip-rood" title="${escapeHtml(r.rood.reden || "")}">${escapeHtml(roodLabel)}</span>` : ""}
        ${mobielBoven && r.tijdGeschat ? '<span class="chip chip-grijs" title="De bron vermeldt geen datum. Dit is de dag waarop ANHP het bericht voor het eerst zag.">* Datum geschat</span>' : ""}
        ${bronStukTekst(r.bronId) ? `<span class="chip bronstatus-chip-stuk" title="${escapeHtml(bronStukTekst(r.bronId))}">bron stuk</span>` : ""}
      </div>
      <dl class="wire-meta">
        <div class="meta-tijd"><dt>tijd</dt><dd>${tijd}</dd></div>
        <div class="meta-datum"${r.tijdGeschat ? ' title="Deze bron toont zelf geen datum bij het bericht: dit is de dag waarop NH-ANP het bericht voor het eerst op de lijst zag."' : ""}><dt>${dag ? `${escapeHtml(dag.slice(0, 4))}${r.tijdGeschat ? "*" : ""}` : "datum"}</dt><dd>${dag ? `${escapeHtml(datumKort(dag))}.` : "–"}</dd></div>
        <div><dt>woorden</dt><dd>${woorden}</dd></div>
        <div class="meta-versie"><dt>versie</dt><dd>${r.versie || 1}</dd></div>
        <div class="meta-prio"><dt>prio</dt><dd><span class="prio-waarde prio-${prio}">${prio}</span></dd></div>
        ${tag}
      </dl>
      ${renderWireChips(r)}
    </article>`;
}

// De lijst van één kolom. Apart, zodat zoeken alleen de lijst vervangt en het
// zoekveld zijn cursor houdt.
function kolomLijstHtml(code) {
  const { lijst, ouder, zoekt } = kolomBerichten(code);
  let vorigeDag;
  let html = lijst.map((r) => {
    const bericht = renderWireItem(r, code);
    if (!mobiel?.actief) return bericht;
    const dag = dagVan(r.tijd);
    const kop = dag !== vorigeDag ? mobiel.dagkop(dag) : "";
    vorigeDag = dag;
    return kop + bericht;
  }).join("");
  if (!html) {
    const gekozen = state.gemeente !== GEMEENTE_ALLES ? ` voor ${escapeHtml(gemeenteNaam())}` : "";
    html = `<p class="agenda-leeg">${zoekt ? "Niets gevonden." : `Geen berichten${gekozen} in de laatste drie dagen.`}</p>`;
  }
  if (ouder > 0) {
    html += `<button type="button" class="oudere-knop" data-actie="oudere" data-kolom="${escapeHtml(code)}">Oudere berichten (${ouder})</button>`;
  }
  // Op de telefoon schuift de agendabalk met de lijst mee.
  return mobiel?.actief ? liveAgendaHtml(code) + html : html;
}

function liveAgendaHtml(code) {
  const info = agendaVandaagInfo(code === "ALL" ? "" : code);
  // De blauwe balk onder de kolomkop, zoals bij het ANP: aantal, tijdbereik van vandaag, pijl.
  return `
        <button type="button" class="live-agenda${info.aantal === 0 ? " leeg" : ""}" data-actie="agenda-van-kolom" data-rubriek="${code === "ALL" ? "" : escapeHtml(code)}">
          <span class="agenda-aantal">${info.aantal}</span>
          <span class="agenda-label">${info.aantal === 0 ? "Geen agenda vandaag" : `Live agenda${info.bereik ? ` ${escapeHtml(info.bereik)}` : " vandaag"}`}</span>
          ${PIJL_SVG}
        </button>`;
}

function renderWireKolom(code, naam) {
  const agendaBalk = mobiel?.actief ? "" : liveAgendaHtml(code);
  const zoekOpen = state.zoekOpen.has(code) || Boolean(state.zoek[code]);

  return `
    <section class="wire-kolom${code === state.mobileKolom ? " actief" : ""}" data-kolom="${escapeHtml(code)}" aria-label="${escapeHtml(naam)}">
      <div class="wire-kaart">
        <div class="wire-kolom-kop">
          <h2 class="column-title">${escapeHtml(naam)}</h2>
          <div class="kolom-acties">
            <button type="button" class="icoon-knop" data-actie="zoek-toggle" data-kolom="${escapeHtml(code)}" aria-label="Zoeken in ${escapeHtml(naam)}" aria-expanded="${zoekOpen}" title="Zoeken">${ZOEK_SVG}</button>
            <details class="kolom-menu">
              <summary class="icoon-knop" aria-label="Menu van ${escapeHtml(naam)}" title="Menu">${MENU_SVG}</summary>
              <div class="kolom-menu-lijst">
                <button type="button" data-actie="kolom-verberg" data-kolom="${escapeHtml(code)}">Kolom verbergen</button>
              </div>
            </details>
          </div>
        </div>
        ${agendaBalk}
        <div class="wire-zoek-rij"${zoekOpen ? "" : " hidden"}>
          <input type="search" class="wire-zoek" data-actie="kolom-zoek" data-kolom="${escapeHtml(code)}" placeholder="Zoek" aria-label="Zoek in ${escapeHtml(naam)}" autocomplete="off" value="${escapeHtml(state.zoek[code] || "")}">
        </div>
        <div class="wire-lijst">${kolomLijstHtml(code)}</div>
      </div>
    </section>`;
}

function renderWire() {
  const container = document.getElementById("wire-kolommen");
  if (state.zichtbaar.length === 0) {
    container.innerHTML = '<p class="leeg">De nieuwsdienst heeft nog geen berichten. Die verschijnen na de eerstvolgende run van de workflow.</p>';
    document.getElementById("kolom-tabs").innerHTML = "";
    document.getElementById("kolommen-opties").innerHTML = "";
    mobiel?.zoekknop();
    return;
  }
  mobiel?.bewaarPosities();
  renderKolommenKiezer();
  renderKolomTabs();
  container.innerHTML = getoondeKolommen().map((k) => renderWireKolom(k.code, k.naam)).join("");
  mobiel?.toonKolom();
}

// ---------------------------------------------------------------------------
// Pop-up met het volledige bericht
// ---------------------------------------------------------------------------

let popupVorigeFocus = null;

// Het getoonde record: bij voorkeur het samengevoegde bericht uit de stroom (met
// "ook gemeld door"), anders een oudere versie uit de volledige lijst.
function zoekBericht(id) {
  return state.zichtbaar.find((r) => r.id === id) || state.berichten.find((r) => r.id === id) || null;
}

function popupMetaRegel(r) {
  const d = new Date(r.tijd);
  const dag = isNaN(d.getTime())
    ? "datum onbekend"
    : d.toLocaleDateString("nl-NL", { weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: TIJDZONE });
  const delen = [dag];
  if (r.heeftTijd) delen.push(tijdVan(r.tijd));
  if (["documentdatum", "ibabs-document"].includes(r.publicatie?.methode)) delen.push("Documentdatum");
  if (r.publicatie?.methode === "waarneming") {
    delen.push("Gesignaleerd door ANHP");
    if (r.publicatie.documentDatum) delen.push("Document " + datumKort(r.publicatie.documentDatum.slice(0, 10)));
  }
  if (r.opgehaaldOp && r.publicatie?.methode !== "waarneming") delen.push("Opgehaald " + formatteerDatum(r.opgehaaldOp));
  if (r.publicatie?.correctie) delen.push("Tijdzone gecorrigeerd naar Nederlandse tijd");
  delen.push(r.bronNaam || "bron onbekend");
  if (bronStukTekst(r.bronId)) delen.push("⚠ bron werkt nu niet goed");
  delen.push(`Prio: ${Number.isInteger(r.prio) ? r.prio : 3}`);
  delen.push(`Versie: ${r.versie || 1}`);
  if (r.woorden != null) delen.push(`Woorden: ${r.woorden}${r.afgekapt ? "+" : ""}`);
  return delen.map((t) => `<span>${escapeHtml(t)}</span>`).join("");
}

function renderPopup() {
  const p = state.popup;
  const r = p && zoekBericht(p.id);
  if (!r) {
    sluitPopup();
    return;
  }

  // Vorige en volgende binnen de kolom waaruit de pop-up geopend is.
  const lijst = kolomBerichten(p.kolom).lijst;
  const i = lijst.findIndex((x) => x.groepId === r.groepId);
  const vorige = i > 0 ? lijst[i - 1] : null;
  const volgende = i >= 0 && i < lijst.length - 1 ? lijst[i + 1] : null;

  const versies = state.berichten
    .filter((x) => x.groepId === r.groepId)
    .sort((a, b) => (a.versie || 1) - (b.versie || 1));
  const versieChips = versies
    .map((v) => {
      const huidig = v.id === r.id;
      return `<button type="button" class="chip chip-bericht${huidig ? " chip-actief" : ""}" data-actie="open-bericht" data-id="${escapeHtml(v.id)}"${huidig ? ' aria-current="true"' : ""}>Versie ${v.versie || 1}</button>`;
    })
    .join("");

  const rubriek = state.rubrieken.find((x) => x.code === r.rubriek);
  const tagChip = r.rubriek && r.rubriek !== "ALG"
    ? `<span class="chip chip-tag">${escapeHtml(rubriek ? rubriek.naam : r.rubriek)}</span>`
    : "";

  const gerelateerd = renderWireChips(r);
  const bodyTekst = [r.kop, r.tekst, r.url ? veiligeUrl(r.url) : ""].filter(Boolean).join("\n\n");
  const mailHref = `mailto:?subject=${encodeURIComponent(r.kop || "")}&body=${encodeURIComponent(bodyTekst)}`;

  const voet = [r.bronNaam, r.id, r.ai && r.kopSpelling !== "terugval" ? "Kop door AI" : ""].filter(Boolean);

  document.getElementById("modal-hoofd").innerHTML = `
    <div class="article__title">
      <h1 id="modal-titel">${escapeHtml(r.kop)}${r.versie > 1 ? ` <span class="versie-suffix">(${r.samengesteld ? "bijgewerkt" : r.versie})</span>` : ""}</h1>
      ${r.bronNaam ? `<span class="article__bron">${escapeHtml(r.bronNaam)}</span>` : ""}
    </div>
    <div class="article__meta">${popupMetaRegel(r)}</div>
    <div class="article__body">${renderWireDetail(r)}</div>
    <div class="article__meta article__meta-voet">${voet.map((t) => `<span>${escapeHtml(t)}</span>`).join("")}</div>`;

  document.getElementById("modal-zij").innerHTML = `
    <div class="modal-acties">
      <div class="modal-acties-groep">
        <button type="button" class="modal-knop" data-actie="popup-vorige" aria-label="Vorig bericht" title="Vorig bericht"${vorige ? ` data-id="${escapeHtml(vorige.id)}"` : " disabled"}>${SVG_OMHOOG}</button>
        <button type="button" class="modal-knop" data-actie="popup-volgende" aria-label="Volgend bericht" title="Volgend bericht"${volgende ? ` data-id="${escapeHtml(volgende.id)}"` : " disabled"}>${SVG_OMLAAG}</button>
        <button type="button" class="modal-knop" data-actie="popup-print" aria-label="Afdrukken" title="Afdrukken">${SVG_PRINT}</button>
        <a class="modal-knop" href="${escapeHtml(mailHref)}" aria-label="Bericht mailen" title="Bericht mailen">${SVG_MAIL}</a>
      </div>
      <button type="button" class="modal-knop" data-actie="popup-sluit" aria-label="Sluiten" title="Sluiten (Esc)">${SVG_SLUIT}</button>
    </div>
    <div class="modal-zij-inhoud">
      ${renderDossierBlok(r)}
      <section class="modal-blok">
        <p class="modal-blok-titel">Versies</p>
        <div class="wire-chips">${versieChips}</div>
      </section>
      ${r.camera ? renderCameraReeks(r) : ""}
      ${r.aanbesteding ? renderAanbestedingTijdlijn(r) : ""}
      ${tagChip ? `<section class="modal-blok"><p class="modal-blok-titel">Tags</p><div class="wire-chips">${tagChip}</div></section>` : ""}
      ${gerelateerd ? `<section class="modal-blok"><p class="modal-blok-titel">Gerelateerd</p>${gerelateerd}</section>` : ""}
    </div>`;

  const hoofd = document.getElementById("modal-hoofd");
  const zij = document.getElementById("modal-zij");
  hoofd.scrollTop = 0;
  zij.scrollTop = 0;
  mobiel?.teller(i, lijst.length);
  vulVolledigeTekst(r);
}

// kolom: de kolom waaruit geopend wordt (voor vorige/volgende). Zonder kolom blijft
// de kolom van de open pop-up gelden, anders de totaalkolom.
function openPopup(id, kolom) {
  const r = zoekBericht(id);
  const modal = document.getElementById("bericht-modal");
  if (!r || !modal) return;
  const code = kolom || (state.popup && state.popup.kolom) || "ALL";
  if (modal.hidden) popupVorigeFocus = document.activeElement;
  state.popup = { id: r.id, kolom: code };
  renderPopup();
  if (!state.popup) return;
  toonModal(modal);
}

function toonModal(modal) {
  modal.hidden = false;
  document.body.classList.add("modal-open");
  const kaart = modal.querySelector(".modal-kaart");
  if (kaart) kaart.focus();
  mobiel?.artikel();
}

// --- Pop-up voor een agendapunt ------------------------------------------------
// Dezelfde pop-up als bij een bericht (#bericht-modal), met eigen inhoud.
// Vorige/volgende volgt de volgorde van de week zoals de agenda die toont.

let agendaVolgorde = []; // [{ id, dag }] in de volgorde van de getoonde week

function dagVolledig(dag) {
  return new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function agendaWanneerTekst(item, dag) {
  if (item.doorlopend) {
    return `Doorlopend, ${agendaTijdLabel(item)}`;
  }
  const label = agendaTijdLabel(item);
  const d = dagVolledig(item.startDag || dag);
  return label ? `${d}, ${label}${item.tijdBron === "tekst" ? " (tijd uit de tekst)" : ""}` : `${d} (tijd onbekend)`;
}

function agendaBerichtChip(groepId, voorvoegsel) {
  const record = groepId ? state.perGroep.get(groepId) : null;
  if (!record) return "";
  return `<button type="button" class="chip chip-bericht" data-actie="open-bericht" data-id="${escapeHtml(record.id)}" title="${escapeHtml(record.kop || "")}">${escapeHtml(voorvoegsel)}: ${escapeHtml(record.kop || "bericht")}</button>`;
}

function renderAgendaPopup() {
  const p = state.popup;
  const item = p && state.agendaPerId.get(p.id);
  if (!item) {
    sluitPopup();
    return;
  }
  const dag = p.dag || item.startDag;

  const i = agendaVolgorde.findIndex((x) => x.id === item.id && x.dag === dag);
  const vorige = i > 0 ? agendaVolgorde[i - 1] : null;
  const volgende = i >= 0 && i < agendaVolgorde.length - 1 ? agendaVolgorde[i + 1] : null;
  const navKnop = (doel, actie, label, svg) =>
    `<button type="button" class="modal-knop" data-actie="${actie}" aria-label="${label}" title="${label}"${doel ? ` data-id="${escapeHtml(doel.id)}" data-dag="${escapeHtml(doel.dag)}"` : " disabled"}>${svg}</button>`;

  const rubriek = state.rubrieken.find((x) => x.code === item.rubriek);
  const tagChip = item.rubriek && item.rubriek !== "ALG"
    ? `<span class="chip chip-tag">${escapeHtml(rubriek ? rubriek.naam : item.rubriek)}</span>`
    : "";

  const rij = (label, waarde) => (waarde ? `<div class="stemming-rij"><dt>${label}</dt><dd>${waarde}</dd></div>` : "");
  const regel = item.relevantie && item.relevantie.regel;
  const regelTekst = {
    "eerste-keer": "Eerste keer volgens de bron",
    jubileum: `Jubileum of herdenking volgens de bron${item.relevantie && item.relevantie.woorden ? ` (${item.relevantie.woorden})` : ""}`,
    "uit-bericht": "Agendapunt uit een bericht",
    "camera-einde": "Einde van cameratoezicht",
  }[regel] || "";

  const delen = [];
  if (item.rood) {
    delen.push(`<p><span class="wire-label waarschuwing">${escapeHtml(item.rood.label || "Groot onderwerp")}</span>${escapeHtml(item.rood.reden || "Het onderwerp leeft groot.")}</p>`);
  }
  delen.push(`<dl class="stemming-lijst">${
    rij("Wanneer", escapeHtml(agendaWanneerTekst(item, dag))) +
    rij("Waar", item.plaats ? escapeHtml(item.plaats) : "") +
    rij("Status", item.status ? escapeHtml(item.status) : "") +
    rij("Bron", `<a class="wire-bron-link" href="${escapeHtml(veiligeUrl(item.url))}" target="_blank" rel="noopener">${escapeHtml(item.bronNaam || "bron")} ↗</a>`) +
    (state.overigeJubilea.get(item.id) || []).map(b => rij("Ook gemeld", `<a class="wire-bron-link" href="${escapeHtml(veiligeUrl(b.url))}" target="_blank" rel="noopener">${escapeHtml(b.bronNaam || "bron")} · ${escapeHtml(b.kop)} ↗</a>`)).join("") +
    // Een nieuws-item waarin een agendabron is samengevoegd: ook de pagina van het evenement zelf.
    rij("Evenement", item.bronUrl ? `<a class="wire-bron-link" href="${escapeHtml(veiligeUrl(item.bronUrl))}" target="_blank" rel="noopener">${escapeHtml(item.bronAgendaNaam || "evenementpagina")} ↗</a>` : "") +
    rij("Reden", escapeHtml(regelTekst))
  }</dl>`);

  // Camera-items hebben geen eigen tekst; de melding hieronder zegt waar het om gaat.
  if (item.afkomst !== "camera") {
    delen.push(`<div class="wire-volledig" data-agenda-tekst="${escapeHtml(item.id)}"><p class="wire-tekst-melding">Volledige tekst laden…</p></div>`);
  }

  if (item.inAfwachting) {
    delen.push('<p><span class="wire-label">In afwachting</span>Wacht op de detailpagina voor het agendafilter.</p>');
  } else if (item.zichtbaar === false) {
    delen.push('<p><span class="wire-label">Gefilterd</span>Valt af door het agendafilter (evenementen die niet voor het eerst plaatsvinden).</p>');
  }
  if (item.afkomst === "bericht" || item.afkomst === "termijn") {
    const zeker = item.zekerheid === "letterlijk"
      ? "De datum staat letterlijk in het bericht."
      : "De datum is afgeleid uit het bericht. Controleer datum en tijd in de bron.";
    delen.push(`<p><span class="wire-label signaal">${item.afkomst === "termijn" ? "Termijn" : "Uit bericht"}</span>${zeker}</p>`);
  } else if (item.afkomst === "camera") {
    delen.push('<p><span class="wire-label signaal">Camera</span>Dag na het einde van het cameratoezicht: kijk of het is verlengd.</p>');
  } else if (item.herkomst === "signaal") {
    delen.push('<p><span class="wire-label signaal">Signaal</span>Agenda van een andere redactie of organisatie. Controleer via de bron.</p>');
  }

  const berichten = [
    agendaBerichtChip(item.berichtId, "Bericht"),
    ...(item.meerBerichten || []).slice(0, 3).map((id) => agendaBerichtChip(id, "Ook")),
    agendaBerichtChip(item.uitkomstId, "Uitkomst"),
  ].filter(Boolean).join("");

  const mailTekst = [item.kop, agendaWanneerTekst(item, dag), item.plaats || "", item.url ? veiligeUrl(item.url) : ""].filter(Boolean).join("\n\n");
  const mailHref = `mailto:?subject=${encodeURIComponent(item.kop || "")}&body=${encodeURIComponent(mailTekst)}`;
  const voet = [item.bronNaam, item.id].filter(Boolean);

  document.getElementById("modal-hoofd").innerHTML = `
    <div class="article__title">
      <h1 id="modal-titel">${item.status ? `<span class="agenda-status">(${escapeHtml(item.status)})</span> ` : ""}${escapeHtml(item.kop)}</h1>
      ${item.bronNaam ? `<span class="article__bron">${escapeHtml(item.bronNaam)}</span>` : ""}
    </div>
    <div class="article__meta"><span>Agenda</span><span>${escapeHtml(dagVolledig(dag))}</span></div>
    <div class="article__body">${delen.join("")}</div>
    <div class="article__meta article__meta-voet">${voet.map((t) => `<span>${escapeHtml(t)}</span>`).join("")}</div>`;

  document.getElementById("modal-zij").innerHTML = `
    <div class="modal-acties">
      <div class="modal-acties-groep">
        ${navKnop(vorige, "agenda-popup-nav", "Vorig agendapunt", SVG_OMHOOG)}
        ${navKnop(volgende, "agenda-popup-nav", "Volgend agendapunt", SVG_OMLAAG)}
        <button type="button" class="modal-knop" data-actie="popup-print" aria-label="Afdrukken" title="Afdrukken">${SVG_PRINT}</button>
        <a class="modal-knop" href="${escapeHtml(mailHref)}" aria-label="Agendapunt mailen" title="Agendapunt mailen">${SVG_MAIL}</a>
      </div>
      <button type="button" class="modal-knop" data-actie="popup-sluit" aria-label="Sluiten" title="Sluiten (Esc)">${SVG_SLUIT}</button>
    </div>
    <div class="modal-zij-inhoud">
      ${berichten ? `<section class="modal-blok"><p class="modal-blok-titel">Berichten</p><div class="wire-chips wire-chips-kolom">${berichten}</div></section>` : ""}
      ${tagChip ? `<section class="modal-blok"><p class="modal-blok-titel">Tags</p><div class="wire-chips">${tagChip}</div></section>` : ""}
    </div>`;
  document.getElementById("modal-hoofd").scrollTop = 0;
  document.getElementById("modal-zij").scrollTop = 0;
  mobiel?.teller(i, agendaVolgorde.length);
  void vulAgendaTekst(item, dag);
}

function openAgendaPopup(id, dag) {
  const item = state.agendaPerId.get(id);
  const modal = document.getElementById("bericht-modal");
  if (!item || !modal) return;
  if (modal.hidden) popupVorigeFocus = document.activeElement;
  state.popup = { soort: "agenda", id: item.id, dag: dag || item.startDag };
  renderAgendaPopup();
  if (!state.popup) return;
  toonModal(modal);
}

function sluitPopup(herstelFocus = true) {
  const modal = document.getElementById("bericht-modal");
  state.popup = null;
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  document.body.classList.remove("modal-open");
  const terug = popupVorigeFocus;
  popupVorigeFocus = null;
  if (herstelFocus && terug && terug.isConnected && terug.focus) terug.focus({ preventScroll: Boolean(mobiel?.actief) });
}

// Esc sluit, Tab blijft binnen de pop-up.
function koppelPopup() {
  document.addEventListener("keydown", (e) => {
    const modal = document.getElementById("bericht-modal");
    if (!modal || modal.hidden) return;
    if (e.key === "Escape") {
      e.preventDefault();
      sluitPopup();
      return;
    }
    if (e.key !== "Tab") return;
    const kaart = modal.querySelector(".modal-kaart");
    const focusbaar = [...kaart.querySelectorAll("a[href], button:not([disabled])")];
    if (focusbaar.length === 0) {
      e.preventDefault();
      kaart.focus();
      return;
    }
    const eerste = focusbaar[0];
    const laatste = focusbaar[focusbaar.length - 1];
    if (e.shiftKey && (document.activeElement === eerste || document.activeElement === kaart)) {
      e.preventDefault();
      laatste.focus();
    } else if (!e.shiftKey && document.activeElement === laatste) {
      e.preventDefault();
      eerste.focus();
    }
  });
}

function vervangZoekresultaten(lijst, code) {
  if (!lijst) return;
  lijst.innerHTML = kolomLijstHtml(code);
  if (mobiel?.actief) {
    lijst.scrollTop = 0;
    mobiel.uitleg(lijst);
  }
}

function koppelWire() {
  const timers = {};
  document.addEventListener("input", (e) => {
    const veld = e.target.closest ? e.target.closest('[data-actie="kolom-zoek"]') : null;
    if (!veld) return;
    const code = veld.dataset.kolom;
    state.zoek[code] = veld.value;
    clearTimeout(timers[code]);
    timers[code] = setTimeout(() => {
      const kolom = [...document.querySelectorAll(".wire-kolom")].find((k) => k.dataset.kolom === code);
      const lijst = kolom && kolom.querySelector(".wire-lijst");
      vervangZoekresultaten(lijst, code);
    }, 150);
  });
}

// ---------------------------------------------------------------------------
// Agenda
// ---------------------------------------------------------------------------

function dagNaarDate(dag) {
  return new Date(`${dag}T12:00:00Z`);
}

function zetAgenda(items) {
  state.overigeJubilea.clear();
  state.agenda = Array.isArray(items) ? items : [];
  state.agendaPerId = new Map(state.agenda.map((i) => [i.id, i]));
}

function agendaTijdLabel(item) {
  if (item.doorlopend) {
    const begin = item.heeftTijd ? `${datumKort(item.startDag)} ${tijdVan(item.start)}` : datumKort(item.startDag);
    let eind = datumKort(item.eindDag);
    if (item.eind) {
      const eindDag = dagVan(item.eind);
      eind = item.heeftTijd ? `${datumKort(eindDag)} ${tijdVan(item.eind)}` : datumKort(item.eindDag);
    }
    return `${begin} – ${eind}`;
  }
  if (!item.heeftTijd) return null;
  const circa = item.tijdBron === "tekst" ? "±" : "";
  return `${circa}${tijdVan(item.start)}${item.eind ? ` – ${tijdVan(item.eind)}` : ""}`;
}

// Een klein vierkantje "T" dat het bericht erover opent; titel en aria-label
// zeggen wat het is.
function berichtKnop(groepId, titel, tekst = mobiel?.actief ? "Naar bericht" : "T") {
  const record = groepId ? state.perGroep.get(groepId) : null;
  if (!record) return "";
  return `<button type="button" class="chip chip-bericht chip-t" data-actie="open-bericht" data-id="${escapeHtml(record.id)}" title="${escapeHtml(titel)}: ${escapeHtml(record.kop || "")}" aria-label="${escapeHtml(titel)}: ${escapeHtml(record.kop || "")}">${escapeHtml(tekst)}</button>`;
}

// Waarom viel dit agendapunt af? Het woordfilter, de AI-controle of het register: de reden staat in het item.
function agendaFilterReden(item) {
  const r = item.relevantie || {};
  if (r.ai && r.ai.oordeel === "nee") return `Valt af: de AI-controle zegt dat het woord hier iets anders betekent${r.ai.reden ? ` (${r.ai.reden})` : ""}`;
  if (Array.isArray(r.genegeerd) && r.genegeerd.length) return `Valt af: "${r.genegeerd[0].woorden}" telt hier niet mee (${r.genegeerd[0].reden})`;
  return "Valt af door het agendafilter";
}

// Tooltip bij het label eerste keer of jubileum: wat de bron zegt, wat de AI ervan vond en wat het register wist.
function agendaRegelUitleg(item, basis) {
  const r = item.relevantie || {};
  const delen = [basis];
  if (r.ai && r.ai.oordeel === "ja") delen.push(`AI-controle bevestigt${r.ai.reden ? `: ${r.ai.reden}` : ""}`);
  if (r.ai && r.ai.oordeel === "twijfel") delen.push(`AI-controle twijfelt${r.ai.reden ? `: ${r.ai.reden}` : ""}`);
  if (r.tegenbewijs) delen.push(`Let op: een gelijkende titel ("${r.tegenbewijs.titel}") stond al op ${r.tegenbewijs.dag}`);
  return delen.join(". ");
}

function renderAgendaItem(item, dag) {
  const label = agendaTijdLabel(item);
  const tijdHtml = label
    ? `<div class="agenda-tijd">${KLOK_SVG}<span>${escapeHtml(label)}</span>${item.doorlopend ? '<span class="doorlopend-label">Doorlopend</span>' : ""}</div>`
    : '<div class="agenda-tijd onbekend">tijd onbekend</div>';
  const status = item.status ? `<span class="agenda-status">(${escapeHtml(item.status)})</span> ` : "";
  const meta = [item.bronNaam, item.plaats].filter(Boolean).join(" · ");

  const chips = [];
  const gefilterd = item.zichtbaar === false || item.inAfwachting;
  if (item.inAfwachting) chips.push('<span class="chip chip-grijs" title="Wacht op de detailpagina voor het filter">in afwachting</span>');
  else if (item.zichtbaar === false) chips.push(`<span class="chip chip-grijs" title="${escapeHtml(agendaFilterReden(item))}">gefilterd</span>`);
  const regel = item.relevantie && item.relevantie.regel;
  const aiTwijfel = item.relevantie && item.relevantie.ai && item.relevantie.ai.oordeel === "twijfel";
  if (regel === "eerste-keer") chips.push(`<span class="chip chip-regel" title="${escapeHtml(agendaRegelUitleg(item, "Eerste keer volgens de bron"))}">eerste keer${aiTwijfel ? "?" : ""}</span>`);
  if (regel === "jubileum") chips.push(`<span class="chip chip-regel" title="${escapeHtml(agendaRegelUitleg(item, "Jubileum of herdenking volgens de bron"))}">jubileum${aiTwijfel ? "?" : ""}</span>`);
  // Rood: het onderwerp leeft groot (berekend door ANHP, zie scraper/prioriteit/). De reden staat in de tooltip.
  if (item.rood) chips.push(`<span class="chip chip-rood" title="${escapeHtml(item.rood.reden || "Groot onderwerp")}">${escapeHtml(item.rood.label || "groot onderwerp")}</span>`);
  // Het bericht erover (T), eventueel meer berichten over dezelfde zaak, en de uitkomst.
  const titel = item.afkomst === "termijn" ? "Termijn uit bericht" : item.afkomst === "bericht" ? "Agendapunt uit bericht" : item.afkomst === "camera" ? "Laatste besluit van deze camera-reeks" : "Bericht over dit agendapunt";
  const eigen = berichtKnop(item.berichtId, titel);
  if (eigen) chips.push(eigen);
  else if (item.afkomst === "bericht") chips.push('<span class="chip chip-bericht" title="Agendapunt uit een bericht">uit bericht</span>');
  else if (item.afkomst === "termijn") chips.push('<span class="chip chip-bericht" title="Termijn uit een bericht">termijn</span>');
  else if (item.afkomst === "camera") chips.push('<span class="chip chip-bericht" title="Dag na het einde van het cameratoezicht">camera</span>');
  for (const id of (item.meerBerichten || []).slice(0, 3)) chips.push(berichtKnop(id, "Ander bericht over dit agendapunt"));
  const uitkomst = berichtKnop(item.uitkomstId, "Uitkomst", "uitkomst ↗");
  if (uitkomst) chips.push(uitkomst);

  return `
    <article class="agenda-item${gefilterd ? " gefilterd" : ""}${item.rood ? " rood" : ""}">
      ${tijdHtml}
      <p class="agenda-kop">${status}<button type="button" class="agenda-kop-knop" data-actie="open-agenda" data-id="${escapeHtml(item.id)}" data-dag="${escapeHtml(dag || item.startDag)}" aria-haspopup="dialog">${escapeHtml(item.kop)}</button></p>
      ${meta ? `<p class="agenda-meta">${escapeHtml(meta)}</p>` : ""}
      ${chips.filter(Boolean).length ? `<div class="wire-chips">${chips.filter(Boolean).join("")}</div>` : ""}
    </article>`;
}

function agendaSleutel(item, dag) {
  if (!item.heeftTijd) return -1;
  if (item.startDag < dag) return 0;
  return minutenVan(item.start);
}

function renderAgenda() {
  const container = document.getElementById("agenda-week");
  const positie = mobiel?.agendaPositie();
  const vandaag = vandaagDag();
  const maandag = maandagVan(dagPlus(vandaag, state.agendaOffset * 7));
  const dagen = Array.from({ length: 7 }, (_, i) => dagPlus(maandag, i));
  const rubriek = state.agendaRubriek;
  const toonAlles = state.agendaToonAlles;

  document.getElementById("agenda-weeklabel").textContent =
    `Week ${isoWeekNummer(maandag)} · ${datumKort(maandag)} – ${datumKort(dagen[6])}`;

  const namen = Object.fromEntries(state.rubrieken.map((r) => [r.code, r.naam]));
  const filterKnop = document.getElementById("agenda-filter");
  filterKnop.hidden = !rubriek;
  filterKnop.textContent = rubriek ? `${namen[rubriek] || rubriek} ×` : "";
  filterKnop.title = "Toon alle rubrieken";

  if (state.agenda.length === 0) {
    document.getElementById("agenda-alles").hidden = true;
    mobiel?.week([], [], null);
    container.innerHTML = '<p class="leeg">De agenda is nog leeg. Die vult zich na de eerstvolgende run van de workflow.</p>';
    return;
  }

  const items = state.agenda.filter((i) => (!rubriek || i.rubriek === rubriek) && gemeenteZichtbaar(i));
  const verborgen = items.filter((i) => agendaInPeriode(i, dagen[0], dagen[6]) && !i.verborgenDoor && !agendaItemZichtbaar(i, false)).length;
  const allesKnop = document.getElementById("agenda-alles");
  allesKnop.hidden = verborgen === 0 && !toonAlles;
  allesKnop.textContent = toonAlles ? "alleen relevant" : `+${verborgen} gefilterd`;
  allesKnop.title = toonAlles
    ? "Verberg wat het agendafilter wegliet"
    : "Toon ook wat het agendafilter wegliet (evenementen die niet voor het eerst plaatsvinden)";

  state.overigeJubilea.clear();
  const lijst = toonAlles ? items : bundelJubilea(items, state.overigeJubilea);
  const perDag = dagen.map((dag) =>
    lijst
      .filter((i) => agendaOpDag(i, dag) && agendaItemZichtbaar(i, toonAlles))
      .sort((a, b) => agendaSleutel(a, dag) - agendaSleutel(b, dag) || a.kop.localeCompare(b.kop, "nl"))
  );

  agendaVolgorde = dagen.flatMap((dag, i) => perDag[i].map((it) => ({ id: it.id, dag })));

  container.innerHTML = dagen
    .map(
      (dag, i) => `
      <section class="agenda-dag${dag === vandaag ? " vandaag" : ""}" data-dag="${dag}" aria-label="${escapeHtml(dagMetWeekdag(dag))}">
        <h2 class="agenda-dag-kop">${escapeHtml(dagMetWeekdag(dag))}</h2>
        <div class="wire-lijst">${perDag[i].length ? perDag[i].map((it) => renderAgendaItem(it, dag)).join("") : '<p class="agenda-leeg">Niets gepland.</p>'}</div>
      </section>`
    )
    .join("");
  mobiel?.week(dagen, perDag, positie);
}

function scrollNaarAgendaDag() {
  if (!state.agendaDag) return;
  const dag = [...document.querySelectorAll("#agenda-week .agenda-dag")].find((k) => k.dataset.dag === state.agendaDag);
  state.agendaDag = null;
  if (dag && mobiel?.actief) return mobiel.naarDag(dag.dataset.dag);
  if (dag && dag.scrollIntoView) dag.scrollIntoView({ block: "nearest", inline: "start" });
}

function springNaarAgenda(dag) {
  const verschil = Math.round((dagNaarDate(maandagVan(dag)) - dagNaarDate(maandagVan(vandaagDag()))) / (7 * 86400000));
  state.agendaOffset = verschil;
  state.agendaDag = dag;
  state.agendaRubriek = "";
  renderAgenda();
  toonTab("agenda");
  scrollNaarAgendaDag();
}

function koppelAgenda() {
  const verander = (offset) => {
    state.agendaOffset = offset;
    renderAgenda();
    schrijfHash();
  };
  document.getElementById("agenda-vorige").addEventListener("click", () => verander(state.agendaOffset - 1));
  document.getElementById("agenda-volgende").addEventListener("click", () => verander(state.agendaOffset + 1));
  document.getElementById("agenda-vandaag").addEventListener("click", () => {
    verander(0);
    mobiel?.naarDag(vandaagDag());
  });
  document.getElementById("agenda-filter").addEventListener("click", () => {
    state.agendaRubriek = "";
    renderAgenda();
    schrijfHash();
  });
  document.getElementById("agenda-alles").addEventListener("click", () => {
    state.agendaToonAlles = !state.agendaToonAlles;
    renderAgenda();
    schrijfHash();
  });
}

// ---------------------------------------------------------------------------
// Statusregel bovenaan
// ---------------------------------------------------------------------------

function duurTekst(minuten) {
  if (minuten < 60) return `${minuten} min`;
  return `${Math.floor(minuten / 60)} uur ${minuten % 60} min`;
}

function renderStatusregel() {
  const el = document.getElementById("laatste-update");
  if (!el) return;
  const delen = [];
  let verouderd = false;
  let bronNamenVoorTitel = "";

  for (const g of state.status?.perGemeente || []) {
    const tijd = Date.parse(g.tijd);
    if (g.gemist || !Number.isFinite(tijd) || Date.now() - tijd > VEROUDERD_MINUTEN * 60000) {
      verouderd = true;
      delen.push("⚠ " + g.naam + (Number.isFinite(tijd) ? " achter, laatst bijgewerkt " + formatteerDatum(g.tijd) : " ontbreekt"));
    }
    if (g.uitgesteld.length) {
      verouderd = true;
      delen.push("⚠ " + g.naam + " wacht op browser voor " + g.uitgesteld.join(", "));
    }
  }
  const stempel = (state.status && state.status.gegenereerdOp) || state.berichtenGegenereerdOp;
  if (stempel) {
    const minuten = Math.max(0, Math.round((Date.now() - new Date(stempel).getTime()) / 60000));
    if (minuten > VEROUDERD_MINUTEN) {
      verouderd = true;
      delen.push(`⚠ Stroom ${duurTekst(minuten)} oud: laatste run mislukt of vertraagd`);
    }
    delen.push(`Bijgewerkt ${formatteerDatum(stempel)}`);
    const signalen = state.zichtbaar.filter(r => r.signaal).length;
    delen.push(`${state.zichtbaar.length - signalen} berichten`);
    if (signalen) delen.push(signalen === 1 ? "1 onbeoordeeld signaal" : `${signalen} onbeoordeelde signalen`);
  }
  if (state.status) {
    const zonderRubriek = Array.isArray(state.status.bronnenZonderRubriek) ? state.status.bronnenZonderRubriek.length : 0;
    if (zonderRubriek > 0) {
      delen.push(`${zonderRubriek} ${zonderRubriek === 1 ? "bron heeft" : "bronnen hebben"} nog geen rubriek-instelling`);
    }
    // Met de bronstatus noemen we de bronnen bij naam; zonder dat bestand blijft de oude, globale regel.
    const stuk = bronstatusLijst("stuk");
    if (state.bronstatus && state.bronstatus.bronnen) {
      if (stuk.length > 0) {
        bronNamenVoorTitel = stuk.map((b) => b.naam).join("; ");
        delen.push(`⚠ ${stuk.length} ${stuk.length === 1 ? "bron werkt" : "bronnen werken"} niet (zie Bronstatus)`);
      }
    } else {
      const bronnen = state.status.bronnen && typeof state.status.bronnen === "object" ? Object.values(state.status.bronnen) : [];
      const leeg = bronnen.filter(b => b && (Number(b.opeenvolgendFout) >= 3 ||
        (b.diagnostiek?.uitkomst !== "lijst-gefilterd" && Number(b.meldtLijst ? b.opeenvolgendZonderLijst : b.opeenvolgendLeeg) >= 3))).length;
      if (leeg > 0) delen.push(`${leeg} ${leeg === 1 ? "bron levert" : "bronnen leverden"} drie runs achter elkaar niets op`);
    }
  }
  el.textContent = delen.join(" · ");
  el.title = bronNamenVoorTitel ? `${el.textContent} — niet werkend: ${bronNamenVoorTitel}` : el.textContent; // de regel blijft op een lijn; de volledige tekst staat in de tooltip
  el.classList.toggle("verouderd", verouderd);
  mobiel?.status(stempel, verouderd);
}

// ---------------------------------------------------------------------------
// Klikken, verversen, opstarten
// ---------------------------------------------------------------------------

function koppelKlikken() {
  document.addEventListener("click", (e) => {
    // Een open kolommenu sluit bij een klik ernaast.
    document.querySelectorAll(".kolom-menu[open]").forEach((m) => {
      if (!m.contains(e.target)) m.removeAttribute("open");
    });
    // Het gemeentemenu sluit bij een klik ernaast.
    const gemeenteMenu = document.getElementById("gemeentekiezer");
    if (gemeenteMenu && gemeenteMenu.open && !gemeenteMenu.contains(e.target)) gemeenteMenu.removeAttribute("open");
    // Een klik naast de pop-up (op de donkere rand) sluit hem.
    if (e.target.id === "bericht-modal") {
      sluitPopup();
      return;
    }
    const kop = e.target.closest(".wire-kop");
    if (kop) {
      const item = kop.closest(".wire-item");
      const kolom = kop.closest(".wire-kolom");
      if (item) openPopup(item.dataset.id, kolom && kolom.dataset.kolom ? kolom.dataset.kolom : "ALL");
      return;
    }
    const el = e.target.closest("[data-actie]");
    if (!el || el.tagName === "INPUT") return;
    switch (el.dataset.actie) {
      case "open-bericht": {
        // In de pop-up zelf blijft de kolom gelijk; vanuit de stroom of de agenda niet.
        const kolom = el.closest(".wire-kolom");
        const inPopup = Boolean(el.closest("#bericht-modal"));
        openPopup(el.dataset.id, inPopup ? undefined : kolom && kolom.dataset.kolom ? kolom.dataset.kolom : "ALL");
        break;
      }
      case "open-agenda":
        openAgendaPopup(el.dataset.id, el.dataset.dag);
        break;
      case "agenda-popup-nav":
        if (el.dataset.id) openAgendaPopup(el.dataset.id, el.dataset.dag);
        break;
      case "open-dossier": {
        state.dossierOpen = el.dataset.id;
        if (el.closest("#bericht-modal")) sluitPopup(false);
        toonTab("dossiers");
        renderDossiers();
        const paneel = document.getElementById("paneel-dossiers");
        if (paneel) paneel.scrollTop = 0;
        break;
      }
      case "dossier-terug":
        state.dossierOpen = null;
        renderDossiers();
        break;
      case "popup-sluit":
        sluitPopup();
        break;
      case "popup-vorige":
      case "popup-volgende":
        if (el.dataset.id) openPopup(el.dataset.id);
        break;
      case "popup-print":
        window.print();
        break;
      case "sluit-alert": {
        state.weggeklikt.add(el.dataset.sleutel);
        bewaarOpslag("nhanp-alerts-weg", [...state.weggeklikt].slice(-200));
        renderAlertBalk();
        break;
      }
      case "naar-agenda":
        sluitPopup(false);
        springNaarAgenda(el.dataset.dag);
        schrijfHash();
        break;
      case "agenda-van-kolom": {
        state.agendaOffset = 0;
        state.agendaDag = null;
        const code = el.dataset.rubriek || "";
        // Alleen filteren op een rubriek die in de agenda voorkomt.
        state.agendaRubriek = state.agenda.some((i) => i.rubriek === code) ? code : "";
        renderAgenda();
        toonTab("agenda");
        mobiel?.naarDag(vandaagDag());
        break;
      }
      case "scroll-links":
      case "scroll-rechts": {
        const vlak = document.getElementById(state.actieveTab === "agenda" ? "agenda-week" : "wire-kolommen");
        const kolom = vlak && vlak.querySelector(".wire-kolom, .agenda-dag");
        if (!vlak || !kolom) break;
        const stap = kolom.getBoundingClientRect().width + (state.actieveTab === "agenda" ? 16 : 0);
        vlak.scrollBy({ left: el.dataset.actie === "scroll-links" ? -stap : stap, behavior: "smooth" });
        break;
      }
      case "oudere":
        state.oudere.add(el.dataset.kolom);
        renderWire();
        break;
      case "zoek-toggle": {
        const code = el.dataset.kolom;
        const kolom = [...document.querySelectorAll(".wire-kolom")].find((k) => k.dataset.kolom === code);
        const rij = kolom && kolom.querySelector(".wire-zoek-rij");
        if (!rij) break;
        const open = rij.hidden;
        rij.hidden = !open;
        el.setAttribute("aria-expanded", String(open));
        mobiel?.zoekknop();
        if (open) {
          state.zoekOpen.add(code);
          const veld = rij.querySelector(".wire-zoek");
          if (veld) veld.focus();
        } else {
          state.zoekOpen.delete(code);
          state.zoek[code] = "";
          const veld = rij.querySelector(".wire-zoek");
          if (veld) veld.value = "";
          const lijst = kolom.querySelector(".wire-lijst");
          vervangZoekresultaten(lijst, code);
        }
        break;
      }
      case "kolom-verberg":
        state.kolommenUit.add(el.dataset.kolom);
        bewaarOpslag("nhanp-kolommen-uit", [...state.kolommenUit]);
        renderWire();
        break;
      case "kolom-tab":
        state.mobileKolom = el.dataset.kolom;
        if (mobiel?.actief) mobiel.toonKolom();
        else renderWire();
        break;
      default:
    }
  });

  document.addEventListener("change", (e) => {
    const keuze = e.target.closest('[data-actie="gemeente-kies"]');
    if (keuze) {
      kiesGemeente(keuze.value);
      return;
    }
    const box = e.target.closest('[data-actie="kolom-aan"]');
    if (!box) return;
    if (box.checked) state.kolommenUit.delete(box.dataset.kolom);
    else state.kolommenUit.add(box.dataset.kolom);
    bewaarOpslag("nhanp-kolommen-uit", [...state.kolommenUit]);
    renderWire();
  });
}

// Bij een verversing mogen geopende berichten en scrollposities niet verdwijnen.
function bewaarUiStaat() {
  const open = [...document.querySelectorAll(".wire-kop")]
    .filter((k) => k.getAttribute("aria-expanded") === "true")
    .map((k) => k.getAttribute("aria-controls"));
  const scroll = {};
  document.querySelectorAll(".wire-kolom").forEach((k) => {
    const lijst = k.querySelector(".wire-lijst");
    if (lijst) scroll[k.dataset.kolom] = lijst.scrollTop;
  });
  const week = document.getElementById("agenda-week");
  const actief = document.activeElement;
  const focus = actief && actief.dataset && actief.dataset.actie === "kolom-zoek"
    ? { kolom: actief.dataset.kolom, positie: actief.selectionStart }
    : null;
  const kolommen = document.getElementById("wire-kolommen");
  return { open, scroll, agendaScroll: week ? week.scrollLeft : 0, wireScroll: kolommen ? kolommen.scrollLeft : 0, focus };
}

function herstelUiStaat(staat) {
  const open = new Set(staat.open);
  document.querySelectorAll(".wire-kop").forEach((k) => {
    if (!open.has(k.getAttribute("aria-controls"))) return;
    k.setAttribute("aria-expanded", "true");
    const detail = document.getElementById(k.getAttribute("aria-controls"));
    if (detail) detail.hidden = false;
  });
  document.querySelectorAll(".wire-kolom").forEach((k) => {
    const lijst = k.querySelector(".wire-lijst");
    if (!mobiel?.actief && lijst && staat.scroll[k.dataset.kolom] !== undefined) lijst.scrollTop = staat.scroll[k.dataset.kolom];
  });
  const week = document.getElementById("agenda-week");
  if (week) week.scrollLeft = staat.agendaScroll;
  const kolommen = document.getElementById("wire-kolommen");
  if (kolommen) kolommen.scrollLeft = staat.wireScroll || 0;
  if (staat.focus) {
    const veld = [...document.querySelectorAll(".wire-zoek")].find((v) => v.dataset.kolom === staat.focus.kolom);
    if (veld) {
      veld.focus();
      if (typeof staat.focus.positie === "number") veld.setSelectionRange(staat.focus.positie, staat.focus.positie);
    }
  }
}

function renderAlles() {
  renderAlertBalk();
  renderWire();
  renderAgenda();
  renderStatusregel();
  renderDossiers();
  renderRecht();
  renderBronstatus();
}

let laatsteVerversing = Date.now();
let verversBezig = false;

// Haalt de ANHP-bestanden opnieuw op. Stil: een mislukte poging laat de
// huidige weergave staan en probeert het bij de volgende ronde opnieuw.
async function ververs() {
  if (verversBezig) return;
  verversBezig = true;
  try {
    const [berichten, agenda, status, dossiersRes, rechtRes, bronstatusRes] = await Promise.allSettled([
      laadSamen("berichten.json"),
      laadSamen("agenda.json"),
      laadSamen("status.json"),
      laadSamen("dossiers.json"),
      laadSamen("recht.json"),
      laadSamen("bronstatus.json"),
    ]);
    if (bronstatusRes.status === "fulfilled") state.bronstatus = bronstatusRes.value;
    const staat = bewaarUiStaat();
    let veranderd = false;
    if (berichten.status === "fulfilled") {
      zetBerichten(berichten.value);
      veranderd = true;
    }
    if (dossiersRes.status === "fulfilled") zetDossiers(dossiersRes.value);
    if (rechtRes.status === "fulfilled") { zetRecht(rechtRes.value); veranderd = true; }
    if (agenda.status === "fulfilled") {
      zetAgenda(agenda.value && agenda.value.items);
      veranderd = true;
    }
    if (status.status === "fulfilled") { state.status = status.value; veranderd = true; }
    if (veranderd) {
      renderAlles();
      herstelUiStaat(staat);
    }
    laatsteVerversing = Date.now();
  } finally {
    verversBezig = false;
  }
}

function koppelVerversen() {
  setInterval(() => {
    if (document.visibilityState === "visible") ververs();
  }, VERVERS_MS);
  // Statusregel en alerts verlopen ook zonder nieuwe data.
  setInterval(() => {
    renderStatusregel();
    renderAlertBalk();
  }, 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (Date.now() - laatsteVerversing > 2 * 60 * 1000) ververs();
    } else {
      bewaarOpslag("nhanp-laatst-bezocht", new Date().toISOString());
    }
  });
  window.addEventListener("pagehide", () => bewaarOpslag("nhanp-laatst-bezocht", new Date().toISOString()));
}

async function initialiseer() {
  mobiel?.start();
  koppelTabs();
  koppelWire();
  koppelAgenda();
  koppelKlikken();
  koppelPopup();

  // Alles tegelijk ophalen; één ontbrekend bestand mag de rest niet blokkeren.
  const [berichten, agenda, status, dossiersRes, rechtRes, gemeentenRes, bronstatusRes] = await Promise.allSettled([
    laadSamen("berichten.json"),
    laadSamen("agenda.json"),
    laadSamen("status.json"),
    laadSamen("dossiers.json"), // bestaat pas na de eerste run met dossiers; een fout hier is geen probleem
    laadSamen("recht.json"), // wordt door de regionale run gevuld; ontbreekt in een nieuwe installatie
    laadJson("gemeenten.json"), // zonder dit bestand is er geen gemeentemenu; de rest werkt gewoon
    laadSamen("bronstatus.json"), // bestaat pas na de eerste run met de bronstatus
  ]);
  if (bronstatusRes.status === "fulfilled") state.bronstatus = bronstatusRes.value;

  if (gemeentenRes.status === "fulfilled") zetGemeenten(gemeentenRes.value);
  renderGemeenteKiezer();

  if (berichten.status === "fulfilled") zetBerichten(berichten.value);
  if (dossiersRes.status === "fulfilled") zetDossiers(dossiersRes.value);
  if (rechtRes.status === "fulfilled") zetRecht(rechtRes.value);
  if (agenda.status === "fulfilled") zetAgenda(agenda.value && agenda.value.items);
  if (status.status === "fulfilled") state.status = status.value;

  if (berichten.status === "rejected") {
    document.getElementById("wire-kolommen").innerHTML = nogGeenDataHtml(
      berichten.reason,
      "De nieuwsdienst heeft nog geen berichten. Die verschijnen na de eerstvolgende run van de workflow."
    );
  } else {
    renderWire();
  }
  renderAlertBalk();

  if (agenda.status === "rejected") {
    document.getElementById("agenda-week").innerHTML = nogGeenDataHtml(
      agenda.reason,
      "De agenda is nog leeg. Die vult zich na de eerstvolgende run van de workflow."
    );
  } else {
    renderAgenda();
  }
  renderStatusregel();
  renderRecht();
  renderBronstatus();

  koppelVerversen();
}

initialiseer();
