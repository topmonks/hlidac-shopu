import { HttpCrawler, useState } from "@crawlee/http";
import { ActorType } from "@hlidac-shopu/actors-common/actor-type.js";
import { getInput, restPageUrls } from "@hlidac-shopu/actors-common/crawler.js";
import { parseHTML } from "@hlidac-shopu/actors-common/dom.js";
import { uploadToKeboola } from "@hlidac-shopu/actors-common/keboola.js";
import { saveUniqProducts } from "@hlidac-shopu/actors-common/product.js";
import rollbar from "@hlidac-shopu/actors-common/rollbar.js";
import { withPersistedStats } from "@hckr_/apify-persistent-stats";
import { Actor, log } from "apify";

const web = "https://www.lekarna.cz";

function parsePrice(text) {
  return parseFloat(text?.replace("Kč", "").replace(/\s/g, ""));
}

export function extractItems(products) {
  return Array.from(products)
    .map(item => {
      const itemHeader = item.querySelector("a[data-datalayer]");
      const itemOriginalPrice = item.querySelector('[data-test="product-card-price-old"]');
      const originalPrice = itemOriginalPrice ? parsePrice(itemOriginalPrice.textContent) : null;

      const itemJsonObject = JSON.parse(itemHeader.dataset.datalayer);
      const [product] = itemJsonObject.ecommerce.products;
      const currentPrice = parseFloat(product.price_with_tax);
      const itemUrl = itemHeader.getAttribute("href");
      const itemImgUrl = item.querySelector("picture img").getAttribute("src");

      const couponPrice = parsePrice(
        item.querySelector('[data-test="product-card-code-offer"] > span:last-child')?.textContent
      );

      if (parseFloat(product.price) <= 0) {
        return log.debug(`Skip product without price [${product.name}]`);
      }
      const finalPrice = couponPrice || currentPrice;
      const finalOriginalPrice = couponPrice ? (originalPrice ?? currentPrice) : originalPrice;
      return {
        itemId: product.id,
        itemName: product.name,
        itemUrl: new URL(itemUrl, "https://lekarna.cz").href,
        img: itemImgUrl,
        category: product.categories,
        currentPrice: finalPrice,
        originalPrice: finalOriginalPrice,
        discounted: finalOriginalPrice > finalPrice,
        currency: "CZK",
        inStock: product.availability === "InStock"
      };
    })
    .filter(Boolean);
}

function handleStart(document) {
  return document.querySelectorAll('a[data-test="navigation-first-level-link"]').map(cat => ({
    url: cat.href,
    userData: { label: "PAGE" }
  }));
}

function handleSubCategory(document) {
  const getSubcategories = document.querySelectorAll("#snippet--subcategories a");
  const requests = [];
  for (const subCat of getSubcategories) {
    const url = subCat.href;
    if (!url.includes("?")) {
      requests.push({
        url: url.startsWith("https") ? url : `${web}${url}`,
        userData: { label: "PAGE" }
      });
    }
  }
  return requests;
}

function handlePagination({ document, request, type }) {
  const snippetListingClass = type === ActorType.Full ? "#snippet--productListing" : "#snippet--itemListing";
  const maxPage = document
    .querySelectorAll(`${snippetListingClass} ul.flex.flex-wrap.items-stretch li`)
    .at(-2)
    ?.textContent?.trim();

  return restPageUrls(maxPage, i => ({
    url: `${request.url}?strana=${i}`,
    userData: {
      label: "PAGI_PAGE",
      category: request.userData.category
    }
  }));
}

async function handleProducts({ crawler, document, type }) {
  if (type === ActorType.BlackFriday) {
    const requests = Array.from(document.querySelectorAll("a.btn-primary"), a => ({
      url: `${web}${a.href}`,
      userData: { label: "PAGE" }
    }));
    await crawler.requestQueue.addRequests(requests);
  }

  const itemListElements =
    type === ActorType.BlackFriday
      ? document.querySelectorAll(
          "#snippet--productListItems div:has(>h2>a[data-datalayer]), " +
            "#snippet--productListItems > .items-stretch:has(a[data-datalayer])" // subcategories have different layout
        )
      : document.querySelectorAll('[itemprop="itemListElement"]:has(h2):has([itemprop=url])');

  return extractItems(itemListElements);
}

/**
 * @param {Object} params
 * @param {string} params.url
 * @param {ActorType} params.type
 */
export function getInitialUrls({ url, type }) {
  if (type === ActorType.BlackFriday) {
    const bfUrl = "https://www.lekarna.cz/blackfriday/";
    return [
      {
        url: bfUrl,
        label: "PAGE",
        userData: { category: bfUrl }
      }
    ];
  } else if (type === ActorType.Test) {
    return [
      {
        url: "https://www.lekarna.cz/masazni-pripravky/",
        label: "SUB_CATEGORY"
      }
    ];
  } else {
    return [{ url, label: "START" }];
  }
}

export async function main() {
  rollbar.init();

  const processedIds = await useState("processedIds", {});

  // getInput defaults proxyGroups to CZECH_LUMINATI, which Cloudflare blocks; GERMANY passes (#3733)
  const {
    development = false,
    debug = false,
    proxyGroups,
    type = ActorType.Full
  } = await getInput({ proxyGroups: ["GERMANY"] });

  const stats = await withPersistedStats({
    urls: 0,
    pages: 0,
    items: 0,
    itemsDuplicity: 0,
    failed: 0
  });

  if (development || debug) {
    log.setLevel(log.LEVELS.DEBUG);
  }

  const proxyConfiguration = await Actor.createProxyConfiguration({
    groups: proxyGroups,
    countryCode: proxyGroups.includes("RESIDENTIAL") ? "CZ" : undefined,
    useApifyProxy: !development
  });

  const crawler = new HttpCrawler({
    proxyConfiguration,
    maxRequestsPerMinute: development ? Infinity : 400,
    async requestHandler({ body, request, crawler, log }) {
      log.info(`Processing ${request.url}`);
      const { document } = parseHTML(body.toString());
      switch (request.userData.label) {
        case "START":
          {
            const requests = handleStart(document);
            stats.add("pages", requests.length);
            await crawler.requestQueue.addRequests(requests);
            log.info(`Enqueued ${requests.length} categories`);
          }
          break;
        case "PAGE":
          {
            const subCatReqs = handleSubCategory(document);
            stats.add("pages", subCatReqs.length);
            await crawler.requestQueue.addRequests(subCatReqs, {
              forefront: true
            });
            log.info(`Enqueued ${subCatReqs.length} subcategories`);
            const paginationReqs = handlePagination({
              document,
              request,
              type
            });
            log.info(`Found ${paginationReqs.length} pagination pages.`);
            await crawler.requestQueue.addRequests(paginationReqs, {
              forefront: true
            });
            const products = await handleProducts({ crawler, document, type });
            const newProductsCount = await saveUniqProducts({
              products,
              stats,
              processedIds
            });
            stats.add("items", newProductsCount);
            log.info(`Found ${newProductsCount} new of ${products.length} products on ${request.url}`);
          }
          break;
        case "PAGI_PAGE":
          {
            const products = await handleProducts({ crawler, document, type });
            const newProductsCount = await saveUniqProducts({
              products,
              stats,
              processedIds
            });
            stats.add("items", newProductsCount);
            log.info(`Found ${newProductsCount} new of ${products.length} products on ${request.url}`);
          }
          break;
        case "SUB_CATEGORY":
          {
            log.info(`START with sub category ${request.url}`);
            const requests = handleSubCategory(document);
            stats.add("pages", requests.length);
            await crawler.requestQueue.addRequests(requests, {
              forefront: true
            });
            log.info(`Enqueued ${requests.length} subcategories`);
          }
          break;
      }
    },
    async failedRequestHandler({ request, log }, error) {
      log.error(`Request ${request.url} failed multiple times`, error);
    }
  });

  await crawler.run(getInitialUrls({ url: web, type }));
  await stats.save(true);

  const tableName = type === ActorType.BlackFriday ? "lekarna_bf" : "lekarna_cz";
  await uploadToKeboola(tableName);
}
