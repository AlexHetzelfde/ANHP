"use strict";

// De klok op een Nederlandse bron is onafhankelijk van de tijdzone van de runner.
const zone = "Europe/Amsterdam";
const formatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function amsterdam(klok) {
  const ms = Date.parse(klok + "Z");
  if (!Number.isFinite(ms)) return null;
  // De dubbele herfstklok en een niet-bestaande lenteklok zijn geen bewijs
  // voor één tijdstip. Een meegegeven offset gaat altijd voor.
  const passend = [1, 2].map(u => new Date(ms - u * 3600000))
    .filter(d => formatter.format(d).replace(" ", "T") === klok.slice(0, 19));
  return passend.length === 1 ? passend[0].toISOString() : null;
}

function leesTijd(waarde, fallback, methode) {
  const ruw = String(waarde || "").trim();
  const iso = ruw.match(/^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(:\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/i);
  let metKlok = /\b\d{1,2}:\d\d|T\d\d:\d\d/.test(ruw);
  let tijd = fallback, tijdzone = null;
  const lokaleKlok = ruw.match(/^(?:(?:ma|di|wo|do|vr|za|zo)\s+)?(\d{1,2})[ .\/-]([a-z]+|\d{1,2})[ .\/-](\d{4}),?\s+(?:om\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?: uur)?$/i);
  if (iso) {
    const dag = new Date(iso[1] + "T00:00:00Z");
    if (!Number.isFinite(dag.getTime()) || !dag.toISOString().startsWith(iso[1])) return { gepubliceerdOp: null };
    const klok = iso[1] + "T" + (iso[2] || "00:00") + (iso[3] || ":00");
    tijdzone = iso[4] || zone;
    tijd = iso[4] ? klok + iso[4] : amsterdam(klok);
  } else if (lokaleKlok) {
    const [, d, maand, jaar, uur, min, sec] = lokaleKlok;
    const nummer = Number(maand) || maanden.indexOf(maand.slice(0, 3).toLowerCase().replace("maa", "mrt")) + 1;
    tijdzone = zone;
    tijd = amsterdam(jaar + "-" + String(nummer).padStart(2, "0") + "-" + d.padStart(2, "0") +
      "T" + uur.padStart(2, "0") + ":" + min + ":" + (sec || "00"));
  } else if (metKlok) {
    if (methode === "lijst") metKlok = false;
    tijdzone = ruw.match(/(?:GMT|UTC|[+-]\d\d:?\d\d)$/i)?.[0] || zone;
  }
  if (tijd instanceof Date && Number.isFinite(tijd.getTime())) tijd = tijd.toISOString();
  if (!tijd || !Number.isFinite(Date.parse(tijd))) return { gepubliceerdOp: null };
  return {
    gepubliceerdOp: new Date(tijd).toISOString(),
    publicatie: { methode, origineel: ruw.slice(0, 100), tijdzone, precisie: metKlok ? "minuut" : "dag" },
  };
}

// Alleen een gedateerde kopregel, nooit een los tijdstip in de lopende tekst.
const maanden = "jan feb mrt apr mei jun jul aug sep okt nov dec".split(" ");
function vergelijkKop(b) {
  const m = String(b.samenvatting || "").slice(0, 240).match(/^(?:[^\n]{1,125}\n+)?(?:ma|di|wo|do|vr|za|zo)\s+(\d\d?)\s+([a-z]{3})\.?(?:\s+(\d{4}))?,\s*(\d\d?):(\d\d)\b/i);
  const origineel = b.publicatie?.feedTijd || b.gepubliceerdOp;
  if (!m || !Number.isFinite(Date.parse(origineel))) return null;
  const utc = new Date(origineel).toISOString();
  const dag = (m[3] || utc.slice(0, 4)) + "-" + String(maanden.indexOf(m[2].toLowerCase()) + 1).padStart(2, "0") + "-" + m[1].padStart(2, "0");
  const klok = dag + "T" + m[4].padStart(2, "0") + ":" + m[5] + utc.slice(16, 19);
  const lokaal = amsterdam(klok);
  if (!lokaal) return null;
  if (lokaal === utc) return "juist";
  return klok === utc.slice(0, 19) ? "lokale-klok" : "afwijkend";
}

function toetsFeed(items) {
  const metingen = new Map();
  for (const b of items) {
    const uitslag = vergelijkKop(b);
    if (b.url && uitslag) metingen.set(b.url, uitslag);
  }
  const aantal = metingen.size;
  const lokaal = [...metingen.values()].filter(x => x === "lokale-klok").length;
  return { aantal, lokaal, bewezen: aantal >= 3 && lokaal === aantal };
}

function corrigeerFeed(b, instelling) {
  if (!b.gepubliceerdOp || b.publicatie?.methode !== "rss" || b.publicatie.precisie !== "minuut") return;
  const meting = vergelijkKop(b);
  const feedTijd = b.publicatie.feedTijd || b.gepubliceerdOp;
  if (!Number.isFinite(Date.parse(feedTijd))) return;
  const lokaal = meting === "lokale-klok" || (!meting && instelling === zone);
  const tijd = lokaal ? amsterdam(feedTijd.slice(0, 19)) : feedTijd;
  if (!tijd) return;
  b.gepubliceerdOp = tijd;
  b.publicatie = { ...b.publicatie, feedTijd, correctie: lokaal ? zone : null };
}

// Repareer bestaande kaarten alleen als de gearchiveerde kop die tijd
// bevestigt. Bewaar id, versie, archief en de oorspronkelijke waarneming.
async function herstelKaarten(kaarten, bronnen, leesDag) {
  const dagen = new Map();
  let aantal = 0;
  for (const kaart of kaarten) {
    if (kaart.publicatie || kaart.versie !== 1 || !kaart.heeftTijd ||
        bronnen[kaart.bronId]?.rssKlok !== zone || !Number.isFinite(Date.parse(kaart.tijd))) continue;
    const dag = formatter.format(new Date(kaart.tijd)).slice(0, 10);
    if (!dagen.has(dag)) dagen.set(dag, await leesDag(dag));
    const item = dagen.get(dag)?.items?.["n:" + kaart.url];
    if (item?.bron !== kaart.bronId || item.datum !== kaart.tijd) continue;
    const b = { ...leesTijd(kaart.tijd, null, "rss"), samenvatting: item.tekst };
    if (vergelijkKop(b) !== "lokale-klok") continue;
    corrigeerFeed(b);
    kaart.tijd = b.gepubliceerdOp;
    kaart.publicatie = { ...b.publicatie, tijd: kaart.tijd };
    aantal++;
  }
  return aantal;
}

function meet(items) {
  let metTijd = 0, alleenDag = 0, geschat = 0, toekomst = 0;
  for (const item of items) {
    if (item.datumBron === "eerste-gezien") geschat++;
    else if (item.publicatie?.precisie === "dag") alleenDag++;
    else if (item.publicatie?.precisie === "minuut") {
      metTijd++;
      if (Date.parse(item.gepubliceerdOp) > Date.parse(item.opgehaaldOp) + 60000) toekomst++;
    }
  }
  return { metTijd, alleenDag, geschat, toekomst };
}

module.exports = { leesTijd, toetsFeed, corrigeerFeed, herstelKaarten, meet };
