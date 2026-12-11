// verwerking/evenementen-register.js
//
// Het evenementenregister: welke evenementen zag NH-ANP al, en op welke dagen.
//
// WAT HET WEL IS. Een geheugen voor tegenbewijs. Zegt een tekst "eerste editie", maar zag NH-ANP een
// gelijkende titel al minstens minimaleAfstandDagen eerder (config/agenda-filter.json, standaard 150 dagen),
// dan is dat sterk bewijs dat de claim overdreven is. Dat bewijs gaat mee naar de AI-controle.
//
// WAT HET NIET IS. Een bewijs dat iets voor het eerst gebeurt. "Niet in het register" betekent alleen "NH-ANP
// kent het niet", en eenmalige optredens zijn altijd nieuw. Het eerste jaar na de start zegt het register
// daarom bijna niets over jaarlijkse evenementen. Het filter gebruikt het alleen als tegenbewijs.
//
// WIE WORDT BIJGEHOUDEN. Items van agendabronnen met agendaFilter "eerste-of-jubileum", in elke gemeente.
// Het bestand staat per gemeente (data/<gemeente>/evenementen-register.json): een eerste keer in Beverwijk
// is geen eerste keer in Zaanstad.
//
// OPSLAG. Eén regel per evenement, zodat een wijziging in git een regel is. Per evenement: titel, bronnen,
// eerste en laatste zien, en de dagen waarop het plaatsvindt (hooguit MAX_DAGEN, de eerste vijf en de
// recentste). Bewaartermijn: basis/bewaartermijnen.js.
//
// MATCHEN. Titels verschillen per bron ("Boban Braspenning" en "Boban Braspenning - BRUTO"). Twee titels
// zijn hetzelfde evenement als ze minstens twee betekenisvolle woorden hebben, bijna alle woorden van de
// kortste titel delen en niet te veel verschillen (zie zelfdeEvenement).

"use strict";

const { woordenVan, dagPlus } = require("./agenda-regels");

const VERSIE = 1;
const MAX_DAGEN = 40;
const VASTE_EERSTE_DAGEN = 5;
const MIN_WOORDEN = 2;
const MIN_OVERLAP_KORTSTE = 0.8;
const MIN_JACCARD = 0.5;

function dagenTussen(a, b) {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** Zijn dit dezelfde evenementen? woordenA en woordenB zijn Set's van woordenVan(titel). */
function zelfdeEvenement(woordenA, woordenB) {
  if (woordenA.size < MIN_WOORDEN || woordenB.size < MIN_WOORDEN) return false;
  let samen = 0;
  for (const w of woordenA) if (woordenB.has(w)) samen++;
  if (samen < MIN_WOORDEN) return false;
  const kortste = Math.min(woordenA.size, woordenB.size);
  const jaccard = samen / (woordenA.size + woordenB.size - samen);
  return samen / kortste >= MIN_OVERLAP_KORTSTE && jaccard >= MIN_JACCARD;
}

function beperkDagen(dagen) {
  const uniek = [...new Set(dagen)].sort();
  if (uniek.length <= MAX_DAGEN) return uniek;
  return [...uniek.slice(0, VASTE_EERSTE_DAGEN), ...uniek.slice(-(MAX_DAGEN - VASTE_EERSTE_DAGEN))];
}

/**
 * Een register in het geheugen, met een index op woord zodat zoeken snel blijft.
 * Maak er een met leesRegister(doc); schrijf het weg met naarDoc().
 */
class Register {
  constructor(evenementen = []) {
    this.evenementen = evenementen.map((e) => ({ ...e, _w: new Set(woordenVan(e.titel)) }));
    this.perWoord = new Map();
    this.evenementen.forEach((e, i) => this._indexeer(e, i));
  }

  _indexeer(e, i) {
    for (const w of e._w) {
      if (!this.perWoord.has(w)) this.perWoord.set(w, []);
      this.perWoord.get(w).push(i);
    }
  }

  /** Index van het evenement dat bij deze titel hoort, of -1. */
  vind(titel) {
    const woorden = new Set(woordenVan(titel));
    if (woorden.size < MIN_WOORDEN) return -1;
    const kandidaten = new Set();
    for (const w of woorden) for (const i of this.perWoord.get(w) || []) kandidaten.add(i);
    let beste = -1;
    let besteOverlap = 0;
    for (const i of kandidaten) {
      const e = this.evenementen[i];
      if (!zelfdeEvenement(woorden, e._w)) continue;
      let samen = 0;
      for (const w of woorden) if (e._w.has(w)) samen++;
      if (samen > besteOverlap) {
        beste = i;
        besteOverlap = samen;
      }
    }
    return beste;
  }

  /**
   * Zag het register dit evenement al op een dag minstens minAfstandDagen vóór startDag?
   * @returns {{ titel: string, dag: string } | null}
   */
  zoekEerdere(titel, startDag, minAfstandDagen) {
    const i = this.vind(titel);
    if (i < 0) return null;
    const e = this.evenementen[i];
    const eerder = e.dagen.filter((d) => dagenTussen(d, startDag) >= minAfstandDagen);
    if (!eerder.length) return null;
    return { titel: e.titel, dag: eerder[eerder.length - 1] };
  }

  /** Voegt agenda-items toe (alleen items uit bronnen met het filter). Geeft { nieuw, bijgewerkt }. */
  verwerk(items, { vandaag, bronnenMetFilter }) {
    const stats = { nieuw: 0, bijgewerkt: 0 };
    for (const item of items || []) {
      if (!item || item.afkomst !== "bron" || !item.kop || !item.startDag) continue;
      if (bronnenMetFilter && !bronnenMetFilter(item.bronId)) continue;
      const woorden = new Set(woordenVan(item.kop));
      if (woorden.size < MIN_WOORDEN) continue; // een titel van een enkel woord is te vaag om te herkennen
      const i = this.vind(item.kop);
      if (i < 0) {
        const e = { titel: item.kop, bronnen: [item.bronId], eerst: vandaag, laatst: vandaag, dagen: [item.startDag], _w: woorden };
        this.evenementen.push(e);
        this._indexeer(e, this.evenementen.length - 1);
        stats.nieuw++;
      } else {
        const e = this.evenementen[i];
        if (!e.bronnen.includes(item.bronId)) e.bronnen.push(item.bronId);
        const dagen = beperkDagen([...e.dagen, item.startDag]);
        if (dagen.length !== e.dagen.length || e.laatst !== vandaag) stats.bijgewerkt++;
        e.dagen = dagen;
        e.laatst = vandaag;
      }
    }
    return stats;
  }

  /** Haalt evenementen weg die al bewaarDagen niet meer zijn gezien. Geeft het aantal. */
  opruimen(vandaag, bewaarDagen) {
    const grens = dagPlus(vandaag, -bewaarDagen);
    const voor = this.evenementen.length;
    const over = this.evenementen.filter((e) => e.laatst >= grens);
    if (over.length === voor) return 0;
    this.evenementen = over;
    this.perWoord = new Map();
    this.evenementen.forEach((e, i) => this._indexeer(e, i));
    return voor - over.length;
  }

  get aantal() {
    return this.evenementen.length;
  }

  /** Het bestand: een kopregel en daarna één regel per evenement. */
  naarTekst(bijgewerkt) {
    const regels = this.evenementen
      .slice()
      .sort((a, b) => (a.eerst < b.eerst ? -1 : a.eerst > b.eerst ? 1 : a.titel < b.titel ? -1 : 1))
      .map((e) => `    ${JSON.stringify({ titel: e.titel, bronnen: e.bronnen, eerst: e.eerst, laatst: e.laatst, dagen: e.dagen })}`);
    return `{\n  "versie": ${VERSIE},\n  "bijgewerkt": ${JSON.stringify(bijgewerkt)},\n  "aantal": ${regels.length},\n  "evenementen": [\n${regels.join(",\n")}\n  ]\n}\n`;
  }
}

/** Leest een ingelezen JSON-bestand. Een kapot of leeg bestand geeft een leeg register, nooit een fout. */
function leesRegister(doc) {
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.evenementen)) return new Register();
  const geldig = doc.evenementen.filter(
    (e) => e && typeof e.titel === "string" && Array.isArray(e.dagen) && e.dagen.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) && typeof e.laatst === "string"
  );
  return new Register(
    geldig.map((e) => ({ titel: e.titel, bronnen: Array.isArray(e.bronnen) ? e.bronnen : [], eerst: e.eerst || e.laatst, laatst: e.laatst, dagen: beperkDagen(e.dagen) }))
  );
}

module.exports = { Register, leesRegister, zelfdeEvenement, dagenTussen, VERSIE, MAX_DAGEN };
