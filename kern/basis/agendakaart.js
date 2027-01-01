"use strict";

const { kalenderdagAmsterdam, haalDatumZonderJaar, haalDatumUitTekst } = require("./hulpmiddelen");
const { leesTijd } = require("./publicatietijd");

function klok(dag, tijd) {
  return leesTijd(dag + "T" + tijd.padStart(5, "0"), null, "agenda").gepubliceerdOp;
}

// Losse speeldagen zijn geen aaneengesloten periode. Nooit de niet
// uitgeschreven dagen uit "en nog 2 dagen" invullen.
function speeldagen(tekst) {
  const delen = tekst.replace(/ en nog \d+ dagen?$/i, "").split(/,\s*|\s+en\s+/i);
  if (delen.length < 2 || !delen.every(t => /^\d{1,2} [a-z]+(?: \d{4})?$/i.test(t))) return [];
  let anker = new Date();
  const datums = [];
  for (const deel of delen.reverse()) {
    const iso = / \d{4}$/.test(deel) ? haalDatumUitTekst(deel) : haalDatumZonderJaar(deel, anker);
    if (!iso) return [];
    anker = new Date(iso);
    datums.unshift(iso);
  }
  return [...new Set(datums)];
}

// Alleen afzonderlijke tijdvelden op dezelfde kaart. Een tijd in de
// beschrijving kan ook over de voorverkoop of een ander evenement gaan.
function agendakaart($, el, bericht, datumTekst) {
  // Datum zonder klok is lokale middernacht, ook op een runner in UTC.
  if (bericht.publicatie?.precisie === "dag" && bericht.gepubliceerdOp) {
    bericht.gepubliceerdOp = klok(kalenderdagAmsterdam(bericht.gepubliceerdOp), "00:00");
  }
  if (bericht.eindDatum) {
    bericht.eindInclusief = true;
    bericht.eindDatum = klok(kalenderdagAmsterdam(bericht.eindDatum), "00:00");
  }
  const kaart = $(el);
  const tekst = String(datumTekst || "").trim();
  const dagen = speeldagen(tekst);
  if (dagen.length) return dagen.map(dag => ({
    ...bericht, ...leesTijd(kalenderdagAmsterdam(dag), dag, "agenda"), losseSpeeldag: true,
  }));
  if (/^t\/m\s/i.test(tekst)) return [{ ...bericht, alleenEinddag: true }];
  const datum = kaart.find('[data-icon-before="event"]');
  if (datum.length === 1) {
    const iso = haalDatumUitTekst(datum.text());
    if (iso) Object.assign(bericht, leesTijd(kalenderdagAmsterdam(iso), iso, "agenda"));
  }
  const dag = kalenderdagAmsterdam(bericht.gepubliceerdOp);
  if (!dag || bericht.publicatie?.precisie === "minuut") return [bericht];
  let einde = kalenderdagAmsterdam(bericht.eindDatum) || dag;
  let van, tot;
  const tijden = kaart.find('time[class*="event-time-"][datetime]').filter((_, t) => /^\d{1,2}:\d{2}$/.test($(t).text().trim()));
  if (tijden.length === 2 && tijden.first().attr("datetime") === dag) {
    van = tijden.first().text().trim();
    tot = tijden.last().text().trim();
    einde = tijden.last().attr("datetime");
  } else {
    const velden = kaart.find('li, p, time, [data-icon-before="schedule"]').map((_, e) => $(e).text().trim()).get();
    const bereiken = velden.map(t => t.match(/^(\d{1,2}:\d\d)(?:\s*[-–—]\s*(\d{1,2}:\d\d))?(?: uur)?$/)).filter(Boolean);
    if (bereiken.length !== 1) return [bericht];
    [, van, tot] = bereiken[0];
  }
  const begin = leesTijd(dag + "T" + van.padStart(5, "0"), null, "agenda");
  if (!begin.gepubliceerdOp) return [bericht];
  if (!tot) return [{ ...bericht, ...begin }];
  // Een nachtprogramma kan de volgende ochtend eindigen.
  if (einde === dag && tot.padStart(5, "0") < van.padStart(5, "0")) {
    einde = new Date(Date.parse(dag) + 86400000).toISOString().slice(0, 10);
  }
  const eind = klok(einde, tot);
  if (!eind || eind <= begin.gepubliceerdOp) return [bericht];
  return [{ ...bericht, eindInclusief: false, ...begin, eindDatum: eind }];
}

// De algemene startDate kan de publicatiedatum zijn. Lees alleen het
// rooster van het gekozen evenement en koppel op de Amsterdamse speeldag.
function speelTijden($, titel) {
  const tijden = new Set();
  $('script[type="application/ld+json"]').each((_, el) => {
    let data;
    try { data = JSON.parse($(el).text()); } catch { return; }
    for (const item of [data].flat()) {
      if (!item || item.name !== titel || !Array.isArray(item.eventSchedule)) continue;
      for (const blok of item.eventSchedule) {
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(blok?.startDate)) continue;
        const iso = leesTijd(blok.startDate, null, "agenda").gepubliceerdOp;
        if (iso) tijden.add(new Date(iso).toISOString());
      }
    }
  });
  return [...tijden];
}

module.exports = { agendakaart, speelTijden };
