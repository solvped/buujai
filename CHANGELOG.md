# Changelog

All notable user-visible changes to Buujai are recorded here, newest first.

## [0.9.0] - 2026-12-29 — Import-only tag rules and bulk tagging

### Added

- Bulk tagging on the transactions list lets you add or remove tags on selected transactions in one save, leaving tags you did not change as they are.

### Changed

- Tagging rules now run only during CSV import; editing, enabling, disabling, deleting or reordering rules no longer changes existing transactions, and the manual re-apply action is gone.
- Tags applied by rules can now be removed or changed on any transaction, and title edits or redaction no longer re-tag transactions.
- The rule form shows a read-only preview of how many existing transactions match the rule and notes that rules apply only to new imports.

## [0.8.1] - 2026-12-29 — Phone row menu stays hidden

### Fixed

- Holding a row on a phone no longer reveals the row menu button while the action menu opens after a page refresh.

## [0.8.0] - 2026-12-29 — Phone cards and menu polish

### Changed

- The sidebar collapses to the compact icon rail below 1500px, tables switch to stacked cards at 1000px and below, and the row action popup is used from 1000px down.
- Phone transaction cards now align amounts to the right edge, and monthly overview transaction cards use the same spacing as the Transactions page.
- Hovering a stacked card now highlights only the card without shading individual labels, amounts or dates.
- Row action menu items on small screens now show a clear highlight when hovered or focused.
- Stacked rule cards no longer show the Enabled switch or status text.

## [0.7.0] - 2026-12-29 — Session details dialog

### Added

- Clicking or tapping the browser name of a session shows a details dialog with the full user agent and sign-in and last-active times.

## [0.6.0] - 2026-12-29 — Mobile hold menus and layout fixes

### Added

- Pressing and holding a row on small screens opens that row's action menu.
- Stacked rule cards now show clear labels for tag, match, pattern and enabled state.

### Changed

- The sidebar now collapses to the compact icon rail below 1280px, giving tables more room.
- Row action menus on small screens now appear from 768px down, and phones reveal the menu button when focused with the keyboard.
- Hovering a stacked card highlights the whole card, while selected cards stay highlighted differently.

### Fixed

- Row action popups near the bottom of a list are no longer cut off.
- Phone yearly month rows use short month names so large amounts fit without sideways scrolling.
- The enabled switch is hidden on stacked rule cards to prevent overlapping content.

## [0.5.0] - 2026-12-28 — Compact mobile cards and account menu links

### Added

- Compact cards for transactions, tags, tagging rules, redaction rules, sessions and passkeys on small screens, with the browser name shown in plain language.
- Tapping or clicking a transaction row now selects it for bulk actions at every screen width.

### Changed

- The What's new, About and GitHub source buttons are now always inside the account menu, on every screen size.
- The phone bottom navigation bar now shows icons only, and the yearly Months table no longer shows a transaction count row.
- Row action menus on phones open as a popup over the list instead of expanding inside the card.

## [0.4.0] - 2026-12-28 — Mobile and small-screen layout

### Added

- Phone layout with a fixed bottom navigation bar and full-width content.
- Row action menus, stacked row cards and a month-by-month table on small screens so lists and yearly spending are readable without sideways scrolling.
- Full-screen scrollable dialogs, larger touch targets and toasts that stay clear of the bottom navigation on phones.

### Changed

- The What's new, About and source-code buttons move into the account menu on phones and return to the sidebar and rail on wider screens.
- Report filters stack at full width and charts shorten on phones, and the top bar stays visible while scrolling.

## [0.3.0] - 2026-12-26 — About panel and footer links

### Added

- An About panel showing the app version, a short description and a list of the software used, with links to bundled full license texts.
- What's new release notes are now available from the sign-in and join pages as well as the sidebar, so you can read them without signing in.

### Changed

- The What's new, About and GitHub source buttons now share one bottom-right footer group on the sidebar and sign-in pages.
- The What's new button moved from the account menu to the footer and no longer shows a version badge; the current version is shown in the About panel.
- The What's new and About windows now use a wider layout on larger screens, and the What's new button has a megaphone icon.

## [0.2.0] - 2026-12-26 — Accounts and release notes

### Added

- Invite-only accounts, with invites managed by the operator and each account keeping its own encrypted data.
- Remembered browsers for faster sign-in and recovery-code sign-in.
- What's new release notes and an update banner when a newer version is available.
