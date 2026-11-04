# ARC × Grove

**ARC is the product: a standalone, local-first personal agent. Grove is one independent app that ARC reaches through a connector, like Google Calendar.** Neither may require the other to run. Read `docs/ARC_INDEPENDENT_ARCHITECTURE.md` first, then `docs/ARC_HANDOFF.md` and `docs/ARC_STATUS.md`.

- New ARC work goes in `arc/` (future `arc-agent` repo). It must not import Grove's `app/` or `lib/`. Grove access only through `/api/connector/v1` with a scoped token. Never touch Grove's database from ARC.
- The old in-Grove ARC prototype (ARC panel, memory editor, `/api/arc/context`, companion `/arc/*` routes) was retired in stage 7. Grove keeps only Settings → Connect ARC (keys, plus export of any legacy `state.arc.memory`). Keep legacy `state.arc` data valid; don't rebuild ARC features inside Grove.

Never, without the owner's explicit approval for that specific action: deploy or run write/login `wrangler` commands, run D1 migrations, create or modify Google OAuth clients or start consent, edit Windows startup files or stop the real companion/LM Studio, enable background microphone or wake-word listening, create repositories or cloud resources, or read/print/commit `secrets/`, `.env*`, tokens or production data.

Agent actions stay typed, allowlisted, previewed, confirmed, revision-checked and undoable. Model output never supplies record IDs or executes anything directly. Preserve the Grove Clock, Time-first design and all five themes. Keep internal `dailyPilot` names.

The live Windows startup companion (43177) runs `scripts/grove-startup.mjs` from this working tree: keep the checked-out branch working and backward compatible with the deployed frontend. ARC's own service uses 43190.

Safe checks: `npx tsc --noEmit`, `npm run build`, `npm run test:arc:standalone`, `npm run test:arc:briefing`, `npm run test:arc:google-calendar`, `npm run test:arc:memory-import`, `npm run test:arc:voice`, `npm run test:arc:connectors`, `npm run test:arc:scheduler`, `npm run test:grove:connector-ops`, `npm run test:arc:hardening`, `npm run test:local-ai`, `npm run test:voice`, `npm run test:briefing`, `npm run test:startup`. With a local Grove dev server (`npx vinext dev --port 3000`): `npm run test:arc:grove-connector` (add `ARC_REAL_MODEL=1` for real Qwen). Grove browser suites (`check-ux-browser`, `check-local-coach-ui`, `check-startup-browser`, `check-briefing-browser`, `check-voice-browser`): recipe in `docs/ARC_PHASE2_RELEASE.md` section 3.
