// gereedschap/dekking.js
//
// Stelt voor bij welke gemeente(n) een nieuwe bron hoort, zodat je dat niet altijd zelf hoeft aan te
// vinken. Gewone code, geen AI. Twee signalen, in deze volgorde:
//
//  1. De domeinnaam. purmerend.nl, gemeentepurmerend.nl of purmerend.bestuurlijkeinformatie.nl horen
//     bij Purmerend. Een label moet exact de naam van de gemeente zijn (na weglaten van "gemeente"):
//     veiligheidsregiozaanstreekwaterland.nl is dus geen Waterland en bergenopzoom.nl geen Bergen.
//  2. De plaatsnamen in de berichten waarmee de bron is bewezen. Een gemeente telt mee als haar naam
//     of een van haar plaatsen in minstens twee berichten en in minstens een vijfde van alle
//     berichten staat. Dezelfde herkenning als het gemeentemenu van de website: hoofdlettergevoelig,
//     ook als bijvoeglijk naamwoord (Purmerendse), en met de woorden uit "negeer" weggestreept.
//
// Herkent niets een gemeente, dan geeft deze functie een lege lijst en zegt de reden dat. Dat is beter
// dan raden: een bron zonder gemeente staat gewoon bij "Alles" en kan achteraf worden gekoppeld.

"use strict";

const MIN_BERICHTEN = 2;
const MIN_AANDEEL = 0.2;

const slug = (tekst) =>
  String(tekst || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");

function hostVan(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function gemeentenVanDomein(url, gemeenten) {
  const labels = hostVan(url).split(".").slice(0, -1); // zonder .nl, .com, ...
  const schoneLabels = labels.map((l) => slug(l).replace(/^gemeente/, "")).filter(Boolean);
  return gemeenten.filter((g) => schoneLabels.includes(slug(g.naam)) || schoneLabels.includes(slug(g.id)));
}

const naarRegex = (naam) => naam.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function noemtGemeente(tekst, gemeente) {
  const namen = [gemeente.naam, ...(gemeente.plaatsen || [])].filter(Boolean);
  return namen.some((naam) => new RegExp(`(?<![\\p{L}\\p{N}])${naarRegex(naam)}(?:se|s|e)?(?![\\p{L}\\p{N}])`, "u").test(tekst));
}

function schoonTekst(tekst, negeer) {
  let uit = tekst;
  for (const woord of negeer) uit = uit.split(woord).join(" ");
  return uit;
}

// opties: { url, items: [{ titel, samenvatting }], gemeenten: [{ id, naam, plaatsen }], negeer: [tekst] }
// Geeft { gemeenten: [id], reden }.
function stelDekkingVoor({ url, items = [], gemeenten = [], negeer = [] }) {
  if (!gemeenten.length) return { gemeenten: [], reden: "er is geen gemeentemenu (gemeenten.json)" };

  const domein = gemeentenVanDomein(url, gemeenten);
  if (domein.length) {
    return { gemeenten: domein.map((g) => g.id), reden: `de domeinnaam hoort bij ${domein.map((g) => g.naam).join(" en ")}` };
  }

  const teksten = items.map((i) => schoonTekst(`${i.titel || ""} ${i.samenvatting || ""}`, negeer));
  if (!teksten.length) return { gemeenten: [], reden: "er zijn geen berichten om plaatsnamen in te zoeken" };

  const telling = gemeenten
    .map((g) => ({ g, aantal: teksten.filter((t) => noemtGemeente(t, g)).length }))
    .filter((x) => x.aantal >= MIN_BERICHTEN && x.aantal / teksten.length >= MIN_AANDEEL)
    .sort((a, b) => b.aantal - a.aantal);

  if (!telling.length) return { gemeenten: [], reden: "in de berichten komt geen gemeente of plaats vaak genoeg voor" };
  return {
    gemeenten: telling.map((x) => x.g.id),
    reden: `plaatsnamen in de berichten: ${telling.map((x) => `${x.g.naam} (${x.aantal} van ${teksten.length})`).join(", ")}`,
  };
}

module.exports = { stelDekkingVoor, gemeentenVanDomein, noemtGemeente };
