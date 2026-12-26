import { cleanPriceText } from "@hlidac-shopu/lib/parse.mjs";

const baseUrl = "https://www.smarty.cz";

export function parseItems(document) {
  return Array.from(document.querySelectorAll(`.productList-item`)).map(el => {
    const productJson = JSON.parse(el.getAttribute(`data-gaItem`));
    const crossedPrice = el.querySelector(`.font-crossed`);
    return {
      itemId: el.getAttribute(`data-id`),
      itemUrl: `${baseUrl}${el.getAttribute(`data-url`)}`,
      itemName: productJson.name,
      currentPrice: productJson.fullPrice,
      originalPrice: crossedPrice && parseFloat(cleanPriceText(crossedPrice.textContent)),
      currency: `CZK`,
      img: el.querySelector(`picture img`)?.getAttribute(`src`),
      inStock: productJson.available.includes(`Skladem`)
    };
  });
}
