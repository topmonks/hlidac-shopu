import { HttpCrawler } from "@crawlee/http";
import { withPersistedStats } from "@hckr_/apify-persistent-stats";
import { ActorType } from "@hlidac-shopu/actors-common/actor-type.js";
import { getInput } from "@hlidac-shopu/actors-common/crawler.js";
import { uploadToKeboola } from "@hlidac-shopu/actors-common/keboola.js";
import { saveUniqProducts } from "@hlidac-shopu/actors-common/product.js";
import rollbar from "@hlidac-shopu/actors-common/rollbar.js";
import { Actor, LogLevel, log } from "apify";
import { isBlackFridayVariant, variantPrices } from "./pricing.js";

// notino.sk 403s every HTML page on datacenter IPs, so the products come from the JSON APIs (see README)
/** @enum {string} */
const Labels = {
  CATEGORY: "CATEGORY",
  LISTING: "LISTING",
  PRICES: "PRICES",
  COUNT: "COUNT"
};

const BASE_URL = "https://www.notino.cz";
const BASE_URL_SK = "https://www.notino.sk";
// the real top categories of the menu, without the overlapping ones like "Akce" or "Muži"
const TOP_CATEGORIES = {
  CZ: [
    "parfemy",
    "kosmetika/dekorativni-kosmetika",
    "kosmetika/vlasova-kosmetika",
    "kosmetika/pletova-kosmetika",
    "kosmetika/telova-kosmetika",
    "pece-o-zuby",
    "zdravi",
    "bytove-parfemy",
    "elektronika"
  ],
  SK: [
    "parfemy",
    "kozmetika/dekorativna-kozmetika",
    "kozmetika/vlasova-kozmetika",
    "kozmetika/pletova-kozmetika",
    "kozmetika/telova-kozmetika",
    "starostlivost-o-zuby",
    "zdravie",
    "bytove-parfemy",
    "elektro"
  ]
};
// the smallest top category (~1300 items), for the TEST type
const TEST_CATEGORY = { CZ: "pece-o-zuby", SK: "starostlivost-o-zuby" };
// the listing API returns at most 12000 products of a category, the children of a full one cover it
const LISTING_LIMIT = 12000;
// "Nejnovější": the default order shifts between pages, so products repeat and others are missed
const SORT_NEWEST = 8;
// the product API takes max 20 IDs per vpProductByIds and rejects too many aliases (5 work, 10 fail)
const IDS_PER_ALIAS = 20;
const PRICES_BATCH_SIZE = 100;

/** @enum {string} */
const Country = {
  CZ: "CZ",
  SK: "SK"
};

/**
 * @param {Country} country
 */
function getRootUrl(country) {
  return !country || country === Country.CZ ? BASE_URL : BASE_URL_SK;
}

/**
 * @param {string} rootUrl e.g. https://www.notino.sk
 * @param {Object} body body of the listing API
 * @param {string} uniqueKey
 * @param {Object} userData
 */
function listingRequest(rootUrl, body, uniqueKey, userData) {
  return {
    url: `${rootUrl}/api/navigation/navigation/${new URL(rootUrl).host.replace("www.", "")}`,
    method: "POST",
    payload: JSON.stringify({ pageSize: 24, ...body }),
    headers: { "content-type": "application/json", origin: rootUrl, referer: `${rootUrl}/` },
    uniqueKey,
    userData
  };
}

/**
 * @param {string} rootUrl e.g. https://www.notino.sk
 * @param {string} urlPart e.g. pece-o-zuby
 * @param {string[]} path names of the parent categories
 */
function categoryRequest(rootUrl, urlPart, path) {
  const body = { urlPart, include: { navigationTree: true, listing: true } };
  return listingRequest(rootUrl, body, `category:${urlPart}`, { label: Labels.CATEGORY, urlPart, path });
}

/**
 * The node of the requested category: by its URL, or the deepest node the API marks as selected.
 * @param {Object[]} nodes `navigationTree` of the listing API
 * @param {string} url e.g. /zubne-pasty/
 */
function findCategoryNode(nodes, url) {
  for (const node of nodes ?? []) {
    const found = findCategoryNode(node.subNodes, url);
    if (found) return found;
    if (node.url === url || node.isSelected) return node;
  }
}

/**
 * One POST to the product API for up to PRICES_BATCH_SIZE variants.
 * @param {string} rootUrl e.g. https://www.notino.sk
 * @param {{ id: string, category: string }[]} variants
 */
function pricesRequest(rootUrl, variants) {
  const ids = variants.map(variant => variant.id);
  const fields = [];
  for (let i = 0; i < ids.length; i += IDS_PER_ALIAS) {
    const chunk = JSON.stringify(ids.slice(i, i + IDS_PER_ALIAS));
    fields.push(
      `c${i}: vpProductByIds(ids: ${chunk}) { id url name fullAnnotation canBuy imageUrl brand { name } price { value currency } attributes }`
    );
  }
  return {
    url: `${rootUrl}/api/product/`,
    method: "POST",
    payload: JSON.stringify({ query: `query { ${fields.join(" ")} }` }),
    headers: { "content-type": "application/json", origin: rootUrl, referer: `${rootUrl}/` },
    uniqueKey: `prices:${ids.join(",")}`,
    userData: { label: Labels.PRICES, variants }
  };
}

/**
 * @param {Object} variant `VpProduct` from the product API
 * @param {string} category
 * @param {string} rootUrl e.g. https://www.notino.sk
 */
function apiProduct(variant, category, rootUrl) {
  // the master variant's URL has no /p-<id>/, the page URLs always have it
  const path = /\/p-\d+\/$/.test(variant.url) ? variant.url : `${variant.url}p-${variant.id}/`;
  const { currentPrice, originalPrice, currency } = variantPrices(variant);
  // fullAnnotation repeats the gender of perfumes: "toaletná voda pre ženy pre ženy 100 ml"
  const annotation = (variant.fullAnnotation ?? "").replace(/(\S+(?: \S+){0,2}) \1(?= |$)/g, "$1");
  return {
    itemId: variant.id,
    itemUrl: `${rootUrl}${path}`,
    itemName: `${variant.brand?.name ?? ""} ${variant.name ?? ""} ${annotation}`.replace(/ {2,}/g, " ").trim(),
    discounted: originalPrice !== null,
    currentPrice,
    originalPrice,
    currency,
    img: variant.imageUrl ? `https://cdn.notinoimg.com/detail_main_lq/${variant.imageUrl}` : null,
    category,
    inStock: true
  };
}

async function main() {
  log.info("ACTOR - start");

  const processedIds = await Actor.useState("processedIds", {});
  // variant ID -> deepest category path it was listed in, e.g. "Zuby/Zubní pasty/Bělicí pasty"
  const variantCategories = await Actor.useState("variantCategories", {});

  rollbar.init();

  const {
    debug,
    development,
    proxyGroups,
    maxRequestRetries,
    country = Country.CZ,
    type = ActorType.Full
  } = await getInput();

  if (development || debug) {
    log.setLevel(LogLevel.DEBUG);
  }

  const stats = await withPersistedStats({
    categories: 0,
    items: 0,
    pages: 0,
    itemsDuplicity: 0,
    crawledProducts: 0,
    JSON: 0,
    failed: 0,
    partlyFailed: 0,
    notBlackFriday: 0
  });

  const onlyBlackFriday = type === ActorType.BlackFriday;
  /** @param {Object} variant `VpProduct` from the product API */
  const keepVariant = variant => {
    if (!onlyBlackFriday || isBlackFridayVariant(variant)) return true;
    stats.inc("notBlackFriday");
    return false;
  };

  const rootUrl = getRootUrl(country);

  const proxyConfiguration = await Actor.createProxyConfiguration({
    groups: proxyGroups,
    useApifyProxy: !development
  });

  const crawler = new HttpCrawler({
    proxyConfiguration,
    maxRequestsPerMinute: 600,
    maxRequestRetries,
    requestHandlerTimeoutSecs: 120,
    useSessionPool: true,
    persistCookiesPerSession: true,
    sessionPoolOptions: {
      maxPoolSize: 600
    },
    ignoreSslErrors: true,
    additionalMimeTypes: ["application/json"],
    preNavigationHooks: [
      (_ctx, gotOptions) => {
        // Cloudflare 403s Safari/Firefox headers sent with got-scraping's Chrome-like TLS
        gotOptions.headerGeneratorOptions = { browsers: ["chrome"] };
      }
    ],
    async requestHandler({ request, body, addRequests }) {
      const label = request.userData.label;
      log.info(`Processing ${request.url}, ${label}`);
      const data = JSON.parse(body.toString());
      switch (label) {
        case Labels.CATEGORY: {
          const { urlPart, path } = request.userData;
          const node = findCategoryNode(data.navigationTree, `/${urlPart}/`);
          if (!node) throw new Error(`Category ${urlPart} is missing in its navigationTree`);
          stats.inc("categories");
          // some names come with a trailing line break, e.g. "Zdravie\r\n"
          const nodePath = [...path, node.name.trim()];
          const children = (node.subNodes ?? []).filter(
            child => child.url?.startsWith("/") && !child.url.includes("?")
          );
          await addRequests(
            children.map(child => categoryRequest(rootUrl, child.url.replace(/^\/|\/$/g, ""), nodePath))
          );
          const { numberOfProducts, numberOfPages } = data.listing ?? {};
          if (numberOfProducts >= LISTING_LIMIT && !children.length) {
            log.warning(`Category ${urlPart} has ${numberOfProducts} products and no subcategories, skipping it`);
          }
          if (!numberOfProducts || numberOfProducts >= LISTING_LIMIT) break;
          const pages = [];
          for (let page = 1; page <= numberOfPages; page++) {
            const filter = {
              page,
              sortBy: SORT_NEWEST,
              navigationValues: node.filters ?? data.defaultNavigationValues
            };
            const listingBody = { urlPart, include: { listing: true }, filter };
            pages.push(
              listingRequest(rootUrl, listingBody, `listing:${urlPart}:${page}`, {
                label: Labels.LISTING,
                path: nodePath
              })
            );
          }
          stats.add("pages", pages.length);
          await addRequests(pages);
          break;
        }
        case Labels.LISTING: {
          const path = request.userData.path.join("/");
          const depth = request.userData.path.length;
          // a 4xx other than 401/403/429 reaches the handler, so don't read it as an empty page
          if (!data.listing) throw new Error(`No listing in ${request.uniqueKey}`);
          for (const product of data.listing.products) {
            if (product.isSponsored) continue;
            for (const id of new Set([product.id, ...(product.variants ?? []).map(variant => variant.id)])) {
              const known = variantCategories[id];
              if (!known || known.split("/").length < depth) variantCategories[id] = path;
            }
          }
          break;
        }
        case Labels.PRICES: {
          if (!data.data) throw new Error(`Product API failed: ${JSON.stringify(data.errors)}`);
          // a failed alias comes back as null next to `errors`; on the last try keep the rest
          if (data.errors?.length) {
            if (request.retryCount < maxRequestRetries) {
              throw new Error(`Product API partly failed: ${JSON.stringify(data.errors)}`);
            }
            log.warning(`Product API partly failed, saving the rest: ${JSON.stringify(data.errors)}`);
            stats.inc("partlyFailed");
          }
          const categories = new Map(request.userData.variants.map(variant => [variant.id, variant.category]));
          const products = Object.values(data.data)
            .flat()
            .filter(variant => variant?.canBuy && keepVariant(variant))
            .map(variant => apiProduct(variant, categories.get(variant.id), rootUrl));
          stats.add("JSON", products.length);
          stats.add("crawledProducts", products.length);
          await saveUniqProducts({ products, stats, processedIds });
          break;
        }
        case Labels.COUNT:
          if (!data.listing) throw new Error(`No listing in ${request.uniqueKey}`);
          stats.add("items", data.listing.numberOfProducts);
          break;
      }
    },
    // Notino soft-blocks flagged IPs with 403. Retire the session so the retry uses a fresh IP
    // instead of hammering a burnt one.
    async errorHandler({ session, response }) {
      if (response?.statusCode === 403) session?.retire();
    },
    async failedRequestHandler({ request }, error) {
      log.error(`Request ${request.url} failed multiple times`, error);
      stats.inc("failed");
    }
  });

  log.info("Crawling start");
  let startingRequests;
  switch (type) {
    case ActorType.Count:
      // products, not variants: a product has ~1.5 variants
      startingRequests = TOP_CATEGORIES[country].map(urlPart =>
        listingRequest(rootUrl, { urlPart, include: { listing: true } }, `count:${urlPart}`, { label: Labels.COUNT })
      );
      break;
    case ActorType.Test:
      startingRequests = [categoryRequest(rootUrl, TEST_CATEGORY[country], [])];
      break;
    default:
      startingRequests = TOP_CATEGORIES[country].map(urlPart => categoryRequest(rootUrl, urlPart, []));
  }
  await crawler.run(startingRequests);
  const variants = Object.entries(variantCategories).map(([id, category]) => ({ id, category }));
  if (variants.length) {
    const priceRequests = [];
    for (let i = 0; i < variants.length; i += PRICES_BATCH_SIZE) {
      priceRequests.push(pricesRequest(rootUrl, variants.slice(i, i + PRICES_BATCH_SIZE)));
    }
    log.info(`Pricing ${variants.length} variants in ${priceRequests.length} requests`);
    await crawler.run(priceRequests, { purgeRequestQueue: false });
  }

  log.info("Crawling finished.");

  const tableName = `notino${
    country === Country.CZ ? "" : `_${country.toLowerCase()}`
  }${type === ActorType.BlackFriday ? "_bf" : ""}`;

  await stats.save(true);

  if (!development && type !== ActorType.Count) {
    await uploadToKeboola(tableName);
  }

  log.info("Finished.");
}

await Actor.main(main);
