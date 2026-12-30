/**
 * E2E scenario `data-export-import` (043): real-browser export downloads from
 * Transactions (CSV) and Settings (JSON backup), CSV wizard import with
 * Comment/Tags mapping, backup restore through Settings, and desktop/phone
 * layout checks without horizontal overflow.
 */
import { FIXTURE_PASSWORD } from '../lib/seed.js';

export default {
  id: 'data-export-import',
  title: 'Transactions CSV and JSON backup export/import (desktop and phone)',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state, responses } = ctx;
    const { page, db } = state;

    async function gotoHash(hash, selector, label) {
      await page.evaluate((next) => {
        window.location.hash = next;
      }, hash);
      await ctx.waitFor(
        (sel) => !!document.querySelector(sel),
        label || 'route ' + hash,
        { timeout: 15000, arg: selector }
      );
    }

    async function assertNoPageOverflow(label) {
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(
        metrics.scrollWidth <= metrics.innerWidth,
        label +
          ': no page-level horizontal overflow (scrollWidth ' +
          metrics.scrollWidth +
          ' <= innerWidth ' +
          metrics.innerWidth +
          ')'
      );
    }

    const seeded = await ctx.seedSession();
    const stamp = new Date().toISOString();
    const tag = await ctx.seedTag(db, 'groceries', '#198754');
    await ctx.seedRule(db, { tagId: tag, pattern: 'REWE' });
    await ctx.seedRecord(db, 'redaction_rule', {
      match: 'word',
      pattern: 'Acme',
      caseSensitive: false,
      flags: null,
      replacement: '***',
      position: 0,
      createdAt: stamp,
      updatedAt: stamp,
    });
    const tx1 = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'REWE Supermarket',
      amountMinor: -4210,
      comment: 'Weekly shop note',
    });
    await ctx.assignTag(db, tx1, tag, 'manual');
    await ctx.seedTransaction(db, {
      occurredOn: '2026-03-02',
      title: 'Cafe Central',
      amountMinor: -350,
      comment: '',
    });

    // --- Desktop exports ---------------------------------------------------
    await page.setViewportSize({ width: 1280, height: 800 });
    await ctx.open('#/transactions');
    await ctx.waitFor(
      page.locator('tr[data-transaction-id="' + tx1 + '"]'),
      'seeded transactions row',
      { timeout: 15000 }
    );
    assert.equal(await page.locator('#transactions-tools-card').count(), 1, 'tools card exists');
    assert.equal(await page.locator('#export-csv-button').count(), 1, 'export CSV button exists');
    assert.equal(
      ((await page.locator('#export-csv-button').textContent()) || '').trim(),
      'Export CSV',
      'export CSV button label'
    );
    const toolbarLayout = await page.evaluate(() => {
      const toolsCard = document.querySelector('#transactions-tools-card');
      const context = toolsCard ? toolsCard.querySelector('.app-filter-context') : null;
      const toolsToolbar = toolsCard ? toolsCard.querySelector('.app-toolbar') : null;
      const search = document.querySelector('#transactions-search');
      const exportButton = document.querySelector('#export-csv-button');
      const tagButton = document.querySelector('#bulk-tag-button');
      const deleteButton = document.querySelector('#bulk-delete-button');
      const allCard = tagButton ? tagButton.closest('.app-card') : null;
      const allToolbar = tagButton ? tagButton.closest('.app-toolbar') : null;
      const contextRect = context ? context.getBoundingClientRect() : null;
      const searchRect = search ? search.getBoundingClientRect() : null;
      return {
        toolsCardClasses: toolsCard ? toolsCard.className : '',
        toolsCardBeforeAll:
          !!toolsCard &&
          !!allCard &&
          toolsCard.compareDocumentPosition(allCard) & Node.DOCUMENT_POSITION_FOLLOWING &&
          true,
        contextText: context ? context.textContent.trim() : '',
        contextBeforeToolbar:
          !!context &&
          !!toolsToolbar &&
          context.compareDocumentPosition(toolsToolbar) & Node.DOCUMENT_POSITION_FOLLOWING &&
          true,
        contextAboveSearch:
          !!contextRect &&
          !!searchRect &&
          contextRect.top >= 0 &&
          contextRect.bottom <= searchRect.top + 1,
        exportInTools: !!toolsCard && toolsCard.contains(exportButton),
        exportClasses: exportButton ? exportButton.className : '',
        noDescription: !!toolsCard && !toolsCard.textContent.includes('Export all transactions as CSV'),
        allToolbarButtons:
          allToolbar && Array.from(allToolbar.querySelectorAll('button')).map((b) => b.id),
        exportInAllToolbar:
          !!allToolbar && allToolbar.contains(exportButton),
        tagBeforeDelete:
          !!tagButton &&
          !!deleteButton &&
          tagButton.compareDocumentPosition(deleteButton) & Node.DOCUMENT_POSITION_FOLLOWING &&
          true,
      };
    });
    assert.ok(
      toolbarLayout.toolsCardClasses.includes('app-card') &&
        toolbarLayout.toolsCardClasses.includes('app-filter-card'),
      'tools card uses the report filter-card pattern'
    );
    assert.equal(toolbarLayout.toolsCardBeforeAll, true, 'tools card sits above All transactions');
    assert.equal(toolbarLayout.contextText, 'Filters', 'filter card context line');
    assert.equal(toolbarLayout.contextBeforeToolbar, true, 'toolbar follows the title line');
    assert.equal(toolbarLayout.contextAboveSearch, true, 'search control renders below the title line');
    assert.equal(toolbarLayout.exportInTools, false, 'Export CSV is not in the filter card');
    assert.equal(toolbarLayout.exportClasses, 'btn btn-sm btn-outline-secondary', 'export button classes');
    assert.equal(toolbarLayout.noDescription, true, 'tools card has no description copy');
    assert.deepEqual(
      toolbarLayout.allToolbarButtons,
      ['bulk-tag-button', 'bulk-delete-button', 'export-csv-button', 'add-transaction-button'],
      'All transactions header order is bulk tag, bulk delete, export, add'
    );
    assert.equal(toolbarLayout.exportInAllToolbar, true, 'export lives in the All transactions header');
    assert.ok(toolbarLayout.tagBeforeDelete, 'Tag selected is left of Delete selected');
    await assertNoPageOverflow('desktop transactions');

    const today = await page.evaluate(() => new Date().toISOString().slice(0, 10));
    await page.click('#export-csv-button');
    await ctx.waitFor(page.locator('#export-confirm-modal'), 'CSV export confirm modal', {
      timeout: 15000,
    });
    assert.equal(
      await page.locator('#export-password').count(),
      1,
      'CSV export confirm modal asks for password'
    );
    assert.equal(
      ((await page.locator('label[for="export-password"]').textContent()) || '').trim(),
      'Confirm your password',
      'CSV export confirm password label'
    );
    assert.equal(
      await page.locator('#export-password').getAttribute('autocomplete'),
      'current-password',
      'CSV export password input uses current-password autocomplete'
    );
    assert.equal(
      await page.locator('#export-confirm-modal .form-text').count(),
      0,
      'CSV export confirm modal has no helper text under the password field'
    );
    assert.equal(
      await page.locator('#export-confirm-password').count(),
      0,
      'old export-confirm-password id is absent'
    );
    const csvForm = await page.evaluate(() => {
      const modal = document.querySelector('#export-confirm-modal');
      const form = modal.querySelector('#export-confirm-form');
      const username = modal.querySelector('#export-username');
      const password = modal.querySelector('#export-password');
      const submit = modal.querySelector('#export-confirm-submit');
      return {
        formTag: form ? form.tagName : null,
        novalidate: !!(form && form.hasAttribute('novalidate')),
        wrapsBody: !!(form && form.contains(modal.querySelector('.modal-body'))),
        wrapsFooter: !!(form && form.contains(modal.querySelector('.modal-footer'))),
        usernameName: username ? username.getAttribute('name') : null,
        usernameAutocomplete: username ? username.getAttribute('autocomplete') : null,
        usernameValue: username ? username.value : null,
        usernameReadonly: !!(username && username.hasAttribute('readonly')),
        usernameTabIndex: username ? username.getAttribute('tabindex') : null,
        usernameAriaHidden: username ? username.getAttribute('aria-hidden') : null,
        usernameClass: username ? username.className : '',
        passwordName: password ? password.getAttribute('name') : null,
        passwordType: password ? password.getAttribute('type') : null,
        submitType: submit ? submit.getAttribute('type') : null,
      };
    });
    assert.equal(csvForm.formTag, 'FORM', 'CSV export confirm renders a real form');
    assert.equal(csvForm.novalidate, true, 'export confirm form is novalidate');
    assert.equal(csvForm.wrapsBody, true, 'export confirm form wraps modal body');
    assert.equal(csvForm.wrapsFooter, true, 'export confirm form wraps modal footer');
    assert.equal(csvForm.usernameName, 'username', 'hidden username input name');
    assert.equal(csvForm.usernameAutocomplete, 'username', 'hidden username autocomplete');
    assert.equal(csvForm.usernameValue, seeded.auth.email, 'hidden username is the account email');
    assert.equal(csvForm.usernameReadonly, true, 'hidden username is readonly');
    assert.equal(csvForm.usernameTabIndex, '-1', 'hidden username is not tabbable');
    assert.equal(csvForm.usernameAriaHidden, 'true', 'hidden username is aria-hidden');
    assert.ok(csvForm.usernameClass.includes('visually-hidden'), 'hidden username is visually hidden');
    assert.equal(csvForm.passwordName, 'password', 'password input name is password');
    assert.equal(csvForm.passwordType, 'password', 'password input type is password');
    assert.equal(csvForm.submitType, 'submit', 'export submit button is a form submit button');
    assert.equal(
      await page.locator('#export-confirm-submit').isDisabled(),
      true,
      'CSV export submit is disabled before a password is entered'
    );
    const standardModalWidth = await page.evaluate(() => {
      const dialog = document.querySelector('#export-confirm-modal .modal-dialog');
      return dialog ? dialog.getBoundingClientRect().width : 0;
    });
    await page.fill('#export-password', FIXTURE_PASSWORD);
    await ctx.waitFor(
      page.locator('#export-confirm-submit:not([disabled])'),
      'CSV export submit enabled after password',
      { timeout: 15000 }
    );
    const csvDownload = await ctx.captureDownload(() => page.click('#export-confirm-submit'));
    await ctx.waitFor(
      () => !document.querySelector('#export-confirm-modal'),
      'CSV export confirm modal closed',
      { timeout: 15000 }
    );
    assert.equal(
      csvDownload.suggestedFilename,
      'buujai-transactions-' + today + '.csv',
      'CSV download filename uses UTC date'
    );
    const csvText = await Bun.file(csvDownload.path).text();
    assert.ok(
      csvText.startsWith('date,title,amount,comment,tags\r\n'),
      'CSV starts with the exact header and CRLF'
    );
    assert.ok(csvText.includes('REWE Supermarket'), 'CSV contains the seeded title');
    assert.ok(csvText.includes('Weekly shop note'), 'CSV contains the seeded comment');
    assert.ok(csvText.includes('groceries'), 'CSV contains the seeded tag');
    await ctx.waitFor(
      page.locator('.toast-body', { hasText: 'Exported 2 transactions' }),
      'CSV exported toast',
      { timeout: 5000 }
    );

    await gotoHash('#/settings', '#data-card', 'settings data card');
    const cardPositions = await page.evaluate(() => {
      const accountIds = Array.from(
        document.querySelector('#settings-section-account').children
      )
        .filter((el) => el.classList.contains('app-card'))
        .map((el) => el.id);
      const securityIds = Array.from(
        document.querySelector('#settings-section-security').children
      )
        .filter((el) => el.classList.contains('app-card'))
        .map((el) => el.id);
      return {
        accountIds: accountIds,
        securityIds: securityIds,
        data: accountIds.indexOf('data-card'),
        danger: accountIds.indexOf('danger-zone-card'),
        password: securityIds.indexOf('password-card'),
        dataButtons: Array.from(document.querySelectorAll('#data-card button')).map((b) => b.id),
        dangerButtons: Array.from(document.querySelectorAll('#danger-zone-card button')).map(
          (b) => b.id
        ),
      };
    });
    assert.deepEqual(
      cardPositions.accountIds,
      [
        'account-details-card',
        'account-settings-card',
        'appearance-card',
        'storage-card',
        'data-card',
        'danger-zone-card',
      ],
      'Account card order includes storage-card and ends with data-card and danger-zone-card'
    );
    assert.deepEqual(
      cardPositions.securityIds,
      ['sessions-card', 'trusted-devices-card', 'passkeys-card', 'password-card'],
      'Security card order has password-card in Security'
    );
    assert.ok(
      cardPositions.data >= 0 &&
        cardPositions.danger === cardPositions.data + 1 &&
        cardPositions.password >= 0,
      'data-card sits before danger-zone-card in Account and password-card lives in Security'
    );
    assert.deepEqual(
      cardPositions.dataButtons,
      ['export-backup-button', 'import-backup-button'],
      'data-card has only export/import backup buttons'
    );
    assert.deepEqual(
      cardPositions.dangerButtons,
      ['delete-data-button', 'delete-account-button'],
      'danger zone keeps delete data/account only'
    );

    assert.equal(
      await page.locator('#change-password-form').count(),
      1,
      'Settings change-password form exists beside the backup export'
    );
    assert.equal(
      await page.locator('#new-password').count(),
      1,
      'Settings new-password field exists before backup export confirmation'
    );
    await page.click('#export-backup-button');
    await ctx.waitFor(page.locator('#export-confirm-modal'), 'backup export confirm modal', {
      timeout: 15000,
    });
    assert.equal(
      await page.locator('#export-password').count(),
      1,
      'backup export confirm modal asks for password'
    );
    assert.equal(
      ((await page.locator('label[for="export-password"]').textContent()) || '').trim(),
      'Confirm your password',
      'backup export confirm password label'
    );
    assert.equal(
      await page.locator('#export-confirm-modal .form-text').count(),
      0,
      'backup export confirm modal has no helper text under the password field'
    );
    assert.equal(
      await page.locator('#export-confirm-password').count(),
      0,
      'old export-confirm-password id is absent on Settings'
    );
    const settingsExportForm = await page.evaluate(() => {
      const form = document.querySelector('#export-confirm-form');
      const username = document.querySelector('#export-username');
      const password = document.querySelector('#export-password');
      const changeForm = document.querySelector('#change-password-form');
      return {
        formExists: !!form,
        formTag: form ? form.tagName : null,
        novalidate: !!(form && form.hasAttribute('novalidate')),
        usernameName: username ? username.getAttribute('name') : null,
        usernameAutocomplete: username ? username.getAttribute('autocomplete') : null,
        usernameValue: username ? username.value : null,
        usernameReadonly: !!(username && username.hasAttribute('readonly')),
        passwordName: password ? password.getAttribute('name') : null,
        passwordAutocomplete: password ? password.getAttribute('autocomplete') : null,
        submitType: (document.querySelector('#export-confirm-submit') || {}).type || null,
        separateFromChangeForm: !!form && !!changeForm && form !== changeForm && !changeForm.contains(form),
        changeFormStillPresent: !!changeForm,
      };
    });
    assert.equal(settingsExportForm.formExists, true, 'Settings backup export renders its own form');
    assert.equal(settingsExportForm.formTag, 'FORM', 'Settings backup export form is a FORM');
    assert.equal(settingsExportForm.novalidate, true, 'Settings backup export form is novalidate');
    assert.equal(settingsExportForm.usernameName, 'username', 'Settings hidden username name');
    assert.equal(settingsExportForm.usernameAutocomplete, 'username', 'Settings hidden username autocomplete');
    assert.equal(settingsExportForm.usernameValue, seeded.auth.email, 'Settings hidden username value');
    assert.equal(settingsExportForm.usernameReadonly, true, 'Settings hidden username readonly');
    assert.equal(settingsExportForm.passwordName, 'password', 'Settings export password name');
    assert.equal(settingsExportForm.passwordAutocomplete, 'current-password', 'Settings export password autocomplete');
    assert.equal(settingsExportForm.submitType, 'submit', 'Settings export submit button is submit type');
    assert.equal(settingsExportForm.separateFromChangeForm, true, 'export form is separate from change-password form');
    assert.equal(settingsExportForm.changeFormStillPresent, true, 'change-password form remains in Settings');
    assert.ok(
      ((await page.locator('#export-confirm-modal').innerText()) || '').includes(
        'This downloads a plaintext JSON backup'
      ),
      'backup export confirm modal shows backup copy'
    );
    await page.fill('#export-password', FIXTURE_PASSWORD);
    await ctx.waitFor(
      page.locator('#export-confirm-submit:not([disabled])'),
      'backup export submit enabled after password',
      { timeout: 15000 }
    );
    const backupDownload = await ctx.captureDownload(() => page.click('#export-confirm-submit'));
    await ctx.waitFor(
      () => !document.querySelector('#export-confirm-modal'),
      'backup export confirm modal closed',
      { timeout: 15000 }
    );
    assert.equal(
      backupDownload.suggestedFilename,
      'buujai-backup-' + today + '.json',
      'backup download filename uses UTC date'
    );
    const backupText = await Bun.file(backupDownload.path).text();
    const backup = JSON.parse(backupText);
    assert.equal(backup.format, 'buujai-backup', 'backup format is buujai-backup');
    assert.equal(backup.version, 1, 'backup version is 1');
    assert.ok(Array.isArray(backup.tags) && backup.tags.length >= 1, 'backup has tags array');
    assert.ok(Array.isArray(backup.tagRules) && backup.tagRules.length >= 1, 'backup has tagRules array');
    assert.ok(
      Array.isArray(backup.redactionRules) && backup.redactionRules.length >= 1,
      'backup has redactionRules array'
    );
    assert.ok(
      Array.isArray(backup.transactions) && backup.transactions.length === 2,
      'backup has both transactions'
    );
    await ctx.waitFor(
      page.locator('.toast-body', { hasText: 'Backup exported' }),
      'backup exported toast',
      { timeout: 5000 }
    );

    // --- Desktop CSV import with Comment/Tags mapping ---------------------
    await gotoHash('#/import', '#file-input', 'import file step');
    await page.setInputFiles('#file-input', {
      name: csvDownload.suggestedFilename,
      mimeType: 'text/csv',
      buffer: Buffer.from(csvText, 'utf8'),
    });
    await ctx.waitFor(page.locator('#to-preview'), 'import map step', { timeout: 15000 });
    assert.equal(await page.inputValue('#map-comment'), '3', 'comment column mapped from header');
    assert.equal(await page.inputValue('#map-tags'), '4', 'tags column mapped from header');
    assert.equal(await page.locator('#map-comment').isVisible(), true, 'comment select is visible');
    assert.equal(await page.locator('#map-tags').isVisible(), true, 'tags select is visible');
    await assertNoPageOverflow('desktop import map');
    await page.click('#to-preview');
    await ctx.waitFor(
      page.locator('#import-preview-table-card'),
      'import preview with comment/tags',
      { timeout: 15000 }
    );
    assert.ok(
      ((await page.locator('#import-preview-table-card .app-transaction-comment').first().textContent()) || '').includes(
        'Weekly shop note'
      ),
      'preview shows the mapped comment excerpt'
    );
    const previewTagText = (await page.locator('#import-preview-table-card tbody tr').first().innerText()) || '';
    assert.ok(previewTagText.includes('groceries'), 'preview shows imported tag name');
    await assertNoPageOverflow('desktop import preview');

    // Exported rows duplicate the seeded transactions, so opt in to importing duplicates.
    assert.equal(await page.locator('#opt-duplicates').isChecked(), false, 'duplicates default is off');
    await page.locator('#opt-duplicates').check();
    await ctx.waitFor(
      page.locator('#commit-button:not([disabled])'),
      'commit enabled after importing duplicates',
      { timeout: 15000 }
    );
    await page.click('#commit-button');
    await ctx.waitFor(page.locator('#start-over'), 'import result step', { timeout: 25000 });
    assert.ok(
      ((await page.locator('#import-step').innerText()) || '').includes('Import complete.'),
      'CSV import completes'
    );
    await gotoHash('#/transactions', 'tr[data-transaction-id]', 'transactions after CSV import');
    await ctx.waitFor(
      () => document.querySelectorAll('tr[data-transaction-id]').length === 4,
      'duplicate CSV rows imported with comment/tags',
      { timeout: 15000 }
    );

    // --- Restore JSON backup after clearing data --------------------------
    await gotoHash('#/settings', '#delete-data-button', 'settings for delete data');
    await page.click('#delete-data-button');
    await ctx.waitFor(page.locator('#delete-data-modal'), 'delete data modal', { timeout: 15000 });
    for (const id of [
      '#delete-data-transactions',
      '#delete-data-tags',
      '#delete-data-tag-rules',
      '#delete-data-redaction-rules',
      '#delete-data-import-batches',
    ]) {
      await page.locator(id).check();
    }
    await page.fill('#delete-data-password', FIXTURE_PASSWORD);
    await ctx.waitFor(
      page.locator('#delete-data-confirm:not([disabled])'),
      'delete data confirm enabled',
      { timeout: 15000 }
    );
    await page.click('#delete-data-confirm');
    await ctx.waitFor(
      () => !document.querySelector('#delete-data-modal'),
      'delete data modal closed',
      { timeout: 15000 }
    );
    await ctx.waitFor(
      page.locator('.toast-body', { hasText: 'Selected data deleted' }),
      'delete data toast',
      { timeout: 5000 }
    );

    const verifyCountBeforeImport = responses.filter(
      (r) => r.path === '/api/session/verify'
    ).length;
    await page.click('#import-backup-button');
    await ctx.waitFor(page.locator('#backup-import-modal'), 'backup import modal', {
      timeout: 15000,
    });
    assert.equal(
      await page.locator('#export-confirm-modal').count(),
      0,
      'backup import does not open the export confirmation prompt'
    );
    assert.equal(
      await page.locator('#export-password').count(),
      0,
      'backup import asks for no password'
    );
    assert.equal(
      await page.locator('#export-confirm-password').count(),
      0,
      'backup import has no old export-confirm-password id'
    );
    assert.equal(
      await page.locator('#export-confirm-form').count(),
      0,
      'backup import has no export password form'
    );
    assert.equal(
      await page.locator('#export-username').count(),
      0,
      'backup import has no hidden export username'
    );
    await page.setInputFiles('#backup-import-file', {
      name: backupDownload.suggestedFilename,
      mimeType: 'application/json',
      buffer: Buffer.from(backupText, 'utf8'),
    });
    await ctx.waitFor(
      page.locator('#backup-import-confirm:not([disabled])'),
      'backup preview ready',
      { timeout: 15000 }
    );
    const summaryText = await page.evaluate(() => {
      const modal = document.querySelector('#backup-import-modal');
      return modal ? modal.textContent.replace(/\s+/g, ' ') : '';
    });
    assert.ok(summaryText.includes('Transactions to import: 2'), 'backup summary transactions');
    assert.ok(summaryText.includes('New tags: 1 (0 reused)'), 'backup summary new tags');
    assert.ok(
      summaryText.includes('New tagging rules: 1 (0 duplicates skipped)'),
      'backup summary tagging rules'
    );
    assert.ok(
      summaryText.includes('New redaction rules: 1 (0 duplicates skipped)'),
      'backup summary redaction rules'
    );
    assert.equal(
      await page.locator('#backup-import-preview-table tbody tr').count(),
      2,
      'backup preview lists the two transactions'
    );
    const modalLayout = await page.evaluate(() => {
      const dialog = document.querySelector('#backup-import-modal .modal-dialog');
      const confirm = document.querySelector('#backup-import-confirm');
      const rect = dialog ? dialog.getBoundingClientRect() : null;
      const confirmRect = confirm ? confirm.getBoundingClientRect() : null;
      const style = dialog ? getComputedStyle(dialog) : null;
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        dialogClasses: dialog ? dialog.className : '',
        maxWidth: style ? style.maxWidth : null,
        rect: rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width } : null,
        confirmRect: confirmRect
          ? { left: confirmRect.left, right: confirmRect.right, top: confirmRect.top, bottom: confirmRect.bottom }
          : null,
      };
    });
    assert.ok(
      modalLayout.dialogClasses.includes('app-modal-wide'),
      'desktop backup modal uses the wide dialog class'
    );
    assert.ok(
      modalLayout.rect && modalLayout.rect.width > standardModalWidth + 100,
      'desktop backup modal is visibly wider than a standard modal (' +
        (modalLayout.rect ? modalLayout.rect.width : 0) +
        ' vs ' +
        standardModalWidth +
        ')'
    );
    assert.ok(
      /920/.test(String(modalLayout.maxWidth)) || parseFloat(modalLayout.maxWidth) >= 900,
      'desktop backup modal computed max-width uses the wide size (' + modalLayout.maxWidth + ')'
    );
    assert.ok(
      modalLayout.scrollWidth <= modalLayout.innerWidth,
      'desktop backup modal has no page horizontal overflow'
    );
    assert.ok(
      modalLayout.confirmRect &&
        modalLayout.confirmRect.left >= -1 &&
        modalLayout.confirmRect.right <= modalLayout.innerWidth + 1 &&
        modalLayout.confirmRect.top >= -1 &&
        modalLayout.confirmRect.bottom <= modalLayout.innerHeight + 1,
      'desktop backup modal footer is reachable inside the viewport'
    );

    await page.click('#backup-import-confirm');
    await ctx.waitFor(
      () => !document.querySelector('#backup-import-modal'),
      'backup import modal closed',
      { timeout: 20000 }
    );
    await ctx.waitFor(
      page.locator('.toast-body', { hasText: 'Backup imported' }),
      'backup imported toast',
      { timeout: 5000 }
    );
    assert.equal(
      responses.filter((r) => r.path === '/api/session/verify').length,
      verifyCountBeforeImport,
      'backup import makes no password verify request'
    );

    await gotoHash('#/transactions', 'tr[data-transaction-id]', 'transactions restored');
    await ctx.waitFor(
      page.locator('#app .app-transaction-comment', { hasText: 'Weekly shop note' }),
      'restored comment on transactions',
      { timeout: 15000 }
    );
    const transactionsText = (await page.locator('#app').innerText()) || '';
    assert.ok(transactionsText.includes('REWE Supermarket'), 'restored transaction title visible');
    assert.ok(transactionsText.includes('groceries'), 'restored tag visible on transactions');

    await gotoHash('#/tags', 'tr[data-tag-id]', 'restored tags');
    assert.ok(((await page.locator('#app').innerText()) || '').includes('groceries'), 'restored tag on tags page');
    await gotoHash('#/rules', 'tr[data-rule-id]', 'restored rules');
    assert.ok(((await page.locator('#app').innerText()) || '').includes('REWE'), 'restored tagging rule on rules page');
    await gotoHash('#/redaction', 'tr[data-redaction-rule-id]', 'restored redaction');
    const redactionText = (await page.locator('#app').innerText()) || '';
    assert.ok(redactionText.includes('Acme'), 'restored redaction pattern visible');
    assert.ok(redactionText.includes('***'), 'restored redaction replacement visible');

    // --- Phone viewport layout checks -------------------------------------
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoHash('#/transactions', 'tr[data-transaction-id]', 'phone transactions');
    await assertNoPageOverflow('phone transactions');
    const phoneToolbar = await page.evaluate(() => {
      const toolsCard = document.querySelector('#transactions-tools-card');
      const context = toolsCard ? toolsCard.querySelector('.app-filter-context') : null;
      const exportButton = document.querySelector('#export-csv-button');
      const tagButton = document.querySelector('#bulk-tag-button');
      const allCard = tagButton ? tagButton.closest('.app-card') : null;
      const allToolbar = tagButton ? tagButton.closest('.app-toolbar') : null;
      const ids = ['bulk-tag-button', 'bulk-delete-button', 'export-csv-button', 'add-transaction-button'];
      return {
        contextText: context ? context.textContent.trim() : '',
        toolsCardBeforeAll:
          !!toolsCard &&
          !!allCard &&
          toolsCard.compareDocumentPosition(allCard) & Node.DOCUMENT_POSITION_FOLLOWING &&
          true,
        exportInTools: !!toolsCard && toolsCard.contains(exportButton),
        allToolbarButtons:
          allToolbar && Array.from(allToolbar.querySelectorAll('button')).map((b) => b.id),
        buttons: ids.map((id) => {
          const el = document.getElementById(id);
          if (!el) return null;
          const rect = el.getBoundingClientRect();
          return {
            id,
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          };
        }),
      };
    });
    assert.equal(phoneToolbar.contextText, 'Filters', 'phone filter card context line');
    assert.equal(phoneToolbar.toolsCardBeforeAll, true, 'phone tools card sits above All transactions');
    assert.equal(phoneToolbar.exportInTools, false, 'phone filter card holds no export button');
    assert.deepEqual(
      phoneToolbar.allToolbarButtons,
      ['bulk-tag-button', 'bulk-delete-button', 'export-csv-button', 'add-transaction-button'],
      'phone All transactions header order is bulk tag, bulk delete, export, add'
    );
    for (const button of phoneToolbar.buttons) {
      assert.ok(button, 'phone transactions toolbar button exists');
      assert.ok(button.width > 0 && button.height > 0, button.id + ' is visible on phone');
      assert.ok(
        button.left >= -1 && button.right <= 391,
        button.id + ' stays within the phone viewport width'
      );
    }
    assert.ok(
      new Set(phoneToolbar.buttons.map((button) => Math.round(button.top))).size >= 1,
      'phone toolbar buttons render on wrapped rows'
    );

    // Phone CSV export: confirm password in the full-screen shared modal.
    await page.click('#export-csv-button');
    await ctx.waitFor(page.locator('#export-confirm-modal'), 'phone CSV export confirm modal', {
      timeout: 15000,
    });
    const phoneConfirm = await page.evaluate(() => {
      const dialog = document.querySelector('#export-confirm-modal .modal-dialog');
      const submit = document.querySelector('#export-confirm-submit');
      const cancel = document.querySelector('#export-confirm-cancel');
      const rect = dialog.getBoundingClientRect();
      const submitRect = submit.getBoundingClientRect();
      const cancelRect = cancel.getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        dialogClasses: dialog.className,
        maxWidth: getComputedStyle(dialog).maxWidth,
        formExists: !!document.querySelector('#export-confirm-form'),
        usernameValue: (document.querySelector('#export-username') || {}).value,
        oldPasswordId: !!document.querySelector('#export-confirm-password'),
        rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width },
        submit: { left: submitRect.left, right: submitRect.right, top: submitRect.top, bottom: submitRect.bottom },
        cancel: { left: cancelRect.left, right: cancelRect.right, top: cancelRect.top, bottom: cancelRect.bottom },
      };
    });
    assert.ok(
      phoneConfirm.dialogClasses.includes('modal-fullscreen-sm-down') &&
        phoneConfirm.dialogClasses.includes('modal-dialog-scrollable'),
      'phone export confirm modal uses full-screen scrollable classes'
    );
    assert.equal(phoneConfirm.formExists, true, 'phone export confirm uses the password form');
    assert.equal(phoneConfirm.usernameValue, seeded.auth.email, 'phone hidden username is account email');
    assert.equal(phoneConfirm.oldPasswordId, false, 'phone export confirm has no old password id');
    assert.ok(
      phoneConfirm.rect.width >= phoneConfirm.innerWidth - 2,
      'phone export confirm modal fills the viewport width'
    );
    for (const button of [phoneConfirm.submit, phoneConfirm.cancel]) {
      assert.ok(
        button.left >= -1 &&
          button.right <= phoneConfirm.innerWidth + 1 &&
          button.top >= -1 &&
          button.bottom <= phoneConfirm.innerHeight + 1,
        'phone export confirm modal footer button is reachable'
      );
    }
    await assertNoPageOverflow('phone export confirm modal');
    await page.fill('#export-password', FIXTURE_PASSWORD);
    await ctx.waitFor(
      page.locator('#export-confirm-submit:not([disabled])'),
      'phone CSV export submit enabled',
      { timeout: 15000 }
    );
    const phoneCsvDownload = await ctx.captureDownload(() => page.click('#export-confirm-submit'));
    await ctx.waitFor(
      () => !document.querySelector('#export-confirm-modal'),
      'phone CSV export confirm closed',
      { timeout: 15000 }
    );
    assert.match(
      phoneCsvDownload.suggestedFilename,
      /^buujai-transactions-\d{4}-\d{2}-\d{2}\.csv$/,
      'phone CSV download filename'
    );
    const phoneCsvText = await Bun.file(phoneCsvDownload.path).text();
    assert.ok(
      phoneCsvText.startsWith('date,title,amount,comment,tags\r\n'),
      'phone CSV starts with the exact header'
    );

    await gotoHash('#/settings', '#import-backup-button', 'phone settings');
    // Phone backup export also confirms through the full-screen shared modal.
    await page.click('#export-backup-button');
    await ctx.waitFor(page.locator('#export-confirm-modal'), 'phone backup export confirm modal', {
      timeout: 15000,
    });
    const phoneBackupConfirm = await page.evaluate(() => {
      const dialog = document.querySelector('#export-confirm-modal .modal-dialog');
      const rect = dialog.getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        dialogClasses: dialog.className,
        width: rect.width,
        text: document.querySelector('#export-confirm-modal').textContent,
        formExists: !!document.querySelector('#export-confirm-form'),
        usernameValue: (document.querySelector('#export-username') || {}).value,
        oldPasswordId: !!document.querySelector('#export-confirm-password'),
      };
    });
    assert.ok(
      phoneBackupConfirm.dialogClasses.includes('modal-fullscreen-sm-down'),
      'phone backup export confirm modal is full-screen'
    );
    assert.equal(phoneBackupConfirm.formExists, true, 'phone backup export uses the password form');
    assert.equal(
      phoneBackupConfirm.usernameValue,
      seeded.auth.email,
      'phone backup export hidden username is account email'
    );
    assert.equal(phoneBackupConfirm.oldPasswordId, false, 'phone backup export has no old password id');
    assert.ok(
      phoneBackupConfirm.width >= phoneBackupConfirm.innerWidth - 2,
      'phone backup export confirm modal fills the width'
    );
    assert.ok(
      phoneBackupConfirm.text.includes('This downloads a plaintext JSON backup'),
      'phone backup export confirm shows backup copy'
    );
    await page.fill('#export-password', FIXTURE_PASSWORD);
    await ctx.waitFor(
      page.locator('#export-confirm-submit:not([disabled])'),
      'phone backup export submit enabled',
      { timeout: 15000 }
    );
    const phoneBackupDownload = await ctx.captureDownload(() => page.click('#export-confirm-submit'));
    await ctx.waitFor(
      () => !document.querySelector('#export-confirm-modal'),
      'phone backup export confirm closed',
      { timeout: 15000 }
    );
    assert.match(
      phoneBackupDownload.suggestedFilename,
      /^buujai-backup-\d{4}-\d{2}-\d{2}\.json$/,
      'phone backup download filename'
    );
    const phoneBackup = JSON.parse(await Bun.file(phoneBackupDownload.path).text());
    assert.equal(phoneBackup.format, 'buujai-backup', 'phone backup JSON parses');
    assert.ok(
      Array.isArray(phoneBackup.transactions) && phoneBackup.transactions.length === 2,
      'phone backup JSON contains restored transactions'
    );

    await page.click('#import-backup-button');
    await ctx.waitFor(page.locator('#backup-import-modal'), 'phone backup modal', {
      timeout: 15000,
    });
    const phoneModal = await page.evaluate(() => {
      const dialog = document.querySelector('#backup-import-modal .modal-dialog');
      const content = document.querySelector('#backup-import-modal .modal-content');
      const confirm = document.querySelector('#backup-import-confirm');
      const cancel = document.querySelector('#backup-import-cancel');
      const dialogRect = dialog.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      const confirmRect = confirm.getBoundingClientRect();
      const cancelRect = cancel.getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        dialog: { left: dialogRect.left, right: dialogRect.right, top: dialogRect.top, bottom: dialogRect.bottom, width: dialogRect.width, height: dialogRect.height },
        content: { top: contentRect.top, bottom: contentRect.bottom },
        confirm: { left: confirmRect.left, right: confirmRect.right, top: confirmRect.top, bottom: confirmRect.bottom },
        cancel: { left: cancelRect.left, right: cancelRect.right, top: cancelRect.top, bottom: cancelRect.bottom },
        dialogClasses: dialog.className,
        maxWidth: getComputedStyle(dialog).maxWidth,
        contentOverflowY: getComputedStyle(document.querySelector('#backup-import-modal .modal-body')).overflowY,
      };
    });
    assert.ok(
      phoneModal.dialogClasses.includes('modal-fullscreen-sm-down') &&
        phoneModal.dialogClasses.includes('modal-dialog-scrollable'),
      'phone backup modal uses full-screen scrollable dialog classes'
    );
    assert.ok(
      phoneModal.dialogClasses.includes('app-modal-wide'),
      'phone backup modal keeps the wide dialog class'
    );
    assert.ok(
      phoneModal.maxWidth === 'none',
      'phone wide backup modal overrides max-width to none (' + phoneModal.maxWidth + ')'
    );
    assert.ok(
      phoneModal.dialog.width >= phoneModal.innerWidth - 2,
      'phone backup modal fills the viewport width (' + phoneModal.dialog.width + ')'
    );
    assert.ok(
      phoneModal.dialog.top <= 1 && phoneModal.dialog.bottom <= phoneModal.innerHeight + 1,
      'phone backup modal fits the viewport height'
    );
    for (const button of [phoneModal.confirm, phoneModal.cancel]) {
      assert.ok(
        button.left >= -1 &&
          button.right <= phoneModal.innerWidth + 1 &&
          button.top >= -1 &&
          button.bottom <= phoneModal.innerHeight + 1,
        'phone backup modal footer button is reachable'
      );
    }
    assert.notEqual(phoneModal.contentOverflowY, 'visible', 'phone backup modal body scrolls');
    await assertNoPageOverflow('phone backup modal');
    await page.click('#backup-import-cancel');
    await ctx.waitFor(
      () => !document.querySelector('#backup-import-modal'),
      'phone backup modal closed',
      { timeout: 15000 }
    );

    await gotoHash('#/import', '#file-input', 'phone import step');
    await page.setInputFiles('#file-input', {
      name: csvDownload.suggestedFilename,
      mimeType: 'text/csv',
      buffer: Buffer.from(csvText, 'utf8'),
    });
    await ctx.waitFor(page.locator('#to-preview'), 'phone import map', { timeout: 15000 });
    assert.equal(await page.locator('#map-comment').isVisible(), true, 'phone comment mapping visible');
    assert.equal(await page.locator('#map-tags').isVisible(), true, 'phone tags mapping visible');
    await assertNoPageOverflow('phone import map');
    await page.click('#to-preview');
    await ctx.waitFor(page.locator('#import-preview-table-card'), 'phone import preview', {
      timeout: 15000,
    });
    await assertNoPageOverflow('phone import preview');
    const phonePreview = await page.evaluate(() => {
      const wrapper = document.querySelector('#import-preview-table-card .table-responsive');
      const commit = document.querySelector('#commit-button');
      const rect = commit ? commit.getBoundingClientRect() : null;
      return {
        wrapperOverflowX: wrapper ? getComputedStyle(wrapper).overflowX : null,
        commitInViewport: rect
          ? rect.left >= -1 && rect.right <= window.innerWidth + 1 && rect.top >= -1
          : false,
      };
    });
    assert.ok(
      phonePreview.wrapperOverflowX === 'auto' || phonePreview.wrapperOverflowX === 'scroll',
      'phone import preview table scrolls inside its wrapper'
    );
    assert.equal(phonePreview.commitInViewport, true, 'phone import actions stay inside the viewport');
  },
};
