import { parseHTML } from "@hlidac-shopu/actors-common/dom.js";
import test from "ava";
import { readTopCategories, toProducts } from "./search.js";

test("reads category ids from the homepage nav, which is now a <section> (#3746)", t => {
  const { document } = parseHTML(`
    <section id="hnf-inpage-nav" class="hnf-carousel hnf-inpage-nav">
      <a href="https://www.ikea.com/cz/cs/offers/" data-tracking-label="homepage | offers">Akce</a>
      <a href="https://www.ikea.com/cz/cs/cat/vanoce-wt001/" data-tracking-label="homepage | wt001">Vánoce</a>
      <a href="https://www.ikea.com/cz/cs/cat/vyrobky-do-koupelny-ba001/" data-tracking-label="homepage | ba001">Koupelna</a>
    </section>`);
  t.deepEqual(readTopCategories(document), ["wt001", "ba001"]);
});

const item = salesPrice => ({ product: { itemNoGlobal: "1", salesPrice: { currencyCode: "CZK", ...salesPrice } } });
const prices = ({ currentPrice, originalPrice, discounted }) => ({ currentPrice, originalPrice, discounted });

test("IKEA Family price is ignored and the product is not discounted (#3746)", t => {
  const [product] = toProducts(
    item({ tag: "FAMILY_PRICE", current: { wholeNumber: "59" }, previous: { wholeNumber: "79" } })
  );
  t.deepEqual(prices(product), { currentPrice: 79, originalPrice: null, discounted: false });
});

test("normal discount keeps the original price (#3746)", t => {
  const [product] = toProducts(item({ current: { wholeNumber: "169" }, previous: { wholeNumber: "269" } }));
  t.deepEqual(prices(product), { currentPrice: 169, originalPrice: 269, discounted: true });
});

test("no discount (#3746)", t => {
  const [product] = toProducts(item({ current: { wholeNumber: "35" } }));
  t.deepEqual(prices(product), { currentPrice: 35, originalPrice: null, discounted: false });
});
