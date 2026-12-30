/**
 * E2E scenario `theme-dark-mode`: real browser prefers-color-scheme dark theme
 * (dark tokens, readable ink, dark Chart.js palette on a real canvas) and the
 * Settings override back to light.
 */
export default {
  id: 'theme-dark-mode',
  title: 'Dark theme follows OS colour scheme with dark tokens and chart palette; Settings switches to light',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await ctx.seedSession();
    await ctx.seedTransaction(db, {
      occurredOn: '2026-12-05',
      title: 'Dark mode groceries',
      amountMinor: -4210,
    });
    await ctx.seedTransaction(db, {
      occurredOn: '2026-12-12',
      title: 'Dark mode cafe',
      amountMinor: -1250,
    });

    // Simulate a browser launched with colorScheme: 'dark' and no stored pref.
    await page.emulateMedia({ colorScheme: 'dark' });
    await ctx.open('#/reports/2026');
    await ctx.waitFor(page.locator('#report-context'), 'yearly report loaded', { timeout: 15000 });
    await ctx.waitFor(page.locator('#monthly-bar'), 'monthly bar chart canvas', { timeout: 15000 });

    const themeAttr = await page.evaluate(() =>
      document.documentElement.getAttribute('data-bs-theme')
    );
    assert.equal(themeAttr, 'dark', 'html[data-bs-theme] is dark from prefers-color-scheme');

    const colors = await page.evaluate(() => {
      const card = document.querySelector('#monthly-spending-card');
      const bodyStyle = getComputedStyle(document.body);
      const cardStyle = getComputedStyle(card);
      return {
        bodyBg: bodyStyle.backgroundColor,
        bodyColor: bodyStyle.color,
        cardBg: cardStyle.backgroundColor,
        bgToken: getComputedStyle(document.documentElement).getPropertyValue('--buu-bg').trim(),
      };
    });
    assert.equal(colors.bodyBg, 'rgb(18, 20, 24)', 'body background is dark #121418');
    assert.equal(colors.bodyColor, 'rgb(242, 244, 247)', 'body ink is light #f2f4f7');
    assert.equal(colors.cardBg, 'rgb(27, 30, 36)', 'card background is dark #1b1e24');
    assert.equal(colors.bgToken, '#121418', 'dark --buu-bg token is active');

    // Real Chart.js canvas: painted with non-transparent pixels including the
    // dark palette expense colour (#ff8a50).
    await ctx.waitFor(
      () => {
        const canvas = document.querySelector('#monthly-bar');
        if (!canvas || !(canvas.width > 0 && canvas.height > 0)) return false;
        const context2d = canvas.getContext('2d');
        if (!context2d) return false;
        const pixels = context2d.getImageData(0, 0, canvas.width, canvas.height).data;
        let painted = 0;
        let darkOrange = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] > 0) painted++;
          const r = pixels[i];
          const g = pixels[i + 1];
          const b = pixels[i + 2];
          if (pixels[i + 3] > 200 && r >= 200 && g >= 90 && g <= 190 && b <= 140) darkOrange++;
        }
        return painted > 100 && darkOrange > 20;
      },
      'report canvas has dark palette pixels (#ff8a50)',
      { timeout: 20000 }
    );

    // Override the theme to light in Settings.
    await ctx.open('#/settings');
    await ctx.waitFor(page.locator('#theme-select'), 'appearance theme select', { timeout: 15000 });
    await page.selectOption('#theme-select', 'light');
    await ctx.waitFor(
      () =>
        document.documentElement.getAttribute('data-bs-theme') === 'light' &&
        getComputedStyle(document.body).backgroundColor === 'rgb(244, 245, 247)',
      'light theme applied in Settings',
      { timeout: 10000 }
    );
    const lightColors = await page.evaluate(() => {
      const card = document.querySelector('#appearance-card');
      return {
        bodyBg: getComputedStyle(document.body).backgroundColor,
        bodyColor: getComputedStyle(document.body).color,
        cardBg: getComputedStyle(card).backgroundColor,
        stored: window.localStorage.getItem('buujai.theme.v1'),
      };
    });
    assert.equal(lightColors.bodyBg, 'rgb(244, 245, 247)', 'light body background restored');
    assert.equal(lightColors.bodyColor, 'rgb(22, 24, 29)', 'light body ink restored');
    assert.equal(lightColors.cardBg, 'rgb(255, 255, 255)', 'light card background restored');
    assert.equal(lightColors.stored, 'light', 'per-device theme preference stored');

    await ctx.open('#/reports/2026');
    await ctx.waitFor(
      () =>
        document.documentElement.getAttribute('data-bs-theme') === 'light' &&
        getComputedStyle(document.body).backgroundColor === 'rgb(244, 245, 247)',
      'reports use light theme after override',
      { timeout: 15000 }
    );
  },
};
