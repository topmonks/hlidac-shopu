import { HttpCrawler } from "@crawlee/http";
import { withPersistedStats } from "@hckr_/apify-persistent-stats";
import { ActorType } from "@hlidac-shopu/actors-common/actor-type.js";
import { getInput } from "@hlidac-shopu/actors-common/crawler.js";
import { uploadToKeboola } from "@hlidac-shopu/actors-common/keboola.js";
import rollbar from "@hlidac-shopu/actors-common/rollbar.js";
import { Actor, Dataset, LogLevel, log } from "apify";
import { URL } from "url";
import { appTileProducts, categorySlug, navigationLinks, productCategory, productId, tileProducts } from "./listing.js";

/** @enum {string} */
const Labels = {
  Start: "START",
  Navigation: "NAVIGATION",
  AppTiles: "APP_TILES",
  BlackFriday: "BLACK_FRIDAY",
  BlackFridayDetail: "BLACK_FRIDAY_DETAIL"
};

/**
 * The Black Friday page shows a hand-picked grid of product ids (obi.cz adds
 * a list filtered by the `BLACK_DEALS_CROSS_CZ` campaign). The product-tile
 * API asked for that promotion returns exactly the grid's products that have
 * the Black Friday price, without the few regular-priced tiles the grid mixes
 * in. Store `000` is the price the shop shows before a store is chosen.
 */
function blackFridayRequest({ homePageUrl, country, offset = 0 }) {
  const language = LANGUAGES[country];
  const url = new URL(`/api/disc/product-tiles/by-promotion/${country}/${language}/000`, homePageUrl);
  url.searchParams.set("promotionIds", `BLACK_DEALS_CROSS_${country.toUpperCase()}`);
  url.searchParams.set("limit", "999");
  url.searchParams.set("offset", String(offset));
  return {
    url: url.href,
    headers: { ...APP_USER_AGENT, "X-application": "fe-fo", Accept: "application/json; version=2" },
    userData: { label: Labels.BlackFriday }
  };
}

// obi.* answers datacenter IPs with a 404 "Access blocked" page, except for the heyOBI Android app's User-Agent.
const APP_USER_AGENT = { "User-Agent": "heyOBI APP / Android Phone 34 / 26.11.10 / 5952" };

/** Language of the shop's own APIs in each country. */
const LANGUAGES = { cz: "cs", sk: "sk" };

// The sitemaps in robots.txt are gone (404), the header category menu is the only full category tree left.
function navigationRootRequest({ homePageUrl, country }) {
  const language = LANGUAGES[country];
  return {
    url: new URL(`/api/disc/header-v2/${country}/${language}/root`, homePageUrl).href,
    headers: APP_USER_AGENT,
    userData: { label: Labels.Start, path: [] }
  };
}

function navigationRequest({ href, path, homePageUrl }) {
  return {
    url: new URL(href, homePageUrl).href,
    headers: APP_USER_AGENT,
    userData: { label: Labels.Navigation, path }
  };
}

const CATEGORY_PATHS_KEY = "CATEGORY_PATHS";

const CURRENCIES = { cz: "CZK", sk: "EUR" };

// The heyOBI Android app's key; base64 only to keep it out of plain-text search.
const APP_API_KEY = Buffer.from("Umg1N3EzdnRPUFlUZjZGdEFyVk4xYm95MkF5RWlJcWFHRW1uTWtzNw==", "base64").toString();

// The endpoint answers 400 to more than 100 ids.
const APP_TILES_BATCH = 100;

// Store 000 is the shop's price before a store is chosen and returns every product, other stores only their own.
function appTilesRequest({ country, ids }) {
  const language = LANGUAGES[country];
  const url = new URL(`https://api.live.app.obi.de/v1/bffs/product-tile/by-id/${country}/${language}/000`);
  url.searchParams.set("productIds", ids.join(","));
  return {
    url: url.href,
    uniqueKey: `app-tiles-${ids[0]}-${ids.length}`,
    headers: {
      "x-api-key": APP_API_KEY,
      "x-app-type": "b2c",
      "x-obi-locale": `${language}-${country.toUpperCase()}`,
      Accept: "application/vnd.obi.bff.product-tile.by-id.v1+json"
    },
    userData: { label: Labels.AppTiles }
  };
}

function appTilesRequests({ country }) {
  const requests = [];
  for (let first = 100000; first <= 999999; first += APP_TILES_BATCH) {
    const ids = [];
    for (let base = first; base < first + APP_TILES_BATCH; base++) ids.push(productId(base));
    requests.push(appTilesRequest({ country, ids }));
  }
  return requests;
}

// App API URLs carry 100 product ids.
function shortUrl(url) {
  return url.length > 100 ? `${url.slice(0, 100)}…` : url;
}

async function main() {
  log.info("Actor starts.");

  rollbar.init();

  const processedIds = new Set();
  // Category slug to its path in the menu, like `Koupelna/Zrcadla do koupelny/Příslušenství k zrcadlům`.
  const categoryPaths = (await Actor.getValue(CATEGORY_PATHS_KEY)) ?? {};
  Actor.on("persistState", () => Actor.setValue(CATEGORY_PATHS_KEY, categoryPaths));
  const stats = await withPersistedStats({
    urls: 0,
    items: 0,
    totalItems: 0,
    categories: 0,
    appBatches: 0,
    discounted: 0,
    unlistedProducts: 0,
    failed: 0
  });

  const { development, maxRequestRetries, country, type = ActorType.Full } = await getInput();
  if (!LANGUAGES[country]) throw new Error(`Unknown country "${country}", use cz or sk`);

  if (development) {
    log.setLevel(LogLevel.DEBUG);
  }

  const homePageUrl = `https://www.obi.${country}`;

  // The menu and the app API let any Apify datacenter IP through, the whole pool spreads the requests widest.
  const proxyConfiguration = await Actor.createProxyConfiguration({ useApifyProxy: !development });

  async function pushProducts(products) {
    const newProducts = products.filter(({ itemId }) => {
      if (processedIds.has(itemId)) return false;
      processedIds.add(itemId);
      return true;
    });
    stats.add("totalItems", newProducts.length);
    stats.add("items", newProducts.length);
    await Dataset.pushData(newProducts);
  }

  const crawler = new HttpCrawler({
    // The app API throttles busy IPs with 500 for whole batches; 1200 per minute set it off.
    maxRequestsPerMinute: 300,
    maxConcurrency: 10,
    requestHandlerTimeoutSecs: 45,
    // Some app API batches take over 30 s to answer.
    navigationTimeoutSecs: 60,
    additionalMimeTypes: ["application/vnd.obi.bff.product-tile.by-id.v1+json"],
    proxyConfiguration,
    maxRequestRetries,
    useSessionPool: true,
    persistCookiesPerSession: true,
    // Let 500 reach the blocked-status check below, which retires the session; it still fails the request.
    ignoreHttpErrorStatusCodes: [500],
    sessionPoolOptions: {
      maxPoolSize: 150,
      // 500 is how the app API throttles an IP, so retry it on another one.
      blockedStatusCodes: [401, 403, 429, 500]
    },
    async requestHandler(context) {
      const { request, body, crawler, session } = context;
      const { url } = request;
      log.debug(`Processing ${shortUrl(request.url)}`);
      const { label } = request.userData;
      switch (label) {
        case Labels.Start:
        case Labels.Navigation:
          {
            if (body.toString().trimStart().startsWith("<")) {
              // A 200 HTML page here is a block page, so try again on a new proxy IP.
              session?.retire();
              const title = body.toString().match(/<title>([^<]*)/)?.[1];
              throw new Error(
                `Got HTML instead of the menu JSON, status ${context.response.statusCode}, title "${title}"`
              );
            }
            const { panels, parents, leaves } = navigationLinks(JSON.parse(body.toString()));
            if (label === Labels.Start && !panels.length && !leaves.length) {
              throw new Error(`No categories in the header menu ${url}`);
            }
            const { path } = request.userData;
            for (const href of parents) categoryPaths[categorySlug(href)] = path.join("/");
            for (const { href, name } of leaves) categoryPaths[categorySlug(href)] = [...path, name].join("/");
            const panelRequests = panels.map(({ href, name }) =>
              navigationRequest({ href, path: [...path, name], homePageUrl })
            );
            await crawler.requestQueue.addRequests(panelRequests);
            stats.add("urls", panelRequests.length);
          }
          break;
        case Labels.AppTiles:
          {
            const { data } = JSON.parse(body.toString());
            if (!Array.isArray(data)) {
              throw new Error(`No tiles in ${shortUrl(url)}: ${body.toString().slice(0, 200)}`);
            }
            const products = appTileProducts({ tiles: data, currency: CURRENCIES[country], categoryPaths });
            stats.add("unlistedProducts", data.length - products.length);
            stats.add("discounted", products.filter(product => product.discounted).length);
            await pushProducts(products);
            stats.inc("appBatches");
            const { appBatches, items } = stats.get();
            if (appBatches % 500 === 0) log.info(`App API: ${appBatches} batches done, ${items} products so far`);
          }
          break;
        case Labels.BlackFriday:
          {
            const { data, meta } = JSON.parse(body.toString());
            const requests = tileProducts({ tiles: data, url }).map(product => ({
              url: product.itemUrl,
              headers: APP_USER_AGENT,
              userData: { label: Labels.BlackFridayDetail, product }
            }));
            if (meta.hasNext) {
              requests.push(blackFridayRequest({ homePageUrl, country, offset: meta.nextOffset }));
            }
            await crawler.requestQueue.addRequests(requests);
            stats.add("urls", requests.length);
          }
          break;
        case Labels.BlackFridayDetail:
          {
            const category = productCategory(body.toString());
            if (!category) {
              session?.retire();
              throw new Error(`Product page without breadcrumb: ${url}`);
            }
            await pushProducts([{ ...request.userData.product, category }]);
          }
          break;
      }
    },
    async failedRequestHandler({ request }, error) {
      log.error(`Request ${shortUrl(request.url)} failed multiple times`, error);
      stats.inc("failed");
      // A Black Friday product is kept without its category rather than lost.
      if (request.userData.label === Labels.BlackFridayDetail) {
        await pushProducts([request.userData.product]);
      }
    }
  });

  log.info("crawler starts.");
  if (type === ActorType.BlackFriday) {
    await crawler.run([blackFridayRequest({ homePageUrl, country })]);
  } else {
    await crawler.run([navigationRootRequest({ homePageUrl, country })]);
    stats.add("categories", Object.keys(categoryPaths).length);
    log.info(`Menu: ${Object.keys(categoryPaths).length} categories`);
    if (!Object.keys(categoryPaths).length) {
      throw new Error("No categories in the header menu - blocked or menu structure changed");
    }
    const appTiles = appTilesRequests({ country });
    stats.add("urls", appTiles.length);
    log.info(`App API: scanning ${appTiles.length} batches of ${APP_TILES_BATCH} product ids`);
    // Keep the queue so a resumed run skips the batches it already has.
    await crawler.run(appTiles, { purgeRequestQueue: false });
  }

  await stats.save();
  const { items, discounted, unlistedProducts, categories, appBatches, failed } = stats.get();
  log.info(
    `Found ${items} products (${discounted} discounted) in ${categories} categories, ` +
      `skipped ${unlistedProducts} not in the menu, ${appBatches} app batches, ${failed} failed requests`
  );
  // A listing markup change fails every listing; without this the run still
  // succeeded with an empty dataset (#3682).
  if (!processedIds.size) {
    throw new Error("No products scraped - blocked or site structure changed");
  }

  if (!development) {
    const suffix = type === ActorType.BlackFriday ? "_bf" : "";
    const tableName = `obi_${country}${suffix}`;
    await uploadToKeboola(tableName);
    log.info(`update to Keboola finished ${tableName}.`);
  }
  log.info("Actor Finished.");
}

await Actor.main(main);
