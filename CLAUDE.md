# Working on this repo

A private symptom journal for Millie, a border collie. Solid 2 on Cloudflare
Workers with D1, plus vet-facing summaries from Claude. See README.md for what
it is and why; this file is what you need to change it safely.

Live: https://millie-stats.tolu.workers.dev · one worker, one D1 named `millie`,
one R2 bucket named `millie-photos`.

## One browser: the latest Chrome on Android

One person uses this app, in Chrome on an Android phone. No other browser is
supported, and no code is written for one. (Chrome on iPhone is WebKit and is
not this target either.)

- **Reach for the newest platform feature that removes code from this repo** —
  bleeding-edge HTML, CSS, JS and Web APIs included. Prefer declarative HTML
  over JS state: `popover`, `<dialog>` and invoker commands
  (`commandfor`/`command`) open and close things with no handler and no
  signal. `Uint8Array.toBase64` replaced a helper; a 16 kHz `AudioContext`
  replaced a hand-written resampler.
- **No polyfills, fallbacks, vendor prefixes or feature detection** for other
  browsers. A helper that only exists to paper over another engine is deleted,
  not maintained.
- Development and verification happen in desktop Chrome, but what differs on
  the phone — microphone, camera, file pickers, viewport, gestures — is only
  proven on the phone.

## Commands

```bash
npm run dev          # cf dev: vite + workerd, localhost:5173, login bypassed via .dev.vars
npm test             # vitest, logic only
npm run typecheck    # cf workers types, then TypeScript 7 (~0.3s once types exist)
npm run check        # Biome: lint, format and import order, read-only
npm run fix          # Biome: apply formatting and safe fixes
npm run build        # cf build: client + server into .cloudflare/output/v1
npm run preview      # the BUILT worker (mode `preview`, so .dev.vars applies)
npm run deploy       # cf deploy: build + deploy; the only way this app is deployed
```

Wrangler is no longer how this app is built, run or deployed: `cf` reads
`cloudflare.config.ts` and drives Vite with `@cloudflare/vite-plugin` 2, which
cannot be deployed by Wrangler at all. `wrangler.jsonc` and the `wrangler`
package stay only until the first `cf deploy` has landed.

CI (`.github/workflows/ci.yml`) runs `biome ci`, the typecheck, the tests,
the build and `cf deploy --prebuilt --dry-run` on every pull request and on
main. Run `npm run fix` before committing.
Biome leaves Markdown alone on purpose: it pads every table cell to the widest
row, so a one-row change rewrites the table. A rule turned off, or a
`biome-ignore`, says why where it is written.

Server modules reload without a restart since `@solidjs/vite-plugin` 3.0 —
an edit to `db.ts` reaches the next call. Before it, workerd kept the old
bundle and a new field simply never arrived; if that symptom comes back,
restart before debugging the logic. A change to `cloudflare.config.ts`
restarts the dev server by itself.

Never start a dev server with Bash — use the browser-preview tooling
(`.claude/launch.json` defines `dev`, and `worker` for the built worker on
8787). Verify UI changes by driving the page and reading the DOM, not by asking
the user to look.

## Solid 2 — assume your training is wrong here

Solid 2's API differs from every Solid 1 example you have seen, and most
writing about it describes a release candidate. These all cost real debugging
time already:

| Habit | Reality in Solid 2 |
|---|---|
| `createResource` | Gone. A `createMemo` returning a promise suspends downstream. |
| `createEffect(fn)` | Needs **two** args: `createEffect(compute, effect)`. One arg is a type error since rc.6, so `tsc` catches it before the page does. |
| `<Suspense>` / `<ErrorBoundary>` | `<Loading>` / `<Errored>` |
| `classList={{ a: cond }}` | A compile error. `class` takes an object or array: `class={["a", { b: cond }]}`. |
| `aria-expanded={bool}` | Must be a string: `cond ? "true" : "false"` |
| JSX types from `solid-js` | `jsxImportSource: "@solidjs/web"`; `JSX` type comes from `@solidjs/web` |
| Nested `<Show>` narrowing | Its callback does not re-run while the outer condition stays truthy. Use `<Switch>`/`<Match>` for multi-state views. |

**Signal writes are batched.** Never derive a save from reading a memo back in
the same tick — use the setter callback form. Two edits in one tick otherwise
both build on the same stale value and the second silently drops the first.
This caused real data loss; `src/lib/writeQueue.ts` exists because of it.

## Two pages, one route

`src/App.tsx` holds only auth; `SignedIn` owns the route and switches between
`src/Day.tsx` (the day being logged) and `src/Journal.tsx` (every day that has
a note). Both sit inside the same `<Errored>` boundary. `src/Masthead.tsx` is
shared, and takes page-specific controls through `children` so day state never
enters it.

- **The route is `?view=` plus `?d=`, and they are orthogonal.** The journal
  keeps the day so leaving it returns to the day you came from. Anything other
  than the exact string `journal` resolves to the day view — an unrecognised
  `?view=` must land on a working page, not a blank one.
- **A change of page pushes; a change of day replaces.** That is what makes
  Back leave the journal without walking through every day browsed with the
  chevrons.
- **`Day` reads `props.day`; it must never copy it into a signal.** `<Match>`
  keeps the component mounted while the day changes, so a copy taken at mount
  goes stale.
- **`Day` flushes its pending note on disposal and when the tab is hidden,
  not just on navigation.** Typing and immediately leaving otherwise discards
  the write with no request, no error and no trace. The debounce
  (`lib/debounce.ts`) holds the save it will queue and a flush queues that:
  reading the draft back instead got the value from before a keystroke in the
  same tick and cancelled the timer holding the right one.
- **The page swap is not wrapped in `startViewTransition`.** It would capture
  the incoming page's empty state and crossfade into "laster…". Keep the
  transition where it is, around day-to-day changes.

## Invariants — breaking these corrupts the record silently

### The record

- **An unlogged day is `null`, never `0`.** A missing row means nobody filled
  the day in; a row with all-false flags means a logged day where nothing
  happened. Charts, rolling averages and the AI prompt all depend on the
  difference. Averaging gaps as zeros flatters every trend.
- **"Logged" means exactly one thing everywhere: a row in `days`.** A weight
  marks its day logged because it lives in `days.data` and cannot do otherwise.
  A photo marks it through `ensureDay` — `ON CONFLICT DO NOTHING`, never
  `saveDay`, whose `DO UPDATE SET data = ?2` would wipe a day that already has
  ticks and a note. `DO NOTHING` also makes the ordering against a concurrent
  queued save irrelevant in both directions.
- **Symptom `id`s are written into stored JSON and can never change** without a
  data migration (see `migrations/0002` for the pattern). Adding or removing a
  symptom is one line in `src/symptoms.ts` and needs no migration.
- **`with*` helpers in `entry.ts` must spread the entry**, never rebuild it from
  named fields. `withFlag` used to `return { flags, note: entry.note }`, so the
  moment `weight` joined `DayEntry`, ticking a checkbox silently erased that
  day's weight. Any new optional field would hit the same trap.
- **Saves are queued, never parallel.** Each write carries the whole day, so
  last-write-wins is only safe when "last" means last-issued.
- **Photos never go in `days.data`.** A photo in that payload would race the
  note debounce — the same class of bug `writeQueue` exists to prevent. They
  live in their own table, keyed by day.
- **Weight interpolates; symptoms never do.** An unlogged symptom day is
  genuinely unknown, so `trends.ts` breaks the line across a gap. A day nobody
  weighed her still had a weight, so `weight.ts` interpolates between
  measurements. Beyond the first and last it extends flat: continuing the slope
  would invent weight loss that was never observed.
- **`BASELINE_KG` is a reference line, never a data point.** With no
  measurements the chart says so rather than drawing a flat 16 kg line that
  looks like data.
- **Workout ticks live in `days.data` as a true-only map keyed by workout id;
  the definitions live in the `workouts` table.** A tick follows the `weight`
  pattern in `entry.ts` (spread, key absent when empty) and saves through the
  same queue as a checkbox. Definitions are rows because the user edits them;
  never delete one — its id is in the days that ticked it — set `end_day`
  instead.
- **A workout has two states, not three.** An unlogged day is a missed session,
  not unknown: the weekly target is a count. A week entirely outside the
  workout's start and end is `null` and drawn blank.

### Rendering and reactivity

- **A refetch does not bring the `<Loading>` fallback back — it holds.** The
  fallback shows until the first value and never again. After that, a memo
  going pending keeps the old content on screen, and every write in the batch
  that started the fetch stays invisible until the data lands, including
  writes that have nothing to do with it. Measured on rc.14 and again on
  2.0.3 with delayed requests: a change of day froze the label for the whole
  fetch, and "lagret" waited for the trends. Solid's dev console reports such
  holds as `LONG_HOLD`; the one on a change of day is the design below, not a
  bug.
- **So a wait has to be shown on purpose.** `latest(x)` is where a held value
  is heading, `isPending(x)` is whether one is on the way. The date nav reads
  `latest` so a tap answers at once and a second tap counts from the day asked
  for; `<main>` goes `inert` while a day arrives, because a tick made under
  the new label would be saved to the old day.
- **A write that starts a fetch gets a batch of its own.** Anything written
  in the same tick is held with it, before or after. `chartsStale` in
  `Day.tsx` is the one place the charts are told to refetch, and it bumps the
  counter in `onFlush` for that reason; bump it anywhere else and "lagret", or
  the upload button, waits for the trends again. `createDeferred` would remove
  the hold but not this rule's cost: the 30/90 toggle then draws the new span
  over the old rows, every extra day as unlogged. The same goes
  before calling an `action`: a write made in the tick it starts is adopted
  by it and shows only when it ends, so `flush()` first.
- **Lists are the server's; after a change they are read again.**
  `Workouts.tsx` and `Summaries.tsx` call `refresh()` on their memo rather
  than patching a local copy.
- **Inside an `action`, only the optimistic setter shows at once.** Any other
  write is held until the action ends, so errors are reported by the caller.
  `Photos.tsx` is the one place this is used: the list is an optimistic store
  over the server's, a delete shows on the tap and comes back if it fails.
  Day saves stay on `writeQueue` — actions run in parallel and do not order
  the requests they send.
- **The journal's list is fetched imperatively.** A memo reading the cursor
  yields one page, not the list so far, so the accumulation needs its own
  state either way. Its paging guards are plain variables, not signals,
  because they are read back in the tick they are written — the same rule as
  `edit`'s setter callback.
- **Infinite scroll measures the sentinel, it does not trust the observer's
  flag.** `IntersectionObserver` reports asynchronously, so straight after a
  page is appended the flag still says "visible" though the new rows have
  pushed the sentinel off screen. Trusting it loaded three pages before the
  list had been scrolled once.
- **Each symptom's hue is an SVG presentation attribute** (`--sym-*` in
  styles.css, reached through `src/symptoms.ts`), so no CSS rule may set
  `stroke` or `fill` for those marks — a rule outranks the attribute and
  silently repaints every chart one colour.
- **The journal's marks have two states, not three.** Every journal row has a
  note, so it is a logged day by construction. Listing days without notes would
  bring the third state back.

### Boundaries

- **Auth is enforced once, in `src/worker.ts`**, not per server function — one
  gate fails closed, scattered checks fail open. It covers the whole `/_photo`
  prefix, image URLs included: an `<img src>` is a request like any other, and
  a public bucket would quietly undo the login.
- **Image bytes never go through a server function.** Arguments are serialised,
  so it would mean base64 and a 33% penalty on the slowest leg. `/_photo` is a
  plain worker route; only the photo *list* is a server function.
- **Photo storage functions take their bindings as parameters** rather than
  reaching for `import("cloudflare:workers")`. `src/worker.ts` is imported in
  *Node* to prerender the shell, so nothing on that path may touch the
  `cloudflare:` scheme.
- **Expected server-function failures are returned, not thrown.** Solid does
  not propagate error messages to the client, so a throw reaches the UI as
  "Internal Server Error". Return `{ ok: false, message }` for anything the
  user can act on; let genuine faults throw.
- **A deploy strands a tab left open.** `@solidjs/vite-plugin` stamps every
  server-function call with a build id that is random per build, and a worker
  from another build answers 409 without running the function. `SignedIn`
  asks `sameBuild()` whenever the tab becomes visible and reloads on a stale
  answer — unless `UNSAVED_WORK` in `lib/staleBuild.ts` matches: an open
  dialog, or a save that has not landed. A new place that holds input a
  reload would lose belongs in that selector. Reproduce it with the `worker`
  preview open in a tab and a restart of the `worker` preview,
  which rebuilds before it serves.

### Dictation

- **The day is locked from the mic click until the text is in**, by the
  dialog being modal: `showModal()` makes the page inert, so nothing else
  locks it. Opening it with `show()` would silently unlock the day. Only
  Ferdig keeps the text; any other close (Avbryt, Esc, Android back) discards.
  The text is appended through `edit` and the write queue like typing.
- **The model and its config live in the token.** `buildTokenRequest` locks it
  to model, SMART mode and vocabulary, so a change made only in the browser is
  ignored. The Gemini key never leaves the worker.
- **It is transcription, not an agent.** No Live agent model or system prompt:
  it would answer with its own text instead of the user's words.

## Types

`cf workers types` writes `.cloudflare/types/index.d.ts` from
`cloudflare.config.ts` and the compatibility date: runtime types,
`cloudflare:workers` and the bindings. It is not committed, so `tsc` on a
fresh checkout fails until `npm run typecheck` (or `cf dev`/`cf build`) has
written it. Do not add `@cloudflare/workers-types` back next to it; the two
declare the same globals.

`erasableSyntaxOnly` is on: no enums, no namespaces with runtime output, no
parameter properties. Node 24 strips types natively and nothing may depend on a
real compile step.

## Testing

Logic only; no component tests.

**Every bug fix gets a test, and the test must be verified to fail without the
fix.** A test that never fails catches nothing.

The prompt is snapshot-tested on purpose: changing what the model is told
should show up as a reviewable diff.

## Data and deploys

- Local D1 is empty by default. `node scripts/seed-dev.mjs 2026-08-26 > /tmp/s.sql`
  then `npm run db:local -- /tmp/s.sql` for 120 days of fake data with gaps
  and a trend. `cf d1` commands take the database **id**, not its name, and
  go to the **remote** database unless `--local` is passed — the opposite of
  Wrangler.
- **The client environment must build before the server bundle**
  (`buildClientFirst` in `vite.config.ts`). The server bakes the client
  manifest into the prerendered shell; wrong order ships an `index.html`
  pointing at a stale hash, and production is a blank page with no error.
- **Build after committing, never before.** The footer's build stamp is read at
  build time, so a build from a dirty tree deploys a sha that does not describe
  what is running. The `-dirty` marker is the only hint, and only if you look.
- **Deploy before migrating** when a migration renames something the old code
  reads, and dry-run data migrations locally first. A purely additive
  migration is the opposite case — the new code needs the table, so migrate
  first, then deploy. That covers `0003_photos` and `0004_workouts`, and any
  migration that only adds. The R2 bucket must exist before either.
- Summaries and dictation locally need real `ANTHROPIC_API_KEY` and
  `GEMINI_API_KEY` lines in `.dev.vars`. Never ask the user to paste a key
  into the conversation.
- **A `.dev.vars` key reaches the worker only if `cloudflare.config.ts`
  declares it** with `bindings.secret()`; the plugin drops the rest without a
  warning. They are declared for every mode except `production`, because a
  declared secret is a required one and deploy refuses to run while any is
  unset on the Worker. A new local-only variable goes in `localSecrets`.
- All local state — D1, R2, dev and preview alike — lives in
  `.cloudflare/state`. Deleting `.cloudflare/` deletes the scratch data with
  the build output.
- Seeded or scratch data is fake health data about a real dog. Clear it when
  done rather than leaving it lying around. That includes uploaded photos —
  clearing `photos` rows without deleting the R2 objects leaves them orphaned.

## Working agreement

- **A new worktree needs `npm install` and
  `npx cf d1 migrations apply d6f1686c-afce-49c9-8faf-e693579de54f --local`** before the dev server
  works: its local D1 starts empty, on purpose, so parallel sessions do not
  share scratch data. `.dev.vars` is copied in via `.worktreeinclude`.
- **Never commit or push without explicit consent for that specific change.**
  Staging is fine. One approval does not carry to the next commit.
- Never amend, force-push, rebase or reset. Merge to integrate.
- Commit in logical chunks with messages explaining *why*, especially the
  non-obvious constraints — that is where this project's knowledge lives.
