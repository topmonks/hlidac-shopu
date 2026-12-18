import { HttpCrawler, createHttpRouter } from "@crawlee/http";
import { ActorType } from "@hlidac-shopu/actors-common/actor-type.js";
import { getInput } from "@hlidac-shopu/actors-common/crawler.js";
import { parseHTML } from "@hlidac-shopu/actors-common/dom.js";
import { uploadToKeboola } from "@hlidac-shopu/actors-common/keboola.js";
import { cleanPrice } from "@hlidac-shopu/actors-common/product.js";
import rollbar from "@hlidac-shopu/actors-common/rollbar.js";
import { withPersistedStats } from "@hckr_/apify-persistent-stats";
import { Dataset, LogLevel, log } from "apify";

/** @typedef {import("linkedom/types/interface/document").Document} Document */
/** @typedef {import("@hlidac-shopu/actors-common/stats.js").Stats} Stats */
/** @typedef {import("@crawlee/basic").RouterHandler} RouterHandler */
/** @typedef {import("@crawlee/http").RequestOptions} RequestOptions */
/** @typedef {import("@crawlee/http").CrawlingContext} CrawlingContext */
/** @typedef {import("@crawlee/http").HttpCrawlingContext} HttpCrawlingContext */

const locales = new Map([
  ["cz", "cz/cs"],
  ["sk", "sk/sk"],
  ["hu", "hu/hu"],
  ["pl", "pl/pl"],
  ["de", "de/de"],
  ["at", "at/de"]
]);

/**
 * @param {string} country
 */
function startUrl(country) {
  const locale = locales.get(country);
  return `https://www.ikea.com/${locale}`;
}

/**
 * Creates request like object for category listing
 * @param {string} country
 * @param {string} category
 * @param {object} pagination
 * @param {number} pagination.pageIndex Default 0
 * @param {number} pagination.pageSize Default 500
 * @returns {RequestOptions}
 */
export function getCategoryProducts(country, category, { pageIndex, pageSize } = { pageIndex: 0, pageSize: 500 }) {
  const locale = locales.get(country);
  const payload = {
    "searchParameters": { "input": category, "type": "CATEGORY" },
    "isUserLoggedIn": false,
    "optimizely": {},
    "components": [
      {
        "component": "PRIMARY_AREA",
        "columns": 4,
        "types": {
          "main": "PRODUCT",
          "breakouts": ["PLANNER", "LOGIN_REMINDER"]
        },
        "filterConfig": { "max-num-filters": 5 },
        "window": { "size": pageSize, "offset": pageIndex * pageSize },
        // Without this the API lists at most 6 variants (sizes, colours) per product group
        "allVariants": true,
        "forceFilterCalculation": true
      }
    ]
  };
  return {
    label: "category",
    userData: { pageIndex, pageSize, country, category },
    url: `https://sik.search.blue.cdtapps.com/${locale}/search?c=listaf&v=20240110`,
    uniqueKey: `${country}::${category}/${pageIndex}:${pageSize}`,
    method: "POST",
    headers: {
      "accept": "application/json",
      "content-type": "application/json",
      "Referer": "https://www.ikea.com/",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    },
    payload: JSON.stringify(payload)
  };
}

function* categoryPagination(country, category, { max, pageSize }) {
  const pages = Math.ceil(max / pageSize);
  for (let pageIndex = 1; pageIndex < pages; pageIndex++) {
    yield getCategoryProducts(country, category, { pageIndex, pageSize });
  }
}

/**
 * Reads top category ids from the category nav on the homepage. Each category link
 * carries its id in `data-tracking-label="homepage | <categoryId>"`. The nav also
 * holds links that are not categories, so we keep only those pointing to `/cat/`.
 * @param {Document} document
 * @returns {string[]} category ids
 */
export function readTopCategories(document) {
  const nav = document.querySelector(".hnf-inpage-nav");
  if (!nav) {
    throw new Error("IKEA homepage: .hnf-inpage-nav not found - DOM structure changed");
  }
  const categories = Array.from(nav.querySelectorAll('a[data-tracking-label][href*="/cat/"]'))
    .map(link => link.getAttribute("data-tracking-label").split("|").at(-1).trim())
    .filter(Boolean);
  if (categories.length === 0) {
    throw new Error("IKEA homepage: no category links found in .hnf-inpage-nav - DOM structure changed");
  }
  return categories;
}

/**
 * @param {object} product product or variant payload from the search API
 * @param {string} category variants have no categoryPath, they inherit the group's
 */
function toProduct(product, category) {
  const isIkeaFamily = product.salesPrice.tag === "FAMILY_PRICE";
  const currentPrice = cleanPrice(product.salesPrice.current?.wholeNumber);
  const originalPrice = cleanPrice(product.salesPrice?.previous?.wholeNumber);
  return {
    get slug() {
      return this.itemId;
    },
    itemId: product.itemNoGlobal,
    itemUrl: product.pipUrl,
    itemName: product.mainImageAlt ?? product.imageAlt,
    img: product.mainImageUrl ?? null,
    currentPrice: isIkeaFamily ? originalPrice : currentPrice,
    originalPrice: isIkeaFamily ? null : originalPrice,
    currency: product.salesPrice.currencyCode,
    category,
    discounted: !isIkeaFamily && Boolean(product.salesPrice?.previous),
    sale: null, // legacy column
    inStock: product.onlineSellable,
    rating: product.ratingValue,
    numberOfReviews: product.ratingCount
  };
}

/**
 * The search API groups the sizes and colours of a product under
 * `gprDescription.variants`. Each variant has its own item number, URL and price,
 * so it is emitted as a separate product next to the group head.
 * @param {object} item search API result item
 * @returns {object[]}
 */
export function toProducts({ product }) {
  if (!product) return [];
  const category = product.categoryPath?.map(x => x.name)?.join(" > ") ?? "Nezařazeno";
  const variants = product.gprDescription?.variants ?? [];
  return [product, ...variants].map(x => toProduct(x, category));
}

/**
 * @param {Object} options
 * @param {string} options.country
 * @param {Stats} options.stats
 * @returns {RouterHandler<CrawlingContext>}
 */
function defRouter({ country, stats, rawData }) {
  return createHttpRouter({
    /** @param {HttpCrawlingContext} ctx */
    async start({ body, crawler }) {
      const { document } = parseHTML(body.toString("utf8"));
      const categories = readTopCategories(document);
      await crawler.addRequests(categories.map(x => getCategoryProducts(country, x)));
    },
    /** @param {HttpCrawlingContext} ctx */
    async category({ json, request, crawler, log }) {
      const { country, category, pageIndex, pageSize } = request.userData;
      const { end, max } = json.results[0].metadata;
      log.debug("Category pagination", { category, pageIndex, end, max });

      if (pageIndex === 0 && end < max) {
        // We have more products to process
        await crawler.addRequests(Array.from(categoryPagination(country, category, { max, pageSize })));
      }

      // The API response mixes PRODUCT items with "breakouts" like PLANNER and
      // LOGIN_REMINDER (see getCategoryProducts types.breakouts). Only PRODUCT
      // items have a `product` payload that toProducts can consume.
      const products = json.results[0].items.flatMap(toProducts);

      // We push all data at once to avoid hitting the Apify API rate limit.
      // Dataset.pushData splits the array into chunks below the API payload limit.
      stats.add("items", products.length);
      await rawData.pushData(json.results[0].items);
      await Dataset.pushData(products);
    }
  });
}

export async function main() {
  rollbar.init();

  const { maxRequestRetries, country = "cz", type = ActorType.Full, urls } = await getInput();

  if (process.env.DEBUG) {
    log.setLevel(LogLevel.DEBUG);
  }

  const stats = await withPersistedStats({
    items: 0,
    totalCount: 0,
    failed: 0
  });

  const rawData = await Dataset.open("raw");

  const crawler = new HttpCrawler({
    maxRequestsPerMinute: 600,
    maxRequestRetries,
    additionalMimeTypes: ["application/json"],
    requestHandler: defRouter({ country, stats, rawData }),
    async failedRequestHandler({ request }, error) {
      stats.inc("failed");
      log.error(`failed request ${request.url}`, error);
    }
  });

  const requests = urls?.length ? urls : [{ url: startUrl(country), label: "start" }];

  log.debug("Starting IKEA crawler", { country, type, urls: requests });
  await crawler.run(requests);

  await Promise.all([stats.save(true), uploadToKeboola(`ikea_${country}`)]);
}
