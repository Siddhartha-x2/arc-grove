# ARC Calendar trial — paused by owner

Approved baseline: `a4f5b08`. The owner approved a controlled read-only personal
Calendar trial. No deployment, production writes or Windows startup settings
changes are authorized by this trial. The owner subsequently instructed that
Google setup be left as-is. That pause supersedes the earlier trial approval:
do not create the Desktop client, change OAuth settings or open consent without
new explicit approval.

## Current result

- LM Studio at `127.0.0.1:1235` and the existing companion at
  `127.0.0.1:43177` are reachable.
- No Desktop OAuth client configuration was found in the inspected process/user
  environment or Grove private directory, and no standard downloaded Desktop
  client JSON was found. No saved Calendar DPAPI credentials were present.
- The owner completed Google Cloud sign-in and first-use Terms of Service.
  The existing Cloud project was selected without creating another project.
  The security prerequisite has cleared: the project Credentials page now loads.
  The owner completed ARC × Grove app configuration, including Google's separate
  API Services User Data Policy. External/Testing audience is configured in the
  existing project. A Desktop client form named ARC Grove Windows Read-only
  Calendar Trial is prepared but not submitted. The owner paused credential
  creation and Google's optional AI-agent designation (which
  Google documents as granting no additional permissions). Automatic approval
  review rejected selecting that designation without explicit authorization; it
  remains unchecked. No billing/free-trial enrollment is needed.
  **ARC's Calendar consent screen has not been generated or opened.**
- No personal Google Calendar events have been requested or read. No Calendar
  event has been created, edited or deleted. No personal OAuth token was issued.
- The live account's visible task list is empty. The production ARC context
  endpoint returns 404 because Phase 2 is not deployed. Combined personal
  Grove/memory/Calendar verification still requires the controlled local trial;
  this is not authorization to publish or weaken the signed-context bridge.

## Trial preparation fix and verification

The empty live task list exposed a local candidate blocker: the agent previously
rejected all briefings without an unfinished task. ARC now permits a validated
null task selection, summarizes supplied Calendar commitments, available time
and recorded progress, and asks the user to choose/draft a task. No task is
invented or saved. Task-specific Focus, priority and reservation controls stay
disabled when no task exists. Existing nonempty task behavior is preserved.

Passed TypeScript, changed-file lint and a production build after this fix.
The Phase 2 browser workflow passed its restart/memory/actions/isolation checks
and the new empty-task control checks using disposable local accounts. Those
accounts were cleaned up. Real localhost Qwen also produced a valid empty-task
selection with synthetic authorized Calendar events; this is **not** a personal
Calendar result.

Dedicated OAuth tests passed PKCE/state, exact read-only scope, expiry/refresh,
invalid/broader permission rejection, account isolation, revocation/disconnection
races and the synthetic Windows DPAPI/private-storage round trip. Google token
and event endpoints in those tests were fixtures; real personal token expiration
and disconnection have not been tested yet.

## Synthetic hardening (2026-11-04, Claude)

Still fixtures only; the pause above is unchanged and Google Cloud was not opened.
The connector now requests one local planner day through the IANA zone window
plus Google's `timeZone` parameter, with no fixed `+05:30`. It retries 429/5xx at
most twice, honouring Retry-After, and reports rate limits without assuming free
time. `npm --prefix arc/node run test:hardening` covers DST days (America/New_York), UTC and
cross-zone offsets, midnight-crossing and all-day events, recurring/cancelled/
transparent events, pagination and caps, offline handling, revoked tokens,
disconnect stopping further reads and refreshes, account isolation, and
prompt-injection text in event titles. **Real Google Calendar remains unverified**
until an approved consent trial reads actual events.

## Moved into ARC (2026-11-04, Claude)

The Calendar connector now belongs to the standalone ARC agent
(`arc/connectors/google-calendar.mjs`), not to Grove or its companion. Nothing
about the pause changed: no client, consent or token exists, and Google Cloud
was not opened. When the owner approves the trial, it will use ARC:

- **Redirect URI:** `http://127.0.0.1:43190/oauth/google/callback`. That's ARC's own port; Desktop clients allow loopback redirects.
- **Enable with:** `ARC_GOOGLE_OAUTH=1`, `ARC_GOOGLE_CLIENT_ID`, and `ARC_GOOGLE_CLIENT_SECRET` if Google issues one. Never commit these values.
- **Connect:** `node arc/node/cli.mjs connect-calendar` prints the consent link for the owner to open. `disconnect-calendar` revokes.
- **Scope:** still only `https://www.googleapis.com/auth/calendar.events.readonly`, and only the primary calendar is read.
- **Simulated tests:** `npm --prefix arc/node run test:google-calendar`.

## Required next step

Leave Google setup unchanged. If the owner later explicitly resumes the trial,
obtain action-time approval before completing the Desktop OAuth client, secure
its configuration and prepare API/test-user access. Only then can a fresh
PKCE/state consent request be generated.
Before that screen opens, explain that the sole scope is
`https://www.googleapis.com/auth/calendar.events.readonly` (viewing events on
calendars the account can access), while ARC initially reads only the primary
calendar. No Gmail, Drive, Contacts, Calendar-write or extra free/busy scope.

The owner personally selects the Google account and approves access. Client
secrets and tokens must not appear in commands, logs, screenshots or reports.
Credentials use the existing account-partitioned CurrentUser DPAPI store and
Disconnect/Revoke controls. Do not enable this through Windows startup settings.

**Readiness:** local code/security checks pass. The real-account authorization,
event/timezone/conflict/free-period reads, combined personal briefing and actual
credential lifecycle remain pending. Phase 2 has not passed that release gate
and has not been deployed.
