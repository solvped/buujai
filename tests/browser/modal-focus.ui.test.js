import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createInvite } from '../../src/server/services/accounts.js';
import { createEnv, sleep } from './env.js';
import {
  assignTag,
  seedRule,
  seedTag,
  seedTransaction,
  storeFor,
} from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

function pressEnter(env, el) {
  el.dispatchEvent(
    new env.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  );
}

describe('020 modal autofocus — browser acceptance', () => {
  test('#/tags New tag focuses #tag-name and saves normally', async () => {
    const env = await createEnv({ hash: '#/tags' });
    await env.waitFor(() => env.$('#new-tag'), { label: 'tags view' });
    env.click(env.$('#new-tag'));
    await env.waitFor(() => env.$('#tag-name'), { label: 'tag form modal' });

    const modal = env.$('#tags-modals .modal');
    expect(env.document.activeElement).toBe(modal.querySelector('#tag-name'));
    expect(env.document.activeElement).not.toBe(modal.querySelector('.btn-close'));

    env.type(env.$('#tag-name'), 'Groceries');
    env.click(env.$('#tag-save'));
    await env.waitFor(() => env.$('#tag-name') === null, { label: 'tag modal closes after save' });
    await env.waitFor(() => env.$('#tags-table, tr[data-tag-id]') && env.$('#app').textContent.includes('Groceries'), {
      label: 'new tag row rendered',
    });
  });

  test('#/tags Edit focuses #tag-name with value preserved and Enter saves unchanged', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'Groceries');
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tag row' });
    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action="edit"]'));
    await env.waitFor(() => env.$('#tag-name'), { label: 'edit tag modal' });

    const name = env.$('#tag-name');
    expect(env.document.activeElement).toBe(name);
    expect(name.value).toBe('Groceries');

    pressEnter(env, name);
    await env.waitFor(() => env.$('#tag-name') === null, {
      label: 'edit tag modal closes on Enter',
      timeout: 3000,
    });
    expect(env.$('#tag-form-alert')).toBeNull();
    expect(env.$('tr[data-tag-id="' + tagId + '"]').textContent).toContain('Groceries');
    expect(storeFor(env).get(tagId).name).toBe('Groceries');
  });

  test('#/rules New rule focuses #rule-tag and the simulate preview does not steal focus', async () => {
    const db = openDatabase(':memory:');
    await seedTag(db, 'Groceries');
    await seedTransaction(db, { title: 'REWE Markt', occurredOn: '2026-03-01' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-tag'), { label: 'new rule modal' });
    expect(env.document.activeElement).toBe(env.$('#rule-tag'));
    await env.waitFor(
      () => env.$('#rule-simulate') && env.$('#rule-simulate').textContent.trim().length > 0,
      { label: 'new rule simulate preview', timeout: 2000 }
    );
    expect(env.document.activeElement).toBe(env.$('#rule-tag'));
  });

  test('#/rules Edit rule preserves #rule-pattern, focuses #rule-tag and keeps focus during preview updates', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'Groceries');
    const ruleId = await seedRule(db, { tagId, match: 'contains', pattern: 'REWE' });
    await seedTransaction(db, { title: 'REWE Markt', occurredOn: '2026-03-01' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('tr[data-rule-id="' + ruleId + '"]'), { label: 'rule row' });
    env.click(env.$('tr[data-rule-id="' + ruleId + '"] [data-action="edit"]'));
    await env.waitFor(() => env.$('#rule-tag'), { label: 'edit rule modal' });
    expect(env.$('#rule-pattern').value).toBe('REWE');
    expect(env.document.activeElement).toBe(env.$('#rule-tag'));

    env.$('#rule-pattern').focus();
    env.type(env.$('#rule-pattern'), 'REWE Markt');
    await sleep(350);
    await env.waitFor(
      () => env.$('#rule-simulate') && /Matches\s+1\s+existing transaction\./.test(env.$('#rule-simulate').textContent.replace(/\s+/g, ' ')),
      { label: 'edited rule match preview', timeout: 2000 }
    );
    expect(env.document.activeElement).toBe(env.$('#rule-pattern'));
  });

  test('#/redaction New redaction rule focuses #redaction-match and toggling regex keeps focus', async () => {
    const env = await createEnv({ hash: '#/redaction' });
    await env.waitFor(() => env.$('#new-redaction-rule'), { label: 'redaction view' });
    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'redaction rule modal' });

    const match = env.$('#redaction-match');
    expect(env.document.activeElement).toBe(match);
    expect(env.$('#redaction-flags-group').classList.contains('d-none')).toBe(true);

    env.change(match, 'regex');
    expect(env.$('#redaction-flags-group').classList.contains('d-none')).toBe(false);
    expect(env.document.activeElement).toBe(match);
  });

  test('#/transactions Edit focuses #edit-occurred-on with the date panel hidden; toggle still opens it', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, {
      title: 'REWE Einkauf',
      occurredOn: '2026-03-01',
      amountMinor: -4210,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + id + '"]'), { label: 'transaction row' });
    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit transaction modal' });

    const modal = env.$('#transaction-edit-modal');
    const dateInput = modal.querySelector('#edit-occurred-on');
    const panel = modal.querySelector('#edit-occurred-on-panel');
    expect(env.document.activeElement).toBe(dateInput);
    expect(panel.hidden).toBe(true);
    expect(panel.contains(env.document.activeElement)).toBe(false);

    env.click(modal.querySelector('#edit-occurred-on-toggle'));
    await env.waitFor(() => panel.hidden === false, { label: 'date panel opened by toggle click' });
  });

  test('#/transactions Edit tags does not focus a checkbox and still saves tags', async () => {
    // Rule-sourced tags are ordinary editable checkboxes (037).
    const db = openDatabase(':memory:');
    const alpha = await seedTag(db, 'alpha');
    const beta = await seedTag(db, 'beta');
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    await assignTag(db, txId, alpha, 'rule');
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transaction row' });

    env.click(env.$('tr[data-transaction-id="' + txId + '"] [data-action="edit-tags"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tags editor modal' });
    const modal = env.$('#transaction-tags-save').closest('.modal');
    const alphaBox = modal.querySelector('input[data-tag-id="' + alpha + '"]');
    const enabled = modal.querySelector('input[data-tag-id="' + beta + '"]');
    expect(alphaBox.disabled).toBe(false);
    expect(alphaBox.checked).toBe(true);
    expect(enabled.disabled).toBe(false);
    const checkboxes = Array.from(modal.querySelectorAll('input[data-tag-id]'));
    expect(checkboxes.length).toBe(2);
    expect(checkboxes.includes(env.document.activeElement)).toBe(false);
    expect(env.document.activeElement).not.toBe(enabled);
    expect(env.document.activeElement).not.toBe(alphaBox);

    env.check(enabled, true);
    env.click(env.$('#transaction-tags-save'));
    await env.waitFor(() => env.$('#transaction-tags-save') === null, {
      label: 'tags editor modal closes after save',
      timeout: 3000,
    });
    await env.waitFor(
      () => {
        const saved = storeFor(env).get(txId);
        return (
          saved &&
          Array.isArray(saved.tags) &&
          saved.tags.some((assignment) => (assignment.tagId !== undefined ? assignment.tagId : assignment.id) === beta)
        );
      },
      { label: 'manual tag saved', timeout: 3000 }
    );
  });

  test('#/tags Merge into opens with #merge-target focused', async () => {
    const db = openDatabase(':memory:');
    const first = await seedTag(db, 'alpha');
    await seedTag(db, 'beta');
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + first + '"]'), { label: 'tag row' });
    env.click(env.$('tr[data-tag-id="' + first + '"] [data-action="merge"]'));
    await env.waitFor(() => env.$('#merge-target'), { label: 'merge modal' });
    expect(env.document.activeElement).toBe(env.$('#merge-target'));
  });

  test('#/settings delete data and delete account focus their password fields', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#delete-data-button'), { label: 'settings danger zone' });

    env.click(env.$('#delete-data-button'));
    await env.waitFor(() => env.$('#delete-data-modal'), { label: 'delete data modal' });
    expect(env.document.activeElement).toBe(env.$('#delete-data-password'));
    env.click(env.$('#delete-data-cancel'));
    await env.waitFor(() => env.$('#delete-data-modal') === null, { label: 'delete data modal closed' });

    env.click(env.$('#delete-account-button'));
    await env.waitFor(() => env.$('#delete-account-modal'), { label: 'delete account modal' });
    expect(env.document.activeElement).toBe(env.$('#delete-account-password'));
  });

  test('#setup recovery-kit modal does not focus #recovery-kit-remember and keeps static rules', async () => {
    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: 'me@example.com' });
    const env = await createEnv({
      hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent('me@example.com')}`,
      db,
      auth: false,
    });
    await env.waitFor(() => env.$('#setup-form'), { label: 'setup form' });
    env.type(env.$('#setup-email'), 'me@example.com');
    env.type(env.$('#setup-password'), 'test-passphrase-2026');
    env.type(env.$('#setup-password-confirm'), 'test-passphrase-2026');
    env.click(env.$('#setup-submit'));

    await env.waitFor(() => env.$('#recovery-kit-modal'), {
      label: 'recovery kit modal',
      timeout: 15000,
    });
    expect(env.document.activeElement).not.toBe(env.$('#recovery-kit-remember'));
    expect(env.$('#recovery-kit-modal .btn-close')).toBeNull();
    expect(env.$('#recovery-kit-confirm').disabled).toBe(true);
    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, {
      label: 'Continue enabled after download',
    });
  }, 30000);

  test('field-less confirmation modals are a safe no-op and still confirm normally', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'alpha');
    await seedRule(db, { tagId, pattern: 'REWE' });
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });

    const tagEnv = await createEnv({ hash: '#/tags', db });
    await tagEnv.waitFor(() => tagEnv.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tag row' });
    tagEnv.click(tagEnv.$('tr[data-tag-id="' + tagId + '"] [data-action="delete"]'));
    await tagEnv.waitFor(() => tagEnv.$('#tag-delete-confirm'), { label: 'tag delete modal' });
    tagEnv.click(tagEnv.$('#tag-delete-confirm').closest('.modal').querySelector('.btn-secondary'));
    await tagEnv.waitFor(() => tagEnv.$('#tag-delete-confirm') === null, { label: 'tag delete canceled' });

    const txEnv = await createEnv({ hash: '#/transactions', db });
    await txEnv.waitFor(() => txEnv.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transaction row' });
    txEnv.click(txEnv.$('tr[data-transaction-id="' + txId + '"] [data-action="delete-transaction"]'));
    await txEnv.waitFor(() => txEnv.$('#delete-confirm-button'), { label: 'transaction delete modal' });
    expect(txEnv.document.activeElement).not.toBe(txEnv.$('#delete-confirm-button'));
    txEnv.click(txEnv.$('#delete-cancel-button'));
    await txEnv.waitFor(() => txEnv.$('#delete-confirm-button') === null, { label: 'transaction delete canceled' });
  });

  test('custom [data-autofocus] overrides DOM order when wired through show()', async () => {
    const env = await createEnv({ hash: '#/tags' });
    await env.waitFor(() => env.$('#new-tag'), { label: 'app booted' });
    const holder = env.document.createElement('div');
    holder.innerHTML =
      '<div id="custom-focus-modal" class="modal" tabindex="-1">' +
      '<div class="modal-dialog"><div class="modal-content"><div class="modal-body">' +
      '<input id="custom-first" />' +
      '<select id="custom-marked" data-autofocus><option>One</option></select>' +
      '</div></div></div>' +
      '</div>';
    const modalEl = holder.firstElementChild;
    env.document.body.appendChild(modalEl);
    const modalFocus = env.loader.load('components/modal-focus');
    const modal = new env.bootstrap.Modal(modalEl);
    const returned = modalFocus.show(modal, modalEl);
    expect(returned).toBe(modal);
    expect(env.document.activeElement).toBe(modalEl.querySelector('#custom-marked'));
  });
});
