// Alleen de indeling en bediening voor smalle schermen. De brondatasets,
// zoekopdrachten, volgorde en alle berichtacties blijven van script.js.
"use strict";
globalThis.anhpMobiel = (() => {
  const id = naam => document.getElementById(naam);
  const maat = matchMedia(id("mobiel-stijl").media);
  const menu = id("mobiel-menu");
  const locatie = id("gemeentekiezer");
  const zoeken = id("mobiel-zoek");
  const weeklijst = id("agenda-week");
  const dagenbalk = id("weekdagen");
  const posities = new Map();
  const plekken = new Map();
  let gemeente;
  let gekozenDag;
  let laatstBijgewerkt = "";
  let achterstand = false;

  function sluitMenus() {
    menu.open = locatie.open = false;
  }

  // Verplaats de echte knoppen, inclusief hun bestaande events en formuliervelden.
  // Een commentaar op de oude plek zorgt dat ook de desktopvolgorde intact blijft.
  function bediening() {
    for (const naam of ["kolommenkiezer", "bron-knop", "laatste-update", "info-menu"]) {
      const knop = id(naam);
      if (!knop) continue;
      if (maat.matches && !plekken.has(knop)) {
        const plek = document.createComment(naam);
        plekken.set(knop, plek);
        knop.replaceWith(plek);
        id("mobiel-opties").append(knop);
      } else if (!maat.matches && plekken.has(knop)) {
        plekken.get(knop).replaceWith(knop);
        plekken.delete(knop);
      }
    }
    document.querySelector(".tabs").setAttribute("aria-orientation", maat.matches ? "horizontal" : "vertical");
  }

  function tab() {
    if (!maat.matches) return;
    sluitMenus();
    zoeken.hidden = state.actieveTab !== "nieuwsdienst";
    if (!zoeken.hidden) toonKolom();
    if (state.actieveTab === "agenda" && !weeklijst.scrollTop) naarDag(gekozenDag || vandaagDag());
  }

  function zoekknop() {
    if (!maat.matches) return;
    const origineel = document.querySelector('.wire-kolom.actief [data-actie="zoek-toggle"]');
    zoeken.disabled = !origineel;
    zoeken.setAttribute("aria-expanded", origineel?.getAttribute("aria-expanded") || "false");
    zoeken.setAttribute("aria-label", origineel?.getAttribute("aria-label") || "Zoeken");
  }

  function dagkop(dag) {
    const naam = dag ? dagLabel(dag) : "Datum onbekend";
    const datum = dag ? dagMetWeekdag(dag) : "";
    const jaar = dag && dag.slice(0, 4) !== vandaagDag().slice(0, 4) ? " " + dag.slice(0, 4) : "";
    return `<div class="nieuws-dag"><strong>${escapeHtml(naam + (datum && naam !== datum ? " · " + datum : "") + jaar)}</strong>
      <button type="button" class="bijgewerkt${achterstand ? " achter" : ""}" aria-label="Status van de nieuwsdienst">${escapeHtml(laatstBijgewerkt)}</button></div>`;
  }

  function status(stempel, verouderd) {
    achterstand = verouderd;
    laatstBijgewerkt = (verouderd ? "⚠ Achterstand" : "Bijgewerkt") + (stempel ? " " + tijdVan(stempel) : "");
    if (!maat.matches) return;
    document.querySelectorAll(".bijgewerkt").forEach(k => {
      k.textContent = laatstBijgewerkt;
      k.classList.toggle("achter", verouderd);
    });
    menu.classList.toggle("achter", verouderd);
  }

  function bovenregel(r, { tijd, prio, geel, isNieuw }) {
    return `<div class="nieuws-regel">
      <strong>${escapeHtml(tijd)}${r.tijdGeschat ? "*" : ""}</strong>
      <span class="nieuws-bron">${escapeHtml(r.bronNaam || "")}</span>
      ${isNieuw ? '<span class="nieuw-stip">Nieuw</span>' : ""}
      ${geel ? '<span class="aangenomen">Aangenomen</span>' : ""}
      <span class="nieuws-prio" aria-label="Prioriteit ${prio}">P${prio}</span></div>`;
  }

  // Bewaar het eerste zichtbare bericht en de afstand tot de bovenrand.
  // Na een nieuwe run kunnen er boven dat bericht regels zijn bijgekomen.
  function bewaarPosities() {
    if (!maat.matches || gemeente !== state.gemeente) return;
    for (const kolom of document.querySelectorAll(".wire-kolom")) {
      const lijst = kolom.querySelector(".wire-lijst");
      if (!lijst?.clientHeight) continue;
      const boven = lijst.getBoundingClientRect().top;
      const anker = lijst.scrollTop > 0 && [...lijst.querySelectorAll(".wire-item")].find(k => k.getBoundingClientRect().bottom > boven);
      posities.set(kolom.dataset.kolom, {
        top: lijst.scrollTop, sleutel: anker?.dataset?.groep, afstand: anker ? anker.getBoundingClientRect().top - boven : 0
      });
    }
  }

  function wisPosities() {
    posities.clear();
    gemeente = undefined;
  }

  // De uitleg die op desktop bij aanwijzen verschijnt, kan op een
  // aanraakscherm worden opengeklapt. Laat links en actieknoppen intact.
  function uitleg(vak) {
    if (!maat.matches || !vak) return;
    for (const label of vak.querySelectorAll('span.chip[title]:not([title=""])')) {
      const details = document.createElement("details");
      const kop = document.createElement("summary");
      const tekst = document.createElement("p");
      details.className = "label-uitleg";
      kop.className = label.className;
      kop.textContent = label.textContent;
      tekst.textContent = label.title;
      details.append(kop, tekst);
      label.replaceWith(details);
    }
  }

  function toonKolom() {
    if (!maat.matches) return;
    const code = state.mobileKolom;
    const balk = id("kolom-tabs");
    const wissel = [...balk.children].find(k => k.dataset.kolom === code);
    if (!wissel) {
      zoekknop();
      return;
    }
    const oud = document.querySelector(".wire-kolom.actief");
    if (oud && oud.dataset.kolom !== code) bewaarPosities();
    gemeente = state.gemeente;
    for (const k of balk.children) {
      k.classList.toggle("actief", k === wissel);
      k.setAttribute("aria-pressed", String(k === wissel));
      if (k.dataset.kolom === "ALL") k.textContent = "Totaal";
    }
    for (const k of id("wire-kolommen").children) k.classList.toggle("actief", k.dataset.kolom === code);
    if (balk.clientWidth) {
      const links = wissel.getBoundingClientRect().left - balk.getBoundingClientRect().left;
      if (links < 0 || links + wissel.offsetWidth > balk.clientWidth) balk.scrollLeft += links - (balk.clientWidth - wissel.offsetWidth) / 2;
    }
    zoekknop();
    const lijst = document.querySelector(".wire-kolom.actief .wire-lijst");
    uitleg(lijst);
    const pos = posities.get(code);
    if (!lijst?.clientHeight || !pos) return;
    const anker = pos.sleutel && [...lijst.children].find(k => k.dataset.groep === pos.sleutel);
    lijst.scrollTop = anker ? lijst.scrollTop + anker.getBoundingClientRect().top - lijst.getBoundingClientRect().top - pos.afstand : pos.top;
    posities.delete(code);
  }

  function veegRubriek() {
    let begin;
    const vlak = id("wire-kolommen");
    vlak.addEventListener("touchstart", e => {
      const vinger = e.touches[0];
      begin = e.touches.length === 1 && maat.matches && vinger.clientX > 24 && vinger.clientX < innerWidth - 24 &&
        !e.target.closest("input,details,.wire-chips") ? vinger : null;
    }, { passive: true });
    vlak.addEventListener("touchcancel", () => { begin = null; });
    vlak.addEventListener("touchend", e => {
      if (!begin) return;
      const dx = e.changedTouches[0].clientX - begin.clientX;
      const dy = e.changedTouches[0].clientY - begin.clientY;
      begin = null;
      if (Math.abs(dx) < Math.max(55, 1.8 * Math.abs(dy)) || window.getSelection()?.toString()) return;
      const knop = id("kolom-tabs").querySelector(".actief");
      (dx > 0 ? knop?.previousElementSibling : knop?.nextElementSibling)?.click();
    }, { passive: true });
  }

  function teller(index, aantal) {
    if (index < 0) return;
    const positie = document.createElement("span");
    positie.className = "alleen-mobiel artikel-positie";
    positie.textContent = (index + 1) + " van " + aantal;
    document.querySelector("#modal-zij .modal-acties").append(positie);
  }

  function artikel() {
    if (!maat.matches) return;
    document.querySelector("#bericht-modal .article").scrollTop = 0;
  }

  function agendaPositie() {
    if (!maat.matches) return;
    return { eerste: weeklijst.firstElementChild?.dataset.dag, top: weeklijst.scrollTop, dag: gekozenDag };
  }

  function markeerDag(dag) {
    gekozenDag = dag;
    for (const knop of dagenbalk.children) {
      if (knop.dataset.dag === dag) knop.setAttribute("aria-current", "date");
      else knop.removeAttribute("aria-current");
    }
  }

  function naarDag(dag) {
    if (!maat.matches || !weeklijst.clientHeight) return;
    const doel = [...weeklijst.children].find(k => k.dataset.dag === dag);
    if (!doel) return;
    weeklijst.scrollTop += doel.getBoundingClientRect().top - weeklijst.getBoundingClientRect().top;
    markeerDag(dag);
  }

  function week(dagen, perDag, positie) {
    if (!maat.matches) return;
    const vandaag = vandaagDag();
    dagenbalk.innerHTML = dagen.map((dag, i) => {
      const aantal = perDag[i].length;
      const naam = dagMetWeekdag(dag);
      const kop = weeklijst.children[i].querySelector(".agenda-dag-kop");
      kop.textContent = (dag === vandaag ? "Vandaag, " : "") + naam;
      const info = document.createElement("span");
      info.textContent = aantal === 1 ? "1 afspraak" : aantal + " afspraken";
      kop.append(info);
      return `<button type="button" data-dag="${dag}" aria-label="${naam}, ${info.textContent}">
        ${naam.slice(0, 2)}<span>${Number(dag.slice(-2))}</span></button>`;
    }).join("");
    uitleg(weeklijst);
    if (dagen.length && positie?.eerste === dagen[0]) {
      weeklijst.scrollTop = positie.top;
      markeerDag(positie.dag);
      volgDag();
    } else {
      weeklijst.scrollTop = 0;
      const dag = dagen.includes(vandaag) ? vandaag : dagen[0];
      markeerDag(dag);
      naarDag(dag);
    }
  }

  function volgDag() {
    if (!maat.matches || !weeklijst.clientHeight) return;
    const grens = weeklijst.getBoundingClientRect().top + 2;
    const eerste = [...weeklijst.children].find(k => k.getBoundingClientRect().bottom > grens);
    if (eerste && eerste.dataset.dag !== gekozenDag) markeerDag(eerste.dataset.dag);
  }

  function openBronnen(vak) {
    if (maat.matches) return new Set([...vak.querySelectorAll("details[data-bron][open]")].map(d => d.dataset.bron));
  }

  function bronnen(vak, s, open, stempel) {
    if (!maat.matches) return;
    if (stempel) {
      const tijd = document.createElement("small");
      tijd.textContent = "Bijgewerkt " + formatteerDatum(stempel);
      vak.querySelector("h2").append(tijd);
    }
    const balk = vak.querySelector(".bronstatus-samenvatting");
    balk.innerHTML = ["stuk", "letOp", "gezond"].map((k, i) =>
      `<span><strong>${Number(s[k]) || 0}</strong>${["Stuk","Let op","Gezond"][i]}</span>`).join("");
    const toelichting = vak.querySelector(".uitleg");
    const info = document.createElement("details");
    info.innerHTML = "<summary>Over deze controle</summary>";
    toelichting.replaceWith(info);
    info.append(toelichting);
    info.open = open.has("uitleg");
    info.dataset.bron = "uitleg";
    const gezond = vak.querySelector(".bronstatus-gezond");
    if (gezond) {
      gezond.dataset.bron = "gezond";
      gezond.open = open.has("gezond");
    }
    for (const kaart of vak.querySelectorAll(".bronstatus-kaart")) {
      const details = document.createElement("details");
      const kop = document.createElement("summary");
      const code = kaart.querySelector(".bronstatus-id");
      details.dataset.bron = "bron:" + code.textContent;
      details.open = open.has(details.dataset.bron);
      kop.append(kaart.querySelector(".bronstatus-kop"), kaart.querySelector(".bronstatus-reden"));
      details.append(kop, code, ...kaart.children);
      kaart.append(details);
    }
  }

  function start() {
    // Wacht op de bestaande knop Bron toevoegen uit het defer-script.
    document.addEventListener("DOMContentLoaded", bediening);
    zoeken.innerHTML = ZOEK_SVG;
    zoeken.addEventListener("click", () => {
      sluitMenus();
      document.querySelector('.wire-kolom.actief [data-actie="zoek-toggle"]')?.click();
    });
    id("tab-nieuwsdienst").addEventListener("click", () => {
      if (maat.matches && state.actieveTab === "nieuwsdienst") {
        document.querySelector(".wire-kolom.actief .wire-lijst")?.scrollTo(0, 0);
      }
    });
    document.addEventListener("click", e => {
      if (!maat.matches) return;
      if (!menu.contains(e.target) || e.target.closest("#bron-knop")) menu.open = false;
      if (e.target.closest(".bijgewerkt")) {
        menu.open = true;
        id("laatste-update").scrollIntoView({ block: "nearest" });
      }
    });
    document.addEventListener("keydown", e => {
      if (!maat.matches || e.key !== "Escape") return;
      const open = menu.open ? menu : locatie.open ? locatie : null;
      sluitMenus();
      open?.querySelector("summary").focus();
    });
    dagenbalk.addEventListener("click", e => {
      const knop = e.target.closest("[data-dag]");
      if (knop) naarDag(knop.dataset.dag);
    });
    weeklijst.addEventListener("scroll", volgDag, { passive: true });
    veegRubriek();
    maat.addEventListener("change", () => {
      sluitMenus();
      bediening();
      wisPosities();
      if (id("wire-kolommen").querySelector(".wire-kolom")) renderWire();
      if (weeklijst.querySelector(".agenda-dag")) renderAgenda();
      renderBronstatus();
      renderStatusregel();
      tab();
    });
  }

  return { get actief() { return maat.matches; }, start, tab, zoekknop, status, dagkop, bovenregel,
    bewaarPosities, wisPosities, uitleg, toonKolom, teller, artikel, agendaPositie, week, naarDag, openBronnen, bronnen };
})();
