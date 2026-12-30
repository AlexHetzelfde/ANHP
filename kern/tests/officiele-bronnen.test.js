"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const bronnen = require("../signalering/officiele-bronnen");

function response(body) {
  const bytes = new TextEncoder().encode(body);
  return {
    ok: true,
    status: 200,
    text: async () => body,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

function atom(ecli, title, summary) {
  return "<feed><entry><id>urn:" + ecli + "</id><title>" + title + "</title><summary>" +
    summary + "</summary><updated>2026-12-20T10:00:00Z</updated></entry></feed>";
}

test("eerste run bewaart een startpunt en pakt geen oudere bronitems op", async () => {
  const nu = new Date("2026-12-26T12:00:00.000Z");
  const oudeEcli = "ECLI:NL:RBNHO:2026:9999";
  const oudDocumentId = "99999999-1234-1234-1234-123456789abc";
  const fetchFn = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/uitspraken/zoeken")) {
      return response(atom(oudeEcli, "Oud besluit Alkmaar", "Een oudere uitspraak over Alkmaar."));
    }
    if (u.pathname.endsWith("/Document")) {
      return response(JSON.stringify({ value: [{
        Id: oudDocumentId,
        Soort: "Brief regering",
        Titel: "Oude brief over Alkmaar",
        Datum: "2026-12-20T00:00:00Z",
        ApiGewijzigdOp: "2026-12-20T12:00:00Z",
        ContentType: "application/pdf",
      }] }));
    }
    throw new Error("Oude brondata had niet opgehaald mogen worden: " + url);
  };

  const uit = await bronnen.verzamelOfficieleBronnen({
    nu,
    gemeenten: [{ id: "alkmaar", naam: "Alkmaar", plaatsen: [] }],
    staat: {},
    recht: { items: [] },
    fetchFn,
  });

  assert.equal(uit.staat.startVanaf, nu.toISOString());
  assert.equal(bronnen.initialiseerStaat(uit.staat, new Date("2026-12-27T12:00:00.000Z")).startVanaf, nu.toISOString());
  assert.equal(uit.recht.items.length, 0);
  assert.equal(uit.nieuwsrecords.length, 0);
  assert.equal(uit.statistiek.rechtspraakNieuw, 0);
  assert.equal(uit.statistiek.tweedeKamerNieuw, 0);
  assert.ok(bronnen.valtNaStart("2026-12-26T12:00:00.000Z", uit.staat.startVanaf));
  assert.equal(bronnen.valtNaStart("2026-12-26T11:59:59.999Z", uit.staat.startVanaf), false);
});

test("een oude uitspraak die na het startpunt opnieuw in de index verschijnt wordt niet als nieuw getoond", async () => {
  const start = "2026-12-26T12:00:00.000Z";
  const nu = new Date("2026-12-26T13:00:00.000Z");
  const ecli = "ECLI:NL:RBNHO:2024:9876";
  const feed = atom(ecli, "Oud vonnis Alkmaar", "Een oudere zaak over Alkmaar.")
    .replace("2026-12-20T10:00:00Z", "2026-12-26T12:30:00Z");
  const fetchFn = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/uitspraken/zoeken")) {
      return response((u.searchParams.get("creator") || "").endsWith("Rechtbank_Noord-Holland") ? feed : "<feed></feed>");
    }
    if (u.pathname.endsWith("/uitspraken/content")) {
      return response([
        "<uitspraak>",
        "<dcterms:title>Oud vonnis Alkmaar</dcterms:title>",
        "<dcterms:creator>Rechtbank Noord-Holland</dcterms:creator>",
        "<dcterms:dateAvailable>2026-12-20</dcterms:dateAvailable>",
        "<dcterms:issued>2026-12-18</dcterms:issued>",
        "<dcterms:abstract>Een oudere zaak over Alkmaar.</dcterms:abstract>",
        "</uitspraak>",
      ].join(""));
    }
    if (u.pathname.endsWith("/Document")) return response(JSON.stringify({ value: [] }));
    throw new Error("Onverwachte test-URL: " + url);
  };

  const uit = await bronnen.verzamelOfficieleBronnen({
    nu,
    gemeenten: [{ id: "alkmaar", naam: "Alkmaar", plaatsen: [] }],
    staat: { startVanaf: start },
    recht: { items: [] },
    fetchFn,
  });

  assert.equal(uit.recht.items.length, 0);
  assert.equal(uit.statistiek.rechtspraakVerwerkt, 1);
});

test("Rechtspraak-index leest ECLI, titel, samenvatting en wijzigingsdatum", () => {
  const xml = atom(
    "ECLI:NL:RBNHO:2026:1234",
    "ECLI:NL:RBNHO:2026:1234, Rechtbank Noord-Holland",
    "Uitspraak over een omgevingsvergunning in Zaandam."
  );
  const items = bronnen.parseIndexFeed(xml, "Rechtbank Noord-Holland");
  assert.equal(items.length, 1);
  assert.equal(items[0].ecli, "ECLI:NL:RBNHO:2026:1234");
  assert.equal(items[0].instantie, "Rechtbank Noord-Holland");
  assert.match(items[0].samenvatting, /Zaandam/);
  assert.equal(items[0].gewijzigdOp, "2026-12-20T10:00:00.000Z");
});

test("Rechtspraak-document vult metadata aan en herkent de Raad van State", () => {
  const xml = [
    "<uitspraak>",
    "<dcterms:title>Bestemmingsplan Purmerend</dcterms:title>",
    "<dcterms:creator>Raad van State</dcterms:creator>",
    "<dcterms:abstract>Het beroep gaat over woningbouw in Purmerend.</dcterms:abstract>",
    "<dcterms:issued>2026-12-18</dcterms:issued>",
    "<inhoud>De Afdeling bestuursrechtspraak bespreekt het bestemmingsplan.</inhoud>",
    "</uitspraak>",
  ].join("");
  const uitspraak = bronnen.parseUitspraak(xml, {
    ecli: "ECLI:NL:RVS:2026:1234",
    gewijzigdOp: "2026-12-28T12:00:00.000Z",
  });
  assert.equal(uitspraak.titel, "Bestemmingsplan Purmerend");
  assert.equal(uitspraak.instantie, "Raad van State");
  assert.equal(uitspraak.datumUitspraak, "2026-12-18T00:00:00.000Z");
  assert.equal(uitspraak.datumPublicatie, null, "een API-wijzigingsdatum is geen publicatiedatum");
  assert.equal(bronnen.isRaadVanState(uitspraak), true);
  assert.match(uitspraak.tekst, /Purmerend/);
});


test("Rechtspraak-nieuwsvenster accepteert uitsluitend vandaag en gisteren in Amsterdam", () => {
  const nu = new Date("2026-12-28T12:00:00.000Z");
  assert.equal(bronnen.binnenRechtspraakNieuwsvenster("2026-12-28T00:00:00.000Z", nu), true);
  assert.equal(bronnen.binnenRechtspraakNieuwsvenster("2026-12-27T12:00:00.000Z", nu), true);
  assert.equal(bronnen.binnenRechtspraakNieuwsvenster("2026-12-26T21:59:59.000Z", nu), false);
  assert.equal(bronnen.binnenRechtspraakNieuwsvenster("2026-12-29T00:00:00.000Z", nu), false);
  assert.equal(bronnen.binnenRechtspraakNieuwsvenster(null, nu), false);
});

test("provinciale plaatsfilter gebruikt de gemeentenconfiguratie en vermijdt misleidende treffers", () => {
  const gevonden = bronnen.vindProvinciePlaatsen("De uitspraak gaat over Zaanstad en Alkmaar.");
  assert.deepEqual(gevonden, ["Alkmaar", "Zaanstad"]);
  assert.equal(bronnen.vindProvinciePlaatsen("Een bericht over Zaanstreek-Waterland.").includes("Waterland"), false);
  assert.equal(bronnen.vindProvinciePlaatsen("Een zaak in Bergen op Zoom.").includes("Bergen"), false);
  assert.equal(bronnen.vindProvinciePlaatsen("De gemeente Huizen neemt een besluit.").includes("Huizen"), true);
  assert.equal(bronnen.vindProvinciePlaatsen("De huizen aan de straat zijn oud.").includes("Huizen"), false);
  assert.ok(bronnen.vindProvinciePlaatsen("Een procedure in Hoorn.").includes("Hoorn"));
});

test("gemeentefilter koppelt bekende kernen aan het juiste ANHP-id", () => {
  const gemeenten = [
    { id: "zaanstad", naam: "Zaanstad", plaatsen: ["Zaandam", "Westzaan", "Wormerveer"] },
    { id: "purmerend", naam: "Purmerend", plaatsen: ["Beemster"] },
  ];
  assert.deepEqual(bronnen.vindANHPGemeenten("Het project ligt in Zaandam en Westzaan.", gemeenten), ["zaanstad"]);
  assert.deepEqual(bronnen.vindANHPGemeenten("De raad bespreekt woningbouw in Beemster.", gemeenten), ["purmerend"]);
});

test("Tweede Kamer-query gebruikt OData v5 en alleen de afgesproken documentsoorten", () => {
  assert.deepEqual(bronnen.KAMER_SOORTEN, [
    "Brief regering",
    "Aanbiedingsbrief",
    "Schriftelijke vragen",
    "Antwoord schriftelijke vragen",
    "Antwoord schriftelijke vragen (nader)",
    "Brief derden (organisatie)",
    "Brief derden (particulieren)",
  ]);
  const url = new URL(bronnen.bouwKamerQuery("2026-12-01T00:00:00", 50, 100));
  const filter = url.searchParams.get("$filter");
  assert.match(url.pathname, /\/OData\/v5\/Document$/);
  assert.ok(filter.includes("Kamer eq 'Tweede Kamer'"));
  assert.ok(filter.includes("Brief regering"));
  assert.ok(filter.includes("Schriftelijke vragen"));
  assert.ok(filter.includes("Brief derden (organisatie)"));
  assert.equal(url.searchParams.get("$top"), "50");
  assert.equal(url.searchParams.get("$skip"), "100");
  assert.ok(url.searchParams.get("$select").includes("Nummer"));
  assert.equal(url.searchParams.get("$expand"), "HuidigeDocumentVersie($expand=DocumentPublicatie)");
});

test("Tweede Kamer-document leest v5-veld Nummer en documentmetadata", () => {
  const doc = bronnen.parseKamerDocument({
    Id: "1234-5678",
    Soort: "Brief derden (organisatie)",
    Titel: "Brief van de gemeente Zaanstad",
    Onderwerp: "Woningbouw",
    Datum: "2026-12-19T00:00:00Z",
    Nummer: "2026D12345",
    ApiGewijzigdOp: "2026-12-20T12:00:00Z",
    ContentType: "application/pdf",
    HuidigeDocumentVersie: {
      DocumentPublicatie: [
        { Id: "odt-id", DocumentType: "Odt", ContentType: "application/vnd.oasis.opendocument.text" },
        { Id: "html-id", DocumentType: "Html", ContentType: "text/html" },
        { Id: "pdf-id", DocumentType: "Pdf", ContentType: "application/pdf" },
      ],
    },
  });
  assert.equal(doc.id, "1234-5678");
  assert.equal(doc.soort, "Brief derden (organisatie)");
  assert.equal(doc.titel, "Brief van de gemeente Zaanstad");
  assert.equal(doc.documentNummer, "2026D12345");
  assert.equal(doc.datum, "2026-12-19T00:00:00.000Z");
  assert.equal(doc.gewijzigdOp, "2026-12-20T12:00:00.000Z");
  assert.deepEqual(doc.publicaties.map((p) => p.documentType), ["Pdf", "Html"]);
  assert.equal(doc.publicaties[0].id, "pdf-id");
});


test("Tweede Kamer slaat oude stukken over bij een recente API-wijziging en houdt nieuwe stukken van dezelfde dag", async () => {
  const start = "2026-12-26T12:00:00.000Z";
  const nu = new Date("2026-12-26T13:00:00.000Z");
  const oudId = "11111111-1234-1234-1234-123456789abc";
  const nieuwId = "22222222-1234-1234-1234-123456789abc";
  const opgehaald = [];
  const fetchFn = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/uitspraken/zoeken")) return response("<feed></feed>");
    if (u.pathname.endsWith("/Document")) {
      return response(JSON.stringify({ value: [
        {
          Id: oudId,
          Soort: "Brief derden (organisatie)",
          Titel: "Oude brief over Zaanstad",
          Datum: "2026-12-20T00:00:00Z",
          ApiGewijzigdOp: "2026-12-26T12:30:00Z",
          ContentType: "text/html",
        },
        {
          Id: nieuwId,
          Soort: "Brief derden (organisatie)",
          Titel: "Nieuwe brief over Zaandam",
          Datum: "2026-12-26T00:00:00Z",
          ApiGewijzigdOp: "2026-12-26T12:45:00Z",
          ContentType: "text/html",
        },
      ] }));
    }
    if (u.pathname.includes("/Document/")) {
      const id = decodeURIComponent(u.pathname.split("/").at(-2));
      opgehaald.push(id);
      if (id === oudId) throw new Error("Oud document had niet opgehaald mogen worden");
      return response("<html><body>Deze nieuwe brief gaat over Zaandam.</body></html>");
    }
    throw new Error("Onverwachte test-URL: " + url);
  };

  const uit = await bronnen.verzamelOfficieleBronnen({
    nu,
    gemeenten: [{ id: "zaanstad", naam: "Zaanstad", plaatsen: ["Zaandam"] }],
    staat: { startVanaf: start },
    recht: { items: [] },
    fetchFn,
  });

  assert.deepEqual(opgehaald, [nieuwId]);
  assert.equal(uit.nieuwsrecords.length, 1);
  assert.equal(uit.nieuwsrecords[0].kop, "Nieuwe brief over Zaandam");
  assert.equal(uit.statistiek.tweedeKamerNieuw, 1);
  assert.equal(uit.statistiek.tweedeKamerVerwerkt, 1);
  assert.equal(uit.statistiek.tweedeKamerRelevant, 1);
  assert.equal(uit.statistiek.tweedeKamerOudGenegeerd, 1);
  assert.equal(uit.staat.kamerVerwerkt[oudId], "2026-12-26T12:30:00.000Z");
});


test("Tweede Kamer gebruikt de gekozen DocumentPublicatie-resource en kan HTML uitlezen", async () => {
  const pubId = "33333333-1234-1234-1234-123456789abc";
  const docId = "44444444-1234-1234-1234-123456789abc";
  const urls = [];
  const fetchFn = async (url) => {
    const u = new URL(url);
    urls.push(u.toString());
    if (u.pathname.endsWith("/uitspraken/zoeken")) return response("<feed></feed>");
    if (u.pathname.endsWith("/Document")) {
      return response(JSON.stringify({ value: [{
        Id: docId,
        Soort: "Brief derden (organisatie)",
        Titel: "Ingekomen brief over Zaandam",
        Onderwerp: "Woningbouw",
        Datum: "2026-12-19T00:00:00Z",
        ApiGewijzigdOp: "2026-12-20T12:00:00Z",
        ContentType: "application/octet-stream",
        Kamer: "Tweede Kamer",
        Verwijderd: false,
        HuidigeDocumentVersie: {
          DocumentPublicatie: [{
            Id: pubId,
            DocumentType: "Html",
            ContentType: "text/html",
            FileName: "brief.html",
            Url: "",
            Verwijderd: false,
          }],
        },
      }] }));
    }
    if (u.pathname === "/OData/v5/DocumentPublicatie/" + pubId + "/resource") {
      return response("<html><body>Deze ingekomen brief gaat over Zaandam en woningbouw.</body></html>");
    }
    if (u.pathname === "/OData/v5/Document/" + docId + "/resource") {
      throw new Error("Kale Document-resource had niet nodig mogen zijn");
    }
    throw new Error("Onverwachte test-URL: " + url);
  };

  const uit = await bronnen.verzamelOfficieleBronnen({
    nu: new Date("2026-12-26T12:00:00.000Z"),
    gemeenten: [{ id: "zaanstad", naam: "Zaanstad", plaatsen: ["Zaandam"] }],
    staat: { startVanaf: "2026-12-01T00:00:00.000Z" },
    recht: { items: [] },
    fetchFn,
  });

  assert.equal(uit.nieuwsrecords.length, 1);
  assert.equal(uit.nieuwsrecords[0].bronId, "tweede-kamer");
  assert.ok(urls.some((url) => url.endsWith("/DocumentPublicatie/" + pubId + "/resource")));
  assert.ok(!urls.some((url) => url.endsWith("/Document/" + docId + "/resource")));
});


test("een vandaag gewijzigde oude uitspraak wordt niet als nieuws gepubliceerd", async () => {
  const ecli = "ECLI:NL:RBNHO:2026:7777";
  const feed = atom(ecli, "Vergunning Zaandam", "Een omgevingsvergunning in Zaandam.")
    .replace("2026-12-20T10:00:00Z", "2026-12-28T10:00:00Z");
  const fetchFn = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/uitspraken/zoeken")) {
      return response((u.searchParams.get("creator") || "").endsWith("Rechtbank_Noord-Holland") ? feed : "<feed></feed>");
    }
    if (u.pathname.endsWith("/uitspraken/content")) {
      return response([
        "<uitspraak>",
        "<dcterms:title>Vergunning Zaandam</dcterms:title>",
        "<dcterms:creator>Rechtbank Noord-Holland</dcterms:creator>",
        "<dcterms:issued>2026-12-24</dcterms:issued>",
        "<dcterms:abstract>Een omgevingsvergunning in Zaandam.</dcterms:abstract>",
        "<uitspraaktekst>De vergunning in Zaandam is op 24 december behandeld.</uitspraaktekst>",
        "</uitspraak>",
      ].join(""));
    }
    if (u.pathname.endsWith("/Document")) return response(JSON.stringify({ value: [] }));
    throw new Error("Onverwachte test-URL: " + url);
  };

  const uit = await bronnen.verzamelOfficieleBronnen({
    nu: new Date("2026-12-28T12:00:00.000Z"),
    gemeenten: [{ id: "zaanstad", naam: "Zaanstad", plaatsen: ["Zaandam"] }],
    staat: { startVanaf: "2026-12-01T00:00:00.000Z" },
    recht: { items: [] },
    fetchFn,
  });

  assert.equal(uit.recht.items.length, 1, "de uitspraak mag wel in het aparte tabblad Recht staan");
  assert.equal(uit.uitspraakNieuwsberichten.length, 0, "een uitspraak van 24 december mag op 28 december geen nieuw nieuws zijn");
  assert.equal(uit.statistiek.rechtspraakNieuwsBuitenVenster, 1);
  assert.equal(uit.staat.rechtspraakNieuwsVerwerkt[ecli], "2026-12-28T10:00:00.000Z");
});

test("officiële Rechtspraak-API levert lokale RBNH- en RvS-uitspraken aan de nieuwsverwerking; andere RBNH-zaken blijven alleen in Recht", async () => {
  const ecliRvs = "ECLI:NL:RVS:2026:4321";
  const ecliRbnhoLokaal = "ECLI:NL:RBNHO:2026:1234";
  const ecliRbnhoNietLokaal = "ECLI:NL:RBNHO:2026:1235";
  const docId = "12345678-1234-1234-1234-123456789abc";
  const maakFeed = (...items) => "<feed>" + items.map((x) => x.replace("<feed>", "").replace("</feed>", "")).join("") + "</feed>";
  const fetchFn = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/uitspraken/zoeken")) {
      const creator = u.searchParams.get("creator") || "";
      if (creator.endsWith("Raad_van_State")) {
        return response(atom(ecliRvs, "Bestemmingsplan Zaandam", "Woningbouw in Zaandam."));
      }
      if (creator.endsWith("Rechtbank_Noord-Holland")) {
        return response(maakFeed(
          atom(ecliRbnhoLokaal, "Vergunning Zaandam", "Een omgevingsvergunning in Zaandam."),
          atom(ecliRbnhoNietLokaal, "Vergunning Heemskerk", "Een omgevingsvergunning in Heemskerk.")
        ));
      }
      return response("<feed></feed>");
    }
    if (u.pathname.endsWith("/uitspraken/content")) {
      const ecli = u.searchParams.get("id");
      if (ecli === ecliRvs) {
        return response("<uitspraak><dcterms:title>Bestemmingsplan Zaandam</dcterms:title><dcterms:creator>Raad van State</dcterms:creator><dcterms:abstract>Woningbouw in Zaandam.</dcterms:abstract><dcterms:issued>2026-12-26</dcterms:issued><uitspraaktekst>De volledige uitspraaktekst over de woningen in Zaandam.</uitspraaktekst></uitspraak>");
      }
      if (ecli === ecliRbnhoLokaal) {
        return response("<uitspraak><dcterms:title>Vergunning Zaandam</dcterms:title><dcterms:creator>Rechtbank Noord-Holland</dcterms:creator><dcterms:abstract>Een omgevingsvergunning in Zaandam.</dcterms:abstract><dcterms:issued>2026-12-26</dcterms:issued><uitspraaktekst>De volledige uitspraaktekst over de vergunning in Zaandam.</uitspraaktekst></uitspraak>");
      }
      return response("<uitspraak><dcterms:title>Vergunning Heemskerk</dcterms:title><dcterms:creator>Rechtbank Noord-Holland</dcterms:creator><dcterms:abstract>Omgevingsvergunning in Heemskerk.</dcterms:abstract><dcterms:issued>2026-12-26</dcterms:issued><uitspraaktekst>De volledige uitspraaktekst over de vergunning in Heemskerk.</uitspraaktekst></uitspraak>");
    }
    if (u.pathname.endsWith("/Document")) {
      return response(JSON.stringify({ value: [{
        Id: docId,
        Soort: "Brief derden (organisatie)",
        Titel: "Brief over Zaandam",
        Onderwerp: "Woningbouw",
        Datum: "2026-12-19T00:00:00Z",
        Nummer: "2026D12345",
        ApiGewijzigdOp: "2026-12-20T12:00:00Z",
        ContentType: "application/pdf",
        Kamer: "Tweede Kamer",
        Verwijderd: false,
      }] }));
    }
    if (u.pathname.includes("/Document/")) {
      return response("<html><body>Deze brief gaat over woningbouw in Zaandam.</body></html>");
    }
    throw new Error("Onverwachte test-URL: " + url);
  };

  const uit = await bronnen.verzamelOfficieleBronnen({
    nu: new Date("2026-12-26T12:00:00.000Z"),
    gemeenten: [{ id: "zaanstad", naam: "Zaanstad", plaatsen: ["Zaandam"] }],
    staat: {
      startVanaf: "2026-12-01T00:00:00.000Z",
      // Deze drie uitspraken waren al in het tabblad Recht verwerkt vóór de nieuwe nieuwsroute.
      rechtspraakVerwerkt: {
        [ecliRvs]: "2026-12-20T10:00:00.000Z",
        [ecliRbnhoLokaal]: "2026-12-20T10:00:00.000Z",
        [ecliRbnhoNietLokaal]: "2026-12-20T10:00:00.000Z",
      },
    },
    recht: { items: [] },
    fetchFn,
  });

  assert.equal(uit.recht.items.length, 3);
  assert.ok(uit.recht.items.some((x) => x.ecli === ecliRvs));
  assert.ok(uit.recht.items.some((x) => x.ecli === ecliRbnhoLokaal));
  assert.ok(uit.recht.items.some((x) => x.ecli === ecliRbnhoNietLokaal));
  assert.deepEqual(uit.uitspraakNieuwsberichten.map((x) => x.bronId).sort(), ["raad-van-state", "rechtspraak-noord-holland"]);
  assert.ok(uit.uitspraakNieuwsberichten.every((x) => x.geenAi === true && x.vasteRubriek === "REC"));
  assert.ok(uit.uitspraakNieuwsberichten.every((x) => x.samenvatting.includes("De volledige uitspraaktekst")));
  assert.ok(uit.uitspraakNieuwsberichten.every((x) => x.gemeenten.includes("zaanstad") && x.ecli));
  assert.ok(!uit.uitspraakNieuwsberichten.some((x) => x.ecli === ecliRbnhoNietLokaal));
  assert.deepEqual(uit.nieuwsrecords.map((x) => x.bronId), ["tweede-kamer"]);
  assert.equal(uit.statistiek.raadVanStateNieuws, 1);
  assert.equal(uit.statistiek.rechtbankNoordHollandNieuws, 1);
  assert.equal(uit.staat.rechtspraakNieuwsVerwerkt[ecliRvs], "2026-12-20T10:00:00.000Z");
  assert.equal(uit.staat.rechtspraakNieuwsVerwerkt[ecliRbnhoLokaal], "2026-12-20T10:00:00.000Z");
  assert.equal(uit.staat.rechtspraakNieuwsVerwerkt[ecliRbnhoNietLokaal], "2026-12-20T10:00:00.000Z");
  assert.ok(uit.nieuwsrecords.some((x) => x.bronId === "tweede-kamer" && x.gemeenten.includes("zaanstad")));
});

test("indexmetingen blijven per nieuwsprofiel gescheiden, ook zonder nieuws of bij een mislukte index", async () => {
  const vast = { nu: new Date("2026-12-26T12:00:00Z"), staat: { startVanaf:"2026-12-01T00:00:00Z" } };
  let inhoud = "<html><title>Controle</title></html>";
  const fetchFn = async url => {
    const u = new URL(url);
    if (u.pathname.endsWith("/Document")) return response('{"value":[]}');
    if (u.pathname.endsWith("/uitspraken/zoeken")) {
      return response(u.searchParams.get("creator").endsWith("Raad_van_State") ? inhoud : "<feed></feed>");
    }
    return {ok:false,status:503};
  };
  for (const xml of [inhoud, "<feed><entry><id>onbekend</id></entry></feed>"]) {
    inhoud = xml;
    const uit = await bronnen.verzamelOfficieleBronnen({...vast,fetchFn});
    assert.equal(uit.lijsten["rechtspraak-noord-holland"].rijen,0);
    assert.ok(uit.lijsten["raad-van-state"].fout);
    assert.equal(uit.lijsten["raad-van-state"].rijen,undefined);
    assert.equal(uit.statistiek.rechtspraakFouten.length,1);
  }
  inhoud = atom("ECLI:NL:RVS:2026:1234","Uitspraak","Over een vergunning");
  const uit = await bronnen.verzamelOfficieleBronnen({...vast,fetchFn});
  assert.deepEqual(uit.lijsten["raad-van-state"],{rijen:1,detailFouten:1});
  assert.equal(uit.lijsten["rechtspraak-noord-holland"].detailFouten,0);
});

test("een onleesbare rij in de index laat de andere uitspraken en hun nieuwsroute intact", async () => {
  const ids = ["ECLI:NL:RVS:2026:3333", "ECLI:NL:RVS:2026:4444"];
  const xml = atom(ids[0], "Woningbouw Zaandam", "Uitspraak over woningen").replace("</feed>",
    "<entry><title>Onbekende rij</title></entry>" + atom(ids[1], "Vergunning Zaandam", "Uitspraak over vergunning").slice(6));
  const opgehaald = [];
  const fetchFn = async url => {
    const u = new URL(url);
    if (u.pathname.endsWith("/Document")) return response('{"value":[]}');
    if (u.pathname.endsWith("/uitspraken/zoeken")) {
      return response(u.searchParams.get("creator").endsWith("Raad_van_State") ? xml : "<feed></feed>");
    }
    if (u.pathname.endsWith("/uitspraken/content")) {
      opgehaald.push(u.searchParams.get("id"));
      return response("<uitspraak><dcterms:title>Vergunning Zaandam</dcterms:title><dcterms:creator>Raad van State</dcterms:creator><dcterms:issued>2026-12-26</dcterms:issued><uitspraaktekst>Een vergunning in Zaandam voor nieuwe woningen.</uitspraaktekst></uitspraak>");
    }
    throw new Error("Onverwachte aanvraag");
  };
  const uit = await bronnen.verzamelOfficieleBronnen({
    nu: new Date("2026-12-26T12:00:00Z"), staat: { startVanaf:"2026-12-01T00:00:00Z" },
    gemeenten: [{ id:"zaanstad", naam:"Zaanstad", plaatsen:["Zaandam"] }], fetchFn,
  });
  assert.deepEqual(opgehaald.sort(), ids);
  assert.deepEqual(uit.uitspraakNieuwsberichten.map(b => b.ecli).sort(), ids);
  assert.deepEqual(uit.lijsten["raad-van-state"], { rijen:2, zonderNummer:1, detailFouten:0 });
  assert.equal(uit.statistiek.rechtspraakFouten.length, 1);
  assert.match(uit.statistiek.rechtspraakFouten[0], /zonder herkenbaar nummer/);
});

test("een gedeeltelijke index blijft geel bij gelijktijdige detailuitval", () => {
  const { beoordeelBron } = require("../bronstatus/beoordeel");
  const oordeel = beoordeelBron({ bron:{}, tellers:{
    laatsteScrape:"2026-12-26", diagnostiek:{ apiZonderNummer:1, apiDetailFouten:2 }
  }});
  assert.equal(oordeel.status, "letop");
  assert.equal(oordeel.reden.categorie, "api-index");
  assert.match(oordeel.reden.tekst, /index bevat 1.*2 detailcontroles/);
});
