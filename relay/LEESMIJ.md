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

De knop **Bron toevoegen** laat bezoekers zonder GitHub-account een verzoek indienen. De Worker maakt daarvan een GitHub-issue met het label `bronaanvraag-wacht-op-beoordeling`. Er worden bij het indienen **geen bronbestanden gewijzigd**.

Jij beoordeelt het issue in GitHub met één label:

- `bronaanvraag-goedgekeurd`: start de bestaande ontdekking en broncontrole. Alleen bij geslaagde controles wordt de bron opgeslagen.
- `bronaanvraag-afgewezen`: de aanvraag wordt gesloten. Er worden geen bronbestanden gewijzigd.

Alleen het GitHub-account dat eigenaar is van deze repository kan de goedkeurings- of afwijzingsactie starten.

### Stap 1 — Maak de Worker aan (of gebruik de bestaande relay-Worker)

Je hebt geen eigen server nodig. De Worker draait bij Cloudflare.

1. Maak een account op [Cloudflare](https://dash.cloudflare.com/sign-up) of log in.
2. Open **Workers & Pages**.
3. Heb je al een Worker voor de optionele relay? Gebruik diezelfde Worker. Maak niet nog een tweede aan.
4. Heb je nog geen Worker? Kies **Create application** → **Create Worker**. Geef hem bijvoorbeeld de naam `nhanp-bronaanvragen` en kies **Deploy**.
5. Open de Worker en kies **Edit code**.
6. Open in deze repository het bestand [`relay/cloudflare-worker.js`](https://github.com/AlexHetzelfde/ANHP/blob/feature/bronaanvraag-goedkeuren/relay/cloudflare-worker.js). Kopieer de volledige inhoud, vervang daarmee alle voorbeeldcode in de Cloudflare-editor en kies **Deploy**.

De Worker bevat zowel de openbare aanvraagroutes als, indien gebruikt, de bestaande relay-route. Het bestand is gewone JavaScript-code; er hoeven geen extra pakketten geïnstalleerd te worden.

### Stap 2 — Maak de Turnstile-beveiliging aan

Turnstile helpt geautomatiseerde spam tegen te houden.

1. Open in Cloudflare **Turnstile** en kies **Add widget**.
2. Geef de widget een herkenbare naam, bijvoorbeeld `NH-ANP bronaanvragen`.
3. Kies **Managed** als widgettype.
4. Voeg als toegestane hostname exact `alexhetzelfde.github.io` toe. Voeg geen `https://`, `/ANHP` of `#nieuwsdienst` toe.
5. Maak de widget aan.
6. Bewaar de getoonde **Site key** en **Secret key** apart. De Site key mag openbaar zijn; de Secret key is geheim.

De voorkant vraagt een Turnstile-token aan met de actie `bronaanvraag`. De Worker controleert de token server-side en weigert een verkeerde hostname of actie. De browsercontrole alleen is dus niet voldoende.

### Stap 3 — Maak een beperkte GitHub-sleutel

Deze sleutel geeft de Worker alleen toestemming om aanvraagissues en de benodigde labels aan te maken.

1. Open GitHub → je profielfoto → **Settings**.
2. Ga naar **Developer settings** → **Personal access tokens** → **Fine-grained tokens**.
3. Kies **Generate new token**.
4. Geef de sleutel een naam, bijvoorbeeld `NH-ANP Cloudflare bronaanvragen`, en kies een verloopdatum (bijvoorbeeld 90 dagen).
5. Kies bij **Repository access** alleen **Only select repositories** → `ANHP`.
6. Open **Repository permissions** en zet alleen **Issues** op **Read and write**. Laat de overige rechten op **No access** staan. GitHub kan Metadata-leestoegang automatisch toevoegen.
7. Maak de sleutel aan en kopieer hem meteen. GitHub toont de volledige sleutel maar één keer.

**Deel deze sleutel nooit in een chat, issue, websitebestand of screenshot.** Je plakt hem alleen als Cloudflare Secret in stap 4. De Worker heeft geen schrijf-rechten op je bronbestanden nodig; die wijzigingen blijven bij de bestaande GitHub Actions-workflow na jouw goedkeuring.

### Stap 4 — Stel de Worker in

1. Ga terug naar Cloudflare → **Workers & Pages** → jouw Worker.
2. Open **Settings** → **Variables and Secrets** → **Add**.
3. Voeg de volgende gewone **Text**-variabelen toe:

| Naam | Waarde |
|---|---|
| `SITE_ORIGIN` | `https://alexhetzelfde.github.io` |
| `GITHUB_REPOSITORY` | `AlexHetzelfde/ANHP` |
| `TURNSTILE_SITE_KEY` | De Site key uit stap 2 |

4. Voeg deze twee waarden toe als **Secret** (niet als Text):

| Naam | Waarde |
|---|---|
| `GITHUB_TOKEN` | De fine-grained GitHub-sleutel uit stap 3 |
| `TURNSTILE_SECRET_KEY` | De Secret key uit stap 2 |

5. Kies **Deploy** om de instellingen actief te maken.

Gebruik exact de namen hierboven. Let op: `SITE_ORIGIN` is alleen de oorsprong van de website, zonder `/ANHP`. De volledige Worker-url is een andere waarde.

Heb je de relay al in gebruik? Laat de bestaande `RELAY_TOKEN` (Secret) en `TOEGESTANE_HOSTEN` (Text) staan. Gebruik je de relay niet, dan hoef je die twee waarden niet aan te maken.

### Stap 5 — Noteer de Worker-url

Open het overzicht van de Worker en kopieer de publieke `workers.dev`-url. Die ziet er ongeveer zo uit:

```text
https://nhanp-bronaanvragen.jouw-subdomein.workers.dev
```

Dit is geen wachtwoord; de url mag bekend zijn. De url moet straks in `config/bron-aanvraag.json` worden gezet. **Laat mij alleen deze publieke Worker-url weten**; stuur geen GitHub-token of Turnstile Secret key.

De huidige config heeft bewust nog een lege endpoint. Daardoor wordt het formulier niet per ongeluk actief voordat de Worker is ingesteld en getest.

### Stap 6 — Controleer de GitHub Actions-instellingen

De bestaande workflow voert de bronontdekking pas uit nadat jij een aanvraag goedkeurt. Controleer in GitHub:

- **Settings → Actions → General → Workflow permissions**: kies **Read and write permissions** als de repository die instelling toont.
- Onder **Settings → Secrets and variables → Actions** moet de bestaande secret `GEMINI_API_KEY` aanwezig zijn. Die wordt gebruikt door de bronontdekking, niet door de Cloudflare Worker.

Als deze repository deze rechten al toestaat en de bestaande bronworkflow al kan committen, hoef je hier niets te veranderen.

### Stap 7 — Samen veilig testen vóór livegang

Na het instellen van Cloudflare zijn er nog twee stappen: de publieke Worker-url in `config/bron-aanvraag.json` zetten en de aangepaste code via de openstaande feature-PR laten publiceren. Daarna testen we eerst een onschuldige testaanvraag en controleren we dat:

1. de aanvraag als issue binnenkomt met `bronaanvraag-wacht-op-beoordeling`;
2. er vóór jouw goedkeuring geen bronbestand verandert;
3. alleen jouw goedkeuringslabel de workflow start;
4. afwijzen het issue sluit zonder bronbestanden te wijzigen.

De Worker beperkt elke aanvraag tot maximaal 10 bronnen en 64 KiB, controleert de invoer en de Turnstile-hostname/actie, en houdt GitHub-geheimen uitsluitend server-side. Geen enkel openbaar formulier is 100% spam- of misbruikvrij; Turnstile is daarom een belangrijke extra beveiligingslaag. Zet de functie pas live nadat de echte test is geslaagd.
