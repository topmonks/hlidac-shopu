import test from "ava";
import { extractProduct } from "./extract.js";

// Trimmed product nodes from globusonline.cz, scraped on 2026-12-15.
const node = (slug, productArticleType, priceWithVat, globusOriginalPrice, baseComparisonPrice) => ({
  id: 1,
  slug: `/p/${slug}`,
  productArticleType,
  price: { priceWithVat, globusOriginalPrice, baseComparisonPrice }
});

const prices = row => ({
  currentPrice: row.currentPrice,
  originalPrice: row.originalPrice,
  currentUnitPrice: row.currentUnitPrice,
  originalUnitPrice: row.originalUnitPrice,
  useUnitPrice: row.useUnitPrice,
  discounted: row.discounted
});

test("weighted product without a sale has no original unit price", t => {
  const row = extractProduct(node("banany-volne", "WEIGHT_PIECE", "7.980000", null, "39.900000"), "Ovoce");
  t.deepEqual(prices(row), {
    currentPrice: 7.98,
    originalPrice: null,
    currentUnitPrice: 39.9,
    originalUnitPrice: null,
    useUnitPrice: true,
    discounted: false
  });
});

test("weighted products on sale get the original price per kg", t => {
  const cases = [
    ["banany-chiquita-volne", "7.980000", "8.980000", "39.900000", 44.9],
    ["celer-bulvovy-prany", "21.890000", "38.390000", "19.900000", 34.9],
    ["boruvky-divoke", "53.700000", "59.700000", "179.000000", 199]
  ];
  for (const [slug, current, original, unit, expected] of cases) {
    const row = extractProduct(node(slug, "WEIGHT_PIECE", current, original, unit), "Ovoce");
    t.is(row.useUnitPrice, true, slug);
    t.is(row.discounted, true, slug);
    t.is(row.originalUnitPrice, expected, slug);
  }
});

test("piece product on sale does not use or get unit prices", t => {
  const row = extractProduct(node("citrony-balene", "PIECE_PRODUCT", "19.900000", "34.900000", "39.800000"), "Ovoce");
  t.is(row.useUnitPrice, false);
  t.is(row.originalUnitPrice, null);
  t.is(row.originalPrice, 34.9);
});
