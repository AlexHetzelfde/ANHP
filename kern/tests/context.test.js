// De contextlaag (basis/context.js): alles wat een run over zijn gemeente en regio weet komt uit de configuratie.
// En de borging dat er geen plaatsnaam meer in de code staat.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const KERN = path.join(__dirname, "..");
const context = require("../basis/context");
const gemeenten = require("../basis/gemeenten");

const alleNamen = () => gemeenten.gemeenteIds().map((id) => gemeenten.gemeente(id).naam);

// Draait code in een eigen proces voor een andere gemeente (modules lezen de gemeente bij het inladen).
function alsGemeente(id, code) {
  return execFileSync(process.execPath, ["-e", code], { cwd: KERN, encoding: "utf-8", env: { ...process.env, NHANP_GEMEENTE: id } });
}

// ---------------------------------------------------------------- de functies

test("opsomming: nul, een, twee en meer namen", () => {
  assert.equal(context.opsomming([]), "");
  assert.equal(context.opsomming(["A"]), "A");
  assert.equal(context.opsomming(["A", "B"]), "A en B");
  assert.equal(context.opsomming(["A", "B", "C"]), "A, B en C");
  assert.equal(context.opsomming(["A", "", null, "B"]), "A en B", "lege namen tellen niet");
});

test("woordenUit: kleine letters, alleen letters, en geen woorden korter dan vier tekens", () => {
  assert.deepEqual(context.woordenUit("Koog aan de Zaan"), ["koog", "zaan"]);
  assert.deepEqual(context.woordenUit("Santpoort-Noord"), ["santpoort", "noord"]);
  assert.deepEqual(context.woordenUit("IJmuiden"), ["ijmuiden"]);
  assert.deepEqual(context.woordenUit(""), []);
  assert.deepEqual(context.woordenUit(null), []);
});

test("regio, nieuwsdienst en redactie noemen alle 14 gemeenten en geen vaste regionaam", () => {
  for (const tekst of [context.regio(), context.nieuwsdienst(), context.redactie()]) {
    for (const naam of alleNamen()) assert.ok(tekst.includes(naam), `${naam} ontbreekt in: ${tekst}`);
    assert.ok(!/zaanstreek/i.test(tekst), tekst);
  }
  assert.equal(alleNamen().length, 14);
  assert.match(context.regio(), / en Zandvoort$/);
  assert.match(context.nieuwsdienst(), /^regionale nieuwsdienst voor Beverwijk, Bloemendaal,/);
  assert.match(context.redactie(), /^lokale nieuwsredactie voor .* \(Nederland\)$/);
});

test("gemeenteNaam: de gemeente van de run, of een opgegeven gemeente", () => {
  assert.equal(context.gemeenteNaam("velsen"), "Velsen");
  assert.equal(context.gemeenteNaam("edam-volendam"), "Edam-Volendam");
  assert.throws(() => context.gemeenteNaam("bestaat-niet"), /gemeente\.json ontbreekt/);
});

test("lokaleWoorden: de plaatsen van ALLE gemeenten, het herkenningswoord van meerwoordige namen, en de lokale media", () => {
  const w = context.lokaleWoorden();
  for (const verwacht of ["zaandam", "velsen", "ijmuiden", "bennebroek", "overveen", "spaarndam", "zandvoort", "bentveld", "heemskerk", "volendam", "oostknollendam"]) {
    assert.ok(w.has(verwacht), `${verwacht} hoort een plaatswoord te zijn`);
  }
  assert.ok(w.has("koog") && w.has("santpoort"), "het eerste woord van een meerwoordige naam");
  assert.ok(w.has("orkaan") && w.has("rodi"), "de lokale media (rol media)");
  assert.ok(w.has("zaankanters") && w.has("amsterdam"), "uit config/plaatsnamen.json");
  for (const gewoon of ["schans", "noord", "zuid", "nieuws", "aan", "zee"]) assert.ok(!w.has(gewoon), `${gewoon} is een gewoon woord en geen plaatswoord`);
  assert.ok([...w].every((x) => x.length >= 4 && x === x.toLowerCase()), "alles in kleine letters en minstens vier tekens");
});

test("lokaleWoorden: alles wat de oude, ingebakken lijsten aan plaatswoorden hadden zit er nog in", () => {
  const oud = "zaanstreek zaanstad zaandam zaanse zaankanters krommenie krommeniedijk wormerveer zaandijk koog assendelft westzaan oostzaan wormer jisp haaldersbroek purmerend waterland landsmeer edam volendam marken monnickendam ilpendam beemster oostknollendam westknollendam rooswijk hamming zaans orkaan amsterdam haarlem alkmaar helder utrecht almere hoofddorp zaan wormerland".split(" ");
  const w = context.lokaleWoorden();
  assert.deepEqual(oud.filter((x) => !w.has(x)), []);
});

test("plaatsnamen: de kernen van de gemeente, de langste eerst, zonder de gemeentenaam zelf", () => {
  const z = context.plaatsnamen("zaanstad");
  assert.ok(z.includes("Zaandam") && z.includes("Koog aan de Zaan"));
  assert.ok(!z.includes("Zaanstad"), '"gemeente Zaanstad" is geen plaats in Zaanstad');
  assert.deepEqual(z, [...z].sort((a, b) => b.length - a.length), "langste eerst");
  assert.deepEqual(context.plaatsnamen("velsen").sort(), ["Driehuis", "IJmuiden", "Santpoort-Noord", "Santpoort-Zuid", "Velsen-Noord", "Velsen-Zuid", "Velserbroek"]);
  assert.deepEqual(context.plaatsnamen("heemstede"), [], "een gemeente zonder kernen levert niets");
});

// ---------------------------------------------------------------- een run voor een andere gemeente

test("een run voor Velsen: naam, kernen, camera en prompts komen van Velsen, nergens Zaanstad", () => {
  const uit = JSON.parse(
    alsGemeente(
      "velsen",
      `
      const context = require("./basis/context");
      const camera = require("./verwerking/camera-reeks");
      const gemini = require("./ai/gemini");
      const prompt = gemini.bouwMeldingBatchPrompt([{ id: "a", modus: "volledig", titel: "Brug in IJmuiden open", tekst: "x".repeat(200), bronNaam: "Gemeente Velsen", gepubliceerdOp: "2026-12-01" }], "volledig", []);
      console.log(JSON.stringify({ naam: context.gemeenteNaam(), camera: camera.PLAATSEN, prompt, woorden: [...context.lokaleWoorden()].includes("velsen") }));
    `
    )
  );
  assert.equal(uit.naam, "Velsen");
  assert.ok(uit.camera.includes("IJmuiden") && !uit.camera.some((p) => /zaan/i.test(p)));
  assert.ok(uit.woorden);
  assert.ok(uit.prompt.includes("Beverwijk") && uit.prompt.includes("Zandvoort"), "de prompt noemt de hele regio");
  assert.ok(!/zaan/i.test(uit.prompt.replace(/Zaanstad|Wormerland|Oostzaan|Zandvoort/g, "")), "geen Zaanse woorden buiten de gemeentenamen zelf");
  assert.ok(!/Zaanstreek|Zaanse/.test(uit.prompt));
});

test("nh-anp.js weigert zonder gemeente en bij een onbekende gemeente, met de beschikbare gemeenten in de melding", () => {
  const draai = (env) => spawnSync(process.execPath, [path.join(KERN, "nh-anp.js")], { encoding: "utf-8", env: { ...process.env, NHANP_DATA_DIR: fs.mkdtempSync(path.join(require("os").tmpdir(), "run-")), ...env }, timeout: 30_000 });
  const zonder = draai({ NHANP_GEMEENTE: "" });
  assert.equal(zonder.status, 1);
  assert.match(zonder.stderr, /NHANP_GEMEENTE is niet ingesteld/);
  assert.match(zonder.stderr, /Beschikbaar: beverwijk, bloemendaal/);
  const onbekend = draai({ NHANP_GEMEENTE: "alkmaar" });
  assert.equal(onbekend.status, 1);
  assert.match(onbekend.stderr, /"alkmaar" is geen gemeente van NH-ANP/);
  assert.ok(!/at Object|node:internal/.test(onbekend.stderr), "een nette melding, geen stacktrace");
});

// ---------------------------------------------------------------- geen plaatsnaam in de code

test("geen plaatsnaam van een van de 14 gemeenten in de uitvoerbare code (commentaar telt niet)", () => {
  // Alles wat een gemeente of kern heet, plus Zaan: het woord waar de herindeling mee begon.
  const namen = new Set(["zaan"]);
  for (const id of gemeenten.gemeenteIds()) {
    const g = gemeenten.gemeente(id);
    for (const n of [g.naam, ...(g.kernen || [])]) for (const w of context.woordenUit(n)) namen.add(w);
  }
  for (const w of ["noord", "zuid", "aan", "schans", "wijk", "watergang", "broek"]) namen.delete(w); // gewone woorden, ook los gebruikt (wijkraad, watergang)
  const patroon = new RegExp(`(^|[^\\p{L}])(${[...namen].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "iu");

  // Bewust uitgezonderd, met de reden erbij.
  const uitzondering = [
    [/basis\/gemeenten\.js$/, /"zaanstad"/, "terugval voor tests en gereedschappen; een run eist NHANP_GEMEENTE"],
    [/verwerking\/tags\.js$/, /\[zaanse schans\]/, "een trefwoord voor de tag Cultuur; gebiedsspecifieke trefwoorden komen later in de configuratie"],
  ];
  const overslaan = [/\/node_modules\//, /\/tests\//, /gereedschap\/golden\//, /gereedschap\/migreer-/, /basis\/oude-namen\.js$/];

  const hits = [];
  const loop = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules") loop(p);
        continue;
      }
      if (!e.name.endsWith(".js") || overslaan.some((r) => r.test(p.split(path.sep).join("/")))) continue;
      fs.readFileSync(p, "utf-8").split("\n").forEach((regel, i) => {
        const code = regel.replace(/(^|\s)\/\/.*$/, "$1").replace(/^\s*(\/\*|\*).*$/, "");
        if (!patroon.test(code)) return;
        const rel = path.relative(KERN, p).split(path.sep).join("/");
        if (uitzondering.some(([bestand, tekst]) => bestand.test(rel) && tekst.test(code))) return;
        hits.push(`${rel}:${i + 1}: ${code.trim().slice(0, 110)}`);
      });
    }
  };
  loop(KERN);
  assert.deepEqual(hits, [], `plaatsnamen horen in de configuratie, niet in de code:\n${hits.join("\n")}`);
});
