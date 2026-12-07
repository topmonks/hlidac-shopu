import { cleanPrice, registerShop } from "../helpers.mjs";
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
// done before the content script runs, so anchor on the wrapper that stays (#3726).
const wrapperSelector = ".crosschannel-wrapper-new";
const loaderSelector = ".crosschannel";

export class Tchibo extends AsyncShop {
  get injectionPoint() {
    return document.querySelector(wrapperSelector) ? ["beforeend", wrapperSelector] : ["afterend", loaderSelector];
  }

  get waitForSelector() {
    return `${wrapperSelector}, ${loaderSelector}`;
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
