# Relay voor sites die GitHub weigeren (optioneel)

Sommige sites geven de servers van GitHub een 403 of 429, ook al is de pagina openbaar. "Bron toevoegen" probeert
dan eerst zelf een andere route (dezelfde pagina met browser-koppen). Helpt dat niet, en heb je deze relay
ingesteld, dan haalt NH-ANP de pagina als laatste redmiddel via een Cloudflare Worker op.

**Let op:** dit is geen garantie. Sites met actieve bot-bescherming kunnen verkeer van Cloudflare Workers ook
weren. In het logboek van "Bron toevoegen" staat per bron welke route werkte of niet. De relay is bedoeld voor het
lezen van openbaar nieuws in laag volume (één verzoek per uur per bron), niet voor meer.

Zonder de relay gebeurt er niets anders dan voorheen: de twee instellingen hieronder zijn leeg en de relay wordt
overgeslagen.

## 1. De Worker maken (eenmalig, ongeveer 5 minuten)

1. Maak een gratis account op cloudflare.com en ga naar **Workers & Pages → Create → Create Worker**.
2. Geef hem een naam (bijvoorbeeld `nhanp-relay`) en klik **Deploy**.
3. Klik op **Edit code**, haal alles weg en plak de inhoud van `relay/cloudflare-worker.js`. Klik **Deploy**.
4. Ga naar **Settings → Variables and Secrets** en voeg toe:
   - `RELAY_TOKEN` als **Secret**: een lange willekeurige tekst (zeker 32 tekens). Bewaar hem even.
   - `TOEGESTANE_HOSTEN` als gewone **Text** (optioneel): bijvoorbeeld `zaanstreek.sp.nl,cda.nl`. Leeg betekent
     alle sites. Een lijst is veiliger.
5. Noteer de url van de Worker (iets als `https://nhanp-relay.jouwnaam.workers.dev`).

## 2. GitHub instellen

Ga in de repo naar **Settings → Secrets and variables → Actions → New repository secret** en maak twee secrets:

| Naam | Waarde |
|---|---|
| `NHANP_RELAY_URL` | de url van de Worker |
| `NHANP_RELAY_TOKEN` | dezelfde tekst als `RELAY_TOKEN` in Cloudflare |

De workflows geven deze twee waarden al door aan de scripts. Ontbreekt een van beide, dan blijft de relay uit.

## 3. Uitzetten

- Haal de twee secrets weg (of laat ze leeg), of
- zet in een workflow `NHANP_ROUTES: uit` om alle alternatieve routes, ook die met browser-koppen, uit te zetten.

## Wat NH-ANP ermee doet

- Het gewone verzoek mislukt met een weigering (401, 403 of 429).
- Dan volgt hetzelfde verzoek met browser-koppen. Lukt dat, dan wordt `ophaalroute: "browser-headers"` in het
  bronbestand gezet.
- Lukt dat niet, dan volgt de relay. Lukt dat wel, dan wordt `ophaalroute: "relay"` vastgelegd en gaat de run voortaan
  meteen via de relay.
- Mislukt alles, dan wordt de bron `onbevestigd` toegevoegd, met in het logboek wat voor soort blokkade het was.


---

## Openbare bronaanvragen vanaf de website

De knop **Bron toevoegen** op de voorkant kan openbare bezoekers een aanvraag laten indienen, zonder dat ze een GitHub-account nodig hebben. De aanvraag komt als GitHub-issue binnen met het label \`bronaanvraag-wacht-op-beoordeling\`. Er wordt op dat moment nog niets aan de bronbestanden gewijzigd.

De repo-eigenaar beoordeelt het issue met één label:

- \`bronaanvraag-goedgekeurd\`: start de bestaande ontdekking en broncontrole. Alleen als de controle slaagt, wordt de bron opgeslagen en gecommit.
- \`bronaanvraag-afgewezen\`: de aanvraag wordt van commentaar voorzien en gesloten. Er worden geen bronbestanden gewijzigd.

De workflow controleert dat de persoon die het goedkeurings- of afwijzingslabel toevoegt exact de eigenaar van de repository is. Een gewone bezoeker kan dus geen aanvraag uitvoeren door zelf tekst of een issue-label te manipuleren.

### 1. De Cloudflare Worker bijwerken

Gebruik dezelfde Worker als de optionele relay hierboven. Vervang de Worker-code door de inhoud van \`relay/cloudflare-worker.js\` uit deze repository en klik **Deploy**. De bestaande relay-route blijft werken; de twee nieuwe routes zijn:

- \`GET /bron-config\`: geeft de publieke Turnstile-sitekey terug.
- \`POST /bron-aanvraag\`: controleert de beveiligingsuitkomst en maakt een GitHub-issue.

### 2. Turnstile aanmaken

Maak in Cloudflare bij **Turnstile** een widget voor het domein van de website. Gebruik de Managed-widget. Je krijgt een **Site key** en een **Secret key**.

### 3. Worker Variables and Secrets instellen

Ga bij de Worker naar **Settings → Variables and Secrets** en voeg toe:

| Naam | Type | Waarde |
|---|---|---|
| \`SITE_ORIGIN\` | Text | De exacte website-origin, bijvoorbeeld \`https://alexhetzelfde.github.io\` (geen pad en geen slash aan het einde) |
| \`GITHUB_REPOSITORY\` | Text | \`AlexHetzelfde/ANHP\` |
| \`GITHUB_TOKEN\` | Secret | Fine-grained Personal Access Token, alleen voor deze repo, met **Issues: Read and write** |
| \`TURNSTILE_SITE_KEY\` | Text | Site key uit stap 2 |
| \`TURNSTILE_SECRET_KEY\` | Secret | Secret key uit stap 2 |

Het GitHub-token heeft geen Contents- of Actions-rechten nodig. Het wordt alleen gebruikt om de moderatielabels en het aanvraagissue te maken. Zet dit token nooit in \`bron-popup.js\`, \`index.html\` of een ander publiek bestand.

De bestaande relay-instellingen \`RELAY_TOKEN\` en \`TOEGESTANE_HOSTEN\` blijven ongewijzigd als je ook de ophaalrelay gebruikt.

### 4. De publieke Worker-url in de site zetten

Open \`config/bron-aanvraag.json\` en zet bij \`endpoint\` de volledige Worker-url, bijvoorbeeld:

\`\`\`json
{
  "endpoint": "https://nhanp-relay.jouwnaam.workers.dev"
}
\`\`\`

Dit is een openbare url, geen geheim. De Worker accepteert aanvragen alleen vanaf de exacte \`SITE_ORIGIN\`. De Turnstile-controle en servervalidatie worden aan de Worker-kant uitgevoerd.

### 5. GitHub Actions controleren

De workflow gebruikt de bestaande repository-instellingen en de bestaande \`GEMINI_API_KEY\` voor bronontdekking. Controleer in GitHub:

- **Settings → Actions → General → Workflow permissions**: kies **Read and write permissions**, zodat de bronworkflow haar gevalideerde wijzigingen kan committen.
- Controleer bij **Settings → Secrets and variables → Actions** dat \`GEMINI_API_KEY\` aanwezig is. Zonder deze sleutel kunnen gewone HTML-pagina's niet volledig met AI worden uitgezocht; feeds en platforms met een eigen ontdekker kunnen anders uitpakken.

De workflow zelf beperkt de goedkeurings- en afwijzingsactie tot de repository-eigenaar. De bestaande automatische controle op pushes en pull requests blijft actief.

### 6. Werking controleren

1. Dien vanaf de gepubliceerde website een testbron in.
2. Controleer in GitHub **Issues** dat het issue de titel \`Bronaanvraag: ...\` en het label \`bronaanvraag-wacht-op-beoordeling\` heeft.
3. Voeg als repo-eigenaar het label \`bronaanvraag-goedgekeurd\` toe. De workflow start, markeert de aanvraag als in behandeling en voert de bestaande bronontdekking, validatie en commit uit.
4. Doe een tweede test en voeg het label \`bronaanvraag-afgewezen\` toe. Dat issue wordt gesloten zonder wijzigingen aan bronbestanden.

**Let op:** de code op een feature-branch kan wel door de GitHub-controles komen, maar een echte openbare indiening is pas end-to-end te testen nadat de Worker en de genoemde Cloudflare-instellingen actief zijn. De branch bevat daarom een lege \`endpoint\`-configuratie; vul die pas met de echte Worker-url zodra die is uitgerold.
