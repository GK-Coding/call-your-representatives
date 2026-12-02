// Fills [data-fill] spans on the landing and About pages from the data files, so counts and dates
// stay current as sources are added. The text already in the HTML is the fallback without JavaScript.
// Outlets are counted the way the map counts them: syndicated copies (Yahoo reprinting TIME) count once.
(() => {
  const R = window.REPORTED_VOTES, O = window.OFFICEHOLDERS;
  if (!R || !O) return;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""));
  const date = (iso) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

  const sources = R.votes.flatMap((v) => v.sources);
  const byOutlet = new Map();
  for (const s of sources) {
    if (!byOutlet.has(s.group)) byOutlet.set(s.group, new Set());
    byOutlet.get(s.group).add(s.url);
  }

  // Name the outlets with the most articles, without splitting a tie: whole tiers, up to five names.
  const ranked = [...byOutlet].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]));
  const top = [];
  for (const size of new Set(ranked.map(([, urls]) => urls.size))) {
    const tier = ranked.filter(([, urls]) => urls.size === size).map(([outlet]) => outlet);
    if (top.length + tier.length > 5) break;
    top.push(...tier);
  }

  const archived = new Map(sources.filter((s) => s.archived).map((s) => [s.url, s.group]));
  const archivedOutlets = [...new Set(archived.values())].sort((a, b) => a.localeCompare(b));

  const fill = {
    updated: date([R.built, O.built].sort()[0]),
    seatsAsOf: date(O.built),
    quotesChecked: date(R.built),
    articles: plural(new Set(sources.map((s) => s.url)).size, "news article"),
    outlets: plural(byOutlet.size, "outlet"),
    top: top.length ? `, including ${listOf(top)}` : "",
    archived: archived.size
      ? `${listOf(archivedOutlets)} ${archivedOutlets.length === 1 ? "blocks downloads, so its" : "block downloads, so their"} ` +
        `${plural(archived.size, "article")} ${archived.size === 1 ? "was" : "were"} read from Internet Archive copies, which the map links to.`
      : "",
  };
  for (const el of document.querySelectorAll("[data-fill]")) if (el.dataset.fill in fill) el.textContent = fill[el.dataset.fill];
})();
