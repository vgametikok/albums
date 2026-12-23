import assert from 'node:assert/strict';
import { runSuite } from './browser-env.mjs';
await runSuite(async (check) => {
  for (const [width, tab] of [
    [320, 'media'],
    [390, 'media'],
    [1366, 'media'],
    [390, 'recent-media'],
    [1440, 'recent-media'],
  ]) {
    await check(
      'photo grid ' + tab + ' ' + width,
      { width, touch: width < 700, locale: 'en' },
      async ({ go, p, origin }) => {
        await p.addInitScript(() => sessionStorage.setItem('modToken', 'test'));
        const decisions = [];
        const rows = Array.from({ length: 9 }, (_, i) => ({
          am_id: 'm' + i,
          album_id: 'a' + Math.floor(i / 6),
          album_title: 'Summer holiday',
          album_owner: 'river',
          album_published: true,
          kind: i === 6 ? 'video' : 'photo',
          status: i === 7 ? 'hidden' : i === 8 ? 'approved' : 'pending',
          path: 'r2/p' + i,
          thumb: 'r2/t' + i,
          added_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        }));
        await p.route('**/functions/v1/mod-api', async (route) => {
          const b = route.request().postDataJSON();
          const send = (data) => route.fulfill({ json: { data } });
          const items = rows.filter((m) => m.status === 'pending');
          if (b.action === 'media_pending') return send({ items, count: items.length });
          if (b.action === 'mod_recent_media') return send({ rows, total: rows.length });
          if (b.action === 'sign')
            return send(b.paths.map((path) => ({ path, signedUrl: origin + '/img/demo/guest-photos.webp' })));
          if (b.action === 'media_review') {
            assert.equal(b.approve, true);
            decisions.push(b.am_id);
            const row = items.find((m) => m.am_id === b.am_id);
            assert.equal(row.kind, 'photo');
            row.status = 'approved';
            return send({ ok: true });
          }
          throw Error(b.action);
        });
        await go('/moderation.html?tab=' + tab);
        await p.waitForFunction(() => document.querySelectorAll('.mq-pick input:enabled').length === 6);
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        const boxes = p.locator('.mq-pick input');
        await boxes.first().check();
        await p
          .locator('.mq-card img')
          .nth(3)
          .click({ position: { x: 15, y: 52 } });
        if (tab === 'media') {
          await p.getByLabel('Show details').check();
          assert.ok(await p.locator('.mq-card-album').first().isVisible());
          await p.getByLabel('Show details').uncheck();
        }
        if (process.env.SHOTS) await p.screenshot({ path: '/tmp/mod-' + tab + width + '.png' });
        assert.match(await p.innerText('.mq-submit'), /Approve \(2\)/);
        p.once('dialog', (d) => d.dismiss());
        await p.click('.mq-submit');
        assert.equal(decisions.length, 0);
        p.once('dialog', (d) => d.accept());
        await p.click('.mq-submit');
        await p.waitForFunction(() => document.querySelectorAll('.mq-pick input:enabled').length === 4);
        assert.deepEqual(decisions, ['m0', 'm3']);
        await p.check('.mq-bar input:first-of-type >> nth=0');
        assert.equal(await p.locator('.mq-pick input:checked').count(), 4);
        await p.uncheck('.mq-bar input:first-of-type >> nth=0');
        assert.match(await p.innerText('.mq-submit'), /Approve all \(4\)/);
        p.once('dialog', (d) => d.accept());
        await p.click('.mq-submit');
        await p.waitForSelector('.mq-submit', { state: 'hidden' });
        assert.deepEqual(decisions, ['m0', 'm3', 'm1', 'm2', 'm4', 'm5']);
        assert.equal(await p.locator('video').count(), 1);
      }
    );
  }
});
