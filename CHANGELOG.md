# Changelog

All notable user-visible changes to Buujai are recorded here, newest first.

## [0.4.0] - 2026-12-28 — Import-only tag rules and bulk tagging

### Added

- Bulk tagging on the transactions list lets you add or remove tags on selected transactions in one save, leaving tags you did not change as they are.

### Changed

- Tagging rules now run only during CSV import; editing, enabling, disabling, deleting or reordering rules no longer changes existing transactions, and the manual re-apply action is gone.
- Tags applied by rules can now be removed or changed on any transaction, and title edits or redaction no longer re-tag transactions.
- The rule form shows a read-only preview of how many existing transactions match the rule and notes that rules apply only to new imports.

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
