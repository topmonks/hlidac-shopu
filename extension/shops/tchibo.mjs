import { cleanPrice, registerShop, waitForHydration } from "../helpers.mjs";
import { AsyncShop } from "./shop.mjs";

// Price history is kept per article (colour, size), the `article_id` of the URL. Picking a variant
// puts it into the URL; a bare product URL shows the default article named by the JSON-LD Product.
function articleUrl() {
  if (new URL(location.href).searchParams.has("article_id")) return location.href;
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const { url } = JSON.parse(script.textContent);
      if (url?.includes("article_id=")) return new URL(url, location.href).href;
    } catch {}
  }
  return location.href;
}

// `.crosschannel` is only the loading spinner of the "reserve in store" panel: it is replaced by
// `.crosschannelpanel` once store availability loads. Coming from a listing or search, that is often
// done before the content script runs, so anchor on the wrapper that stays (#3726). The wrapper is
// `crosschannel-wrapper-new` today; match the prefix so dropping the `-new` doesn't bring the race back.
const wrapperSelector = '[class*="crosschannel-wrapper"]';
const loaderSelector = ".crosschannel";

// How often to look for a variant switch, see `scheduleRendering`. A URL comparison, not a delay.
const URL_CHECK_MS = 250;

export class Tchibo extends AsyncShop {
  get injectionPoint() {
    return document.querySelector(wrapperSelector) ? ["beforeend", wrapperSelector] : ["afterend", loaderSelector];
  }

  get waitForSelector() {
    return `${wrapperSelector}, ${loaderSelector}`;
  }

  // AsyncShop rescrapes only on childList mutations. Picking a size or colour swaps `article_id` with
  // history.replaceState and, for sizes, changes nothing but attributes, so the chart stayed on the
  // previous article. Also watch the URL, and once the buy box has settled, scrape the new article.
  async scheduleRendering({ render, cleanup, fetchData, isRendered }) {
    const update = async () => {
      if (location.href !== this.lastHref) {
        this.loaded = false;
        this.lastHref = location.href;
        this.lastData = null;
      } else if (this.loaded && !isRendered() && this.lastData) {
        // Vue replaced the subtree our chart was in; same article, so re-render without fetching.
        this.loaded = render(true, this.lastData);
        return;
      }
      if (this.loaded || this.loading) return;
      if (!document.querySelector(this.waitForSelector)) {
        cleanup();
        return;
      }
      const href = location.href;
      this.loading = true;
      try {
        const info = await this.scrape();
        if (!info) return;
        const data = await fetchData(info);
        if (location.href !== href) {
          // Another variant was picked meanwhile; its update may have bailed on `loading`.
          setTimeout(update, 0);
          return;
        }
        if (!data) {
          cleanup();
          return;
        }
        this.loaded = render(!this.firstLoad, data);
        this.firstLoad = false;
        this.lastData = data;
      } finally {
        this.loading = false;
      }
    };

    new MutationObserver(update).observe(document.body, { childList: true, subtree: true });

    let href = location.href;
    setInterval(async () => {
      if (location.href === href) return;
      href = location.href;
      // The URL changes before the buy box shows the new article's price. Listings change the URL
      // too (filters, paging) but have no buy box: don't wait up to maxWaitMs for one there.
      if (document.querySelector("#pdp-buybox")) await waitForHydration("#pdp-buybox");
      update();
    }, URL_CHECK_MS);

    await update();
  }

  async scrape() {
    const elem = document.querySelector(".pdp-buybox__add-to-cart-container");
    if (!elem) return;
    const url = articleUrl();
    const itemId = new URL(url).searchParams.get("article_id") ?? new URL(url).pathname.split("/").at(-2);
    const title = document.querySelector(".pdp-buybox__title").textContent.trim();
    // `ds-price` is Tchibo's current price markup (12/2026); `tp-price` the one before.
    const currentPrice = cleanPrice(`
      #pdp-buybox .pdp-price-display__price .ds-price-main .ds-price-number,
      #pdp-buybox .tp-price-current .tp-price-number
    `);
    // The EU "lowest price in the last 30 days" note, shown only on discounted articles.
    const originalPrice = cleanPrice(`
      #pdp-buybox .pdp-price-display__lowest-price-note .ds-price-raw,
      #pdp-buybox .pdp-price-display__lowest-price-note .tp-price-number
    `);
    const imageUrl = document.querySelector(".tp-imagegallery-main-container img")?.src;

    return { itemId, title, currentPrice, originalPrice, imageUrl, url };
  }
}

registerShop(new Tchibo(), "tchibo_cz", "tchibo_sk");
