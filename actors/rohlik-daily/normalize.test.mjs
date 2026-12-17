import test from "ava";
import { normalizeItem } from "./normalize.js";

const price = amount => ({ amount, currency: "CZK" });

// Trimmed items from /api/v1/products/prices, 15 Dec 2026
const item = (base, sales) => ({ productId: 1, slug: "x", name: "x", price: price(base), sales });

const normalize = it => normalizeItem({ item: it, categoriesById: {} });

test("longtermAction sale is the current price", t => {
  const result = normalize(
    item(139.9, [{ type: "longtermAction", price: price(109.9), pricePerUnit: price(323.24), silent: false }])
  );
  t.is(result.currentPrice, 109.9);
  t.is(result.currentUnitPrice, 323.24);
  t.is(result.originalPrice, 139.9);
  t.true(result.discounted);
});

test("welcome price counts as a discount", t => {
  const result = normalize(
    item(18.9, [{ type: "premium", welcomePrice: true, price: price(16.9), originalPrice: price(18.9), silent: false }])
  );
  t.is(result.currentPrice, 16.9);
  t.is(result.originalPrice, 18.9);
  t.true(result.discounted);
});

test("premium price without welcomePrice is ignored", t => {
  const result = normalize(item(18.9, [{ type: "premium", welcomePrice: false, price: price(16.9), silent: false }]));
  t.is(result.currentPrice, 18.9);
  t.false(result.discounted);
});

test("cheapest sale wins, sales above the base price are ignored", t => {
  const result = normalize(
    item(129.9, [
      { type: "sale", price: price(149.9), silent: false },
      { type: "longtermAction", price: price(129.9), silent: false }
    ])
  );
  t.is(result.currentPrice, 129.9);
  t.false(result.discounted);
});

test("expiration sale is ignored", t => {
  const result = normalize(
    item(19.9, [
      { type: "sale", price: price(11.9), silent: false },
      { type: "expiration", price: price(8.75), silent: false }
    ])
  );
  t.is(result.currentPrice, 11.9);
  t.is(result.originalPrice, 19.9);
});

test("base price that already is the sale price takes the original from the sale", t => {
  const result = normalize(
    item(80.01, [
      {
        type: "longtermAction",
        price: price(80.01),
        pricePerUnit: price(1052.76),
        originalPrice: price(88.9),
        silent: false
      },
      { type: "expiration", price: price(66.68), originalPrice: price(80.01), silent: false }
    ])
  );
  t.is(result.currentPrice, 80.01);
  t.is(result.originalPrice, 88.9);
  t.is(result.originalUnitPrice, 1169.73);
  t.true(result.discounted);
});

test("welcome price on top of a longtermAction keeps the long-term original price", t => {
  const result = normalize(
    item(48.9, [
      { type: "longtermAction", price: price(48.9), originalPrice: price(50.9), silent: false },
      { type: "premium", welcomePrice: true, price: price(45.81), originalPrice: price(48.9), silent: false }
    ])
  );
  t.is(result.currentPrice, 45.81);
  t.is(result.originalPrice, 50.9);
  t.true(result.discounted);
});
