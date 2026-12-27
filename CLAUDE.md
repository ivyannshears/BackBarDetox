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

- **Brands, not products.** The app answers one question: who owns this brand? Never give a product its own card, owner or rating, or list it on a category button. A product has a page of its own only inside its brand's card (Products & ingredients). "Redken All Soft" is a product; typing it opens the Redken card with All Soft first in its products. A brand with its own name keeps its own card even when a bigger company owns it (Pureology, Biolage).
- **Never say a product is safe.** Ingredient pages show what a photographed label says and what is worth checking. "Nothing on our watch list was found" appears only when the whole label was read and every ingredient name is recognised; otherwise it says "Not fully checked".
- **Nothing fabricated or assumed.** Ownership data must be verified from real sources, never guessed.
  - For every brand added or changed, give the source link and the date checked in the plan and the commit message.
  - If ownership can't be verified, say "not verified". "No parent company found" is not proof of independence.
  - Trace each company to where it was formed, and check that state's or country's business registry, not just North Carolina's. A registry proves the legal company and its officers; it often doesn't name the parent, so pair it with public filings or the owner's own page.
  - AI answers and existing entries are not sources. Entries in `KNOWN` without a source are unproven leads.
  - "Community Verified" shows only when the database counts 10 or more signed-in people confirming a card since its `checked` date (`showConfirmations`). It sits beside the source, never replaces it, and never appears on a "Not verified" card.
- **Ivy Ann Shears** is suggested only for shears (the Tools & Shears button, or a search saying "shears" or "scissors"), always with the notice that the app's owner owns it. On Tools & Shears it appears twice on purpose: in the brand list and as the featured card. Don't remove either. The owner's own word is enough to verify it.
- **Never include or name the Ivy Ann Shears Japanese manufacturer** in the brand database, or anywhere else in this repo, including commits. The repo is public. "Sanjo, Japan" is approved wording: it shows where the shears are made without saying who makes them. If a task seems to need the name, stop and ask.

## How it's built

- **`index.html` is the live app**: styles, page, brand data and logic, in plain HTML/CSS/JavaScript. The buying screens are in `shop.js`. There is no build step. Only the AI and Stripe libraries for the helpers in `api/` are installed, by Vercel itself (`package.json`).
- **The source gate:** `gateBrand` is the only way brand data reaches the screen. An entry needs `source` (an https link), `sourceName` and `checked` (YYYY-MM-DD), or it shows as "Not verified" with no owner or score. Add `sourceType:"company"` when the source is the brand's own statement. Products and nicknames use `{sameAs:"main brand key"}`, which opens that brand's card.
- **AI matches products to brands, nothing else.** When someone types a name we don't have, `askAIForBrand` asks `api/brand.js`, which runs on Vercel and picks a brand from its own `BRANDS` list or says it doesn't know. AI never supplies an owner, rating or source. A new brand in `KNOWN` must be added to `BRANDS` too. Never add Ivy Ann Shears to `BRANDS`.
- **The product catalogue** is the Supabase table `product_names`. `api/brand.js` looks there first, then asks AI, then saves the answer, so unknowns shrink over time. Labels: `AI matched`, `Confirmed`, `Unknown`, `Not a product` (plus one `Counter` row for the limit of 200 AI lookups a day).
  - `Confirmed` needs a page naming both the product and the brand, its link, the date, and the owner's yes.
  - When the owner says "work the unknown list", research the most-searched `Unknown` and `AI matched` names and bring a table to approve. Never save from memory. `other_maker` hints at brands worth adding.
  - Visitors can't reach the table. The helper uses two functions, `product_lookup` and `product_save`, with a password kept in Supabase's vault and in Vercel as `CATALOGUE_PASSWORD` (Production only). Never read or print it.
- **Products and ingredients** are the Supabase tables `products` and `product_labels`. They hold published labels only, anyone can read them, and nobody can write to them from the website. The newest `label_date` wins and older ones are kept.
- **Allergy watch-outs** come from `ingredients/watch-list.js`, never from AI. Every group needs a medical source that was opened, with the date. It matches whole ingredient names only. `ingredients/names.txt` lists real ingredient names, so misread ones are caught.
- **Label photos:** a signed-in stylist photographs a label, `api/label.js` copies the words, the stylist checks and sends it, and the owner publishes it. Rules to keep:
  - The AI only transcribes. Anything it can't read becomes `[unreadable]`, and such a list can never be published as complete.
  - Only an admin signed in with a two-step code can publish. The database enforces this, not the page. Set up the two-step code before making an account an admin.
  - Nobody can edit a label after sending it. Visitors never see who sent it, so public photos get a new name.
  - Limits: 20 photos a person and 100 in total a day (an admin is only held to the 100). Uploads pause at 50 waiting.
  - Never ask for or save anyone's allergies.
- **Buying** (`shop.js`, `api/shop.js`, `api/stripe.js`, `api/daily.js`, `api/_shop.js`, `database/shop.sql`). Rules to keep:
  - The customer always pays first, even for pickup. The business holds the money and pays the stylist when the owner presses Release payment. The business earns the markup. There is no separate fee.
  - The database works out every price and freezes it on the order. Never take a price from the browser.
  - Release opens 7 days after an order is done with no problem open. Shipping needs a tracking number. Pickup and delivery need the customer's code, which the stylist can never see.
  - Only stylists the owner approved can sell, and only products with a complete published label.
  - An order moves forward only when Stripe confirms something, or through the functions in `shop.sql`. Every Stripe payment, refund and payout has a fixed key, so a repeat can't happen twice.
  - A stylist sees a customer's address only for a paid order, until it is done.
  - Secrets in Vercel only: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SHOP_PASSWORD` (also in Supabase's vault as `shop_password`), `RESEND_API_KEY`, `EMAIL_FROM`, `CRON_SECRET`. A preview gets Stripe's test key, never the live one.
  - `terms.html`, `privacy.html` and `returns.html` are drafts until a lawyer has read them. If the app's behaviour changes, change them too.
- **`database/`** holds the table setup added since December 2026. The top of each file says whether it has been applied to the real database. Changing a file there changes nothing by itself.
- The AI key is `ANTHROPIC_API_KEY` in Vercel's settings. Never put it in the repo or in chat. With no key or credit, unknown names show as "Not verified".
- **Supabase** handles sign-in and claims and flags (`brand_claims`, `brand_flags`), and holds the product catalogue. Its library is a fixed copy in `vendor/`, loaded in the background by `startPortal`. Search must keep working without it. The brand list is not stored there. The original tables' setup is not in this repo, so look before assuming. Two rules to keep: people can change only their own display name, never their role, and claims, flags and card edits always start unreviewed, with only an admin able to approve them.

Main parts of `index.html` (search for the name):

| Name | What it holds |
|---|---|
| `KNOWN` | Brand ownership entries, plus nicknames and products that point to their brand |
| `TIERS`, `TIER_WHY` | The ratings and their explanations |
| `CAT_BRANDS` | Brands shown for each category button |
| `INDIE_DIR`, `SPONSORED` | Which brands can be suggested, and when (facts come from `KNOWN`) |
| `runLookup`, `gateBrand`, `buildCard` | Search, the source gate, and the result cards |
| `toggleProducts`, `productPage` | Products on a brand card, and the ingredients page |
| `LABELS`, `openLabelForm`, `openReview` | Adding a label, and the owner's review page |
| `showOffers`, `loadShopDash` (in `shop.js`) | Buying on a product's page, and orders and shops in My Portal |
| `askAIForBrand` | Asks the AI helper which brand makes a product |

Ratings: 0 investor owned (private equity), 1 publicly traded, 2 recently acquired, 3 large private, 4 independent, 5 indie / women-owned.

Watch out for:
- Some brand names appear twice in `KNOWN`. The later one silently wins, so search for every copy before editing.
- Search matches exact names and nicknames only. Never add partial matching: it showed the wrong company's owner.
- Put any typed or stored text through `esc()` before it goes into the page.

## Going live

- Vercel publishes automatically whenever `main` changes. Live site: https://back-bar-detox.vercel.app
- Work on a branch. Get the owner's OK before anything goes to `main`, because that makes it public.
- Supabase is also connected to this GitHub repo. Treat adding or changing a `supabase/` folder as touching the database (rule 7).

## Testing

There are no automated tests. Serve the folder (for example `python3 -m http.server`), open it at phone width and check the change by hand. Test sign-ups, claims, votes and orders while signed in write to the real database, so block or fake Supabase when testing unless the owner has said yes.
