# 033 — Privacy policy and terms of use

> Status: draft (needs operator details, see Open questions)
> Owner: javascript-architect
> Depends on: `028-multi-account.md`, `029-remembered-device-and-operator-cli.md`
> (implemented), `032-versioning-and-whats-new.md`. Ships as `1.0.0`.
> Revises: `028` (join request; account deletion also removes invites).

**The text below is a starting draft written around Canadian law (PIPEDA). It is
not legal advice; have it reviewed before relying on it.** Bill C-36, which
would replace PIPEDA's privacy rules, was introduced in June 2026; check its
status before release.

## Summary & motivation

Once other people store data on a deployment, they need to know what is held,
where, for how long, and on what terms.

## Goals

- Public privacy policy and terms pages, readable signed in or out.
- Recorded acceptance at signup, and again after a material change.
- Operator details configurable, so forks do not inherit them.

## Non-goals

- Cookie banner (one essential session cookie; no analytics or ads).
- Consent management, data-request forms, French translation, policy history UI.

## Configuration

`src/client/js/util/legal.json`, read by client and server:

```json
{
  "policyVersion": "2027-01-15",
  "operatorName": "TODO",
  "contactEmail": "TODO",
  "province": "TODO",
  "hostingLocation": "United States (Virginia), on Fly.io"
}
```

Change `policyVersion` only for a material change; add a changelog entry with it.

## Domain model

Migration `policy-acceptance` (next free number; after any added by earlier specs): `users.policy_version TEXT NULL`,
`users.policy_accepted_at TEXT NULL`. Existing accounts start NULL.

## API contract

- `POST /api/session/setup` —
  `api.session.setup({ email, password, invite, userAgent, policyVersion })`.
  `policyVersion` must equal the current one, else `422 POLICY_NOT_ACCEPTED`,
  checked with the other field validation, before the invite lookup.
- `POST /api/account/accept-policy` — `api.account.acceptPolicy({ policyVersion })`
  → `200 { "data": { "policyVersion", "acceptedAt" } }`; stale or missing →
  `422 POLICY_NOT_ACCEPTED`. Needs a session; records for `ctx.user.id` only.
- `GET /api/session` (signed in) adds `policyAcceptanceRequired: boolean`.

### Invite cleanup

`deleteAccountData` currently keeps the `invites` rows, which hold the person's
email and any operator note. In the same transaction, also delete every invite
whose `email` is the deleted account's. This applies to self-delete and CLI
`delete`.

## UI spec

- Routes `#/legal/privacy`, `#/legal/terms`: public. Signed in they render in
  the app shell; signed out in the auth layout without redirect. Idle timer and
  session watcher behave as on any page. **`#/privacy` stays the old alias for
  Redaction (`011`); do not reuse it.**
- View `views/legal.js`; templates `legal-privacy.hbs`, `legal-terms.hbs`.
- `#auth-legal-links` under login and join; `#legal-card` in Settings.
- Once the About modal exists (`035`), fill its `#about-legal-links` container
  with `#about-privacy-link` (`#/legal/privacy`) and `#about-terms-link`
  (`#/legal/terms`); until then it stays empty.
- Join (`#/join`): unchecked `#setup-accept-policy`, `I am the age of majority where I live
  and I agree to the Terms of use and Privacy policy.` Links open in a new tab.
  The legal routes are allowed by `guardTarget` for both states.
  Submit is blocked with `#auth-error` until checked.
- Existing accounts: static-backdrop `#policy-accept-modal` after the vault is
  ready, with links, `#policy-accept-button` and `#policy-signout-button`. It
  says that to decline and have the account deleted, contact `contactEmail`.
  Order: recovery kit → this → What's new. The legal routes are not blocked.
- The gate is client-side; the server records acceptance but does not block
  other endpoints.

## Required content — Privacy policy

Title `Privacy policy`, then `Effective <policyVersion>`.

1. **Who we are.** This Buujai service is run by `<operatorName>` in
   `<province>`, Canada, who is responsible for your personal information.
   Contact: `<contactEmail>`.
2. **What we cannot read.** Your transactions, tags, rules, redaction rules,
   import details and budget settings are encrypted in your browser before they
   are sent. We cannot read or recover them. CSV files are processed in your
   browser and are not uploaded.
3. **What we can see.** Your email address; a password hash, or passkey public
   keys and recovery-code hashes; browser description and sign-in times for each
   session; account creation and last-activity times; account status; failed
   sign-in counts; the number and size of your encrypted records; your invite
   (email, dates and any note the operator added); your policy acceptance. Your
   IP address is used to limit abuse and may appear in the hosting provider's
   logs.
4. **Why.** To provide the service, sign you in, keep it secure and manage
   accounts. We do not sell your information, show ads or use analytics.
5. **Cookies and browser storage.** One sign-in cookie. Your browser also stores
   your theme, activity and release-note markers. If you choose "Remember this
   device", it also stores your email address and a key that unlocks your data
   on that browser.
6. **Where it is stored.** `<hostingLocation>`. Information outside Canada may be
   accessed by courts and authorities there.
7. **Who else receives it.** The hosting provider, to run the service. Authorities
   when the law requires it. Encrypted data stays encrypted.
8. **Keeping and deleting.** We keep your account until you delete it or we do.
   We do not delete accounts automatically for inactivity, but may remove unused
   accounts after trying to contact you. Deletion removes it from the live
   database; backups are kept for up to 14 days.
9. **Your choices and rights.** You can change or delete your data in the app and
   delete your account in Settings, which also removes your invite. You can ask what we hold, have it corrected,
   or withdraw consent; we answer within 30 days.
10. **Security and incidents.** We use encryption and access controls, but no
    system is perfectly secure. We will notify you and the Privacy Commissioner
    of Canada of a breach that creates a real risk of significant harm.
11. **Complaints.** Contact us first. You may also complain to the Office of the
    Privacy Commissioner of Canada or your provincial regulator.
12. **Changes.** We will ask you to accept material changes.

## Required content — Terms of use

Title `Terms of use`, then `Effective <policyVersion>`.

1. **The service.** A personal budgeting tool run by `<operatorName>`, by
   invitation only. It is not financial, tax or accounting advice.
2. **Eligibility and account.** You must be the age of majority where you live.
   An invite is for one person. Keep your sign-in details safe.
3. **Your Secret Key.** If you lose your password, Secret Key or passkeys and
   recovery codes, your data cannot be recovered by anyone, including us.
4. **Your data.** It stays yours. Only import information you have the right to
   use. Keep your own copies of your bank statements.
5. **Acceptable use.** Do not break the law, attack or overload the service,
   reach other accounts, or use it as general file storage.
6. **Ending use.** You may delete your account at any time. We may suspend or
   delete an account that breaks these terms, or close the service; where we
   reasonably can, we give 30 days' notice before closing.
7. **No warranty.** The service is provided as is, without guarantees that it is
   available, error-free or that data will not be lost.
8. **Limit of liability.** To the extent the law allows, we are not liable for
   indirect loss, lost data or lost money arising from use of the service.
   Nothing here removes rights that the law says cannot be waived.
9. **Source code.** The software is licensed under AGPL-3.0-or-later. These terms
   cover this hosted service and do not restrict your rights under that licence.
10. **Law.** The laws of `<province>` and of Canada apply.
11. **Changes.** We will ask you to accept material changes.

## Edge cases

- Policy bumped while signed in: modal on the next refresh.
- Recovery-code and migration sign-ins get the same gate.
- Placeholders render visibly as `TODO` in development.

## Acceptance criteria

- [ ] `[unit]` If the major version is ≥ 1, no `legal.json` value is `TODO` or
  empty.
- [ ] `[unit]` The migration adds the columns; existing users have NULL.
- [ ] `[api]` Join with missing or stale `policyVersion` → `422`, invite still
  pending.
- [ ] `[api]` Accept-policy records version and time for the caller only.
- [ ] `[api]` Self-delete and CLI `delete` remove that email's invites and no
  others.
- [ ] `[browser]` Both legal routes render signed out and signed in; `#/privacy`
  still redirects to `#/redaction`.
- [ ] `[browser]` Unchecked box blocks joining with no fetch.
- [ ] `[browser]` Outdated account sees `#policy-accept-modal`; accepting closes
  it and it stays closed after reload.
- [ ] `[browser-manual]` Operator reads both pages and confirms every statement
  matches the deployment (hosting region, backup days, logs).

## Browser acceptance tests

`tests/browser/legal.ui.test.js`. No `[e2e]` or `[bench]` criteria.

## Task breakdown

1. `legal.json`, the migration, server checks, invite cleanup, API tests. Update
   join helpers in `tests/` to send `policyVersion`, and tests that expect the
   old migration count.
2. Views, templates, links, router entries.
3. Join checkbox, acceptance modal, browser tests.
4. Fill operator details, review text, release `1.0.0`.

## Open questions

- Operator name, contact email and province?
- Does a lawyer need to review this? Whether PIPEDA or a provincial law (for
  example Quebec's) applies depends on where you and your users are and whether
  the service is commercial.
