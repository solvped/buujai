/**
 * E2E scenario `settings-sections` (046): real-browser checks for the
 * Settings Account/Security sub-nav — desktop side column layout, phone
 * horizontal pill tabs with no overflow and scroll reset, and dark-theme
 * active-link tokens / hidden-section display.
 */
export default {
  id: 'settings-sections',
  title: 'Settings Account/Security sections layout on desktop and phone plus dark theme tokens',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page } = state;

    await ctx.seedSession();

    // --- Desktop layout at 1280x800 ---
    await page.setViewportSize({ width: 1280, height: 800 });
    await ctx.open('#/settings');
    await ctx.waitFor(page.locator('#account-details-card'), 'settings basic details card', {
      timeout: 15000,
    });
    await ctx.waitFor(page.locator('#settings-subnav'), 'settings sub-nav', { timeout: 10000 });

    const desktop = await page.evaluate(() => {
      const subnav = document.querySelector('#settings-subnav').getBoundingClientRect();
      const sections = document.querySelector('#settings-sections').getBoundingClientRect();
      const account = document.querySelector('#settings-section-account');
      const security = document.querySelector('#settings-section-security');
      return {
        subnavLeft: subnav.left,
        subnavRight: subnav.right,
        sectionsLeft: sections.left,
        accountHidden: account.hasAttribute('hidden'),
        accountDisplay: getComputedStyle(account).display,
        securityHidden: security.hasAttribute('hidden'),
        securityDisplay: getComputedStyle(security).display,
      };
    });
    assert.ok(
      desktop.subnavRight <= desktop.sectionsLeft + 0.5,
      'desktop sub-nav is left of sections (right ' +
        desktop.subnavRight +
        ' <= left ' +
        desktop.sectionsLeft +
        ')'
    );
    assert.ok(
      await page.locator('#settings-section-account').isVisible(),
      'desktop Account section is visible'
    );
    assert.equal(
      await page.locator('#settings-section-security').isVisible(),
      false,
      'desktop Security section is not visible initially'
    );
    assert.equal(desktop.accountHidden, false, 'Account section has no hidden attribute');
    assert.notEqual(desktop.accountDisplay, 'none', 'Account section display is not none');
    assert.equal(desktop.securityHidden, true, 'Security section carries hidden');
    assert.equal(desktop.securityDisplay, 'none', 'Security section computed display is none');

    await page.click('#settings-subnav a[data-settings-section="security"]');
    await ctx.waitFor(
      () => window.location.hash === '#/settings/security',
      'settings security hash after click',
      { timeout: 5000 }
    );
    await ctx.waitFor(page.locator('#sessions-card'), 'sessions card visible after switch', {
      timeout: 10000,
    });
    for (const selector of ['#sessions-card', '#trusted-devices-card', '#passkeys-card', '#password-card']) {
      assert.ok(
        await page.locator(selector).isVisible(),
        'desktop Security shows ' + selector + ' visibly'
      );
    }
    assert.equal(
      await page.locator('#settings-section-account').isVisible(),
      false,
      'desktop Account section is hidden after switching to Security'
    );
    const afterSwitch = await page.evaluate(() => ({
      accountHidden: document.querySelector('#settings-section-account').hasAttribute('hidden'),
      securityHidden: document.querySelector('#settings-section-security').hasAttribute('hidden'),
    }));
    assert.equal(afterSwitch.accountHidden, true, 'Account section carries hidden after switch');
    assert.equal(afterSwitch.securityHidden, false, 'Security section has no hidden after switch');

    // --- Phone layout at 390x844 ---
    await page.setViewportSize({ width: 390, height: 844 });
    await ctx.open('#/settings');
    await ctx.waitFor(page.locator('#account-details-card'), 'phone settings basic details card', {
      timeout: 15000,
    });
    await ctx.waitFor(page.locator('#settings-subnav'), 'phone settings sub-nav', { timeout: 10000 });

    const phone = await page.evaluate(() => {
      const links = Array.from(
        document.querySelectorAll('#settings-subnav .app-settings-nav-link')
      ).map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          section: el.getAttribute('data-settings-section'),
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          height: rect.height,
        };
      });
      const sections = document.querySelector('#settings-sections').getBoundingClientRect();
      return {
        links,
        sectionsTop: sections.top,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    assert.equal(phone.links.length, 2, 'phone sub-nav has two links');
    assert.equal(phone.links[0].section, 'account', 'first phone tab is Account');
    assert.equal(phone.links[1].section, 'security', 'second phone tab is Security');
    assert.ok(
      Math.abs(phone.links[0].top - phone.links[1].top) <= 1,
      'phone tab links share one horizontal row (top ' +
        phone.links[0].top +
        ' vs ' +
        phone.links[1].top +
        ')'
    );
    assert.ok(
      phone.links[1].left >= phone.links[0].right - 0.5,
      'phone tabs do not overlap left-to-right (' +
        phone.links[1].left +
        ' >= ' +
        phone.links[0].right +
        ')'
    );
    for (const item of phone.links) {
      assert.ok(
        item.height >= 43.5,
        'phone ' + item.section + ' tab height is at least 44px (' + item.height + ')'
      );
    }
    assert.ok(
      phone.links[0].bottom <= phone.sectionsTop + 1 &&
        phone.links[1].bottom <= phone.sectionsTop + 1,
      'phone tabs sit above #settings-sections (tab bottom ' +
        Math.max(phone.links[0].bottom, phone.links[1].bottom) +
        ' <= sections top ' +
        phone.sectionsTop +
        ')'
    );
    assert.ok(
      phone.scrollWidth <= phone.innerWidth,
      'phone settings has no page horizontal overflow (scrollWidth ' +
        phone.scrollWidth +
        ' <= innerWidth ' +
        phone.innerWidth +
        ')'
    );

    const scrolled = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      if (!main) return { exists: false };
      main.scrollTop = 300;
      return {
        exists: true,
        scrollTop: main.scrollTop,
        scrollHeight: main.scrollHeight,
        clientHeight: main.clientHeight,
      };
    });
    assert.ok(scrolled.exists, 'phone settings has .app-main scroll container');
    assert.ok(
      scrolled.scrollTop > 0,
      'phone Account section is scrollable for the section-switch reset check (scrollTop ' +
        scrolled.scrollTop +
        ')'
    );
    await page.click('#settings-subnav a[data-settings-section="security"]');
    await ctx.waitFor(
      () => window.location.hash === '#/settings/security',
      'phone security hash after click',
      { timeout: 5000 }
    );
    await ctx.waitFor(page.locator('#sessions-card'), 'phone sessions card visible', {
      timeout: 10000,
    });
    const phoneAfterSwitch = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      return {
        mainScrollTop: main ? main.scrollTop : -1,
        securityVisible: !document.querySelector('#settings-section-security').hasAttribute('hidden'),
        accountHidden: document.querySelector('#settings-section-account').hasAttribute('hidden'),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    assert.equal(phoneAfterSwitch.securityVisible, true, 'phone Security section visible after switch');
    assert.equal(phoneAfterSwitch.accountHidden, true, 'phone Account section hidden after switch');
    assert.equal(
      phoneAfterSwitch.mainScrollTop,
      0,
      'switching section resets .app-main scrollTop to 0 (got ' + phoneAfterSwitch.mainScrollTop + ')'
    );
    assert.ok(
      phoneAfterSwitch.scrollWidth <= phoneAfterSwitch.innerWidth,
      'phone Security section has no horizontal overflow'
    );

    // --- Dark theme tokens and hidden section display ---
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => {
      try {
        localStorage.removeItem('buujai.theme.v1');
      } catch {
        /* ignore */
      }
    });
    await ctx.open('#/settings');
    await ctx.waitFor(
      () => document.documentElement.getAttribute('data-bs-theme') === 'dark',
      'dark theme applied from prefers-color-scheme',
      { timeout: 10000 }
    );
    await ctx.waitFor(page.locator('#account-details-card'), 'dark settings basic details card', {
      timeout: 15000,
    });
    const dark = await page.evaluate(() => {
      function computedBackground(value) {
        const probe = document.createElement('span');
        probe.style.backgroundColor = value;
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      }
      function computedColor(value) {
        const probe = document.createElement('span');
        probe.style.color = value;
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      }
      const root = getComputedStyle(document.documentElement);
      const active = document.querySelector(
        '#settings-subnav .app-settings-nav-link[data-settings-section="account"]'
      );
      const activeStyle = getComputedStyle(active);
      const security = document.querySelector('#settings-section-security');
      return {
        theme: document.documentElement.getAttribute('data-bs-theme'),
        accentSoftToken: root.getPropertyValue('--buu-accent-soft').trim(),
        accentStrongToken: root.getPropertyValue('--buu-accent-strong').trim(),
        activeBackground: activeStyle.backgroundColor,
        expectedBackground: computedBackground('var(--buu-accent-soft)'),
        activeColor: activeStyle.color,
        expectedColor: computedColor('var(--buu-accent-strong)'),
        activeClass: active.classList.contains('active'),
        hiddenDisplay: getComputedStyle(security).display,
        securityHidden: security.hasAttribute('hidden'),
      };
    });
    assert.equal(dark.theme, 'dark', 'dark data-bs-theme is active');
    assert.equal(dark.activeClass, true, 'Account link is the active dark sub-nav link');
    assert.equal(dark.accentSoftToken, '#3a2419', 'dark --buu-accent-soft token value');
    assert.equal(dark.accentStrongToken, '#f06a2e', 'dark --buu-accent-strong token value');
    assert.equal(
      dark.activeBackground,
      dark.expectedBackground,
      'active sub-nav link background equals dark --buu-accent-soft (' +
        dark.activeBackground +
        ' vs ' +
        dark.expectedBackground +
        ')'
    );
    assert.equal(
      dark.activeColor,
      dark.expectedColor,
      'active sub-nav link color equals dark --buu-accent-strong (' +
        dark.activeColor +
        ' vs ' +
        dark.expectedColor +
        ')'
    );
    assert.equal(dark.securityHidden, true, 'dark hidden Security section has hidden attribute');
    assert.equal(
      dark.hiddenDisplay,
      'none',
      'dark hidden Security section computed display is none'
    );
  },
};
