import test from "ava";
import { parseHTML } from "linkedom";
import { parseItems } from "./listing.js";

const html = `<div>
<div class="productList-item" data-id="288525" data-gaItem='{"id":"331676","name":"Samsung Galaxy A56 8GB/128GB grafitov\\u00FD","price":7016,"fullPrice":8490,"available":"Skladem celkem \\u003E 5 ks"}' data-url="/Samsung-Galaxy-A56-8GB-128GB-grafitovy--4p288525">
  <picture><img src="https://doc.smarty.cz/pic/d_1bc8-200-200.webp" /></picture>
  <span class="font-crossed color-AAA">13 690&nbsp;Kč</span>
  <div class="productList-item-price">8 490&nbsp;Kč</div>
</div>
<div class="productList-item" data-id="269447" data-gaItem='{"id":"311185","name":"Samsung LH85SMHPBGCXEN","fullPrice":627979,"available":"Na objednávku"}' data-url="/Samsung-LH85SMHPBGCXEN--4p269447">
  <picture><img src="https://doc.smarty.cz/pic/x.webp" /></picture>
</div>
</div>`;

test("parses product cards from the producer listing", t => {
  const { document } = parseHTML(html);
  t.deepEqual(parseItems(document), [
    {
      itemId: "288525",
      itemUrl: "https://www.smarty.cz/Samsung-Galaxy-A56-8GB-128GB-grafitovy--4p288525",
      itemName: "Samsung Galaxy A56 8GB/128GB grafitový",
      currentPrice: 8490,
      originalPrice: 13690,
      currency: "CZK",
      img: "https://doc.smarty.cz/pic/d_1bc8-200-200.webp",
      inStock: true
    },
    {
      itemId: "269447",
      itemUrl: "https://www.smarty.cz/Samsung-LH85SMHPBGCXEN--4p269447",
      itemName: "Samsung LH85SMHPBGCXEN",
      currentPrice: 627979,
      originalPrice: null,
      currency: "CZK",
      img: "https://doc.smarty.cz/pic/x.webp",
      inStock: false
    }
  ]);
});
