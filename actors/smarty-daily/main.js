import { PlaywrightCrawler } from "@crawlee/playwright";
import { withPersistedStats } from "@hckr_/apify-persistent-stats";
import { ActorType } from "@hlidac-shopu/actors-common/actor-type.js";
import { getInput } from "@hlidac-shopu/actors-common/crawler.js";
import { uploadToKeboola } from "@hlidac-shopu/actors-common/keboola.js";
import Rollbar from "@hlidac-shopu/actors-common/rollbar.js";
import { Actor, log } from "apify";
import { parseHTML } from "linkedom";
import { parseItems } from "./listing.js";

const baseUrl = "https://www.smarty.cz";
const perPage = 24;

async function getBrandUrls() {
  // The sitemaps are not behind the Cloudflare challenge, so plain fetch works
  const response = await fetch(`${baseUrl}/Feed/Sitemap/Producers`);
  if (!response.ok) throw new Error(`Brand sitemap returned ${response.status}`);
  const xml = await response.text();
  const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), match => match[1]);
  // https://www.smarty.cz/Vyrobce/samsung - we wanna just these
  // https://www.smarty.cz/Vyrobce/samsung/mobilni-telefony - but not these deep urls
  const brandUrls = urls.filter(url => url.split(`/`).length === 5);
  if (!brandUrls.length) throw new Error("No brands in the sitemap");
  return brandUrls;
}

async function main() {
  Rollbar.init();

  const { development, type = ActorType.Full, proxyGroups, maxRequestRetries } = await getInput();

  const stats = await withPersistedStats({
    categories: 0, // in this actor, categories are brands
    items: 0,
    failed: 0
  });

  // Cloudflare challenges every HTTP client (#2495), only a real browser on a Czech residential IP gets through
  const proxyConfiguration = await Actor.createProxyConfiguration({
    groups: proxyGroups,
    countryCode: "CZ",
    useApifyProxy: !development
  });

  const crawler = new PlaywrightCrawler({
    proxyConfiguration,
    // About half of the navigations get a challenge even from a fresh Czech IP, a blocked one costs only ~4 kB
    maxRequestRetries: Math.max(maxRequestRetries ?? 0, 15),
    maxConcurrency: 10,
    // Big brands (Apple) have 100+ listing pages fetched one by one
    requestHandlerTimeoutSecs: 600,
    useSessionPool: true,
    persistCookiesPerSession: true,
    sessionPoolOptions: { sessionOptions: { maxErrorScore: 1 } },
    launchContext: {
      launchOptions: { args: ["--disable-blink-features=AutomationControlled"] },
      // The default HeadlessChrome user agent is always challenged
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
    },
    preNavigationHooks: [
      async ({ page }) => {
        // Residential traffic is the main cost; scripts are not needed to pass, a challenge page alone loads ~2 MB
        await page.route("**/*", route =>
          ["document", "fetch"].includes(route.request().resourceType()) ? route.continue() : route.abort()
        );
      }
    ],
    async requestHandler({ page, request }) {
      const producerId = await page.$eval(`#f_id`, el => el.value);
      const count = Number(await page.$eval(`#fCount`, el => el.value));
      const pages = Math.ceil(count / perPage);

      // Fetched from inside the page, so the requests carry the browser's fingerprint and cookies
      const listings = await page.evaluate(
        async ({ producerId, pages }) => {
          const htmls = [];
          for (let i = 1; i <= pages; i++) {
            const url = `/Products/Product/ProducerProductItems?id=${producerId}&cg=1&sort=null&page=${i}`;
            let html = null;
            // Cloudflare challenges random single requests, a retry usually passes
            for (let attempt = 0; attempt < 4 && html === null; attempt++) {
              const response = await fetch(url, { headers: { "X-Requested-With": "XMLHttpRequest" } });
              if (response.ok) html = await response.text();
              else await new Promise(resolve => setTimeout(resolve, 1000));
            }
            htmls.push(html);
          }
          return htmls;
        },
        { producerId, pages }
      );

      // Retry the whole brand on a new IP, pushing only part of it would leave holes in the price history
      if (listings.includes(null)) throw new Error(`Some listing pages of ${request.url} stayed blocked`);

      for (const html of listings) {
        const products = parseItems(parseHTML(html).document);
        stats.add(`items`, products.length);
        await Actor.pushData(products);
      }
      stats.inc(`categories`);
    },
    failedRequestHandler({ request, log }, error) {
      log.error(`Request ${request.url} failed ${request.retryCount} times`, error);
      stats.inc("failed");
    }
  });

  if (type === ActorType.Full) {
    await crawler.run(await getBrandUrls());
  } else if (type === ActorType.Test) {
    await crawler.run([`${baseUrl}/Vyrobce/samsung`]);
  } else {
    throw new Error(`Unknown actor type ${type}, supported types are ${ActorType.Full} and ${ActorType.Test}`);
  }

  await stats.save(true);

  if (!development) {
    await uploadToKeboola("smarty_cz");
  }

  log.info("Finished.");
}

await Actor.main(main);
