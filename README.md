# Grove

An independent study planner with a 24-hour clock, task lists, focus sessions,
calendar, study hub, and private email/password accounts.

Appearance is available from the account avatar. Grove remains the default;
Midnight, Forest, Lavender, and Minimal are saved with the account's planner.
`app/themes.css` owns theme and clock colors. Existing style declarations keep
their original Grove colors as fallbacks, while alternate themes use shared
semantic tokens. The canvas resolves those same tokens when the theme changes.
The 24-hour clock labels AM/PM, shows block details on hover/tap, and marks the
current IST time. One-time example blocks stay frontend-only until adopted.

## Stack

React, TypeScript, Vinext/Vite, Tailwind CSS and custom styles, shadcn/Base UI,
Lucide icons, HTML Canvas, Better Auth, Drizzle, and Cloudflare D1.

## Local development

1. Run `npm ci`.
2. Copy `.env.example` to `.env.local` and give `GROVE_AUTH_SECRET` a random value
   of at least 32 characters. Never commit actual secrets.
3. Run `npx wrangler d1 migrations apply DB --local`.
4. Run `npm run dev`.

## Cloudflare deployment

This checkout is configured for `https://grove.studyhaven.workers.dev`
and its `grove-db` database. The setup below is for a different Cloudflare account;
normal updates to this deployment only need a build and deployment. No paid plan
was enabled. Usage remains subject to Cloudflare's free-plan limits.

1. Sign in with `npx wrangler login`.
2. Create a D1 database with `npx wrangler d1 create grove-db`. Put the returned
   database ID in `wrangler.jsonc` under the `DB` binding.
3. Set `GROVE_PUBLIC_URL` in `wrangler.jsonc` to your exact HTTPS Worker address,
   such as `https://grove.YOUR-SUBDOMAIN.workers.dev`.
4. Apply migrations with `npm run db:migrate`.
5. Set a fresh production secret with `npx wrangler secret put GROVE_AUTH_SECRET`.
6. Run `npm run build`, then `npm run deploy`.

The app uses its own Grove sessions. It does not trust forwarded identity headers
or expose the old account-linking endpoint. Existing planner links can be retained
when account records and complete planner data are migrated together.

## Data transfer

Do not publish a migration over an incomplete export. Preserve existing user IDs,
password hashes, planner links, planner contents, and revisions when importing
existing accounts. Session cookies do not transfer between hostnames; sign in
again on the new address. The existing hosted database has not been modified.

## Checks

`npm run build`, `npx tsc --noEmit`, and `node scripts/check-workflows.mjs`.
