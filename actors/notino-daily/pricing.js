/**
 * Price of a conditional voucher. Price-based conditions ("Při nákupu od 500 Kč") are shown to everyone
 * on the product page, so the lowest tier counts even when a single item doesn't reach it (#3607).
 * Piece-based conditions ("Při nákupu od 2 ks") only count when the product already meets them.
 */
export function conditionalVoucherPrice(voucher) {
  const conditions = voucher?.discountConditions ?? [];
  const met = conditions.find(c => c.productMeetsCondition);
  if (met) return met.discountedPrice;
  if (voucher?.conditionType !== "Price") return undefined;
  return conditions.toSorted((a, b) => a.conditionMin - b.conditionMin)[0]?.discountedPrice;
}

/**
 * Variant with the Black Friday badge. The badge comes from its voucher being tagged `blackfriday`
 * (`VoucherDiscount` or `ConditionalVoucherDiscount`, any voucher code). The `/black-friday/` listing
 * also shows sponsored products without the badge, those are not Black Friday products (#3672).
 * @param {Object} variant Apollo `CatalogVariant`
 * @returns {boolean}
 */
export function isBlackFridayVariant(variant) {
  const { VoucherDiscount, ConditionalVoucherDiscount } = variant?.attributes ?? {};
  return [VoucherDiscount, ConditionalVoucherDiscount].some(voucher => voucher?.tags?.includes("blackfriday"));
}

/** CZK prices are shown whole on the site, EUR (notino.sk) keeps cents */
export function roundPrice(value, currency) {
  return currency === "CZK" ? Math.round(value) : Math.round(value * 100) / 100;
}

/**
 * Current and original price of a `VpProduct` from the product API.
 *
 * A voucher everyone can use is the current price and the regular price is the original one - that is
 * the price the product page crosses out (#3607, #3663). Without a voucher there is no original price:
 * the struck-through price is only in the JSON-LD of the product page, which notino.sk blocks.
 * @param {Object} variant `VpProduct`
 * @returns {{currentPrice: number, originalPrice: number | null, currency: string}}
 */
export function variantPrices(variant) {
  const currency = variant.price.currency;
  const price = variant.price.value;
  const voucherPrice =
    variant.attributes?.VoucherDiscount?.discountedPrice ??
    conditionalVoucherPrice(variant.attributes?.ConditionalVoucherDiscount);

  const hasVoucher = voucherPrice > 0 && voucherPrice < price;
  const currentPrice = roundPrice(hasVoucher ? voucherPrice : price, currency);
  const originalPrice = hasVoucher ? roundPrice(price, currency) : null;
  return {
    currentPrice,
    // a "discount" to the same or a lower price is not a discount
    originalPrice: originalPrice > currentPrice ? originalPrice : null,
    currency
  };
}
