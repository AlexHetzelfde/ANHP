// scrapers/ibabs-kalender.js
//
// Leest de vergader- en bijeenkomstenkalender van een iBabs Publieksportaal
// (bijvoorbeeld https://zaanstad.bestuurlijkeinformatie.nl/Calendar), in de
// "Lijst"-weergave die de pagina zelf meelevert: per dag een rij met de
// vergaderingen en bijeenkomsten van die dag.
//
//   <a class="calendar-item" href="/Agenda/Index/<guid>">
//     <div class="calendar-item-label">· <span class="calendar-item-location">(Zaal 1)</span>
//        <div class="calendar-item-subtitle">Titel van de bijeenkomst</div></div>
//     <div class="sr-only">donderdag 1 oktober 2026</div>
//     <div class="calendar-item-time">17:30 - 19:00</div>
//   </a>
//
// De datum krijgt de echte begintijd (en eindtijd als eindDatum), zodat de
// agenda de tijd als vaststaand toont en niet als schatting.

const cheerio = require("cheerio");
const { haalOp, haalDatumUitTekst, kalenderdagAmsterdam, maakAbsoluut } = require("../basis/hulpmiddelen");

const { AGENDA_VOORUIT_DAGEN } = require("../basis/bewaartermijnen");
const verslag = require("../basis/leesverslag");
const TZ = "Europe/Amsterdam";
const MAX_LOCATIE_TEKENS = 80;

function opschonen(tekst) {
  return String(tekst || "").replace(/\s+/g, " ").trim();
}

// Amsterdamse kalenderdag (JJJJ-MM-DD) + klok → ISO (UTC); rekent zomer- en wintertijd uit.
function amsterdamNaarIso(dag, uur, minuut) {
  const [j, m, d] = dag.split("-").map(Number);
  const gok = Date.UTC(j, m - 1, d, uur, minuut);
  const getoond = new Intl.DateTimeFormat("sv-SE", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(gok));
  const [datumDeel, tijdDeel] = getoond.split(" ");
  const [uj, um, ud] = datumDeel.split("-").map(Number);
  const [uu, umin] = tijdDeel.split(":").map(Number);
  const verschil = Date.UTC(uj, um - 1, ud, uu, umin) - gok;
  return new Date(gok - verschil).toISOString();
}

function dagPlus(dag, n) {
  const d = new Date(`${dag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * "17:30 - 19:00" → { start: [17,30], eind: [19,0] }.
 * Een eindtijd van 00:00 (of eerder dan de start) is middernacht, dus de
 * volgende dag. Een start van 23:59 gebruikt iBabs voor "hele dag"
 * (bijvoorbeeld reces): dan is er geen tijd.
 */
function leesTijd(tekst) {
  const m = opschonen(tekst).match(/(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const start = [Number(m[1]), Number(m[2])];
  const eind = [Number(m[3]), Number(m[4])];
  if (start[0] > 23 || start[1] > 59 || eind[0] > 23 || eind[1] > 59) return null;
  if (start[0] === 23 && start[1] === 59) return null;
  return { start, eind };
}

/** "(Zaal 1 (diner zaal 7))" → "Zaal 1 (diner zaal 7)"; te lange of rommelige locaties worden ingekort. */
function schoneLocatie(tekst) {
  let t = opschonen(tekst);
  const m = t.match(/^\((.*)\)$/s);
  if (m) t = m[1].trim();
  if (t.length > MAX_LOCATIE_TEKENS) t = `${t.slice(0, MAX_LOCATIE_TEKENS).replace(/\s+\S*$/, "")}…`;
  return t;
}

/** Leest de agenda-items uit de al geladen pagina. */
function leesKalender($, bron, paginaUrl) {
  const berichten = [];
  $("a.calendar-item").each((_, a) => {
    const el = $(a);
    const href = el.attr("href");
    if (!href) return;

    const label = el.find(".calendar-item-label").first().clone();
    const locatie = schoneLocatie(label.find(".calendar-item-location").text());
    const ondertitel = opschonen(label.find(".calendar-item-subtitle").text());
    label.find(".calendar-item-location, .calendar-item-subtitle").remove();
    // iBabs zet een "·" op de plek van een lege kop; alleen echte tekst telt.
    const kop = opschonen(label.text()).replace(/^[^\p{L}\p{N}]+/u, "").trim();
    const titel = kop && ondertitel ? `${kop}: ${ondertitel}` : kop || ondertitel;
    if (!titel) return;

    const dagIso = haalDatumUitTekst(el.find(".sr-only").text());
    const dag = kalenderdagAmsterdam(dagIso);
    if (!dag) return;

    const tijd = leesTijd(el.find(".calendar-item-time").text());
    let gepubliceerdOp = amsterdamNaarIso(dag, 0, 0);
    let eindDatum = null;
    if (tijd) {
      gepubliceerdOp = amsterdamNaarIso(dag, tijd.start[0], tijd.start[1]);
      const eindDag = tijd.eind[0] * 60 + tijd.eind[1] <= tijd.start[0] * 60 + tijd.start[1] ? dagPlus(dag, 1) : dag;
      eindDatum = amsterdamNaarIso(eindDag, tijd.eind[0], tijd.eind[1]);
    }

    berichten.push({
      bronId: bron.id,
      bronNaam: bron.naam,
      categorie: bron.categorie,
      titel,
      url: maakAbsoluut(href, paginaUrl),
      plaats: locatie || null,
      samenvatting: locatie ? `Locatie: ${locatie}.` : "",
      gepubliceerdOp,
      ...(eindDatum ? { eindDatum } : {}),
      opgehaaldOp: new Date().toISOString(),
    });
  });
  return berichten;
}

// De lijst op de startpagina bevat één maand. iBabs telt de maanden in
// het vervolgverzoek vanaf nul. Gebruik steeds de lokale vergaderdatum.
function leesMaand($, bron) {
  const lijst = $("#listViewContainer").length ? $("#listViewContainer") : $.root();
  const rijen = lijst.find(".calendar-month-row");
  const items = leesKalender(cheerio.load(lijst.html()), bron, bron.url);
  const jaar = $("#CurrentYear option[selected]").val();
  const maand = $("#CurrentMonth option[selected]").val();
  const geselecteerd = jaar && maand != null ? jaar + "-" + String(Number(maand) + 1).padStart(2, "0") : null;
  const sleutel = geselecteerd || (items.length && kalenderdagAmsterdam(items[0].gepubliceerdOp).slice(0, 7));
  const geldig = items.length
    ? items.length === lijst.find(".calendar-item").length && items.every(b => kalenderdagAmsterdam(b.gepubliceerdOp).startsWith(sleutel + "-"))
    : rijen.length === 1 && !rijen.children().length && !rijen.text().trim() && !lijst.find(".calendar-item").length;
  return { sleutel, items, geldig };
}

async function scrapeIbabsKalender(bron, { haal = haalOp, nu = new Date(), bijKalender } = {}) {
  const vandaag = kalenderdagAmsterdam(nu.toISOString());
  const maanden = [...new Set([vandaag, dagPlus(vandaag, AGENDA_VOORUIT_DAGEN)].map(d => d.slice(0, 7)))];
  const $ = cheerio.load(await haal(bron.url));
  const eerste = leesMaand($, bron);
  const pad = $("#listViewContainer").attr("data-url");
  const geladen = [], mislukt = [];
  const uniek = new Map();
  for (const maand of maanden) {
    try {
      let deel = eerste;
      if (!eerste.geldig || eerste.sleutel !== maand) {
        if (!pad) throw new Error("maandkoppeling ontbreekt");
        const url = new URL(pad, bron.url);
        if (url.origin !== new URL(bron.url).origin) throw new Error("onverwacht portaal");
        url.searchParams.set("month", Number(maand.slice(5)) - 1);
        url.searchParams.set("year", maand.slice(0, 4));
        deel = leesMaand(cheerio.load(await haal(url.href)), bron);
      }
      if (!deel.geldig || (deel.sleutel && deel.sleutel !== maand)) throw new Error("onleesbare of verkeerde maand");
      geladen.push(maand);
      for (const b of deel.items) uniek.set(b.url + "|" + kalenderdagAmsterdam(b.gepubliceerdOp), b);
    } catch (fout) {
      mislukt.push(maand);
      console.warn("[" + bron.id + "] Kalender " + maand + " kon niet worden gelezen. " + fout.message);
    }
  }
  const rapport = { geladen, mislukt };
  verslag.meldKalender(bron.id, rapport);
  verslag.meldGelezen(bron.id, uniek.size);
  if (mislukt.length) verslag.meldLijstFout(bron.id, "Onvolledige vergaderkalender. Ontbrekende maand(en) " + mislukt.join(", "));
  else if (!uniek.size) verslag.meldFilter(bron.id, { voor: 0, na: 0, bevestigdLeeg: true });
  bijKalender?.(rapport);
  return [...uniek.values()];
}

module.exports = { scrapeIbabsKalender, leesKalender, leesTijd };
