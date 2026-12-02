// Rebuild data/officeholders.js: who held each U.S. Senate and House seat after every general
// election since 2022, and after every special election or appointment in between.
//
//   node scripts/build-officeholders.mjs
//
// Sources:
//   - Seated members, special elections and appointments: unitedstates/congress-legislators
//     (https://github.com/unitedstates/congress-legislators), public domain.
//   - 2026 general-election winners (not sworn in until January 3, 2027): the results tables of
//     Wikipedia's "2026 United States House/Senate elections" articles, which cite the AP.
//     Rerun this script to pick up late calls, runoffs and certification changes.
// Needs Node 18 or newer (built-in fetch). No npm packages.

import { writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "officeholders.js");
const UA = "demo-map-data-build/1.0";

// Each Congress whose seats the map shows. `plan` names the House district boundaries in use.
const CONGRESSES = [
  { congress: 118, start: "2023-01-03", end: "2025-01-03", election: 2022, plan: "118" },
  { congress: 119, start: "2025-01-03", end: "2027-01-03", election: 2024, plan: "119" },
  { congress: 120, start: "2027-01-03", end: "2029-01-03", election: 2026, plan: "120", fromWikipedia: true },
];

// A regular winner sworn in a few days late (e.g. Jim Justice, Jan 14, 2025) still belongs to the
// general election, not to a separate event.
const LATE_SWEARING_IN_DAYS = 30;

const STATES = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO",
  Connecticut: "CT", Delaware: "DE", "District of Columbia": "DC", Florida: "FL", Georgia: "GA",
  Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY",
  Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN",
  Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH",
  "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND",
  Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI",
  "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT",
  Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY",
};
const ON_MAP = new Set(Object.values(STATES)); // the 50 states and D.C.; territories are not drawn

// ------------------------------------------------------------------ helpers

const day = 86400000;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * day).toISOString().slice(0, 10);

async function getJSON(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${url}`);
  return res.json();
}

function partyLetter(party = "") {
  if (/Democrat|DFL/i.test(party)) return "D";
  if (/Republican/i.test(party)) return "R";
  if (/Independent/i.test(party)) return "I";
  if (/Libertarian/i.test(party)) return "L";
  return party.trim().charAt(0).toUpperCase() || "?";
}

const people = [];
const personIndex = new Map();
function person(name) {
  if (!personIndex.has(name)) {
    personIndex.set(name, people.length);
    people.push(name);
  }
  return personIndex.get(name);
}

// ------------------------------------------------------------------ seated members

function displayName(n) {
  // official_full is occasionally wrong in the source (a new member copied from a predecessor),
  // so build the name from its parts.
  return [n.nickname || n.first, n.last, n.suffix].filter(Boolean).join(" ");
}

function seatKey(t) {
  return t.type === "sen" ? `${t.state}-S${t.class}` : `${t.state}-${t.district}`;
}

async function loadTerms() {
  const base = "https://unitedstates.github.io/congress-legislators/";
  const [current, historical] = await Promise.all([
    getJSON(`${base}legislators-current.json`),
    getJSON(`${base}legislators-historical.json`),
  ]);
  const terms = [];
  for (const p of [...current, ...historical]) {
    const name = displayName(p.name);
    for (const t of p.terms) {
      // Keep the previous Congress too, so a seat empty on day one knows when it became vacant.
      if (t.end <= addDays(CONGRESSES[0].start, -731) || !ON_MAP.has(t.state)) continue;
      terms.push({
        id: p.id.bioguide,
        name,
        type: t.type,
        state: t.state,
        district: t.district,
        cls: t.class,
        start: t.start,
        end: t.end,
        how: t.how || "",
        party: partyLetter(t.party),
        // Members who switch parties mid-term carry dated affiliations; t.party is only the latest.
        parties: (t.party_affiliations || []).map((a) => ({ start: a.start, party: partyLetter(a.party) })),
        seat: seatKey(t),
      });
    }
  }
  return terms;
}

const covers = (t, date) => t.start <= date && date < t.end;

// A regular (not special or appointed) term that starts within LATE_SWEARING_IN_DAYS after `date`.
const isLateRegular = (t, date) => !t.how && t.start > date && t.start <= addDays(date, LATE_SWEARING_IN_DAYS);

function holdersAt(terms, date, { lateRegular = false } = {}) {
  const held = new Map();
  for (const t of terms) if (covers(t, date)) held.set(t.seat, t);
  if (lateRegular) for (const t of terms) if (!held.has(t.seat) && isLateRegular(t, date)) held.set(t.seat, t);
  return held;
}

// Whoever held the seat most recently before `date`, even if their term ended the day before.
function previousHolder(terms, seat, date) {
  let best = null;
  for (const t of terms) if (t.seat === seat && t.start < date && (!best || t.start > best.start)) best = t;
  return best;
}

function eventKind(t) {
  if (t.type === "rep" || t.how === "special-election") return "special";
  if (t.how === "appointment") return "appointment";
  return "filled";
}

function seatLabel(t) {
  if (t.type === "sen") return `${t.state} Senate`;
  return t.district === 0 ? (t.state === "DC" ? "DC delegate" : `${t.state}-AL`) : `${t.state}-${t.district}`;
}

const KIND_WORDS = {
  special: ["special election", "special elections"],
  appointment: ["Senate appointment", "Senate appointments"],
  filled: ["vacancy filled", "vacancies filled"],
};

function eventLabel(date, changes) {
  const when = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
  const byKind = new Map();
  for (const c of changes) {
    const list = byKind.get(c.kind) || [];
    list.push(c.kind === "appointment" ? c.term.state : seatLabel(c.term));
    byKind.set(c.kind, list);
  }
  const parts = [...byKind].map(([kind, seats]) => `${seats.join(", ")} ${KIND_WORDS[kind][seats.length > 1 ? 1 : 0]}`);
  return `${when} · ${parts.join("; ")}`;
}

// Snapshot format: house["TX-18"] = [personIndex, party]; senate["OH"] = [[personIndex, party, class], ...]
// note[seat] = [kind, date] marks the seats an event changed. A seat missing from house/senate is vacant.
function partyAt(t, date) {
  let party = t.party;
  for (const a of t.parties) if (a.start <= date) party = a.party;
  return party;
}

function pack(held, date) {
  const house = {};
  const senate = {};
  for (const t of held.values()) {
    if (t.type === "rep") house[t.seat] = [person(t.name), partyAt(t, date)];
    else (senate[t.state] ||= []).push([person(t.name), partyAt(t, date), t.cls]);
  }
  for (const s of Object.values(senate)) s.sort((a, b) => a[2] - b[2]);
  return { house, senate };
}

function vacanciesSince(terms, seats, held, date) {
  // For each seat of this Congress that is empty on `date`, the day its last holder left.
  const last = new Map();
  for (const t of terms) {
    if (!seats.has(t.seat) || t.start > date) continue;
    if (!last.has(t.seat) || t.end > last.get(t.seat)) last.set(t.seat, t.end);
  }
  const out = {};
  for (const [seat, end] of last) if (!held.has(seat) && end <= date) out[seat] = end;
  return out;
}

function seatedSnapshots(terms, c) {
  const inCongress = terms.filter((t) => t.start < c.end && t.end > c.start);
  const seats = new Set(inCongress.map((t) => t.seat));
  const snapshots = [];

  const general = holdersAt(inCongress, c.start, { lateRegular: true });
  // Members who were not in the same chamber the day before (redistricted incumbents are not new).
  const before = new Set([...holdersAt(terms, addDays(c.start, -1)).values()].map((t) => `${t.type}:${t.id}`));
  const fresh = {};
  for (const t of general.values()) if (!before.has(`${t.type}:${t.id}`)) fresh[t.seat] = ["new", t.start];
  snapshots.push({
    id: String(c.election),
    kind: "general",
    label: `${c.election} general election`,
    date: c.start,
    congress: c.congress,
    plan: c.plan,
    ...pack(general, c.start),
    vacant: vacanciesSince(terms, seats, general, c.start),
    note: fresh,
  });

  const eventTerms = inCongress.filter((t) => t.start > c.start && t.start < c.end && !isLateRegular(t, c.start));
  const dates = [...new Set(eventTerms.map((t) => t.start))].sort();
  for (const date of dates) {
    const changes = eventTerms
      .filter((t) => t.start === date)
      // An appointee who wins the special election keeps the seat: nothing changes on the map.
      .filter((t) => previousHolder(terms, t.seat, date)?.id !== t.id)
      .sort((a, b) => seatLabel(a).localeCompare(seatLabel(b)))
      .map((t) => ({ term: t, kind: eventKind(t) }));
    if (!changes.length) continue;
    const held = holdersAt(inCongress, date);
    const note = Object.fromEntries(changes.map(({ term, kind }) => [term.seat, [kind, date]]));
    snapshots.push({
      id: date,
      kind: "event",
      label: eventLabel(date, changes),
      date,
      congress: c.congress,
      plan: c.plan,
      ...pack(held, date),
      vacant: vacanciesSince(terms, seats, held, date),
      note,
    });
  }
  return snapshots;
}

// ------------------------------------------------------------------ 2026 results (Wikipedia)

async function wikitext(page) {
  const url =
    "https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext%7Crevid&format=json&formatversion=2&redirects=1&page=" +
    encodeURIComponent(page);
  const j = await getJSON(url);
  if (!j.parse) throw new Error(`No wikitext for ${page}`);
  return { text: j.parse.wikitext, revid: j.parse.revid, title: j.parse.title };
}

function cleanName(s) {
  return s
    .replace(/<ref[^>]*\/>|<ref[^>]*>.*?<\/ref>/g, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/'''|''/g, "")
    .trim();
}

// Winner line: {{aye}} '''[[Mike Rogers (Alabama politician)|Mike Rogers]]''' (Republican) 63.8%
function winnerOf(row) {
  const m = row.match(/\{\{aye\}\}\s*'''(.+?)'''\s*\(([^)]+)\)/i);
  // "Incumbent re-elected." / "Incumbent reelected." / "Interim appointee elected."
  const returning = /Incumbent re-?elected|appointee elected/i.test(row);
  if (m) return { name: cleanName(m[1]), party: partyLetter(m[2]), returning };
  return null;
}

function section(text, startRe, endRe) {
  const i = text.search(startRe);
  if (i < 0) throw new Error(`Section not found: ${startRe}`);
  const rest = text.slice(text.indexOf("\n", i) + 1);
  const j = rest.search(endRe);
  return j < 0 ? rest : rest.slice(0, j);
}

function rowsOf(text) {
  return text.split(/\n\|-[^\n]*\n/);
}

async function wikipedia2026() {
  const [house, senate] = await Promise.all([
    wikitext("2026 United States House of Representatives elections"),
    wikitext("2026 United States Senate elections"),
  ]);

  // House: one row per district, headed !{{ushr|TX|18|X}}; at-large districts use AL.
  const results = new Map();
  const body = house.text.slice(house.text.search(/^==\s*Alabama\s*==/m));
  for (const row of rowsOf(body)) {
    const head = row.match(/^\s*!\s*(?:[^|{\n]*\|\s*)?\{\{ushr\|([A-Z]{2})\|([^|}]+)/); // "!rowspan=2 |{{ushr|...}}" too
    if (!head || !ON_MAP.has(head[1])) continue;
    const key = `${head[1]}-${head[2] === "AL" ? 0 : +head[2]}`;
    const w = winnerOf(row);
    results.set(key, w ? w : { pending: /\{\{mby\}\}/i.test(row) ? "runoff" : "uncalled" });
  }

  // Senate: the regular (class 2) races and any specials ending with this election.
  const sen = [];
  const regular = section(senate.text, /^===\s*Elections leading to the next Congress/m, /^==/m);
  const specials = section(senate.text, /^===\s*Special elections during the preceding Congress/m, /^==/m);
  for (const [table, defaultClass] of [[regular, 2], [specials, null]]) {
    for (const row of rowsOf(table)) {
      const head = row.match(/^\s*!\s*(?:[^|[\n]*\|\s*)?\[\[[^\]|]*\|([^\]]+)\]\](.*)/);
      if (!head || !STATES[head[1]]) continue;
      const cls = +(head[2].match(/Class (\d)/)?.[1] || defaultClass);
      if (!cls) throw new Error(`No Senate class for ${head[1]}`);
      sen.push({ state: STATES[head[1]], cls, result: winnerOf(row) || { pending: "uncalled" } });
    }
  }

  return {
    house: results,
    senate: sen,
    sources: [house, senate].map((p) => ({ title: p.title, revid: p.revid })),
  };
}

function wikipediaSnapshot(terms, c, wiki, expectedHouseSeats) {
  // Senators whose terms run past January 3, 2027, then this election's winners.
  const continuing = holdersAt(terms, c.start);
  // A winner who already holds the seat (e.g. a special-election winner sworn in weeks before)
  // is not new, even when the results table calls the race an open seat.
  const sitting = holdersAt(terms, addDays(c.start, -1));
  const isNew = (seat, r) => !r.returning && sitting.get(seat)?.name !== r.name;
  const { senate } = pack(continuing, c.start);
  const pending = {};
  const note = {};
  for (const r of wiki.senate) {
    const list = (senate[r.state] ||= []).filter((s) => s[2] !== r.cls);
    if (r.result.pending) pending[`${r.state}-S${r.cls}`] = r.result.pending;
    else {
      list.push([person(r.result.name), r.result.party, r.cls]);
      if (isNew(`${r.state}-S${r.cls}`, r.result)) note[`${r.state}-S${r.cls}`] = ["new", c.start];
    }
    senate[r.state] = list.sort((a, b) => a[2] - b[2]);
  }
  for (const [st, list] of Object.entries(senate)) {
    const open = Object.keys(pending).filter((k) => k.startsWith(`${st}-S`)).length;
    if (st !== "DC" && list.length + open !== 2) throw new Error(`${st} ends up with ${list.length} senators`);
  }

  const house = {};
  for (const [key, r] of wiki.house) {
    if (r.pending) pending[key] = r.pending;
    else {
      house[key] = [person(r.name), r.party];
      if (isNew(key, r)) note[key] = ["new", c.start];
    }
  }
  const voting = [...wiki.house.keys()].filter((k) => !k.startsWith("DC-")).length;
  if (voting !== expectedHouseSeats) throw new Error(`Parsed ${voting} House races, expected ${expectedHouseSeats}`);

  return {
    id: String(c.election),
    kind: "general",
    label: `${c.election} general election`,
    date: c.start,
    congress: c.congress,
    plan: c.plan,
    elect: true,
    house,
    senate,
    vacant: {},
    pending,
    note,
  };
}

// ------------------------------------------------------------------ main

const terms = await loadTerms();
const snapshots = [];
for (const c of CONGRESSES) {
  if (c.fromWikipedia) continue;
  snapshots.push(...seatedSnapshots(terms, c));
}

const wiki = await wikipedia2026();
const last = CONGRESSES.at(-1);
snapshots.push(wikipediaSnapshot(terms, last, wiki, 435));

// Newest first, the order the dropdown lists them in.
snapshots.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

const payload = {
  built: new Date().toISOString().slice(0, 10),
  sources: {
    legislators: "https://github.com/unitedstates/congress-legislators",
    wikipedia: wiki.sources.map((s) => ({
      title: s.title,
      url: `https://en.wikipedia.org/w/index.php?oldid=${s.revid}`,
    })),
  },
  congresses: CONGRESSES.map(({ congress, start, end, election, plan }) => ({ congress, start, end, election, plan })),
  people,
  snapshots,
};

await mkdir(dirname(OUT), { recursive: true });
await writeFile(
  OUT,
  "// Generated by scripts/build-officeholders.mjs. Do not edit by hand.\n" +
    `window.OFFICEHOLDERS = ${JSON.stringify(payload)};\n`,
);

for (const s of snapshots) {
  const house = Object.keys(s.house).length;
  const senate = Object.values(s.senate).reduce((n, l) => n + l.length, 0);
  const extra = s.pending && Object.keys(s.pending).length ? ` pending: ${Object.keys(s.pending).join(", ")}` : "";
  console.log(`${s.label.padEnd(58)} house ${house}  senate ${senate}${extra}`);
}
console.log(`Wrote ${OUT}`);
