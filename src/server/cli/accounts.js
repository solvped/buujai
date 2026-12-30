#!/usr/bin/env bun
/**
 * Operator CLI for invite-only multi-account management (028).
 *
 * Runs directly against the SQLite database (`BUUJAI_DB`, default
 * `buujai.sqlite`) using the same migrations as the server. Never starts an
 * HTTP server and never exposes a web admin surface.
 */
import { openDatabase } from '../db/index.js';
import { findUserByEmail, validateEmail } from '../services/auth.js';
import {
  AccountsError,
  createInvite,
  deleteAccountByEmail,
  listAccounts,
  listInvites,
  listPendingInvites,
  revokeInvite,
  revokePendingInviteByEmail,
  suspendAccount,
  unsuspendAccount,
  validateBaseUrl,
} from '../services/accounts.js';
import {
  clearQuotaOverrides,
  getQuotaSnapshot,
  setQuotaOverrides,
} from '../services/quota.js';

export const USAGE = `Usage: bun run accounts -- <command> [options]

Commands:
  invite (<email> | --email <email>) [--days N] [--note TEXT] [--base-url URL]
  invites [--json]
  revoke-invite (<email> | --email <email> | <id>)
  list [--json] [--inactive-days N]
  suspend (<email> | --email <email>)
  unsuspend (<email> | --email <email>)
  quota (<email> | --email <email>) [--records N] [--size-mb N] [--clear] [--json]
  delete (<email> | --email <email>) --yes
  help

Environment:
  BUUJAI_DB          SQLite database path (default: buujai.sqlite)
  BUUJAI_PUBLIC_URL  Base URL used to print invite links
  PORT               Local port for the default invite link (default: 3000)

Notes:
  Invite links use --base-url if given, otherwise BUUJAI_PUBLIC_URL, otherwise
  http://localhost:\${PORT || 3000}.
  invite prints the raw token once; replacing a pending invite for the same
  email revokes the old one first.
  list shows an Accounts: section and a Pending invites: section; --inactive-days
  filters accounts only.
  list --json output: { accounts: [...], pendingInvites: [{ id, email, createdAt, expiresAt, note }] }
`;

/**
 * @param {string} message
 * @param {string} [code]
 * @returns {AccountsError}
 */
function usageError(message, code = 'USAGE') {
  return new AccountsError(message, { code, exitCode: 2 });
}

/**
 * Parse option tokens for one command.
 * @param {string[]} tokens
 * @param {{valueOptions?: string[], booleanOptions?: string[]}} spec
 * @returns {{positionals: string[], options: Record<string, string|boolean>}}
 */
function parseArgs(tokens, spec = {}) {
  const valueOptions = new Set(spec.valueOptions || []);
  const booleanOptions = new Set(spec.booleanOptions || []);
  /** @type {string[]} */
  const positionals = [];
  /** @type {Record<string, string|boolean>} */
  const options = {};
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '--') {
      positionals.push(...tokens.slice(i + 1));
      break;
    }
    if (token.startsWith('--') && token.length > 2) {
      const body = token.slice(2);
      const eq = body.indexOf('=');
      const name = eq === -1 ? body : body.slice(0, eq);
      const inlineValue = eq === -1 ? null : body.slice(eq + 1);
      if (booleanOptions.has(name)) {
        if (inlineValue !== null) {
          throw usageError(`--${name} does not take a value`);
        }
        options[name] = true;
        continue;
      }
      if (!valueOptions.has(name)) {
        throw usageError(`Unknown option --${name}`);
      }
      if (inlineValue !== null) {
        options[name] = inlineValue;
        continue;
      }
      const next = tokens[i + 1];
      if (next === undefined) {
        throw usageError(`--${name} requires a value`);
      }
      options[name] = next;
      i++;
      continue;
    }
    if (token.startsWith('-') && token !== '-') {
      throw usageError(`Unknown option ${token}`);
    }
    positionals.push(token);
  }
  return { positionals, options };
}

/**
 * Validate/normalize an email argument before opening the DB.
 * @param {string|undefined} raw
 * @returns {string}
 */
function requireEmail(raw) {
  if (raw === undefined || raw === null || raw === '') {
    throw usageError('Email is required');
  }
  try {
    return validateEmail(raw);
  } catch (err) {
    throw usageError(err && err.message ? err.message : 'Email is invalid');
  }
}

/**
 * Resolve an email from a positional or `--email <value>` (exactly one form,
 * or both when they normalize to the same address).
 * @param {string[]} positionals
 * @param {Record<string, string|boolean>} options
 * @returns {string}
 */
function resolveEmailArg(positionals, options) {
  const hasPos = positionals.length > 0;
  const hasOpt = options.email !== undefined;
  if (!hasPos && !hasOpt) throw usageError('Email is required');
  const posEmail = hasPos ? requireEmail(positionals[0]) : null;
  const optEmail = hasOpt ? requireEmail(String(options.email)) : null;
  if (hasPos && hasOpt && posEmail !== optEmail) {
    throw usageError('Email arguments do not match');
  }
  return posEmail || optEmail;
}

/**
 * Resolve the public base URL for invite links: explicit `--base-url` >
 * `BUUJAI_PUBLIC_URL` > `http://localhost:${PORT || 3000}`.
 * @param {string|undefined} explicit
 * @param {Record<string,string|undefined>|undefined} env
 * @returns {string}
 */
function resolveBaseUrl(explicit, env) {
  if (explicit !== undefined && explicit !== null) {
    const value = validateBaseUrl(explicit);
    if (!value) throw usageError('Base URL is invalid', 'INVALID_BASE_URL');
    return value;
  }
  const envUrl = env ? env.BUUJAI_PUBLIC_URL : undefined;
  if (envUrl !== undefined && envUrl !== null && String(envUrl).trim() !== '') {
    const value = validateBaseUrl(envUrl);
    if (!value) throw usageError('Base URL is invalid', 'INVALID_BASE_URL');
    return value;
  }
  let port = 3000;
  const rawPort = env ? env.PORT : undefined;
  if (rawPort !== undefined && rawPort !== null && /^[0-9]+$/.test(String(rawPort).trim())) {
    const parsedPort = Number(String(rawPort).trim());
    if (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) port = parsedPort;
  }
  return `http://localhost:${port}`;
}

/**
 * @param {string|undefined} raw
 * @param {string} option
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function parseIntOption(raw, option, min, max) {
  if (raw === undefined) return max === Infinity ? NaN : NaN;
  if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw)) {
    throw usageError(`--${option} must be an integer between ${min} and ${max}`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw usageError(`--${option} must be an integer between ${min} and ${max}`);
  }
  return value;
}

/**
 * Parse and validate a command invocation without touching the database.
 * @param {string[]} argv
 */
export function parseCli(argv) {
  const args = Array.isArray(argv) ? argv.slice() : [];
  if (args.length === 0) throw usageError('Missing command');
  const command = args[0];
  if (command === 'help' || command === '--help' || command === '-h') {
    return { command: 'help', positionals: [], options: {} };
  }
  const rest = args.slice(1);
  if (rest.includes('--help') || rest.includes('-h')) {
    return { command: 'help', positionals: [], options: {} };
  }

  if (command === 'invite') {
    const { positionals, options } = parseArgs(rest, {
      valueOptions: ['email', 'days', 'note', 'base-url'],
      booleanOptions: [],
    });
    if (positionals.length > 1) {
      throw usageError('Usage: invite (<email> | --email <email>) [--days N] [--note TEXT] [--base-url URL]');
    }
    const email = resolveEmailArg(positionals, options);
    const parsed = { email };
    if (options.days !== undefined) {
      parsed.days = parseIntOption(options.days, 'days', 1, 365);
    }
    if (options.note !== undefined) {
      if (options.note.length > 200) throw usageError('--note must be at most 200 characters');
      parsed.note = options.note;
    }
    if (options['base-url'] !== undefined) {
      const validated = validateBaseUrl(options['base-url']);
      if (!validated) throw usageError('Base URL is invalid', 'INVALID_BASE_URL');
      parsed.baseUrl = validated;
    }
    return { command: 'invite', positionals: [email], options: parsed };
  }

  if (command === 'invites') {
    const { positionals, options } = parseArgs(rest, { booleanOptions: ['json'] });
    if (positionals.length !== 0) throw usageError('Usage: invites [--json]');
    return { command: 'invites', positionals: [], options: { json: !!options.json } };
  }

  if (command === 'revoke-invite') {
    const { positionals, options } = parseArgs(rest, { valueOptions: ['email'] });
    if (options.email !== undefined) {
      const email = resolveEmailArg(positionals, options);
      return { command: 'revoke-invite', positionals: [email], options: { email } };
    }
    if (positionals.length !== 1) {
      throw usageError('Usage: revoke-invite (<email> | --email <email> | <id>)');
    }
    if (/^[1-9][0-9]*$/.test(positionals[0])) {
      return { command: 'revoke-invite', positionals, options: { id: Number(positionals[0]) } };
    }
    const email = requireEmail(positionals[0]);
    return { command: 'revoke-invite', positionals: [email], options: { email } };
  }

  if (command === 'list') {
    const { positionals, options } = parseArgs(rest, {
      booleanOptions: ['json'],
      valueOptions: ['inactive-days'],
    });
    if (positionals.length !== 0) throw usageError('Usage: list [--json] [--inactive-days N]');
    const parsed = { json: !!options.json };
    if (options['inactive-days'] !== undefined) {
      parsed.inactiveDays = parseIntOption(options['inactive-days'], 'inactive-days', 1, Number.MAX_SAFE_INTEGER);
    }
    return { command: 'list', positionals: [], options: parsed };
  }

  if (command === 'suspend' || command === 'unsuspend') {
    const { positionals, options } = parseArgs(rest, { valueOptions: ['email'] });
    if (positionals.length > 1) throw usageError(`Usage: ${command} (<email> | --email <email>)`);
    const email = resolveEmailArg(positionals, options);
    return { command, positionals: [email], options: { email } };
  }

  if (command === 'quota') {
    const { positionals, options } = parseArgs(rest, {
      valueOptions: ['email', 'records', 'size-mb'],
      booleanOptions: ['clear', 'json'],
    });
    if (positionals.length > 1) {
      throw usageError('Usage: quota (<email> | --email <email>) [--records N] [--size-mb N] [--clear] [--json]');
    }
    const email = resolveEmailArg(positionals, options);
    const hasRecords = options.records !== undefined;
    const hasSizeMb = options['size-mb'] !== undefined;
    const clear = !!options.clear;
    const json = !!options.json;
    if (clear && (hasRecords || hasSizeMb)) {
      throw usageError('--clear cannot be combined with --records or --size-mb');
    }
    if (json && (hasRecords || hasSizeMb || clear)) {
      throw usageError('--json cannot be combined with --records, --size-mb or --clear');
    }
    const parsed = { email, clear, json };
    if (hasRecords) {
      parsed.records = parseIntOption(options.records, 'records', 1, 250000);
    }
    if (hasSizeMb) {
      const sizeMb = parseIntOption(options['size-mb'], 'size-mb', 1, 256);
      parsed.ciphertextChars = sizeMb * 1048576;
    }
    return { command: 'quota', positionals: [email], options: parsed };
  }

  if (command === 'delete') {
    const { positionals, options } = parseArgs(rest, {
      booleanOptions: ['yes'],
      valueOptions: ['email'],
    });
    if (positionals.length > 1) throw usageError('Usage: delete (<email> | --email <email>) --yes');
    const email = resolveEmailArg(positionals, options);
    if (!options.yes) {
      throw usageError('Deleting an account requires --yes', 'CONFIRMATION_REQUIRED');
    }
    return { command: 'delete', positionals: [email], options: { email, yes: true } };
  }

  throw usageError(`Unknown command: ${command}`);
}

/**
 * @param {string} line
 * @param {{write: Function}} stream
 */
function writeLine(stream, line) {
  stream.write(line + '\n');
}

/**
 * Execute one parsed CLI command against `db`.
 * @param {import('bun:sqlite').Database} db
 * @param {ReturnType<typeof parseCli>} parsed
 * @param {{stdout: {write: Function}, stderr: {write: Function}, now?: any, env?: Record<string,string|undefined>}} io
 * @returns {number}
 */
function execute(db, parsed, io) {
  const now = io.now;
  if (parsed.command === 'invite') {
    const baseUrl = resolveBaseUrl(parsed.options.baseUrl, io.env);
    const created = createInvite(db, {
      email: parsed.options.email,
      days: parsed.options.days,
      note: parsed.options.note,
      baseUrl,
      now,
    });
    writeLine(io.stdout, `Invite ID: ${created.id}`);
    writeLine(io.stdout, `Email: ${created.email}`);
    writeLine(io.stdout, `Expires: ${created.expiresAt}`);
    writeLine(io.stdout, `Token: ${created.token}`);
    writeLine(io.stdout, `Link: ${created.link}`);
    for (const oldId of created.replacedInviteIds || []) {
      writeLine(io.stdout, `Replaced pending invite ID: ${oldId}`);
    }
    return 0;
  }

  if (parsed.command === 'invites') {
    const invites = listInvites(db, { now });
    if (parsed.options.json) {
      writeLine(io.stdout, JSON.stringify(invites, null, 2));
      return 0;
    }
    if (invites.length === 0) {
      writeLine(io.stdout, 'No invites.');
      return 0;
    }
    for (const invite of invites) {
      writeLine(
        io.stdout,
        `${invite.id}\t${invite.status}\t${invite.email}\tcreated=${invite.createdAt}\texpires=${invite.expiresAt}\tused=${invite.usedAt || '-'}\trevoked=${invite.revokedAt || '-'}\tusedBy=${invite.usedByUserId === null ? '-' : invite.usedByUserId}`
      );
    }
    return 0;
  }

  if (parsed.command === 'revoke-invite') {
    const revoked =
      parsed.options.id !== undefined
        ? revokeInvite(db, parsed.options.id, { now })
        : revokePendingInviteByEmail(db, parsed.options.email, { now });
    writeLine(io.stdout, `Revoked invite ${revoked.id} for ${revoked.email}`);
    return 0;
  }

  if (parsed.command === 'list') {
    const accounts = listAccounts(db, { now, inactiveDays: parsed.options.inactiveDays });
    const pendingInvites = listPendingInvites(db, { now });
    if (parsed.options.json) {
      writeLine(io.stdout, JSON.stringify({ accounts, pendingInvites }, null, 2));
      return 0;
    }
    writeLine(io.stdout, 'Accounts:');
    if (accounts.length === 0) {
      writeLine(io.stdout, 'No accounts.');
    } else {
      for (const account of accounts) {
        writeLine(
          io.stdout,
          `${account.id}\t${account.status}\t${account.email}\tcreated=${account.createdAt}\tlastActive=${account.lastActiveAt}\tvault=${account.vaultExists ? 'yes' : 'no'}\trecords=${account.recordCount}`
        );
      }
    }
    writeLine(io.stdout, '');
    writeLine(io.stdout, 'Pending invites:');
    if (pendingInvites.length === 0) {
      writeLine(io.stdout, 'No pending invites.');
    } else {
      for (const invite of pendingInvites) {
        let line = `${invite.id}\t${invite.email}\tcreated=${invite.createdAt}\texpires=${invite.expiresAt}`;
        if (invite.note) line += `\tnote=${invite.note}`;
        writeLine(io.stdout, line);
      }
    }
    return 0;
  }

  if (parsed.command === 'suspend') {
    const result = suspendAccount(db, parsed.options.email, { now });
    if (result.alreadySuspended) {
      writeLine(io.stdout, `Account ${result.email} is already suspended`);
    } else {
      writeLine(
        io.stdout,
        `Suspended account ${result.email} (deleted ${result.sessionsDeleted} session(s))`
      );
    }
    return 0;
  }

  if (parsed.command === 'unsuspend') {
    const result = unsuspendAccount(db, parsed.options.email);
    writeLine(
      io.stdout,
      result.alreadyActive
        ? `Account ${result.email} is already active`
        : `Unsuspended account ${result.email}`
    );
    return 0;
  }

  if (parsed.command === 'quota') {
    const email = parsed.options.email;
    const user = findUserByEmail(db, email);
    if (!user) {
      throw new AccountsError(`Account not found for ${email}`, {
        code: 'ACCOUNT_NOT_FOUND',
        exitCode: 1,
      });
    }
    if (parsed.options.clear) {
      clearQuotaOverrides(db, user.id);
      const snapshot = getQuotaSnapshot(db, user.id);
      writeLine(
        io.stdout,
        `Quota reset to defaults for ${user.email}: records=${snapshot.defaults.records}, ciphertextChars=${snapshot.defaults.ciphertextChars}`
      );
      return 0;
    }
    if (
      parsed.options.records !== undefined ||
      parsed.options.ciphertextChars !== undefined
    ) {
      setQuotaOverrides(db, user.id, {
        records: parsed.options.records,
        ciphertextChars: parsed.options.ciphertextChars,
      });
      const snapshot = getQuotaSnapshot(db, user.id);
      writeLine(
        io.stdout,
        `Quota updated for ${user.email}: records=${snapshot.limits.records}, ciphertextChars=${snapshot.limits.ciphertextChars}`
      );
      return 0;
    }
    const snapshot = getQuotaSnapshot(db, user.id);
    if (parsed.options.json) {
      writeLine(
        io.stdout,
        JSON.stringify(
          {
            email: user.email,
            used: snapshot.used,
            limits: snapshot.limits,
            defaults: snapshot.defaults,
            ceilings: snapshot.ceilings,
            overrides: snapshot.overrides,
          },
          null,
          2
        )
      );
      return 0;
    }
    writeLine(io.stdout, `Email: ${user.email}`);
    writeLine(
      io.stdout,
      `Records: ${snapshot.used.records} / ${snapshot.limits.records} (default ${snapshot.defaults.records}, max ${snapshot.ceilings.records})`
    );
    writeLine(
      io.stdout,
      `Ciphertext chars: ${snapshot.used.ciphertextChars} / ${snapshot.limits.ciphertextChars} (default ${snapshot.defaults.ciphertextChars}, max ${snapshot.ceilings.ciphertextChars})`
    );
    return 0;
  }

  if (parsed.command === 'delete') {
    const deleted = deleteAccountByEmail(db, parsed.options.email, { yes: true, now });
    writeLine(
      io.stdout,
      `Deleted account ${deleted.email} (id ${deleted.userId}) vault=${deleted.vault} records=${deleted.records} sessions=${deleted.sessions} passkeys=${deleted.passkeys} challenges=${deleted.challenges} recoveryCodes=${deleted.recoveryCodes}`
    );
    if (deleted.finalizedLegacy) {
      writeLine(io.stdout, 'Legacy migration tables were finalized.');
    }
    return 0;
  }

  throw usageError(`Unknown command: ${parsed.command}`);
}

/**
 * Run the CLI against an in-memory/database handle (testable entry point).
 * @param {string[]} argv
 * @param {{db?: import('bun:sqlite').Database, stdout?: {write: Function}, stderr?: {write: Function}, now?: any, env?: Record<string,string|undefined>, openDb?: () => import('bun:sqlite').Database}} [io]
 * @returns {number}
 */
export function runCli(argv, io = {}) {
  const stdout = io.stdout || { write: (s) => process.stdout.write(s) };
  const stderr = io.stderr || { write: (s) => process.stderr.write(s) };
  let parsed;
  try {
    parsed = parseCli(argv);
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    stderr.write(`Error: ${message}\n`);
    return err && err.exitCode ? err.exitCode : 2;
  }
  if (parsed.command === 'help') {
    stdout.write(USAGE);
    return 0;
  }
  let ownDb = false;
  let db = io.db;
  try {
    if (!db) {
      const env = io.env || process.env;
      const opener = typeof io.openDb === 'function' ? io.openDb : () => openDatabase(env.BUUJAI_DB || 'buujai.sqlite');
      db = opener();
      ownDb = true;
    }
    return execute(db, parsed, { stdout, stderr, now: io.now, env: io.env || process.env });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    stderr.write(`Error: ${message}\n`);
    return err && Number.isFinite(err.exitCode) ? err.exitCode : 1;
  } finally {
    if (ownDb && db) {
      try {
        db.close();
      } catch {
        /* ignore */
      }
    }
  }
}

if (import.meta.main) {
  const code = runCli(process.argv.slice(2));
  process.exitCode = code;
}
