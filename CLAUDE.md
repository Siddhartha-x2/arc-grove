# ARC × Grove

Read `docs/ARC_HANDOFF.md` (rules, architecture, tests), then `docs/ARC_STATUS.md` (current verified state) before changing anything.

Never, without the owner's explicit approval for that specific action: deploy or run write/login `wrangler` commands, run D1 migrations, create or modify Google OAuth clients or start consent, edit Windows startup files or stop the real companion/LM Studio, or read/print/commit `secrets/`, `.env*`, tokens or production data.

Agent actions stay typed, allowlisted, reviewed, revision-checked (`PUT /api/planner`) and undoable. Preserve the Grove Clock, Time-first design and all five themes. Keep internal `dailyPilot` names for compatibility.

Read `docs/ARC_PHASE2_RELEASE.md` before any release work.

The live Windows startup companion runs `scripts/grove-startup.mjs` from this working tree: keep the checked-out branch working and backward compatible with the deployed frontend.

Safe offline checks: `npx tsc --noEmit`, `npm run build`, `npm run test:arc`, `npm run test:arc:phase2`, `npm run test:arc:calendar`, `npm run test:arc:hardening`, `npm run test:local-ai`, `npm run test:voice`, `npm run test:briefing`, `npm run test:startup` (isolated port). `npm run bench:arc:qwen` uses the loaded real model.
