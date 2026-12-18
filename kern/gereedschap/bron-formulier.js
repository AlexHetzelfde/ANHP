// gereedschap/bron-formulier.js
//
// De invulformulieren "Bron toevoegen" en "Bron verwijderen" (GitHub-issue-formulieren) en het inlezen van
// wat daarin is ingevuld. De lijsten in de formulieren (gemeenten, onderwerpen en de bronnen die weg mogen)
// worden GEMAAKT uit gemeenten.json, config/rubrieken.json en de bronbestanden, zodat ze nooit uit de pas lopen: de
// workflow "Formulier bijwerken" draait dit script (--schrijf) zodra een van die bestanden verandert. De
// labels staan hier op één plek en worden zowel voor het maken als voor het inlezen gebruikt.
//
// Gebruik:
//   node bron-formulier.js --schrijf      schrijft .github/ISSUE_TEMPLATE/bron-toevoegen.yml en bron-verwijderen.yml
//   node bron-formulier.js --controleer   exit 1 als een van die bestanden niet meer klopt met de lijsten

"use strict";

const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..", "..");
const FORMULIER_PAD = path.join(REPO, ".github", "ISSUE_TEMPLATE", "bron-toevoegen.yml");
const VERWIJDER_FORMULIER_PAD = path.join(REPO, ".github", "ISSUE_TEMPLATE", "bron-verwijderen.yml");

const LABELS = {
  bronnen: "Urls (één per regel)",
  gemeenten: "Gemeente(n) die de bron dekt",
  soort: "Soort",
  onderwerp: "Onderwerp",
  herkomst: "Herkomst",
  opties: "Opties",
  extraHtml: "Extra HTML (optioneel)",
  verwijderen: "Bronnen om te verwijderen",
  verwijderIds: "Of typ de bron-id's (één per regel)",
  bevestiging: "Bevestiging",
};

const ALLE_GEMEENTEN = "Hele regio (alle gemeenten)";
const GEEN_ONDERWERP = "Nog niet gekozen (zet het onderwerp per regel: url | | WON)";
const OPTIE_TWIJFEL = "Ook een twijfelgeval toevoegen (alleen nadat ik de voorbeelden heb gezien)";
const OPTIE_VERVANG = "Een bestaande bron met dezelfde url of hetzelfde id vervangen";
// Alleen voor agendabronnen. Een nieuwe agendabron krijgt standaard het jubileum/debuut-filter; wie dit aanvinkt
// zet de bron op "alles" (nodig bij bronnen met vergaderingen, zoals een gemeentelijke kalender). Bij een
// nieuwsbron doet het vakje niets. Het filter dat dubbelen weghaalt staat altijd aan en heeft geen vakje.
const OPTIE_GEEN_AGENDAFILTER = "Alleen voor agendabronnen: het jubileum- en debuutfilter overslaan (alle evenementen van deze bron tonen, bijvoorbeeld bij vergaderingen)";
const OPTIE_BEVESTIG = "Ik weet dat de bronnen hiermee direct worden verwijderd, en dat de oude berichten blijven staan";
const GEEN_BRON_TE_VERWIJDEREN = "(er is geen bron die verwijderd kan worden)";
const SCHEIDING = " · ";

const SOORT_OPTIES = [
  "Automatisch herkennen (auto)",
  "Nieuws (nieuws)",
  "Agenda of kalender (agenda)",
  "Signalering: telt mee voor agenda en dossiers, niet in de nieuwsstroom (signalering)",
];
const HERKOMST_OPTIES = [
  "Nog niet bepaald: alleen kop en link (behouden)",
  "Andere redactie of aggregator: alleen kop en link (signaal)",
  "Officiële bron: de AI mag een korte tekst maken (officieel)",
  "Organisatie met eigen nieuws, bijvoorbeeld een persbericht (organisatie)",
];

const q = (tekst) => JSON.stringify(tekst); // een geldige YAML-tekst tussen aanhalingstekens

function maakFormulierTekst({ menu, rubrieken }) {
  const gemeenteOpties = [ALLE_GEMEENTEN, ...menu.map((g) => g.naam)];
  const onderwerpOpties = [GEEN_ONDERWERP, ...rubrieken.map((r) => `${r.naam} (${r.code})`)];
  const lijst = (opties) => opties.map((o) => `        - ${q(o)}`).join("\n");
  return `# Dit bestand wordt GEMAAKT door kern/gereedschap/bron-formulier.js (workflow "Formulier bijwerken"),
# uit gemeenten.json en config/rubrieken.json. Wijzig de lijsten daar, niet hier.
name: Bron toevoegen
description: ${q("Voeg een of meer bronnen (nieuws of agenda) toe. Een bron wordt pas toegevoegd als is bewezen dat hij werkt.")}
title: "Bron toevoegen: "
body:
  - type: markdown
    attributes:
      value: |
        Plak de urls, één per regel. Alleen jij (of een medewerker van de repo) kan dit laten uitvoeren.
        De uitkomst per bron komt als reactie onder dit issue.

        **Voorbeeldartikel (aanbevolen voor een gewone pagina):** de lijstpagina is de url die je plakt. Wil je dat ook de
        tekst van elk bericht of kalenderitem wordt opgehaald, zet er dan één los artikel of kalenderitem van dezelfde
        site achter, als zevende veld: url | | WON | | | | https://site.nl/nieuws/een-artikel . NH-ANP leest daaruit af waar de
        tekst staat en controleert dat op andere berichten. Lukt dat niet, dan wordt er niets toegevoegd.
        Een bron weghalen? Gebruik het formulier "Bron verwijderen".
  - type: textarea
    id: bronnen
    attributes:
      label: ${q(LABELS.bronnen)}
      description: ${q("Per regel mag je afwijken van de keuzes hieronder: url | gemeenten | onderwerp | herkomst | soort | id | voorbeeldartikel | naam | opties (twijfel, vervang, alles). Het voorbeeldartikel is één artikel of kalenderitem van dezelfde site (zie de uitleg hierboven); laat je het weg, dan gebruikt NH-ANP de algemene tekstherkenning.")}
      placeholder: ${q(`https://www.voorbeeld.nl/nieuws | | WON | | | | https://www.voorbeeld.nl/nieuws/een-artikel\nhttps://www.voorbeeld.nl/agenda.xml | ${(menu[0] || { naam: "Gemeente" }).naam.toLowerCase()} | WON | officieel | agenda`)}
    validations:
      required: true
  - type: dropdown
    id: gemeenten
    attributes:
      label: ${q(LABELS.gemeenten)}
      description: ${q("Laat leeg als NH-ANP zelf een gemeente mag voorstellen (op basis van de domeinnaam en de berichten).")}
      multiple: true
      options:
${lijst(gemeenteOpties)}
  - type: dropdown
    id: soort
    attributes:
      label: ${q(LABELS.soort)}
      options:
${lijst(SOORT_OPTIES)}
      default: 0
  - type: dropdown
    id: onderwerp
    attributes:
      label: ${q(LABELS.onderwerp)}
      description: ${q("Het onderwerp (de rubriek) van de berichten. Per regel kun je een eigen onderwerp opgeven.")}
      options:
${lijst(onderwerpOpties)}
      default: 0
  - type: dropdown
    id: herkomst
    attributes:
      label: ${q(LABELS.herkomst)}
      description: ${q("Bepaalt of de AI een korte tekst mag maken. Bij twijfel: alleen kop en link.")}
      options:
${lijst(HERKOMST_OPTIES)}
      default: 0
  - type: checkboxes
    id: opties
    attributes:
      label: ${q(LABELS.opties)}
      options:
        - label: ${q(OPTIE_TWIJFEL)}
        - label: ${q(OPTIE_VERVANG)}
        - label: ${q(OPTIE_GEEN_AGENDAFILTER)}
  - type: textarea
    id: extra-html
    attributes:
      label: ${q(LABELS.extraHtml)}
      description: ${q("Alleen voor een pagina die berichten pas laadt na een klik (zoals 'Meer laden') of die verschillende soorten kaarten toont. Plak hier de HTML van wat de site dan teruggeeft (in je browser: Netwerk, de aanvraag na de klik, Antwoord). Meerdere stukken: zet een regel met alleen ===== ertussen. NH-ANP controleert daarmee of het recept ook de kaartsoorten vindt die op de eerste pagina niet staan. Geldt voor alle urls in dit issue: gebruik het bij voorkeur voor één url. Maximaal ongeveer 60.000 tekens.")}
      render: html
`;
}

// Het formulier "Bron verwijderen". bronnen: [{ id, type, map }], de bronnen die weg mogen
// (bron-verwijderbaar.js). Het label van een keuze is "<id> · <type> · <map>".
function maakVerwijderFormulierTekst({ bronnen }) {
  const opties = bronnen.length ? bronnen.map((b) => `${b.id}${SCHEIDING}${b.type}${SCHEIDING}${b.map}`) : [GEEN_BRON_TE_VERWIJDEREN];
  const lijst = opties.map((o) => `        - ${q(o)}`).join("\n");
  return `# Dit bestand wordt GEMAAKT door kern/gereedschap/bron-formulier.js (workflow "Formulier bijwerken"),
# uit de bronbestanden in gemeenten/. De lijst met bronnen wordt vanzelf bijgewerkt. Wijzig hem daar, niet hier.
name: Bron verwijderen
description: ${q("Haal een of meer bronnen weg uit de repo. Dit gaat direct door, zonder pull request.")}
title: "Bron verwijderen: "
body:
  - type: markdown
    attributes:
      value: |
        Kies de bron(nen) die je wilt weghalen. Alleen jij (of een medewerker van de repo) kan dit laten uitvoeren.
        De bronnen worden **direct verwijderd** zodra je het formulier verstuurt; er hoeft niets gemerged te worden.
        De oude berichten blijven in de data staan.
        Bronnen met een eigen scraper (moties, camera, stroomstoringen, ...) en bronnen die de code zelf noemt
        staan niet in de lijst: die kunnen hier niet worden verwijderd.
  - type: dropdown
    id: verwijderen
    attributes:
      label: ${q(LABELS.verwijderen)}
      description: ${q("Je kunt er meer dan één kiezen.")}
      multiple: true
      options:
${lijst}
  - type: textarea
    id: verwijder-ids
    attributes:
      label: ${q(LABELS.verwijderIds)}
      description: ${q("Alleen nodig als de bron niet in de lijst staat, bijvoorbeeld omdat hij net is toegevoegd.")}
      placeholder: ${q("mijn-bron-id")}
  - type: checkboxes
    id: bevestiging
    attributes:
      label: ${q(LABELS.bevestiging)}
      options:
        - label: ${q(OPTIE_BEVESTIG)}
          required: true
`;
}

// De secties van een ingevuld issue: { label: tekst }. GitHub zet elke vraag onder "### Label".
function leesSecties(body) {
  const secties = {};
  const delen = String(body || "").replace(/\r\n/g, "\n").split(/^### +(.+?)\s*$/m);
  for (let i = 1; i < delen.length; i += 2) secties[delen[i].trim()] = (delen[i + 1] || "").trim();
  return secties;
}

const isLeeg = (tekst) => !tekst || /^(_no response_|none|geen)$/i.test(tekst.trim());

// De extra HTML uit het formulier: GitHub zet een veld met render: html tussen een codeblok, dat hier weer weg moet.
// Meerdere stukken staan gescheiden door een regel met alleen =====.
function leesExtraHtml(tekst) {
  if (isLeeg(tekst)) return [];
  let t = String(tekst).trim();
  const omheind = t.match(/^(`{3,})[a-z]*\n([\s\S]*?)\n\1\s*$/i);
  if (omheind) t = omheind[2];
  return t
    .split(/^={5,}\s*$/m)
    .map((s) => s.trim())
    .filter((s) => s.length > 50);
}

function laatsteHaakje(tekst, toegestaan) {
  const m = String(tekst || "").match(/\(([^()]+)\)\s*$/);
  return m && (!toegestaan || toegestaan.includes(m[1])) ? m[1] : null;
}

// Leest een ingevuld issue. Geeft { tekst, standaard: { gemeenten, rubriek, herkomst, soort }, vervang,
// accepteerTwijfel, fouten }. standaard geldt voor regels die zelf niets opgeven.
function leesIssue(body, { menu = [] } = {}) {
  const sec = leesSecties(body);
  const fouten = [];

  let gemeenten = null;
  if (!isLeeg(sec[LABELS.gemeenten])) {
    const lijst = [];
    for (const naam of sec[LABELS.gemeenten].split(",").map((x) => x.trim()).filter(Boolean)) {
      if (naam === ALLE_GEMEENTEN) {
        lijst.length = 0;
        lijst.push("*");
        break;
      }
      const g = menu.find((m) => m.naam.toLowerCase() === naam.toLowerCase());
      if (g) lijst.push(g.id);
      else fouten.push(`gemeente "${naam}" staat niet (meer) in het gemeentemenu`);
    }
    gemeenten = lijst.length ? lijst : null;
  }

  const onderwerp = isLeeg(sec[LABELS.onderwerp]) || sec[LABELS.onderwerp] === GEEN_ONDERWERP ? null : laatsteHaakje(sec[LABELS.onderwerp]);
  const herkomst = laatsteHaakje(sec[LABELS.herkomst], ["behouden", "signaal", "officieel", "organisatie"]);
  const soort = laatsteHaakje(sec[LABELS.soort], ["auto", "nieuws", "agenda", "signalering"]);
  const opties = sec[LABELS.opties] || "";
  const aangevinkt = (label) => new RegExp(`^- \\[[xX]\\] ${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "m").test(opties);

  return {
    tekst: isLeeg(sec[LABELS.bronnen]) ? "" : sec[LABELS.bronnen],
    standaard: { gemeenten, rubriek: onderwerp, herkomst, soort },
    accepteerTwijfel: aangevinkt(OPTIE_TWIJFEL),
    vervang: aangevinkt(OPTIE_VERVANG),
    geenAgendaFilter: aangevinkt(OPTIE_GEEN_AGENDAFILTER),
    extraHtml: leesExtraHtml(sec[LABELS.extraHtml]),
    fouten,
  };
}

// Leest een ingevuld "Bron verwijderen"-issue. Geeft { ids, fouten }: de gekozen bron-id's uit de keuzelijst
// en uit het tekstvak, zonder dubbelen.
function leesVerwijderIssue(body) {
  const sec = leesSecties(body);
  const ids = [];
  const voeg = (id) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  if (!isLeeg(sec[LABELS.verwijderen])) {
    for (const keuze of sec[LABELS.verwijderen].split(",").map((x) => x.trim()).filter(Boolean)) {
      if (keuze === GEEN_BRON_TE_VERWIJDEREN) continue;
      voeg(keuze.split(SCHEIDING)[0].trim());
    }
  }
  if (!isLeeg(sec[LABELS.verwijderIds])) {
    for (const regel of sec[LABELS.verwijderIds].split(/\r?\n/)) voeg(regel.trim().replace(/^[-*•]\s+/, ""));
  }
  return { ids, fouten: [] };
}

function main() {
  const gemeenten = require("../basis/gemeenten");
  const rubrieken = require("../basis/rubrieken");
  const { verwijderbareBronnen } = require("./bron-verwijderbaar");
  const formulieren = [
    { pad: FORMULIER_PAD, tekst: maakFormulierTekst({ menu: gemeenten.gemeentenMenu(), rubrieken: rubrieken.RUBRIEKEN }) },
    { pad: VERWIJDER_FORMULIER_PAD, tekst: maakVerwijderFormulierTekst({ bronnen: verwijderbareBronnen() }) },
  ];
  const huidigVan = (f) => (fs.existsSync(f.pad) ? fs.readFileSync(f.pad, "utf-8") : null);
  const modus = process.argv[2];
  if (modus === "--schrijf") {
    for (const f of formulieren) {
      if (huidigVan(f) === f.tekst) {
        console.log(`${path.basename(f.pad)} klopt al met de lijsten; niets veranderd.`);
        continue;
      }
      fs.mkdirSync(path.dirname(f.pad), { recursive: true });
      fs.writeFileSync(f.pad, f.tekst, "utf-8");
      console.log(`Formulier geschreven: ${path.relative(REPO, f.pad)}`);
    }
    return;
  }
  if (modus === "--controleer") {
    const fout = formulieren.filter((f) => huidigVan(f) !== f.tekst);
    if (!fout.length) return console.log("✓ De formulieren kloppen met gemeenten.json, config/rubrieken.json en de bronbestanden.");
    for (const f of fout) console.error(`✗ ${path.relative(REPO, f.pad)} klopt niet meer met de bestanden waar hij uit gemaakt wordt. Start de workflow "Formulier bijwerken".`);
    process.exit(1);
  }
  console.error("Gebruik: node bron-formulier.js --schrijf | --controleer");
  process.exit(1);
}

if (require.main === module) main();

module.exports = {
  LABELS,
  ALLE_GEMEENTEN,
  GEEN_ONDERWERP,
  OPTIE_TWIJFEL,
  OPTIE_VERVANG,
  OPTIE_GEEN_AGENDAFILTER,
  SOORT_OPTIES,
  HERKOMST_OPTIES,
  OPTIE_BEVESTIG,
  FORMULIER_PAD,
  VERWIJDER_FORMULIER_PAD,
  maakFormulierTekst,
  maakVerwijderFormulierTekst,
  leesSecties,
  leesIssue,
  leesExtraHtml,
  leesVerwijderIssue,
};
