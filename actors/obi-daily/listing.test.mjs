import test from "ava";
import {
  appTileProducts,
  categorySlug,
  cleanText,
  navigationLinks,
  productCategory,
  productId,
  tileProducts
} from "./listing.js";

// Trimmed tiles of the obi.cz Black Friday promotion (16. 11. 2026).
const tiles = [
  {
    id: "1072826",
    name: "Biohort Zahradní box Freizeitbox 130 tmavě šedý, 134 x 62 x 71 cm",
    url: { href: "https://www.obi.cz/univerzalni-boxy/biohort-zahradni-box/p/1072826" },
    price: {
      currency: { code: "CZK" },
      crossedOut: { salesUnitPrice: 9999, type: "STANDARD_STRIKE_PRICE" },
      salesUnit: { value: 7999 }
    },
    image: { content: { id: "4271f8d8", provider: { content: { baseUrl: "https://bilder.obi.cz" } } } }
  },
  {
    id: "6536684",
    name: "Decoflooring Vinylová podlaha SPC+IXPE, dub Lyon",
    url: { href: "/p/6536684" },
    price: {
      base: { prominent: true, unit: "m²", value: 339 },
      currency: { code: "CZK" },
      salesUnit: { value: 757.66 }
    },
    image: { content: { id: "d03c8d02", provider: { content: { baseUrl: "https://bilder.obi.cz" } } } }
  }
];

test("Black Friday tiles carry the listing's pack and strike prices (#3694)", t => {
  const url = "https://www.obi.cz/api/disc/product-tiles/by-promotion/cz/cs/000";
  t.deepEqual(tileProducts({ tiles, url }), [
    {
      itemId: "1072826",
      itemUrl: "https://www.obi.cz/univerzalni-boxy/biohort-zahradni-box/p/1072826",
      itemName: "Biohort Zahradní box Freizeitbox 130 tmavě šedý, 134 x 62 x 71 cm",
      img: "https://bilder.obi.cz/4271f8d8/pr07F/image.jpeg",
      currency: "CZK",
      currentPrice: 7999,
      originalPrice: 9999,
      discounted: true,
      inStock: true,
      category: null
    },
    {
      itemId: "6536684",
      itemUrl: "https://www.obi.cz/p/6536684",
      itemName: "Decoflooring Vinylová podlaha SPC+IXPE, dub Lyon",
      img: "https://bilder.obi.cz/d03c8d02/pr07F/image.jpeg",
      currency: "CZK",
      currentPrice: 757.66,
      originalPrice: null,
      discounted: false,
      inStock: true,
      category: null
    }
  ]);
});

// Trimmed breadcrumb of a product page (16. 11. 2026).
const productPage = `<ul class="breadcrumb">
<li><a class="normal home" href="https://www.obi.cz" wt_name="breadcrumb.home"><span>Úvodní stránka</span></a></li>
<li><a class="normal" href="https://www.obi.cz/zahrada-a-volny-cas/c/860" wt_name="breadcrumb.level1"><span data-ui-name="breadcrumb.level1">Zahrada a volný čas</span></a>
<a class="breadcrumb__dropdown__link" href="https://www.obi.cz/zahrada-a-volny-cas/c/860" wt_name="breadcrumb.level1">Zahrada a volný čas</a></li>
<li><a class="normal" href="https://www.obi.cz/zahrada-a-volny-cas/poradek-v-zahrade/c/3628" wt_name="breadcrumb.level2"><span data-ui-name="breadcrumb.level2">Pořádek v zahradě</span></a></li>
<li><a class="normal active" href="https://www.obi.cz/poradek-v-zahrade/univerzalni-boxy/c/3637" wt_name="breadcrumb.level3"><span data-ui-name="breadcrumb.level3">Univerzální boxy</span></a></li>
</ul>`;

test("Black Friday category is the product page breadcrumb (#3694)", t => {
  t.is(productCategory(productPage), "Zahrada a volný čas/Pořádek v zahradě/Univerzální boxy");
  t.is(productCategory("<html><title>OBI</title></html>"), "");
});

const link = (type, href, linkPageType) => ({
  type,
  content: { link: { type: "LinkCTA", content: { trigger: "link", text: href, href, linkPageType } } }
});

// Trimmed panel of the header category menu on obi.cz (8. 12. 2026), with root menu entries mixed in.
const panel = {
  country: "cz",
  language: "cs",
  template: {
    type: "SidePanelPage",
    content: {
      main: [
        {
          type: "Section",
          content: {
            elements: [
              link("Banner400", "/stavebniny/c/877", "ses"),
              {
                type: "MainNavigationList",
                content: {
                  children: [
                    link("MainNavigationItem", "/api/disc/header-v2/cz/cs/175"),
                    link("MainNavigationItem", "/sucha-vystavba/hrazdene-zdivo/c/715", "ses"),
                    link("MainNavigationItem", "/sortiment", "assortment"),
                    link("MainNavigationItem", "/nabidky", "offers"),
                    link("MainNavigationItem", "/api/disc/header-v2/cz/cs/2413943c", "advice_service")
                  ]
                }
              }
            ]
          }
        }
      ]
    }
  }
};

test("header menu panel links its own category, child panels and leaf categories", t => {
  t.deepEqual(navigationLinks(panel), {
    panels: [{ href: "/api/disc/header-v2/cz/cs/175", name: "/api/disc/header-v2/cz/cs/175" }],
    parents: ["/stavebniny/c/877"],
    leaves: [{ href: "/sucha-vystavba/hrazdene-zdivo/c/715", name: "/sucha-vystavba/hrazdene-zdivo/c/715" }]
  });
});

test("category slug of a menu link matches the first segment of its product URLs", t => {
  t.is(categorySlug("/zrcadla-do-koupelny/prislusenstvi-k-zrcadlum/c/2120"), "prislusenstvi-k-zrcadlum");
  t.is(categorySlug("/stavebniny/c/877"), "stavebniny");
  t.is(
    categorySlug("https://www.obi.cz/prislusenstvi-k-zrcadlum/kristall-form-sada/p/4654208"),
    "prislusenstvi-k-zrcadlum"
  );
});

test("product id ends with the Luhn check digit of its first six digits", t => {
  const ids = ["4626123", "4654208", "6244107", "6244180", "7042237"];
  t.deepEqual(
    ids.map(id => productId(Number(id.slice(0, 6)))),
    ids
  );
});

// Trimmed tiles of the heyOBI app API (9. 12. 2026).
const appTile = (id, url, primaryPrice, primaryReferencePrice = null) => ({
  id,
  name: `Product ${id}`,
  image: "https://bilder.obi.cz/79def67d/prZZB",
  url,
  priceBox: { primaryPrice: { decimalSeparator: ",", currencySymbol: "Kč", ...primaryPrice } },
  primaryReferencePrice
});

test("app tiles keep the listing's price unit and strike price, unlisted categories are skipped", t => {
  const tiles = [
    appTile("4654174", "https://www.obi.cz/prislusenstvi-k-zrcadlum/plech/p/4654174", { base: "1 075", decimal: "-" }),
    appTile(
      "6536684",
      "https://www.obi.cz/vinylove-podlahy/dub/p/6536684?preselectedKp=true",
      { base: "339", decimal: "50", unit: "m²" },
      {
        text: "599,- Kč / m²"
      }
    ),
    appTile("6240030", "https://www.obi.cz/vestavne-kuchyne/respekta/p/6240030", { base: "37 990", decimal: "-" })
  ];
  const categoryPaths = {
    "prislusenstvi-k-zrcadlum": "Koupelna/Zrcadla do koupelny/Příslušenství k zrcadlům",
    "vinylove-podlahy": "Podlahy/Vinylové podlahy"
  };
  t.deepEqual(appTileProducts({ tiles, currency: "CZK", categoryPaths }), [
    {
      itemId: "4654174",
      itemUrl: "https://www.obi.cz/prislusenstvi-k-zrcadlum/plech/p/4654174",
      itemName: "Product 4654174",
      img: "https://bilder.obi.cz/79def67d/pr07F/image.jpeg",
      currency: "CZK",
      currentPrice: 1075,
      originalPrice: null,
      discounted: false,
      inStock: true,
      category: "Koupelna/Zrcadla do koupelny/Příslušenství k zrcadlům"
    },
    {
      itemId: "6536684",
      itemUrl: "https://www.obi.cz/vinylove-podlahy/dub/p/6536684",
      itemName: "Product 6536684",
      img: "https://bilder.obi.cz/79def67d/pr07F/image.jpeg",
      currency: "CZK",
      currentPrice: 339.5,
      originalPrice: 599,
      discounted: true,
      inStock: true,
      category: "Podlahy/Vinylové podlahy"
    }
  ]);
});

test("no-break spaces in names become plain spaces", t => {
  t.is(cleanText("Sklenice na limonádu s\u00a0brčkem\u202f0,5\u00a0 l "), "Sklenice na limonádu s brčkem 0,5 l");
  t.is(cleanText(undefined), null);
});

test("app tile without an image keeps the product", t => {
  const tile = appTile("1095009", "https://www.obi.cz/stavebniny/p/1095009", { base: "10", decimal: "-" });
  const [product] = appTileProducts({
    tiles: [{ ...tile, image: undefined }],
    currency: "CZK",
    categoryPaths: { stavebniny: "Stavebniny" }
  });
  t.is(product.img, null);
});
