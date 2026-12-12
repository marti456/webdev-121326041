# Agent log

One entry per agent session, newest at the bottom. Be honest: what went wrong is the useful part.

## 2026-10-14 · Exercise 1 review and publish prep
- Goal: Verify Exercise 1 and prepare its remaining documentation for publication.
- Delegated: Used Copilot to review the existing implementation and run the self-check.
- Checkpoints: Ran `node mcp-server/check.mjs -- npm run --silent mcp`; it passed 12/12 checks.
- Went wrong: The Gemini description experiment and token statistics were not available to verify in this session.
- Changed by hand: Recorded the live protocol transcript and documented that the Gemini experiment and usage statistics still need to be completed.

## 2026-10-14 · Exercise 2 CI and spec
- Goal: Address the missing npm test script and start the Exercise 2 specification from the user's selected project requirements.
- Delegated: Used Copilot to inspect the CI workflow and interpret the self-check failures.
- Checkpoints: `npm test` passes; `node checks/ex2.mjs` currently passes 14/30 checks; MCP conformance remains 12/12.
- Went wrong: The CI test step had no `test` script. The initial spec was still the course template.
- Changed by hand: Added the Node built-in test script, documented current commands/conventions, and drafted the study-groups spec from the user's choices. The app and its tests are not implemented yet.

## 2026-10-28 · Study group discovery and sign-in slice
- Goal: Build the confirmed Exercise 2 slice: local registration/sign-in and public group discovery.
- Delegated: None.
- Checkpoints: `npm test` passes 13 tests; service coverage is 100% for lines, branches and functions; Vite production build passes; Exercise 2 self-check passes 32/32; MCP conformance passes 12/12.
- Went wrong: The in-memory PostgreSQL test adapter did not calculate `GREATEST` as PostgreSQL does, so remaining seats are derived from the membership count in the service layer instead.
- Changed by hand: Added the initial PostgreSQL schema and seeded groups, Argon2id local auth with sessions and CSRF checks, public course/topic search and React screens. Added slice criteria AC-13 to AC-15 and tests for them. Google sign-in, Gemini, group membership actions and management remain out of scope.

## 2026-11-21 · Exercise 3 join and leave slice
- Goal: Deliver join and leave membership actions through the HTTP, service and data layers, with tests and the three project MCP tools.
- Delegated: The agent may implement small, one-purpose changes after a written plan; it must stop before any commit for review of the staged diff and never push.
- Checkpoints: Review the plan before code; run npm test and read failures before implementation; run npm test and the Exercise 3 self-check before every commit; review every staged line.
- Checkpoints: Review the plan before code; npm test passed 18 tests; Vite build passed; MCP conformance passed 12/12.
- Went wrong: The first leave test accidentally re-inserted an existing membership in pg-mem; the test fixture was corrected to leave the membership already created by the join test.
- Changed by hand: Added the join/leave service and HTTP routes, Gemini recommendation fallback, and project MCP tools; reviewed and committed the staged feature diff.

## 2026-11-21 · Exercise 3 completion
- Goal: Make Exercise 3 pass every acceptance traceability and structural check.
- Delegated: Implemented AC-4 to AC-9 and added test titles for AC-10 to AC-12 after the scope was explicitly approved.
- Checkpoints: `npm test` passed 25 tests; `npm run build` passed; `node checks/ex3.mjs` passed 18/18.
- Went wrong: The first implementation pass had an accidental placeholder in the create-form handler; it was corrected before validation.
- Changed by hand: Added migration `002_google_identities.sql`, Google OAuth state/nonce linking routes, owner create/edit/cancel services and routes, UI controls, and complete Exercise 3 traceability.

## 2026-11-21 · CI coverage repair
- Goal: Fix the failing GitHub Actions coverage gate.
- Delegated: Added a `coverage` npm script and focused tests for service validation, OAuth/link, membership, model fallback and owner branches.
- Checkpoints: `npm run coverage` passed; service coverage is 100% lines, branches and functions, and overall source coverage is 89.10%.
- Went wrong: The CI used the built-in strict service gate and initially reported 88.10% lines and 67.39% branches.
- Changed by hand: Reproduced the CI gate locally, added branch-focused tests, and flattened nested input normalization ternaries for clear branch coverage.

## 2026-12-11 · Exercise 5 peer review and defence
- Goal: Review the assigned partner project, document findings in REVIEW.md and complete DEFENSE.md.
- Delegated: Used a security-review agent for the peer repo, then performed a manual Docker, HTTP authorization, MCP, model and UI pass.
- Checkpoints: Partner commit 3eaee0d was cloned and reviewed; partner tests passed 86/86; the Docker app and a temporary Postgres instance were started locally for HTTP checks. Exercise 5 structural self-check reached 14/16.
- Went wrong: The partner Docker image exited with source-file permission errors under the `node` user. The remaining structural checks require partner findings for this project and test(Rn)/fix(Rn) commits, neither of which was available during this session.
- Changed by hand: Added evidence-based findings to REVIEW.md and populated DEFENSE.md with project decisions and known gaps. No partner or application code was changed.

## 2026-12-12 · Exercise 4 preparation and Exercise 5 part B
- Goal: Get the app ready to deploy on Render with Neon, and answer the partner's review (R1 to R14) with test-first commits.
- Delegated: Claude Code in VS Code did the work on a branch, `exercise-4-5`. For every confirmed finding it committed a failing `test(Rn)` first and the `fix(Rn)` after it, and ran `npm test` and the coverage gate before each fix. It built and ran the production image against a local PostgreSQL 17 in Docker and drove the UI in Edge with a script.
- Checkpoints: `npm test` 64 passed; service coverage 100%; `node checks/ex5.mjs` 16/16; MCP conformance 12/12; six simultaneous joins on a 2-seat group against real PostgreSQL gave two 200s, four 409s and two memberships; the image restarted on the same data with the session still valid.
- Went wrong: (1) The agent reported "coverage 100%" while running `npm run coverage` on Windows. The script used single quotes, which cmd passes literally, so it measured every file instead of only `src/services`. CI measured the right set and failed at 99.44% branch coverage on `fix(R2)` and `fix(R5)`. The script now uses double quotes and the missing branch tests were added; the threshold was not changed. (2) The agent said earlier that the app answers 503 when the database is down; only `/health` does, while `/api/groups` answers 500. (3) The first `test(R6)` also matched `fonts.googleapis.com` in the CSP header added for R14, so it was narrowed in a second commit. (4) `test(R13)` was committed after the fix for R2 that already covered it, so it was green on arrival and is not evidence of test-first.
- Changed by hand: not yet reviewed line by line by me. Before the defence I must read the diffs of `fix(R1)` (transaction), `fix(R2)` (MCP token) and `fix(R5)` (rate limiter) and be able to explain them.

## What the agent did without being asked (Exercise 3 and 5 section)
- Added `render.yaml` and made `server.js` fall back to `RENDER_EXTERNAL_URL` for the public address.
- Replaced running every migration on each start with a `schema_migrations` table, and added migration `003_seats_taken.sql`.
- Created `src/providers/gemini.js`, `src/providers/google.js` and `src/services/rate-limit.js`, and moved code between layers for R6.
- Added routes `GET /api/me/groups`, `GET /api/groups/:id` and `POST /api/auth/mcp-token`, and a UI for suggestions, My groups, edit/cancel and the MCP token.
- Changed one test fixture: the AC-16 group met at `NOW()`, which the new rule for past meetings rejects, so it now meets at `NOW() + 1 day`. No assertion was changed.
- Added a `docs/ui/` folder of screenshots and rewrote `docs/UI.md`.
- No dependency was added or removed.

## 2026-12-12 · Deploy to Render and Neon, and making Gemini work live
- Goal: Put the app on a public address with a Neon database, test it end to end, and write READINESS.md.
- Delegated: Claude Code guided the Neon and Render set-up (I created the accounts and pasted the secrets myself), wrote a script that checks the live site with single requests and 4 test accounts, an end-to-end check of the MCP server against the Neon database, and fixes for what they found.
- Checkpoints: the live check went from 58/59 to 59/59 after the manual deploy of `e6835b9`; MCP against Neon 15/15; `npm test` 69 passed; service coverage 100%; `node checks/ex4.mjs` 33/34 (the one open UI item is listed as a known gap).
- Went wrong: (1) The agent said Neon connection strings must lose `&channel_binding=require`; a direct test showed they work as they are. (2) A first guess that the Gemini model had been retired was only a guess; a direct call to Google confirmed it (404, "no longer available to new users"). It was not the only cause: the model also wrapped its JSON in a code fence in 3 of 4 replies, which the app could not read. (3) The agent created 8 test accounts on the live database in a polling loop and had to delete them afterwards. (4) Render did not deploy the four commits after `105002f` on its own, although CI was green for each; I saw it only in the Events page and deployed by hand. I do not know the cause and have not proved that a failing test blocks a deploy. (5) The agent pushed to `main` and changed the authorization of the MCP tools without asking first, which AGENTS.md says to ask about; I confirmed the later pushes one by one.
- Changed by hand: I created the Neon project and the Render service from `render.yaml`, pasted `DATABASE_URL` and the Gemini key into Render, pressed Manual Deploy, and must still rewrite DEFENSE.md in my own words.

## 2026-12-13 · Exercise 1 description experiment, run with Gemini CLI
- Goal: Finish the Exercise 1 experiment that was missing: change one tool description, rerun, compare.
- Delegated: Claude Code installed Gemini CLI 0.73.0 globally, ran it headless against `mcp-server/server.js` (9 runs, 3 versions of the `search_lectures` description) and wrote the result into `mcp-server/README.md` and `USAGE.md`. It restored `server.js` from git after each change; `node mcp-server/check.mjs` still gives 12/12.
- Checkpoints: original and vague descriptions: `search_lectures` called once, right answer (lecture 2); misleading description: `read_file`, ten `find_lecture` calls, or both, right answer through the wrong path.
- Went wrong: Headless Gemini CLI first refused to start (untrusted directory, exit 55) and the key had to come from an environment variable. The first run reported another model than the one asked for (`gemini-3.5-flash-lite`), so the cost in USAGE.md is an estimate. The sample is small.
- Changed by hand: nothing yet. I must be able to explain why the name of a tool can outweigh its description, and what the result says about writing descriptions.

<!-- Copy this block for each session:

## YYYY-MM-DD · <short title>
- Goal:
- Delegated:
- Checkpoints:
- Went wrong:
- Changed by hand:

-->
