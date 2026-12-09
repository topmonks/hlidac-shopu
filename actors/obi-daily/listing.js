import { parseHTML } from "@hlidac-shopu/actors-common/dom.js";
import { cleanPrice } from "@hlidac-shopu/actors-common/product.js";

// NBSP, narrow NBSP and thin space become plain spaces.
export function cleanText(text) {
  return (
    text
      ?.replace(/[\u00a0\u202f\u2009]/g, " ")
      .replace(/\s+/g, " ")
      .trim() ?? null
  );
}

/** Image size the listing tiles show (300 px wide). */
const IMAGE_PROFILE = "pr07F";

/**
 * The Black Friday page renders its products from the shop's product-tile
 * API, not from the listing store. Its prices are the ones category listings
 * show: `salesUnit` is the listing's `jsonLdPreis` (per pack, not the per-m²
 * `base` price) and `crossedOut` its strike price. The API has no
 * breadcrumbs, so the category comes from the product page
 * (`productCategory`). Some products have only a relative `/p/<id>` link.
 *
 * @param {{ tiles: object[], url: string }} options `data` of a product-tile API response and its URL
 */
export function tileProducts({ tiles, url }) {
  return tiles.map(({ id, name, url: link, price, image }) => {
    const currentPrice = price.salesUnit.value;
    const originalPrice = price.crossedOut?.salesUnitPrice ?? null;
    return {
      itemId: id,
      itemUrl: new URL(link.href, url).href,
      itemName: cleanText(name),
      img: `${image.content.provider.content.baseUrl}/${image.content.id}/${IMAGE_PROFILE}/image.jpeg`,
      currency: price.currency.code,
      currentPrice,
      originalPrice,
      discounted: Boolean(originalPrice && originalPrice > currentPrice),
      // Like the listings, the tiles tell only whether a product can be ordered online.
      inStock: true,
      category: null
    };
  });
}

/**
 * The product page breadcrumb names the same categories as the listing
 * breadcrumb. Each level has one `span`; the dropdown repeats the names in
 * bare links.
 *
 * @param {string} html product page
 * @returns {string} category path, empty when the page has no breadcrumb
 */
export function productCategory(html) {
  const { document } = parseHTML(html);
  return document
    .querySelectorAll('span[data-ui-name^="breadcrumb.level"]')
    .map(span => span.textContent.trim())
    .join("/");
}

/**
 * Links of one panel of the header category menu (`/api/disc/header-v2/<country>/<language>/<id>`).
 *
 * @param {object} panel parsed header-v2 response
 * @returns {{ panels: {href: string, name: string}[], parents: string[], leaves: {href: string, name: string}[] }}
 */
export function navigationLinks(panel) {
  const links = { panels: [], parents: [], leaves: [] };
  collectLinks(panel.template, null, links);
  return links;
}

function collectLinks(node, parentType, links) {
  if (Array.isArray(node)) {
    for (const child of node) collectLinks(child, parentType, links);
    return;
  }
  if (!node || typeof node !== "object") return;
  const { href, linkPageType, text: name } = node.content ?? {};
  if (node.type === "LinkCTA" && href) {
    // Advice and magazine panels are typed (`advice_service`, `magazin`), category panels are not.
    if (href.startsWith("/api/disc/header-v2/") && !linkPageType) links.panels.push({ href, name });
    // The banner links the panel's own category, the items its children without a panel.
    else if (linkPageType === "ses" && parentType === "Banner400") links.parents.push(href);
    else if (linkPageType === "ses" && parentType === "MainNavigationItem") links.leaves.push({ href, name });
  }
  for (const value of Object.values(node)) collectLinks(value, node.type ?? parentType, links);
}

// `/parent/child/c/123` gives `child`, the first path segment of every product URL in that category.
export function categorySlug(href) {
  const segments = new URL(href, "https://www.obi.cz").pathname.split("/").filter(Boolean);
  const index = segments.indexOf("c");
  return index > 0 ? segments[index - 1] : segments[0];
}

// Product ids are 6 digits plus a Luhn check digit.
export function productId(base) {
  let sum = 0;
  const digits = String(base).split("").reverse();
  for (let i = 0; i < digits.length; i++) {
    const doubled = Number(digits[i]) * (i % 2 === 0 ? 2 : 1);
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return `${base}${(10 - (sum % 10)) % 10}`;
}

// Products whose category is missing from the menu are not listed by the shop (built-in kitchens, garden houses).
export function appTileProducts({ tiles, currency, categoryPaths }) {
  return tiles
    .map(({ id, name, url, image, priceBox, primaryReferencePrice }) => {
      const itemUrl = url.split("?")[0];
      const { base, decimal } = priceBox.primaryPrice;
      const currentPrice = cleanPrice(`${base},${decimal}`);
      // Set only on discounted tiles, in the primary price's unit: `599,- Kč / m²`.
      const originalPrice = cleanPrice(primaryReferencePrice?.text);
      return {
        itemId: id,
        itemUrl,
        itemName: cleanText(name),
        img: image ? `${image.replace(/\/[^/]+$/, "")}/${IMAGE_PROFILE}/image.jpeg` : null,
        currency,
        currentPrice,
        originalPrice,
        discounted: Boolean(originalPrice && originalPrice > currentPrice),
        // Store 000 has no stock, so like the old listings this stays true.
        inStock: true,
        category: cleanText(categoryPaths[categorySlug(itemUrl)])
      };
    })
    .filter(product => product.category && product.currentPrice);
}
