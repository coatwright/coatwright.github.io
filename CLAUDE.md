# Notes for Claude

This is the home of **Coatwright**, published at https://getcoatwright.com/ (custom domain, set by the `CNAME` file) by GitHub Pages
from `main` (anything merged into `main` goes live).

- Website: root `index.html`, `privacy.html`, `terms.html`, images and styles in `landing/`
  (forwarding pages `pricing/`, `features/`, `signup/`, `login/`, plus `404.html`; example quote + testimonials data in `landing/social-proof.js`: real customer quotes only)
- App: `app/` (plain HTML/CSS/JS, no build step). Keep the app at `/app/` so home-screen installs keep working.
- Marketing: `marketing/`
- Accounts: `app/config.js` (Supabase URL/public key, `accounts` and `google` switches), `app/account.js`, database rules in `supabase/setup.sql`, owner steps in `ACCOUNTS_SETUP.md`.
- Payments (Stripe Managed Payments): `app/billing.js` holds the billing switch (`enabled`, `startDate`), Stripe Payment Links and the customer portal link;
  database in `supabase/billing.sql`, webhook in `supabase/functions/stripe-webhook/index.ts`; owner steps in `BILLING_SETUP.md`.
  Complimentary (free Pro) access by email: `supabase/comp.sql` (table `comp_access`, granted only from the SQL Editor).
  **Plans (since 2026-12-04):** Coatwright is free for painters; only **Pro** (the blueprint takeoff, `#/takeoff/<id>` and "I have the drawings")
  is paid. `accessState()` returns `pro` (can use the takeoff); `canCreate` is always true. The 14-day Pro trial starts only when the painter taps
  "Start my free Pro trial" (`settings.proTrialStart`, synced); the demo plan stays free. Prices per currency in `BILLING.prices`
  (CAD for Canadian painters, USD for everyone else) with one Payment Link per currency and plan in `BILLING.checkout`.
- Cloud backup & sync: `app/config.js` `sync` switch, merge rules in `app/sync.js`, network calls in `app/account.js` (`user_data` table),
  database in `supabase/sync.sql`; owner steps in `CLOUD_BACKUP_SETUP.md`. Every job change must go through `saveJobs()` (it stamps `syncAt`),
  and deletions must call `forget(kind, id)` so they don't come back from another device.
- Commercial blueprint takeoff (beta): pricing in `app/takeoff.js` (`job.mode === 'takeoff'`, data in `job.takeoff`; `Pricing.calcJob` hands off to it),
  PDF viewer in `app/plan.js` (mouse wheel scrolls by default, `settings.planWheel = 'zoom'` makes it zoom; custom scales via `Takeoff.parseScale`) (pdf.js 3.11 in `app/vendor/`; PDFs stay on the device in IndexedDB, only measurements sync), screen `#/takeoff/<id>` in `app/app.js`.
  Finishes scan + plan search in `app/finishes.js` (reads the PDF text on the device; Find panel, yellow highlights; also room tags → room list with areas, wall/ceiling types from the legend sheet, sheets referred to but not loaded); printed scale found by `Takeoff.findScale`; typed/voice commands in `app/commands.js` (voice = browser speech-to-text).
  Demo plan + pre-measured takeoff: `app/demo/` (regenerate with `python3 app/demo/make_demo.py`).
- Units: `settings.units` ('imperial' | 'metric', Settings → Measurements). All maths stays in feet & gallons; `app/units.js` converts on screen
  (`data-u` inputs, `ud()/ul()/ut()` in app.js) and `Pricing.calcJob` metricizes quote text. New painters in CAD/GBP/AUD/NZD/EUR start in metric.
- Usage counts + owner dashboard: `app/config.js` `analytics` switch, `track(name, props, merge)` in `app/app.js` (actions only: never customer
  names, addresses, prices or job details), table `events` + `owner_stats()` in `supabase/analytics.sql` (owner = comp_access note 'Owner'),
  dashboard at `#/owner`; owner steps in `ANALYTICS_SETUP.md`. Website stats: Cloudflare Web Analytics (`WEBSITE_ANALYTICS_SETUP.md`).

**Working agreement (owner's rule):** before doing any task that changes the app, website, marketing files or settings,
explain the plan and get the owner's approval. After building, show the result (screenshots, video, file or preview) and
publish to `main` (live site) only when the owner says so. Answering questions and giving advice needs no approval.

**Project tracking:** `PROGRESS.md` is the step-by-step tracker. Read it at the start of every
session. Whenever work is finished or a decision is made, update it in the same commit:
- tick off steps (✅ done, 🔄 in progress, ⬜ not started)
- update the "Where we are now" line
- add any decision to "Decisions made"
- add a dated entry to the "Log"

Tests: `node --test app/tests/pricing.test.js app/tests/stats.test.js app/tests/billing.test.js app/tests/timezone.test.js app/tests/account.test.js app/tests/currency.test.js app/tests/webhook.test.js app/tests/sync.test.js app/tests/takeoff.test.js app/tests/units.test.js app/tests/finishes.test.js app/tests/commands.test.js`

The project started in the owner's `Nbarmash/Nbarmash` repository; that address now forwards here.
