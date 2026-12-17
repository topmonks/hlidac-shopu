/**
 * @typedef {Object} Category
 * @property {number} id
 * @property {number} occurrence
 * @property {number} position
 * @property {string} name
 * @property {boolean} aboveAverage
 * @property {string=} templateName
 * @property {string} link
 * @property {number} companyId
 * @property {number} parentId
 * @property {number[]} children
 */

/**
 * @param {{categoryId: number, categoriesById: Object.<string, Category>}}
 * @returns {string[]}
 */
function getBreadCrumbs({ categoryId, categoriesById }) {
  const breadcrumbs = [];
  while (categoriesById[categoryId]) {
    const category = categoriesById[categoryId];
    breadcrumbs.push(category.name);
    categoryId = category.parentId;
  }
  breadcrumbs.reverse();
  return breadcrumbs;
}

/**
 * @typedef {Object} Item
 * @property {number} productId
 * @property {string[]=} images
 * @property {string} name
 * @property {string} slug
 * @property {{amount: number, currency: string}} price
 * @property {{amount: number, currency: string}=} pricePerUnit
 * @property {{type: string, silent: boolean, price: {amount: number}, pricePerUnit?: {amount: number}}[]} sales
 * @property {string} textualAmount
 */

/**
 * @typedef {Object} ProductItem
 * @property {string | null} img
 * @property {number} itemId
 * @property {string} itemUrl
 * @property {string} itemName
 * @property {boolean} discounted
 * @property {number | null} currentPrice
 * @property {number | null} currentUnitPrice
 * @property {string | null} currency
 * @property {boolean} useUnitPrice
 * @property {number=} originalPrice
 * @property {number | null} originalUnitPrice
 * @property {number} mainCategoryId
 * @property {string} breadcrumbs
 */

/**
 * @param {{item: Item, categoriesById: Object.<string, Category>}}
 * @returns {ProductItem}
 */
export function normalizeItem({ item, categoriesById }) {
  const breadCrumbs = getBreadCrumbs({
    categoryId: item.mainCategoryId,
    categoriesById
  });
  const result = {
    img: item.images?.[0] ?? null,
    itemId: item.productId ?? null,
    itemUrl: `https://www.rohlik.cz/${item.productId}-${item.slug}`,
    itemName: item.name,
    discounted: false,
    currentPrice: item.price?.amount ?? null,
    currentUnitPrice: item.pricePerUnit?.amount ?? null,
    currency: item.price?.currency ?? null,
    useUnitPrice: item.textualAmount?.includes("cca"),
    category: breadCrumbs.join(" > ")
  };
  // welcome price is shown to every logged-out visitor, expiration/multipack apply only to some pieces or amounts
  // price.amount is sometimes already the sale price, sale.originalPrice is the stable pre-sale price
  const originalOf = s => s.originalPrice?.amount ?? result.currentPrice;
  const sales = item.sales.filter(
    s => (["sale", "longtermAction"].includes(s.type) || s.welcomePrice) && s.price?.amount < originalOf(s)
  );
  const sale = sales.toSorted((a, b) => a.price.amount - b.price.amount)[0];
  if (sale) {
    if (!sale.silent) {
      // a welcome price stacks on a longtermAction and its originalPrice is the already discounted price
      result.originalPrice = Math.max(...sales.map(originalOf));
      result.originalUnitPrice =
        result.originalPrice === result.currentPrice
          ? result.currentUnitPrice
          : Math.round(((sale.pricePerUnit?.amount * result.originalPrice) / sale.price.amount) * 100) / 100 || null;
    }
    result.currentPrice = sale.price.amount;
    result.currentUnitPrice = sale.pricePerUnit?.amount ?? null;
    result.discounted = true;
  }
  return result;
}
