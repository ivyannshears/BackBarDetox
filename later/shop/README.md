# The shop, saved for later

BackBar Detox is an information app and sells nothing. This is a finished shop that the owner took out of the app on December 27, 2026, and may bring back one day. Nothing in this folder is published (`.vercelignore`), and none of it was ever applied to the real database.

**What it does:** customers pay the business first, approved stylists fill orders by pickup, delivery or shipping, and the owner releases each payment. The business earns a markup.

**How far it was tested:** fully, with a pretend Stripe and a throwaway database. Never with real Stripe, real emails or the real database.

## What's here
| File | What it is |
|---|---|
| `shop.js` | The customer, stylist and owner screens |
| `api/` | Payments (`shop.js`), Stripe's notices (`stripe.js`), the daily check (`daily.js`) and what they share (`_shop.js`) |
| `database/shop.sql` | Tables, prices, and who may do what |
| `index-hooks.patch` | The lines in `index.html` that connected the shop |
| `returns.html`, `terms-with-buying.html`, `privacy-with-buying.html` | Draft pages. A lawyer never read them |

The last version with everything connected is commit `4f94251`.

## Bringing it back
1. Ask the owner first, and make a new plan. Check that Stripe, tax and hosting rules haven't changed.
2. Move the files back: `shop.js` and `returns.html` to the top folder, `api/` files to `api/`, `shop.sql` to `database/`. Put the lines from `index-hooks.patch` back by hand.
3. Add `"stripe": "23.4.0"` (or newer) to `package.json`, and the daily check to `vercel.json`: `"crons": [{ "path": "/api/daily", "schedule": "17 14 * * *" }]`.
4. Vercel needs `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SHOP_PASSWORD` (also in Supabase's vault as `shop_password`), `RESEND_API_KEY`, `EMAIL_FROM` and `CRON_SECRET`. Never put them in the repo.
5. Not confirmed yet: that new Stripe accounts can still set up stylists this way (`accounts.create` with `controller`), and the shipping tax code `txcd_92010001`.

## Rules to keep
- The customer always pays first, even for pickup. The business holds the money and pays the stylist when the owner presses Release payment.
- The database works out every price and freezes it on the order. Never take a price from the browser.
- Release opens 7 days after an order is done with no problem open. Shipping needs a tracking number. Pickup and delivery need the customer's code, which the stylist can never see.
- Only stylists the owner approved can sell, and only products with a complete published label.
- Every Stripe payment, refund and payout has a fixed key, so a repeat can't happen twice.
- A stylist sees a customer's address only for a paid order, until it is done.
