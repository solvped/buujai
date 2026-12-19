import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  FIXTURE_PASSWORD,
  assignTag,
  seedRule,
  seedTag,
  seedTransaction,
  seedVault,
  vaultFor,
} from './fixtures.js';

const PASSWORD = FIXTURE_PASSWORD;

function vaultPutCalls(env) {
  return env.fetchLog.filter((f) => f.method === 'PUT' && f.url === '/api/redaction-rules');
}

function vaultDeleteCalls(env) {
  return env.fetchLog.filter((f) => f.method === 'DELETE' && f.url === '/api/redaction-rules');
}

function verifyCalls(env) {
  return env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/session/verify');
}

function toastTexts(env) {
  return env.$$('#toast-container .toast-body').map((el) => el.textContent.trim());
}

async function waitForRuleRows(env, count, timeout = 8000) {
  await env.waitFor(() => env.$$('tr[data-redaction-rule-id]').length === count, {
    label: count + ' redaction rule row(s)',
    timeout,
  });
}

async function waitForRulesCard(env, timeout = 8000) {
  await env.waitFor(() => env.$('#redaction-rules-card'), { label: 'rules card', timeout });
}

async function seedPrivacyEnv(rules, db = openDatabase(':memory:')) {
  const env = await createEnv({ hash: '#/transactions', db });
  await seedVault(env, rules, PASSWORD);
  await env.goto('#/privacy');
  await waitForRulesCard(env);
  await sleep(10);
  return env;
}

function rule(id, pattern, over = {}) {
  return Object.assign(
    {
      id,
      match: 'word',
      pattern,
      caseSensitive: false,
      flags: null,
      replacement: '***',
    },
    over
  );
}

describe('009.2 Privacy view & vault', () => {
  test('authenticated nav has 6 links including Privacy with icon and active state', async () => {
    const env = await createEnv({ hash: '#/privacy' });
    await env.waitFor(() => env.$('#redaction-rules-card'), { label: 'privacy view' });
    const links = env.$$('#app-nav a.app-nav-link');
    expect(links.length).toBe(6);
    const privacy = env.$('#app-nav a.app-nav-link[data-nav="privacy"]');
    expect(privacy).toBeTruthy();
    expect(privacy.getAttribute('href')).toBe('#/privacy');
    expect(privacy.querySelector('svg.app-icon use[href="#icon-privacy"]')).toBeTruthy();
    expect(env.$('#app-topbar-title').textContent.trim()).toBe('Privacy');
    expect(env.$$('#app-nav a.app-nav-link.active').map((a) => a.getAttribute('data-nav'))).toEqual(['privacy']);
  });

  test('no vault shows one rules card with scrub left of New rule, empty table, disabled scrub and no pager', async () => {
    const env = await createEnv({ hash: '#/privacy' });
    await waitForRulesCard(env);
    await env.waitFor(
      () => {
        const tbody = env.$('#redaction-rules-table tbody');
        return !!(tbody && tbody.textContent.includes('No redaction rules yet.'));
      },
      { label: 'empty rules table' }
    );

    const viewRoot = env.$('#privacy-view');
    expect(viewRoot.classList.contains('app-content')).toBe(true);
    expect(Array.from(viewRoot.children).map((el) => el.id)).toEqual([
      'privacy-alert',
      'privacy-info-admonition',
      'redaction-rules-card',
      'privacy-modals',
    ]);
    expect(env.$('#privacy-alert').children.length).toBe(0);
    expect(env.$$('#privacy-view section.app-card').length).toBe(1);
    expect(env.$('#scrub-card')).toBeNull();
    const info = env.$('#privacy-info-admonition');
    expect(info).toBeTruthy();
    expect(info.classList.contains('app-admonition')).toBe(true);
    expect(info.classList.contains('app-admonition--info')).toBe(true);
    expect(info.classList.contains('app-card')).toBe(false);
    expect(info.querySelector('.alert')).toBeNull();
    const card = env.$('#redaction-rules-card');
    expect(info.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const infoStrongs = env.$$('#privacy-info-admonition strong').map((el) => el.textContent);
    expect(infoStrongs).toContain('encrypted with your account password');
    expect(infoStrongs).toContain('Sanitize existing titles');
    expect(card.textContent).not.toContain('encrypted with your account password');
    expect(card.textContent).not.toContain('applies the rules to stored titles after a preview');
    const toolbar = card.querySelector('.app-card-head .app-toolbar');
    const scrub = toolbar.querySelector('#scrub-existing-button');
    const newRule = toolbar.querySelector('#new-redaction-rule');
    expect(scrub).toBeTruthy();
    expect(newRule).toBeTruthy();
    expect(scrub.compareDocumentPosition(newRule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scrub.classList.contains('btn-outline-secondary')).toBe(true);
    expect(newRule.classList.contains('btn-primary')).toBe(true);
    expect(newRule.disabled).toBe(false);
    expect(scrub.disabled).toBe(true);
    expect(env.$('#page-prev')).toBeNull();
    expect(env.$('[data-pagination]')).toBeNull();
  }, 15000);

  test('New rule on empty opens password modal first, never stacks modals, verifies and creates the first vault on Save', async () => {
    const env = await createEnv({ hash: '#/privacy' });
    await waitForRulesCard(env);
    env.click(env.$('#new-redaction-rule'));

    await env.waitFor(() => env.$('#vault-password-modal'), { label: 'create password modal' });
    expect(env.$('#redaction-rule-modal')).toBeNull();
    expect(env.$('#vault-password-title').textContent.trim()).toBe('Protect redaction rules');
    expect(env.$('#vault-password-copy').textContent).toContain(
      'Enter your account password to encrypt your redaction rules.'
    );
    expect(env.$('#vault-password-submit').textContent.trim()).toBe('Unlock');

    // Wrong password -> verify error, no PUT, rule form never opens.
    env.type(env.$('#vault-password-input'), 'wrong-password');
    const verifiesBefore = verifyCalls(env).length;
    env.click(env.$('#vault-password-submit'));
    await env.waitFor(() => verifyCalls(env).length > verifiesBefore, { label: 'verify request', timeout: 5000 });
    await env.waitFor(() => env.$('#vault-password-error').textContent.includes('Incorrect password.'), {
      label: 'wrong password error',
      timeout: 5000,
    });
    expect(env.$('#vault-password-input').value).toBe('');
    expect(env.$('#redaction-rule-modal')).toBeNull();
    expect(vaultPutCalls(env).length).toBe(0);

    // Cancel closes the password modal, opens nothing, and creates no vault.
    env.click(env.$('#vault-password-cancel'));
    await env.waitFor(() => env.$('#vault-password-modal') === null, { label: 'password modal closed' });
    expect(env.$('#redaction-rule-modal')).toBeNull();
    expect(env.db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(0);

    // Correct password: password modal closes/removes BEFORE the rule modal opens.
    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#vault-password-modal'), { label: 'password modal again' });
    env.type(env.$('#vault-password-input'), PASSWORD);
    env.click(env.$('#vault-password-submit'));
    await env.waitFor(
      () => {
        if (env.$('#redaction-rule-modal')) {
          expect(env.$('#vault-password-modal')).toBeNull();
          return true;
        }
        expect(env.$('#vault-password-modal')).toBeTruthy();
        return false;
      },
      { label: 'rule modal after password modal closed', timeout: 12000 }
    );
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('#redaction-pattern').value).toBe('');
    expect(env.$('#redaction-replacement').value).toBe('***');
    expect(vaultPutCalls(env).length).toBe(0);
    expect(env.db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(0);

    env.type(env.$('#redaction-pattern'), 'John Smith');
    env.click(env.$('#redaction-rule-save'));
    await waitForRuleRows(env, 1, 10000);
    await env.waitFor(() => env.$('#redaction-rule-modal') === null, { label: 'rule modal closed', timeout: 5000 });
    expect(vaultPutCalls(env).length).toBe(1);

    const put = vaultPutCalls(env)[0];
    const body = JSON.parse(put.body);
    expect(Object.keys(body).sort()).toEqual(['alg', 'ciphertext', 'iterations', 'iv', 'kdf', 'salt', 'version']);
    expect(body.version).toBe(2);
    expect(body.alg).toBe('AES-GCM');
    expect(body.kdf).toBe('PBKDF2-SHA-256');
    expect(body.iterations).toBe(600000);
    expect(Buffer.from(body.salt, 'base64').length).toBe(16);
    expect(Buffer.from(body.iv, 'base64').length).toBe(12);
    expect(put.body).not.toContain('John Smith');
    expect(put.body).not.toContain(PASSWORD);

    const row = env.db.query('SELECT * FROM redaction_vault WHERE id = 1').get();
    expect(row.version).toBe(2);
    expect(row.ciphertext).not.toContain('John Smith');
    expect(Buffer.from(row.ciphertext, 'base64').toString('utf8')).not.toContain('John Smith');

    const lsDump = JSON.stringify(env.window.localStorage);
    const ssDump = JSON.stringify(env.window.sessionStorage);
    for (const dump of [lsDump, ssDump]) {
      expect(dump).not.toContain('John Smith');
      expect(dump).not.toContain(PASSWORD);
      expect(dump).not.toContain('buujai.redaction.key.v1');
    }
    expect(env.window.localStorage.getItem('buujai.redaction.key.v1')).toBeNull();

    const ruleRow = env.$('tr[data-redaction-rule-id]');
    expect(ruleRow.querySelector('[data-redaction-pattern]').textContent).toBe('John Smith');
    expect(ruleRow.querySelector('[data-action="reveal"]')).toBeNull();
    expect(ruleRow.textContent).not.toContain('Show');
    expect(ruleRow.textContent).not.toContain('••••••');
    expect(toastTexts(env)).toContain('Redaction rule saved');
    expect(env.$('#vault-password-modal')).toBeNull();
  }, 25000);

  test('cancelling the rule form after first-vault setup drops the pending key and asks for the password again', async () => {
    const env = await createEnv({ hash: '#/privacy' });
    await waitForRulesCard(env);
    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#vault-password-modal'), { label: 'password modal' });
    env.type(env.$('#vault-password-input'), PASSWORD);
    env.click(env.$('#vault-password-submit'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'rule modal', timeout: 12000 });
    env.click(env.$('#redaction-rule-cancel'));
    await env.waitFor(() => env.$('#redaction-rule-modal') === null, { label: 'rule modal closed' });
    expect(vaultPutCalls(env).length).toBe(0);
    expect(env.db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(0);

    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#vault-password-modal'), { label: 'password modal again' });
    expect(env.$('#redaction-rule-modal')).toBeNull();
  }, 25000);

  test('legacy buujai.redaction.key.v1 is removed on module load and never read', async () => {
    const env1 = await createEnv({ hash: '#/import' });
    env1.window.localStorage.setItem('buujai.redaction.key.v1', 'legacy-key');
    const env2 = await createEnv({ hash: '#/privacy', storage: env1.window.localStorage });
    await waitForRulesCard(env2);
    expect(env2.window.localStorage.getItem('buujai.redaction.key.v1')).toBeNull();
  });

  test('reload locks Privacy to only the warning card; wrong password errors; correct unlock shows plaintext rules', async () => {
    const db = openDatabase(':memory:');
    const env1 = await createEnv({ hash: '#/transactions', db });
    await seedVault(env1, [rule('rr-1', 'John Smith')], PASSWORD);

    const env2 = await createEnv({ hash: '#/privacy', db });
    await env2.waitFor(() => env2.$('#vault-locked-card'), { label: 'locked card' });
    expect(env2.$('#vault-password-modal')).toBeNull();
    expect(env2.$('#privacy-view').classList.contains('app-content')).toBe(true);
    expect(Array.from(env2.$('#privacy-view').children).map((el) => el.id)).toEqual([
      'privacy-alert',
      'vault-locked-card',
      'privacy-modals',
    ]);
    const lockedCard = env2.$('#vault-locked-card');
    expect(lockedCard.classList.contains('app-admonition')).toBe(true);
    expect(lockedCard.classList.contains('app-admonition--warning')).toBe(true);
    expect(lockedCard.classList.contains('app-card')).toBe(false);
    expect(lockedCard.closest('.app-card')).toBeNull();
    expect(lockedCard.querySelector('.app-card')).toBeNull();
    expect(lockedCard.querySelector('.alert')).toBeNull();
    expect(env2.$('#privacy-info-admonition')).toBeNull();
    expect(env2.$('#vault-locked-alert').textContent).toContain(
      'Your redaction rules are stored in a private vault that only you can access.'
    );
    expect(env2.$('#vault-locked-alert').textContent).toContain('Reloading the page locks the vault.');
    expect(env2.$$('#vault-locked-alert strong').map((el) => el.textContent)).toContain('Vault locked.');
    expect(env2.$$('#vault-locked-alert strong').map((el) => el.textContent)).toContain(
      'Reloading the page locks the vault.'
    );
    expect(env2.$('#unlock-vault-button')).toBeTruthy();
    expect(env2.$('#redaction-rules-card')).toBeNull();
    expect(env2.$('#redaction-rules-table')).toBeNull();
    expect(env2.$('#new-redaction-rule')).toBeNull();
    expect(env2.$('#scrub-existing-button')).toBeNull();
    expect(env2.$('#reset-vault-button')).toBeNull();
    expect(env2.$$('#privacy-view section.app-admonition').length).toBe(1);
    expect(env2.$$('#privacy-view section.app-card').length).toBe(0);

    env2.click(env2.$('#unlock-vault-button'));
    await env2.waitFor(() => env2.$('#vault-password-modal'), { label: 'unlock modal' });
    expect(env2.$('#vault-password-title').textContent.trim()).toBe('Unlock redaction rules');
    env2.type(env2.$('#vault-password-input'), 'bad-password');
    env2.click(env2.$('#vault-password-submit'));
    await env2.waitFor(() => env2.$('#vault-password-error').textContent.includes('Incorrect password.'), {
      label: 'wrong password error',
      timeout: 8000,
    });
    expect(env2.$('#vault-password-input').value).toBe('');
    expect(env2.$('#vault-password-modal')).toBeTruthy();
    expect(env2.$('#vault-locked-card')).toBeTruthy();
    expect(env2.$('#redaction-rules-card')).toBeNull();
    expect(env2.$('#reset-vault-button')).toBeNull();

    env2.type(env2.$('#vault-password-input'), PASSWORD);
    env2.click(env2.$('#vault-password-submit'));
    await waitForRuleRows(env2, 1, 10000);
    expect(env2.$('#vault-password-modal')).toBeNull();
    expect(env2.$('#vault-locked-card')).toBeNull();
    expect(env2.$('#redaction-rules-card')).toBeTruthy();
    expect(env2.$('#privacy-info-admonition')).toBeTruthy();
    expect(env2.$('tr[data-redaction-rule-id] [data-redaction-pattern]').textContent).toBe('John Smith');
    expect(env2.$('tr[data-redaction-rule-id] [data-action="reveal"]')).toBeNull();
  }, 25000);

  test('locked vault does not gate Transactions, Reports, Tags or Rules', async () => {
    const db = openDatabase(':memory:');
    const env1 = await createEnv({ hash: '#/transactions', db });
    await seedVault(env1, [rule('rr-1', 'John Smith')], PASSWORD);
    seedTransaction(db, { occurredOn: '2026-03-01', title: 'REWE', amountMinor: -1000 });

    const env2 = await createEnv({ hash: '#/transactions', db });
    await env2.waitFor(() => env2.$('tr[data-transaction-id]'), { label: 'transactions list while locked' });
    expect(env2.$('#vault-locked-card')).toBeNull();
    await env2.goto('#/reports/2026');
    await env2.waitFor(() => env2.$('#report-year'), { label: 'reports while locked' });
    await env2.goto('#/tags');
    await env2.waitFor(() => env2.$('#new-tag'), { label: 'tags while locked' });
    await env2.goto('#/rules');
    await env2.waitFor(() => env2.$('#new-rule'), { label: 'rules while locked' });
    await env2.goto('#/privacy');
    await env2.waitFor(() => env2.$('#vault-locked-card'), { label: 'privacy still locked' });
    expect(env2.$('#redaction-rules-card')).toBeNull();
  }, 20000);

  test('login auto-unlocks the vault for Privacy and Import; logout clears memory and next login unlocks again', async () => {
    const db = openDatabase(':memory:');
    const env1 = await createEnv({ hash: '#/transactions', db });
    const email = env1.auth.email;
    await seedVault(env1, [rule('rr-1', 'John Smith')], PASSWORD);

    const env2 = await createEnv({ hash: '#/login', db, auth: false });
    await env2.waitFor(() => env2.$('#login-form'), { label: 'login form' });
    env2.type(env2.$('#login-email'), email);
    env2.type(env2.$('#login-password'), PASSWORD);
    env2.click(env2.$('#login-submit'));
    await env2.waitFor(() => env2.$('#nav-user-email'), { label: 'logged in', timeout: 12000 });

    await env2.goto('#/privacy');
    await waitForRuleRows(env2, 1, 10000);
    expect(env2.$('#vault-locked-card')).toBeNull();
    expect(env2.$('tr[data-redaction-rule-id] [data-redaction-pattern]').textContent).toBe('John Smith');
    expect(env2.$('#vault-password-modal')).toBeNull();

    await env2.goto('#/import');
    await env2.waitFor(() => env2.$('#file-input'), { label: 'import wizard unlocked by login', timeout: 8000 });
    expect(env2.$('#import-vault-locked-card')).toBeNull();

    const vault = vaultFor(env2);
    expect(vault.isUnlocked()).toBe(true);
    await env2.goto('#/privacy');
    await waitForRuleRows(env2, 1);
    env2.click(env2.$('#logout-button'));
    await env2.waitFor(() => env2.$('#login-form'), { label: 'login form after logout' });
    expect(vault.isUnlocked()).toBe(false);

    env2.type(env2.$('#login-email'), email);
    env2.type(env2.$('#login-password'), PASSWORD);
    env2.click(env2.$('#login-submit'));
    await env2.waitFor(() => env2.$('#nav-user-email'), { label: 'logged in again', timeout: 12000 });
    await env2.goto('#/privacy');
    await waitForRuleRows(env2, 1, 10000);
    expect(env2.$('#vault-locked-card')).toBeNull();

    // A page reload with an active session (fresh env, no memory) stays locked.
    const env3 = await createEnv({ hash: '#/privacy', db });
    await env3.waitFor(() => env3.$('#vault-locked-card'), { label: 'locked after reload' });
    expect(env3.$('#redaction-rules-card')).toBeNull();
  }, 35000);

  test('corrupt vault shows only the corrupt card; reset deletes the vault and returns to empty', async () => {
    const db = openDatabase(':memory:');
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO redaction_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
       VALUES (1, 1, 'AES-GCM', 'PBKDF2-SHA-256', 600000, ?, ?, ?, ?, ?)`
    ).run('AAAAAAAAAAAAAAAAAAAAAA==', 'AAAAAAAAAAAAAAAA', btoa('legacy'), now, now);
    const env = await createEnv({ hash: '#/privacy', db });
    await env.waitFor(() => env.$('#vault-corrupt-card'), { label: 'corrupt card' });
    expect(env.$('#privacy-view').classList.contains('app-content')).toBe(true);
    expect(Array.from(env.$('#privacy-view').children).map((el) => el.id)).toEqual([
      'privacy-alert',
      'vault-corrupt-card',
      'privacy-modals',
    ]);
    const corruptCard = env.$('#vault-corrupt-card');
    expect(corruptCard.classList.contains('app-admonition')).toBe(true);
    expect(corruptCard.classList.contains('app-admonition--danger')).toBe(true);
    expect(corruptCard.classList.contains('app-card')).toBe(false);
    expect(corruptCard.closest('.app-card')).toBeNull();
    expect(corruptCard.querySelector('.app-card')).toBeNull();
    expect(corruptCard.querySelector('.alert')).toBeNull();
    expect(env.$('#privacy-info-admonition')).toBeNull();
    expect(env.$('#vault-corrupt-alert').textContent).toContain(
      'Your redaction rules cannot be unlocked and must be reset.'
    );
    expect(env.$$('#vault-corrupt-alert strong').map((el) => el.textContent)).toContain('Vault damaged.');
    expect(env.$('#unlock-vault-button')).toBeNull();
    expect(env.$('#reset-vault-button')).toBeTruthy();
    expect(env.$('#redaction-rules-card')).toBeNull();
    expect(env.$('#new-redaction-rule')).toBeNull();
    expect(env.$('#scrub-existing-button')).toBeNull();
    expect(env.$$('#privacy-view section.app-admonition').length).toBe(1);

    env.click(env.$('#reset-vault-button'));
    await env.waitFor(() => env.$('#redaction-reset-modal'), { label: 'reset modal' });
    env.click(env.$('#redaction-reset-confirm'));
    await env.waitFor(
      () => {
        const tbody = env.$('#redaction-rules-table tbody');
        return !!(tbody && tbody.textContent.includes('No redaction rules yet.'));
      },
      { label: 'empty after reset' }
    );
    expect(env.$('#vault-corrupt-card')).toBeNull();
    expect(env.$('#vault-locked-card')).toBeNull();
    expect(env.$('#redaction-rules-card')).toBeTruthy();
    expect(env.$('#new-redaction-rule').disabled).toBe(false);
    expect(env.db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(0);
    const vault = vaultFor(env);
    expect(vault.getState()).toBe('empty');
    expect(vault.isUnlocked()).toBe(false);
  }, 20000);

  test('decrypted payload that fails validation becomes corrupt on unlock', async () => {
    const db = openDatabase(':memory:');
    const env1 = await createEnv({ hash: '#/transactions', db });
    await seedVault(env1, [rule('rr-1', 'John Smith')], PASSWORD);
    const meta = vaultFor(env1).getMeta();
    const crypto = env1.loader.load('util/crypto');
    const key = await crypto.deriveKey(PASSWORD, meta.salt, meta.iterations);
    const badEnvelope = await crypto.encryptJson({ version: 2, rules: [{ id: 'bad' }] }, key);
    await env1.apiCall('PUT', '/api/redaction-rules', {
      version: 2,
      alg: 'AES-GCM',
      kdf: 'PBKDF2-SHA-256',
      iterations: meta.iterations,
      salt: meta.salt,
      iv: badEnvelope.iv,
      ciphertext: badEnvelope.ciphertext,
    });

    const env2 = await createEnv({ hash: '#/privacy', db });
    await env2.waitFor(() => env2.$('#vault-locked-card'), { label: 'locked card' });
    env2.click(env2.$('#unlock-vault-button'));
    await env2.waitFor(() => env2.$('#vault-password-modal'), { label: 'unlock modal' });
    env2.type(env2.$('#vault-password-input'), PASSWORD);
    env2.click(env2.$('#vault-password-submit'));
    await env2.waitFor(() => env2.$('#vault-corrupt-card'), { label: 'corrupt card after unlock', timeout: 10000 });
    expect(env2.$('#vault-password-modal')).toBeNull();
    expect(env2.$('#unlock-vault-button')).toBeNull();
    expect(env2.$('#reset-vault-button')).toBeTruthy();
    expect(env2.$('#redaction-rules-card')).toBeNull();
    expect(env2.$('#vault-corrupt-card').classList.contains('app-admonition--danger')).toBe(true);
  }, 30000);

  test('reorders globally with fresh IV/same salt, edits prefilled, deletes with plaintext pattern, and deleting last deletes vault', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ hash: '#/transactions', db });
    await seedVault(env, [rule('rr-1', 'Alpha'), rule('rr-2', 'Beta')], PASSWORD);
    const initialPut = JSON.parse(vaultPutCalls(env).pop().body);
    await env.goto('#/privacy');
    await waitForRuleRows(env, 2);
    expect(env.$$('tr[data-redaction-rule-id] [data-redaction-pattern]').map((el) => el.textContent)).toEqual([
      'Alpha',
      'Beta',
    ]);
    expect(env.$('[data-action="reveal"]')).toBeNull();

    const putsBefore = vaultPutCalls(env).length;
    env.click(env.$('tr[data-redaction-rule-id]:first-child [data-action="down"]'));
    await env.waitFor(() => vaultPutCalls(env).length > putsBefore, { label: 'reorder PUT' });
    await sleep(20);
    expect(env.$$('tr[data-redaction-rule-id]').map((r) => r.getAttribute('data-redaction-rule-id'))).toEqual([
      'rr-2',
      'rr-1',
    ]);
    const downPut = JSON.parse(vaultPutCalls(env).pop().body);
    expect(downPut.salt).toBe(initialPut.salt);
    expect(downPut.iterations).toBe(initialPut.iterations);
    expect(downPut.iv).not.toBe(initialPut.iv);
    expect(downPut.ciphertext).not.toBe(initialPut.ciphertext);

    const putsBeforeUp = vaultPutCalls(env).length;
    env.click(env.$('tr[data-redaction-rule-id]:nth-child(2) [data-action="up"]'));
    await env.waitFor(() => vaultPutCalls(env).length > putsBeforeUp, { label: 'up reorder PUT' });
    await sleep(20);
    expect(env.$$('tr[data-redaction-rule-id]').map((r) => r.getAttribute('data-redaction-rule-id'))).toEqual([
      'rr-1',
      'rr-2',
    ]);

    env.click(env.$('tr[data-redaction-rule-id]:first-child [data-action="edit"]'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'edit modal' });
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('#redaction-pattern').value).toBe('Alpha');
    env.type(env.$('#redaction-pattern'), 'Gamma');
    const putsBeforeEdit = vaultPutCalls(env).length;
    env.click(env.$('#redaction-rule-save'));
    await env.waitFor(() => vaultPutCalls(env).length > putsBeforeEdit, { label: 'edit PUT' });
    await env.waitFor(() => env.$('#redaction-rule-modal') === null, { label: 'edit modal closed' });
    await sleep(20);
    expect(toastTexts(env)).toContain('Redaction rule updated');
    expect(env.$$('tr[data-redaction-rule-id] [data-redaction-pattern]').map((el) => el.textContent)).toEqual([
      'Gamma',
      'Beta',
    ]);

    env.click(env.$('tr[data-redaction-rule-id]:nth-child(2) [data-action="delete"]'));
    await env.waitFor(() => env.$('#redaction-delete-modal'), { label: 'delete modal' });
    expect(env.$('#redaction-delete-text').textContent).toBe(
      'Delete this redaction rule? This cannot be undone.'
    );
    expect(env.$('#redaction-delete-modal').textContent).toContain('Beta');
    env.click(env.$('#redaction-delete-confirm'));
    await waitForRuleRows(env, 1);
    expect(toastTexts(env)).toContain('Redaction rule deleted');

    const putsBeforeLast = vaultPutCalls(env).length;
    const deletesBeforeLast = vaultDeleteCalls(env).length;
    env.click(env.$('tr[data-redaction-rule-id] [data-action="delete"]'));
    await env.waitFor(() => env.$('#redaction-delete-modal'), { label: 'delete modal last' });
    expect(env.$('#redaction-delete-modal').textContent).toContain('Gamma');
    env.click(env.$('#redaction-delete-confirm'));
    await env.waitFor(
      () => {
        const tbody = env.$('#redaction-rules-table tbody');
        return !!(tbody && tbody.textContent.includes('No redaction rules yet.'));
      },
      { label: 'empty after deleting last rule' }
    );
    expect(vaultPutCalls(env).length).toBe(putsBeforeLast);
    expect(vaultDeleteCalls(env).length).toBe(deletesBeforeLast + 1);
    expect(env.db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(0);
    expect(vaultFor(env).getState()).toBe('empty');
    expect(env.$('#scrub-existing-button').disabled).toBe(true);
    expect(env.$('[data-pagination]')).toBeNull();
    expect(env.$('#vault-locked-card')).toBeNull();
    expect(env.$('#vault-corrupt-card')).toBeNull();

    await env.goto('#/import');
    await env.waitFor(() => env.$('#file-input'), { label: 'import ungated after last rule deleted', timeout: 8000 });
    expect(env.$('#import-vault-locked-card')).toBeNull();
  }, 30000);

  test('55 rules paginate 50/page with global reorder across pages and no API on page changes', async () => {
    const rules = [];
    for (let i = 1; i <= 55; i++) rules.push(rule('rr-' + i, 'P' + i));
    const env = await seedPrivacyEnv(rules);
    await waitForRuleRows(env, 50, 10000);
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ').trim()).toContain('1–50 of 55');
    expect(env.$('#page-prev').disabled).toBe(true);
    expect(env.$('#page-next').disabled).toBe(false);

    const logBefore = env.fetchLog.length;
    env.click(env.$('#page-next'));
    await waitForRuleRows(env, 5);
    expect(env.$('#redaction-rules-table tbody tr:first-child').getAttribute('data-redaction-rule-id')).toBe('rr-51');
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ').trim()).toContain('51–55 of 55');
    expect(env.fetchLog.length).toBe(logBefore);

    const putsBefore = vaultPutCalls(env).length;
    env.click(env.$('#redaction-rules-table tbody tr:first-child [data-action="up"]'));
    await env.waitFor(() => vaultPutCalls(env).length > putsBefore, { label: 'cross-page reorder PUT' });
    await sleep(20);
    expect(env.$('#redaction-rules-table tbody tr:first-child').getAttribute('data-redaction-rule-id')).toBe('rr-50');
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ').trim()).toContain('51–55 of 55');
    const ids = vaultFor(env).getRules().map((r) => r.id);
    expect(ids[49]).toBe('rr-51');
    expect(ids[50]).toBe('rr-50');

    env.click(env.$('#page-prev'));
    await waitForRuleRows(env, 50);
    expect(env.$('#redaction-rules-table tbody tr:last-child').getAttribute('data-redaction-rule-id')).toBe('rr-51');
  }, 25000);

  test('deleting the last row on page 2 clamps back to page 1', async () => {
    const rules51 = [];
    for (let i = 1; i <= 51; i++) rules51.push(rule('rr-' + i, 'P' + i));
    const env = await seedPrivacyEnv(rules51);
    await waitForRuleRows(env, 50, 10000);
    env.click(env.$('#page-next'));
    await waitForRuleRows(env, 1);
    env.click(env.$('#redaction-rules-table tbody tr:first-child [data-action="delete"]'));
    await env.waitFor(() => env.$('#redaction-delete-modal'), { label: 'delete modal' });
    env.click(env.$('#redaction-delete-confirm'));
    await waitForRuleRows(env, 50);
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ').trim()).toContain('1–50 of 50');
    expect(env.$('#page-next').disabled).toBe(true);
  }, 25000);

  test('invalid regex/flags/empty replacement show validation errors with no vault request and no other modal', async () => {
    const env = await seedPrivacyEnv([rule('rr-1', 'Existing')]);
    await waitForRuleRows(env, 1);
    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'rule modal' });
    expect(env.$('#vault-password-modal')).toBeNull();

    const puts = () => vaultPutCalls(env).length;
    env.change(env.$('#redaction-match'), 'regex');
    expect(env.$('#redaction-flags-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#redaction-case-group').classList.contains('d-none')).toBe(true);
    env.change(env.$('#redaction-match'), 'word');
    expect(env.$('#redaction-flags-group').classList.contains('d-none')).toBe(true);
    expect(env.$('#redaction-case-group').classList.contains('d-none')).toBe(false);

    env.change(env.$('#redaction-match'), 'regex');
    env.type(env.$('#redaction-pattern'), '(');
    env.click(env.$('#redaction-rule-save'));
    expect(env.$('#redaction-error').textContent).toContain('INVALID_REGEX');
    expect(puts()).toBe(1);
    expect(env.$('#vault-password-modal')).toBeNull();

    env.type(env.$('#redaction-pattern'), 'abc');
    env.type(env.$('#redaction-flags'), 'g');
    env.click(env.$('#redaction-rule-save'));
    expect(env.$('#redaction-error').textContent).toContain('UNSUPPORTED_FLAG');
    expect(puts()).toBe(1);
    expect(env.$('#vault-password-modal')).toBeNull();

    env.change(env.$('#redaction-match'), 'contains');
    env.type(env.$('#redaction-pattern'), 'abc');
    env.type(env.$('#redaction-replacement'), '   ');
    env.click(env.$('#redaction-rule-save'));
    expect(env.$('#redaction-error').textContent).toContain('INVALID_REPLACEMENT');
    expect(puts()).toBe(1);
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('#redaction-rule-modal')).toBeTruthy();
  }, 25000);
});

describe('009.2 existing transaction scrub', () => {
  async function envWithRuleAndTransactions() {
    const db = openDatabase(':memory:');
    const sensitive = seedTag(db, 'sensitive', '#d93b41');
    seedRule(db, { tagId: sensitive, pattern: 'John Smith', match: 'contains' });
    const tx1 = seedTransaction(db, { occurredOn: '2026-03-01', title: 'Payment John Smith', amountMinor: -4210 });
    const tx2 = seedTransaction(db, { occurredOn: '2026-03-02', title: 'REWE', amountMinor: -1000 });
    assignTag(db, tx1, sensitive, 'rule');
    const env = await seedPrivacyEnv([rule('rr-1', 'John Smith')], db);
    await waitForRuleRows(env, 1);
    return { env, tx1, tx2, sensitive };
  }

  test('previews the client-side diff before sending any update request', async () => {
    const { env, tx1, tx2 } = await envWithRuleAndTransactions();
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal'), { label: 'scrub preview modal' });

    expect(env.$('#scrub-count').textContent.trim()).toBe('1 title(s) will be rewritten');
    const rows = env.$$('#scrub-preview-rows tr');
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain(String(tx1));
    expect(rows[0].textContent).toContain('Payment John Smith');
    expect(rows[0].textContent).toContain('Payment ***');
    expect(rows[0].textContent).not.toContain(String(tx2));
    expect(env.fetchLog.some((f) => f.url === '/api/transactions/update-titles')).toBe(false);
  }, 15000);

  test('confirm sends only redacted titles, updates stored data/rule tags, closes and toasts', async () => {
    const { env, tx1, sensitive } = await envWithRuleAndTransactions();
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal'), { label: 'scrub preview modal' });

    env.click(env.$('#scrub-confirm-button'));
    await env.waitFor(() => env.fetchLog.some((f) => f.url === '/api/transactions/update-titles'), {
      label: 'update-titles request',
    });
    await env.waitFor(() => env.$('#scrub-preview-modal') === null, { label: 'scrub modal closed' });
    await sleep(20);

    const call = env.fetchLog.find((f) => f.url === '/api/transactions/update-titles');
    expect(call.method).toBe('POST');
    const payload = JSON.parse(call.body);
    expect(payload).toEqual({ updates: [{ id: tx1, title: 'Payment ***' }] });
    expect(call.body).not.toContain('John Smith');

    const stored = env.db.query('SELECT title FROM transactions WHERE id = ?').get(tx1);
    expect(stored.title).toBe('Payment ***');
    expect(
      env.db.query('SELECT tag_id, source FROM transaction_tags WHERE transaction_id = ?').all(tx1)
    ).toEqual([]);
    expect(
      env.db.query('SELECT COUNT(*) AS c FROM transaction_tags WHERE tag_id = ?').get(sensitive).c
    ).toBe(0);
    expect(toastTexts(env)).toContain('1 transaction title(s) redacted');
  }, 15000);

  test('cancel sends no request and leaves titles unchanged', async () => {
    const { env, tx1 } = await envWithRuleAndTransactions();
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal'), { label: 'scrub preview modal' });
    env.click(env.$('#scrub-cancel-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal') === null, { label: 'scrub modal closed' });
    expect(env.fetchLog.some((f) => f.url === '/api/transactions/update-titles')).toBe(false);
    expect(env.db.query('SELECT title FROM transactions WHERE id = ?').get(tx1).title).toBe('Payment John Smith');
  }, 15000);

  test('no matching titles shows the info message and no modal/request', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { title: 'REWE' });
    const env = await seedPrivacyEnv([rule('rr-1', 'Nobody')], db);
    await waitForRuleRows(env, 1);
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(
      () => toastTexts(env).includes('No transaction titles match the redaction rules.'),
      { label: 'no-match toast' }
    );
    expect(env.$('#scrub-preview-modal')).toBeNull();
    expect(env.fetchLog.some((f) => f.url === '/api/transactions/update-titles')).toBe(false);
    expect(env.$('#privacy-alert').textContent.trim()).toBe('');
    expect(env.$('#privacy-alert').children.length).toBe(0);
    expect(env.$('#privacy-alert .alert')).toBeNull();
  }, 15000);

  test('scrub fetch failure and action save failures toast the error instead of using #privacy-alert', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { title: 'Payment John Smith', occurredOn: '2026-03-01' });
    const env = await seedPrivacyEnv([rule('rr-1', 'John Smith'), rule('rr-2', 'Other')], db);
    await waitForRuleRows(env, 2);
    const api = env.loader.load('api');

    const originalList = api.transactions.list;
    api.transactions.list = function () {
      return Promise.reject({ code: 'SCRUB_FAILED', message: 'Could not load transactions' });
    };
    try {
      env.click(env.$('#scrub-existing-button'));
      await env.waitFor(() => toastTexts(env).includes('Could not load transactions'), {
        label: 'scrub fetch error toast',
      });
      expect(env.$('#privacy-alert').textContent.trim()).toBe('');
      expect(env.$('#privacy-alert .alert')).toBeNull();
      expect(env.$('#scrub-preview-modal')).toBeNull();
    } finally {
      api.transactions.list = originalList;
    }

    const originalSave = api.redactionRules.save;
    api.redactionRules.save = function () {
      return Promise.reject({ code: 'SAVE_FAILED', message: 'Could not reorder rules' });
    };
    try {
      env.click(env.$('tr[data-redaction-rule-id]:first-child [data-action="down"]'));
      await env.waitFor(() => toastTexts(env).includes('Could not reorder rules'), {
        label: 'reorder error toast',
      });
      expect(env.$('#privacy-alert').textContent.trim()).toBe('');
      expect(env.$('#privacy-alert .alert')).toBeNull();
      expect(env.$$('tr[data-redaction-rule-id]').map((r) => r.getAttribute('data-redaction-rule-id'))).toEqual([
        'rr-1',
        'rr-2',
      ]);
    } finally {
      api.redactionRules.save = originalSave;
    }
  }, 20000);

  test('no vault disables scrub; locked vault has no scrub button and sends no scrub request; unlock restores scrub flow', async () => {
    const envEmpty = await createEnv({ hash: '#/privacy' });
    await waitForRulesCard(envEmpty);
    expect(envEmpty.$('#scrub-existing-button').disabled).toBe(true);

    const db = openDatabase(':memory:');
    seedTransaction(db, { title: 'Payment John Smith', occurredOn: '2026-03-01' });
    seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-02' });
    const env1 = await createEnv({ hash: '#/transactions', db });
    await seedVault(env1, [rule('rr-1', 'John Smith')], PASSWORD);

    const env2 = await createEnv({ hash: '#/privacy', db });
    await env2.waitFor(() => env2.$('#vault-locked-card'), { label: 'locked card' });
    expect(env2.$('#scrub-existing-button')).toBeNull();
    expect(env2.fetchLog.some((f) => f.url === '/api/transactions/update-titles')).toBe(false);
    expect(env2.fetchLog.some((f) => f.url === '/api/transactions')).toBe(false);
    for (const call of env2.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
      if (call.body) expect(call.body).not.toContain('John Smith');
    }

    env2.click(env2.$('#unlock-vault-button'));
    await env2.waitFor(() => env2.$('#vault-password-modal'), { label: 'unlock modal' });
    env2.type(env2.$('#vault-password-input'), PASSWORD);
    env2.click(env2.$('#vault-password-submit'));
    await waitForRuleRows(env2, 1, 10000);
    expect(env2.$('#scrub-existing-button')).toBeTruthy();
    expect(env2.$('#scrub-existing-button').disabled).toBe(false);

    env2.click(env2.$('#scrub-existing-button'));
    await env2.waitFor(() => env2.$('#scrub-preview-modal'), { label: 'scrub preview after unlock' });
    expect(env2.$('#scrub-count').textContent.trim()).toBe('1 title(s) will be rewritten');
    expect(env2.fetchLog.some((f) => f.url === '/api/transactions/update-titles')).toBe(false);
    for (const call of env2.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
      if (call.body) expect(call.body).not.toContain('John Smith');
    }
  }, 30000);
});
