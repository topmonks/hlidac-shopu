# 28.12.2026 — produkty z JSON API, notino.sk blokuje datacentrové IP

SK běh vracel 0 produktů: notino.sk vrací 403 pro každou HTML stránku (sitemapu i stránky produktů) přes datacentrové
proxy. JSON API blokované nejsou, aktor teď používá jen je (obyčejné HTTP, bez prohlížeče):

- **výpis** (`POST /api/navigation/navigation/notino.{cz,sk}`) prochází strom kategorií od hlavních kategorií menu
  (`TOP_CATEGORIES`) a vrací ID variant, 24 na stránku. Řadí se podle „Nejnovější“ (`sortBy: 8`), výchozí řazení se
  mezi stránkami posouvá. Kategorie s 12 000+ produkty se nestránkuje, pokrývají ji podkategorie.
- **ceny** (`POST /api/product/`, `vpProductByIds`) — 100 variant na požadavek (5 aliasů × 20 ID).

`category` je nejhlubší cesta ve stromu kategorií (3 úrovně) v jazyce obchodu, např. `Matka a dieťa/Dojčenie/Vložky do
podprsenky`. Původní dlouhá cesta ze stránky produktu (`category`/`subCategory`/`type`) jde získat přes
`productDetailByMasterId`, ale jen 5 produktů na požadavek (zhruba dvojnásobná cena běhu) a i na SK je česky.

Slevy se značí stejně jako dřív: se slevovým kódem je `originalPrice` běžná cena. Přeškrtnutá cena v JSON-LD stránky
produktu je vždy běžná cena (`price`), takže bez kódu nic přeškrtnuté není (0 z 1 948 variant na náhodných stránkách).

Test na platformě (datacentrové proxy, 4 GB): CZ 77 108 položek, SK 77 292, ~22 min a ~0,70 $ za běh, 0–2 blokované
požadavky. Náhodný vzorek ze sitemapy: 98,9 % variant v datech, ceny stejné jako na stránkách produktů.

`COUNT` sčítá produkty hlavních kategorií z výpisu, `TEST` projde jen „Zuby“. `testUrls` a `crawlVariantPages` už nejsou.

---

# 7.11.2026 — Black Friday ze sitemapy, jen produkty se štítkem Black Friday (GH #3672)

`type: "BF"` bral jen první stránku `/black-friday/` (~28 produktů z ~12 000): její stránkování (`?f=`) vrací 403 od
Cloudflare stejně jako u kategorií (GH #3587). Výpis navíc obsahuje sponzorované produkty bez štítku Black Friday.

BF teď prochází stejnou sitemapu jako FULL a do `notino_bf` ukládá jen varianty se štítkem Black Friday: jejich
slevový kód (`VoucherDiscount` nebo `ConditionalVoucherDiscount` v Apollo stavu) má `tags: ["blackfriday"]`. Štítek je
u každé varianty zvlášť (např. jen 1 ze 4 variant Prada Paradoxe). Varianty bez štítku počítá `notBlackFriday`
ve statistikách. BF běh tak trvá stejně dlouho jako FULL.

Stránky jednotlivých variant (`/p-<id>/`) se už nenačítají: stránka produktu ze sitemapy obsahuje v Apollo stavu všechny
varianty (na 300 náhodných produktech stejných 368 variant, o 13 % méně požadavků). `"crawlVariantPages": true` je načítá
jako dřív. Platí pro FULL i BF.

---

# 5.11.2026 — originalPrice = přeškrtnutá cena (GH #3663)

`originalPrice` je cena, kterou stránka produktu přeškrtává:

- se slevovým kódem, který může použít každý (`VoucherDiscount`, splněná nebo cenová podmínka
  `ConditionalVoucherDiscount`), je `currentPrice` cena s kódem a `originalPrice` běžná cena `price`
  (stejně jako v #3607). Kód podmíněný počtem kusů („Při nákupu od 2 ks“), který produkt nesplňuje,
  se ignoruje.
- bez kódu je `originalPrice` cena s `priceType` `StrikethroughPrice` z JSON-LD `offers` dané varianty
  (`/p-<webId>/`), jinak `null`.

Apollo `originalPrice` je historické maximum (`type: "HistoricalMax"`) a `recentMinPrice` je nejnižší cena
za posledních 30 dní („Poslední nejnižší cena“) — ani jednu stránka nepřeškrtává, proto už se nepoužívají.
`originalPrice`, která není vyšší než `currentPrice`, se zahodí. Logika je v `pricing.js`
(test `pricing.test.mjs`), rozšíření `extension/shops/notino.mjs` počítá ceny stejně.

---

# 24.8.2026 — přechod na sitemap (GH #3587)

Aktor vracel jen ~8K z ~90K produktů. Příčina: procházení kategorií + stránkování přestalo
fungovat. Stránkovací URL kategorií (`...?f=<...>`) vrací **403 od Cloudflare Bot Management**
(cookie `__cf_bm`) pro ne-prohlížečové klienty na **všech** proxy skupinách (ověřeno přes
got-scraping / Apify Proxy: RESIDENTIAL, datacenter i country-DC), takže stránkování se nikdy
nedostalo za 1. stránku (~28 produktů/kategorie). Homepage „warm-up" cookies to neřeší a žádné
JSON API pro výpis produktů neexistuje (grid je server-rendered v té samé Cloudflare-blokované
`?f=` HTML).

**Řešení:** produkty se objevují ze **sitemapy** místo procházení kategorií.
`sitemap.xml` → produktové sub-sitemapy (`sitemap_detail_*_cz.xml`, bez `reviews`) → ~63K
unikátních detail URL, aktualizováno denně (`<lastmod>` = dnes). Detailní stránky produktů
**nejsou** Cloudflare-blokované (vrací `__APOLLO_STATE__` přes obyčejné HTTP), takže parser
detailu zůstává beze změny. 63K detail stránek × ~1,5–2 varianty ≈ ~90K řádků = očekávaný objem.

Black Friday (`type=BF`) stále používá staré procházení kategorií (mimo rozsah #3587; nejspíš
narazí na stejnou Cloudflare zeď — před listopadem prověřit). Původní discovery přes homepage menu
je dohledatelné v git historii `main.js`. Detaily viz hlavička `main.js`.

---

Značná část requestů končí s chybou 502 nebo s chybovou hláškou

```
ERROR CheerioCrawler: handleRequestFunction failed, reclaiming failed request back to the list or queue {"url":"https://www.notino.cz/montale/starry-nights-parfemovana-voda-unisex/","retryCount":2,"id":"tNVevl0405WlnW8"}
  CredentialsProviderError: Could not load credentials from any providers
      at /home/thujer/Projects/_TopMonks/apify/hlidac-shopu/node_modules/@aws-sdk/credential-provider-node/dist-cjs/defaultProvider.js:19:15
      at /home/thujer/Projects/_TopMonks/apify/hlidac-shopu/node_modules/@aws-sdk/property-provider/dist-cjs/chain.js:11:28
      at runMicrotasks (<anonymous>)
      at processTicksAndRejections (node:internal/process/task_queues:96:5)
```

7.4.2022

Přidán kód pro počítání produktů ze sitemaps.

Za předpokladu, že v sitemap jsou všechny produkty

V CZ verzi by mělo být

```
INFO  stats: {"categories":0,"categoriesDone":0,"items":50420,"pages":0,"itemsDuplicity":11563}
```

V SK verzi by mělo být

```
INFO  stats: {"categories":0,"categoriesDone":0,"items":47340,"pages":0,"itemsDuplicity":11434}
```

8.4.2022
Proveden test scrapování s použitím proxy RESIDENTIAL

Chyby 502 se prakticky neobjevily, ale stále je zde problém s CredentialsProviderError

Výsledek testu:

INFO stats: {"categories":449,"categoriesDone":820,"items":11624,"pages":1885,"itemsDuplicity":8859}

Nalezeny fragmenty kódu, které pravděpodobně zapisovaly kód i v režimu development - opraveno.


