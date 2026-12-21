# Extension

## 2.4.17
* Fixed the widget saying "Na slevě se shodneme" when the price went up and the shop's original price was below the current one, as on Tchibo (#3745)
* Fixed 4camping.cz to use "Nejnižší cena 30 dní před slevou" as the original price for products with a coupon (#3743)

## 2.4.16
* Fixed Alza.cz ignoring the coupon price ("Koupit s kódem") after Alza renamed the coupon row (#3735)
* Fixed Tchibo.cz and Tchibo.sk not showing the chart when a product was opened from search results or a listing until the page was reloaded (#3726)
* Fixed Tchibo.cz and Tchibo.sk keeping the chart of the previous colour or size after picking another one (#3726)
* Fixed Tchibo.cz and Tchibo.sk not reading the price after Tchibo changed its price markup (#3726)

## 2.4.15
* Fixed Mironet.cz not showing the price history chart after the product page stopped including the hidden product name field (#3684)

## 2.4.14
* Fixed Tchibo.cz and Tchibo.sk to show the price history of the selected colour and size (`article_id`) instead of the whole product (#3642)
* Fixed Tesco meat, fish, fruit and vegetables sold by weight to use the price per kg instead of the price of the selected weight or of one piece (#3647)
* Fixed 4camping.cz to use the coupon price ("se slevovým kódem") as the current price (#3648)
* Fixed the widget showing "Běžná cena" without a value when the scraped price is above the last price in the data (#3648)
* Fixed Košík.cz originalPrice picking up the crossed-out price of a similar product (#3654)
* Fixed Notino originalPrice to be the crossed-out price: the regular price with a coupon, otherwise the struck-through price from the product page (#3665, #3663)
* Fixed Mountfield.cz using the Věrná tlapka club price as the current price (#3641)

## 2.4.13
* Added Auto ESA (autoesa.cz) (#3638)
* Added the TSBohemia.cz content script; the widget appears once the new scraper has price data
* Fixed Alza.cz originalPrice picking up the instalment or savings amount instead of the struck-through price (#3608)
* Fixed aaaauto.cz originalPrice to come from the crossed-out price (#3614)
* Fixed Grizly.cz originalPrice for clearance and undiscounted products (#3620)
* Fixed Tesco showing the Clubcard price as the current price (#3601)
* Fixed Pilulka.cz to use the promo price as the current price (#3625)
* Fixed Datart.cz coupon price on product pages, now read from the server-rendered price box (#3631, #2882)
* Fixed Datart.cz coupon offers to use the pre-coupon price as originalPrice instead of the 30-day minimum (#3606)
* Fixed the Firefox release job timing out while waiting for AMO approval

## 2.4.12
* Rewrote Tesco (nakup.itesco.cz) for the redesigned product page, including SPA navigation and promo original prices that are ignored when inconsistent with the per-piece price of weighed goods (#3601)
* Fixed EVA.cz widget placement after the price panel was removed (#3600)
* Fixed aaaauto.cz for the redesigned SPA site and its new detail URLs (#3614)
* Fixed Rohlik.cz search-suggestion popups showing the previous product's chart (#910)
* Fixed missing originalPrice on Alza.cz (#3608), Globus (#3609), IKEA (#3615) and Lekarna.cz coupon-only offers (#3610)
* Fixed Grizly.cz mixing prices from different package variants (#3620)
* Fixed Datart.cz coupon ("Cena s kódem") price handling, recorded as the current price (#2882)
* Fixed Notino stale chart when switching variants, price-conditioned vouchers and EUR cents (#3623)
* Fixed 4camping.cz product variants and SK price parsing
* Reduced the content script size by bundling lit-html only once (#3543)

## 2.4.11
* Declared Firefox data collection permissions (browsingActivity, websiteContent) ahead of Mozilla's enforcement (#3543)
* Fixed Chrome Web Store publishing — the upload CLI v4 silently dropped the auto-publish behavior, leaving 2.4.10 as an unsubmitted draft

## 2.4.10
* Fixed Mountfield.cz crash when the price meta tag is missing; scraper falls back to the product JSON-LD (#3581)
* Hardened the shared price parser against missing input, protecting all shop modules from the same crash class
* Fixed Datart.cz originalPrice after the Omnibus reference-price class rename, restoring coupon-discount detection (#2882)
* Fixed Globus widget anchor after the detail price moved out of the ProductDetailInfo component (#3546)
* Fixed DM.cz and mojadm.sk price lookup for the new `/p/d/<id>/<slug>` URL format — the API now resolves DM's internal id to the GTIN the data is keyed by (#3552)
* Removed Datart.sk (now nay.sk) from the supported-shops listings (#3341)
* Fixed Chrome Web Store publishing, stuck since 2.4.9 (Chrome users were still on 2.4.8)

## 2.4.9
* Scraped prices are applied locally to the chart and discount computation instead of being submitted to the API, so personalized (member/club) discounts stay visible to the user without entering the public dataset (#3551)
* Fixed Rohlik.cz product detail scraping after markup changes, including a 100× price bug when the cents superscript was present but the crowns part was unparseable
* Fixed 4camping.cz products without variants and moved the widget to the top layer
* Stabilized Pilulka.cz product rendering
* Fixed stale chart reference kept after widget cleanup on SPA navigation
* Removed no-longer-monitored shops (TS Bohemia, Smarty and other deprecated shops) from the supported-shops listings in the extension about page and on the web (#3341, #3550)

## 2.4.8
* Disabled extension-side price ingestion as a hot fix for logged-in user prices (member/club discounts) being saved as the product's public day price (#3551)
* Fixed Notino "blinks and hides" on canonical (no `/p-<id>/`) product URLs by re-rendering from cached data when Vue/Nuxt wholesale-replaces the chart's parent subtree
* Fixed Teta drogerie blink on product URLs with special characters
* Fixed Datart.cz originalPrice on standard-discount products after EU-Omnibus refPrice layout change
* Fixed Eva.cz rendering after `.zpanel-price` inner wrapper class rename
* Fixed Lekarna.cz originalPrice missing on standard-discount products
* Fixed DM.cz "Missing slug" error after the new `/p/d/<id>/<slug>` URL format rollout
* Fixed Knihydobrovsky.cz e-book pages where the chart anchor was missing
* Fixed Globus.cz after the move to globusonline.cz and the Next.js rewrite

## 2.4.7
* Fixed Kosik.cz rendering when navigating between products in the popup product detail
* Fixed AsyncShop leaving the loading lock acquired on early-return paths, which permanently blocked subsequent renders for any shop where the API returned no data once
* Removed noisy "Data not found" console errors emitted during SPA route transitions on Kosik and TS Bohemia
* Fixed Mountfield ignoring club/loyalty price and using recommended retail price as originalPrice fallback
* Fixed Notino.cz respecting voucher/coupon prices
* Fixed Teta drogerie returning null prices for non-discounted products
* Fixed Alza.cz price selectors for new markup and coupon originalPrice
* Fixed Datart.cz coupon price handling

## 2.4.6
* Fixed Lidl.cz rendering and Vue/Nuxt hydration race
* Fixed Eva.cz rendering after meta tag removal
* Fixed DM.cz rendering and SPA navigation between products
* Fixed Benu.cz rendering after Vite app rewrite
* Fixed Kosik.cz rendering after data-tid migration and split-span price parsing
* Fixed Teta drogerie rendering after full site redesign
* Fixed TS Bohemia rendering after Next.js redesign (incl. disabled / out-of-stock products)
* Fixed Ikea rendering after structured-data selector removal
* Fixed Lekarna rendering after structured-data snippet removal
* Fixed chart not re-injecting on SPA client-side navigation when the framework removes the parent subtree

## 2.4.5 
* Fixed Datart slug extraction
* Fixed Grizly rendering

## 2.4.4
* Fixed Pilulka current price extraction
* Fixed Tchibo.cz rendering

## 2.4.3
* Fixed Pilulka rendering
* Fixed Notino original price extraction

## 2.4.2
* Fixed Grizly original price extraction
* Fixed Globus current price extraction
* Fixed Hornbach current price extraction
* Fixed Pilulka original price extraction

## 2.4.1
* Fixed Lidl.cz rendering
* Fixed 4camping data fetching

## 2.4.0
* Added new shops grizly.cz and grizly.sk
* Fixed Megapixel.cz rendering
* Fixed Lekarna.cz rendering
* Fixed Alza.cz extraction of coupon price 
* Fixed Tchibo.cz prices extraction
* Fixed 4camping new design injection point

## 2.3.0
* Added new shops 4camping.cz and 4camping.sk
* Removed PennyDomu.cz as it's no longer operational
* Removed definitions of non-CZ and SK shop variants as we don't provide data for them in our API
* Fixed m.alza.cz current price extraction
* Fixed Albert.cz rendering
* Fixed Lidl.cz rendering
* Fixed DM.cz rendering
* Enabled Firefox Android support - experimental, not tested on all shops

## 2.2.0
* The detail API call moved from content script to service worker
* Removed custom CSP

## 2.1.13
* Fix Alza voucher price parsing
* Fix Tetadrogerie price parsing for multiple pieces
* Fix Okay.cz curent price parsing
* Fix Knihy Dobrovsky extension rendering

## 2.1.12
* Removed unsupported e-shops

## 2.1.11
* Fix Notino voucher price parsing
* Fix Pilulka prices parsing

## 2.1.10
* Fix Alza detail title scrape

## 2.1.9
* Fix extension rendering on Pilulka

## 2.1.8
* Added shop.billa.cz
* Added albert.cz
* Added pennydomu.cz
* Removed kasa.cz

## 2.1.7
* Fix Teta original price parsing
* Fix Knihy Dobrovsky original price parsing

## 2.1.6
* Fix teta drogerie original price parsing
* Fix Knihy Dobrovsky original price parsing

## 2.1.5
* Fix Extension on Mironet - changed CSS classes

## 2.1.4
* Disabled Allegro extension

## 2.1.3
* Removed unnecessary permissions from manifest
* `system-ui` fallback font
* Minor styling of Okay widget

## 2.1.2
* Fixed scrape of VAT price on Mironet.cz
* Changed Chart.js usage tyo be able to publish Firefox extension with Manifest v3
* Added permissions to manifest

## 2.1.1
* Fixed Okay.cz hiding our widget

## 2.1.0
* Added Allegro.cz
* Added Kaufland.cz
* Fixed DM.cz and MojaDM.sk
* Fixed TetaDrogerie.cz and sk
* Fixed Mironet.cz and sk
* Fixed Okay.cz and sk
* Fixed ProZdraví.cz
* Fixed Notino.cz and sk
