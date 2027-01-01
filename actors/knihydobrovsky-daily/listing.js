const mediaCategoryPath = /^\/[a-z0-9-]*(eknih|e-knih|audiokn)[a-z0-9-]*$/;

// Category pages link to more subcategories than the top page, so this runs on every one of them
export function mediaCategories(document, baseUrl) {
  const urls = document
    .querySelectorAll("a[href]")
    .map(a => new URL(a.getAttribute("href"), baseUrl))
    .filter(url => url.origin === new URL(baseUrl).origin)
    .filter(url => mediaCategoryPath.test(url.pathname) && !url.pathname.includes("ctecky"))
    .map(url => url.origin + url.pathname);
  return [...new Set(urls)];
}

// The shop shows at most 417 pages, then "load more" points back to page 417
export function nextListPage(requestUrl, nextPageHref) {
  if (!nextPageHref) return null;
  const current = new URL(requestUrl);
  const next = new URL(nextPageHref.trim(), current);
  const nextPage = next.searchParams.get("currentPage");
  next.searchParams.set("offsetPage", nextPage);
  if (Number(nextPage) > Number(current.searchParams.get("currentPage"))) return next.href;
  // ponytail: both ends cover a listing up to ~20k items, beyond that split it into categories
  if (current.searchParams.get("sort") !== "2") return null;
  return `${current.origin}${current.pathname}?sort=3&currentPage=1`;
}

// Parsing only the product list (~80 of ~600 KB) is ~8x faster, and parsing is most of the CPU time
export function productListHtml(html) {
  const marker = html.indexOf('id="js-response-products"');
  if (marker < 0) return html;
  const start = html.lastIndexOf("<div", marker);
  const end = html.indexOf('class="paging__pages"', marker);
  if (end < 0) return html;
  const list = html.slice(start, end);
  // if "load more" moved below the paging, the cut would end every listing after page 1
  if (!list.includes("btn-load-more") && html.includes("btn-load-more")) return html;
  return list;
}
