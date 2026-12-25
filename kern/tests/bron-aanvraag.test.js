// Publieke bronaanvraag: Worker-validatie, Turnstile, GitHub-issue en aansluiting op de bestaande parser.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const WORKER_PAD = path.join(__dirname, "..", "..", "relay", "cloudflare-worker.js");
const WORKFLOW_PAD = path.join(__dirname, "..", "..", ".github", "workflows", "bron-toevoegen.yml");
const FRONTEND_PAD = path.join(__dirname, "..", "..", "bron-popup.js");
const CONFIG_PAD = path.join(__dirname, "..", "..", "config", "bron-aanvraag.json");

const SITE_ORIGIN = "https://alexhetzelfde.github.io";
const env = {
  SITE_ORIGIN,
  TURNSTILE_SITE_KEY: "turnstile-site-test",
  TURNSTILE_SECRET_KEY: "turnstile-secret-test",
  GITHUB_TOKEN: "github-token-test",
  GITHUB_REPOSITORY: "AlexHetzelfde/ANHP",
};

function maakWorker(opties = {}) {
  const bron = fs.readFileSync(WORKER_PAD, "utf8");
  const verzoeken = [];
  const nepFetch = async (url, init = {}) => {
    verzoeken.push({ url: String(url), init });
    if (String(url).includes("challenges.cloudflare.com/turnstile/v0/siteverify")) {
      return new Response(JSON.stringify({
        success: opties.turnstileGoed !== false,
        "error-codes": opties.turnstileErrorCodes || [],
        hostname: opties.turnstileHost || "alexhetzelfde.github.io",
        action: opties.turnstileAction || "bronaanvraag",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (String(url).includes("api.github.com/repos/AlexHetzelfde/ANHP/labels")) {
      return new Response(JSON.stringify({ name: "test-label" }), { status: opties.labelStatus || 201 });
    }
    if (String(url).endsWith("/issues")) {
      return new Response(JSON.stringify({
        number: 42,
        html_url: "https://github.com/AlexHetzelfde/ANHP/issues/42",
      }), { status: 201, headers: { "Content-Type": "application/json" } });
    }
    return new Response("Onverwacht testverzoek", { status: 500 });
  };

  const context = {
    Response,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    fetch: nepFetch,
  };
  vm.runInNewContext(
    bron.replace("export default {", "globalThis.worker = {"),
    context,
    { filename: WORKER_PAD }
  );
  return { worker: context.worker, verzoeken };
}

function aanvraag(rows, overrides = {}) {
  return Object.assign({
    rows,
    turnstileToken: "turnstile-response-test",
    website: "",
  }, overrides);
}

function verzoek(body, origin = SITE_ORIGIN) {
  return new Request("https://worker.example/bron-aanvraag", {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

const goedeRij = {
  url: "https://www.purmerend.nl/nieuws",
  municipalities: ["purmerend"],
  category: "WON",
  source: "officieel",
  type: "nieuws",
  example: "",
  name: "Gemeente Purmerend",
  id: "purmerend-nieuws",
  options: [],
};

test("Worker: de openbare configuratieroute geeft alleen de sitekey terug aan de juiste website", async () => {
  const { worker, verzoeken } = maakWorker();
  const response = await worker.fetch(new Request("https://worker.example/bron-config", {
    headers: { Origin: SITE_ORIGIN },
  }), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { siteKey: "turnstile-site-test" });
  assert.equal(verzoeken.length, 0);
});

test("Worker: verkeerde Origin wordt geweigerd vóór GitHub of Turnstile wordt aangeroepen", async () => {
  const { worker, verzoeken } = maakWorker();
  const response = await worker.fetch(verzoek(aanvraag([goedeRij]), "https://anderedomein.example"), env);
  assert.equal(response.status, 403);
  assert.equal(verzoeken.length, 0);
});

test("Worker: ongeldige of interne urls worden geweigerd voordat er een issue wordt gemaakt", async () => {
  for (const url of ["javascript:alert(1)", "http://127.0.0.1/admin", "http://192.168.1.1/"]) {
    const { worker, verzoeken } = maakWorker();
    const response = await worker.fetch(verzoek(aanvraag([{ ...goedeRij, url }])), env);
    assert.equal(response.status, 400, url);
    assert.equal(verzoeken.length, 0, url);
  }
});

test("Worker: een openbare aanvraag kan kwaliteitscontrole of vervanging niet uitschakelen", async () => {
  for (const optie of ["twijfel", "vervang"]) {
    const { worker, verzoeken } = maakWorker();
    const response = await worker.fetch(verzoek(aanvraag([{ ...goedeRij, options: [optie] }])), env);
    assert.equal(response.status, 400, optie);
    assert.equal(verzoeken.filter((r) => r.url.endsWith("/issues")).length, 0, optie);
  }
});

test("Worker: een geldige aanvraag maakt een issue met wachtlabel, zonder de bron direct toe te voegen", async () => {
  const { worker, verzoeken } = maakWorker();
  const response = await worker.fetch(verzoek(aanvraag([goedeRij])), env);
  assert.equal(response.status, 201);
  const resultaat = await response.json();
  assert.equal(resultaat.ok, true);
  assert.equal(resultaat.number, 42);
  assert.equal(resultaat.url, "https://github.com/AlexHetzelfde/ANHP/issues/42");

  const labelCalls = verzoeken.filter((r) => r.url.endsWith("/labels"));
  assert.equal(labelCalls.length, 4, "de vier moderatielabels zijn aangemaakt of gecontroleerd");
  const issueCall = verzoeken.find((r) => r.url.endsWith("/issues"));
  assert.ok(issueCall, "GitHub issue aangemaakt");
  const payload = JSON.parse(issueCall.init.body);
  assert.match(payload.title, /^Bronaanvraag:/);
  assert.deepEqual(payload.labels, ["bronaanvraag-wacht-op-beoordeling"]);

  const parser = require("../gereedschap/bron-formulier");
  const gemeenten = require("../basis/gemeenten");
  const rubrieken = require("../basis/rubrieken");
  const ingevuld = parser.leesIssue(payload.body, { menu: gemeenten.gemeentenMenu() });
  assert.deepEqual(ingevuld.fouten, []);
  const invoer = require("../gereedschap/bronnen-invoer").leesRegels(ingevuld.tekst, {
    menu: gemeenten.gemeentenMenu(),
    rubriekCodes: rubrieken.RUBRIEKEN.map((r) => r.code),
  });
  assert.deepEqual(invoer.fouten, []);
  assert.equal(invoer.regels.length, 1);
  assert.equal(invoer.regels[0].url, goedeRij.url);
  assert.equal(invoer.regels[0].id, goedeRij.id);
  assert.equal(invoer.regels[0].rubriek, "WON");
  assert.equal(invoer.regels[0].herkomst, "officieel");
  assert.equal(invoer.regels[0].soort, "nieuws");
});

test("Worker: zonder geldige Turnstile-token komt er geen GitHub-issue", async () => {
  const { worker, verzoeken } = maakWorker({ turnstileGoed: false });
  const response = await worker.fetch(verzoek(aanvraag([goedeRij])), env);
  assert.equal(response.status, 403);
  assert.equal(verzoeken.filter((r) => r.url.endsWith("/issues")).length, 0);
});

test("Worker: hostname en action van de Turnstile-token moeten exact kloppen", async () => {
  for (const [opties, code] of [
    [{ turnstileHost: "anderedomein.example" }, "hostname"],
    [{ turnstileAction: "ander-formulier" }, "action"],
  ]) {
    const { worker, verzoeken } = maakWorker(opties);
    const response = await worker.fetch(verzoek(aanvraag([goedeRij])), env);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, code);
    assert.equal(verzoeken.filter((r) => r.url.endsWith("/issues")).length, 0);
  }
});

test("Worker: een ongeldige Turnstile Secret Key krijgt een gerichte foutmelding", async () => {
  const { worker, verzoeken } = maakWorker({
    turnstileGoed: false,
    turnstileErrorCodes: ["invalid-input-secret"],
  });
  const response = await worker.fetch(verzoek(aanvraag([goedeRij])), env);
  const resultaat = await response.json();
  assert.equal(response.status, 503);
  assert.equal(resultaat.code, "secret-ongeldig");
  assert.match(resultaat.error, /TURNSTILE_SECRET_KEY/);
  assert.equal(verzoeken.filter((r) => r.url.endsWith("/issues")).length, 0);
});

test("Worker: verlopen of eerder gebruikt Turnstile-token krijgt een gerichte foutmelding", async () => {
  const { worker, verzoeken } = maakWorker({
    turnstileGoed: false,
    turnstileErrorCodes: ["timeout-or-duplicate"],
  });
  const response = await worker.fetch(verzoek(aanvraag([goedeRij])), env);
  const resultaat = await response.json();
  assert.equal(response.status, 403);
  assert.equal(resultaat.code, "token-verlopen-of-hergebruikt");
  assert.match(resultaat.error, /direct daarna/);
  assert.equal(verzoeken.filter((r) => r.url.endsWith("/issues")).length, 0);
});

test("Worker: een body groter dan 64 KiB wordt geweigerd voordat GitHub wordt aangeroepen", async () => {
  const { worker, verzoeken } = maakWorker();
  const groteBody = JSON.stringify(aanvraag([{
    ...goedeRij,
    name: "x".repeat(70 * 1024),
  }]));
  const response = await worker.fetch(new Request("https://worker.example/bron-aanvraag", {
    method: "POST",
    headers: {
      Origin: SITE_ORIGIN,
      "Content-Type": "application/json",
    },
    body: groteBody,
  }), env);
  assert.equal(response.status, 413);
  assert.equal(verzoeken.length, 0);
});

test("Worker: honeypot wordt stil afgehandeld zonder een GitHub-issue te maken", async () => {
  const { worker, verzoeken } = maakWorker();
  const response = await worker.fetch(verzoek(aanvraag([goedeRij], { website: "bot-filled-this" })), env);
  assert.equal(response.status, 202);
  assert.equal(verzoeken.length, 0);
});

test("Worker: een al bestaand moderatielabel is geen fout", async () => {
  const { worker, verzoeken } = maakWorker({ labelStatus: 422 });
  const response = await worker.fetch(verzoek(aanvraag([goedeRij])), env);
  assert.equal(response.status, 201);
  assert.equal(verzoeken.filter((r) => r.url.endsWith("/issues")).length, 1);
});

test("workflow: publieke aanvragen worden pas na een label van de repo-eigenaar verwerkt of afgewezen", () => {
  const workflow = fs.readFileSync(WORKFLOW_PAD, "utf8");
  assert.match(workflow, /types: \[opened, labeled\]/);
  assert.match(workflow, /github\.event\.label\.name == 'bronaanvraag-goedgekeurd'/);
  assert.match(workflow, /github\.event\.label\.name == 'bronaanvraag-afgewezen'/);
  assert.equal((workflow.match(/github\.event\.sender\.login == github\.repository_owner/g) || []).length, 2);
  assert.match(workflow, /bronaanvraag-wacht-op-beoordeling/);
  assert.match(workflow, /bronaanvraag-in-behandeling/);
});

test("voorkant: indienen verloopt via de Worker en bevat geen GitHub-token of oude doorstuurknop", () => {
  const frontend = fs.readFileSync(FRONTEND_PAD, "utf8");
  assert.match(frontend, /tekst: "Indienen"/);
  assert.match(frontend, /\/bron-aanvraag/);
  assert.match(frontend, /turnstileToken/);
  assert.doesNotMatch(frontend, /Verder naar GitHub/);
  assert.doesNotMatch(frontend, /GITHUB_TOKEN|ghp_[A-Za-z0-9]/);
});

test("voorkant: een lege endpoint wordt niet behandeld als de website zelf", () => {
  const frontend = fs.readFileSync(FRONTEND_PAD, "utf8");
  assert.match(frontend, /const endpoint = String\(aanvraag\.endpoint \|\| ""\)\.trim\(\);/);
  assert.match(frontend, /if \(endpoint\) \{/);
  assert.match(frontend, /adres\.protocol === "https:"/);
});

test("configuratie: de publieke Worker-endpoint staat apart en bevat geen geheim", () => {
  const config = JSON.parse(fs.readFileSync(CONFIG_PAD, "utf8"));
  assert.match(config.endpoint, /^https:\/\/(?:[a-z0-9-]+\.)+workers\.dev$/);
  assert.equal(Object.keys(config).length, 1);
});
