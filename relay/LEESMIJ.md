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
