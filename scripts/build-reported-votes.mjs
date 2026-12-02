// Rebuild data/reported-votes.js: how members voted in closed-door, secret-ballot caucus votes,
// as reported by named sources. Nothing here is a recorded vote; every entry is a published
// statement, and each one is checked against the source page before it is included.
//
//   node scripts/build-reported-votes.mjs
//
// Input: data/sources/reported-votes.json, a hand-curated list of evidence. Each item names a
// source URL, a short exact phrase from that page, what the sentence says (choice and kind), and
// which members it covers. This script:
//   1. downloads every source page (the live page first, else the Internet Archive's copy of it);
//   2. finds the phrase in the page text and takes the full sentence(s) around it as the quote;
//   3. checks that every member listed for the item is named in that quote;
//   4. matches every member to the officeholder data the map uses (data/officeholders.js).
// Any failure stops the build, so the output only contains quotes that exist on the cited pages.
// Needs Node 18 or newer. No npm packages.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data", "sources", "reported-votes.json");
const OUT = join(ROOT, "data", "reported-votes.js");
const CACHE = join(tmpdir(), "demo-map-source-pages");
const REFRESH = process.argv.includes("--refresh");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// Outlet names, and the group used to count independent sources (syndicated copies share a group).
const OUTLETS = {
  "abcnews.com": "ABC News",
  "aljazeera.com": "Al Jazeera",
  "axios.com": "Axios",
  "cbsnews.com": "CBS News",
  "chicagocrusader.com": "Chicago Crusader",
  "cnbc.com": "CNBC",
  "cnn.com": "CNN",
  "foxnews.com": "Fox News",
  "kjzz.org": "KJZZ",
  "magnoliatribune.com": "Magnolia Tribune",
  "mississippifreepress.org": "Mississippi Free Press",
  "ms.now": "MS NOW",
  "nbcnews.com": "NBC News",
  "nbcwashington.com": ["NBC Washington", "NBC News"],
  "newrepublic.com": "The New Republic",
  "newsweek.com": "Newsweek",
  "pbs.org": "PBS News",
  "postandcourier.com": "The Post and Courier",
  "pressherald.com": "Portland Press Herald",
  "punchbowl.news": "Punchbowl News",
  "rollcall.com": "Roll Call",
  "semafor.com": "Semafor",
  "thebanner.com": "The Baltimore Banner",
  "thehill.com": "The Hill",
  "time.com": "TIME",
  "truthout.org": "Truthout",
  "vnews.com": "Valley News",
  "washingtonexaminer.com": "Washington Examiner",
  "washingtonsun.com": "The Washington Sun",
  "wgme.com": "WGME",
  "41nbc.com": "41NBC",
};
const SYNDICATORS = new Set(["yahoo.com"]);

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  mdash: "—", ndash: "–", hellip: "…", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", ntilde: "ñ", Ntilde: "Ñ", uuml: "ü",
  ouml: "ö", auml: "ä", ccedil: "ç", egrave: "è", agrave: "à",
};
const decode = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n] ?? m);

function toText(html) {
  return decode(
    html
      .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|blockquote|section|article|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n[\s]*/g, "\n")
    .trim();
}

// Sentence spans [start, end) over the text. A period after a title, initial or state
// abbreviation ("Sen.", "J.", "Mich.", "N.Y.") does not end a sentence.
const ABBREV = new RegExp(
  "(?:^|[\\s(“\"-])(?:[A-Z]|[A-Z](?:\\.[A-Z])+|" +
    "Sens?|Reps?|Gov|Lt|Gen|Mr|Mrs|Ms|Dr|Jr|Sr|St|No|Jan|Feb|Aug|Sept?|Oct|Nov|Dec|" +
    "Ala|Ariz|Ark|Calif|Colo|Conn|Del|Fla|Ga|Ill|Ind|Kan|Ky|La|Md|Mass|Mich|Minn|Miss|Mo|Mont|Neb|Nev|Okla|Ore|Pa|Tenn|Vt|Va|Wash|Wis|Wyo)\\.$",
);
function sentenceSpans(text) {
  const spans = [];
  let start = 0;
  const re = /\n|[.!?]["”’)]*(?=\s+["“‘(]?[A-Z0-9])/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (m[0] !== "\n" && ABBREV.test(text.slice(Math.max(start, end - 12), end).replace(/["”’)]+$/, ""))) continue;
    if (end > start) spans.push([start, end]);
    start = end;
    while (start < text.length && /\s/.test(text[start])) start += 1;
  }
  if (start < text.length) spans.push([start, text.length]);
  return spans;
}

// The full sentence(s) containing the phrase. Line breaks in the page (often just markup) match
// spaces in the phrase, so a sentence split across lines is quoted whole.
function quoteFor(page, phrase) {
  const re = new RegExp(phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"));
  const m = re.exec(page.text);
  if (!m) return null;
  const spans = page.spans.filter(([s, e]) => e > m.index && s < m.index + m[0].length);
  return page.text.slice(spans[0][0], spans.at(-1)[1]).replace(/\s+/g, " ").trim();
}

async function download(url) {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(30000) });
    let buf = Buffer.from(await res.arrayBuffer());
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    return { status: res.status, html: buf.toString("utf8") };
  } catch {
    return { status: 0, html: "" };
  }
}

const pages = new Map();
async function page(url) {
  if (pages.has(url)) return pages.get(url);
  const file = join(CACHE, `${createHash("sha1").update(url).digest("hex").slice(0, 16)}.json`);
  let rec;
  if (!REFRESH && existsSync(file)) rec = JSON.parse(await readFile(file, "utf8"));
  else {
    let r = await download(url);
    let text = r.status === 200 ? toText(r.html) : "";
    let via = "live";
    if (text.length < 1500) {
      const bare = url.replace(/^https?:\/\//, "").split("#")[0];
      const av = await download(`https://archive.org/wayback/available?url=${encodeURIComponent(bare)}`);
      let snap = null;
      try {
        snap = JSON.parse(av.html).archived_snapshots?.closest;
      } catch {}
      if (snap?.available) {
        const a = await download(`https://web.archive.org/web/${snap.timestamp}id_/${url.split("#")[0]}`);
        const t = a.status === 200 ? toText(a.html) : "";
        if (t.length > text.length) {
          r = a;
          text = t;
          via = `https://web.archive.org/web/${snap.timestamp}/${url}`;
        }
      }
    }
    if (!text) throw new Error(`Could not retrieve ${url} (HTTP ${r.status}, no archived copy)`);
    const meta = (re) => decode((r.html.match(re) || [])[1] || "").trim();
    rec = {
      url,
      via,
      text,
      title: meta(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i) || meta(/<title[^>]*>([^<]*)<\/title>/i),
      published:
        meta(/<meta[^>]+(?:property|name)="(?:article:published_time|parsely-pub-date|pubdate|date)"[^>]+content="([^"]*)"/i) ||
        meta(/"datePublished"\s*:\s*"([^"]+)"/),
      provider: meta(/"provider"\s*:\s*\{\s*"@type"\s*:\s*"Organization"\s*,\s*"name"\s*:\s*"([^"]+)"/) || meta(/"providerId"\s*:\s*"([a-z]+)_/),
    };
    await mkdir(CACHE, { recursive: true });
    await writeFile(file, JSON.stringify(rec));
  }
  rec.spans = sentenceSpans(rec.text);
  pages.set(url, rec);
  return rec;
}

function outlet(rec) {
  const host = new URL(rec.url).hostname.replace(/^www\./, "");
  if (SYNDICATORS.has(host)) {
    const p = rec.provider.toLowerCase();
    const original = Object.values(OUTLETS).flat().find((n) => n.toLowerCase() === p || n.toLowerCase().startsWith(p));
    if (!original) throw new Error(`${rec.url}: unknown original publisher "${rec.provider}"`);
    return { publisher: `${original} (via Yahoo News)`, group: original };
  }
  const o = OUTLETS[host];
  if (!o) throw new Error(`${rec.url}: add ${host} to OUTLETS`);
  const [publisher, group] = Array.isArray(o) ? o : [o, o];
  return { publisher, group };
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const numberWord = (n) => NUMBER_WORDS[n] || String(n);

const surname = (name) => name.replace(/,? (Jr\.|Sr\.|II|III|IV)$/, "").split(" ").at(-1);

// ------------------------------------------------------------------ main

globalThis.window = {};
new Function(await readFile(join(ROOT, "data", "officeholders.js"), "utf8"))();
const OFFICE = window.OFFICEHOLDERS;
const input = JSON.parse(await readFile(SRC, "utf8"));

const failures = [];
const out = [];
for (const vote of input.votes) {
  const snap = OFFICE.snapshots.find((s) => s.id === vote.snapshot);
  // Members of the voting caucus, by name -> seat key ("NY" for senators, "NY-7" for House seats).
  const roster = new Map();
  if (vote.chamber === "senate") {
    for (const [st, list] of Object.entries(snap.senate)) {
      for (const [p, party] of list) if (vote.parties.includes(party)) roster.set(OFFICE.people[p], st);
    }
  } else {
    for (const [seat, [p, party]] of Object.entries(snap.house)) if (vote.parties.includes(party)) roster.set(OFFICE.people[p], seat);
  }

  // Pages cited for this vote; quotes refer to them by index.
  const sources = [];
  const sourceIndex = new Map();
  const sourceId = async (url) => {
    if (!sourceIndex.has(url)) {
      const rec = await page(url);
      const s = { url, ...outlet(rec), title: rec.title, published: rec.published.slice(0, 10), archived: rec.via === "live" ? null : rec.via };
      sourceIndex.set(url, sources.push(s) - 1);
    }
    return sourceIndex.get(url);
  };
  const quoteAt = async (url, find) => {
    const quote = quoteFor(await page(url), find);
    if (!quote) throw new Error(`phrase not found: "${find}"`);
    return quote;
  };

  const results = [];
  for (const r of vote.results) {
    try {
      const quote = await quoteAt(r.url, r.find);
      results.push({ source: await sourceId(r.url), quote });
    } catch (err) {
      failures.push(`${vote.id} result ${r.url}: ${err.message}`);
    }
  }

  // The reported total for each way a member could have voted. Every count must appear in (or,
  // when marked derived, be worked out from) the cited sentences, and each choice may belong to
  // at most one option so a member's reported vote lands in a single bucket.
  const tally = [];
  const claimed = new Map();
  for (const t of vote.tally || []) {
    try {
      for (const c of t.choices) {
        if (!vote.choices[c]) throw new Error(`unknown choice "${c}"`);
        if (claimed.has(c)) throw new Error(`"${c}" is in both ${claimed.get(c)} and ${t.option}`);
        claimed.set(c, t.option);
      }
      const cites = [];
      for (const cite of t.cites) {
        const quote = await quoteAt(cite.url, cite.find);
        if (!quote.includes(cite.expect)) throw new Error(`quote does not contain "${cite.expect}": "${quote}"`);
        cites.push({ source: await sourceId(cite.url), quote });
      }
      if (!t.derived && !cites.some((c) => c.quote.includes(String(t.count)) || c.quote.toLowerCase().includes(numberWord(t.count)))) {
        throw new Error(`no cited sentence states ${t.count} for ${t.option}`);
      }
      tally.push({ option: t.option, label: t.label, count: t.count, choices: t.choices, derived: t.derived || null, cites });
    } catch (err) {
      failures.push(`${vote.id} tally ${t.option}: ${err.message}`);
    }
  }

  const evidence = [];
  for (const ev of vote.evidence) {
    try {
      if (!vote.choices[ev.choice]) throw new Error(`unknown choice "${ev.choice}"`);
      if (!input.kinds[ev.kind]) throw new Error(`unknown kind "${ev.kind}"`);
      const quote = await quoteAt(ev.url, ev.find);
      const members = [];
      for (const name of ev.members) {
        if (!roster.has(name)) throw new Error(`${name} is not in the ${vote.snapshot} ${vote.chamber} caucus roster`);
        if (!quote.includes(surname(name))) throw new Error(`quote does not name ${name}: "${quote}"`);
        members.push(`${roster.get(name)}|${name}`);
      }
      evidence.push({ source: await sourceId(ev.url), quote, kind: ev.kind, choice: ev.choice, members, note: ev.note || null });
    } catch (err) {
      failures.push(`${vote.id} ${ev.url}\n    ${err.message}`);
    }
  }

  const { evidence: _e, results: _r, tally: _t, ...meta } = vote;
  out.push({ ...meta, sources, results, tally, evidence });
  const covered = new Set(evidence.flatMap((e) => e.members));
  const total = tally.reduce((n, t) => n + t.count, 0);
  console.log(
    `${vote.id}: ${evidence.length} quotes from ${sources.length} pages, ${covered.size} of ${roster.size} members covered; ` +
      `tally ${tally.map((t) => `${t.option} ${t.count}`).join(", ")} (${total} members)`,
  );
}

if (failures.length) {
  console.error(`\n${failures.length} problem(s):\n  ${failures.join("\n  ")}`);
  process.exit(1);
}

await mkdir(dirname(OUT), { recursive: true });
await writeFile(
  OUT,
  "// Generated by scripts/build-reported-votes.mjs from data/sources/reported-votes.json. Do not edit by hand.\n" +
    `window.REPORTED_VOTES = ${JSON.stringify({ built: new Date().toISOString().slice(0, 10), kinds: input.kinds, votes: out })};\n`,
);
console.log(`Wrote ${OUT}`);
