import { parseHTML } from "@hlidac-shopu/actors-common/dom.js";
import test from "ava";
import { readTopCategories } from "./search.js";

test("reads category ids from the homepage nav, which is now a <section> (#3746)", t => {
  const { document } = parseHTML(`
    <section id="hnf-inpage-nav" class="hnf-carousel hnf-inpage-nav">
      <a href="https://www.ikea.com/cz/cs/offers/" data-tracking-label="homepage | offers">Akce</a>
      <a href="https://www.ikea.com/cz/cs/cat/vanoce-wt001/" data-tracking-label="homepage | wt001">Vánoce</a>
      <a href="https://www.ikea.com/cz/cs/cat/vyrobky-do-koupelny-ba001/" data-tracking-label="homepage | ba001">Koupelna</a>
    </section>`);
  t.deepEqual(readTopCategories(document), ["wt001", "ba001"]);
});
