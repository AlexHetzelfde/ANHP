// beoordeel.js
//
// Hoe gezond is een bron? Eén bron op basis van de tellers die nh-anp.js al bijhoudt
// (status.json). Een enkele storing telt niet: de status springt pas na meerdere
// scrapes achter elkaar, anders raak je gewend aan meldingen die vanzelf weer weggaan.
//
// Let op: een bron die steeds niets oplevert wordt minder vaak opgehaald (zie bronInterval in
// nh-anp.js). "3 keer achter elkaar" kan dus dagen duren. Aanpassen kan hieronder.
//
// Twee manieren om te oordelen:
//  - Bronnen die hun lijst melden (tellers.meldtLijst, zie basis/leesverslag.js): "geen nieuws" is
//    gezond zolang de scraper rijen in de lijst blijft zien. Stuk wordt het pas bij fouten, of als
//    de lijst zelf niet meer te lezen is. Een bevestigde lege lijst is ook leesbaar.
//  - Alle andere bronnen: het aantal lege scrapes achter elkaar, met drempels per niveau van het ritme (actief,
//    rustig, extreem rustig; zie basis/bronritme.js).

const { classificeer, CATEGORIEEN } = require("./classificeer");
const { blokkadeUitTekst } = require("../basis/blokkade");
const { korteFout } = require("./voorbeeld");

const FOUT_STUK = 3; // aantal fouten achter elkaar vanaf waar een bron "stuk" heet
// Een bewuste blokkade heet "aanhoudend" (gaat niet vanzelf over) als we hem minstens zo vaak achter elkaar zagen, én al
// minstens zo lang. Alleen het aantal runs is te weinig: uurlijkse runs halen 3 binnen drie uur, en een tijdelijke
// "ik word aangevallen"-stand van een site kan korter duren dan een dag.
const BLOKKADE_AANHOUDEND = { runs: 3, uren: 24 };
const LEEG = {
  normaal: { letOp: 3, stuk: 10 }, // aantal lege scrapes achter elkaar
  rustig: { letOp: 14, stuk: 30 }, // rustige bronnen en agenda's publiceren nu eenmaal weinig
  extreem: { letOp: 30, stuk: 60 }, // extreem rustige bronnen (1x per dag, minder dan ~1 bericht per 10 dagen)
};
// Bronnen die hun lijst melden (basis/leesverslag.js): daar gaat het niet om nieuws maar om de vraag
// of de scraper de lijst nog kan lezen. Gebruik dezelfde drempel voor rustige en actieve bronnen.
const LIJST = { letOp: 3, stuk: 10 }; // aantal scrapes achter elkaar zonder één gelezen rij

// Korte, leesbare tijd in Amsterdamse tijd ("20 dec 13:50") voor in de uitleg.
function kortTijdstip(iso) {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return String(iso);
  return new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
}

// De uitleg bij een vaste blokkade: wat voor een, hoe zeker, op welk bewijs, sinds wanneer, en of hij aanhoudt.
// Zonder gestructureerd oordeel (oudere status.json) halen we de soort uit de bewaarde foutmelding.
// fouten: het aantal fouten achter elkaar van deze bron (ook die van vóór de blokkade-herkenning).
function blokkadeReden({ tellers, laatsteFout, nu, fouten = 0 }) {
  const bewaard = tellers.blokkade || null;
  const afgeleid = bewaard || blokkadeUitTekst(laatsteFout.bericht) || {};
  const sinds = (bewaard && bewaard.sinds) || laatsteFout.tijd || null;
  // Zonder bewaard oordeel (status.json van vóór deze functie) weten we niet hoe lang de blokkade al duurt: het aantal fouten
  // kan ook andere fouten omvatten. Dan beginnen we eerlijk bij 1; vanaf de eerstvolgende run telt nh-anp.js het echt.
  const opeenvolgend = (bewaard && bewaard.opeenvolgend) || 1;
  const uren = sinds && !Number.isNaN(Date.parse(sinds)) ? Math.max(0, (nu.getTime() - Date.parse(sinds)) / 3_600_000) : 0;
  const aanhoudend = opeenvolgend >= BLOKKADE_AANHOUDEND.runs && uren >= BLOKKADE_AANHOUDEND.uren;
  const wie = afgeleid.leverancier || "een bot-beveiliging";
  const wat = afgeleid.soort === "cloudflare-uitdaging" ? "een bot-controle (JavaScript-uitdaging)" : afgeleid.soort === "cloudflare-regel" ? "een regel voor bots of datacenter-adressen" : "een weigering";
  let tekst;
  if (afgeleid.zekerheid === "waarschijnlijk") {
    tekst = `Verzoek geweigerd. Aanwijzingen voor ${wie}, oorzaak onbekend. ${opeenvolgend} run(s) achter elkaar sinds ${kortTijdstip(sinds)}.`;
  } else if (aanhoudend) {
    tekst = `${wie} blokkeert ons met ${wat}, al ${opeenvolgend} runs achter elkaar sinds ${sinds.slice(0, 10)}. Dit gaat niet vanzelf over.`;
  } else {
    const delen = [
      `${wie} weigert ons met ${wat}.`,
      `Als blokkade herkend sinds ${sinds ? kortTijdstip(sinds) : "de laatste run"} (${opeenvolgend} run${opeenvolgend === 1 ? "" : "s"}). Het heet aanhoudend na ${BLOKKADE_AANHOUDEND.runs} runs én ${BLOKKADE_AANHOUDEND.uren} uur.`,
    ];
    // De teller begint bij de eerste herkenning: eerdere fouten stonden nog als gewone fout geboekt. Dat zeggen we erbij, anders
    // lijkt "1 run" te botsen met "stuk" en een lange foutenreeks.
    if (fouten > opeenvolgend) delen.push(`De bron faalt al ${fouten} runs achter elkaar, maar de eerdere fouten zijn niet als blokkade vastgelegd.`);
    // Las de bron kort geleden nog goed, dan kan het een tijdelijke stand van de site zijn.
    const succes = tellers.laatsteSucces;
    const succesMs = succes ? Date.parse(succes) : NaN;
    if (!Number.isNaN(succesMs) && nu.getTime() - succesMs < BLOKKADE_AANHOUDEND.uren * 3_600_000) {
      delen.push(`De bron las nog goed op ${kortTijdstip(succes)}: het kan een tijdelijke stand van de site zijn.`);
    }
    tekst = delen.join(" ");
  }
  return {
    tekst,
    blokkade: {
      soort: afgeleid.soort || null,
      leverancier: afgeleid.leverancier || null,
      zekerheid: afgeleid.zekerheid || null,
      bewijs: afgeleid.bewijs || null,
      routes: afgeleid.routes || null,
      sinds,
      opeenvolgend,
      aanhoudend,
    },
  };
}

// Geeft { status, reden }. status: "gezond", "letop", "stuk" of "onbekend".
// reden is null bij een gezonde bron, anders { categorie, tekst, tijdelijk, nu?, hint? }.
function beoordeelBron({ tellers, bron, nu = new Date() }) {
  if (!tellers || !tellers.laatsteScrape) return { status: "onbekend", reden: null };
  // Het niveau komt uit het dynamische ritme (basis/bronritme.js): wat een bron de laatste tijd echt plaatst.
  // Het oude vlaggetje bron.rustig telt alleen nog mee zolang er geen ritme is (de eerste week van een bron
  // staat niet op rustig: die draait gewoon actief).
  const niveau = tellers.ritme && tellers.ritme.niveau;
  const agenda = Boolean(bron && bron.soort === "agenda");
  const drempel = niveau === "extreem-rustig" ? LEEG.extreem : niveau === "rustig" || agenda || (!niveau && bron && bron.rustig) ? LEEG.rustig : LEEG.normaal;
  const fouten = Number(tellers.opeenvolgendFout) || 0;
  const leeg = Number(tellers.opeenvolgendLeeg) || 0;
  const laatsteFout = tellers.laatsteFout || null;

  if (fouten > 0 && laatsteFout) {
    const c = classificeer(laatsteFout.bericht, { blokkade: tellers.blokkade });
    const reden = { ...c, nu: korteFout(laatsteFout.bericht), aantal: fouten };
    if (c.categorie === "vaste-blokkade") Object.assign(reden, blokkadeReden({ tellers, laatsteFout, nu, fouten }));
    return { status: fouten >= FOUT_STUK ? "stuk" : "letop", reden };
  }
  if (agenda && tellers.diagnostiek?.uitkomst === "weekrooster") {
    return { status: "letop", reden: { categorie: "weekrooster", tijdelijk: false,
      tekst: CATEGORIEEN.weekrooster.tekst } };
  }
  if (tellers.diagnostiek?.apiZonderNummer > 0) {
    const { apiZonderNummer, apiDetailFouten } = tellers.diagnostiek;
    return { status: "letop", reden: { categorie: "api-index", tijdelijk: true,
      tekst: "De index bevat " + apiZonderNummer + " rij(en) zonder herkenbaar nummer. Die zijn overgeslagen." +
        (apiDetailFouten ? " Daarnaast zijn " + apiDetailFouten + " detailcontroles mislukt." : "") } };
  }
  if (tellers.diagnostiek?.apiDetailFouten > 0) {
    return { status: "letop", reden: { categorie: "api-detail", tijdelijk: true,
      tekst: "De index is gelezen. Aantal mislukte detailcontroles " + tellers.diagnostiek.apiDetailFouten + "." } };
  }
  const filter = tellers.diagnostiek?.filter;
  if (filter?.zonderDetail > 0) {
    return { status: "letop", reden: { categorie: "filter-onvolledig", tijdelijk: true,
      tekst: "Voor " + filter.zonderDetail + " van " + filter.voor + " rijen ontbreken details. Het filter kan daardoor berichten missen." } };
  }
  if (filter?.voor > 0 && filter.na === 0) return { status: "gezond", reden: null };
  // Een kwaliteitswaarschuwing start geen automatische vervanging.
  const k = tellers.diagnostiek?.kwaliteit;
  if (!agenda && k?.aantal >= 3 && CATEGORIEEN[k.categorie]?.soort === "controle") {
    const { tekst, tijdelijk } = CATEGORIEEN[k.categorie];
    return { status: "letop", reden: { categorie: k.categorie, tekst, tijdelijk, aantal: k.aantal } };
  }
  // Een gemelde lijst kan ook aantoonbaar leeg zijn.
  if (tellers.meldtLijst === true) {
    const zonderLijst = Number(tellers.opeenvolgendZonderLijst) || 0;
    if (zonderLijst < LIJST.letOp) return { status: "gezond", reden: null };
    const c = CATEGORIEEN["lijst-leeg"];
    const hint = laatsteFout ? classificeer(laatsteFout.bericht) : null;
    return {
      status: zonderLijst >= LIJST.stuk ? "stuk" : "letop",
      reden: {
        categorie: "lijst-leeg",
        tekst: c.tekst,
        tijdelijk: c.tijdelijk,
        aantal: zonderLijst,
        ...(tellers.laatsteLijstGelezen ? { laatsteLijstGelezen: tellers.laatsteLijstGelezen } : {}),
        ...(hint && hint.categorie !== "onbekend" ? { hint: { categorie: hint.categorie, tekst: hint.tekst, bericht: korteFout(laatsteFout.bericht), tijd: laatsteFout.tijd || null } } : {}),
      },
    };
  }
  if (tellers.diagnostiek?.uitkomst === "feed-leeg" && leeg >= drempel.letOp) {
    const leeftijd = tellers.diagnostiek.cacheLeeftijdSec;
    const duur = tellers.diagnostiek.cacheDuurSec;
    const controle = Number.isSafeInteger(duur) && duur > 0 && Number.isSafeInteger(leeftijd)
      ? leeftijd >= duur ? " De opgegeven cacheduur is verstreken. Vergelijk met de nieuwspagina."
        : " Resterende cacheduur bij de meting ongeveer " + Math.ceil((duur - leeftijd) / 60) + " minuten."
      : "";
    const cache = Number.isSafeInteger(leeftijd) && leeftijd >= 60
      ? " De cache meldt een antwoord van " + Math.floor(leeftijd / 60) + " minuten oud." : "";
    return { status: "letop", reden: { categorie: "feed-leeg", tijdelijk: true, aantal: leeg,
      tekst: "De feed is leesbaar maar bevat geen berichten." + cache + controle } };
  }
  // Een eerder werkend selectorrecept met nul resultaten verdient meteen
  // aandacht. Bij herhaling blijven de gewone escalatiedrempels gelden.
  if (!agenda && bron?.type === "gemini-recept" && tellers.laatsteSucces &&
      tellers.diagnostiek?.ruweBerichten === 0 && leeg > 0 && leeg < drempel.letOp) {
    return { status: "letop", reden: { categorie: "lijst-leeg", tijdelijk: true, aantal: leeg,
      tekst: "De eerder werkende nieuwslijst gaf geen bruikbare berichten. De oorzaak is nog onbekend." } };
  }
  if (leeg >= drempel.letOp) {
    const c = classificeer(null);
    // De foutmelding van een eerdere keer (die blijft in de status staan) is vaak de aanwijzing.
    const hint = laatsteFout ? classificeer(laatsteFout.bericht) : null;
    return {
      status: leeg >= drempel.stuk ? "stuk" : "letop",
      reden: {
        ...c,
        // Met een bekende foutmelding is "de site antwoordde maar niets gevonden" niet het hele verhaal.
        ...(hint && hint.categorie !== "onbekend" ? { tekst: `Levert al een tijd niets op. De laatst bekende foutmelding: ${hint.tekst.charAt(0).toLowerCase()}${hint.tekst.slice(1)}` } : {}),
        aantal: leeg,
        ...(hint ? { hint: { categorie: hint.categorie, tekst: hint.tekst, bericht: korteFout(laatsteFout.bericht), tijd: laatsteFout.tijd || null } } : {}),
      },
    };
  }
  return { status: "gezond", reden: null };
}

module.exports = { beoordeelBron, FOUT_STUK, LEEG, LIJST, BLOKKADE_AANHOUDEND };
