export const rootUrl = "https://globusonline.cz";

/**
 * Parse a price string like "3.900000" or "3900.00" into a plain number.
 * globusonline.cz stores prices as strings with six decimal places.
 */
function parsePrice(s) {
  if (s == null) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Map one product node from the urqlState `products` query to the output row.
 * @param {object} p product node
 * @param {string} categoryName human-readable category label for the row
 */
export function extractProduct(p, categoryName) {
  if (!p || p.isSellingDenied) return null;
  const price = p.price ?? {};
  const currentPrice = parsePrice(price.priceWithVat);
  if (currentPrice == null) return null;

  const originalPrice = parsePrice(price.globusOriginalPrice);
  const discounted = originalPrice != null && originalPrice > currentPrice;
  const currentUnitPrice = parsePrice(price.baseComparisonPrice);
  // Products sold by weight ("cca 300 g") are WEIGHT_PIECE; their price is per piece, unit price per kg.
  const useUnitPrice = p.productArticleType === "WEIGHT_PIECE";
  // The source has no original per-kg price, so scale the current one by the discount ratio.
  const originalUnitPrice =
    useUnitPrice && discounted && currentUnitPrice != null
      ? Math.round((originalPrice / currentPrice) * currentUnitPrice * 100) / 100
      : null;

  return {
    itemId: p.id != null ? String(p.id) : p.uuid,
    itemName: p.fullName ?? p.name,
    itemUrl: `${rootUrl}${p.slug}`,
    img: p.mainImage?.url ?? null,
    currentPrice,
    originalPrice: discounted ? originalPrice : null,
    currentUnitPrice,
    originalUnitPrice,
    useUnitPrice,
    discounted,
    currency: "CZK",
    category: categoryName,
    inStock: p.availability?.status === "InStock"
  };
}
