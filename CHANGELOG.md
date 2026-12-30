# Changelog

All notable user-visible changes to Buujai are recorded here, newest first.

## [0.5.0] - 2026-12-30

### Added

- Export all transactions to a CSV file from the Transactions page after confirming your password or passkey.
- CSV import can map optional Comment and Tags columns, creates missing tags, and keeps imported tags as manual assignments.
- Export a full JSON backup of transactions, tags, tagging rules and redaction rules from Settings, with password or passkey confirmation, and import a backup through a merge preview.
- A Storage card in Settings shows encrypted storage and record usage against your account limits, with warnings as usage approaches a limit.
- Operators can set storage limits for an account and view its usage from the accounts tool.

### Changed

- Settings is split into Account and Security sections with a sub-navigation bar, and the Account section shows your signed-in email in a new Basic details card.
- New accounts start in Canadian dollars, and the join form no longer asks for a currency.
- The account menu shows only your avatar, and the login passkey screen offers a small Try another way link for recovery codes instead of a second main button.
- Any month row or cell on the yearly report opens that month, with hover and focus highlighting.
- New accounts now default to 25,000 records and 32 MB of encrypted storage, while existing accounts keep their current limits.
- During passkey sign-in only the passkey button shows a progress spinner, typed values stay in place, and the button keeps its outline style.

### Fixed

- Pressing the browser or system Back button while a dialog is open closes the dialog and keeps you on the same page, and closing a dialog normally no longer adds an extra history step.
- The By tag doughnut now uses each tag's saved colour in both light and dark themes, including when tags share a colour or match another chart colour.

### Security

- Failed password sign-in and password reset attempts now show the same generic message for unknown emails, wrong passwords and passkey accounts, so account state is not revealed.
- Passkey sign-in failure no longer reveals whether an account has a passkey configured.

## [0.4.2] - 2026-12-29

### Fixed

- On phones, pages no longer move sideways and the scrollbar now sits at the right edge of the screen.
- On phones, the bottom navigation icons now sit at the bottom of the bar instead of floating above an empty strip.

## [0.4.1] - 2026-12-29

### Fixed

- On phones, the bottom navigation bar now stays at the bottom of the screen instead of moving or hiding behind the browser bar while scrolling.
- The phone top bar now keeps the same height and padding on long pages as on short pages.

## [0.4.0] - 2026-12-29

### Added

- Small-screen layout with a fixed icon bottom navigation bar on phones, a compact icon rail on narrow screens, stacked row cards, and a month-by-month table for yearly spending.
- Row action menus open from a tappable menu button or by pressing and holding a row on small screens, and session browser names open a details dialog with sign-in and last-active times.
- Clicking or tapping a transaction row selects it for bulk actions at every screen width.
- Bulk tagging on the transactions list adds or removes tags on selected transactions in one save without changing untouched tags, and keeps the selection after saving.
- An optional comment can be added to each transaction in the edit window and is shown under the title in the Transactions and monthly report lists.
- The CSV import wizard keeps its File, Map, Preview and Done steps separate, so Back to mapping returns to the mapping screen with your choices kept.
- The Map step uses three cards for file format options, column mapping and header row selection, and the header row can be picked from the first 10 records or No header.

### Changed

- The sidebar collapses to an icon rail below 1500px, tables become compact cards at 1000px and below, and the What's new, About and GitHub source buttons live in the account menu on all screen sizes.
- Phone dialogs open full screen with larger touch targets, report filters stack at full width, charts shorten on phones, and the top bar stays visible while scrolling.
- Yearly month rows use short month names on small screens and omit the transaction count, and stacked rule cards hide the Enabled control.
- Tagging rules now run only during CSV import; editing, enabling, disabling, deleting or reordering rules no longer changes existing transactions, and the manual re-apply action is gone.
- Tags applied by rules can now be removed or changed on any transaction, and title edits or redaction no longer re-tag transactions.
- The rule form shows a read-only preview of how many existing transactions match the rule and notes that rules apply only to new imports.
- Rows above the selected header row are hidden from the import preview and excluded from counts, warnings, duplicate checks and tagging.
- The import Done screen no longer has Transactions and Yearly report links, and reopening Import after a finished import starts at the File step.

### Fixed

- Row action popups near the bottom of a list are no longer cut off, and hovering a stacked card no longer shades individual labels, amounts or dates.
- Holding a row on a phone no longer reveals the row menu button while the action menu opens after a refresh.

## [0.3.0] - 2026-12-26

### Added

- An About panel showing the app version, a short description and a list of the software used, with links to bundled full license texts.
- What's new release notes are now available from the sign-in and join pages as well as the sidebar, so you can read them without signing in.

### Changed

- The What's new, About and GitHub source buttons now share one bottom-right footer group on the sidebar and sign-in pages.
- The What's new button moved from the account menu to the footer and no longer shows a version badge; the current version is shown in the About panel.
- The What's new and About windows now use a wider layout on larger screens, and the What's new button has a megaphone icon.

## [0.2.0] - 2026-12-26

### Added

- Invite-only accounts, with invites managed by the operator and each account keeping its own encrypted data.
- Remembered browsers for faster sign-in and recovery-code sign-in.
- What's new release notes and an update banner when a newer version is available.
