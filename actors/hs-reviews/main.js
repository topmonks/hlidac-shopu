import { promisify } from "node:util";
import zlib from "node:zlib";
import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { HttpCrawler } from "@crawlee/http";
import { parseHTML } from "@hlidac-shopu/actors-common/dom.js";
import rollbar from "@hlidac-shopu/actors-common/rollbar.js";
import { Actor, Dataset, log } from "apify";
import * as csv from "csv-parse/sync";
import jwt from "jsonwebtoken";

/** @typedef { import("@crawlee/http").RequestHandler } HandleRequest */
/** @typedef { import("schema-dts").UserReview } UserReview */
/** @typedef { import("schema-dts").InteractionCounter } InteractionCounter */

const gunzip = promisify(zlib.gunzip);

/**
 * @param {Document} document
 * @returns {{ reviewCount: number, ratingValue: number }}
 */
function appleRating(document) {
  const app = Array.from(document.querySelectorAll('script[type="application/ld+json"]'))
    .map(x => JSON.parse(x.textContent))
    .find(x => x["@type"] === "SoftwareApplication");
  const rating = app?.aggregateRating;
  if (!rating?.reviewCount || !rating.ratingValue) throw new Error("Apple: aggregateRating not found");
  return rating;
}

/**
 * @param {Document[]} documents App Store pages, one per platform
 * @returns {InteractionCounter[]}
 */
function appleStats(documents) {
  // Mac and iOS views count ratings separately but share reviews, so a sum would double count
  const rating = documents.map(appleRating).toSorted((a, b) => b.reviewCount - a.reviewCount)[0];
  return [
    {
      "@context": "https://schema.org",
      "@type": "InteractionCounter",
      "interactionType": "https:/schema.org/ReviewAction",
      "interactionService": {
        "@type": "WebSite",
        "name": "Mac App Store",
        "url": "https://apps.apple.com/cz/app/hl%C3%ADda%C4%8D-shop%C5%AF/id1488295734?l=cs#?platform=mac"
      },
      "userInteractionCount": rating.reviewCount,
      "ratingValue": rating.ratingValue,
      "subjectOf": {
        "@type": "WebApplication",
        "url": "https://www.hlidacshopu.cz/"
      }
    }
  ];
}

const APPLE_APP_ID = "1488295734";

/**
 * @param {string} period
 * @param {number} downloads
 * @returns {InteractionCounter}
 */
function appleDownloadsCounter(period, downloads) {
  return {
    "@context": "https://schema.org",
    "@type": "InteractionCounter",
    "interactionType": "https:/schema.org/InstallAction",
    "interactionService": {
      "@type": "WebSite",
      "name": "Apple App Store",
      "url": "https://apps.apple.com/cz/app/hl%C3%ADda%C4%8D-shop%C5%AF/id1488295734?l=cs#?platform=mac"
    },
    "disambiguatingDescription": period,
    "userInteractionCount": downloads,
    "subjectOf": {
      "@type": "WebApplication",
      "url": "https://www.hlidacshopu.cz/"
    }
  };
}

const APPLE_VENDOR_NUMBER = "85389739";
// Product types of first-time downloads, the rest are updates (7, F7) and re-downloads (3, 3F, F3)
const APPLE_FIRST_DOWNLOADS = new Set(["1", "1F", "1T", "F1"]);

/**
 * First-time downloads of the app in one Sales report.
 * @param {string} applePK
 * @param {"YEARLY" | "MONTHLY"} frequency
 * @param {string} reportDate "2025" or "2026-11"
 * @returns {Promise<number>}
 */
async function appleFirstDownloads(applePK, frequency, reportDate) {
  const params = new URLSearchParams({
    "filter[frequency]": frequency,
    "filter[reportDate]": reportDate,
    "filter[reportSubType]": "SUMMARY",
    "filter[reportType]": "SALES",
    "filter[vendorNumber]": APPLE_VENDOR_NUMBER
  });
  const response = await fetch(`https://api.appstoreconnect.apple.com/v1/salesReports?${params}`, {
    headers: { Authorization: `Bearer ${createAppleJWT(applePK)}` }
  });
  // Apple answers 404 for a period without sales or a report it has not finished yet
  if (response.status === 404) {
    log.warning(`Apple: no ${frequency} sales report for ${reportDate}`);
    return 0;
  }
  if (!response.ok) throw new Error(`App Store Connect ${response.status} ${reportDate}: ${await response.text()}`);

  const text = await response
    .arrayBuffer()
    .then(gunzip)
    .then(x => x.toString());
  const rows = csv.parse(text, { columns: true, delimiter: "\t" });
  return rows
    .filter(x => x["Apple Identifier"] === APPLE_APP_ID && APPLE_FIRST_DOWNLOADS.has(x["Product Type Identifier"]))
    .reduce((acc, x) => acc + Number(x.Units), 0);
}

/**
 * First-time downloads since the app was released in 2019, up to the end of last month.
 * @param {string} applePK
 * @returns {Promise<number>}
 */
async function appleDownloadsSince2019(applePK) {
  const now = new Date();
  const thisYear = now.getFullYear();
  let downloads = 0;
  for (let year = 2019; year < thisYear; year++) {
    downloads += await appleFirstDownloads(applePK, "YEARLY", String(year));
  }
  for (let month = 1; month <= now.getMonth(); month++) {
    downloads += await appleFirstDownloads(applePK, "MONTHLY", `${thisYear}-${String(month).padStart(2, "0")}`);
  }
  if (!downloads) throw new Error("Apple: no first-time downloads found in the sales reports");
  log.info(`Apple: ${downloads} first-time downloads since 2019`);
  return downloads;
}

/**
 * @param {{ reviewerName: string, date: string, title: string, contents: string, rating: number }} review
 * @returns {UserReview}
 */
function appleReview(review) {
  return {
    "@context": "https://schema.org",
    "@type": "UserReview",
    "author": {
      "@type": "Person",
      "name": review.reviewerName
    },
    "datePublished": review.date,
    "name": review.title,
    "reviewBody": review.contents,
    "reviewRating": {
      "@type": "Rating",
      "bestRating": 5,
      "ratingValue": review.rating,
      "worstRating": 1
    },
    "url": "https://apps.apple.com/cz/app/hl%C3%ADda%C4%8D-shop%C5%AF/id1488295734?l=cs#?platform=mac",
    "itemReviewed": {
      "@type": "WebApplication",
      "url": "https://www.hlidacshopu.cz/"
    }
  };
}

/**
 * @param {Document[]} documents App Store pages, one per platform
 * @returns {UserReview[]}
 */
function appleReviews(documents) {
  // Reviews sit deep in page shelves and repeat across shelves and platforms, so collect them by id
  const reviews = new Map();
  for (const document of documents) {
    const data = document.querySelector("#serialized-server-data")?.textContent;
    if (!data) throw new Error("Apple: serialized-server-data not found");
    JSON.parse(data, (key, value) => {
      if (value?.$kind === "Review") reviews.set(value.id, value);
      return value;
    });
  }
  return Array.from(reviews.values()).map(appleReview);
}

/**
 * @param {Array} review [id, [name, image], rating, body, [createdSeconds, nanos], ...]
 * @returns {UserReview}
 */
function googleReview(review) {
  const [id, [name, image], rating, body, [createdSeconds]] = review;
  return {
    "@context": "https://schema.org",
    "@type": "UserReview",
    "@id": id,
    "author": {
      "@type": "Person",
      name,
      // The reviews page builds bigger avatars by replacing "s40" in the URL
      "image": image?.replace(/=s\d+/, "=s40")
    },
    "datePublished": new Date(createdSeconds * 1000).toISOString(),
    "reviewBody": body,
    "reviewRating": {
      "@type": "Rating",
      "bestRating": 5,
      "ratingValue": rating,
      "worstRating": 1
    },
    "url": "https://chrome.google.com/webstore/detail/hl%C3%ADda%C4%8D-shop%C5%AF/plmlonggbfebcjelncogcnclagkmkikk",
    "itemReviewed": {
      "@type": "WebApplication",
      "url": "https://www.hlidacshopu.cz/"
    }
  };
}

/**
 * @param {string} html Chrome Web Store reviews page
 * @returns {UserReview[]}
 */
function googleReviews(html) {
  // First page only (10 per language), the rest needs Google's internal batchexecute API
  const json = html.match(/AF_initDataCallback\(\{key: 'ds:1'.*?data:(.*?), sideChannel/s)?.[1];
  if (!json) throw new Error("Chrome Web Store: reviews data not found");
  return (JSON.parse(json)[1] ?? []).map(googleReview);
}

/**
 * @param {string} text "1,234" or "1.2K"
 * @returns {number}
 */
function parseCount(text) {
  const n = parseFloat(text.replace(/,/g, ""));
  return Math.round(text.toUpperCase().endsWith("K") ? n * 1000 : n);
}

/**
 * @param {string} html
 * @param {string} url final URL after redirects, for the error message
 * @returns {InteractionCounter[]}
 */
function googleStats(html, url) {
  // Google serves two page variants: "40,000 users" and "40K</span> users"
  const downloads = html.match(/([\d,.]+K?)\+?(?:\s|<[^>]*>)*users/)?.[1];
  const reviews = html.match(/([\d,.]+K?) ratings/)?.[1];
  const average = html.match(/Average rating ([\d.]+) out of 5/)?.[1];
  if (!downloads || !reviews || !average) throw new Error(`Chrome Web Store: users or ratings not found on ${url}`);
  return [
    {
      "@context": "https://schema.org",
      "@type": "InteractionCounter",
      "interactionType": "https:/schema.org/InstallAction",
      "interactionService": {
        "@type": "WebSite",
        "name": "Chrome Web Store",
        "url": "https://chrome.google.com/webstore/detail/hl%C3%ADda%C4%8D-shop%C5%AF/plmlonggbfebcjelncogcnclagkmkikk"
      },
      "userInteractionCount": parseCount(downloads),
      "subjectOf": {
        "@type": "WebApplication",
        "url": "https://www.hlidacshopu.cz/"
      }
    },
    {
      "@context": "https://schema.org",
      "@type": "InteractionCounter",
      "interactionType": "https:/schema.org/ReviewAction",
      "interactionService": {
        "@type": "WebSite",
        "name": "Chrome Web Store",
        "url": "https://chrome.google.com/webstore/detail/hl%C3%ADda%C4%8D-shop%C5%AF/plmlonggbfebcjelncogcnclagkmkikk"
      },
      "userInteractionCount": parseCount(reviews),
      "ratingValue": Number(average),
      "subjectOf": {
        "@type": "WebApplication",
        "url": "https://www.hlidacshopu.cz/"
      }
    }
  ];
}

/**
 * @param {*} json AMO API addon detail
 * @returns {InteractionCounter[]}
 */
function firefoxStats(json) {
  const downloads = json.average_daily_users;
  const reviews = json.ratings?.count;
  const average = json.ratings?.average;
  if (!downloads || !reviews || !average) throw new Error("Firefox: average_daily_users or ratings not found");
  return [
    {
      "@context": "https://schema.org",
      "@type": "InteractionCounter",
      "interactionType": "https:/schema.org/InstallAction",
      "interactionService": {
        "@type": "WebSite",
        "name": "Firefox Browser Add-ons",
        "url": "https://addons.mozilla.org/en-US/firefox/addon/hl%C3%ADda%C4%8D-shop%C5%AF/"
      },
      "userInteractionCount": downloads,
      "subjectOf": {
        "@type": "WebApplication",
        "url": "https://www.hlidacshopu.cz/"
      }
    },
    {
      "@context": "https://schema.org",
      "@type": "InteractionCounter",
      "interactionType": "https:/schema.org/ReviewAction",
      "interactionService": {
        "@type": "WebSite",
        "name": "Firefox Browser Add-ons",
        "url": "https://addons.mozilla.org/en-US/firefox/addon/hl%C3%ADda%C4%8D-shop%C5%AF/"
      },
      "userInteractionCount": reviews,
      "ratingValue": average,
      "subjectOf": {
        "@type": "WebApplication",
        "url": "https://www.hlidacshopu.cz/"
      }
    }
  ];
}

/**
 * @param {Object} result
 * @returns {UserReview}
 */
function firefoxReview(result) {
  return {
    "@context": "https://schema.org",
    "@type": "UserReview",
    "@id": result.id,
    "author": {
      "@type": "Person",
      "@id": result.user.id,
      "name": result.user.name,
      "url": result.user.url
    },
    "datePublished": result.created,
    "reviewBody": result.body,
    "reviewRating": {
      "@type": "Rating",
      "bestRating": 5,
      "ratingValue": result.score,
      "worstRating": 1
    },
    "url": "https://addons.mozilla.org/en-US/firefox/addon/hl%C3%ADda%C4%8D-shop%C5%AF/reviews/",
    "itemReviewed": {
      "@type": "WebApplication",
      "url": "https://www.hlidacshopu.cz/"
    }
  };
}

/**
 * @param {*} json
 * @returns {UserReview[]}
 */
function firefoxReviews(json) {
  return json.results.map(firefoxReview);
}

/**
 * @param {S3Client} s3
 * @param {string} fileName
 * @param {string} ext
 * @param {*} data
 */
async function uploadToS3(s3, fileName, ext, data) {
  await s3.send(
    new PutObjectCommand({
      Bucket: "data.hlidacshopu.cz",
      Key: `app/${fileName}.${ext}`,
      ContentType: `application/${ext}`,
      Body: JSON.stringify(data)
    })
  );
}

/**
 *
 * @param {CloudFrontClient} cloudfront
 * @param {string} distributionId
 * @returns {Promise<void>}
 */
async function invalidateCDN(cloudfront, distributionId) {
  await cloudfront.send(
    new CreateInvalidationCommand({
      DistributionId: distributionId,
      InvalidationBatch: {
        Paths: { Items: ["/app/*"], Quantity: 1 },
        CallerReference: new Date().getTime().toString()
      }
    })
  );
}

async function saveData({ reviews, stats }) {
  const configuration = { region: "eu-central-1", maxAttempts: 3 };

  if (!process.env.AWS_ACCESS_KEY_ID) {
    if (Actor.isAtHome()) throw new Error("AWS_ACCESS_KEY_ID not set, nothing uploaded");
    log.warning("AWS_ACCESS_KEY_ID not set, skipping upload to S3");
    return;
  }

  log.info("S3: starting upload of data");
  const s3 = new S3Client(configuration);
  await Promise.all([uploadToS3(s3, "reviews", "jsonld", reviews), uploadToS3(s3, "stats", "jsonld", stats)]);
  log.info("S3: done");

  log.info("CloudFront: invalidating data in CDN");
  const cloudfront = new CloudFrontClient(configuration);
  await invalidateCDN(cloudfront, "EQYSHWUECAQC9");
  log.info("CloudFront: done");
}

/**
 * @param {string} url
 * @param {RequestInit=} init
 */
async function fetchOk(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} ${response.url}`);
  return response;
}

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const APPLE = "Apple";
const FIREFOX = "Firefox";
const FIREFOX_REVIEWS = "Firefox Reviews";
const GOOGLE = "Google";
const GOOGLE_REVIEWS = "Google Reviews";

const requests = new Map([
  [APPLE, "https://apps.apple.com/cz/app/hl%C3%ADda%C4%8D-shop%C5%AF/id1488295734?l=cs"],
  [GOOGLE, "https://chromewebstore.google.com/detail/plmlonggbfebcjelncogcnclagkmkikk?hl=en&ucbcb=1"],
  [GOOGLE_REVIEWS, "https://chromewebstore.google.com/detail/plmlonggbfebcjelncogcnclagkmkikk/reviews?ucbcb=1"],
  [FIREFOX, "https://addons.mozilla.org/api/v5/addons/addon/1013407/"],
  [FIREFOX_REVIEWS, "https://addons.mozilla.org/api/v4/ratings/rating/?addon=1013407"]
]);

function createRequestHandler() {
  /** @type {UserReview[]} */
  const reviews = [];
  /** @type {InteractionCounter[]} */
  const stats = [];
  /** @type {RequestHandler} */
  const requestHandler = async ({ crawler, request }) => {
    const { requestQueue } = crawler;
    log.info(`Handling page ${request.url}`);
    switch (request.userData.label) {
      case APPLE: {
        // Without "platform" Apple serves only the iPhone view, which misses most Mac ratings
        const documents = [];
        for (const platform of ["mac", "iphone"]) {
          const response = await fetchOk(`${request.url}&platform=${platform}`);
          documents.push(parseHTML(await response.text()).document);
        }
        const result = appleStats(documents);
        await Dataset.pushData(result);
        stats.push(...result);
        // Same pages as the stats, a separate request would be dropped as a duplicate
        const appReviews = appleReviews(documents);
        await Dataset.pushData(appReviews);
        reviews.push(...appReviews);
        break;
      }
      case GOOGLE: {
        const response = await fetchOk(request.url, {
          headers: { "User-Agent": BROWSER_USER_AGENT, "Accept-Language": "en-US" }
        });
        const result = googleStats(await response.text(), response.url);
        await Dataset.pushData(result);
        stats.push(...result);
        break;
      }
      case GOOGLE_REVIEWS: {
        // The store only lists reviews written in the page language, language-neutral ones repeat
        const byId = new Map();
        for (const lang of ["cs", "sk", "en"]) {
          const response = await fetchOk(`${request.url}&hl=${lang}`, {
            headers: { "User-Agent": BROWSER_USER_AGENT, "Accept-Language": lang }
          });
          for (const review of googleReviews(await response.text())) byId.set(review["@id"], review);
        }
        const result = Array.from(byId.values());
        await Dataset.pushData(result);
        reviews.push(...result);
        break;
      }
      case FIREFOX: {
        const json = await fetchOk(request.url).then(r => r.json());
        const result = firefoxStats(json);
        await Dataset.pushData(result);
        stats.push(...result);
        break;
      }
      case FIREFOX_REVIEWS: {
        const json = await fetchOk(request.url).then(r => r.json());
        if (json.next) {
          await requestQueue.addRequest({
            url: json.next,
            userData: { label: FIREFOX_REVIEWS }
          });
        }
        const result = firefoxReviews(json);
        await Dataset.pushData(result);
        reviews.push(...result);
        break;
      }
    }
  };

  return { reviews, stats, requestHandler };
}

/**
 * Creates JWT for Apple API request authorization
 * @param {String} applePK
 * @returns {String}
 */
function createAppleJWT(applePK) {
  return jwt.sign({}, applePK, {
    "algorithm": "ES256",
    "issuer": "69a6de74-fd57-47e3-e053-5b8c7c11a4d1",
    "expiresIn": 1000,
    "audience": "appstoreconnect-v1",
    header: {
      "alg": "ES256",
      "kid": "JHF22PT4Z8",
      "typ": "JWT"
    }
  });
}

async function main() {
  rollbar.init();

  const input = await Actor.getInput();
  const { applePK } = input ?? {};

  const failures = [];
  const { reviews, stats, requestHandler } = createRequestHandler();

  const crawler = new HttpCrawler({
    requestHandler,
    maxRequestRetries: 1,
    async failedRequestHandler({ request }, error) {
      log.error(`Request ${request.url} failed multiple times`, error);
      failures.push(`${request.userData.label}: ${error.message}`);
    }
  });

  log.info("CRAWLER: scraping reviews");
  await crawler.run(
    Array.from(requests.entries()).map(([label, url]) => ({
      url,
      userData: { label }
    }))
  );
  log.info("CRAWLER: done");

  // Partial data would drop a store from the website, the old complete data is better
  if (failures.length) {
    throw new Error(`${failures.length} source(s) failed, nothing uploaded:\n${failures.join("\n")}`);
  }

  // Apple downloads only need the key, so the rest still uploads and the run fails at the end
  if (applePK) {
    try {
      const appleDownloads = appleDownloadsCounter("2019 - now", await appleDownloadsSince2019(applePK));
      await Dataset.pushData(appleDownloads);
      stats.push(appleDownloads);
    } catch (err) {
      log.error(err.message);
      failures.push(`Apple downloads: ${err.message}`);
    }
  } else {
    log.warning("applePK not set, skipping Apple downloads");
  }

  // An empty list would overwrite good data and the website would show 0
  if (!reviews.length) throw new Error("Refusing to upload empty reviews");

  await saveData({
    reviews,
    stats
  });

  if (failures.length) {
    throw new Error(`Uploaded, but ${failures.join("\n")}`);
  }
}

await Actor.main(main);
