# 042 — Stable phone bottom bar (inner-scroll shell)

> Status: ready
> Owner: javascript-architect
> Depends on: `036-mobile-and-small-screens.md`,
> `038-mobile-layout-refinements.md`, `039-mobile-interactions-and-layout-fixes.md`,
> `016-report-live-updates.md`, `006-ui-refresh.md`.
> Revises: `036`/`038`/`039` phone shell scroll model (the phone tier stops
> scrolling the document; `.app-main` becomes the scroll container), `016`
> (report scroll preservation uses the active scroll container),
> `docs/style-guide.md`, `AGENTS.md`.
> Reported on: Android Firefox (dynamic URL/toolbar), phone tier
> (`≤ 575.98px`).

## Summary & motivation

On a real Android Firefox phone the fixed bottom tab bar (`#app-nav`) moves
with the browser's dynamic URL/toolbar:

- after a refresh the bar is not at the bottom of the visible screen;
- scrolling down makes it appear at the bottom;
- scrolling back up moves it away from the bottom again;
- scrolling up/down makes the bar vibrate/jump.

Cause: the document is the scroll container. The fixed bottom bar is anchored to
the layout viewport, whose height changes while the mobile browser animates its
URL/toolbar on root-document scroll. Desktop/emulator viewports have no dynamic
toolbar, so the bug does not reproduce there.

Fix: at the phone tier the app becomes a viewport-height frame
(`100dvh`) with the document locked; only `.app-main` scrolls. The browser
toolbar never reacts to content scrolling and the fixed bottom bar stays flush
at the bottom of the visible viewport. Desktop and narrow/compact tiers keep
document scrolling.

## Goals

- At `≤ 575.98px` (signed-in shell):
  - `html`/`body` do not scroll (`height: 100%; overflow: hidden`).
  - `.app-shell` is exactly the visible viewport height (`100vh` fallback,
    `100dvh`) and does not scroll.
  - `.app-main` is the single vertical scroll container
    (`overflow-y: auto`, `min-height: 0`, `overscroll-behavior-y: contain`),
    filling the space under the shell's horizontal padding and above the fixed
    bottom bar.
  - `#app-nav` stays `position: fixed; bottom: 0`; its rect is stable while
    `.app-main` scrolls (no movement, no vibration, no offset behind the
    toolbar).
  - The sticky `.app-topbar` sticks at the very top of `.app-main`/viewport.
  - The scroll content has bottom padding `calc(72px + env(safe-area-inset-bottom))`
    on `.app-main` so the last content clears the bottom bar and the safe area.
- Auth pages (`#/login`, `#/join`, suspected `#/setup` redirect) at `≤ 575.98px`
  still scroll: `.app-shell--auth` becomes its own viewport-height scroll
  container.
- Route changes reset the active scroll container to the top; same-view report
  live updates (`016`) keep their scroll offset, now on `.app-main` at phone
  width and on the document at wider widths.
- No behaviour change at `≥ 575.99px`: document scrolling, sidebar/rail, topbar,
  modals, toasts and reports are as in `036`/`038`/`039`.
- No change to DOM ids/routes/templates, data model, API, records, server,
  dependencies or build step.

## Non-goals

- No change to the auth hero/layout, login flow or auth card.
- No change to the bottom bar markup, labels, icons, active state, z-index
  (`1030`), height (`min-height: 48px` tabs, padding `0.25rem`) or
  `env(safe-area-inset-bottom)`.
- No change to `.app-topbar` content/sticky z-index (`1020`), modal stacking,
  dropdown/popup menus, row hold/long-press, or Import preview horizontal
  scrolling.
- No `viewport-fit=cover` / meta viewport change.
- No JS `visualViewport` listener or `transform`-based nav syncing (that is
  what would vibrate).
- No change to desktop/narrow/compact scroll models or to the desktop
  `reports-live-updates` behaviour.
- No change to the reports data/math or any API.

## User stories & flows

- As a phone user, when I open or refresh any signed-in page, the bottom tab
  bar is flush at the bottom of the visible viewport and does not move while I
  scroll the page up and down.
- As a phone user, I can scroll the page content to its end and the last card
  is fully visible above the bottom bar (plus the device safe area).
- As a phone user, after navigating to another route the new page starts at the
  top; changing a report filter/legend/series in place keeps my scroll
  position.
- As a phone user signing in, the login/join page scrolls normally and its
  footer links remain reachable.

**Flow — signed-in phone shell:**

1. Router renders the authenticated shell (`.app-shell` without
   `.app-shell--auth`).
2. CSS locks the document to the visible viewport height and makes `.app-main`
   the scrollport.
3. User drags inside `.app-main`: only `.app-main.scrollTop` changes; the
   bottom bar rect and `.app-topbar` sticky position do not; the browser
   toolbar stays static because the root document is not scrolled.
4. User taps a nav link / route changes: router resets `.app-main.scrollTop`
   to 0 after the new view mounts.
5. Report in-view filter change: `views/reports.js` captures `.app-main`'s
   scrollTop before a structural content swap and restores it if the swap
   changed it (same behavior as `016`, different scroller on phone).

## Domain model

None. No entities, records, payload versions, vault changes, migrations or
server persistence changes.

## API contract

None. No new or changed endpoint; no `api.*` change.

## CSV import

Unchanged (`001`/`010`/`037`/`041`). Import preview/header-candidate tables
stay `.table-responsive` horizontally scrollable inside the scrolling
`.app-main`.

## Tagging rule engine

Unchanged (`037`).

## Reporting

No math or figure changes. Only the scroll-preservation target changes on
phone:

- `views/reports.js` must read/write the active scroll container via the new
  helper (§UI spec): `.app-main.scrollTop` when the phone inner-scroll shell is
  active, otherwise the existing `window.scrollY` /
  `document.documentElement.scrollTop` / `document.body.scrollTop` and
  `window.scrollTo`.
- The existing desktop criteria (`016`, `reports-live-updates` scenario at
  `1280×800`) stay unchanged: same-structure filter/legend/series/range/pager
  updates neither scroll the page nor call `window.scrollTo(0, 0)`.
- At phone width the equivalent invariant is `.app-main.scrollTop` unchanged
  across report live updates and `window.scrollY` stays 0.

## UI spec

### CSS (`src/client/css/app.css`)

All changes live in the existing `@media (max-width: 575.98px)` block (after
the existing shell/topbar rules so they win). Replace the phone `.app-shell`
bottom-padding rule from `036` (the bottom clearance moves to `.app-main`).

Required rules (tokens unchanged, no inline styles):

```css
@media (max-width: 575.98px) {
  html,
  body {
    height: 100%;
    overflow: hidden;
    overscroll-behavior: none;
  }

  body {
    min-height: 0;
  }

  .app-shell {
    height: 100vh;
    height: 100dvh;
    min-height: 0;
    padding: 0 8px;
    gap: 8px;
    overflow: hidden;
  }

  .app-shell--auth {
    padding: 0;
    height: 100vh;
    height: 100dvh;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-y: contain;
  }

  .app-main {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-y: contain;
    padding: 0 0 calc(72px + env(safe-area-inset-bottom));
  }

  .app-topbar {
    margin: 0 -8px;
  }

  .app-shell--auth .auth-layout {
    min-height: 100vh;
    min-height: 100dvh;
  }
}
```

Notes:

- `.app-topbar` keeps its existing `position: sticky; top: 0; z-index: 1020;
  background-color: var(--buu-bg); padding: 8px 8px 6px;` from the `≤ 1000px`
  block; only the `-8px` top/bottom shell-padding compensation is replaced by
  `margin: 0 -8px` (left/right bleed to the shell edges), so it sticks flush at
  viewport top inside the `.app-main` scrollport.
- `.app-shell--auth` keeps `display: block` and hides nav/topbar from base CSS;
  it is the scroll container for auth pages instead of the document.
- `.app-sidebar-host` phone rules from `036`/`038` (`position: fixed; bottom:
  0; ...; padding-bottom: calc(0.25rem + env(safe-area-inset-bottom))`) stay
  **verbatim**; it is not inside the scrollport.
- Keep `#toast-container { bottom: calc(64px + env(safe-area-inset-bottom))
  !important; ... }` and modal rules unchanged.
- No changes inside the `≤ 1000px` or `≥ 576px` blocks.
- Do not change the `rail block` selector pair parsed by `tests/license.test.js`
  (keep the `@media (max-width: 575.98px)` override in the existing phone
  block, not a second block with that selector pair).

### Refinement — do not flex-shrink shell children

Reported after `042` shipped: on pages long enough to scroll (Overview,
Transactions) the topbar padding/height looks off compared with short pages
(Import, Tags, Rules, Redaction); adding a fixed `min-height: 57px` to the
topbar masks it. Hiding inner scrollbars was tried and did **not** fix it —
scrollbars must stay visible when needed (default browser behaviour, no
`scrollbar-width: none` / hidden scrollbar rules).

Real cause: `.app-main` is a flex column (`display: flex; flex-direction:
column`) with a fixed viewport height once it is the phone scroll container.
Its children default to `flex-shrink: 1`. On a scrolling page the overflowing
`#app` content cannot shrink below its min-content height, so the flex layout
shrinks `.app-topbar` down toward its `min-height: 44px` instead of keeping its
natural height (the padding/avatar row looks compressed). On a short page
there is free space and the topbar keeps its natural height.

Fix (natural height, no magic pixel value): stop flex shrinking of the
`.app-main` children inside the phone `@media` block:

```css
.app-main > * {
  flex-shrink: 0;
}
```

- `.app-main` remains a flex column and the scroll container; `#app` keeps its
  full content height and scrolls via `.app-main`.
- `.app-topbar` keeps its natural height (avatar button + `8px`/`6px` vertical
  padding) identical on scrolling and non-scrolling pages; do not add a
  hardcoded `57px` min-height.
- Do not hide scrollbars: remove the `scrollbar-width: none` and
  `::-webkit-scrollbar` rules; default scrollbars stay visible when the
  content overflows.
- Applies at the phone tier only; `≥ 576px` is unchanged (document scroll).

### JS — `src/client/js/util/scroll-container.js` (new)

Small AMD module owning "where does page scroll live":

```js
define(['./viewport'], function (viewport) {
  'use strict';
  // isPhone() (matchMedia) decides, not layout measurement.
  // getTop(): phone + .app-main present -> .app-main.scrollTop (number, 0
  //   fallback); otherwise existing window/document fallback chain.
  // setTop(y): phone + .app-main present -> element.scrollTop = y;
  //   otherwise window.scrollTo(0, y) when available.
  // reset(): setTop(0).
  return { getTop, setTop, reset };
});
```

- Use `viewport.isPhone()` (`util/viewport.js`) only; never `innerWidth` or
  layout reads.
- `getTop` on non-phone keeps the current `views/reports.js` fallback chain
  (`window.scrollY || window.pageYOffset ||
  document.documentElement.scrollTop || document.body.scrollTop || 0`).
- `setTop` must be a no-op-safe when `window.scrollTo` is missing or when
  `.app-main` is absent (auth route / early boot).

### JS — `src/client/js/router.js`

- Import `util/scroll-container`.
- In `renderView(mountEl, hash)` and `renderGlobalCard(...)`, after mounting the
  new view (after `current.mount(mountEl)` / assigning card markup), call
  `scrollContainer.reset()` so any route change (nav link, hash link, login
  redirect, import discard redirect) starts at the top of the active scroller.
- Do **not** reset in the same-view `current.update(hash)` branch (reports
  in-view filter/year/month/tag changes keep their scroll offset).
- No change to `stopWatcher`/`startWatcher` or DOM ids.

### JS — `src/client/js/views/reports.js`

- Replace the local `getScrollY()` implementation with
  `scrollContainer.getTop()` and the
  `if (scrollAfter !== scrollBefore && typeof window.scrollTo === 'function')
  window.scrollTo(0, scrollBefore)` restore with
  `scrollContainer.setTop(scrollBefore)` (still only when the offset actually
  changed, guarded by the existing `preserveScroll !== false` option).
- No other change to live-update logic.

### Bootstrap components / popups

- No component change. Dropdown popups remain `.app-row-menu-list`; they now
  scroll with their row inside `.app-main` and Popper keeps flipping/clamping
  against the viewport. Modals/backdrops stay `position: fixed`; full-screen
  phone modals remain viewport-sized and scroll inside `.modal-body`.
- `row-actions` hold/long-press and the hidden phone toggle are unchanged.

## Edge cases

- **Refresh at scroll 0 / deep link:** shell renders at `100dvh`, bottom bar at
  the visible bottom; no document scroll means no URL-bar animation.
- **`dvh` support:** `100vh` declared before `100dvh` as fallback; on mobile
  browsers with dynamic toolbars `dvh` tracks the visible viewport, on
  browsers without `dvh` the `100vh` fallback still gives a stable inner-scroll
  frame.
- **Orientation / breakpoint change:** crossing `575.98px` swaps scroll models;
  CSS handles it with no JS listener. Report `update()` scroll preservation
  reads the current `isPhone()` at call time.
- **Android/iOS soft keyboard:** `dvh`/viewport resize shrinks the frame;
  `.app-main` remains scrollable above the keyboard; bottom bar remains fixed
  at the frame bottom. No JS visualViewport handling.
- **Pull-to-refresh / overscroll:** `.app-main` and `.app-shell--auth` use
  `overscroll-behavior-y: contain` so scroll chaining does not bounce the root
  document; browser refresh gesture on the root remains browser-owned.
- **Auth pages:** the document is locked at phone width too; `.app-shell--auth`
  scrolls its stacked auth panel; footer links remain reachable; the hero is
  already hidden on phones.
- **Modals open:** body is already `overflow: hidden`; full-screen modal body
  scrolls internally; `.app-main` behind the backdrop does not scroll under the
  modal's scroll lock.
- **Import preview:** stays `.table-responsive` horizontal scroll inside
  `.app-main`; never makes the page horizontally scroll.
- **Browser tests at width 390:** report scroll-preservation must assert
  `.app-main.scrollTop`, not `window.scrollY`; desktop tests at default 1024
  keep `window.scrollY`.
- **Happy-dom layout:** happy-dom has no layout/scroll geometry; the JS
  behavior (`scrollTop` assignability, route reset, report restore, CSS static
  assertions) is `[browser]`, real geometry is `[e2e]`.

## Acceptance criteria

### CSS & JS

- [ ] `[browser]` Given `src/client/css/app.css`, the `@media (max-width: 575.98px)`
      block contains rules locking `html, body` (`height: 100%; overflow:
      hidden`), `.app-shell` (`height: 100dvh` after a `100vh` fallback,
      `min-height: 0`, `overflow: hidden`, horizontal `8px` padding, no
      `72px` shell bottom padding), `.app-main` (`overflow-y: auto`,
      `min-height: 0`, bottom padding `calc(72px + env(safe-area-inset-bottom))`),
      `.app-topbar { margin: 0 -8px }`, `.app-main > * { flex-shrink: 0 }`,
      `.app-shell--auth` viewport-height + `overflow-y: auto`, and the phone
      `.app-sidebar-host` fixed-bottom rule is unchanged; no matching rules
      exist outside the phone media query; no phone `scrollbar-width: none` /
      hidden-scrollbar rules exist in `app.css`.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on a scrolling page
      (`#/transactions`) and a non-scrolling page (`#/rules`):
      `getComputedStyle(document.querySelector('#app-topbar')).flexShrink ===
      '0'`; the `#app-topbar` height and computed top/bottom padding are equal
      on both pages (within 1px) and the topbar's avatar button is not
      clipped; the topbar left edge is within 1px of 0 and right edge within
      1px of `window.innerWidth` on both; scrolling `.app-main` still works on
      the long page (`scrollHeight > clientHeight`, `scrollTop > 0` after
      scrolling) and no page-level horizontal overflow; scrollbar hiding is
      not asserted (default scrollbar behaviour).
- [ ] `[browser]` Given `util/scroll-container` at width 390 with `.app-main`,
      `getTop()`/`setTop(420)`/`reset()` read and write
      `.app-main.scrollTop` and never call `window.scrollTo`; at width 1024
      they use the window/document fallback (`window.scrollTo` called with
      `(0, y)`), and `setTop`/`getTop` do not throw when `.app-main` is absent.
- [ ] `[browser]` Given a phone env (`width: 390`) on a signed-in route with
      `.app-main.scrollTop = 300`, when navigating to another route (hash
      change mounting a different view), then `.app-main.scrollTop` is `0`
      after the new view mounts; the auth shell (`#/login`) does not attempt to
      reset a missing scroller and renders normally.
- [ ] `[browser]` Given a phone env on `#/reports/2026` with
      `.app-main.scrollTop = 420`, when a same-structure filter/legend/series
      change triggers an in-place update (and a structural swap with
      `preserveScroll !== false`), then `.app-main.scrollTop` stays `420` and
      `window.scrollTo` is not called; at width 1024 the existing
      `window.scrollY` preservation test still passes.
- [ ] `[browser]` Given a phone env, when the route hash changes within the
      same view (`views/reports.js#update(hash)`), then the router does not
      call `scrollContainer.reset()` and the scroll offset is preserved by
      `reports.js`.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844:
      - on a signed-in long page, `document.documentElement.scrollHeight <=
        window.innerHeight + 1` (document not scrollable) and
        `getComputedStyle(document.body).overflowY === 'hidden'`;
      - `.app-main` has computed `overflow-y: auto` and
        `scrollHeight > clientHeight`;
      - `#app-nav` `getBoundingClientRect().bottom` is within 1px of
        `window.innerHeight` (flush at the bottom), spans the viewport width,
        and is fully visible;
      - after setting `.app-main.scrollTop` to 50% of its max scroll and
        waiting, the `#app-nav` rect is unchanged (same top/bottom within 1px),
        `#app-topbar` top is within 1px of 0, `.app-main.scrollTop > 0`, and
        `window.scrollY === 0`;
      - scrolling `.app-main` to its max shows the last content element with
        its bottom at or above `#app-nav` top (bottom padding clears the bar).
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: after a hard reload
      (and after a route change via a bottom-bar link) `.app-main.scrollTop`
      is `0`, the bottom bar is flush at `window.innerHeight`, and no
      pageerror/console errors occur; navigating to `#/reports/2026`, scrolling
      `.app-main` down, and changing a report filter keeps `.app-main.scrollTop`
      unchanged (±1px) and `window.scrollY === 0`.
- [ ] `[e2e]` Given scenario `mobile-layout` at a short phone viewport
      (e.g. 320×480) on `#/login`, `.app-shell--auth` has computed
      `overflow-y: auto`, and scrolling it to the bottom reveals
      `#auth-footer-links` inside the viewport with no document scroll
      (`window.scrollY === 0`).
- [ ] `[e2e]` Given scenario `mobile-layout` at 1280×800 (non-phone): the
      document still scrolls (body overflow not hidden), `.app-main` does not
      become a scroll container, and existing desktop layout/scroll behavior
      is unchanged (existing `reports-live-updates` scenario still passes
      unchanged).
- [ ] `[browser-manual]` Real Android Firefox phone, on the reported device:
      refresh a signed-in page and confirm the bottom tab bar is immediately
      flush at the bottom; scroll content up/down and confirm the bar neither
      jumps, hides behind the toolbar nor vibrates; open a keyboard input and
      confirm the layout remains usable; verify 320px-wide and landscape phone
      still show the bar at the bottom and content reachable above it.

## Task breakdown

1. **Frontend CSS:** update the phone block in `src/client/css/app.css` per
   §UI spec (document lock, `100dvh` `.app-shell`, `.app-main` scroll
   container with bottom clearance, topbar margin override, auth shell scroll,
   `auth-layout` dvh min-height); keep the fixed-bottom nav rule and license
   selector pair untouched.
2. **Frontend JS — helper:** add `src/client/js/util/scroll-container.js`
   (`getTop`, `setTop`, `reset`) using `util/viewport#isPhone()` and the
   existing window/document fallback chain.
3. **Frontend JS — router:** import the helper and call `reset()` after
   mounting in `renderView` and `renderGlobalCard`; leave the same-view
   `update(hash)` branch unchanged.
4. **Frontend JS — reports:** use `scroll-container` in `views/reports.js` for
   the scroll capture/restore in `structuralReplace`; remove the local
   `getScrollY` window-only helper.
5. **Refinement (no flex shrink):** remove the phone hidden-scrollbar rules
   (restore default scrollbars), add `.app-main > * { flex-shrink: 0 }` in the
   phone `@media` block, and cover the scroll/non-scroll topbar height/padding
   parity in the `mobile-layout` e2e scenario and static CSS checks.
6. **Browser tests:** add/extend `tests/browser/mobile.ui.test.js` for the
   `[browser]` criteria (CSS static assertions for the phone shell block,
   scroll-container phone vs desktop behavior, router scroll reset on route
   change vs same-view `update`, phone report scroll preservation).
7. **E2E tests:** extend scenario `mobile-layout` in
   `tests/e2e/scenarios/mobile-layout.e2e.js` with the phone inner-scroll
   assertions (root locked, `.app-main` scrollable, nav rect stable while
   scrolling, topbar sticky, bottom clearance, reload/route reset, phone report
   filter scroll preservation, short auth viewport, non-phone document scroll).
   Run `bun run e2e -- --only=mobile-layout` and `bun run e2e -- --only=reports-live-updates`.
8. **Docs:** amend the header/notes of `036`, `038`, `039` to reference `042`
   (phone shell scroll model revised there), update the phone-shell bullet in
   `docs/style-guide.md` and `AGENTS.md` §Mobile & small screens, and add a
   task note that no API/record/version/dependency change occurred.
9. **Verification:** run `bun test` (including `tests/browser/mobile.ui.test.js`
   and `reports.ui.test.js`), `bun run e2e -- --only=mobile-layout`, and
   `bun run e2e -- --only=reports-live-updates`; report the manual phone
   checklist for the user on the real Android Firefox device.

## Open questions

- None. Confirmed with the user: Android Firefox phone; chosen approach is the
  phone-tier inner-scroll shell (`≤ 575.98px`), leaving desktop and
  narrow/compact tiers on document scrolling.
