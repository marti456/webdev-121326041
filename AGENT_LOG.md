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

<!-- Copy this block for each session:

## YYYY-MM-DD · <short title>
- Goal:
- Delegated:
- Checkpoints:
- Went wrong:
- Changed by hand:

-->
