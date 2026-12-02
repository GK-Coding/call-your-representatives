(function () {
  "use strict";

  const topo = window.US_DISTRICTS.topology;
  const OFFICE = window.OFFICEHOLDERS;
  const REPORTED = window.REPORTED_VOTES;

  const W = 975;
  const H = 610;
  const PAD = 18;
  const MAX_K = 120;
  const PALETTE = 6; // number of --fill-N colors in styles.css
  const MODES = ["senate", "house", "mine"]; // "mine" is the My Reps tab
  const DC = "11";

  const ordinal = (n) => {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };
  const esc = (s) =>
    String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const asDate = (iso) => new Date(`${iso}T12:00:00Z`);
  const longDate = (iso) =>
    asDate(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const monthYear = (iso) =>
    asDate(iso).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const electionDay = (year) => {
    // First Tuesday after the first Monday in November.
    const d = new Date(Date.UTC(year, 10, 1));
    const monday = 1 + ((8 - d.getUTCDay()) % 7);
    return `${year}-11-${String(monday + 1).padStart(2, "0")}`;
  };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  // ---------------------------------------------------------------- officeholders

  const snapshots = OFFICE.snapshots; // newest first
  const snapById = new Map(snapshots.map((s) => [s.id, s]));
  const people = OFFICE.people;
  const PARTY = { D: "Democrat", R: "Republican", I: "Independent", L: "Libertarian" };

  // ---------------------------------------------------------------- reported votes
  // Closed-door caucus votes have no official record of individual votes; a member's vote here
  // is what named sources reported, each quote checked against its page by the build.

  const caucusVotes = REPORTED.votes;
  const voteById = new Map(caucusVotes.map((v) => [v.id, v]));
  for (const v of caucusVotes) {
    v.byMember = new Map();
    for (const e of v.evidence) {
      for (const m of e.members) {
        if (!v.byMember.has(m)) v.byMember.set(m, []);
        v.byMember.get(m).push(e);
      }
    }
  }

  const KIND = {
    "said-after": { after: true, self: true },
    "reported-after": { after: true, self: false },
    "said-before": { after: false, self: true },
    "reported-before": { after: false, self: false },
    nominated: { after: false, self: true }, // a public act by the member at the meeting, before the ballot
  };
  const isAfter = (e) => KIND[e.kind].after;
  const outletCount = (v, list) => new Set(list.map((e) => v.sources[e.source].group)).size;

  // Statements about the vote itself win over earlier ones. Returns the statements that count, the
  // ones naming an option, and the option they agree on: undefined if none names one, null if
  // they conflict.
  function settle(v, list) {
    const after = list.filter(isAfter);
    const basis = after.length ? after : list;
    const decisive = basis.filter((e) => !v.choices[e.choice].any);
    if (!decisive.length) return { after, basis, decisive, choice: undefined };
    const setOf = (c) => new Set(v.choices[c].includes || [c]);
    let common = setOf(decisive[0].choice);
    for (const e of decisive.slice(1)) common = new Set([...common].filter((x) => setOf(e.choice).has(x)));
    if (!common.size) return { after, basis, decisive, choice: null };
    const exact = decisive.find((e) => !v.choices[e.choice].includes);
    const choice = exact
      ? exact.choice
      : decisive.reduce((a, e) => (setOf(e.choice).size < setOf(a).size ? e.choice : a), decisive[0].choice);
    return { after, basis, decisive, choice };
  }

  // The tooltip's short status: everything the sources say, regardless of the evidence filter.
  function memberStatus(v, key) {
    const items = v.byMember.get(key) || [];
    if (!items.length) return { kind: "none", label: "No public report found", n: 0 };
    const { after, basis, decisive, choice } = settle(v, items);
    const kinds = new Set((decisive.length ? decisive : basis).map((e) => e.kind));
    const timing = after.length
      ? kinds.has("said-after") ? "said after the vote" : "reported after the vote"
      : kinds.has("said-before") ? "said before the vote" : kinds.has("nominated") ? "nominated him at the meeting" : "reported before the vote";
    if (choice === undefined) return { kind: "open", label: v.choices[basis[0].choice].label, n: outletCount(v, basis), timing };
    if (choice === null) {
      const n = outletCount(v, decisive);
      return { kind: "split", label: "Split", n, timing, conflicting: n === 1 && new Set(decisive.map((e) => e.source)).size > 1 };
    }
    return { kind: "choice", choice, label: v.choices[choice].label, n: outletCount(v, decisive), timing };
  }

  const statusText = (s) =>
    s.kind === "none"
      ? s.label
      : `${s.label} · ${plural(s.n, "source")}${s.conflicting ? " (conflicting reports)" : ""}, ${s.timing}`;

  // ---------------------------------------------------------------- known, unclear, unknown
  // Under the evidence filter each caucus member's vote is known (accepted sources agree on one
  // option, from at least `min` outlets), unclear (has sources that don't settle it) or unknown
  // (no sources). All votes ⊃ unclear ⊃ unknown; see README.md for the arithmetic.

  const DEFAULT_EVIDENCE = { after: true, before: true, self: true, others: true, min: 3 };
  const evidence = { ...DEFAULT_EVIDENCE };
  const accepts = (e) =>
    (KIND[e.kind].after ? evidence.after : evidence.before) && (KIND[e.kind].self ? evidence.self : evidence.others);
  const evidenceKey = (ev = evidence) =>
    `${ev.after ? "a" : ""}${ev.before ? "b" : ""}${ev.self ? "m" : ""}${ev.others ? "o" : ""}${ev.min}`;
  function parseEvidenceKey(key) {
    const m = /^(a?)(b?)(m?)(o?)(\d+)$/.exec(key || "");
    return m && { after: !!m[1], before: !!m[2], self: !!m[3], others: !!m[4], min: Math.max(1, +m[5]) };
  }

  function rosterOf(v) {
    const s = snapById.get(v.snapshot);
    const rows = [];
    if (v.chamber === "senate") {
      for (const [abbr, list] of Object.entries(s.senate)) {
        for (const [pi, party] of list) if (v.parties.includes(party)) rows.push({ key: `${abbr}|${people[pi]}`, name: people[pi], where: abbr });
      }
    } else {
      for (const [seat, [pi, party]] of Object.entries(s.house)) {
        if (v.parties.includes(party)) rows.push({ key: `${seat}|${people[pi]}`, name: people[pi], where: seat.replace(/-0$/, "-AL") });
      }
    }
    return rows;
  }

  // Evidence grouped by what it says, biggest group first.
  const byChoice = (v, list) =>
    [...d3.group(list, (e) => e.choice)].map(([choice, items]) => ({ choice, items, n: outletCount(v, items) })).sort((a, b) => b.n - a.n);

  function classify(v, key) {
    const items = v.byMember.get(key) || [];
    if (!items.length) return { cat: "unknown", items };
    const accepted = items.filter(accepts);
    if (!accepted.length) {
      return { cat: "unclear", reason: "filtered", items, groups: [{ choice: null, items, n: outletCount(v, items) }] };
    }
    const { basis, decisive, choice } = settle(v, accepted);
    if (choice === undefined) return { cat: "unclear", reason: "undecided", items, groups: byChoice(v, basis) };
    if (choice === null) return { cat: "unclear", reason: "conflict", items, groups: byChoice(v, decisive) };
    const option = v.tally.find((t) => t.choices.includes(choice)) || null;
    const groups = [{ choice, items: decisive, n: outletCount(v, decisive) }];
    if (!option) return { cat: "unclear", reason: "partial", items, choice, groups };
    if (groups[0].n < evidence.min) return { cat: "unclear", reason: "few", items, choice, option, groups };
    return { cat: "known", items, choice, option, groups };
  }

  // The three pools, recomputed when the evidence filter changes. The unknown subset is a range:
  // unclear members with sources could hold any option.
  function pools(v) {
    const sig = evidenceKey();
    if (v.pools && v.pools.sig === sig) return v.pools;
    const roster = rosterOf(v);
    const known = new Map(v.tally.map((t) => [t.option, 0]));
    let withSources = 0;
    for (const r of roster) {
      const c = classify(v, r.key);
      if (c.cat === "known") known.set(c.option.option, known.get(c.option.option) + 1);
      else if (c.cat === "unclear") withSources += 1;
    }
    const options = v.tally.map((t) => ({ label: t.label, count: t.count, known: known.get(t.option), left: t.count - known.get(t.option) }));
    const unclear = d3.sum(options, (o) => o.left);
    const unknown = Math.max(0, unclear - withSources);
    for (const o of options) {
      o.min = Math.max(0, o.left - withSources);
      o.max = Math.max(0, Math.min(o.left, unknown));
    }
    v.pools = {
      sig,
      total: d3.sum(options, (o) => o.count),
      options,
      unclear,
      withSources,
      unknown,
      roster: roster.length,
      conflict: options.filter((o) => o.left < 0), // sources put more members in an option than its total
    };
    return v.pools;
  }

  // Whole percents, but never round a nonzero share down to 0.
  const pct = (n, d) => {
    if (!d || !n) return "0";
    const p = (n / d) * 100;
    return p < 1 ? "<1" : String(Math.round(p));
  };
  const breakdown = (p, field, denom) =>
    p.options
      .filter((o) => o[field] > 0)
      .map((o) => `${esc(o.label)} ${o[field]} (${pct(o[field], denom)}%)`)
      .join(" · ");
  const rangeBreakdown = (p) =>
    p.options
      .filter((o) => o.max > 0)
      .map((o) =>
        o.min === o.max
          ? `${esc(o.label)} ${o.min} (${pct(o.min, p.unknown)}%)`
          : `${esc(o.label)} ${o.min}–${o.max} (${pct(o.min, p.unknown)}–${pct(o.max, p.unknown)}%)`,
      )
      .join(" · ");
  const conflictText = (p) =>
    `The accepted sources put more members in ${p.conflict.map((o) => o.label).join(" and ")} than the reported total, so the unclear votes can't be split.`;

  // One line for the map tooltip, for members whose vote isn't known.
  function unclearLine(v) {
    const p = pools(v);
    if (p.conflict.length) return conflictText(p);
    const parts = p.options.filter((o) => o.left > 0).map((o) => `${o.label} ${o.left}`);
    return `Unclear: ${p.unclear} of ${p.total} votes · ${parts.join(" · ")}`;
  }

  // ---------------------------------------------------------------- geometry
  // The 119th Congress districts ("congress") are the base House map; congress118 / congress120
  // hold only the states whose lines differ in those Congresses.

  const plans = [...new Set(snapshots.map((s) => s.plan))];
  function planGeometries(plan) {
    const base = topo.objects.congress.geometries;
    const override = topo.objects[`congress${plan}`];
    if (!override) return base;
    const changed = new Set(override.geometries.map((g) => g.properties.STATEFP));
    return base.filter((g) => !changed.has(g.properties.STATEFP)).concat(override.geometries);
  }

  const senateGeoms = topo.objects.states.geometries;
  const senateFeatures = senateGeoms.map((g) => topojson.feature(topo, g));
  const projection = d3
    .geoIdentity()
    .reflectY(true)
    .fitExtent([[PAD, PAD], [W - PAD, H - PAD]], { type: "FeatureCollection", features: senateFeatures });
  const path = d3.geoPath(projection).digits(2);

  const states = new Map();
  for (const f of senateFeatures) {
    const p = f.properties;
    states.set(p.STATEFP, { fp: p.STATEFP, name: p.NAME, abbr: p.STUSPS, feature: f, house: 0 });
  }
  for (const g of topo.objects.congress.geometries) {
    if (g.properties.cd !== "98") states.get(g.properties.STATEFP).house += 1;
  }

  const stateList = [...states.values()].sort((a, b) => d3.ascending(a.name, b.name));
  const byAbbr = new Map(stateList.map((s) => [s.abbr, s]));
  const realStates = stateList.filter((s) => s.fp !== DC);
  const totals = { senate: realStates.length * 2, house: d3.sum(realStates, (s) => s.house) };
  const atLarge = realStates.filter((s) => s.house === 1).map((s) => s.abbr);

  // Everything the app needs from a shape, computed once. The decoded coordinates are dropped
  // afterwards: the outline string `d` is all that's drawn.
  function describe(f, mode) {
    const p = f.properties;
    const s = states.get(p.STATEFP);
    f.mode = mode;
    f.fp = p.STATEFP;
    f.state = s;

    if (mode === "senate") {
      f.label = s.abbr;
      f.title = s.name;
      f.sub = f.fp === DC ? "No U.S. senators · 1 non-voting House delegate" : `2 U.S. senators · ${plural(s.house, "House seat")}`;
    } else {
      f.seat = `${s.abbr}-${p.cd === "98" || p.cd === "00" ? 0 : +p.cd}`;
      if (p.cd === "98") {
        f.label = "DC";
        f.title = "D.C. delegate district";
        f.sub = "Elects one non-voting delegate";
        f.chip = "Del.";
        f.order = 0;
      } else if (p.cd === "00") {
        f.label = `${s.abbr}-AL`;
        f.title = `${s.name} at-large district`;
        f.sub = "One representative for the whole state";
        f.chip = "AL";
        f.order = 0;
      } else {
        const n = +p.cd;
        f.label = `${s.abbr}-${n}`;
        f.title = `${s.name}'s ${ordinal(n)} congressional district`;
        f.sub = `U.S. House · ${n} of ${s.house}`;
        f.chip = String(n);
        f.order = n;
      }
    }

    f.bounds = path.bounds(f);
    f.lp = p.lx != null ? projection([p.lx * 100, p.ly * 100]) : path.centroid(f);
    f.labelW = f.label.length * 6.4 + 6;
    f.d = path(f);
    f.geometry = null;
  }

  // Districts that are the same in several Congresses share one feature.
  const featureCache = new Map();
  senateFeatures.forEach((f, i) => {
    describe(f, "senate");
    featureCache.set(senateGeoms[i], f);
  });
  function featureFor(g, mode) {
    let f = featureCache.get(g);
    if (!f) {
      f = topojson.feature(topo, g);
      describe(f, mode);
      featureCache.set(g, f);
    }
    return f;
  }

  // Color each layer so that neighbouring shapes never share a fill (DSatur graph coloring).
  function colorize(geometries) {
    const nb = topojson.neighbors(geometries);
    const n = geometries.length;
    const color = new Array(n).fill(-1);
    const sat = geometries.map(() => new Set());
    const used = new Array(PALETTE).fill(0);
    for (let step = 0; step < n; step++) {
      let best = -1;
      for (let i = 0; i < n; i++) {
        if (color[i] !== -1) continue;
        if (best === -1 || sat[i].size > sat[best].size || (sat[i].size === sat[best].size && nb[i].length > nb[best].length)) best = i;
      }
      let c = -1;
      for (let k = 0; k < PALETTE; k++) if (!sat[best].has(k) && (c === -1 || used[k] < used[c])) c = k;
      if (c === -1) {
        console.warn("A shape shares a color with a neighbour");
        c = step % PALETTE;
      }
      color[best] = c;
      used[c] += 1;
      for (const j of nb[best]) sat[j].add(c);
    }
    return color;
  }

  // ---------------------------------------------------------------- map

  const wrap = document.querySelector(".map-wrap");
  const tooltip = document.getElementById("tooltip");
  const panel = document.getElementById("panel");
  const modeButtons = d3.selectAll(".modes button");
  const snapPicker = document.getElementById("snapshot");
  const votePicker = document.getElementById("vote");
  const pickHint = document.querySelector('[data-mode="mine"] .mode-meta');

  // The SVG viewBox tracks the element's pixel size; baseG fits the W×H drawing into it and
  // zoomG carries the pan/zoom transform on top.
  const svg = d3.select("#map");
  const bg = svg.append("rect").attr("class", "bg").on("click", () => reset());
  const zoomG = svg.append("g");
  const baseG = zoomG.append("g");

  baseG
    .append("path")
    .attr("class", "nation-line")
    .attr("d", path(topojson.mesh(topo, topo.objects.states, (a, b) => a === b)));
  baseG
    .append("path")
    .attr("class", "state-lines")
    .attr("d", path(topojson.mesh(topo, topo.objects.states, (a, b) => a !== b)));
  const changedLine = baseG.append("path").attr("class", "changed-line");
  const selectedLine = baseG.append("path").attr("class", "selected-line");
  const districtLine = baseG.append("path").attr("class", "district-line");
  const hoverLine = baseG.append("path").attr("class", "hover-line");
  const labelsRoot = baseG.append("g");

  // Map layers ("senate", "house118", …), each built the first time it's shown.
  const built = {};
  function layer(key) {
    if (built[key]) return built[key];
    const mode = key === "senate" ? "senate" : "house";
    const geometries = key === "senate" ? senateGeoms : planGeometries(key.slice(5));
    const features = geometries.map((g) => featureFor(g, mode));
    const colors = colorize(geometries);
    const g = baseG.insert("g", ".nation-line").attr("class", `layer layer-${mode} off gone`);
    const paths = g
      .selectAll("path")
      .data(features)
      .join("path")
      .attr("class", (f, i) => `feat c${colors[i]}`)
      .attr("d", (f) => f.d);
    g.on("pointerover", (e) => e.target.__data__ && hover(e.target.__data__, e))
      .on("pointermove", moveTip)
      .on("pointerout", () => hover(null))
      .on("click", (e) => e.target.__data__ && onFeatureClick(e.target.__data__));
    const labelG = labelsRoot.append("g").attr("class", "labels gone");
    const labels = labelG
      .selectAll("text")
      .data(features)
      .join("text")
      .attr("x", (f) => f.lp[0])
      .attr("y", (f) => f.lp[1])
      .text((f) => f.label);
    return (built[key] = { features, g, paths, labelG, labels });
  }

  // ---------------------------------------------------------------- state

  let mode = "senate";
  let snap = snapshots[0];
  let cvote = null; // the selected caucus vote, or null for "No vote"
  let curKey = null;
  let selState = null;
  let selDistrict = null;
  let k = 1; // zoom scale
  let vw = W; // viewport size in CSS pixels
  let vh = H;
  let s0 = 1; // scale that fits the W×H drawing into the viewport
  let ox = 0;
  let oy = 0;

  const current = () => layer(curKey).features;
  const keyFor = (m) => (m === "senate" ? "senate" : `house${snap.plan}`);
  // The selected vote shows on its own chamber's map, and on My Reps.
  const voteHere = () => !!cvote && (cvote.chamber === mode || mode === "mine");
  // Whether a member took part in it: its chamber, and the caucus that held it.
  const inVote = (r) => !r.empty && voteHere() && r.chamber === cvote.chamber && cvote.parties.includes(r.party);

  // "NY" or "NY-S1" is a state, "NY-7" or "NY-0" a district on the current House map.
  function featureAt(where) {
    const [abbr, rest] = where.split("-");
    if (!rest || rest.startsWith("S")) return byAbbr.get(abbr)?.feature;
    return layer(keyFor("house")).features.find((f) => f.seat === where);
  }

  // ---------------------------------------------------------------- zoom

  let labelFrame = 0;
  const zoom = d3
    .zoom()
    .scaleExtent([1, MAX_K])
    .on("zoom", (e) => {
      zoomG.attr("transform", e.transform);
      k = e.transform.k;
      if (!labelFrame) labelFrame = requestAnimationFrame(updateLabels);
    });
  svg.call(zoom).on("dblclick.zoom", null);

  function zoomTo(bounds, fill, animate) {
    let t = d3.zoomIdentity;
    if (bounds) {
      const [[x0, y0], [x1, y1]] = bounds.map(([x, y]) => [ox + x * s0, oy + y * s0]);
      const s = Math.min(MAX_K, fill / Math.max((x1 - x0) / vw, (y1 - y0) / vh));
      t = d3.zoomIdentity.translate(vw / 2, vh / 2).scale(s).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    }
    (animate ? svg.transition().duration(750) : svg.interrupt()).call(zoom.transform, t);
  }

  // Zoom to the selected district, else the selected state, else the whole country.
  function frame(animate = true) {
    if (selDistrict) zoomTo(selDistrict.bounds, 0.55, animate);
    else if (selState) zoomTo(states.get(selState).feature.bounds, 0.86, animate);
    else zoomTo(null, 0, animate);
  }

  function resize() {
    const r = svg.node().getBoundingClientRect();
    if (!r.width || !r.height) return;
    vw = r.width;
    vh = r.height;
    s0 = Math.min(vw / W, vh / H);
    ox = (vw - W * s0) / 2;
    oy = (vh - H * s0) / 2;
    svg.attr("viewBox", `0 0 ${vw} ${vh}`);
    bg.attr("width", vw).attr("height", vh);
    baseG.attr("transform", `translate(${ox},${oy}) scale(${s0})`);
    zoom.extent([[0, 0], [vw, vh]]).translateExtent([[-vw * 0.25, -vh * 0.25], [vw * 1.25, vh * 1.25]]);
  }

  function labelVisible(f) {
    if (mode !== "senate" && selState && f.fp !== selState) return false;
    const [[x0, y0], [x1, y1]] = f.bounds;
    const px = k * s0;
    return (x1 - x0) * px >= f.labelW * 1.1 && (y1 - y0) * px >= 16;
  }

  function updateLabels() {
    labelFrame = 0;
    if (!curKey) return;
    const l = layer(curKey);
    l.labelG.attr("font-size", 11 / (k * s0)).attr("stroke-width", 3 / (k * s0));
    l.labels.classed("hide", (f) => !labelVisible(f));
  }

  // ---------------------------------------------------------------- who holds a seat

  const NOTE_TEXT = {
    special: (d) => `Won a special election · took office ${longDate(d)}`,
    appointment: (d) => `Appointed · took office ${longDate(d)}`,
    filled: (d) => `Took office ${longDate(d)}`,
    new: () => (snap.elect ? "Newly elected" : "New this Congress"),
  };
  const PENDING_TEXT = { runoff: "Runoff pending", uncalled: "Race not yet called" };

  const noteFor = (seat) => {
    const n = snap.note[seat];
    return n ? NOTE_TEXT[n[0]](n[1]) : "";
  };
  const emptySeat = (seat) =>
    snap.pending?.[seat]
      ? PENDING_TEXT[snap.pending[seat]] || "Result pending"
      : snap.vacant[seat]
        ? `Vacant since ${monthYear(snap.vacant[seat])}`
        : null;
  const elect = (title, seat) => (snap.elect && snap.note[seat] ? `${title}-elect` : title);

  // Rows of { title, name, party, note, key, chamber } (or { empty, chamber }) for a feature in the
  // current snapshot. `key` ("NY|Name" or "NY-7|Name") identifies the member in the vote data.
  function holders(f) {
    if (f.mode === "senate") {
      if (f.fp === DC) return [{ empty: "No U.S. senators", chamber: "senate" }];
      const abbr = f.state.abbr;
      const rows = (snap.senate[abbr] || []).map(([pi, party, cls]) => ({
        title: elect("Sen.", `${abbr}-S${cls}`),
        name: people[pi],
        party,
        note: noteFor(`${abbr}-S${cls}`),
        key: `${abbr}|${people[pi]}`,
        chamber: "senate",
      }));
      for (const cls of [1, 2, 3]) {
        const empty = emptySeat(`${abbr}-S${cls}`);
        if (empty) rows.push({ empty, chamber: "senate" });
      }
      while (rows.length < 2) rows.push({ empty: "Vacant", chamber: "senate" });
      return rows;
    }
    const h = snap.house[f.seat];
    if (!h) return [{ empty: emptySeat(f.seat) || "Vacant", chamber: "house" }];
    return [{
      title: elect(f.fp === DC ? "Del." : "Rep.", f.seat),
      name: people[h[0]],
      party: h[1],
      note: noteFor(f.seat),
      key: `${f.seat}|${people[h[0]]}`,
      chamber: "house",
    }];
  }

  // The member's short status in the selected vote, if it shows here.
  function voteLine(r) {
    if (r.empty || !voteHere() || r.chamber !== cvote.chamber) return null;
    if (!cvote.parties.includes(r.party)) return { kind: "outside", text: "Not part of this caucus vote" };
    const s = memberStatus(cvote, r.key);
    const unknown = classify(cvote, r.key).cat === "known" ? null : unclearLine(cvote);
    return { kind: s.kind, text: statusText(s), unknown };
  }

  // In the side panel (inPanel), a member who took part in the selected vote gets the full vote
  // statement instead of the tooltip's short status, and the line drops what its words already say.
  function holderHTML(rows, inPanel = false) {
    return rows
      .map((r) => {
        if (r.empty) return `<div class="holder empty">${esc(r.empty)}</div>`;
        const statement = inPanel && inVote(r) ? statementHTML(cvote, r) : "";
        const v = statement ? null : voteLine(r);
        const vote = v
          ? `<div class="vote-line v-${v.kind}">${esc(v.text)}</div>` + (v.unknown ? `<div class="vote-unknown">${esc(v.unknown)}</div>` : "")
          : "";
        const dot = inPanel ? "" : `<i class="party p-${esc(r.party)}" title="${esc(PARTY[r.party] || r.party)}"></i>`;
        const note = inPanel && r.title.endsWith("-elect") ? "" : r.note;
        return (
          `<div class="holder">${dot}` +
          `<span>${esc(r.title)} <b>${esc(r.name)}</b> (${esc(r.party)})` +
          (note ? `<small>${esc(note)}</small>` : "") +
          `${vote}</span></div>${statement}`
        );
      })
      .join("");
  }

  // ---------------------------------------------------------------- vote statement
  // What the sources say (each "N sources" opens a popover listing them), then how the relevant
  // pool of votes split.

  let srcGroups = []; // popover contents for the "N sources" links in the current panel

  function srcLink(v, group) {
    const id = srcGroups.push({ v, ...group }) - 1;
    return `<button type="button" class="src-link" data-src="${id}" aria-haspopup="dialog">${plural(group.n, "source")}</button>`;
  }
  const says = (n) => (n === 1 ? "says" : "say");

  function phrase(v, group) {
    const said = v.choices[group.choice].said;
    if (said.nominated && group.items.every((e) => e.kind === "nominated")) return said.nominated;
    return group.items.some(isAfter) ? said.after : said.before;
  }

  const CAT_LABEL = { known: "Known", unclear: "Unclear", unknown: "Unknown" };

  function statementHTML(v, r) {
    const c = classify(v, r.key);
    const p = pools(v);
    const name = esc(r.name);
    const g = c.groups && c.groups[0];
    const claim = (x, who = name) => `${srcLink(v, x)} ${says(x.n)} ${who} ${esc(phrase(v, x))}`;
    let main;
    if (c.cat === "unknown") main = `We don't know who ${name} voted for.`;
    else if (c.cat === "known") main = `${claim(g)}.`;
    else if (c.reason === "few") main = `${claim(g)}, short of the ${evidence.min} outlets needed to count it.`;
    else if (c.reason === "partial") main = `${claim(g)}, but not who they voted for.`;
    else if (c.reason === "conflict") main = `Sources disagree on ${name}: ${c.groups.map((x) => claim(x, "they")).join("; ")}.`;
    else if (c.reason === "undecided") main = `${c.groups.map((x, i) => claim(x, i ? "they" : name)).join("; ")}.`;
    else main = `${srcLink(v, g)} ${g.n === 1 ? "mentions" : "mention"} ${name}, but your evidence filter leaves ${g.n === 1 ? "it" : "them all"} out.`;

    let pool;
    if (c.cat === "known") pool = `<p class="vs-pool"><span>Of all ${p.total} caucus members:</span> ${breakdown(p, "count", p.total)}</p>`;
    else if (p.conflict.length) pool = `<p class="vs-pool">${esc(conflictText(p))}</p>`;
    else {
      pool = `<p class="vs-pool"><span>Of the ${p.unclear} unclear votes:</span> ${breakdown(p, "left", p.unclear)}</p>`;
      if (c.cat === "unknown" && p.unknown) {
        pool += `<p class="vs-range"><span>Of the ${p.unknown} votes with no sources at all:</span> ${rangeBreakdown(p)}</p>`;
      }
    }

    const quotes = c.items.length
      ? `<details class="quotes"><summary>All ${plural(c.items.length, "quote")}</summary>${evidenceHTML(v, r.key)}</details>`
      : "";
    return `
      <div class="vote-statement cat-${c.cat}">
        <div class="cat-tag">${CAT_LABEL[c.cat]}</div>
        <p class="vs-main">${main}</p>
        ${pool}
        ${quotes}
      </div>`;
  }

  // ---------------------------------------------------------------- tooltip

  let hovered = null;
  function hover(f, e) {
    if (f !== hovered) {
      hovered = f;
      hoverLine.attr("d", f ? f.d : null);
    }
    if (!f) {
      tooltip.hidden = true;
      return;
    }
    if (!e) return;
    let body = holderHTML(holders(f));
    if (mode === "mine") {
      body = `<div class="tip-head">Representative</div>${body}<div class="tip-head">Senators</div>${holderHTML(holders(f.state.feature))}`;
    }
    tooltip.innerHTML = `<strong>${esc(f.title)}</strong><span>${esc(f.sub)}</span>${body}`;
    tooltip.hidden = false;
    moveTip(e);
  }

  function moveTip(e) {
    if (tooltip.hidden) return;
    const box = wrap.getBoundingClientRect();
    const tw = tooltip.offsetWidth;
    const th = tooltip.offsetHeight;
    let x = e.clientX - box.left + 14;
    let y = e.clientY - box.top + 14;
    if (x + tw > box.width - 8) x = e.clientX - box.left - tw - 14;
    if (y + th > box.height - 8) y = e.clientY - box.top - th - 14;
    tooltip.style.left = `${Math.max(4, x)}px`;
    tooltip.style.top = `${Math.max(4, y)}px`;
  }

  // ---------------------------------------------------------------- actions

  function onFeatureClick(f) {
    if (mode === "senate" || (mode === "house" && f.fp !== selState)) selectState(f.fp);
    else selectDistrict(f);
  }

  function select(fp, district = null, animate = true) {
    selState = fp;
    selDistrict = district;
    frame(animate);
    update();
  }
  const selectState = (fp, animate) => select(fp, null, animate);
  const selectDistrict = (f, animate) => select(f.fp, f, animate);
  const reset = (animate) => select(null, null, animate);
  const goTo = (f) => (f.mode === "senate" ? selectState(f.fp) : selectDistrict(f));

  // Cross-fade from the visible layer to another one (another chamber, or another House map).
  let fadeTimer = 0;
  function showLayer(next) {
    if (next === curKey) return;
    const prev = curKey;
    const shown = layer(next);
    curKey = next;
    clearTimeout(fadeTimer);
    for (const [key, l] of Object.entries(built)) {
      if (key !== next && key !== prev) l.g.classed("off", true).classed("gone", true);
      l.labelG.classed("gone", key !== next);
    }
    shown.g.classed("gone", false);
    shown.g.node().getBoundingClientRect(); // let the fade-in start from 0
    shown.g.classed("off", false);
    if (prev) {
      built[prev].g.classed("off", true);
      fadeTimer = setTimeout(() => built[prev].g.classed("gone", true), 360);
    }
  }

  // A selected district follows to the new map by seat; the Senate map has none, so it clears.
  function switchLayer() {
    const key = keyFor(mode);
    if (selDistrict && key !== curKey) selDistrict = layer(key).features.find((f) => f.seat === selDistrict.seat) || null;
    hover(null);
    showLayer(key);
  }

  function setMode(next) {
    if (next === mode || !MODES.includes(next)) return;
    mode = next;
    switchLayer();
    update();
  }

  // Picking another point in time leaves the vote: its members are the ones elected in 2026.
  function setSnapshot(id) {
    const next = snapById.get(id);
    if (!next || next === snap) return;
    snap = next;
    if (cvote && cvote.snapshot !== snap.id) cvote = null;
    switchLayer();
    update();
  }

  // Picking a vote shows the officeholders who took part, on its chamber's map unless on My Reps.
  function setVote(id) {
    cvote = voteById.get(id) || null;
    if (cvote) {
      snap = snapById.get(cvote.snapshot) || snap;
      if (!voteHere()) mode = cvote.chamber;
      switchLayer();
    }
    hover(null);
    update();
  }

  // Seats an event changed get an accent outline (a general election changes too many to outline).
  function changedFeatures() {
    if (snap.kind !== "event") return [];
    const seats = Object.keys(snap.note);
    if (mode === "senate") {
      const abbrs = new Set(seats.filter((s) => s.includes("-S")).map((s) => s.split("-")[0]));
      return current().filter((f) => abbrs.has(f.state.abbr));
    }
    const set = new Set(seats);
    return current().filter((f) => set.has(f.seat));
  }

  function update() {
    for (const l of Object.values(built)) l.paths.classed("dim", (f) => selState !== null && f.fp !== selState);
    changedLine.attr("d", changedFeatures().map((f) => f.d).join("") || null);
    selectedLine.attr("d", selState ? states.get(selState).feature.d : null);
    districtLine.attr("d", selDistrict ? selDistrict.d : null);
    modeButtons.attr("aria-pressed", function () {
      return String(this.dataset.mode === mode);
    });
    pickHint.hidden = mode === "mine" && !!selDistrict;
    snapPicker.value = snap.id;
    votePicker.value = cvote ? cvote.id : "";
    syncEvidenceControl();
    updateLabels();
    renderPanel();
    const where = selDistrict ? `/${selDistrict.seat}` : selState ? `/${states.get(selState).abbr}` : "";
    const ev = cvote && evidenceKey() !== evidenceKey(DEFAULT_EVIDENCE) ? `&ev=${evidenceKey()}` : "";
    const hash = `#${mode}${where}@${snap.id}${cvote ? `&vote=${cvote.id}` : ""}${ev}`;
    if (location.hash !== hash) history.replaceState(null, "", hash);
  }

  // ---------------------------------------------------------------- panel: reported vote

  const voteName = (v) => `${v.title} · ${longDate(v.date)}`;
  const newestFirst = (v) => (a, b) => (v.sources[b.source].published || "").localeCompare(v.sources[a.source].published || "");

  function sourceLink(v, id, newTab = false) {
    const s = v.sources[id];
    const target = newTab ? ' target="_blank" rel="noopener noreferrer"' : "";
    const arrow = newTab ? " ↗" : "";
    const date = s.published ? ` · ${esc(longDate(s.published))}` : "";
    const archived = s.archived ? ` · <a href="${esc(s.archived)}"${target}>archived copy${arrow}</a>` : "";
    return `<a href="${esc(s.url)}"${target} title="${esc(s.title)}">${esc(s.publisher)}${arrow}</a>${date}${archived}`;
  }

  // Every quote that mentions one member: statements after the vote first, newest first.
  function evidenceHTML(v, key) {
    const items = [...(v.byMember.get(key) || [])].sort((a, b) => isAfter(b) - isAfter(a) || newestFirst(v)(a, b));
    return items
      .map(
        (e) => `
        <div class="evidence">
          <div class="ev-head"><b>${esc(v.choices[e.choice].label)}</b> · ${esc(REPORTED.kinds[e.kind])}</div>
          <blockquote>${esc(e.quote)}</blockquote>
          <div class="ev-source">${sourceLink(v, e.source)}</div>
          ${e.note ? `<div class="ev-note">${esc(e.note)}</div>` : ""}
        </div>`,
      )
      .join("");
  }

  // Everyone who took part, grouped as known / unclear / unknown. Names zoom to the member.
  const UNCLEAR_GROUP = {
    conflict: [2, "sources disagree"],
    few: [3, ""], // depends on the filter; see below
    partial: [4, "only rules a candidate out"],
    undecided: [5, "undecided or wouldn't say"],
    filtered: [6, "sources left out by the evidence filter"],
  };
  function rosterGroups(v) {
    const groups = new Map();
    for (const r of rosterOf(v)) {
      const c = classify(v, r.key);
      let rank;
      let label;
      if (c.cat === "known") [rank, label] = [1, `Known · ${v.choices[c.choice].label}`];
      else if (c.cat === "unknown") [rank, label] = [9, "Unknown · no sources"];
      else {
        rank = UNCLEAR_GROUP[c.reason][0];
        label = `Unclear · ${c.reason === "few" ? `fewer than ${evidence.min} outlets agree` : UNCLEAR_GROUP[c.reason][1]}`;
      }
      if (!groups.has(label)) groups.set(label, { label, rank, rows: [] });
      groups.get(label).rows.push({ ...r, n: outletCount(v, c.items) });
    }
    return [...groups.values()].sort((a, b) => a.rank - b.rank || b.rows.length - a.rows.length);
  }

  function voteCard() {
    const v = cvote;
    const results = v.results.map((r) => `<blockquote>${esc(r.quote)}</blockquote><div class="ev-source">${sourceLink(v, r.source)}</div>`).join("");
    const groups = rosterGroups(v);
    const total = d3.sum(groups, (g) => g.rows.length);
    const covered = total - (groups.find((g) => g.rank === 9)?.rows.length || 0);
    const outlets = new Set(v.sources.map((s) => s.group)).size;
    const list = groups
      .map((g) => {
        const names = g.rows
          .sort((a, b) => d3.ascending(a.where, b.where))
          .map((r) => `<button type="button" class="member" data-member="${esc(r.key)}">${esc(r.name)} <span class="muted">${esc(r.where)}${r.n ? ` · ${r.n}` : ""}</span></button>`)
          .join("");
        return `<details class="group"${g.rank === 9 ? "" : " open"}><summary>${esc(g.label)} <span class="muted">(${g.rows.length})</span></summary><div class="members">${names}</div></details>`;
      })
      .join("");
    const p = pools(v);
    const totalsRows = v.tally
      .map((t, i) => {
        const o = p.options[i];
        const cites = [...new Set(t.cites.map((c) => c.source))].map((id) => sourceLink(v, id)).join("; ");
        return `<tr><td>${esc(t.label)}</td><td>${t.count}</td><td>${o.known}</td><td>${o.left}</td></tr>
          <tr class="cite-row"><td colspan="4">${t.derived ? `${esc(t.derived)}: ` : ""}${cites}</td></tr>`;
      })
      .join("");
    const offMap = p.total !== p.roster ? ` The reported totals cover ${p.total} caucus members; this map shows ${p.roster}.` : "";
    const elsewhere = voteHere()
      ? ""
      : `<p><button type="button" class="link" data-mode="${v.chamber}">Show the ${v.chamber === "senate" ? "Senate" : "House"} map</button> to see each member's reported vote.</p>`;
    return `
      <div class="snap-card vote-card">
        <div class="eyebrow">Reported vote</div>
        <strong>${esc(voteName(v))}</strong>
        <p>${esc(v.body)}. ${esc(v.ballot)}</p>
        <p class="caveat">There's no official record of individual votes: each member's vote is what named sources reported. A vote counts as known when ${esc(evidenceSummary(true))}; change that with the Evidence button.</p>
        ${elsewhere}
        <h4>Known and unclear votes</h4>
        <table class="vote-totals">
          <thead><tr><th>Option</th><th>Reported</th><th>Known</th><th>Unclear</th></tr></thead>
          <tbody>${totalsRows}</tbody>
          <tfoot><tr><td>Total</td><td>${p.total}</td><td>${p.total - p.unclear}</td><td>${p.unclear}</td></tr></tfoot>
        </table>
        <p class="caveat">Unclear = reported total minus known: ${plural(p.withSources, "member")} with sources that don't settle it, and ${p.unknown} with no sources at all (unknown).${offMap}</p>
        ${p.conflict.length ? `<p class="v-split">${esc(conflictText(p))}</p>` : ""}
        <h4>Reported result</h4>
        ${results}
        <h4>Members · ${covered} of ${total} named in ${plural(outlets, "outlet")}</h4>
        <p class="caveat">The number after each name is how many outlets report it.</p>
        ${list}
      </div>`;
  }

  // ---------------------------------------------------------------- panel

  function modeCopy() {
    return {
      senate: { title: "U.S. Senate" },
      house: {
        title: `U.S. House · ${ordinal(snap.congress)} Congress`,
        blurb: `${totals.house} voting districts, apportioned by population after the 2020 Census. ${atLarge.length} states elect one at-large member (${atLarge.join(", ")}); D.C. elects a non-voting delegate.`,
      },
      mine: {
        title: "My Reps",
        blurb: "Click your congressional district to see your representative and both of your senators. Every district in a state shares the same two senators.",
      },
    }[mode];
  }

  function partyTally(list) {
    const counts = d3.rollup(list, (v) => v.length, (d) => d);
    const order = ["R", "D", "I", "L"];
    return [...counts.keys()]
      .sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9))
      .map((p) => `<span class="tally">${counts.get(p)} ${esc(PARTY[p] || p)}</span>`)
      .join("");
  }

  function snapshotCard() {
    const c = OFFICE.congresses.find((x) => x.congress === snap.congress);
    let context;
    if (snap.elect) {
      context = `Winners of the ${longDate(electionDay(c.election))} elections. The ${ordinal(snap.congress)} Congress starts ${longDate(c.start)}.`;
    } else if (snap.kind === "general") {
      context = `Members when the ${ordinal(snap.congress)} Congress began on ${longDate(snap.date)}.`;
    } else {
      context = `Seats as of ${longDate(snap.date)}, during the ${ordinal(snap.congress)} Congress.`;
    }

    let tally;
    if (mode === "senate") {
      const parties = Object.values(snap.senate).flat().map((s) => s[1]);
      const open = totals.senate - parties.length;
      tally = partyTally(parties) + (open ? `<span class="tally">${open} ${snap.elect ? "pending" : "vacant"}</span>` : "");
    } else {
      const parties = Object.entries(snap.house).filter(([seat]) => !seat.startsWith("DC-")).map(([, h]) => h[1]);
      const pending = Object.keys(snap.pending || {}).filter((s) => !s.includes("-S")).length;
      const vacant = totals.house - parties.length - pending;
      tally =
        partyTally(parties) +
        (pending ? `<span class="tally">${pending} pending</span>` : "") +
        (vacant ? `<span class="tally">${vacant} vacant</span>` : "");
    }

    let changes = "";
    if (snap.kind === "event") {
      const what = { special: "special election", appointment: "appointed", filled: "took office" };
      changes = `<div class="changes">${Object.entries(snap.note)
        .map(([seat, [kind]]) => {
          const senate = seat.includes("-S");
          const f = featureAt(seat);
          const label = senate ? `${seat.split("-")[0]} Senate` : f ? f.label : seat;
          const rows = f ? holders(f).filter((r) => !senate || r.note) : [];
          const who = rows.map((r) => (r.empty ? r.empty : `${r.name} (${r.party})`)).join(", ");
          return `<button type="button" class="change" data-seat="${esc(seat)}"><b>${esc(label)}</b><span>${esc(who)} · ${what[kind]}</span></button>`;
        })
        .join("")}</div>`;
    }

    return `
      <div class="snap-card">
        <div class="eyebrow">Showing</div>
        <strong>${esc(snap.label)}</strong>
        <p>${esc(context)}</p>
        <div class="tallies">${tally}</div>
        ${changes}
      </div>`;
  }

  function statButton(m, value, label) {
    const active = m === mode ? " active" : "";
    return `<button type="button" class="stat${active}" data-mode="${m}"><b>${value}</b><span>${label}</span></button>`;
  }

  function renderOverview() {
    const copy = modeCopy();
    const rows = stateList
      .map((s) => {
        const dc = s.fp === DC;
        const sen = dc ? '<span class="muted">—</span>' : "2";
        const house = dc ? '<span class="muted" title="Non-voting delegate">del.</span>' : s.house;
        return `<tr data-state="${s.fp}"><td>${esc(s.name)}</td><td>${sen}</td><td>${house}</td></tr>`;
      })
      .join("");
    return `
      ${copy.blurb ? `<p>${esc(copy.blurb)}</p>` : ""}
      ${cvote ? voteCard() : snapshotCard()}
      <div class="stats">
        ${statButton("senate", totals.senate, "U.S. senators")}
        ${statButton("house", totals.house, "House districts")}
      </div>
      <h3>States</h3>
      <table class="states">
        <thead><tr><th>State</th><th>Senators</th><th>House</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  function districtRows(list) {
    const all = current();
    return `<div class="district-rows">${list
      .map((f) => {
        const on = f === selDistrict ? " on" : "";
        const [r] = holders(f);
        let who;
        if (r.empty) who = `<span class="muted">${esc(r.empty)}</span>`;
        else {
          who = `<i class="party p-${esc(r.party)}"></i>${esc(r.name)} <span class="muted">(${esc(r.party)})</span>`;
          if (inVote(r)) {
            const c = classify(cvote, r.key);
            const short = c.cat === "known" ? `${cvote.choices[c.choice].label} · ${c.groups[0].n}` : CAT_LABEL[c.cat];
            who += `<span class="row-vote cat-${c.cat}">${esc(short)}</span>`;
          }
        }
        return `<button type="button" class="district-row${on}" data-district="${all.indexOf(f)}"><b>${esc(f.chip)}</b><span class="who">${who}</span></button>`;
      })
      .join("")}</div>`;
  }

  const repsBlock = (heading, rows) => `<h3>${heading}</h3><div class="holders">${holderHTML(rows, true)}</div>`;

  function renderState() {
    const s = states.get(selState);
    const dc = s.fp === DC;
    const stats = `<div class="stats">${statButton("senate", dc ? 0 : 2, dc ? "U.S. senators" : "U.S. senators, elected statewide")}${statButton(
      "house",
      dc ? 1 : s.house,
      dc ? "Non-voting delegate" : s.house === 1 ? "House seat (at-large)" : "House districts",
    )}</div>`;

    let body;
    if (mode === "senate") {
      const senators = dc
        ? "<p>Washington, D.C. has no U.S. senators.</p>"
        : `${repsBlock(`Senators · ${esc(snap.label)}`, holders(s.feature))}<p>Both senators represent all of ${esc(s.name)}.</p>`;
      const split = dc ? "Its non-voting delegate district" : `Split into ${plural(s.house, "U.S. House district")}`;
      body = `${senators}<div class="split-actions"><button type="button" data-mode="house">${split} &rarr;</button></div>`;
    } else {
      const list = current()
        .filter((f) => f.fp === selState)
        .sort((a, b) => a.order - b.order);
      const card = selDistrict
        ? `<div class="selected-card"><strong>${esc(selDistrict.title)}</strong><span>${esc(selDistrict.sub)}</span><div class="holders">${holderHTML(holders(selDistrict), true)}</div></div>`
        : "";
      const which = voteHere() && cvote.chamber === "house" ? voteName(cvote) : snap.label;
      const senators = mode === "mine" && !dc ? mineSenators(s) : "";
      body = `${card}${senators}<h3>${plural(list.length, "House district")} · ${esc(which)}</h3>${districtRows(list)}`;
    }

    return `
      <button type="button" class="back" data-action="back">&larr; All states</button>
      <div class="eyebrow">${esc(modeCopy().title)}${voteHere() ? ` · ${esc(cvote.title)}` : ""}</div>
      <h2>${esc(s.name)}</h2>
      ${stats}
      ${body}`;
  }

  // ---------------------------------------------------------------- panel: My Reps
  // With a vote selected, only the reps who took part are listed, with a note naming the rest
  // and why, so a missing senator doesn't look like an error.

  const caucusName = () => cvote.body.split(",")[0];

  function inVoteSplit(rows) {
    if (!cvote) return { shown: rows, left: [] };
    const shown = [];
    const left = [];
    for (const r of rows) {
      if (inVote(r)) shown.push(r);
      else if (r.empty) left.push(`${r.chamber === "senate" ? "Senate" : "House"} seat: ${r.empty}`);
      else if (r.chamber !== cvote.chamber) {
        left.push(`${r.title} ${r.name}: ${r.chamber === "senate" ? "senators" : "representatives"} don't vote in the ${caucusName()}`);
      } else left.push(`${r.title} ${r.name} (${PARTY[r.party] || r.party}): not in the ${caucusName()}`);
    }
    return { shown, left };
  }

  const leftOutHTML = (left) =>
    left.length ? `<div class="left-out"><div class="eyebrow">Not part of this vote</div>${left.map((t) => `<div>${esc(t)}</div>`).join("")}</div>` : "";

  function mineSenators(s) {
    const { shown, left } = inVoteSplit(holders(s.feature));
    const heading = `Senators for all of ${esc(s.name)}`;
    if (!shown.length) return `<h3>${heading}</h3><p class="muted">Neither of ${esc(s.name)}'s senators took part in this vote.</p>${leftOutHTML(left)}`;
    return `${repsBlock(heading, shown)}${leftOutHTML(left)}<p class="caveat">Pick a district below or on the map to see its representative too.</p>`;
  }

  function renderMine() {
    const f = selDistrict;
    const s = f.state;
    const dc = s.fp === DC;
    const house = inVoteSplit(holders(f));
    const senate = dc ? { shown: [], left: [] } : inVoteSplit(holders(s.feature));
    const rep = house.shown;
    const sens = senate.shown;

    const repBlock = rep.length ? repsBlock(dc ? "Delegate to the U.S. House" : "U.S. representative", rep) : "";
    let senBlock = "";
    if (dc && !cvote) senBlock = `<h3>U.S. senators</h3><p>Washington, D.C. has no U.S. senators.</p>`;
    else if (sens.length) {
      const note = cvote
        ? ""
        : `<p class="caveat">Senators represent all of ${esc(s.name)}${s.house > 1 ? `, so all ${s.house} of its districts share these two` : ""}.</p>`;
      senBlock = repsBlock("U.S. senators", sens) + note;
    }
    const intro = cvote ? `<p class="caveat">Your reps who took part in this vote.</p>` : "";
    const none = cvote && !rep.length && !sens.length ? `<p>None of this district's reps took part in this vote.</p>` : "";
    const allDistricts =
      s.house > 1
        ? `<div class="split-actions"><button type="button" data-mode="house">All ${s.house} districts in ${esc(s.name)} on the House map &rarr;</button></div>`
        : "";

    return `
      <button type="button" class="back" data-action="back">&larr; ${esc(s.name)}</button>
      <h2>${esc(f.title)}</h2>
      ${intro}${repBlock}${senBlock}${none}
      ${leftOutHTML([...house.left, ...senate.left])}
      ${allDistricts}`;
  }

  function renderPanel() {
    const scroll = panel.scrollTop;
    const view = `${selState || ""}|${cvote ? cvote.id : ""}`;
    const keepScroll = panel.dataset.view === view;
    const open = new Set([...panel.querySelectorAll("details.group[open] summary")].map((s) => s.textContent));
    srcGroups = [];
    closeSources(true);
    panel.innerHTML = mode === "mine" && selDistrict ? renderMine() : selState ? renderState() : renderOverview();
    if (keepScroll) for (const d of panel.querySelectorAll("details.group")) d.open = open.has(d.querySelector("summary").textContent);
    panel.dataset.view = view;
    panel.scrollTop = keepScroll ? scroll : 0;
  }

  panel.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action], [data-mode], [data-state], [data-district], [data-seat], [data-member]");
    if (!el) return;
    const { action, mode: tab, state, district, seat, member } = el.dataset;
    if (action === "back") {
      if (selDistrict) selectState(selDistrict.fp);
      else reset();
    } else if (tab) setMode(tab);
    else if (state) selectState(state);
    else if (district) selectDistrict(current()[+district]);
    else if (member) {
      if (!voteHere()) setMode(cvote.chamber);
      const f = featureAt(member.split("|")[0]);
      if (f) goTo(f);
    } else if (seat) {
      setMode(seat.includes("-S") ? "senate" : "house");
      const f = featureAt(seat);
      if (f) goTo(f);
    }
  });

  panel.addEventListener("pointerover", (e) => {
    const el = e.target.closest("[data-state], [data-district], [data-seat], [data-member]");
    if (!el) return;
    const { state, district, seat, member } = el.dataset;
    let f = null;
    if (state) f = states.get(state).feature;
    else if (district) f = current()[+district];
    else if (seat) f = featureAt(seat);
    else if (member && cvote && cvote.chamber === mode) f = featureAt(member.split("|")[0]);
    if (f) hover(f);
  });
  panel.addEventListener("pointerout", (e) => {
    if (e.target.closest("[data-state], [data-district], [data-seat], [data-member]")) hover(null);
  });

  // ---------------------------------------------------------------- dropdowns

  // Officeholders: one group per Congress, newest first.
  for (const c of [...OFFICE.congresses].reverse()) {
    const items = snapshots.filter((s) => s.congress === c.congress);
    if (!items.length) continue;
    const group = document.createElement("optgroup");
    group.label = `${ordinal(c.congress)} Congress (${c.start.slice(0, 4)}–${c.end.slice(0, 4)})`;
    for (const s of items) group.append(new Option(s.elect ? `${s.label} (members-elect)` : s.label, s.id));
    snapPicker.append(group);
  }
  snapPicker.addEventListener("change", () => setSnapshot(snapPicker.value));

  // Votes: "No vote", then the caucus votes, newest first.
  votePicker.append(new Option("No vote", ""));
  for (const v of [...caucusVotes].sort((a, b) => b.date.localeCompare(a.date))) {
    votePicker.append(new Option(`${longDate(v.date)} · ${v.title}`, v.id));
  }
  votePicker.addEventListener("change", () => setVote(votePicker.value));

  // ---------------------------------------------------------------- evidence filter

  const evControl = document.getElementById("evidence-control");
  const evBtn = document.getElementById("evidence-btn");
  const evPop = document.getElementById("evidence-pop");

  function evidenceSummary(long = false) {
    const when = evidence.after && evidence.before ? "" : evidence.after ? "after the vote" : evidence.before ? "before the vote" : "no statements";
    const who = evidence.self && evidence.others ? "" : evidence.self ? "members' own words" : evidence.others ? "others' reports" : "nobody";
    if (!long) return [`${evidence.min}+ outlets`, when, who].filter(Boolean).join(" · ");
    const counting = when === "no statements" ? when : `statements ${when || "before or after the vote"}`;
    return `at least ${plural(evidence.min, "outlet")} agree, counting ${counting} from ${who || "anyone"}`;
  }

  function setEvidenceOpen(open) {
    evPop.hidden = !open;
    evBtn.setAttribute("aria-expanded", String(open));
  }

  function syncEvidenceControl() {
    evControl.hidden = !cvote;
    if (!cvote) setEvidenceOpen(false);
    evBtn.textContent = evidenceSummary();
    for (const name of ["after", "before", "self", "others"]) evPop.querySelector(`[name="${name}"]`).checked = evidence[name];
    evPop.querySelector('[name="min"]').value = evidence.min;
  }

  function setEvidence(next) {
    Object.assign(evidence, next);
    evidence.min = Math.max(1, Math.min(50, Math.round(+evidence.min) || 1));
    hover(null);
    update();
  }

  evBtn.addEventListener("click", () => setEvidenceOpen(evPop.hidden));
  evPop.addEventListener("change", (e) => {
    const t = e.target;
    if (t.name === "min") setEvidence({ min: t.value });
    else if (t.name) setEvidence({ [t.name]: t.checked });
  });
  evPop.querySelector("[data-ev-reset]").addEventListener("click", () => setEvidence({ ...DEFAULT_EVIDENCE }));
  document.addEventListener("click", (e) => {
    if (!evPop.hidden && !e.target.closest("#evidence-control")) setEvidenceOpen(false);
  });

  // ---------------------------------------------------------------- sources popover
  // Opens on hover over "N sources" and stays open while the pointer is on the link or inside it
  // (with a short grace period for the gap). Click or tap pins it.

  const srcPop = document.createElement("div");
  srcPop.id = "src-pop";
  srcPop.className = "src-pop";
  srcPop.setAttribute("role", "dialog");
  srcPop.hidden = true;
  document.body.append(srcPop);
  let srcTimer = 0;
  let srcAnchor = null;
  let srcPinned = false;

  function openSources(btn) {
    const g = srcGroups[+btn.dataset.src];
    if (!g) return;
    clearTimeout(srcTimer);
    if (srcAnchor === btn && !srcPop.hidden) return;
    srcAnchor = btn;
    const v = g.v;
    const items = [...g.items].sort(newestFirst(v));
    const articles = new Set(items.map((e) => e.source)).size;
    const what = g.choice ? ` · ${esc(v.choices[g.choice].label)}` : "";
    srcPop.innerHTML =
      `<div class="sp-head">${plural(g.n, "source")}${articles > g.n ? ` (${articles} articles)` : ""}${what}</div>` +
      items
        .map(
          (e) => `<div class="sp-item">
            <div class="muted">${sourceLink(v, e.source, true)}</div>
            <blockquote>${esc(e.quote)}</blockquote>
            <div class="sp-kind">${esc(REPORTED.kinds[e.kind])}${e.note ? ` · ${esc(e.note)}` : ""}</div>
          </div>`,
        )
        .join("");
    srcPop.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = srcPop.offsetWidth;
    const h = srcPop.offsetHeight;
    const below = r.bottom + 6;
    const top = below + h > window.innerHeight - 8 && r.top - h - 6 > 8 ? r.top - h - 6 : Math.min(below, window.innerHeight - h - 8);
    srcPop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    srcPop.style.top = `${Math.max(8, top)}px`;
  }

  function closeSources(now = false) {
    clearTimeout(srcTimer);
    const close = () => {
      srcPop.hidden = true;
      srcAnchor = null;
      srcPinned = false;
    };
    if (now) close();
    else srcTimer = setTimeout(() => !srcPinned && close(), 250);
  }

  document.addEventListener("pointerover", (e) => {
    const link = e.target.closest?.(".src-link");
    if (link && e.pointerType !== "touch") {
      if (srcAnchor !== link) srcPinned = false;
      openSources(link);
    } else if (e.target.closest?.("#src-pop")) clearTimeout(srcTimer);
  });
  document.addEventListener("pointerout", (e) => {
    const from = e.target.closest?.(".src-link, #src-pop");
    const to = e.relatedTarget && e.relatedTarget.closest?.(".src-link, #src-pop");
    if (from && !to && !srcPinned) closeSources();
  });
  document.addEventListener("click", (e) => {
    const link = e.target.closest(".src-link");
    if (link) {
      if (srcAnchor === link && !srcPop.hidden && srcPinned) closeSources(true);
      else {
        openSources(link);
        srcPinned = true;
      }
    } else if (!e.target.closest("#src-pop") && !srcPop.hidden) closeSources(true);
  });
  // The popover is fixed in place, so it closes when what it points at moves.
  window.addEventListener("resize", () => closeSources(true));
  window.addEventListener("scroll", () => closeSources(true), { passive: true });
  panel.addEventListener("scroll", () => closeSources(true), { passive: true });

  // ---------------------------------------------------------------- chrome

  modeButtons.on("click", function () {
    setMode(this.dataset.mode);
  });
  document.querySelector('[data-count="senate"]').textContent = `${realStates.length} states · ${totals.senate} seats`;
  document.querySelector('[data-count="house"]').textContent = `${totals.house} districts`;

  d3.selectAll(".zoom-controls button").on("click", function () {
    const z = this.dataset.zoom;
    if (z === "reset") reset();
    else svg.transition().duration(300).call(zoom.scaleBy, z === "in" ? 1.6 : 1 / 1.6);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!srcPop.hidden || !evPop.hidden) {
      closeSources(true);
      setEvidenceOpen(false);
    } else if (selDistrict) selectState(selDistrict.fp);
    else if (selState) reset();
  });

  const wiki = OFFICE.sources.wikipedia.map((s) => `<a href="${esc(s.url)}">${esc(s.title)}</a>`).join(" and ");
  document.getElementById("foot").innerHTML =
    `Boundaries: U.S. Census Bureau &mdash; 2025 cartographic files (119th Congress), 2023 (118th) and TIGER/Line 2026 (120th). ` +
    `Officeholders: <a href="${esc(OFFICE.sources.legislators)}">congress-legislators</a>; 2026 winners from Wikipedia&rsquo;s ${wiki} ` +
    `(AP results, unofficial until certified), as of ${longDate(OFFICE.built)}. ` +
    `Caucus votes: news reports, quotes checked against each page on ${longDate(REPORTED.built)}. ` +
    `Puerto Rico and the island areas are omitted. Scroll to zoom, drag to pan, Esc to step back.`;

  // ---------------------------------------------------------------- start

  // URLs look like #house/TX-30@2026&vote=…&ev=…
  function readHash() {
    const [where, rest = ""] = location.hash.slice(1).split("@");
    const [m, place = ""] = where.split("/");
    const [id, ...params] = rest.split("&");
    const param = (name) => params.find((p) => p.startsWith(`${name}=`))?.slice(name.length + 1);
    const [abbr, district] = place.toUpperCase().split("-");
    return {
      mode: MODES.includes(m) ? m : "senate",
      state: abbr ? byAbbr.get(abbr) : null,
      seat: district != null && byAbbr.get(abbr) ? `${abbr}-${district}` : null,
      snap: snapById.get(id) || null,
      vote: voteById.get(param("vote")) || null,
      evidence: parseEvidenceKey(param("ev")),
    };
  }

  resize();
  let resizeTimer = 0;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const before = [vw, vh];
      resize();
      if (before[0] !== vw || before[1] !== vh) frame(false);
    }, 120);
  }).observe(svg.node());

  const initial = readHash();
  mode = initial.mode;
  if (initial.snap) snap = initial.snap;
  if (initial.vote && initial.vote.snapshot === snap.id) cvote = initial.vote;
  if (initial.evidence) Object.assign(evidence, initial.evidence);
  showLayer(keyFor(mode));
  const startDistrict = initial.seat && current().find((f) => f.seat === initial.seat);
  if (startDistrict) selectDistrict(startDistrict, false);
  else if (initial.state) selectState(initial.state.fp, false);
  else update();

  // Hand-edited or pasted URLs take effect without a reload.
  window.addEventListener("hashchange", () => {
    const next = readHash();
    const ev = next.evidence || DEFAULT_EVIDENCE; // a link without an evidence setting means the defaults
    if (evidenceKey(ev) !== evidenceKey()) Object.assign(evidence, ev);
    if (next.snap) setSnapshot(next.snap.id);
    if ((next.vote?.id || null) !== (cvote?.id || null)) setVote(next.vote?.id || "");
    setMode(next.mode);
    const district = next.seat && current().find((f) => f.seat === next.seat);
    if (district && district !== selDistrict) selectDistrict(district);
    else if (!district && next.state && (next.state.fp !== selState || selDistrict)) selectState(next.state.fp);
    else if (!next.state && selState) reset();
  });
})();
