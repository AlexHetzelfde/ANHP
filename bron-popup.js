// bron-popup.js
//
// De knop "Bron toevoegen" bovenin de site en de popup die erbij hoort. Je voert een of meer urls in
// ("+ Nog een bron toevoegen" geeft een volgend veld), kiest per bron eventueel gemeente(n), onderwerp,
// herkomst en soort, en gaat dan door naar GitHub. Daar staat het formulier "Bron toevoegen" al
// ingevuld; één tik op "Submit new issue" start de workflow, die de bronnen een voor een toevoegt.
// De uitkomst komt als reactie onder dat issue.
//
// Waarom via GitHub en niet rechtstreeks? Deze site is statisch. Een workflow starten vanuit de
// pagina kan alleen met een geheim token, en dat mag niet in een openbare pagina staan. Het formulier
// op GitHub controleert wie je bent: alleen de eigenaar en medewerkers van de repo mogen bronnen laten
// toevoegen.
//
// De lijsten (gemeenten en onderwerpen) komen uit gemeenten.json en config/rubrieken.json,
// dezelfde bestanden waar het formulier op GitHub uit gemaakt wordt. Het formaat van de regels is
// hetzelfde als dat van kern/gereedschap/bronnen-invoer.js:
//   url | gemeenten | onderwerp | herkomst | soort | id | voorbeeldartikel | naam | opties
// Het voorbeeldartikel is één los artikel of kalenderitem van dezelfde site. ANHP leest daaruit af waar de tekst
// van een bericht staat, zodat bij een gewone pagina niet alleen de kop maar ook de tekst meekomt. De opties
// (kolom 9) staan in de regel omdat GitHub vinkjes niet vooraf kan invullen.
//
// Onderaan staat een link naar het formulier "Bron verwijderen" op GitHub (een bron weghalen gaat direct
// door na het versturen van het formulier; zie .github/workflows/bron-verwijderen.yml).

(function () {
  "use strict";

  // Waar staat de repo? Op GitHub Pages (<eigenaar>.github.io/<repo>/) lezen we dat uit het adres;
  // anders geldt deze vaste waarde.
  const STANDAARD_REPO = "AlexHetzelfde/ANHP";
  const FORMULIER = "bron-toevoegen.yml";
  const FORMULIER_VERWIJDEREN = "bron-verwijderen.yml";
  const MAX_BRONNEN = 10; // gelijk aan MAX_BRONNEN_PER_RUN in de workflow
  const MAX_URL_LENGTE = 7000; // GitHub weigert te lange adressen

  const HERKOMSTEN = [
    ["behouden", "Nog niet bepaald (kop en link)"],
    ["signaal", "Andere redactie (kop en link)"],
    ["officieel", "Officiële bron (AI mag samenvatten)"],
    ["organisatie", "Organisatie met eigen nieuws"],
  ];
  const SOORTEN = [
    ["auto", "Automatisch herkennen"],
    ["nieuws", "Nieuws"],
    ["agenda", "Agenda of kalender"],
    ["signalering", "Signalering (agenda en dossiers, niet in het nieuws)"],
  ];
  const OPTIES = [
    ["twijfel", "Ook een twijfelgeval toevoegen (alleen nadat ik de voorbeelden heb gezien)"],
    ["vervang", "Een bestaande bron met dezelfde url of hetzelfde id vervangen"],
    ["alles", "Alleen voor agendabronnen: jubileum- en debuutfilter overslaan"],
  ];

  let gemeenten = [];
  let rubrieken = [{ code: "ALG", naam: "Zonder tag" }];
  let lijstenGeladen = false;
  let lijstenFout = false;
  let teller = 0;
  let knop;
  let modal;

  function repoSlug() {
    const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
    const repo = location.pathname.split("/").filter(Boolean)[0];
    return m && repo ? `${m[1]}/${repo}` : STANDAARD_REPO;
  }

  async function laad(pad) {
    const antwoord = await fetch(pad, { cache: "no-cache" });
    if (!antwoord.ok) throw new Error(`${pad}: HTTP ${antwoord.status}`);
    return antwoord.json();
  }

  async function laadLijsten() {
    if (lijstenGeladen) return;
    try {
      const [menu, rub] = await Promise.all([laad("gemeenten.json"), laad("config/rubrieken.json")]);
      gemeenten = (menu.gemeenten || []).map((g) => ({ id: g.id, naam: g.naam }));
      if (Array.isArray(rub.rubrieken) && rub.rubrieken.length) rubrieken = rub.rubrieken.map((r) => ({ code: r.code, naam: r.naam }));
      lijstenFout = false;
    } catch (fout) {
      console.warn("Bron toevoegen: de lijsten konden niet geladen worden.", fout);
      lijstenFout = true;
    }
    lijstenGeladen = true;
  }

  function maak(tag, eigenschappen = {}, ...kinderen) {
    const el = document.createElement(tag);
    for (const [sleutel, waarde] of Object.entries(eigenschappen)) {
      if (sleutel === "class") el.className = waarde;
      else if (sleutel === "tekst") el.textContent = waarde;
      else if (sleutel.startsWith("data-") || sleutel.startsWith("aria-") || ["for", "type", "id", "name", "value", "placeholder", "title", "inputmode", "autocomplete", "role", "tabindex"].includes(sleutel)) el.setAttribute(sleutel, waarde);
      else el[sleutel] = waarde;
    }
    for (const kind of kinderen) if (kind) el.append(kind);
    return el;
  }

  const PLUS = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>';
  const KRUIS = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';

  function maakSelect(id, opties, leeg) {
    const select = maak("select", { id, class: "bron-select" });
    if (leeg) select.append(maak("option", { value: "", tekst: leeg }));
    for (const [waarde, tekst] of opties) select.append(maak("option", { value: waarde, tekst }));
    return select;
  }

  function veld(label, invoer, hulp) {
    return maak("div", { class: "bron-veld" }, maak("label", { for: invoer.id, class: "bron-label", tekst: label }), invoer, hulp ? maak("small", { class: "bron-hulp", tekst: hulp }) : null);
  }

  // Een rij voor een bron. Een nieuwe rij begint met de keuzes van de vorige: meestal zijn die gelijk.
  function voegRijToe(vorige) {
    const n = ++teller;
    const rij = maak("fieldset", { class: "bron-rij", "data-rij": String(n) });
    const url = maak("input", { type: "url", id: `bron-url-${n}`, class: "bron-url", inputmode: "url", autocomplete: "off", placeholder: "https://www.voorbeeld.nl/nieuws" });
    const weg = maak("button", { type: "button", class: "bron-weg", "aria-label": "Deze bron verwijderen", innerHTML: KRUIS });
    weg.addEventListener("click", () => {
      rij.remove();
      zetNummers();
    });
    const kop = maak("div", { class: "bron-urlrij" }, veld("Url", url), weg);

    const chips = maak("div", { class: "bron-chips", role: "group", "aria-label": "Gemeente(n)" });
    const chip = (waarde, tekst, klasse) => {
      const invoer = maak("input", { type: "checkbox", value: waarde });
      invoer.addEventListener("change", () => {
        if (!invoer.checked) return;
        // "Hele regio" sluit losse gemeenten uit, en andersom.
        for (const andere of chips.querySelectorAll("input")) {
          if (andere !== invoer && (waarde === "*" || andere.value === "*")) andere.checked = false;
        }
      });
      return maak("label", { class: `bron-chip ${klasse || ""}` }, invoer, maak("span", { tekst }));
    };
    if (gemeenten.length) {
      chips.append(chip("*", "Hele regio", "bron-chip-alle"));
      for (const g of gemeenten) chips.append(chip(g.id, g.naam));
    }

    const onderwerp = maakSelect(`bron-onderwerp-${n}`, [...rubrieken.map((r) => [r.code, r.naam]), ["behouden", "Behouden (alleen bij een bestaande bron)"]], "Kies een onderwerp…");
    const herkomst = maakSelect(`bron-herkomst-${n}`, HERKOMSTEN);
    const soort = maakSelect(`bron-soort-${n}`, SOORTEN);
    // Het voorbeeldartikel hoort bij één site, dus een nieuwe rij begint daar altijd leeg.
    const voorbeeld = maak("input", { type: "url", id: `bron-voorbeeld-${n}`, class: "bron-url bron-voorbeeld", inputmode: "url", autocomplete: "off", placeholder: "https://www.voorbeeld.nl/nieuws/een-artikel" });
    const naam = maak("input", { type: "text", id: `bron-naam-${n}`, class: "bron-url", autocomplete: "off", maxlength: "80", placeholder: "Gemeente Haarlem: nieuws" });
    const id = maak("input", { type: "text", id: `bron-id-${n}`, class: "bron-url", autocomplete: "off", placeholder: "haarlem-nieuws" });
    const extra = maak("div", { class: "bron-veld", role: "group", "aria-label": "Opties" }, maak("span", { class: "bron-label", tekst: "Opties" }));
    for (const [waarde, tekst] of OPTIES) extra.append(maak("label", { class: "bron-check" }, maak("input", { type: "checkbox", value: waarde }), maak("span", { tekst })));
    if (vorige) {
      onderwerp.value = vorige.onderwerp.value;
      herkomst.value = vorige.herkomst.value;
      soort.value = vorige.soort.value;
      for (const c of vorige.chips.querySelectorAll("input:checked")) {
        const zelfde = chips.querySelector(`input[value="${CSS.escape(c.value)}"]`);
        if (zelfde) zelfde.checked = true;
      }
    }
    const opties = maak(
      "details",
      { class: "bron-opties" },
      maak("summary", { tekst: "Gemeente, onderwerp en meer" }),
      maak("div", { class: "bron-veld" }, maak("span", { class: "bron-label", tekst: "Gemeente(n)" }), chips, maak("small", { class: "bron-hulp", tekst: lijstenFout ? "De gemeentenlijst kon niet geladen worden; ANHP stelt zelf een gemeente voor." : "Niets gekozen: ANHP stelt zelf een gemeente voor." })),
      veld("Naam van de bron", naam, "Zo staat de bron op de site. Leeg: een naam uit de url."),
      veld("Onderwerp", onderwerp, lijstenFout ? "De lijst met onderwerpen kon niet geladen worden." : "Verplicht: het onderwerp van de berichten."),
      veld("Herkomst", herkomst, "Bepaalt of de AI een korte tekst mag maken. Bij twijfel: alleen kop en link."),
      veld("Soort", soort),
      veld("Voorbeeldartikel (aanbevolen bij een gewone pagina)", voorbeeld, "Plak de url van één los artikel of kalenderitem van dezelfde site. Dan haalt ANHP ook de tekst van de berichten op, niet alleen de kop."),
      veld("Eigen id", id, "Letters, cijfers en streepjes. Leeg: gemaakt van de domeinnaam."),
      extra
    );
    // De eerste bron toont de opties meteen (het onderwerp is verplicht). Een volgende bron heeft de keuzes
    // van de vorige al overgenomen en blijft ingeklapt; bij een fout klapt hij vanzelf open.
    opties.open = !vorige;
    rij.append(maak("legend", { class: "bron-legend" }), kop, opties);
    rij._velden = { url, onderwerp, herkomst, soort, chips, voorbeeld, naam, id, extra };
    modal.querySelector(".bron-rijen").append(rij);
    zetNummers();
    return rij;
  }

  function rijen() {
    return [...modal.querySelectorAll(".bron-rij")];
  }

  function zetNummers() {
    rijen().forEach((rij, i) => {
      const nr = i + 1;
      rij.querySelector(".bron-legend").textContent = `Bron ${nr}`;
      rij.querySelector(".bron-weg").setAttribute("aria-label", `Bron ${nr} verwijderen`);
      rij.querySelector(".bron-weg").hidden = rijen().length === 1;
      rij.querySelector('label[for^="bron-url-"]').textContent = `Url van bron ${nr}`;
    });
    modal.querySelector(".bron-meer").disabled = rijen().length >= MAX_BRONNEN;
    modal.querySelector(".bron-meer").textContent = rijen().length >= MAX_BRONNEN ? `Maximaal ${MAX_BRONNEN} bronnen per keer` : "+ Nog een bron toevoegen";
  }

  function toonFout(tekst, invoer) {
    const plek = modal.querySelector(".bron-fout");
    plek.textContent = tekst || "";
    for (const el of modal.querySelectorAll("[aria-invalid]")) el.removeAttribute("aria-invalid");
    if (invoer) {
      invoer.setAttribute("aria-invalid", "true");
      const details = invoer.closest("details");
      if (details) details.open = true;
      invoer.focus();
    }
  }

  const geldigeUrl = (tekst) => {
    try {
      return ["http:", "https:"].includes(new URL(tekst).protocol);
    } catch {
      return false;
    }
  };

  // Een regel in het formaat van het formulier: url | gemeenten | onderwerp | herkomst | soort | id | voorbeeld | naam | opties
  function regelVan(rij) {
    const v = rij._velden;
    const gekozen = [...v.chips.querySelectorAll("input:checked")].map((c) => c.value);
    const delen = [v.url.value.trim(), gekozen.join(","), v.onderwerp.value, v.herkomst.value === "behouden" ? "" : v.herkomst.value, v.soort.value === "auto" ? "" : v.soort.value, v.id.value.trim(), v.voorbeeld.value.trim(), v.naam.value.replace(/\|/g, " ").trim(), [...v.extra.querySelectorAll("input:checked")].map((c) => c.value).join(",")];
    while (delen.length > 1 && delen[delen.length - 1] === "") delen.pop();
    return delen.join(" | ");
  }

  function bouwAdres(regels, urls) {
    const hosts = [...new Set(urls.map((u) => new URL(u).hostname.replace(/^www\./, "")))];
    const titel = `Bron toevoegen: ${hosts.join(", ")}`.slice(0, 80);
    const query = new URLSearchParams({ template: FORMULIER, title: titel, bronnen: regels.join("\n") });
    return `https://github.com/${repoSlug()}/issues/new?${query.toString()}`;
  }

  function verstuur() {
    const alle = rijen();
    const gezien = new Set();
    const urls = [];
    for (const rij of alle) {
      const v = rij._velden;
      const tekst = v.url.value.trim();
      if (!tekst) return toonFout(`Vul de url in van ${rij.querySelector(".bron-legend").textContent.toLowerCase()}, of verwijder die bron.`, v.url);
      if (!geldigeUrl(tekst)) return toonFout(`"${tekst.slice(0, 60)}" is geen geldige url. Een url begint met https://`, v.url);
      const sleutel = tekst.replace(/\/+$/, "").toLowerCase();
      if (gezien.has(sleutel)) return toonFout("Deze url staat er al een keer in.", v.url);
      gezien.add(sleutel);
      if (!v.onderwerp.value) return toonFout(`Kies een onderwerp voor ${rij.querySelector(".bron-legend").textContent.toLowerCase()}.`, v.onderwerp);
      const eigenId = v.id.value.trim();
      if (eigenId && !/^[a-z0-9][a-z0-9-]*$/i.test(eigenId)) return toonFout("Het id mag alleen letters, cijfers en streepjes bevatten.", v.id);
      const voorbeeld = v.voorbeeld.value.trim();
      if (voorbeeld) {
        if (!geldigeUrl(voorbeeld)) return toonFout(`Het voorbeeldartikel "${voorbeeld.slice(0, 60)}" is geen geldige url. Een url begint met https://`, v.voorbeeld);
        if (voorbeeld.replace(/\/+$/, "").toLowerCase() === sleutel) return toonFout("Het voorbeeldartikel moet een los artikel zijn, niet dezelfde pagina als de bron.", v.voorbeeld);
      }
      urls.push(tekst);
    }
    const adres = bouwAdres(alle.map(regelVan), urls);
    if (adres.length > MAX_URL_LENGTE) return toonFout("Dit zijn te veel gegevens voor één keer. Voeg minder bronnen tegelijk toe.");
    toonFout("");
    // Een gewone link in een nieuw tabblad: werkt ook op de telefoon, en je blijft op de site.
    const link = maak("a", { href: adres, target: "_blank", rel: "noopener noreferrer" });
    document.body.append(link);
    link.click();
    link.remove();
  }

  async function open() {
    await laadLijsten();
    modal.querySelector(".bron-rijen").replaceChildren();
    teller = 0;
    toonFout("");
    voegRijToe();
    modal.hidden = false;
    document.body.classList.add("bron-open");
    modal.querySelector(".bron-url").focus();
  }

  function sluit() {
    modal.hidden = true;
    document.body.classList.remove("bron-open");
    if (knop && knop.isConnected) knop.focus();
  }

  function bouwModal() {
    modal = maak("div", { id: "bron-modal", class: "modal bron-modal" });
    modal.hidden = true;
    const kaart = maak("div", { class: "bron-kaart", role: "dialog", "aria-modal": "true", "aria-labelledby": "bron-titel", tabindex: "-1" });
    const sluitKnop = maak("button", { type: "button", class: "modal-knop bron-sluit", "aria-label": "Sluiten", innerHTML: KRUIS });
    sluitKnop.addEventListener("click", sluit);
    const meer = maak("button", { type: "button", class: "knop bron-meer", tekst: "+ Nog een bron toevoegen" });
    meer.addEventListener("click", () => {
      const huidig = rijen();
      const nieuw = voegRijToe(huidig[huidig.length - 1] && huidig[huidig.length - 1]._velden);
      nieuw._velden.url.focus();
    });
    const verwijderen = maak("a", { class: "bron-ander-link", href: `https://github.com/${repoSlug()}/issues/new?template=${FORMULIER_VERWIJDEREN}`, target: "_blank", rel: "noopener noreferrer", tekst: "Een bron verwijderen?" });
    const verder = maak("button", { type: "button", class: "bron-verstuur", tekst: "Verder naar GitHub" });
    verder.addEventListener("click", verstuur);
    kaart.append(
      maak("div", { class: "bron-kop" }, maak("h2", { id: "bron-titel", tekst: "Bron toevoegen" }), sluitKnop),
      maak("p", { class: "bron-uitleg", tekst: "Voer de url van een nieuws- of agendapagina in. ANHP controleert eerst of de bron echt werkt voordat hij wordt toegevoegd." }),
      maak("div", { class: "bron-rijen" }),
      meer,
      maak("p", { class: "bron-fout", role: "alert" }),
      maak("div", { class: "bron-voet" }, maak("p", { class: "bron-stap", tekst: 'Je komt op GitHub terecht met alles al ingevuld. Tik daar op "Submit new issue". De uitkomst per bron komt als reactie onder het issue.' }), verder),
      maak("p", { class: "bron-ander" }, verwijderen)
    );
    modal.append(kaart);
    // Een melding verdwijnt zodra je iets aanpast.
    kaart.addEventListener("input", () => toonFout(""));
    kaart.addEventListener("change", () => toonFout(""));
    // Klikken naast de kaart sluit de popup.
    modal.addEventListener("mousedown", (e) => {
      if (e.target === modal) sluit();
    });
    document.addEventListener("keydown", (e) => {
      if (modal.hidden) return;
      if (e.key === "Escape") {
        e.preventDefault();
        sluit();
        return;
      }
      if (e.key !== "Tab") return;
      const focusbaar = [...kaart.querySelectorAll("a[href], button:not([disabled]):not([hidden]), input, select, summary")].filter((el) => el.offsetParent !== null);
      if (!focusbaar.length) return;
      const eerste = focusbaar[0];
      const laatste = focusbaar[focusbaar.length - 1];
      if (e.shiftKey && (document.activeElement === eerste || document.activeElement === kaart)) {
        e.preventDefault();
        laatste.focus();
      } else if (!e.shiftKey && document.activeElement === laatste) {
        e.preventDefault();
        eerste.focus();
      }
    });
    document.body.append(modal);
  }

  function start() {
    knop = maak("button", { type: "button", id: "bron-knop", class: "icoon-knop bron-knop", title: "Bron toevoegen", "aria-label": "Bron toevoegen", innerHTML: PLUS });
    knop.addEventListener("click", open);
    const info = document.getElementById("info-menu");
    const kop = document.querySelector(".navigation-top");
    if (info && info.parentNode) info.parentNode.insertBefore(knop, info);
    else if (kop) kop.append(knop);
    else document.body.append(knop);
    bouwModal();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
