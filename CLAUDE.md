# BackBar Detox

A free, phone-friendly web tool that shows hairstylists who really owns the brands on their back bar: private equity, public corporations, or independent owners. Tagline: "Who Owns Your Shelf?" The owner of this project also owns Ivy Ann Shears, which appears in the app as a labelled sponsored brand.

## Working rules

1. Always start in plan mode. Never write code before the plan is approved.
2. Write plans in plain English, with no jargon the owner didn't ask about.
3. Keep plans small enough to hold in your head. Break big ones into chunks.
4. Include human-readable test cases in every plan, not test code.
5. Commit to git after every completed plan, without being asked. (A reminder in `.claude/settings.json` catches uncommitted work at the end of a turn.)
6. For complex changes, run three subagent reviews first: plan critique, security, testing audit. This is a standing request to use subagents for that.
7. Never touch the database without warning the owner first and getting a clear yes.
8. After code is live, test end-to-end and report what passed and what needs attention.
9. If anything is unclear, ask.

## Project rules

- **Nothing fabricated or assumed.** Ownership data must be verified from real sources, never guessed.
  - For every brand added or changed, give the source link and the date checked in the plan and the commit message.
  - If ownership can't be verified, say "not verified". "No parent company found" is not proof of independence.
  - AI answers and existing entries are not sources. Many existing entries have no source recorded, even under headings that say "VERIFIED".
- **Never include or name the Ivy Ann Shears Japanese manufacturer** in the brand database, or anywhere else in this repo, including commits. The repo is public. "Sanjo, Japan" is approved wording: it shows where the shears are made without saying who makes them. If a task seems to need the name, stop and ask.

## How it's built

- **`index.html` is the entire live app**: styles, page, brand data and logic, in plain HTML/CSS/JavaScript. There is no build step and nothing to install.
- **`js/`, `css/` and `data/` are leftovers.** The page never loads them, and their data disagrees with the live data. Editing them changes nothing on the site.
- **`api/lookup.js`** is an AI brand lookup that runs on Vercel, but the page never calls it (`BACKBAR_AI_ENDPOINT` is not set). Unknown brands get an "Ownership not verified yet" card.
- **Supabase** (loaded from a CDN) handles sign-in and two tables: `brand_claims` and `brand_flags`. The brand list is not stored there. The table setup and access rules are not in this repo, so don't assume what they are.

Main parts of `index.html` (search for the name):

| Name | What it holds |
|---|---|
| `KNOWN` | Brand ownership entries, including nicknames and product lines |
| `TIERS`, `TIER_WHY` | The ratings and their explanations |
| `CAT_BRANDS` | Brands shown for each category button |
| `INDIE_DIR`, `SPONSORED` | "Shop Indie" cards |
| `runLookup`, `buildCard` | Search, and the result cards |

Ratings: 0 investor owned (private equity), 1 publicly traded, 2 recently acquired, 3 large private, 4 independent, 5 indie / women-owned.

Watch out for:
- Some brand names appear twice in `KNOWN`. The later one silently wins, so search for every copy before editing.
- `hydrateOwnershipFlags` can raise a rating to 5 based on words like "woman-founded" in the owner or note text.
- A brand can also appear in `INDIE_DIR` or under related product lines. Keep them consistent.

## Going live

- Vercel publishes automatically whenever `main` changes. Live site: https://back-bar-detox.vercel.app
- Work on a branch. Get the owner's OK before anything goes to `main`, because that makes it public.
- Supabase is also connected to this GitHub repo. Treat adding or changing a `supabase/` folder as touching the database (rule 7).

## Testing

There are no automated tests. Open `index.html` in a browser at phone width and check the change by hand. Test sign-ups, claims, and votes while signed in write to the real database, so block or fake Supabase when testing unless the owner has said yes.
