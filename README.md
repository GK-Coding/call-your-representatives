<img src="assets/icon.svg" width="64" height="64" alt="">

# demo-map

An interactive map of the United States. Pick your congressional district and the side panel shows the closed-door caucus votes below that your representative and senators were up for, with how each of them voted, then their office phone, website and contact form. A **House / Senate** switch on the map changes whether it shows the 435 congressional districts (plus D.C.'s delegate) or the 50 states. The side panel works the same on both. Drag the bar between the map and the panel to resize the panel (or focus it and use the arrow keys); double-click it to reset.

The site has three pages: `index.html` (landing), `map.html` (the map) and `about.html`. Open any of them in a browser. They need no server or build step and work straight from disk. The landing and About pages share `base.css` (theme) with the map and add `pages.css`; text in [square brackets] on them is placeholder copy.

- **Officeholders:** the map shows the members elected in 2026, who the votes are about. The data also covers the 2022 and 2024 general elections and the special elections and Senate appointments in between, with each Congress's district lines (118th, 119th, 120th). There's no menu for them; a link such as `map.html#house/NY-14@2022` opens one, and the panel then links back to 2026.
- **Navigating:** on the House map, one click on a district opens its reps. On the Senate map, a click on a state opens its senators and a list of its districts. Scroll to zoom, drag to pan, **Esc** or the panel's back link to step back (district, then state, then the start).
- **Recent votes** (`map.html#votes`, the landing page's second button) lists the caucus votes, newest first, each with its reported result.
- **A whole vote:** "How all N members voted", under a vote in the panel, opens every caucus member's reported vote on that vote's map, with the reported and known totals. Hover a state or district to see each member's status; click a name to open their reps. Back (or **Esc**) returns to where it was opened.
- **Links:** the URL keeps the view, e.g. `map.html#house/TX-30@2026`, `map.html#senate/VT@2024` or `map.html#senate@2026&vote=senate-2026-12-01` (with `&votes` when opened from Recent votes). Links that say `#mine` (the old My Reps tab) open the House map. Older links to `index.html#…` forward to the map.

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

**In the side panel**, each vote is its own section, newest first (as in Recent votes): its name and date and how the ballot worked. Inside it, each of your reps who took part gets a statement tagged Known, Unclear or Unknown (a rep outside the caucus that held it gets a line saying so):

- **Known:** "**3 sources** say Ed Markey voted for Van Hollen." Below it, how all caucus members voted.
- **Unclear:** "Sources disagree on Frederick Haynes III: **5 sources** say they didn't vote; **2 sources** say they voted no." Below it, how the unclear votes split.
- **Unknown:** "We don't know who Tammy Duckworth voted for." Below it, how the unclear votes split, and the range for the votes with no sources at all.

Statements made before the vote read as such ("backed Schumer before the vote"). Hovering an underlined "N sources" opens a popover with each outlet, date and quote (tap on phones); the member's full quote list is under "All N quotes" ("The quote" when there's one). "Sources" counts outlets, so syndicated copies (Yahoo News reprinting TIME) count once.

With a whole vote open, the map tooltip keeps a short status line, e.g. *Van Hollen · 3 sources, said after the vote*, and the panel shows reported, known and unclear counts per option and every member grouped by category.

**Evidence filter.** A vote counts as known when at least 2 outlets agree, counting statements from before or after the vote, by the member or anyone else. Statements after the vote win over earlier ones. The **Evidence** control that changes this (when it was said, who said it, how many outlets must agree) is hidden for now (`SHOW_EVIDENCE` in app.js). Links can still set it: `&ev=amo3` is after the vote only, from anyone, 3 outlets.

## Data

**Reported votes** (`data/reported-votes.js`, `node scripts/build-reported-votes.mjs`).

- The input is `data/sources/reported-votes.json`, a list of evidence compiled by AI (see "AI Disclosure" on the About page). Each item gives:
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

**Office contacts** (`data/contacts.js`, `node scripts/build-contacts.mjs`): the office phone, website and contact form of every member currently in office, from congress-legislators. Members-elect have none until they're sworn in; rerun the script after January 3 to pick them up.

**Boundaries** (`data/us-districts.js`, `sh scripts/build-data.sh`):

- Sources: U.S. Census Bureau 2025 cartographic files (119th Congress), the 2023 file (118th) and TIGER/Line 2026 (120th).
- The script finds the states whose lines changed by comparing district land areas.
- Lines are simplified to about 120 m for display. Zoomed out, the map draws coarser outlines (within half a pixel of these) and switches to finer ones as you zoom in, which keeps zooming smooth.
- Puerto Rico and the island areas are left out.

`vendor/` holds d3 v7 and topojson-client v3 (ISC licensed).
