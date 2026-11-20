# ARC and Grove

Two independent projects in one repository:

| Folder | What it is | Start here |
|---|---|---|
| [`arc/`](arc) | **ARC**, a local-first personal agent for Windows. `arc/python` is the main implementation; `arc/node` is the Node fallback kept until cutover; `arc/docs` has the docs. | [`arc/python/README.md`](arc/python/README.md), [`arc/docs/ARC_DAILY_USE.md`](arc/docs/ARC_DAILY_USE.md) |
| [`grove/`](grove) | **Grove**, a study planner web app (Next on Cloudflare Workers with D1). | [`grove/README.md`](grove/README.md) |

ARC reaches Grove only through Grove's connector API (`/api/connector/v1`) with a scoped key. Neither needs the
other to run.
