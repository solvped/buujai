# 042 — Stable phone bottom bar (inner-scroll shell)

> Status: implemented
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
    (`overflow-y: auto; overflow-x: hidden`, `min-height: 0`,
    `overscroll-behavior-y: contain`), spanning the full viewport width so its
    scrollbar sits at the right screen edge, with the `8px` content gutters as
    its own horizontal padding and the `72px` bottom clearance as its bottom
    padding. No horizontal panning is possible (no scrollable overflow).
  - `#app-nav` stays `position: fixed; bottom: 0`; its rect is stable while
    `.app-main` scrolls (no movement, no vibration, no offset behind the
    toolbar). Its tab row sits at the bottom of the bar: phone rules do **not**
    add `env(safe-area-inset-bottom)` padding (Firefox Android double-counts
    the system nav bar there, floating the icons above the screen bottom).
  - The sticky `.app-topbar` sticks at the very top of `.app-main`/viewport and
    spans the scrollport width.
  - The scroll content has `72px` bottom padding on `.app-main` so the last
    content clears the bottom bar.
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
  (`1030`) or height (`min-height: 48px` tabs, padding `0.25rem`); see
  Refinement 2 for removing the phone `env(safe-area-inset-bottom)` paddings.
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
    padding: 0;
    gap: 0;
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
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-y: contain;
    padding: 0 8px 72px;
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
  block; its `margin: 0 -8px` cancels `.app-main`'s `8px` horizontal padding
  exactly, so it spans the full scrollport width with no horizontal overflow;
  it sticks flush at viewport top inside the `.app-main` scrollport.
- `.app-shell--auth` keeps `display: block` and hides nav/topbar from base CSS;
  it is the scroll container for auth pages instead of the document.
- `.app-sidebar-host` phone rules from `036`/`038` (`position: fixed; bottom:
  0; left: 0; right: 0; width: 100%; ...`) stay, except the phone padding is
  `0.25rem` (no `env(safe-area-inset-bottom)`); it is not inside the
  scrollport. See Refinement 2.
- `#toast-container` phone bottom offset is `64px !important` (no
  `env(safe-area-inset-bottom)`); `.modal-fullscreen-sm-down .modal-footer`
  padding is `0.75rem 1rem 1rem` (no env). See Refinement 2.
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

### Refinement 2 — phone gutters, scrollbar edge and safe-area

Reported on a real Android Firefox phone after the flex-shrink fix:

1. **You can pan horizontally even though nothing is wider than the screen.**
   Cause: `.app-shell` still had `8px` horizontal padding while `.app-main`
   (a scroll container because of `overflow-y: auto`, which computes
   `overflow-x: auto`) held `.app-topbar` with `margin: 0 -8px`. That negative
   margin made the topbar wider than the scrollport by `8px` on each side, so
   `.app-main` became horizontally scrollable and the page could shift left
   (clipping the page title).
2. **The vertical scrollbar sits inset from the right screen edge.** Cause:
   the scrollbar belongs to `.app-main`, which ended `8px` before the screen
   edge because of the shell padding above.
3. **The bottom nav tab icons float above the bottom with a large empty strip
   below them** (and content bottom clearance/toasts are too high). Cause:
   `env(safe-area-inset-bottom)` in the phone rules resolves to the Android
   system navigation-bar height in Firefox Android, even though the viewport
   meta has no `viewport-fit=cover` and the viewport already excludes the
   system bar — so the padding is counted twice (once by the browser
   viewport, once by `padding-bottom`). With no `viewport-fit=cover`, iOS
   Safari reports `env(safe-area-inset-bottom)` as `0`, so removing it does not
   regress iOS.

Fix (phone tier only):

- Move the `8px` horizontal gutters from `.app-shell` to `.app-main` padding
  and make `.app-shell` padding `0` (and `gap: 0`). `.app-main` now spans the
  full viewport width, its vertical scrollbar sits at the right screen edge,
  and `.app-topbar { margin: 0 -8px; padding: 8px 8px 6px; }` spans exactly the
  `clientWidth` scrollport (no horizontal overflow, no panning).
- Add `overflow-x: hidden` to `.app-main` as a guard: only inner
  `.table-responsive` wrappers may scroll horizontally.
- Remove `env(safe-area-inset-bottom)` from the phone rules:
  - `.app-sidebar-host` padding `0.25rem` (was `0.25rem 0.25rem calc(0.25rem
    + env(safe-area-inset-bottom))`), so the tab row sits at the bar's bottom
    edge and the bar height is the normal tab height + `0.25rem` padding.
  - `.app-main` bottom padding `72px` (was `calc(72px + env(...))`).
  - `#toast-container` bottom `64px !important` (was `calc(64px + env(...))`).
  - `.modal-fullscreen-sm-down .modal-footer` padding `0.75rem 1rem 1rem`
    (was `calc(1rem + env(...))`).
- Keep default visible scrollbars (no `scrollbar-width: none` / hidden
  scrollbar rules).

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
      `min-height: 0`, `overflow: hidden`, `padding: 0`, no `72px` shell bottom
      padding), `.app-main` (`overflow-y: auto`, `overflow-x: hidden`,
      `min-height: 0`, `padding: 0 8px 72px`, `overscroll-behavior-y:
      contain`), `.app-topbar { margin: 0 -8px }`, `.app-main > * {
      flex-shrink: 0 }`, `.app-shell--auth` viewport-height + `overflow-y:
      auto`, and the phone `.app-sidebar-host` fixed-bottom rule uses padding
      `0.25rem` (no `env(safe-area-inset-bottom)`); the phone
      `#toast-container` bottom offset is `64px` and the phone modal footer
      padding is `0.75rem 1rem 1rem` (no env); no phone rule in `app.css`
      uses `safe-area-inset-bottom`, `scrollbar-width: none` or hidden
      `::-webkit-scrollbar`; no matching rules exist outside the phone media
      query.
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
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/transactions`
      (scrolling) and `#/import` (short): `.app-main` has
      `overflow-x: hidden`, `scrollWidth <= clientWidth + 1` (no horizontal
      panning: setting `scrollLeft = 50` leaves `scrollLeft === 0`), its
      `getBoundingClientRect().left` is 0 and `right` is within 1px of
      `window.innerWidth` (pad moved to `.app-main`, scrollbar at the screen
      edge); `#app-nav` computed `padding-bottom` is `4px` (no extra
      safe-area padding, `parseFloat <= 5`), the bar's `bottom` equals
      `window.innerHeight` and each `.app-nav-link` vertical center is within
      the bar (icons not floating above a large empty strip); the last
      `.app-nav-link` bottom is within the bar's bottom edge.

- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/transactions`
      and `#/import`: default scrollbar behaviour is preserved (no assertion
      of hidden scrollbars); `.app-main` `clientWidth <= offsetWidth` and no
      horizontal pan; the bottom nav bar is flush at `window.innerHeight` on
      both the short and scrolling page.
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
6. **Refinement 2 (gutters, scrollbar edge, safe-area):** in the phone block
   set `.app-shell { padding: 0; gap: 0 }`, `.app-main { overflow-x: hidden;
   padding: 0 8px 72px }`, remove `env(safe-area-inset-bottom)` from phone
   `.app-sidebar-host` padding, `#toast-container` bottom and modal footer
   padding; update static CSS and e2e tests for no horizontal panning,
   `.app-main` spanning the viewport, and tab icons at the bar bottom.
7. **Browser tests:** add/extend `tests/browser/mobile.ui.test.js` for the
   `[browser]` criteria (CSS static assertions for the phone shell block,
   scroll-container phone vs desktop behavior, router scroll reset on route
   change vs same-view `update`, phone report scroll preservation).
8. **E2E tests:** extend scenario `mobile-layout` in
   `tests/e2e/scenarios/mobile-layout.e2e.js` with the phone inner-scroll
   assertions (root locked, `.app-main` scrollable, nav rect stable while
   scrolling, topbar sticky, bottom clearance, reload/route reset, phone report
   filter scroll preservation, short auth viewport, non-phone document scroll).
   Run `bun run e2e -- --only=mobile-layout` and `bun run e2e -- --only=reports-live-updates`.
9. **Docs:** amend the header/notes of `036`, `038`, `039` to reference `042`
   (phone shell scroll model revised there), update the phone-shell bullet in
   `docs/style-guide.md` and `AGENTS.md` §Mobile & small screens, and add a
   task note that no API/record/version/dependency change occurred.
10. **Verification:** run `bun test` (including `tests/browser/mobile.ui.test.js`
    and `reports.ui.test.js`), `bun run e2e -- --only=mobile-layout`, and
    `bun run e2e -- --only=reports-live-updates`; report the manual phone
    checklist for the user on the real Android Firefox device.

## Open questions

- None. Confirmed with the user: Android Firefox phone; chosen approach is the
  phone-tier inner-scroll shell (`≤ 575.98px`), leaving desktop and
  narrow/compact tiers on document scrolling.
