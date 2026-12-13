# Study Groups

<!-- Exercise 2. Write the non-goals first. Every acceptance criterion must be checkable in under a minute.
     Keep these headings exactly as they are: the self-checks look for them by name.
     The full target is on the course site under Resources → The course project. -->

## Project option
Study groups for students to discover or organize sessions around a course and topic.

## Goals
- Help students find open study groups by course, topic and meeting time.
- Let signed-in students create groups, join or leave them, and manage groups they own.
- Suggest relevant existing groups without inventing groups or treating model output as verified data.

## Non-goals
- In-app chat or direct messaging.
- Payments, subscriptions or paid events.
- Calendar integrations, push notifications or automatic scheduling.
- Creating or enrolling in groups automatically from a model suggestion.

## Constraints
- Anyone may browse open groups; creating, joining, leaving, editing and cancelling require sign-in. Only the owner may edit or cancel a group.
- Group capacity is an integer from 2 to 20. Membership is unique per student and capacity checks must prevent overbooking.
- Store meeting times in UTC and display them in the user's local time zone.
- Send Gemini only the selected course/topics and public summaries of open groups, never credentials, email addresses or member lists. Validate suggested group IDs against current database records before display.

## The model feature
<!-- Which model, which modality, and what it does for a user.
     Name three things or the check fails: the input it receives, the output it produces,
     and what happens when the model is slow, rate-limited or wrong. -->
- Model: Google Gemini `gemini-3.1-flash-lite` (named once, in `src/providers/gemini.js`), configured with `GEMINI_API_KEY`. The first choice, `gemini-2.5-flash`, was retired for new API keys and answers 404.
- Why this model: it answers in under a second, costs about $0.0001 per request and has a free tier. The larger `gemini-3.8-flash` took 13 s or timed out against the 5 s limit, and the first choice `gemini-2.5-flash` was retired for new keys.
- Input: The student's selected course and topics, plus IDs and public course/topic/time summaries for currently open groups.
- Output: An ordered list of existing group IDs with a short reason each may fit the selected topics.
- When it fails: Apply a five-second timeout. On timeout, rate limit or invalid output, discard the model response and show deterministic course/topic matches with a clear fallback notice; group discovery remains usable.

## Auth
<!-- Local sign-in plus at least one provider. Say how an account signing in both ways stays one account. -->
- Local: Sign in with email and password; store passwords using Argon2id hashes, never plaintext.
- Provider: Google sign-in and sign-up with OAuth/OIDC (authorization code flow with PKCE S256, `state` and `nonce`, `id_token` checked for audience, issuer and expiry). A signed-in student can also link Google from the account panel.
- Linking: One person is one account, whichever way they sign in. A Google sign-in whose address Google marks as verified and that matches an existing account links Google to that account and signs in as it; an address Google has not verified is never linked and never creates an account; a Google account already linked to another account is refused. A person who signs up with Google has no password. Explicit linking from the account panel needs a signed-in student and never merges accounts.

## MCP tools
<!-- At least three tools your own MCP server exposes over this project's data.
     Each tool calls the same service functions the HTTP API calls, so the same rules apply.
     A description shorter than 20 characters is not a description. -->
| Tool | What it does | Who may call it |
| --- | --- | --- |
| `search_study_groups` | Search open study groups by course, topic or meeting time; returns matching group IDs and public summaries. | Anyone; uses the same public search service as the UI. |
| `get_study_group` | Return one group's course, topic, meeting time and available seats. | The student in `MCP_TOKEN`; the same service as `GET /api/groups/:id`. |
| `list_my_study_groups` | List the open groups the signed-in student has joined. | The student in `MCP_TOKEN` only; the same service as `GET /api/me/groups`. |

The MCP server carries one user: a token issued by `POST /api/auth/mcp-token` (HMAC of the user id with `SESSION_SECRET`) goes into `MCP_TOKEN`. Tools take no user id argument.

## UI
Use React/Vite for the frontend, a Node/Express API and PostgreSQL. Screens: sign-in/sign-up, public group discovery and filters, group details, create/edit group, and My Groups with Gemini recommendations. Follow the responsive, keyboard and loading/empty/error/success-state checklist in `docs/UI.md`.

## Architecture
### Exercise 3: join and leave a study group

For `POST /api/groups/:id/join`, the browser sends the session cookie and CSRF token.
`src/http/app.js` checks CSRF and that `req.session.user` exists (401), then calls
`studyGroupService.join(pool, user.id, groupId)`. The service holds the open/full/unique
membership rules and throws `AppError` for full or missing groups. `src/data/study-groups.js`
is the only place that reads or writes the `study_groups` and `memberships` tables for this
slice. The React UI in `src/client/main.jsx`/`src/client/group-results.mjs` calls the REST
endpoint and renders loading, success, full/error and empty states.

One mismatch is that public discovery currently returns data through `src/services/study-groups.js`
and `src/data/study-groups.js`, while the MCP server in `mcp-server/server.js` is being
expanded to call the same services. This is a layering fix, not an exception: lecture tools
remain Exercise 1-only, while project tools cannot bypass services or write SQL themselves.
<!-- Exercise 3. One request traced through every layer, naming the file for each one,
     plus one place where your own code does not match this layering. -->

## Acceptance criteria
<!-- Every criterion carries an id. A test proves it by naming that id in its title, for example
     test('AC-3 a booking that overlaps another is refused with 409', ...).
     Say who acts, what they see, and what must be true in the database. -->
- [AC-1] A visitor searching by course sees only open groups matching that course, with each group's topic, meeting time and remaining seats.
- [AC-2] A visitor with no matching groups sees an empty-state message and a clear way to change filters; no group is created by browsing.
- [AC-3] A student signing up with a new email and password receives an account, and the stored password is an Argon2id hash rather than the submitted password.
- [AC-4] A signed-in student can explicitly link a Google identity from account settings; an identity already linked to another account is rejected without merging accounts.
- [AC-5] A signed-in student creating a valid group sees it in discovery, and its course, topic, meeting time, capacity and owner are stored.
- [AC-6] The group owner can edit or cancel their group; another signed-in student attempting either action is refused and the group remains unchanged.
- [AC-7] A student joining a group with open seats appears in its membership once; repeating the join does not create a duplicate membership.
- [AC-8] A student attempting to join a full group sees a readable full message, and no membership row is added.
- [AC-9] A student leaving a group is removed from its membership, and one seat becomes available to another student.
- [AC-10] A student requesting Gemini recommendations sees only currently open groups whose IDs exist in the database, with each recommendation labelled as a suggestion.
- [AC-11] When Gemini times out, is rate-limited or returns invalid group IDs, the student sees deterministic course/topic matches and a fallback notice; group discovery remains available.
- [AC-12] `search_study_groups`, `get_study_group` and `list_my_study_groups` return the same data and enforce the same authorization rules as their corresponding application services.

### Slice 1: sign-in and group discovery
- [AC-13] A visitor who opens discovery without signing in sees open groups loaded from `study_groups`, each with its course, topic, meeting time and remaining seats.
- [AC-14] A visitor whose course and topic filters match no open group sees an empty-state message and a way to change filters, and browsing adds no database rows.
- [AC-15] A visitor who registers with a valid new email and password receives a signed-in session, and the database stores an Argon2id hash rather than the submitted password.

### Slice 4: sign in with Google
- [AC-19] A visitor who signs in with Google using an address Google has verified gets an account with no password and is signed in; signing in again with the same Google account returns to the same account.
- [AC-20] A student who has an email and password account and signs in with Google using the same verified address lands in the same account (no second account) and can still sign in with the password.
- [AC-21] An address Google has not verified is refused with a readable sentence: no account is created and no existing account is linked.
- [AC-22] The Google callback refuses a forged `state`, a wrong `nonce`, a token for another app, a foreign issuer or an expired token; the sign-in request carries a PKCE S256 challenge and the code exchange sends the matching verifier.

### Slice 3: join and leave study groups
- [AC-16] A signed-in student joining an open group appears in its membership once, and repeating the join does not add a duplicate membership.
- [AC-17] A student attempting to join a full group receives a readable full message with 409 status, and no membership row is added.
- [AC-18] A signed-in student leaving a group is removed from membership and the response reports the newly available seat.

## Traceability
<!-- Filled in from Exercise 3 onward: each AC id, and the test that names it. -->
| Criterion | Test |
| --- | --- |
| AC-1 | `AC-1 public group search filters by course and returns seats and meeting time` |
| AC-2 | `AC-2 no matching groups return an empty result without creating records` |
| AC-3 | `AC-3 registering a student stores an Argon2id password hash` |
| AC-4 | `AC-4 explicitly linking a Google identity does not merge accounts and rejects a duplicate identity` and `AC-4 over HTTP only a signed-in student can start linking, and linking never merges accounts` |
| AC-5 | `AC-5 creating a valid group stores its owner and discovery fields` |
| AC-6 | `AC-6 owner can edit and cancel; another student gets 403 and data remains unchanged` |
| AC-7 | `AC-7 joining an open group appears once and repeats do not duplicate membership` |
| AC-8 | `AC-8 joining a full group is readable and adds no membership` |
| AC-9 | `AC-9 leaving removes membership and frees one seat` |
| AC-10 | `AC-10 Gemini recommendations contain only existing open groups and are labelled as suggestions` |
| AC-11 | `AC-11 invalid Gemini output falls back to deterministic course and topic matches` |
| AC-12 | `AC-12 MCP project tools use the same study-group services and authorization rules` |
| AC-13 | `AC-13 discovery works without a signed-in session` |
| AC-14 | `AC-14 empty filters render a message and a way to change filters` |
| AC-15 | `AC-15 registration creates a signed-in session with an Argon2id hash` |
| AC-16 | `AC-16 joining an open group is idempotent` |
| AC-17 | `AC-17 joining a full group is refused with 409` |
| AC-18 | `AC-18 leaving removes membership and returns an available seat` |
| AC-19 | `AC-19 a visitor signs up with a verified Google address and gets one account without a password` |
| AC-20 | `AC-20 a student with a password who signs in with Google by the same verified email is still one account` |
| AC-21 | `AC-21 an email Google has not verified is never linked to an account or used to create one` |
| AC-22 | `AC-22 the Google callback refuses a forged state, a replayed nonce, another app and a stale or foreign token` |

## Spec vs result
<!-- After the agent builds the slice: which criteria passed, which it missed or reinterpreted, and what you changed in this spec because of it. -->
- Passed: AC-1, AC-2, AC-3 and slice criteria AC-13 to AC-15 are covered by API, database and UI-render tests.
- Missed or reinterpreted: the slice implements local registration and session sign-in plus public discovery; Google, model recommendations, membership and group management remain outside this slice as scoped.
- Changed: added AC-13 to AC-15 to make the previously empty slice scope directly checkable, and documented their tests in Traceability.
- Exercise 3 result: AC-4 to AC-12 and AC-16 to AC-18 are implemented or tested through the shared service/data/MCP layers. AC-4 uses a state/nonce-checked Google OAuth/OIDC linking flow. AC-5 to AC-6 provide create/edit/cancel owner rules, AC-7 to AC-9 enforce idempotent membership and capacity, AC-10 to AC-11 validate Gemini or fall back deterministically, and AC-12 proves the MCP tools reuse application services.
- Exercise 5 result: the partner's review (REVIEW.md, R1 to R14) changed the spec. The MCP tools no longer accept a `studentId`; they act as the student in `MCP_TOKEN` (R2). Seats are taken in a transaction and checked by the database, so capacity holds under simultaneous joins (R1). Capacity cannot drop below the current members (R3). A group whose meeting has passed is not listed and cannot be joined (R4). Sign-in and sign-up are limited to 10 attempts per address in 15 minutes (R5). Not changed: R12 (anonymous requests create session rows) stays a known gap.
- Model change after deploy: on the live site the suggestions fell back to plain matching, because Google had retired `gemini-2.5-flash` for new keys. The model is now `gemini-3.1-flash-lite` (about 1 s per call in a direct test), and a failed model call is logged with its reason.
- Google sign-in (13.12.2026): the first version only linked Google to a signed-in account, which does not meet the course requirement to sign in with a provider. Added sign-in and sign-up with Google (AC-19 to AC-22): one flow for sign-in and linking, PKCE, state, nonce, one account per person, linking by email only when Google says the address is verified, and a nullable password for Google-only accounts (migration 004). The redirect address is `<public address>/api/auth/google/callback`. It was tested with a fake Google, in a browser and against a real PostgreSQL, and on 13.12.2026 once against the real Google on the live site with one test account (the Google client is in Testing mode, so only added test users can sign in).
