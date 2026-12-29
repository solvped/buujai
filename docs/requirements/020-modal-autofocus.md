# 020 — Modal autofocus

> Status: implemented
> Owner: javascript-architect
> Revised: `020.1` (user feedback) — only typeable/choice form fields
> (text/select/textarea) auto-focus; checkbox/radio-only modals such as the
> transaction tags editor and the recovery kit modal keep their existing focus
> behavior (no-op).
> Depends on: `006-ui-refresh.md`, `010-zero-knowledge-encryption.md`,
> `011-account-sessions-and-auth-refinements.md`, `017-account-settings-theme-and-session-security.md`,
> `018-ux-refinements.md`, `AGENTS.md`, `docs/style-guide.md`
> Related: `002` (tag/rule forms), `005` (transaction edit modal), `009`
> (redaction rule form), `010`/`011` (recovery kit modal), `017` (delete
> data/account modals).
> Superseded in part by: `037-import-only-tagging-and-bulk-tags.md` — the
> reapply dialog is removed; the new `#bulk-tags-modal` is checkbox-only
> (no-op, like the transaction tags editor).
> Amended by: `039-mobile-interactions-and-layout-fixes.md` — an explicitly
> `[data-autofocus]` `<button>` inside `.modal-footer` is usable as a focus
> target (the Session details modal Close button); other `.modal-footer`
> elements (e.g. a footer input) remain unusable.

## Summary & motivation

Opening the tag modal (or any other form modal) leaves keyboard focus on the
modal container / close button instead of the field the user is about to type
in, so the user has to click or tab into the first input before typing. Every
modal that contains an editable field should focus its primary field
automatically when it opens.

The app constructs Bootstrap modals ad hoc in several views/components
(`new bootstrap.Modal(el)` + `modal.show()`), so the fix is one small shared
helper plus switching every modal open site to it. A new `[data-autofocus]`
attribute lets a template explicitly mark the intended field; otherwise the
first usable field is chosen deterministically.

No server/API/schema changes, no new runtime dependency, no visual redesign.

## Goals

- Add `src/client/js/components/modal-focus.js` with a pure target finder and a
  `show(modal, modalEl)` helper that focuses the modal's primary field when the
  modal opens (synchronously after `modal.show()` and again on the one-time
  `shown.bs.modal` event so real Bootstrap transitions cannot steal focus).
- Focus policy when a modal opens:
  1. the first usable `[data-autofocus]` element inside the modal;
  2. otherwise the first usable text-entry, select, or textarea field in DOM
     order (see §Field selection);
  3. otherwise do nothing — checkbox/radio-only modals (transaction tags
     editor, recovery kit) keep their existing focus behavior;
     `#idle-warning-modal` keeps its explicit `#idle-stay-button` focus.
- Every typeable/choice-field modal in the app focuses the documented target:
  New/Edit tag → `#tag-name`; New/Edit rule → `#rule-tag`;
  New/Edit redaction rule → `#redaction-match`; Edit transaction →
  `#edit-occurred-on` (date panel stays closed); tag merge → `#merge-target`;
  Delete data → `#delete-data-password`; Delete account →
  `#delete-account-password`.
- Route every `new bootstrap.Modal(...)` + `modal.show()` call site through
  `modalFocus.show(modal, modalEl)` (except `components/idle.js`, which has no
  input field and intentionally focuses `#idle-stay-button`).
- Add unit/browser tests and a real-browser `[e2e]` scenario, and document the
  convention in `AGENTS.md` and `docs/style-guide.md`.
- Preserve all existing DOM ids, classes, modal lifecycles and behaviors.

## Non-goals

- **Non-modal forms/pages** (`#/login`, `#/setup`, `#/import` step forms,
  Settings inline cards). This spec covers modals only.
- **Custom focus traps, focus restoration on close, or tab-order changes.**
  Bootstrap's existing modal focus trap and the views' existing close behavior
  stay as-is.
- **Choosing/selecting text in the field** (no `.select()`), caret placement,
  or scroll-into-view changes.
- **Validation-error focus movement** (e.g. focusing an invalid field on Save).
  Fields are focused only when the modal opens.
- **Late/asynchronously rendered fields** (none exist today). A future modal
  that renders fields after `show()` may call `modalFocus.focus(modalEl)`
  directly.
- **Redesigning modals, adding `autofocus` HTML attributes, or changing
  Bootstrap's own focus configuration.**
- **New dependencies, CSS framework changes, or visual changes.** No CSS is
  required for this feature.

## User stories & flows

- As a user, when I click "New tag" I can immediately type the tag name without
  clicking into the Name field first.
- As a user editing a tag, rule, redaction rule, transaction, or account
  deletion confirmation, focus lands on the primary field as soon as the modal
  opens, and I can type/tab from there.
- As a keyboard user, opening a field-less confirmation modal does not change
  its existing focus behavior; the idle warning keeps focusing **Stay signed
  in**.

### Flow — shared modal open helper

1. A view/component renders the modal markup into its modal container, creates
   `var modal = new bootstrap.Modal(modalEl)`, wires its events, then calls
   `modalFocus.show(modal, modalEl)` instead of `modal.show()`.
2. `modalFocus.show`:
   - registers a one-time `shown.bs.modal` listener on `modalEl` that calls
     `focus(modalEl)` and removes itself;
   - calls `modal.show()`;
   - immediately calls `focus(modalEl)` (this is what happy-dom tests observe
     because the Bootstrap test double does not fire `shown.bs.modal`, and it
     also covers browsers where the modal is already visible);
   - returns `modal`.
3. `focus(modalEl)` resolves the target with `findTarget(modalEl)` (steps 1–4
   in §Goals) and calls `target.focus({ preventScroll: true })` when supported,
   falling back to `target.focus()`; if there is no target or `focus()` throws,
   it is a silent no-op. It returns the focused element or `null`.

### Flow — tag modal

1. `#/tags` → **New tag** (or **Edit**): modal opens and focus is on
   `#tag-name`; the caret is ready for typing and existing Enter-to-save
   (`018`) works without touching the field first.
2. Colour picker `#tag-color` is not focused; `#tag-save` is not focused.

### Flow — rule / redaction rule modal

1. **New rule** / **Edit rule** opens with focus on `#rule-tag`. The debounced
   local simulate preview still renders in `#rule-simulate` without moving
   focus.
2. **New redaction rule** / **Edit redaction rule** opens with focus on
   `#redaction-match` (the first field). The hidden `.d-none` flags/case groups
   are never chosen.

### Flow — transaction edit & tags editor

1. Edit transaction opens with focus on `#edit-occurred-on` (the text input).
   Focus alone must **not** open `#edit-occurred-on-panel` — the custom date
   picker opens on `click` only (`018`). The panel stays `hidden` until clicked.
2. Transaction tags editor has only checkboxes (no field a user can type in,
   `020.1`), so it is a **no-op**: opening it does not focus any checkbox and
   leaves focus where existing code/Bootstrap placed it. Its tagging behavior
   is unchanged.

### Flow — other field modals

1. Tag merge opens with focus on `#merge-target`.
2. Delete data opens with focus on `#delete-data-password` (a text-entry field
   is preferred over the category checkboxes earlier in the DOM; the password
   is the required confirmation input).
3. Delete account opens with focus on `#delete-account-password`.
4. Recovery kit modal has only a checkbox (`#recovery-kit-remember`) and no
   field a user can type in (`020.1`), so it is a **no-op**: it does not focus
   the checkbox. Its static/non-dismissable behavior, explicit `#recovery-kit-download`
   flow and download-before-Continue rule are unchanged.
5. Modals without typeable/choice fields (transaction tags editor, recovery
   kit, tag/rule/redaction/transaction delete, forget/session modals, scrub
   preview, reapply dialog, vault reset, import discard confirm) are a no-op:
   `modalFocus.show` leaves focus where the existing code/Bootstrap placed it.

## Domain model

No data model changes. UI-only constants in
`src/client/js/components/modal-focus.js`:

| Constant | Value |
| -------- | ----- |
| `AUTOFOCUS_ATTRIBUTE` | `'data-autofocus'` |
| `TEXT_FIELD_SELECTOR` | `'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="color"]):not([type="file"]):not([type="range"]):not([type="checkbox"]):not([type="radio"]), select, textarea'` |

`CHECK_FIELD_SELECTOR` and the checkbox/radio fallback are **removed**
(`020.1`): only fields a user can type in or choose from (text-entry inputs,
`select`, `textarea`) are auto-focused.

### Field selection

`findTarget(modalEl)` evaluates candidates inside `modalEl` (never outside it):

1. **Explicit:** the first element matching `[data-autofocus]` that is usable.
   If the first `[data-autofocus]` is unusable (hidden/disabled), continue to
   the next one; if none are usable, fall through to step 2.
2. **Primary field:** the first element matching `TEXT_FIELD_SELECTOR` in DOM
   order that is usable.
3. Otherwise `null` — do not fall back to checkboxes, radios or buttons.

An element is **usable** when all are true:

- it is not disabled (`disabled === true` or `hasAttribute('disabled')`);
- it is not hidden by itself or an ancestor **within** `modalEl`: no `hidden`
  attribute, no `.d-none` class, no inline `style.display === 'none'` on any
  ancestor up to (but excluding) `modalEl`. The modal root's own attributes are
  ignored (e.g. `#recovery-kit-modal` keeps template `aria-hidden="true"` until
  Bootstrap shows it; `aria-hidden` alone is **not** a usability rejection);
- it is not inside a `.modal-footer` — except an explicitly `[data-autofocus]`
  `<button>` (amended by `039` for the Session details Close button; other
  footer elements stay unusable);
- `type="hidden"` inputs are excluded by `TEXT_FIELD_SELECTOR`.

`focus(modalEl)` must not throw when `modalEl`/`document` is absent or when
`focus()` fails (e.g. detached element). It returns the target (or `null`).

## API contract

No changes. No new `api.*` methods, REST endpoints, server routes, encrypted
record kinds or storage keys.

## UI spec

### Templates

No required template edits. `[data-autofocus]` is available as an optional
explicit hook; adding it is recommended only on the tag form's `#tag-name`
(`templates/tag-form.hbs`) to document intent. Existing ids/classes/hooks are
unchanged:

| Template | Focus target (on open) | Mechanism |
| -------- | ---------------------- | --------- |
| `tag-form.hbs` | `#tag-name` | explicit/first text field |
| `rule-form.hbs` | `#rule-tag` | first select |
| `redaction-rule-form.hbs` | `#redaction-match` | first select |
| `transaction-edit-modal.hbs` | `#edit-occurred-on` | first text field; date panel stays hidden |
| `transaction-tags-editor.hbs` | none (`020.1`) | only checkboxes → no-op |
| `tag-merge-modal.hbs` | `#merge-target` | first select |
| `delete-data-modal.hbs` | `#delete-data-password` | first text field (checkboxes skipped) |
| `delete-account-modal.hbs` | `#delete-account-password` | first text field |
| `recovery-kit-modal.hbs` | none (`020.1`) | only checkbox → no-op |
| delete/forget/revoke/session/scrub/reapply/vault-reset/discard modals | none | no typeable field → no-op |

### RequireJS modules

| Module | Responsibility |
| ------ | -------------- |
| `js/components/modal-focus.js` (new) | `AUTOFOCUS_ATTRIBUTE`, `TEXT_FIELD_SELECTOR`, `isUsable(element, modalEl)`, `findTarget(modalEl)`, `focus(modalEl)`, `show(modal, modalEl)` (one-time `shown.bs.modal` listener + immediate focus after `modal.show()`). No checkbox/radio fallback. No DOM construction, no dependencies beyond standard DOM APIs. |
| `js/views/tags.js` | `showModal` calls `modalFocus.show(modal, modalEl)` after wiring. |
| `js/components/rule-editor.js` | `open` uses `modalFocus.show(modal, modalEl)`. |
| `js/views/privacy.js` | `showModal` uses `modalFocus.show(modal, modalEl)`. |
| `js/components/transaction-actions.js` | `openEditModal` (and `openDeleteModal`) use `modalFocus.show(modal, modalEl)`; date picker still attaches before show and focus does not open its panel. |
| `js/components/tag-chips.js` | `openEditor` uses `modalFocus.show(modal, modalEl)`. |
| `js/views/settings.js` | `showModal` uses `modalFocus.show(modal, modalEl)` (delete data/account focus; other settings modals no-op). |
| `js/views/auth.js` | Recovery-kit modal uses `modalFocus.show(modal, modalEl)` (reset modal may switch too; no field, no-op). |
| `js/views/rules.js`, `js/components/reapply-dialog.js` | Switch `modal.show()` to `modalFocus.show(modal, modalEl)` for consistency; no field → no-op. |
| `js/views/transactions.js`, `js/views/import.js`, `js/router.js` | Switch field-less modals' `modal.show()` to `modalFocus.show(modal, modalEl)` for consistency; no-op. |
| `js/components/idle.js` | **Unchanged** — idle warning modal has no input fields and keeps its explicit `#idle-stay-button` focus. |

`modalFocus.show()` must not change existing close/hide/destroy listeners or
modal stacking (one modal at a time remains `006`/`011` behavior).

### Events

No new user-facing events. Existing input/click/keydown handlers stay; newly
focused fields behave normally (typing, Tab, Enter-to-save in `#tag-name`).

### Accessibility

- Focus moves into the modal's primary field, matching the modal's purpose;
  Tab continues through the modal's focusable elements inside Bootstrap's
  focus trap; Escape still closes dismissable modals as before.
- No visible focus ring change (existing `:focus-visible` tokens apply).
- Focus uses `preventScroll: true` when available so opening a modal does not
  scroll the page; fallback is plain `.focus()`.

## Edge cases

- **Bootstrap stub in happy-dom** does not emit `shown.bs.modal`: the immediate
  `focus()` call after `modal.show()` must set `document.activeElement`, so
  `[browser]` tests can assert `env.document.activeElement === modalEl.querySelector(...)`.
  A unit test may also dispatch `shown.bs.modal` on a fake modal to verify the
  one-time listener re-focuses and removes itself.
- **Real Browser (Bootstrap 5 transitions):** Bootstrap may focus the modal
  container while showing; the `shown.bs.modal` one-time listener re-focuses
  the target field after the transition completes. Verified by `[e2e]`
  scenario `modal-autofocus`.
- **Recovery-kit root `aria-hidden="true"`:** the template root has it before
  Bootstrap removes it; `isUsable` ignores attributes on `modalEl` itself.
  The modal has only a checkbox, so `findTarget` returns `null` and it is a
  no-op (`020.1`); the root must still never cause candidates to be wrongly
  rejected (e.g. if a typeable field is added later).
- **Hidden controls:** date picker panel selects live inside
  `#edit-occurred-on-panel[hidden]`; redaction flags/case groups use `.d-none`.
  Hidden elements are skipped, so the picker never picks a panel select and
  never focuses a hidden regex flag input.
- **Checkbox-only / radio-only modals (`020.1`):** transaction tags editor
  (only `input[data-tag-id]` checkboxes) and recovery kit modal (only
  `#recovery-kit-remember`) have no field a user can type in; `findTarget`
  returns `null`, no checkbox is focused, and no error occurs. Disabled
  rule-source checkboxes are irrelevant because checkboxes are never chosen.
- **No typeable/choice fields:** transaction tags editor, recovery kit, and
  destructive confirmation modals (tag/rule/redaction/transaction delete,
  forget/session, scrub preview, reapply, vault reset, import discard) do
  nothing; existing behavior and tests stay green.
- **Tag modal Enter-to-save (`018`):** autofocus on `#tag-name` must not cause
  a stray submit on open; Enter still saves only when pressed by the user.
- **Date picker (`018`):** focusing `#edit-occurred-on` on modal open must not
  open `#edit-occurred-on-panel`; only click/toggle opens it.
- **Edit modals with prefilled values:** focus only (no text selection); user
  typing appends/edits at the caret as normal.
- **Reopening the same modal type** (e.g. closing New tag and opening Edit tag)
  focuses the field again each time; no stale listeners accumulate (`shown`
  listener is removed on first fire and each modal element is recreated).
- **Detached/unusual element:** `focus()` is wrapped in try/catch; missing
  `modal`/`modalEl`/`document` makes `show`/`focus` a safe no-op/fallback to
  `modal.show()` if `modal` exists.
- **No scroll/visual regression:** no CSS changes; modal layout, dark theme and
  focus rings are unaffected.

## Acceptance criteria

Tag every criterion with its verification tier. New suites:
`tests/modalFocus.test.js` (unit) and
`tests/browser/modal-focus.ui.test.js` (happy-dom); new e2e scenario
`modal-autofocus` in `tests/e2e/scenarios/modal-autofocus.e2e.js`.

### Unit — helper logic

- [ ] `[unit]` Given an AMD-loaded `components/modal-focus`, when
      `findTarget(modalEl)` is called on markup with a `[data-autofocus]`
      element, a text input, and a checkbox, then it returns the
      `[data-autofocus]` element.
- [ ] `[unit]` Given no `[data-autofocus]` and a modal containing a checkbox
      followed by a text input and a `.d-none` input, then `findTarget` returns
      the usable text input (hidden field skipped), and for a modal containing
      only a checkbox and select, returns the select.
- [ ] `[unit]` Given only checkboxes (first disabled, second enabled), radio
      inputs, or a checkbox with `[data-autofocus]` absent, then `findTarget`
      returns `null` (`020.1` — no checkbox/radio fallback); given only a
      `type="hidden"` input/only buttons/disabled text input, then `findTarget`
      returns `null`; `CHECK_FIELD_SELECTOR` is not exported.
- [ ] `[unit]` Given an element inside a `[hidden]` panel or `.d-none` wrapper
      inside the modal, then it is skipped; the modal root's own
      `aria-hidden="true"` does not cause its descendants to be skipped.
- [ ] `[unit]` Given `show(modal, modalEl)` with a fake modal whose `show()`
      sets a flag and a fake modalEl that supports
      `addEventListener`/`removeEventListener`/`dispatchEvent`: then it calls
      `modal.show()`, focuses the target immediately, dispatches
      `shown.bs.modal`, focuses again, and the listener removes itself after
      the first dispatch.
- [ ] `[unit]` Given `focus()` on a modal with no usable fields or when target
      `focus()` throws, then it returns `null`/does not throw.

### Browser — every modal open site

- [ ] `[browser]` Given `#/tags`, clicking `#new-tag` opens the tag form modal
      with `env.document.activeElement === modal.querySelector('#tag-name')`
      (not `.btn-close`), and the modal closes/saves normally.
- [ ] `[browser]` Given `#/tags`, clicking `[data-action="edit"]` on a tag row
      opens the edit modal with `#tag-name` focused and its existing value
      preserved; immediately pressing Enter saves the unchanged tag (no error /
      modal closes) as per `018`.
- [ ] `[browser]` Given `#/rules`, clicking `#new-rule` opens the rule modal
      with `#rule-tag` focused; clicking a row `[data-action="edit"]` opens it
      with `#rule-pattern` value intact and `#rule-tag` focused; the simulate
      preview updating does not move `activeElement` away from the focused
      field.
- [ ] `[browser]` Given `#/redaction`, clicking `#new-redaction-rule` opens the
      redaction rule modal with `#redaction-match` focused; switching Match to
      `regex` unhides flags without stealing focus.
- [ ] `[browser]` Given `#/transactions`, clicking a row's Edit opens
      `#transaction-edit-modal` with
      `env.document.activeElement === modal.querySelector('#edit-occurred-on')`,
      and `#edit-occurred-on-panel` has `hidden` (`hidden === true`, no
      `#edit-occurred-on-panel` inputs focused); clicking
      `#edit-occurred-on-toggle` still opens the panel (`018` behavior
      unchanged).
- [ ] `[browser]` Given `#/transactions`, clicking a row's Edit tags opens the
      tags editor without focusing any `input[data-tag-id]` checkbox
      (`env.document.activeElement` is not one of the modal checkboxes; the
      modal still opens and tagging saves as before) (`020.1`).
- [ ] `[browser]` Given `#/tags`, clicking a row's Merge into… opens the merge
      modal with `#merge-target` focused.
- [ ] `[browser]` Given `#/settings`, clicking `#delete-data-button` opens
      `#delete-data-modal` with `#delete-data-password` focused; clicking
      `#delete-account-button` opens `#delete-account-modal` with
      `#delete-account-password` focused.
- [ ] `[browser]` Given setup/login reaches `#recovery-kit-modal`, then
      `#recovery-kit-remember` is **not** focused (`020.1`; no typeable field);
      the static modal rules (no close, download before Continue) still pass.
- [ ] `[browser]` Given a field-less confirmation modal (e.g. tag delete
      `#tag-delete-confirm`, transaction delete), opening it does not throw and
      the existing confirmation flows pass unchanged; the idle warning modal
      still focuses `#idle-stay-button` (existing idle test).
- [ ] `[browser]` Given a custom modal markup with `[data-autofocus]` on a
      non-first field and the helper wired via `show()`, focus lands on the
      marked field (helper honors the attribute over DOM order).

### E2E — real browser focus

- [ ] `[e2e]` Scenario `modal-autofocus`: signed-in `#/tags`, click
      `#new-tag`, wait for the modal to be visible and transition complete
      (`shown.bs.modal`/visible), then assert
      `document.activeElement.id === 'tag-name'` and typing `Groceries` then
      Enter creates the tag (modal closes, row appears); on `#/transactions`
      open Edit on a seeded transaction and assert
      `document.activeElement.id === 'edit-occurred-on'` while
      `#edit-occurred-on-panel` remains hidden; no `pageerror`/console errors.

### Browser-manual

- [ ] `[browser-manual]` Open the tag, rule, redaction rule, transaction edit
      and merge modals in a real browser and confirm the input shows a visible
      focus ring/caret immediately and the page does not jump/scroll when the
      modal opens.

## Task breakdown

1. **Helper.** Add `src/client/js/components/modal-focus.js` (pure
   `isUsable`/`findTarget`/`focus`/`show`, constants; AMD, no deps) and unit
   tests in `tests/modalFocus.test.js`.
2. **Tag form.** Add `data-autofocus` to `#tag-name` in
   `templates/tag-form.hbs` (optional explicit hook) and switch
   `views/tags.js#showModal` to `modalFocus.show(modal, modalEl)`.
3. **Rules & redaction.** Switch `components/rule-editor.js#open` and
   `views/privacy.js#showModal` (plus `views/rules.js` delete modal and
   `components/reapply-dialog.js` for consistency) to `modalFocus.show`.
4. **Transactions.** Switch `components/transaction-actions.js` (edit/delete
   modals) and `components/tag-chips.js#openEditor` to `modalFocus.show`; verify
   focusing `#edit-occurred-on` does not open the date panel.
5. **Settings & auth & remaining modals.** Switch `views/settings.js#showModal`,
   `views/auth.js` recovery-kit/reset modal, `views/transactions.js` delete
   modal, `views/import.js` discard confirm, and `router.js` vault-reset modal
   to `modalFocus.show`; leave `components/idle.js` unchanged.
6. **Browser tests.** Add `tests/browser/modal-focus.ui.test.js` covering all
   modal focus targets and the `[data-autofocus]` precedence; keep existing
   browser suites green (`bun test tests/browser/tagging.ui.test.js
   tests/browser/privacy.ui.test.js` etc. as needed).
7. **E2E scenario.** Add `tests/e2e/scenarios/modal-autofocus.e2e.js` (id
   `modal-autofocus`) using the existing e2e seed helpers; run
   `bun run e2e -- --only=modal-autofocus`.
8. **Docs sync.** Add the modal autofocus convention to `AGENTS.md` and
   `docs/style-guide.md` (§Forms & filters / §Modals) as described below.
9. **Verification.** Run scoped tests while iterating, then full `bun test`;
   run `bun run e2e -- --only=modal-autofocus`; report whether bench was run
   (not required — no benchmarked path changed).

## Docs sync

- `AGENTS.md` (§UI design system / UX guardrails): update the modal autofocus
  rule — only modals with a typeable/choice field (text/select/textarea)
  auto-focus via `components/modal-focus.js#show(modal, modalEl)`;
  `[data-autofocus]` wins, else first usable text/select/textarea; checkbox/radio
  only modals (transaction tags editor, recovery kit) and field-less modals are
  no-ops; `components/idle.js` keeps its stay-button focus.
- `docs/style-guide.md` (§Forms & filters or §Modals, dropdowns, toasts,
  alerts): document the same convention and that no CSS/visual change is
  needed; existing `:focus-visible` ring applies.

## Open questions

- None blocking. Default policy (first usable text/select/textarea field; no
  checkbox/radio fallback; no selection of existing text) is documented above;
  if the user later wants a different field focused in a specific modal, add
  `data-autofocus` to that field in the template.

## Revision 020.1 — no autofocus for checkbox-only modals

User feedback: the transaction tags editor has no input field the user can
type in, so it must not auto-focus a checkbox. Policy decision: remove the
checkbox/radio fallback entirely — `findTarget` returns only an explicit
`[data-autofocus]` or the first usable text/select/textarea; otherwise `null`.
Consequences: the transaction tags editor and the recovery kit modal (only
`#recovery-kit-remember`) become no-ops; delete data (password), delete
account (password), tag/rule/redaction/transaction edit and merge modals keep
their documented focus targets. Update `modal-focus.js` (remove
`CHECK_FIELD_SELECTOR` and fallback), `tests/modalFocus.test.js`,
`tests/browser/modal-focus.ui.test.js`, and the AGENTS/style-guide wording.
No change to `modal-autofocus` e2e expectations (tag modal + transaction edit
date field).
