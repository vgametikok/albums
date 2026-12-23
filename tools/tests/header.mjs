// Common navigation on community pages, with no real users or media.
import { runSuite } from './browser-env.mjs';
import { LANGS } from '../../js/i18n.js';
import assert from 'node:assert/strict';

const widths = [
  320, 360, 390, 480, 481, 560, 561, 690, 720, 721, 768, 795, 796, 850, 851, 960, 1010, 1011, 1024, 1090,
  1091, 1140, 1141, 1180, 1250, 1251, 1280, 1321, 1390, 1391, 1440, 1600, 1920,
];
async function measure(p, width) {
  await p.setViewportSize({ width, height: 860 });
  // Chromium can update innerWidth before it applies a media query.
  await p.waitForFunction((w) => {
    const gap = parseFloat(getComputedStyle(document.querySelector('.ink-row')).columnGap);
    return (
      innerWidth === w && (w <= 480 ? gap === 3 : w <= 720 ? gap === 5 : w <= 1140 ? gap === 9 : gap >= 16)
    );
  }, width);
  return p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const row = document.querySelector('.ink-row');
    const bad = [];
    const rect = (e) => e.getBoundingClientRect();
    if (row.scrollWidth > row.clientWidth + 1 || rect(row).height > (innerWidth <= 720 ? 63 : 75))
      bad.push('oversized row');
    const controls = [
      ...row.querySelectorAll(
        '.ink-brand,.ink-links a,.ink-tools>a,.ink-language,.ink-bell,.ink-menu summary'
      ),
    ].filter((el) => rect(el).width);
    if (rect(controls.at(-1)).right > rect(row).right - 6) bad.push('no right inset');
    let right = 0;
    for (const el of controls.sort((a, b) => rect(a).left - rect(b).left)) {
      const b = rect(el);
      if (b.left < right - 1 || b.right > innerWidth + 1 || b.top < 0 || b.bottom > rect(row).bottom + 1)
        bad.push('overlap ' + el.className);
      if (!el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)))
        bad.push('covered ' + el.className);
      if (el.matches('.ink-links a,.ink-work,.ink-create,.ink-login') && b.height > 46)
        bad.push('wrapped ' + el.textContent);
      right = b.right;
    }
    return bad;
  });
}

await runSuite(async (check) => {
  for (const locale of Object.keys(LANGS)) {
    const dict = (await import('../../js/i18n/' + locale + '.js')).default;
    for (const user of [null, 'owner']) {
      await check(
        'one header ' + locale + ' ' + (user ? 'owner' : 'visitor'),
        { locale, user, width: 1600 },
        async ({ p, go }) => {
          await go('/album.html');
          await p.waitForSelector('.ink-links .ink-feed + .ink-posts');
          const account = user ? '.ink-work + .ink-avatar' : '.ink-login';
          assert.equal(await p.locator('.community-nav, .community-add').count(), 0);
          assert.equal(await p.locator('.ink-row').count(), 1);
          assert.equal(await p.locator('.ink-links a[href="/social/"]').count(), 1);
          assert.equal(await p.innerText('.ink-links .ink-feed'), dict.feed_short);
          assert.equal(await p.innerText('.ink-links .ink-posts'), dict.nav_posts);
          assert.equal(await p.innerText('.ink-create'), dict.create_new_album);
          assert.equal(await p.innerText('.ink-links .ink-qr'), dict.nav_qr_events);
          assert.equal(await p.locator('#shell [href*="/personal/"], #shell [href*="/pricing"]').count(), 0);
          assert.equal(
            await p.locator('.ink-links .ink-qr').evaluate((el) => getComputedStyle(el).backgroundColor),
            'rgb(16, 87, 77)'
          );
          if (user) assert.equal(await p.getAttribute('.ink-work', 'href'), '/start.html');
          assert.equal(await p.getAttribute('.ink-create', 'href'), '/editor.html');
          assert.equal(await p.locator('.ink-create svg').count(), 1);
          assert.ok(await p.isVisible('.ink-create + ' + account));
          const issues = [];
          for (const width of widths) {
            const bad = await measure(p, width);
            if (bad.length) issues.push([width, bad]);
            if (width >= 1011) assert.ok(await p.isVisible('.ink-links .ink-qr'));
            if (width >= 561) assert.ok(await p.isVisible('.ink-links .ink-posts'));
            if (width >= 721) {
              assert.ok(await p.isVisible('.ink-create'));
            }
          }
          if (process.env.HEADER_SHOTS && ['en', 'ru', 'fr', 'vi'].includes(locale)) {
            for (const width of [390, 768, 1141, 1280, 1600]) {
              await measure(p, width);
              await p.locator('.ink-row').screenshot({
                path: process.env.HEADER_SHOTS + '/' + locale + '-' + (user || 'out') + '-' + width + '.png',
              });
            }
          }
          assert.deepEqual(issues, []);
        }
      );
    }
  }
  for (const user of [null, 'owner']) {
    await check(
      'Feed and Posts links ' + (user ? 'owner' : 'visitor'),
      { user, width: 1440 },
      async ({ p, go }) => {
        await go('/social/');
        await p.waitForSelector('.ink-links .ink-feed[aria-current=page]');
        await p.click('.ink-links .ink-posts');
        await p.waitForSelector('.ink-links .ink-posts.is-current[aria-current=page]');
        assert.equal(await p.locator('.ink-links .ink-feed.is-current').count(), 0);
        await p.click('.ink-create');
        await p.waitForSelector(user ? '#choose-files' : '#signin');
        assert.equal(new URL(p.url()).pathname, '/editor.html');
        assert.equal(await p.locator('.ink-create').count(), 0);
        await p.click('.ink-feed');
        await p.waitForSelector('.ink-links .ink-feed[aria-current=page]');
        await p.setViewportSize({ width: 390, height: 820 });
        await p.click('.ink-menu summary');
        for (const href of [
          '/posts.html',
          '/editor.html',
          ...(user ? ['/friends.html', '/stats.html'] : []),
        ]) {
          assert.ok(await p.isVisible('.ink-panel a[href="' + href + '"]'), href);
        }
      }
    );
  }
});
