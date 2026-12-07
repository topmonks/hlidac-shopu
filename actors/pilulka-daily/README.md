# Pilulka actor
Apify Actor for pilulka.cz website
## Actors INPUT
for fetching EAN and SUKL codes set input to parseDetails=true

for faster passage set input to parseDetails=false (results are without EAN and SUKL)

## Limiting a run to given pages

`urls` limits a run to the given product pages, e.g. `["https://www.pilulka.cz/<product>"]`. It works in a
Black Friday run too: products without the badge are skipped. A request object (`{ "url": "...", "label": "..." }`)
is passed on as it is.

## Black Friday

`type: "BF"` goes through the same product pages as the full run and keeps only the products that show the
"Black Friday" badge on their page, whether they are discounted or not. The result goes to the `pilulka_<country>_bf`
table. The `/black-friday` listing is not used: it also lists products without the badge and its pagination repeats
products, so some badged products are missing from it.

## Proxy

pilulka.cz answers non-Czech IPs with a Cloudflare challenge (403). Use the default `CZECH_LUMINATI` group, or
`{ "proxyGroups": ["RESIDENTIAL"], "proxyCountry": "CZ" }`. Datacenter groups like `GERMANY` get 0 products.
