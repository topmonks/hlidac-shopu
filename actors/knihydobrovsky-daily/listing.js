const mediaCategoryPath = /^\/[a-z0-9-]*(eknih|e-knih|audiokn)[a-z0-9-]*$/;

/**
 * E-books and audiobooks are too many for one listing, so we crawl their category tree.
 * Category pages link to more subcategories than the top page, so call this on every one.
 * @param {Document} document
 * @param {string} baseUrl
 * @returns {string[]}
 */
export function mediaCategories(document, baseUrl) {
  const urls = document
    .querySelectorAll("a[href]")
    .map(a => new URL(a.getAttribute("href"), baseUrl))
    .filter(url => url.origin === new URL(baseUrl).origin)
    .filter(url => mediaCategoryPath.test(url.pathname) && !url.pathname.includes("ctecky"))
    .map(url => url.origin + url.pathname);
  return [...new Set(urls)];
}

/**
 * The shop lists at most 417 pages (~10k items). Past that "load more" points back to page 417,
 * so a capped listing cheapest first is continued as the same listing most expensive first.
 * @param {string} requestUrl current listing page
 * @param {string | null | undefined} nextPageHref href of the "load more" button
 * @returns {string | null} next listing page to crawl
 */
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
