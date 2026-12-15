// gereedschap/dossier-uitsluiten.js
//
// Haalt een bericht of agendapunt met de hand uit een dossier, en zorgt dat het er niet vanzelf terugkomt.
// Het adres komt in het veld `uitgesloten` van het dossier: de dossierlogica (signalering/dossiers.js) koppelt
// een uitgesloten adres nooit meer. Met --terug haal je een adres weer uit `uitgesloten`; het kan dan bij de
// eerstvolgende run opnieuw gekoppeld worden als het nog bij het anker past (of bij de zoektermen van een handmatig dossier).
//
// Gebruik:
//   node gereedschap/dossier-uitsluiten.js <gemeente> <dossier-id of naam> <url> [--terug]
//   node gereedschap/dossier-uitsluiten.js zaanstad "Busbrug Zaandam" https://www.voorbeeld.nl/nieuws/1
//
// Het bestand data/<gemeente>/dossiers.json wordt aangepast (met NHANP_DATA_DIR kun je een andere map kiezen). Commit
// de wijziging zoals elke andere. Er wordt niets anders aangeraakt: de stubs en de berichten blijven staan.

"use strict";

const fs = require("fs");
const path = require("path");
const dossiers = require("../signalering/dossiers");
const gemeenten = require("../basis/gemeenten");

const gelijk = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/**
 * Past een dossiersbestand (de inhoud van dossiers.json) aan. Geeft { bestand, uitkomst }; `uitkomst.status` is
 * "uitgesloten", "teruggezet" of "niets" (met `reden`). Het meegegeven bestand wordt niet gewijzigd.
 */
function sluitUit(bestand, { dossier, url, terug = false }) {
  const kopie = JSON.parse(JSON.stringify(bestand || {}));
  const lijst = Array.isArray(kopie.dossiers) ? kopie.dossiers : [];
  const treffers = lijst.filter((d) => d.id === dossier || gelijk(d.naam, dossier));
  if (!treffers.length) return { bestand, uitkomst: { status: "niets", reden: `Geen dossier met id of naam "${dossier}".` } };
  if (treffers.length > 1) return { bestand, uitkomst: { status: "niets", reden: `"${dossier}" is niet uniek (${treffers.map((d) => d.id).join(", ")}); gebruik het id.` } };
  if (!/^https?:\/\//i.test(String(url || ""))) return { bestand, uitkomst: { status: "niets", reden: "De url moet met http:// of https:// beginnen." } };

  const d = treffers[0];
  d.uitgesloten = Array.isArray(d.uitgesloten) ? d.uitgesloten : [];
  d.items = Array.isArray(d.items) ? d.items : [];

  if (terug) {
    if (!d.uitgesloten.includes(url)) return { bestand, uitkomst: { status: "niets", reden: "Dit adres stond niet in de uitgesloten adressen van dit dossier." } };
    d.uitgesloten = d.uitgesloten.filter((u) => u !== url);
    return { bestand: kopie, uitkomst: { status: "teruggezet", dossier: d.naam, id: d.id } };
  }

  const voor = d.items.length;
  d.items = d.items.filter((i) => i.u !== url);
  const verwijderd = voor - d.items.length;
  const nieuw = !d.uitgesloten.includes(url);
  if (nieuw) d.uitgesloten.push(url);
  if (!verwijderd && !nieuw) return { bestand, uitkomst: { status: "niets", reden: "Dit adres staat niet in het dossier en is al uitgesloten." } };
  dossiers.herbereken(d);
  return { bestand: kopie, uitkomst: { status: "uitgesloten", dossier: d.naam, id: d.id, verwijderd } };
}

function main(argv = process.argv.slice(2), env = process.env) {
  const terug = argv.includes("--terug");
  const [gemeente, dossier, url] = argv.filter((a) => !a.startsWith("--"));
  if (!gemeente || !dossier || !url) {
    console.error('Gebruik: node gereedschap/dossier-uitsluiten.js <gemeente> <dossier-id of naam> <url> [--terug]');
    return 1;
  }
  const map = env.NHANP_DATA_DIR || gemeenten.dataMap(gemeente);
  const pad = path.join(map, "dossiers.json");
  if (!fs.existsSync(pad)) {
    console.error(`✗ ${pad} bestaat niet. Klopt de gemeente "${gemeente}"?`);
    return 1;
  }
  const { bestand, uitkomst } = sluitUit(JSON.parse(fs.readFileSync(pad, "utf-8")), { dossier, url, terug });
  if (uitkomst.status === "niets") {
    console.error(`✗ ${uitkomst.reden}`);
    return 1;
  }
  fs.writeFileSync(pad, JSON.stringify(bestand, null, 2), "utf-8");
  console.log(
    uitkomst.status === "uitgesloten"
      ? `✓ Uit dossier "${uitkomst.dossier}" gehaald (${uitkomst.verwijderd} item${uitkomst.verwijderd === 1 ? "" : "s"}) en uitgesloten: ${url}`
      : `✓ Weer toegestaan in dossier "${uitkomst.dossier}": ${url}`
  );
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = { sluitUit, main };
