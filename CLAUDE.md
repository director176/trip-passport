# Trip Passport — notes for Claude

Satish's personal travel app. Live at https://director176.github.io/trip-passport/ (GitHub Pages, `main` branch, repo root). Backend: Supabase.

## Files
- `index.html` — the whole app (UI + JS). `adapter.js` exposes `window.claude.use("db")` backed by Supabase, with an offline cache.
- `config.js` — Supabase URL + **publishable** key only. Never commit a service_role/secret key or the Anthropic key.
- `sw.js` — service worker. **Bump the cache version (`tp-vN`) on every release** or phones keep the old app.
- Live FX: client fetches open.er-api.com (no key, daily) → jsDelivr currency-api fallback; cached in localStorage `tp-livefx-v1`. Own exchange rates always win over live.
- `world.json` — world map, Equal Earth projection ×100 (y negated), ISO2 codes. Same `proj()` as in index.html.
- `supabase/functions/parse-plan/index.ts` — Edge Function that reads travel plans with Claude. Uses the `ANTHROPIC_API_KEY` Supabase secret. Deployed by hand in Supabase; editing it here does not deploy it.

## Data paths (table `public.docs`)
`trips/{tid}`, `t/{tid}/expenses|exchanges|checks/*`, `t/{tid}/settings/trip|wallet|cards|prep|purse` (purse = counted cash `{open:{CUR:amt},base}`), `atlas/wish`, `atlas/seals`, `settings/people`.

## Rules
- Satish uses a foldable iPhone (Duo): test folded (~466×678) and unfolded (~890×626), plus a normal phone (390×844).
- Every feature must be richly styled in the passport theme (stamps, seals, tickets, pull-up sheets). Never a plain list.
- No feature bloat; reliability first. Find and fix bugs before shipping.
- Sanchi is his wife; he pays for everything. No "who paid / owes" features.
- Never store passport numbers, DOBs or ID numbers.
- Multi-user: every docs row belongs to a `space` (one per person or family). RLS limits reads/writes to `my_space()`. Only the admin (director@nayashgroup.com) manages `members` (the invite list) from the Immigration desk page. Friends get `plan_cap` plan reads a month (table `plan_uses`). Never show the Passport office or Immigration desk to non-owners.
- Ship changes on a branch + PR for Satish to approve. Do not push to `main` without his OK.

## Nayash Invoice Studio (`invoices/`)
Separate app sharing this Supabase project. **Live at https://billing.nayash.in** (repo `director176/nayash-billing`, DNS CNAME `billing` on nayash.in at GoDaddy). The copy in `invoices/` here only forwards old links there (after any unsynced entries have synced); `build_hosted.py` writes both. Built from Claude's invoice studio by `build_hosted.py` (not in repo); data in table `public.nis_docs` (one shared company book), access via `public.nis_members` emails. Client links: `nis_client_links` (+ RPCs `nis_client_book`, `nis_client_paid`). Site passes: `nis_site_links` (+ RPCs `nis_site_book`, `nis_site_add`); bill photos live in `nis_photos` (never in `nis_docs`, which every device caches). Free Supabase plan only: keep photos small (~60–80 KB). Never commit bank account numbers, PAN or client details in code: they live only in the database. Bump `nis-vN` in `invoices/sw.js` on every release.
