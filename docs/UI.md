# UI checklist

<!-- Exercise 4 hands this in. Tick an item only when you have checked it, and replace
     the "how I checked" line with what you actually did. An unticked box is not a
     failure: it is a gap you then write into READINESS.md. A ticked box you cannot
     demonstrate at the defence is worse than an unticked one. -->

"Modern" is not a style. It is a short list of things a user notices when they are
missing: the screen tells you what is happening, you can get through it with a keyboard,
the text is readable, and nothing jumps around while it loads.

## Layout and typography

How the numbers below were taken: a scripted run of the production image in Microsoft Edge (Playwright, `playwright-core`), plus contrast computed with the WCAG 2.x relative-luminance formula. Nothing was checked on a real phone.

- [x] **One spacing scale and one type scale.** Sizes come from a small set of design tokens, not from numbers typed where they were needed.
  - how I checked: `src/client/styles.css` starts with one `:root` block of design tokens: 32 colour tokens, `--space-1` to `--space-10` plus `--space-hero`, 5 radii, 3 font families and 8 text sizes (`--text-xs` 0.75rem to `--text-xl` 1.7rem, plus `--text-title` and `--text-display`). A script counted what is left outside that block: no hex colour, no `rgba()`, no typed `font-size`, no typed `font-family`, no typed `border-radius` and no typed rem value in `padding`, `margin` or `gap`; the rules use `var(--…)` 198 times. Before this change the rules had 26 typed colours, 19 different font sizes, 12 typed radii and 69 typed spacing values. Typed pixel sizes remain for heights and widths of controls (the 44 and 48 px touch targets, the 42 px icon), which are sizes, not spacing. In Edge the page renders exactly seven text sizes (12, 13.6, 14.4, 16, 18.4, 27.2 and 48 px), the smallest 12 px, with no horizontal scroll at 380, 768 or 1280 px. Spacing values moved by at most 0.15 rem to the nearest step; I compared screenshots at 380 px before and after and the layout is the same. The contrast of every text colour pair was recomputed from the tokens: all at least 4.5:1, except the large headline accent (3.85:1, large text needs 3:1).
- [x] **Responsive at 380, 768 and 1280 pixels wide.** No horizontal scrollbar, no text running under another element.
  - how I checked: set the viewport to each width and compared `scrollWidth` with `clientWidth`: no horizontal scroll at any of the three. Full-page screenshots: `docs/ui/width-380.png`, `docs/ui/width-768.png`, `docs/ui/width-1280.png`.
- [x] **Nothing jumps while the page loads.** Images and cards reserve their space before their content arrives.
  - how I checked: `PerformanceObserver` for `layout-shift` with the group list delayed by 0.8 s: CLS 0.000 at 380 and 1280 px. This counts only shifts inside the first screen; content below it (the footer) moves when the list arrives and is not measured. There are no images.

## The four states, on every screen

A screen that only handles "it worked" is a screen that lies to the user on the day it matters.

- [x] **Loading.** Something tells the user the app is working, within about 100 ms.
  - how I checked: delayed `GET /api/groups` by 2 s and the card "Finding open groups…" is shown at once: `docs/ui/state-loading.png`. The Join button shows "Please wait…" while its request runs; My groups shows "Loading your groups…".
- [x] **Empty.** The screen says what this list is for and what to do next, instead of showing nothing.
  - how I checked: filtered by a course that does not exist: `docs/ui/state-empty.png` ("No groups match those filters yet" with a Change filters button). My groups and Suggested for you have their own empty sentences (read in `src/client/main.jsx`, not screenshotted).
- [x] **Error.** A sentence a person can read. Never a raw JSON body, never a stack trace, never just "Error".
  - how I checked: wrong password gives "Email or password is incorrect." (`docs/ui/state-error.png`). With the network blocked in the browser the message is "Cannot reach the server. Check your connection and try again." (this replaced the browser's "Failed to fetch" during this review).
- [x] **Success.** The user can see that what they did took effect, without reloading the page to find out.
  - how I checked: pressed Join: the notice "You joined the study group." appears, the seat count drops and the group shows in My groups without a reload: `docs/ui/state-success.png`. Owner edit and create: `docs/ui/owner-controls.png`.

## Keyboard and accessibility

- [x] **The main flow works with the keyboard alone.** Sign in, do the core action, sign out, without touching the mouse.
  - how I checked: scripted keyboard events only for this path: typed the email and password and pressed Enter, focused Join and pressed Enter, then pressed Tab until "Sign out" had focus and pressed Enter. Creating the account and the Join step were driven by `keyboard.press`, not by clicks. I have not run the flow by hand with a physical keyboard.
- [x] **The focused element is visible.** A `:focus-visible` outline that is not switched off.
  - how I checked: `src/client/styles.css:28` sets `:focus-visible { outline: 3px solid #649a15 }`. After reaching the Join button with Tab, its computed outline was `solid 3px`.
- [x] **Text contrast is at least 4.5:1.** Name the tool you measured with.
  - how I checked: no browser tool; a Node script with the WCAG relative-luminance formula, the same formula as the test `R9` in `test/review.test.js`. Ink on page 14.0:1, muted text on white 4.97 and on the page background 4.64, placeholder 5.72, course tag 5.92, error 7.48, success 7.03, notice 8.10, eyebrow 5.06 (it was 4.30 and failed; fixed). The large headline accent `#648744` is 3.85:1 on the page, which passes only because it is large text (3:1). Not measured: hover and disabled states.
- [x] **Every input has a label** a screen reader reads, not just placeholder text.
  - how I checked: every input in `src/client/main.jsx` sits inside a `<label>`. The browser script found the fields with `getByLabel` (Course, Topic, Public summary, Meeting time, Capacity), which uses the accessibility name. I did not run a screen reader.
- [x] **The page has a correct `<title>` and `lang`.**
  - how I checked: `index.html` has `<html lang="en">` and `<title>Study Groups · Find your people</title>`. The page text is English.
- [x] **Touch targets are at least 44 pixels.**
  - how I checked: at a 380 px viewport, signed in, measured every visible button, link and input: two were smaller (the logo link at 40 px and "Clear filters" at 36 px). Both were given `min-height: 44px`; the second measurement found none under 44 px.

## The model feature

- [x] **It shows that it is thinking.** A model call is slow and a free service may have been asleep; a frozen button is the worst possible answer.
  - how I checked: delayed `GET /api/groups/recommendations` by 1.5 s: the button reads "Asking Gemini…" and is disabled: `docs/ui/suggestions-thinking.png`.
- [x] **It shows when it failed,** and the rest of the screen still works.
  - how I checked: there is no `GEMINI_API_KEY` in this run, so the call fails the real way. The yellow notice "Gemini is not available right now, so these are plain course and topic matches." appears with the fallback list, and filters, Join and My groups keep working: `docs/ui/suggestions-fallback.png`. A provider timeout and a 429 were not provoked live; they are covered by tests with a fake client.
- [x] **The user can tell the model's suggestion from a fact.** It is labelled as a suggestion, not presented as data the app knows.
  - how I checked: each item carries a "Suggestion" tag and the section says "each pick is a suggestion, not a promise" (`docs/ui/suggestions-fallback.png`). Course, topic and time in each item come from the database, not the model.

## Decisions

- [x] **Dark mode, or a written decision not to have one.**
  - what I decided and why: no dark mode. The colours are fixed tokens on a light background and the contrast figures above were measured only for them. A dark theme would need its own palette and a second round of contrast measurements, and the spec has no requirement for it.

## Evidence

Screenshots are in `docs/ui/`, taken by a scripted run in Edge of the Docker image against a local PostgreSQL:

- Four states: ![loading](ui/state-loading.png) ![empty](ui/state-empty.png) ![error](ui/state-error.png) ![success](ui/state-success.png)
- Model feature thinking and failing: ![thinking](ui/suggestions-thinking.png) ![fallback](ui/suggestions-fallback.png)
- Widths: ![380](ui/width-380.png) ![768](ui/width-768.png) ![1280](ui/width-1280.png)
- Owner controls: ![owner](ui/owner-controls.png)
