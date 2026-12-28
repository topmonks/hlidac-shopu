import { readFile } from "node:fs/promises";
import test from "ava";
import { isBlackFridayVariant, variantPrices } from "./pricing.js";

const fixture = async name => JSON.parse(await readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

// the refill variant is taken from the live product page of #3663 (5. 11. 2026)
const pradaRefill = await fixture("prada-refill-variant.json");
// Prada Paradoxe (4 variants) and Armani Stronger With You Duo Set from the live product pages (7. 11. 2026)
const blackFridayVariants = await fixture("black-friday-variants.json");

const price = value => ({ value, currency: "CZK", tax: 21 });

// https://www.notino.cz/prada/paradoxe-sweet-chemistry-parfemovana-voda-pro-zeny/p-16349161/
// page: 4 050 Kč crossed out, 3 442 Kč s kódem bfsale (from 300 Kč), "Poslední nejnižší cena 3 490 Kč"
const prada90ml = {
  webId: "16349161",
  price: price(4050),
  originalPrice: { ...price(5690), type: "HistoricalMax" },
  recentMinPrice: price(3490),
  attributes: {
    ConditionalVoucherDiscount: {
      ...pradaRefill.attributes.ConditionalVoucherDiscount,
      discountConditions: [{ conditionMin: 300, discountedPrice: 3442, productMeetsCondition: true }]
    }
  }
};

// https://www.notino.cz/maybelline/lash-sensational-sky-high-objemova-a-prodluzujici-rasenka/p-16380808/
// page: 335 Kč, nothing crossed out, 268 Kč s kódem notino only "Při nákupu od 2 ks"
const maybelline = {
  webId: "16380808",
  price: price(335),
  originalPrice: { ...price(369), type: "HistoricalMax" },
  recentMinPrice: price(228),
  attributes: {
    ConditionalVoucherDiscount: {
      code: "notino",
      conditionType: "Pieces",
      discountConditions: [{ conditionMin: 2, discountedPrice: 268, productMeetsCondition: false }]
    }
  }
};

test("voucher price is the current price, the regular (crossed-out) price is the original one", t => {
  t.deepEqual(variantPrices(prada90ml), {
    currentPrice: 3442,
    originalPrice: 4050,
    currency: "CZK"
  });
  // real Apollo data: recentMinPrice 2331 used to become the original price, below the current one
  t.deepEqual(variantPrices(pradaRefill), {
    currentPrice: 3051,
    originalPrice: 3590,
    currency: "CZK"
  });
});

test("voucher for 2 or more pieces is ignored and the historical maximum is not an original price", t => {
  t.deepEqual(variantPrices(maybelline), {
    currentPrice: 335,
    originalPrice: null,
    currency: "CZK"
  });
});

test("price-based voucher counts even when a single item does not reach it (#3607)", t => {
  const variant = {
    price: price(189),
    attributes: {
      ConditionalVoucherDiscount: {
        conditionType: "Price",
        discountConditions: [
          { conditionMin: 1000, discountedPrice: 140, productMeetsCondition: false },
          { conditionMin: 500, discountedPrice: 151, productMeetsCondition: false }
        ]
      }
    }
  };
  t.deepEqual(variantPrices(variant), { currentPrice: 151, originalPrice: 189, currency: "CZK" });
});

test("EUR prices keep cents", t => {
  const variant = {
    price: { value: 12.9, currency: "EUR" },
    attributes: { VoucherDiscount: { discountedPrice: 10.965 } }
  };
  t.deepEqual(variantPrices(variant), { currentPrice: 10.97, originalPrice: 12.9, currency: "EUR" });
});

test("only variants with a voucher tagged blackfriday are Black Friday variants (#3672)", t => {
  t.deepEqual(
    blackFridayVariants.filter(isBlackFridayVariant).map(x => x.webId),
    ["16143146"],
    "1 of the 4 Prada variants has the badge, the Armani set (listed among Black Friday products) has none"
  );
  t.true(isBlackFridayVariant(pradaRefill), "voucher bfsale tagged blackfriday");
});

test("the tag decides, not the voucher code, and an unconditional voucher counts too", t => {
  // the Black Friday listing has a sponsored product with voucher bfsale but no tags and no badge
  t.false(isBlackFridayVariant({ attributes: { ConditionalVoucherDiscount: { code: "bfsale", tags: null } } }));
  t.true(isBlackFridayVariant({ attributes: { VoucherDiscount: { code: "notino", tags: ["blackfriday"] } } }));
  t.false(isBlackFridayVariant({ attributes: {} }));
  t.false(isBlackFridayVariant({}));
});
