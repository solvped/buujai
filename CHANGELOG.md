# Changelog

All notable user-visible changes to Buujai are recorded here, newest first.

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
