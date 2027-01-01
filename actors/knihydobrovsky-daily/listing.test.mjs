import { parseHTML } from "@hlidac-shopu/actors-common/dom.js";
import test from "ava";
import { mediaCategories, nextListPage, productListHtml } from "./listing.js";

const listing = "https://www.knihydobrovsky.cz/e-knihy";

test("goes to the next listing page", t => {
  t.is(
    nextListPage(`${listing}?sort=2&currentPage=1`, "\t\t/e-knihy?currentPage=2&offsetPage=1&sort=2"),
    `${listing}?currentPage=2&offsetPage=2&sort=2`
  );
});

test("ends the listing when there is no load more button", t => {
  t.is(nextListPage(`${listing}?sort=2&currentPage=3`, undefined), null);
});

test("continues a capped listing most expensive first", t => {
  // page 417 links back to itself, the shop does not list more than ~10k items
  const page417 = `${listing}?currentPage=417&offsetPage=417&sort=2`;
  t.is(nextListPage(page417, "/e-knihy?currentPage=417&offsetPage=416&sort=2"), `${listing}?sort=3&currentPage=1`);
});

test("ends a capped listing that is already most expensive first", t => {
  const page417 = `${listing}?currentPage=417&offsetPage=417&sort=3`;
  t.is(nextListPage(page417, "/e-knihy?currentPage=417&offsetPage=416&sort=3"), null);
});

test("finds e-book and audiobook categories, not products or readers", t => {
  const { document } = parseHTML(`
    <a href="/e-knihy">E-knihy</a>
    <a href="/beletrie-eknihy">Beletrie</a>
    <a href="/eknihy-uvahy-eseje">Úvahy</a>
    <a href="/e-knihy-young-adult">Young adult</a>
    <a href="/audioknihy-fantasy?sort=2">Fantasy</a>
    <a href="/e-kniha/dvur-kridel-a-zmaru-803101508">Dvůr křídel a zmaru</a>
    <a href="/ctecky-e-knih">Čtečky</a>
    <a href="/kniha/vesmirnicek-467620371">Vesmírníček</a>
    <a href="https://example.com/e-knihy-zdarma">elsewhere</a>
    <a href="Tyto audioknihy vám nabídnou jiný pohled na svět.">broken link on the shop</a>`);
  t.deepEqual(mediaCategories(document, listing), [
    "https://www.knihydobrovsky.cz/e-knihy",
    "https://www.knihydobrovsky.cz/beletrie-eknihy",
    "https://www.knihydobrovsky.cz/eknihy-uvahy-eseje",
    "https://www.knihydobrovsky.cz/e-knihy-young-adult",
    "https://www.knihydobrovsky.cz/audioknihy-fantasy"
  ]);
});

const page = list => `<html><body><nav><a href="/beletrie-eknihy">menu</a></nav>
  <div id="snippet--categoryListBookSnippet"><div class="section pt-xs">
  <div class="crossroad-products crossroad-products--list" id="js-response-products"><div class="row-main">
  <ul class="reset">${list}</ul></div></div>
  <div class="paging__pages"><a href="/e-knihy?currentPage=2">2</a></div></div><footer>…</footer></body></html>`;
const products = '<li data-productinfo="1">A</li><li data-productinfo="2">B</li>';
const loadMore = '<a id="btn-load-more" href="/e-knihy?currentPage=2&offsetPage=1&sort=2">Zobrazit další</a>';

test("parses only the product list and the load more button", t => {
  const { document } = parseHTML(productListHtml(page(products + loadMore)));
  t.is(document.querySelectorAll("li[data-productinfo]").length, 2);
  t.truthy(document.querySelector("#btn-load-more"));
  t.is(document.querySelector("nav"), null);
  t.is(document.querySelector("footer"), null);
});

test("keeps the products on the last page without load more", t => {
  const { document } = parseHTML(productListHtml(page(products)));
  t.is(document.querySelectorAll("li[data-productinfo]").length, 2);
  t.is(document.querySelector("#btn-load-more"), null);
});

test("returns the whole page when the markup changed", t => {
  const changed = `<div><ul>${products}</ul></div>`;
  t.is(productListHtml(changed), changed);
  const noPaging = page(products).replace("paging__pages", "pager");
  t.is(productListHtml(noPaging), noPaging);
});

test("returns the whole page when load more is below the paging", t => {
  const moved = page(products).replace("<footer>", `${loadMore}<footer>`);
  t.is(productListHtml(moved), moved);
});
