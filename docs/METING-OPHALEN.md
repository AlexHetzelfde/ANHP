# Meting ophalen

Gemeten op 2026-12-16T08:43:11.306Z. 40 bronnen gemeten, 9 overgeslagen.

- Kan "is dit veranderd?" beantwoorden: **5 van 40**
- Antwoord 200 met nu (Chrome 128): 38 van 40
- Antwoord 200 met Chrome 159: 39 van 40
- Antwoord 200 met eigen naam: 39 van 40

| Bron | Map | Soort | Vraagbaar | nu (Chrome 128) | Chrome 159 | eigen naam | Gemeten adres |
|---|---|---|---|---|---|---|---|
| evean-nieuws | _regio | gemini-recept | nee (kenmerk genegeerd, 200) | 200 | 200 | 200 | https://www.evean.nl/nieuws |
| hhnk-nieuws | _regio | generieke-lijst | nee (kenmerk genegeerd, 200) | 200 | 200 | 200 | https://www.hhnk.nl/nieuws |
| landschapnoordholland-nieuws | _regio | generieke-lijst | ja | 200 | 200 | 200 | https://www.landschapnoordholland.nl/nieuws |
| nh-actueel | _regio | rss | nee (geen kenmerk) | 200 | 200 | 200 | https://www.noord-holland.nl/pnhnieuws |
| nh-cultuur | _regio | generieke-lijst | nee (geen kenmerk) | 200 | 200 | 200 | https://www.noord-holland.nl/Onderwerpen/Cultuur_en_Erfgoed/feed/rss/ |
| omgevingsdienstnoordzeekanaal | _regio | wordpress-html | nee (geen kenmerk) | 200 | 200 | 200 | https://odnzkg.nl/nieuws/feed/ |
| rechtspraak-noord-holland | _regio | rss | nee (geen kenmerk) | 200 | 200 | 200 | https://uitspraken.rechtspraak.nl/rss/?instantie=http%3A%2F%2Fstandaarden.overheid.nl%2Fowms%2Fterms%2FRechtbank_Noord-Holland&instantietype=2 |
| rekenkamer-amsterdam-zaanstad | _regio | generieke-lijst | nee (kenmerk genegeerd, 200) | 200 | 200 | 200 | https://www.rekenkamer.amsterdam.nl/nieuws/ |
| stroomstoringkaart | _regio | stroomstoringen | nee (geen kenmerk) | 200 | 200 | 200 | https://www.stroomstoringkaart.nl/provincie/noord-holland |
| veiligheidsregio-nieuws | _regio | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://www.veiligheidsregiozaanstreekwaterland.nl/nieuws |
| vervoerregio-aanbesteding | _regio | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://vervoerregio.nl/pagina/20211222-aanbesteding-ov-zaanstreek-waterland-2024 |
| devolharding-workshops | haarlem | json-ld | nee (geen kenmerk) | 200 | 200 | 200 | https://devolharding.org/workshops/ |
| haarlem-nieuws-en-mededelingen | haarlem | generieke-lijst | nee (geen kenmerk) | 200 | 200 | 200 | https://haarlem.nl/rss.xml |
| DeOrkaan | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://www.deorkaan.nl/ |
| archief-zaanstad-nieuws | zaanstad | generieke-lijst | niet te meten | 403 | 403 | 403 | https://archief.zaanstad.nl/nieuws (scraper haalde niets op) |
| bekendmakingen | zaanstad | rss | nee (geen kenmerk) | 200 | 200 | 200 | https://zoek.officielebekendmakingen.nl/rss?q=(c.product-area==%22officielepublicaties%22)and(dt.creator==%22Zaanstad%22)and((dt.type==%22algemeen%20verbindend%20voorschrift%20(ministeri%C3%ABle%20regeling)%22)or(dt.type==%22algemeen%20verbindend%20voorschrift%20(verordening)%22)or(dt.type==%22algemeenverbindendverklaring%20van%20cao-bepalingen%22)or(dt.type==%22ander%20besluit%20van%20algemene%20strekking%22)or(dt.type==%22bekendmaking%20aan%20de%20scheepvaart%22)or(dt.type==%22beleidsregel%22)or(dt.type==%22delegatie-%20of%20mandaatbesluit%22)or(dt.type==%22gemeenschappelijke%20regeling%22)or(dt.type==%22ruimtelijk%20plan%20of%20omgevingsdocument%22)or(dt.type==%22verkeersbesluit%20of%20-mededeling%22)or(dt.type==%22andere%20melding%22)or(dt.type==%22evenementmelding%22)or(dt.type==%22exploitatiemelding%22)or(dt.type==%22melding%20van%20activiteiten%20op%20of%20in%20oppervlaktewater%22)or(dt.type==%22omgevingsmelding%22)or(dt.type==%22benoeming%20of%20ontslag%22)or(dt.type==%22circulaire%22)or(dt.type==%22convenant%22)or(dt.type==%22interne%20regeling%22)or(dt.type==%22kieswetpublicatie%22)or(dt.type==%22koninklijke%20onderscheiding%22)or(dt.type==%22mededeling%20verzekeringswezen%22)or(dt.type==%22onteigening%22)or(dt.type==%22overige%20overheidsinformatie%22)or(dt.type==%22participatie%22)or(dt.type==%22pensioenen%22)or(dt.type==%22tuchtrechtelijke%20uitspraak%22)or(dt.type==%22vervreemding%20erfgoed%22)or(dt.type==%22andere%20beschikking%22)or(dt.type==%22andere%20vergunning%22)or(dt.type==%22evenementenvergunning%22)or(dt.type==%22exploitatievergunning%22)or(dt.type==%22vergunning%20voor%20activiteiten%20op%20of%20in%20oppervlaktewater%22)or(dt.type==%22afvalinzameling%22)or(dt.type==%22andere%20voorlichtingsinformatie%22)or(dt.type==%22inspraak%22)or(dt.type==%22openingstijden%22)or(dt.type==%22vergadering%20of%20stuk%20van%20het%20bestuur%22)or(dt.type==%22verkiezingen%22))and(((w.publicatienaam==%22Tractatenblad%22))or((w.publicatienaam==%22Staatsblad%22))or((w.publicatienaam==%22Staatscourant%22))or((w.publicatienaam==%22Gemeenteblad%22))or((w.publicatienaam==%22Provinciaal%20blad%22))or((w.publicatienaam==%22Waterschapsblad%22))or((w.publicatienaam==%22Blad%20gemeenschappelijke%20regeling%22))) |
| dekrommenieer | zaanstad | rss | nee (geen kenmerk) | 200 | 200 | 200 | https://www.dekrommenieer.nl/feed/rss/ |
| ggdzw-category | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://www.ggdzw.nl/category/nieuws/ |
| hvcgroep-ons-verhaal | zaanstad | generieke-lijst | nee (geen kenmerk) | 200 | 200 | 200 | https://www.hvcgroep.nl/ons-verhaal/nieuws |
| pactzaandamoost-nieuws | zaanstad | wp-rest | nee (geen kenmerk) | 200 | 200 | 200 | https://www.pactzaandamoost.nl/wp-json/wp/v2/news?per_page=20&orderby=date&order=desc&_fields=date_gmt%2Cdate%2Clink%2Ctitle%2Cexcerpt&_embed=wp%3Afeaturedmedia |
| protestantse-gemeente-zaandam-nieuws | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://protestantse-gemeente-zaandam.nl/nieuws/ |
| regiozaanstad | zaanstad | gemini-recept | ja | 200 | 200 | 200 | https://regiozaanstad.nl/ |
| rochdale-over-ons | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://www.rochdale.nl/over-ons/nieuws-publicaties/actueel/ |
| waarheen-deorkaan-agenda | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://waarheen.deorkaan.nl/agenda/ |
| wetenregelgeving | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://lokaleregelgeving.overheid.nl/ZoekResultaat?gemeenten=Zaanstad&count=50 |
| zaandamzuid-berichten | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://zaandamzuid.info/berichten |
| zaanprimair-actueel | zaanstad | generieke-lijst | niet te meten | 520 | 200 | 200 | https://www.zaanprimair.nl/actueel/ (scraper haalde niets op) |
| zaans-nl | zaanstad | gemini-recept | ja | 200 | 200 | 200 | https://www.zaans.nl/nl/agenda/agenda-zaanstreek |
| zaansactueel | zaanstad | wp-rest | nee (geen kenmerk) | 200 | 200 | 200 | https://zaansactueel.nl/wp-json/wp/v2/posts?per_page=20&orderby=date&order=desc&_fields=date_gmt%2Cdate%2Clink%2Ctitle%2Cexcerpt&_embed=wp%3Afeaturedmedia |
| zaanschemolen-nieuws | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://www.zaanschemolen.nl/nieuws/ |
| zaanserfgoed-nieuws | zaanstad | rss | ja | 200 | 200 | 200 | https://zaanserfgoed.nl/feed/ |
| zaansetijd-archief | zaanstad | wp-rest | nee (geen kenmerk) | 200 | 200 | 200 | https://zaansetijd.nl/wp-json/wp/v2/posts?per_page=20&orderby=date&order=desc&_fields=date_gmt%2Cdate%2Clink%2Ctitle%2Cexcerpt&_embed=wp%3Afeaturedmedia |
| zaansmedischcentrum-actueel | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://www.zaansmedischcentrum.nl/actueel/nieuwsberichten/ |
| zaansmuseum-nieuws-pers | zaanstad | wp-rest | nee (geen kenmerk) | 200 | 200 | 200 | https://zaansmuseum.nl/wp-json/wp/v2/posts?per_page=20&orderby=date&order=desc&_fields=date_gmt%2Cdate%2Clink%2Ctitle%2Cexcerpt&_embed=wp%3Afeaturedmedia |
| zaanstad-gemeente-actueel | zaanstad | rss | nee (geen kenmerk) | 200 | 200 | 200 | https://www.zaanstad.nl/actueel-feed |
| zaanstad-gemeente-pers | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://www.zaanstad.nl/pers/ |
| zaanstad-hoorzittingen | zaanstad | gemini-recept | ja | 200 | 200 | 200 | http://cacerts.digicert.com/GeoTrustEVRSACAG2.crt |
| zaanstad-kalender | zaanstad | ibabs-kalender | nee (geen kenmerk) | 200 | 200 | 200 | https://zaanstad.bestuurlijkeinformatie.nl/Calendar |
| zaantheater-nl | zaanstad | gemini-recept | nee (geen kenmerk) | 200 | 200 | 200 | https://zaantheater.nl/nl/theater/nieuws/ |
| zvh-nieuws | zaanstad | generieke-lijst | nee (kenmerk genegeerd, 200) | 200 | 200 | 200 | https://zvh.nl/nieuws |

Overgeslagen (eigen manier van ophalen): noordholland-bestuurlijkeinformatie-reports (ibabs), vervoerregio-overzichten (ibabs-dashboard), ibabs-collegeberichten (ibabs), ibabs-ingekomen-stukken (ibabs), rodi-zaanstad (rodi), zaanstad-camera (camera), zaanstad-moties (moties), zaanstad-nieuws (newsifier), zaanstad-schriftelijke-vragen (schriftelijke-vragen).
