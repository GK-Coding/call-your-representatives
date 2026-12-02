<img src="assets/icon.svg" width="64" height="64" alt="">

# demo-map

An interactive map of the United States, with three tabs:

| View | What it shows |
|---|---|
| **U.S. Senate** | The 50 states, with both senators for the selected point in time. |
| **U.S. House** | The 435 congressional districts (plus D.C.'s delegate), with each representative for the selected point in time. |
| **My Reps** | Click any congressional district to see its representative and both senators of its state. Senators represent the whole state, so every district in a state shares the same two. |

The site has three pages: `index.html` (landing), `map.html` (the map) and `about.html`. Open any of them in a browser. They need no server or build step and work straight from disk. The landing and About pages share `base.css` (theme) with the map and add `pages.css`; text in [square brackets] on them is placeholder copy.

- **Officeholders after** picks the 2022, 2024 or 2026 general election, or any special election or Senate appointment in between. The House map redraws with the Congress (118th, 119th or 120th Congress lines).
- **Vote** (default: No vote) picks a caucus vote. Hover a state or district to see how each member voted, according to the sources. On the Senate or House tab this switches to the vote's chamber; My Reps stays put.
- **My Reps with a vote:** the side panel lists only your reps who took part (the vote's chamber, and the caucus that held it), with a note naming the others and why. Tooltips still show all three.
- **Navigating:** on the Senate and House tabs, click a state to zoom in, then a district (or a side-panel row). On My Reps, one click picks a district. Scroll to zoom, drag to pan, **Esc** to step back.
- **Links:** the URL keeps the view, e.g. `map.html#house/TX@2024`, `map.html#mine/TX-30@2026` or `map.html#senate/VT@2026&vote=senate-2026-12-01`. Older links to `index.html#…` forward to the map.

## Votes

Both votes so far were closed-door, secret-ballot caucus elections, so there is no official record of individual votes:

| Vote | Reported result |
|---|---|
| House Democrats' Speaker nomination, Nov 18, 2026 | Jeffries, 251–11 |
| Senate Democrats' leader election, Dec 1, 2026 | Schumer 38, Van Hollen 12 |

Each member's vote is **what named sources reported**, never an estimate. Each reported total is checked against the sentence it comes from (38–12 and "four senators who didn't vote for either"; 251–11 and "two did not vote").

**Three categories.** Under the evidence filter (below), every caucus member's vote is:

- **Known:** the accepted sources all agree on one option, from at least the minimum number of outlets.
- **Unclear:** the member has sources that don't settle it. They disagree (Frederick Haynes was reported both as voting no and as missing the vote), fall short of the minimum, only say the member was undecided, only rule a candidate out ("did not support Schumer"), or are all excluded by the filter.
- **Unknown:** no source says how the member voted. That covers most House members.

All votes ⊃ unclear ⊃ unknown. Unclear is each option's reported total minus the members known to be in it. Unknown can only be a range, because unclear members with sources could have voted any way.

**In the side panel**, each member who took part gets a statement tagged Known, Unclear or Unknown:

- **Known:** "**3 sources** say Ed Markey voted for Van Hollen." Below it, how all caucus members voted.
- **Unclear:** "Sources disagree on Frederick Haynes III: **5 sources** say they didn't vote; **2 sources** say they voted no." Below it, how the unclear votes split.
- **Unknown:** "We don't know who Tammy Duckworth voted for." Below it, how the unclear votes split, and the range for the votes with no sources at all.

Statements made before the vote read as such ("backed Schumer before the vote"). Hovering an underlined "N sources" opens a popover with each outlet, date and quote (tap on phones); the member's full quote list is under "All N quotes". "Sources" counts outlets, so syndicated copies (Yahoo News reprinting TIME) count once.

The map tooltip keeps a short status line, e.g. *Van Hollen · 3 sources, said after the vote*. The vote card on the whole-country panel shows reported, known and unclear counts per option and every member grouped by category.

**Evidence filter.** The **Evidence** button beside the Vote dropdown sets what pins a vote down: when it was said (after the vote, before it, or both), who said it (the member or their spokesperson, others, or both) and how many outlets must agree (3 by default). Statements after the vote win over earlier ones. The URL keeps non-default settings, e.g. `&ev=amo3` is after the vote only, from anyone, 3 outlets.

## Data

**Reported votes** (`data/reported-votes.js`, `node scripts/build-reported-votes.mjs`).

- The input is `data/sources/reported-votes.json`, a list of evidence compiled by AI (see "How AI was used" on the About page). Each item gives:
  - a source URL;
  - a short exact phrase from that page;
  - what the sentence says (the choice, and whether it was said or reported, before or after);
  - the members it names.
- The build script:
  1. downloads every page (or the Internet Archive's copy if the site blocks downloads);
  2. finds the phrase and quotes the full sentence around it;
  3. checks that the quote names every listed member;
  4. checks that every member matches the map's officeholder data.

  Any failure stops the build. Rerun it with `--refresh` to re-download the pages and re-check every quote.
- **Adding sources:** append an item to the JSON and rebuild.
- **Outlets** include TIME, The Hill, Axios, PBS, CNN, NBC News, ABC News and Newsweek. Axios and Punchbowl News were read from Internet Archive copies, which the panel links to.
- **Left out:** AP, Politico, The Guardian, The New York Times and a few local papers block downloads and had no archived copy, so claims that rest only on them aren't used.

**Officeholders** (`data/officeholders.js`, `node scripts/build-officeholders.mjs`):

- Seated members, special elections, appointments, vacancies and mid-term party switches come from [congress-legislators](https://github.com/unitedstates/congress-legislators).
- 2026 winners come from the results tables in Wikipedia's *2026 United States House/Senate elections* articles, which cite the AP. North Carolina's 15 races were checked against the State Board of Elections.

**Boundaries** (`data/us-districts.js`, `sh scripts/build-data.sh`):

- Sources: U.S. Census Bureau 2025 cartographic files (119th Congress), the 2023 file (118th) and TIGER/Line 2026 (120th).
- The script finds the states whose lines changed by comparing district land areas.
- Lines are simplified to about 120 m for display.
- Puerto Rico and the island areas are left out.

`vendor/` holds d3 v7 and topojson-client v3 (ISC licensed).
