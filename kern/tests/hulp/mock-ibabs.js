// Een nagebootst iBabs-portaal op een lokale poort, voor de tests van de iBabs-adapter.
// Het gedraagt zich als het echte portaal waar het voor de adapter toe doet:
//   GET  /Reports/Details/<guid>      rapportpagina (zet een sessiecookie; optioneel met een columns-blok)
//   POST /Reports/GetReportData/<guid> de rijen, gesorteerd volgens order[0]; eist de cookie
//   GET  /Reports/Item/<id>           stukpagina met een link naar de pdf
//   GET  /Reports/Document/<id>?documentId=<doc>   de pdf
// Opties:
//   modus   "alles-terug"  elke aanroep krijgt alle velden terug (zolang er minstens één kolom is)
//           "strikt"       alleen gevraagde kolommen komen terug; een onbekende kolomnaam geeft HTTP 500
//   htmlKolommen  zet de kolomdefinitie in de rapportpagina
//   serverVelden  de velden die het portaal kent (voor "strikt")
//   aantal        aantal rijen (standaard 12, dagelijks een dag ouder)
//   zonderPdf     stukpagina's zonder pdf-link
//   titelNaam     naam van het titelveld (standaard "title")
"use strict";

const http = require("node:http");
const { maakPdf } = require("./mini-pdf");

const GUID = "0d2cd4cf-37ed-4620-92ee-97d01507e23c";
const DOC = "11111111-2222-4333-8444-555555555555";
const dagen = (n) => new Date(Date.now() - n * 24 * 3600 * 1000);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T00:00:00`;
const itemId = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

function maakRijen({ aantal = 12, titelNaam = "title" }) {
  return Array.from({ length: aantal }, (_, i) => ({
    DT_RowId: `row_${itemId(i + 1)}`,
    [titelNaam]: `Statenstuk nummer ${i + 1} over de provinciale wegen`,
    datumbericht: iso(dagen(i)),
    registrationdate: iso(dagen(i + 3)),
    typeselectie: i % 2 ? "Statenvoorstel" : "Besluitenlijst",
    afdeling: "Provincie",
  }));
}

function startMockIbabs(opties = {}) {
  const { modus = "alles-terug", htmlKolommen = false, zonderPdf = false, titelNaam = "title" } = opties;
  const serverVelden = opties.serverVelden || ["title", "datumbericht", "registrationdate", "typeselectie", "afdeling"];
  const rijen = maakRijen({ aantal: opties.aantal, titelNaam });
  const verzoeken = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    verzoeken.push(`${req.method} ${url.pathname}${url.search}`);
    const heeftCookie = /sessie=ok/.test(req.headers.cookie || "");

    if (req.method === "GET" && url.pathname === `/Reports/Details/${GUID}`) {
      const kolommen = htmlKolommen
        ? `<script>$('#rapport').DataTable({ columns: [ { "data": "${titelNaam}", "searchable": false }, { "data": "datumbericht" }, { "data": "typeselectie", "searchable": false } ], order: [[1, 'desc']] });</script>`
        : "<script>/* kolommen worden elders geladen */</script>";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": "sessie=ok; path=/" });
      return res.end(`<html><head><title>Rapport</title></head><body><table id="rapport"></table>${kolommen}</body></html>`);
    }

    if (req.method === "POST" && url.pathname === `/Reports/GetReportData/${GUID}`) {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        if (!heeftCookie) {
          res.writeHead(401, { "Content-Type": "text/plain" });
          return res.end("geen sessie");
        }
        const p = new URLSearchParams(body);
        const gevraagd = [];
        for (let i = 0; p.has(`columns[${i}][data]`); i++) gevraagd.push(p.get(`columns[${i}][data]`));
        if (modus === "strikt" && gevraagd.some((k) => !serverVelden.includes(k))) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          return res.end("Unknown column");
        }
        if (!gevraagd.length) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          return res.end("Geen kolommen");
        }
        const sorteerNaam = p.get("order[0][name]");
        const richting = p.get("order[0][dir]") === "asc" ? 1 : -1;
        let uit = rijen.map((r) => {
          if (modus === "alles-terug") return { ...r };
          const rij = { DT_RowId: r.DT_RowId };
          for (const k of gevraagd) rij[k] = r[k];
          return rij;
        });
        const waarde = (r) => (r[sorteerNaam] === undefined ? "" : String(r[sorteerNaam]));
        if (opties.negeerSortering !== true) uit = uit.sort((a, b) => richting * waarde(a).localeCompare(waarde(b)));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ draw: 1, recordsTotal: uit.length, recordsFiltered: uit.length, data: uit.slice(0, 100) }));
      });
      return;
    }

    const stuk = url.pathname.match(/^\/Reports\/Item\/([0-9a-f-]{36})$/i);
    if (req.method === "GET" && stuk) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(
        zonderPdf
          ? "<html><body><h1>Stuk</h1></body></html>"
          : `<html><body><a href="/Reports/Document/${stuk[1]}?documentId=${DOC}">Bijlage</a></body></html>`
      );
    }

    if (req.method === "GET" && /^\/Reports\/Document\/[0-9a-f-]{36}$/i.test(url.pathname) && url.searchParams.get("documentId") === DOC) {
      res.writeHead(200, { "Content-Type": "application/pdf" });
      return res.end(maakPdf());
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("niet gevonden");
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const poort = server.address().port;
      const basis = `http://127.0.0.1:${poort}`;
      resolve({
        basis,
        rapportUrl: `${basis}/Reports/Details/${GUID}`,
        documentUrl: `${basis}/Reports/Document/${itemId(1)}?documentId=${DOC}`,
        stukUrl: `${basis}/Reports/Item/${itemId(1)}`,
        verzoeken,
        sluit: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

module.exports = { startMockIbabs, GUID, DOC };
