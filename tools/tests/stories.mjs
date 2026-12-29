// Real browser encoding, waveform and playback with synthetic data only.
// R2 + Supabase are HTTP fixtures, deliberately kept alive across reloads.
import assert from 'node:assert/strict';
import { runSuite, file, photo } from './browser-env.mjs';
import { owner } from './fixture.mjs';
import AxeBuilder from '@axe-core/playwright';
import { LANGS } from '../../js/i18n.js';

const base = { user: 'owner', storeMedia: true, width: 390, locale: 'ru' };
const input = '#app input[type=file][accept^="image"]';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const shot = async (p, name) => {
  if (!process.env.STORY_SHOTS) return;
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(160);
  await p.screenshot({ path: process.env.STORY_SHOTS + '/' + name + '.png' });
};
async function pictures(p, n = 6) {
  const gallery = await p.evaluate(async (n) => {
    const img = new Image();
    img.src = '/img/demo/coast.webp';
    await img.decode();
    const c = document.createElement('canvas'),
      ctx = c.getContext('2d');
    return Array.from({ length: n }, (_, i) => {
      const k = [3, 1, 2, 0, 2, 1][i % 6];
      c.width = i % 2 ? 440 : 330;
      c.height = i % 2 ? 330 : 440;
      ctx.drawImage(
        img,
        ((k % 2) * img.width) / 2,
        (Math.floor(k / 2) * img.height) / 2,
        img.width / 2,
        img.height / 2,
        0,
        0,
        c.width,
        c.height
      );
      return c.toDataURL('image/jpeg', 0.86).split(',')[1];
    });
  }, n);
  return gallery.map((data, i) => ({
    name: 'picture-' + i + '.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(data, 'base64'),
  }));
}
async function start(p, go, n = 3) {
  await go('/editor.html');
  await p.waitForSelector('#choose-files');
  await p.locator(input).setInputFiles(await pictures(p, n));
  await p.waitForSelector('#preview-story:visible:enabled');
}
async function mic(p, denied = false) {
  await p.addInitScript((denied) => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        if (denied) throw new DOMException('Denied', 'NotAllowedError');
        const context = (window.synthetic = new AudioContext());
        const out = context.createMediaStreamDestination();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        gain.gain.value = 0.05;
        gain.gain.linearRampToValueAtTime(0.65, context.currentTime + 0.75);
        oscillator.connect(gain);
        gain.connect(out);
        oscillator.start();
        window.track = out.stream.getAudioTracks()[0];
        return out.stream;
      },
    });
  }, denied);
}
async function audioFile(p) {
  await p.locator('.take-actions input').setInputFiles(wav());
}
function wav() {
  // An in-memory mono PCM .wav. No user audio, no file download.
  const rate = 12000;
  const b = Buffer.alloc(44 + 2 * rate);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(2 * rate, 40);
  for (let i = 0; i < rate; i++)
    b.writeInt16LE(Math.floor(Math.sin((2 * Math.PI * 200 * i) / rate) * i), 44 + 2 * i);
  return { name: 'voice.wav', mimeType: 'audio/wav', buffer: b };
}
function latch() {
  let release;
  const promise = new Promise((r) => (release = r));
  return { promise, release };
}
async function noOverflow(p) {
  const issues = await p.evaluate(() => {
    const trouble = [];
    for (const n of document.querySelectorAll(
      'dialog[open],dialog button:not(.studio-screen),.studio-controls,.player-controls,.studio-title,.take-photo,.voice-inner'
    )) {
      if (!n.getClientRects().length) continue;
      // Only the blurred backdrop is intentionally clipped, and the filmstrip
      // is horizontally scrollable. Check their outer bounds and every label.
      const overflow = !n.matches('.take-photo') && n.scrollWidth > n.clientWidth + 2;
      const outside =
        !n.matches('.take-tile') &&
        (n.getBoundingClientRect().right > innerWidth + 1 || n.getBoundingClientRect().left < -1);
      if (overflow || outside)
        trouble.push([n.className, n.scrollWidth, n.clientWidth, n.innerText?.slice(0, 42)]);
    }
    for (const rail of document.querySelectorAll('.take-strip'))
      if (rail.getBoundingClientRect().right > innerWidth + 1) trouble.push(['rail']);
    return trouble;
  });
  assert.deepEqual(issues, []);
}

await runSuite(async (check) => {
  await check(
    'all selected thumbnails precede the network, preserve order and handle simultaneous batches',
    base,
    async ({ p, go, requests, tables }) => {
      await go('/editor.html');
      const wait = latch(),
        first = latch();
      await p.route(/\/fixture\/put\?key=/, async (r) => {
        const key = new URL(r.request().url()).searchParams.get('key');
        if (key === 'r2/photo-1') await first.promise;
        else await wait.promise;
        await r.fallback();
      });
      const [picker] = await Promise.all([p.waitForEvent('filechooser'), p.click('#choose-files')]);
      assert.equal(await picker.element().getAttribute('accept'), 'image/*,video/*');
      assert.equal(await picker.element().getAttribute('capture'), null);
      assert(picker.isMultiple());
      const images = await pictures(p, 7);
      await picker.setFiles(images.slice(0, 5));
      assert.equal(await p.locator('.quick-thumb.pending').count(), 5);
      assert.equal(await p.isVisible('#upload-welcome'), false);
      assert.equal(await p.isVisible('#f-title'), true);
      await p.locator(input).setInputFiles(images.slice(5));
      await p.waitForFunction(
        () =>
          [...document.querySelectorAll('.quick-thumb.pending img')].filter((x) => x.naturalWidth).length === 7
      );
      assert.match(await p.innerText('#preview-count'), /7/);
      assert.equal(tables.album_media.length, 0);
      assert.equal(await p.isEnabled('#finish-album'), false);
      await shot(p, 'pending');
      assert.match(
        await p.evaluate(() => getComputedStyle(document.querySelector('.quick-thumb img')).filter),
        /blur/
      );
      assert(requests('/sign-upload').length <= 2);
      wait.release();
      await p.waitForFunction(() => document.querySelectorAll('.quick-thumb.pending').length === 1);
      assert.equal(
        await p.locator('#quick-preview .quick-thumb').first().getAttribute('data-stage'),
        'uploading'
      );
      assert.equal(await p.locator('#quick-preview .quick-thumb').nth(1).locator('.upload-meter').count(), 0);
      first.release();
      await p.waitForSelector('#finish-album:enabled');
      assert.equal(tables.albums.length, 1);
      assert.equal(tables.albums[0].cover_media_id, '1');
      assert.deepEqual(
        tables.album_media.sort((a, b) => a.position - b.position).map((m) => m.media_id),
        ['1', '2', '3', '4', '5', '6', '7']
      );
      assert.equal(await p.locator('#quick-preview .quick-thumb').count(), 7);
      assert.equal(await p.locator('.upload-meter').count(), 0);
      await shot(p, 'album');
    }
  );

  await check(
    'the upload queue backs off and resumes on a rate limit',
    { ...base, limited: true },
    async ({ p, go, tables }) => {
      await go('/editor.html');
      await p.route(
        '**/r2-sign/sign-upload',
        (r) =>
          r.fulfill({
            status: 429,
            headers: { 'Retry-After': '1' },
            contentType: 'application/json',
            body: '{}',
          }),
        { times: 1 }
      );
      await p.locator(input).setInputFiles(photo);
      await p.waitForSelector('.pending[data-stage="limit"]');
      assert.equal(await p.isEnabled('#finish-album'), false);
      await p.waitForSelector('#preview-story:visible:enabled');
      assert.equal(tables.album_media.length, 1);
      assert.equal(await p.locator('.upload-failure').count(), 0);
    }
  );

  await check('accessible photo and slideshow dialogs with no microphone prompt', base, async ({ p, go }) => {
    const verify = async () => {
      await p.waitForSelector('.studio-dialog[open]');
      const { violations } = await new AxeBuilder({ page: p })
        .include('.studio-dialog')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      assert.deepEqual(
        violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
        []
      );
    };
    await start(p, go, 2);
    await p.click('#preview-story');
    await verify();
    await p.click('.studio-narrate');
    await verify();
    await p.keyboard.press('Escape');
    await p.waitForSelector('.studio-dialog', { state: 'detached' });
  });

  await check(
    'mixed selection keeps the video and its poster outside silent slides',
    { ...base, motion: true },
    async ({ p, go, tables }) => {
      await go('/editor.html');
      await p.locator(input).setInputFiles([photo, file('fixture.mp4'), photo]);
      await p.waitForSelector('#preview-story:enabled:visible');
      assert.equal(tables.album_media.length, 3);
      assert.equal(await p.locator('.thumb-clip').count(), 1);
      await p.waitForFunction(() => document.querySelectorAll('#quick-preview img')[1]?.naturalWidth > 0);
      await p.click('#preview-story');
      await p.waitForSelector('.narr-stage');
      assert.equal(Number(await p.getAttribute('.player-seek', 'max')), 9);
      assert.equal(await p.locator('.film-mute:visible').count(), 0);
      await p.click('.player-toggle');
      await p.waitForSelector('[data-frame="1"]');
      assert.equal(await p.locator('.studio-player.playing').count(), 1);
      await p.click('.watch-end');
      await p.waitForSelector('[data-frame="end"]');
      await p.waitForSelector('.studio-player:not(.playing)');
      await p.click('.studio-close');
      assert.equal(tables.media.length, 3);
    }
  );

  await check(
    'voice note pause, save on next, audio upload, another visit, and deletion',
    base,
    async ({ p, go, tables, requests }) => {
      await mic(p);
      await start(p, go, 4);
      await p.click('#voice-tools button');
      await p.waitForSelector('.take-record:enabled');
      await shot(p, 'narrate');
      assert.equal(await p.locator('.take-tile').count(), 4);
      await p.click('.take-record');
      await p.waitForSelector('.take-pause:visible');
      await p.waitForTimeout(900);
      const bars = await p.locator('.signal-meter canvas').evaluate((c) => {
        const pix = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        return new Set(
          Array.from(
            { length: 55 },
            (_, i) =>
              Array.from({ length: c.height }, (_, j) => pix[(j * c.width + i * 12 + 6) * 4 + 3] > 0).filter(
                Boolean
              ).length
          )
        ).size;
      });
      assert.ok(bars > 3, 'the signal meter shows different microphone levels');
      await shot(p, 'record');
      await p.click('.take-pause');
      const time = await p.textContent('.signal-meter time');
      await p.waitForTimeout(1050);
      assert.equal(time, await p.textContent('.signal-meter time'));
      await p.click('.take-pause');
      await p.waitForTimeout(480);
      await p.click('.take-next');
      await p.waitForFunction(
        () => document.querySelector('.take-tile:nth-child(2)')?.getAttribute('aria-current') === 'true'
      );
      assert.equal(await p.evaluate(() => window.track.readyState), 'ended');
      assert.equal(requests('/album_voice_set').length, 1);
      assert.equal(requests('/album_voice_set')[0].body.p_am, tables.album_media[0].id);
      assert.ok(tables.album_media[0].voice.duration_seconds < 2.4);
      assert.equal(tables.albums[0].published_at, null);
      await audioFile(p);
      await p.waitForSelector('.take-listen:visible:enabled');
      assert.equal(tables.album_media[1].voice.kind, 'audio');
      await p.click('.take-listen');
      await p.waitForSelector('.take-photo.listening');
      await shot(p, 'listen');
      await p.click('.take-close');
      await p.waitForSelector('#voice-tools button:visible');
      await go('/editor.html');
      await p.waitForSelector('.resume-story');
      await p.click('.resume-story');
      await p.waitForSelector('#voice-tools button:visible');
      await p.click('#voice-tools button');
      await p.waitForSelector('.take-listen:visible:enabled');
      assert.equal(await p.locator('.take-tile.has-voice').count(), 2);
      await p.click('.take-listen');
      await p.waitForSelector('.take-photo.listening');
      await p.click('.take-next');
      p.once('dialog', (d) => d.accept());
      await p.click('.take-delete');
      await p.waitForSelector('.take-record:enabled');
      assert.equal(requests('/album_voice_clear')[0].body.p_am, tables.album_media[1].id);
      assert.ok(tables.album_media[0].voice);
      assert.equal(tables.album_media[1].voice, null);
      await p.click('.take-view');
      await p.waitForSelector('.film-dialog .narr-stage');
      await p.click('.player-toggle');
      await p.waitForSelector('[data-frame="1"]');
      assert.equal(tables.albums[0].published_at, null);
    }
  );

  await check(
    'voice failure keeps the take and retries its link without a duplicate upload',
    base,
    async ({ p, go, requests, tables }) => {
      await start(p, go, 2);
      await p.route(
        '**/rpc/album_voice_set',
        (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":false}' }),
        { times: 1 }
      );
      await p.click('#voice-tools button');
      await p.waitForSelector('.take-upload:enabled');
      await audioFile(p);
      await p.waitForSelector('.take-save:visible');
      assert.equal(await p.locator('.take-tile').first().getAttribute('aria-current'), 'true');
      assert.equal(await p.locator('.has-voice').count(), 0);
      assert.equal(tables.media.length, 3);
      await p.click('.take-save');
      await p.waitForSelector('.take-tile.has-voice');
      assert.equal(requests('/sign-upload').length, 3);
      assert.equal(tables.media.length, 3);
    }
  );

  await check(
    'four layouts, real author credit, custom name, server persistence and disabled export',
    base,
    async ({ p, go, requests, tables }) => {
      await start(p, go, 9);
      await p.fill('#f-title', 'Неделя у моря');
      await p.click('#preview-story');
      await p.waitForSelector('.narr-stage');
      await p.waitForSelector('.screen-notice', { state: 'hidden' });
      for (const [shape, fit] of [
        ['tall', 'fit'],
        ['tall', 'fill'],
        ['wide', 'fill'],
        ['wide', 'fit'],
      ]) {
        await p.click('[data-value="' + shape + '"]');
        await p.click('[data-value="' + fit + '"]');
        assert.deepEqual(
          await p.locator('.narr-stage').evaluate((c) => [c.width, c.height]),
          shape === 'wide' ? [1920, 1080] : [1080, 1920]
        );
        await noOverflow(p);
        await shot(p, shape + '-' + fit);
      }
      await p.click('[data-value="fern"]');
      await p.click('[data-value="type"]');
      await p.fill('.studio-title', 'Летний вечер');
      await p
        .locator('.studio-credit')
        .isHidden()
        .then((b) => assert.ok(b));
      assert.equal(await p.textContent('[data-value=profile]'), '@person');
      await p.click('[data-value=plain]');
      for (const bad of ['@other', '﹫elsewhere', '＠person', 'custom @fake']) {
        await p.fill('.studio-credit', bad);
        assert.equal(await p.isVisible('.name-error'), true);
      }
      await p.fill('.studio-credit', 'Ксения & 夜');
      await p.waitForSelector('.name-error', { state: 'hidden' });
      assert.equal(await p.isDisabled('.video-soon button'), true);
      await p.locator('.video-soon').scrollIntoViewIfNeeded();
      await shot(p, 'credit-controls');
      await p.click('.watch-end');
      await p.waitForSelector('[data-frame="end"]');
      await shot(p, 'outro');
      await p.click('.studio-close');
      await p.waitForSelector('.studio-dialog', { state: 'detached' });
      const writes = requests('/album_story_design_set');
      assert.ok(writes.length);
      assert.ok(writes.every((r) => !r.body.p_custom_name?.match(/[@﹫＠]/)));
      assert.equal(writes.at(-1).body.p_custom_name, 'Ксения & 夜');
      assert.equal(writes.at(-1).body.p_title, 'Летний вечер');
      assert.equal(writes.at(-1).body.p_format, 'wide-fit');
      assert.ok(!tables.albums[0].published_at);
      await p.click('#preview-story');
      await p.waitForSelector('.studio-dialog');
      assert.equal(await p.inputValue('.studio-credit'), 'Ксения & 夜');
      assert.equal(await p.inputValue('.studio-title'), 'Летний вечер');
      await p.click('[data-value=profile]');
      await p.click('.studio-close');
      await p.waitForSelector('.studio-dialog', { state: 'detached' });
      assert.equal(requests('/album_story_design_set').at(-1).body.p_custom_name, null);
    }
  );

  await check(
    'viewer gets the album owner, never the current account',
    {
      user: 'owner',
      width: 360,
      rpc: {
        get_album: {
          album: {
            id,
            title: 'Quiet morning',
            published_at: '2026-10-01',
            visibility: 'public',
            photos_count: 1,
          },
          author: { username: 'river', name: 'Eva' },
          loose: [{ am_id: '1', kind: 'photo', path: 'r2/photo', position: 0 }],
        },
        album_story_design_get: { username: 'river', format: 'wide-fill', custom_name: '＠pretender' },
      },
    },
    async ({ p, go, requests }) => {
      await go('/album.html?id=' + id);
      await p.waitForSelector('.deck-viewer.playing');
      assert.equal(await p.locator('.studio-controls input').count(), 0);
      assert.equal(await p.locator('.deck-thumb').count(), 1);
      await p.waitForSelector('[data-frame=end]');
      assert.equal(await p.innerText('.deck-ending strong'), '@river');
      await shot(p, 'public');
      await p.click('.deck-grid');
      await p.waitForSelector('.deck-board');
      assert.equal(requests('/album_story_design_set').length, 0);
    }
  );

  await check(
    'a broken photo can be retried alone and never publishes the rest silently',
    base,
    async ({ p, go, tables }) => {
      await go('/editor.html');
      let count = 0;
      await p.route('**/fixture/put?**', (r) => {
        if (!count++) return r.abort();
        return r.fallback();
      });
      await p.locator(input).setInputFiles(await pictures(p, 3));
      await p.waitForSelector('#finish-album:enabled');
      await p.waitForSelector('.upload-failure');
      assert.equal(tables.album_media.length, 2);
      assert.equal(await p.locator('.quick-thumb.failed').count(), 1);
      await p.fill('#f-title', 'Two out of three');
      await p.click('#finish-album');
      assert.equal(tables.albums[0].published_at, null);
      await p.click('.upload-failure button:first-of-type');
      await p.waitForSelector('#finish-album:enabled');
      assert.equal(tables.album_media.length, 3);
      assert.equal(await p.locator('.quick-thumb.failed').count(), 0);
    }
  );

  await check(
    'first login and next visit can resume a named private draft across all entry points',
    base,
    async ({ p, go, tables, requests }) => {
      await start(p, go, 1);
      await p.fill('#f-title', 'Another autumn');
      await p.click('.editor-main > .extras summary');
      await p.fill('#f-desc', 'October');
      await p.waitForFunction(
        () => document.querySelector('#draft-state')?.textContent === 'Черновик сохранён'
      );
      assert.equal(tables.albums[0].title, 'Another autumn');
      assert.equal(tables.albums[0].description, 'October');
      assert.equal(tables.albums[0].visibility, 'private');
      assert.equal(tables.albums[0].published_at, null);
      for (const [path, link] of [
        ['/', '.path-resume'],
        ['/personal/', '.path-resume'],
        ['/social/', '.continue-album'],
        ['/start.html', '.album-link'],
        ['/editor.html', '.resume-story'],
      ]) {
        await go(path);
        await p.waitForSelector(link);
        assert.equal(await p.getAttribute(link, 'href'), '/editor.html?id=' + id);
      }
      await p.click('.resume-story');
      await p.waitForSelector('#preview-story:enabled');
      assert.equal(await p.inputValue('#f-title'), 'Another autumn');
      assert.equal(await p.inputValue('[name=vis]:checked'), 'public');
      assert.equal(tables.albums[0].visibility, 'private');
      assert.equal(requests('/albums').filter((r) => r.method === 'POST').length, 1);
    }
  );

  await check(
    'no microphone permission is needed to skip or use an audio file',
    base,
    async ({ p, go, requests, tables }) => {
      await mic(p, true);
      await start(p, go, 3);
      await p.click('#voice-tools button');
      await p.click('.take-record');
      await p.waitForSelector('.take-message.has-error');
      assert.equal(requests('/album_voice_set').length, 0);
      await p.click('.take-next');
      await audioFile(p);
      await p.waitForSelector('.take-tile.has-voice');
      assert.equal(tables.album_media[1].voice.kind, 'audio');
      await p.click('.take-view');
      await p.waitForSelector('.narr-stage');
      await p.click('.player-toggle');
      await p.waitForSelector('[data-frame="2"]');
      await p.click('.studio-close');
      assert.equal(tables.album_media.length, 3);
    }
  );

  await check(
    'recording stops while hidden and saves to the current draft photo',
    base,
    async ({ p, go, tables }) => {
      await mic(p);
      await start(p, go, 2);
      await p.click('#voice-tools button');
      await p.click('.take-record');
      await p.waitForSelector('.take-pause:visible');
      await p.waitForTimeout(750);
      await p.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
      });
      await p.waitForSelector('.take-tile.has-voice');
      assert.equal(await p.evaluate(() => window.track.readyState), 'ended');
      assert.equal(tables.album_media[0].voice.kind, 'audio');
      assert.ok(!tables.album_media[1].voice_media_id);
    }
  );

  await check(
    'video-only album remains usable without the photo slideshow',
    base,
    async ({ p, go, tables }) => {
      await go('/editor.html');
      await p.locator(input).setInputFiles(file('fixture.mp4'));
      await p.waitForSelector('#finish-album:enabled');
      assert.equal(tables.album_media.length, 1);
      assert.equal(await p.locator('#studio-tools:visible').count(), 0);
      assert.equal(await p.locator('.thumb-clip').count(), 1);
      assert.equal(tables.media[0].kind, 'video');
    }
  );

  await check(
    'new recordings on a published album require an explicit save',
    {
      ...base,
      tables: {
        albums: [
          {
            id,
            author_id: owner,
            visibility: 'public',
            title: 'Published',
            published_at: '2026-09-10',
            is_event: false,
          },
        ],
        media: [{ id: 'one', kind: 'photo', storage_path: 'r2/photo' }],
        album_media: [{ id: 'am1', media_id: 'one', position: 0, album_id: id }],
      },
    },
    async ({ p, go, requests }) => {
      await go('/editor.html?id=' + id);
      await p.click('#voice-tools button');
      await p.waitForSelector('.take-upload:enabled');
      await audioFile(p);
      await p.waitForSelector('.take-save:visible');
      assert.equal(requests('/sign-upload').length, 0);
      await p.click('.take-save');
      await p.waitForSelector('.take-tile.has-voice');
      assert.equal(requests('/album_voice_set').length, 1);
    }
  );

  await check(
    'whole narration automatically opens the slideshow with only photos',
    base,
    async ({ p, go, requests }) => {
      await start(p, go, 2);
      await p.click('#voice-tools button');
      await p.click('.take-whole');
      await p.waitForSelector('.narr-editor .rowx button:enabled');
      // A long-enough synthetic recording is also available from the mic.
      await p.locator('.narr-editor input[type=file]').setInputFiles(wav());
      await p.click('.narr-editor .btn-primary');
      await p.waitForSelector('.film-dialog .narr-stage');
      assert.equal(requests('/narration_cues_set')[0].body.p_cues.length, 2);
      assert.equal(Number(await p.getAttribute('.player-seek', 'max')), 4);
    }
  );

  for (const locale of Object.keys(LANGS)) {
    await check(
      'slideshow text and layout ' + locale,
      { ...base, locale, width: 360, touch: true },
      async ({ p, go }) => {
        const copy = (await import('../../js/i18n/' + locale + '.js')).default;
        await start(p, go, 5);
        await p.click('#voice-tools button');
        await p.waitForSelector('.take-upload:enabled');
        assert.equal(await p.textContent('.take-next'), copy.studio_skip);
        for (const width of [320, 360, 430]) {
          await p.setViewportSize({ width, height: 740 });
          await noOverflow(p);
        }
        await p.click('.take-view');
        await p.waitForSelector('.film-dialog .narr-stage');
        await p.fill('.studio-title', copy.voice_trip);
        await p.evaluate(() => document.fonts.ready);
        assert.equal(await p.textContent('.video-soon small'), copy.studio_soon);
        assert.doesNotMatch(await p.innerText('.film-dialog'), /studio_\w+/);
        for (const [width, height] of [
          [320, 640],
          [390, 844],
          [800, 420],
          [1280, 850],
        ]) {
          await p.setViewportSize({ width, height });
          await noOverflow(p);
          if ((locale === 'en' && width === 1280) || (locale === 'ja' && width === 390))
            await shot(p, locale + '-layout');
        }
        await p.click('.studio-close');
      }
    );
  }
});
