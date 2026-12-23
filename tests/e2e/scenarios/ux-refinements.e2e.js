/**
 * E2E scenario `ux-refinements` (018): the login hero zero-knowledge block
 * renders its title on a single line with the description below at 1440px,
 * and the real-browser transaction edit date picker uses themed accent/neutral
 * colours instead of browser blue.
 */
import {
  clientCrypto,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  DEFAULT_EMAIL,
} from '../lib/seed.js';

export default {
  id: 'ux-refinements',
  title: 'Login hero single-line zero-knowledge block and themed date picker colours',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await page.setViewportSize({ width: 1440, height: 900 });
    await ctx.seedSession({ auth: false, trustedDevice: false });

    const todayIso = new Date().toISOString().slice(0, 10);
    const [todayYear, todayMonth, todayDay] = todayIso.split('-').map(Number);
    const selectedDay = todayDay === 1 ? 2 : 1;
    const occurredOn =
      String(todayYear).padStart(4, '0') +
      '-' +
      String(todayMonth).padStart(2, '0') +
      '-' +
      String(selectedDay).padStart(2, '0');
    await ctx.seedTransaction(db, {
      occurredOn: occurredOn,
      title: 'Date picker fixture',
      amountMinor: -4210,
    });

    await ctx.open('#/login');
    await ctx.waitFor(page.locator('#login-form'), 'login form', { timeout: 15000 });
    await ctx.waitFor(page.locator('#auth-hero-zk'), 'login hero zero-knowledge block', { timeout: 15000 });

    const heroMetrics = await page.evaluate(() => {
      const hero = document.querySelector('.auth-hero');
      const zk = document.querySelector('#auth-hero-zk');
      const title = zk.querySelector('strong.auth-hero-zk-title');
      const text = zk.querySelector('.auth-hero-zk-text');
      const heroRect = hero.getBoundingClientRect();
      const zkRect = zk.getBoundingClientRect();
      const titleRect = title.getBoundingClientRect();
      const textRect = text.getBoundingClientRect();
      const titleStyle = getComputedStyle(title);
      const authCard = document.querySelector('.auth-card');
      return {
        hasShield: !!zk.querySelector('svg.app-icon'),
        titleText: (title.textContent || '').trim(),
        textText: (text.textContent || '').trim(),
        titleRects: title.getClientRects().length,
        titleHeight: titleRect.height,
        titleLineHeight: parseFloat(titleStyle.lineHeight),
        titleBottom: titleRect.bottom,
        textTop: textRect.top,
        textRight: textRect.right,
        zkLeft: zkRect.left,
        zkRight: zkRect.right,
        heroLeft: heroRect.left,
        heroRight: heroRect.right,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        bodyText: document.body.textContent || '',
        authCardText: authCard ? authCard.textContent || '' : '',
      };
    });

    assert.ok(heroMetrics.hasShield, 'hero zero-knowledge block keeps the shield icon');
    assert.equal(heroMetrics.titleText, 'Zero-knowledge encryption', 'hero title copy');
    assert.equal(
      heroMetrics.textText,
      "Buujai can't decrypt your Vault without your key, which is derived from your account password and Secret Key.",
      'hero description copy'
    );
    assert.equal(heroMetrics.titleRects, 1, 'hero title has a single client rect');
    assert.ok(
      heroMetrics.titleHeight <= heroMetrics.titleLineHeight * 1.5 + 1,
      'hero title height matches a single line (' +
        heroMetrics.titleHeight +
        ' vs line-height ' +
        heroMetrics.titleLineHeight +
        ')'
    );
    assert.ok(
      heroMetrics.textTop >= heroMetrics.titleBottom - 1,
      'hero description renders on a new line below the title'
    );
    assert.ok(
      heroMetrics.zkLeft >= heroMetrics.heroLeft - 1 &&
        heroMetrics.zkRight <= heroMetrics.heroRight + 1 &&
        heroMetrics.textRight <= heroMetrics.heroRight + 1,
      'hero zero-knowledge block does not overflow .auth-hero horizontally'
    );
    assert.ok(
      heroMetrics.scrollWidth <= heroMetrics.innerWidth + 1,
      'login page has no horizontal scroll at 1440px'
    );
    assert.ok(
      !heroMetrics.bodyText.includes('Your data is encrypted in your browser') &&
        !heroMetrics.bodyText.includes('Only your password and Secret Key can decrypt it'),
      'old zero-knowledge hero copy is absent'
    );
    assert.ok(
      !heroMetrics.authCardText.includes('Zero-knowledge encryption'),
      'auth card has no zero-knowledge banner'
    );
    await ctx.screenshot('login-hero');

    await page.fill('#login-email', DEFAULT_EMAIL);
    await page.fill('#login-password', FIXTURE_PASSWORD);
    await page.fill('#login-secret-key', clientCrypto.formatSecretKey(FIXED_SECRET_KEY));
    await page.click('#login-submit');
    await ctx.waitFor(
      () => document.querySelectorAll('#app-nav a').length > 0,
      'authenticated navigation after login',
      { timeout: 25000 }
    );

    await page.evaluate(() => {
      window.location.hash = '#/transactions';
    });
    await ctx.waitFor(page.locator('#bulk-delete-button'), 'transactions view', { timeout: 15000 });
    await ctx.waitFor(
      page.locator('tr[data-transaction-id] [data-action="edit-transaction"]'),
      'transaction edit action',
      { timeout: 15000 }
    );
    await page.locator('tr[data-transaction-id] [data-action="edit-transaction"]').first().click();
    await ctx.waitFor(page.locator('#transaction-edit-modal'), 'edit transaction modal', {
      timeout: 10000,
    });
    await page.locator('#edit-occurred-on-toggle').click();
    await ctx.waitFor(
      () => {
        const panel = document.querySelector('#edit-occurred-on-panel');
        return !!panel && !panel.hidden;
      },
      'date picker panel open',
      { timeout: 5000 }
    );

    const picker = await page.evaluate(() => {
      const selected = document.querySelector('#edit-occurred-on-grid .app-date-day.selected');
      const today = document.querySelector('#edit-occurred-on-grid .app-date-day.today');
      const monthSelect = document.querySelector('#edit-occurred-on-month');
      const clear = document.querySelector('#edit-occurred-on-clear');
      const panel = document.querySelector('#edit-occurred-on-panel');
      const selectedStyle = selected ? getComputedStyle(selected) : null;
      const todayStyle = today ? getComputedStyle(today) : null;
      const monthStyle = getComputedStyle(monthSelect);
      return {
        panelHidden: panel.hidden,
        monthBg: monthStyle.backgroundColor,
        monthRadius: monthStyle.borderRadius,
        selectedDate: selected ? selected.getAttribute('data-date') : null,
        selectedBg: selectedStyle ? selectedStyle.backgroundColor : null,
        selectedColor: selectedStyle ? selectedStyle.color : null,
        todayDate: today ? today.getAttribute('data-date') : null,
        todayBg: todayStyle ? todayStyle.backgroundColor : null,
        clearClasses: clear.className,
        clearText: (clear.textContent || '').trim(),
      };
    });

    assert.equal(picker.panelHidden, false, 'date picker panel is visible');
    assert.equal(picker.selectedDate, occurredOn, 'selected day matches the transaction date');
    assert.equal(picker.selectedBg, 'rgb(242, 100, 34)', 'selected day uses the accent token colour');
    assert.equal(picker.selectedColor, 'rgb(255, 255, 255)', 'selected day text uses on-accent');
    assert.notEqual(picker.selectedBg, 'rgb(13, 110, 253)', 'selected day is not browser blue');
    assert.equal(picker.todayDate, todayIso, "today's cell is marked for the local date");
    assert.equal(
      picker.todayBg,
      'rgb(248, 249, 251)',
      "today's cell uses the neutral surface-subtle background"
    );
    assert.notEqual(picker.todayBg, 'rgb(13, 110, 253)', "today's cell is not browser blue");
    assert.equal(picker.monthBg, 'rgb(248, 249, 251)', 'month select uses the app surface-subtle background');
    assert.equal(picker.monthRadius, '12px', 'month select uses the app field border radius');
    assert.ok(picker.clearClasses.includes('btn'), 'Clear is a Bootstrap button');
    assert.ok(picker.clearClasses.includes('btn-sm'), 'Clear is btn-sm');
    assert.ok(picker.clearClasses.includes('btn-outline-secondary'), 'Clear is btn-outline-secondary');
    assert.equal(picker.clearText, 'Clear', 'Clear label');
    await ctx.screenshot('date-picker');
  },
};
