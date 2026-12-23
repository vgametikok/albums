// Public album playback, backed entirely by the local fixture and a short PCM tone.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { runSuite, photo, file } from './browser-env.mjs';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function tone(seconds) {
  const rate = 16000,
    length = seconds * rate * 2;
  const wav = Buffer.alloc(44 + length);
  wav.write('RIFF');
  wav.writeUInt32LE(length + 36, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(length, 40);
  for (let i = 0; i < length / 2; i++)
    wav.writeInt16LE(Math.round(1000 * Math.sin((440 * Math.PI * 2 * i) / rate)), 44 + i * 2);
  return wav;
}
const wav = tone(12);
function options({
  n = 4,
  user,
  voice = 'full',
  draft = false,
  width = 1366,
  touch = false,
  locale = 'en',
  video = false,
  event = false,
  title = 'July in Catania',
  captions = true,
} = {}) {
  const owner = user === 'owner';
  const loose = Array.from({ length: n }, (_, i) => ({
    am_id: 'm' + i,
    kind: 'photo',
    mine: owner,
    path: 'r2/photo-' + i,
    thumb: 'r2/thumb-' + i,
    position: i,
    caption: captions ? 'Harbour ' + i : '',
  }));
  const galleries = [];
  if (video)
    loose.splice(1, 0, {
      am_id: 'clip',
      kind: 'video',
      position: 0.5,
      path: 'r2/video',
      thumb: 'r2/video-poster',
    });
  if (voice === 'note') Object.assign(loose[0], { voice_path: 'r2/voice-note', voice_duration: 4 });
  if (voice === 'late') Object.assign(loose[1], { voice_path: 'r2/voice-late', voice_duration: 4 });
  if (voice === 'gallery') {
    galleries.push({ id: 'first', voice_path: 'r2/voice-gallery', voice_duration: 4 });
    loose[0].gallery_id = loose[1].gallery_id = 'first';
  }
  const album = {
    id,
    title,
    photos_count: n,
    visibility: draft ? 'private' : 'public',
    moderation_status: 'approved',
    published_at: draft ? null : '2026-10-01',
    is_event: event,
  };
  const author = { username: 'river', name: 'Eva Rivera' };
  return {
    width,
    user,
    locale,
    touch,
    rpc: {
      get_album: {
        album,
        author,
        can_edit: owner,
        is_author: owner,
        loose,
        chapters: [],
        galleries,
        has_narration: voice === 'full',
        has_voices: voice !== 'full' && !!voice,
      },
      album_story_design_get: { ...author, custom_name: '＠pretender', locale: 'en' },
      narration_get: { path: 'r2/voice-full', duration: 12, cues: [] },
    },
  };
}
async function open(
  { p, go, origin },
  {
    block = false,
    strip = [],
    native = true,
    hidden = false,
    originalGate,
    firstFrameGate,
    fromFeed = false,
  } = {}
) {
  await p.addInitScript(
    ({ block, native, hidden }) => {
      const play = HTMLMediaElement.prototype.play;
      window.starts = [];
      window.locks = [];
      if (window.screen.orientation)
        Object.defineProperty(window.screen.orientation, 'lock', {
          configurable: true,
          value: async (name) => {
            window.locks.push(name);
          },
        });
      HTMLMediaElement.prototype.play = function () {
        if (this.nodeName === 'AUDIO') {
          window.audioTrack = this;
          window.starts.push({ muted: this.muted, at: this.currentTime });
          if (block && window.starts.length === 1)
            return Promise.reject(
              new DOMException('Cannot play', block === true ? 'NotAllowedError' : block)
            );
        }
        return play.call(this);
      };
      window.changeVisible = (visible) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !visible });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      if (hidden) window.changeVisible(false);
      if (!native)
        Object.defineProperty(Element.prototype, 'requestFullscreen', {
          configurable: true,
          value: undefined,
        });
    },
    { block, native, hidden }
  );
  const signed = [];
  await p.route('**/r2-sign/sign-view', async (r) => {
    const paths = r.request().postDataJSON().paths;
    signed.push(...paths);
    const urls = Object.fromEntries(
      paths
        .filter((path) => !strip.includes(path))
        .map((path) => [path, origin + '/fixture/' + path.slice(3)])
    );
    // Playwright WebKit does not honour intercepted byte range responses.
    // Give its decoder the same WAV as an object URL.
    if (process.env.TEST_ENGINE === 'webkit') {
      for (const path of Object.keys(urls))
        if (path.startsWith('r2/voice-')) {
          urls[path] = await p.evaluate(
            ({ path, bytes }) => {
              const url = URL.createObjectURL(
                new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: 'audio/wav' })
              );
              (window.sourceByUrl ??= {})[url] = path;
              return url;
            },
            { path, bytes: wav.toString('base64') }
          );
        }
    }
    return r.fulfill({ json: { urls } });
  });
  await p.route('**/fixture/*', async (r) => {
    const name = new URL(r.request().url()).pathname.split('/').at(-1);
    if (firstFrameGate && ['photo-0', 'thumb-0'].includes(name)) await firstFrameGate;
    if (name === 'photo-0' && originalGate) await originalGate;
    if (name.startsWith('voice-')) {
      const bytes = r
        .request()
        .headers()
        .range?.match(/bytes=(\d+)-(\d*)/);
      if (bytes) {
        const from = Number(bytes[1]),
          end = Math.min(wav.length - 1, Number(bytes[2] || wav.length - 1));
        return r.fulfill({
          status: 206,
          contentType: 'audio/wav',
          headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${from}-${end}/${wav.length}` },
          body: wav.subarray(from, end + 1),
        });
      }
      return r.fulfill({ contentType: 'audio/wav', body: wav });
    }
    if (name === 'video') return r.fulfill({ path: file('fixture.mp4'), contentType: 'video/mp4' });
    return r.fulfill({ path: photo, contentType: 'image/webp' });
  });
  if (fromFeed) {
    await go('/social/');
    await p.tap('.card-cover[href="/album.html?id=' + id + '"]');
  } else await go('/album.html?id=' + id);
  await p.waitForSelector('.deck-stage,.deck-board,.album-hero');
  return signed;
}
const time = (p) => p.locator('.deck-seek').evaluate((e) => Number(e.value));
const seek = (p, val) =>
  p.locator('.deck-seek').evaluate((slider, v) => {
    slider.value = String(v);
    slider.dispatchEvent(new Event('input'));
  }, val);
const running = (p) =>
  p.waitForFunction(
    () => window.audioTrack?.currentTime > 0.12 && !window.audioTrack.paused && !window.audioTrack.muted
  );
const moving = (p) => p.waitForFunction(() => Number(document.querySelector('.deck-seek')?.value) > 0.18);
const stage = (p) => p.locator('.deck-stage').evaluate((el) => [el.clientWidth, el.clientHeight]);
async function hasFullStage(p, portrait = false) {
  // Firefox can gain several rows of pixels when the window chrome hides.
  await p.waitForFunction((portrait) => {
    const stage = document.querySelector('.deck-viewer.expanded .deck-stage');
    if (!stage) return false;
    const box = stage.getBoundingClientRect();
    return (
      (portrait ? stage.clientWidth < stage.clientHeight : stage.clientWidth > stage.clientHeight) &&
      Math.abs(box.width - innerWidth) < 2 &&
      Math.abs(box.height - innerHeight) < 2
    );
  }, portrait);
}
async function noAxeIssues(p) {
  const { violations } = await new AxeBuilder({ page: p })
    .include('.album-entry')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  assert.deepEqual(
    violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
    []
  );
}

await runSuite(async (check) => {
  for (const voice of [null, 'full']) {
    const config = options({ width: 390, touch: true, voice, video: true, locale: 'ru' });
    const album = config.rpc.get_album.album;
    album.description = 'The last ferry home';
    config.rpc.feed_recommended = [{ ...album, author_username: 'river', cover_path: 'r2/banner' }];
    await check(
      'phone opens the player first from the feed ' + (voice ? 'with narration' : 'without sound'),
      config,
      async (ctx) => {
        const { p, requests } = ctx;
        const scripts = [];
        p.on('request', (r) => {
          if (r.resourceType() === 'script') scripts.push(new URL(r.url()).pathname);
        });
        await p.addInitScript(() => {
          if (location.pathname !== '/album.html') return;
          localStorage.setItem('albumView', 'grid');
          const observer = new MutationObserver(() => {
            const first = document.querySelector('#app .deck-viewer, #app .deck-board, #app .album-hero');
            if (!first) return;
            window.firstView = first.classList[0];
            observer.disconnect();
          });
          observer.observe(document, { childList: true, subtree: true });
        });
        await open(ctx, { fromFeed: true });
        await moving(p);
        assert.equal(await p.evaluate(() => window.firstView), 'deck-viewer');
        assert.equal(
          await p.locator('#app > .album-entry:first-child > .deck-viewer.playing:first-child').count(),
          1
        );
        assert.equal(await p.locator('.deck-thumb').count(), 4);
        assert.equal(await p.locator('.album-photo,.album-hero,.deck-board').count(), 0);
        assert.equal(await p.locator('.deck-below .deck-author,.deck-below .album-actions').count(), 2);
        assert.equal(await p.innerText('.album-cols .lede'), album.description);
        assert.equal(await p.locator('.album-cols .adaptive .video-cell').count(), 1);
        assert.equal(await p.locator('.deck-hear:visible').count(), 0);
        if (voice) {
          await running(p);
          assert.deepEqual(await p.evaluate(() => window.starts), [{ at: 0, muted: false }]);
        }
        assert.equal(requests('/narration_get').length, voice ? 1 : 0);
        assert.equal(requests('/stat_listen').length, 0);
        assert.ok(!scripts.some((path) => /\/(slideshow|story-draw|storyplayer)\.js$/.test(path)));
        const geometry = await p.evaluate(() => {
          const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
          const player = rect('.deck-viewer');
          const details = rect('.deck-below');
          return {
            top: player.top - rect('#shell').bottom,
            below: details.top - player.bottom,
            body: rect('.album-cols').top - details.bottom,
            fits: ['.deck-strip', '.deck-seek', '.deck-toggle', '.deck-expand'].every((selector) => {
              const box = rect(selector);
              return (
                box.width > 0 && box.height > 0 && box.top >= player.top && box.bottom <= rect('.mobnav').top
              );
            }),
          };
        });
        assert.ok(Math.abs(geometry.top) < 2 && geometry.below >= 0 && geometry.body >= 0 && geometry.fits);
        await p.waitForSelector('.deck-viewer[data-frame="1"]');
        await p.tap('.deck-grid');
        await p.waitForSelector('.deck-board');
        await p.reload({ waitUntil: 'domcontentloaded' });
        await moving(p);
        assert.equal(await p.evaluate(() => window.firstView), 'deck-viewer');
      }
    );
  }
  await check(
    'public sharing card never flashes before the player and remains available without JavaScript',
    options({ width: 390, touch: true }),
    async (ctx) => {
      const { p, origin } = ctx;
      // Match worker/edge.js, which inserts the public card into an empty main
      // before the browser can evaluate album.js or load a signed photo.
      const template = await readFile(file('../../album.html'), 'utf8');
      const html = template.replace(
        /<main id="app">\s*<\/main>/,
        '<main id="app"><article class="ssr"><h1>Public title</h1><p><img src="/img/demo/guest-photos.webp" alt="Cover"></p></article></main>'
      );
      assert.notEqual(html, template);
      const serve = (route) => route.fulfill({ body: html, contentType: 'text/html' });
      await p.route('**/album.html?*', serve);
      let release;
      const waiting = new Promise((resolve) => {
        release = resolve;
      });
      await p.route('**/js/album.js?*', async (route) => {
        await waiting;
        return route.fallback();
      });
      const opening = open(ctx);
      let box;
      try {
        await p.waitForSelector('#app .ssr img', { state: 'attached' });
        await p.waitForSelector('#album-boot:visible');
        assert.equal(await p.isVisible('#app .ssr'), false);
        box = await p.locator('#album-boot').boundingBox();
      } finally {
        release();
      }
      await opening;
      await moving(p);
      assert.deepEqual(await p.locator('.deck-viewer').boundingBox(), box);
      assert.equal(await p.locator('.ssr,.album-loading,.album-photo').count(), 0);

      const plain = await p.context().browser().newPage({ javaScriptEnabled: false });
      try {
        await plain.route('**/*', (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
        );
        await plain.route('**/album.html?*', serve);
        await plain.goto(origin + '/album.html?id=' + id);
        assert.equal(await plain.isVisible('#album-boot'), false);
        assert.equal(await plain.isVisible('#app .ssr img'), true);
        assert.equal(await plain.innerText('#app h1'), 'Public title');
      } finally {
        await plain.close();
      }
    }
  );
  await check(
    'while access is checked the loading block matches the phone player and exposes no media',
    options({ width: 360, voice: null, touch: true }),
    async (ctx) => {
      const { p } = ctx;
      let release;
      const waiting = new Promise((resolve) => {
        release = resolve;
      });
      await p.route('**/rpc/get_album', async (route) => {
        await waiting;
        return route.fallback();
      });
      const opening = open(ctx);
      let box;
      try {
        await p.waitForSelector('.album-loading[role=status]');
        box = await p.locator('.album-loading').boundingBox();
        assert.equal(await p.locator('.album-hero,.deck-layer,.adaptive,.deck-board,.album-cols').count(), 0);
      } finally {
        release();
      }
      await opening;
      assert.deepEqual(await p.locator('.deck-viewer').boundingBox(), box);
    }
  );
  await check(
    'controls appear before the only photo loads and playback waits for the image',
    options({ n: 1, width: 360, touch: true, voice: null, captions: false }),
    async (ctx) => {
      const { p } = ctx;
      let release;
      const firstFrameGate = new Promise((resolve) => {
        release = resolve;
      });
      try {
        await open(ctx, { firstFrameGate });
        await p.waitForSelector('.deck-note:visible');
        assert.equal(
          await p.locator('.deck-toggle:visible,.deck-seek,.deck-thumb:visible,.deck-expand:visible').count(),
          4
        );
        assert.equal(await p.locator('.deck-arrow,.deck-viewer.playing,.album-photo,.deck-board').count(), 0);
        assert.equal(await time(p), 0);
      } finally {
        release();
      }
      await moving(p);
      assert.equal(await p.locator('.deck-layer.visible').count(), 1);
      assert.equal(await p.evaluate(() => window.starts.length), 0);
    }
  );
  await check(
    'audio starts without clicking, pauses on leave, and never restarts on focus',
    options(),
    async (ctx) => {
      const { p, requests } = ctx;
      await open(ctx);
      await running(p);
      assert.deepEqual(await p.evaluate(() => window.starts), [{ at: 0, muted: false }]);
      assert.equal(await p.locator('.deck-hear:visible').count(), 0);
      assert.equal(await p.locator('.deck-viewer.playing').count(), 1);
      assert.equal(await p.locator('.album-edit,.album-more').count(), 0);
      await p.evaluate(() => window.changeVisible(false));
      await p.waitForFunction(() => window.audioTrack.paused);
      const pause = await time(p);
      await p.evaluate(() => window.changeVisible(true));
      await p.waitForTimeout(200);
      assert.equal(await time(p), pause);
      await p.click('.deck-toggle');
      await running(p);
      await p.click('.deck-grid');
      assert.equal(await p.evaluate(() => window.audioTrack.paused), true);
      assert.equal(await p.locator('.deck-tile').count(), 4);
      assert.equal(requests('/stat_listen').length, 0);
    }
  );
  await check('a browser refusal holds the very first word until a tap', options(), async (ctx) => {
    const { p, requests } = ctx;
    await open(ctx, { block: true });
    await p.waitForSelector('.deck-hear:visible');
    await p.waitForTimeout(350);
    assert.equal(await time(p), 0);
    assert.equal(await p.locator('.deck-viewer.playing').count(), 0);
    assert.deepEqual(await p.evaluate(() => window.starts), [{ at: 0, muted: false }]);
    assert.equal(await p.evaluate(() => window.audioTrack.paused), true);
    assert.equal(requests('/stat_listen').length, 0);
    await p.click('.deck-hear');
    await running(p);
    assert.equal(await p.locator('.deck-hear:visible').count(), 0);
    assert.equal(await p.getAttribute('.deck-viewer', 'data-frame'), '0');
    assert.ok((await time(p)) < 1.5);
    assert.equal(await p.evaluate(() => window.starts.length), 2);
    await p.click('.deck-sound');
    assert.equal(await p.evaluate(() => window.audioTrack.paused), true);
    const at = await time(p);
    await p.waitForFunction((t) => Number(document.querySelector('.deck-seek').value) > t + 0.1, at);
    await p.click('.deck-sound');
    await running(p);
    assert.ok((await time(p)) >= at);
  });
  for (const selector of ['.deck-photos', '.deck-toggle', '.deck-sound', '.deck-expand']) {
    await check(
      'one tap on ' + selector + ' starts blocked sound',
      options({ width: 390, touch: true }),
      async (ctx) => {
        const { p } = ctx;
        await open(ctx, { block: true, native: false });
        await p.waitForSelector('.deck-hear:visible');
        await p.tap(selector, selector === '.deck-photos' ? { position: { x: 45, y: 105 } } : {});
        await running(p);
        assert.equal(await p.isVisible('.deck-hear'), false);
        assert.deepEqual(await p.evaluate(() => window.starts), [
          { at: 0, muted: false },
          { at: 0, muted: false },
        ]);
        if (selector === '.deck-expand') await hasFullStage(p, true);
      }
    );
  }
  await check(
    'a broken track shows a playback error, not a sound permission prompt',
    options(),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx, { block: 'NotSupportedError' });
      await p.waitForSelector('.deck-note:visible');
      assert.equal(await p.isVisible('.deck-hear'), false);
      assert.equal(await time(p), 0);
      await p.click('.deck-toggle');
      await running(p);
      assert.equal(await p.isVisible('.deck-note'), false);
    }
  );
  await check(
    'a later voice can be played directly from its marker',
    options({ voice: 'late', locale: 'ru' }),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx);
      await moving(p);
      assert.match(await p.innerText('.deck-later'), /0:03/);
      await p.click('.deck-later');
      await running(p);
      assert.equal(await p.isVisible('.deck-later'), false);
      assert.equal(await p.getAttribute('.deck-viewer', 'data-frame'), '1');
      assert.deepEqual(await p.evaluate(() => window.starts), [{ at: 0, muted: false }]);
    }
  );
  await check(
    'a blocked note waits at the right photo and resumes from its first word',
    options({ voice: 'late' }),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx, { block: true });
      await moving(p);
      await seek(p, 2.85);
      await p.waitForSelector('.deck-hear:visible');
      assert.equal(await p.isVisible('.deck-later'), false);
      assert.equal(await p.getAttribute('.deck-viewer', 'data-frame'), '1');
      assert.equal(await time(p), 3);
      await p.click('.deck-hear');
      await running(p);
      assert.equal(await p.getAttribute('.deck-viewer', 'data-frame'), '1');
      assert.ok((await time(p)) > 3);
      assert.deepEqual(await p.evaluate(() => window.starts), [
        { at: 0, muted: false },
        { at: 0, muted: false },
      ]);
    }
  );
  await check('new background tab waits for its first visit', options(), async (ctx) => {
    await open(ctx, { hidden: true });
    const { p } = ctx;
    await p.waitForSelector('.deck-layer.visible');
    assert.equal(await p.evaluate(() => window.starts.length), 0);
    await p.evaluate(() => window.changeVisible(true));
    await running(p);
  });
  await check(
    'full screen on desktop, Escape, shortcuts and photographer credit',
    options({ user: 'owner' }),
    async (ctx) => {
      await open(ctx);
      const { p } = ctx;
      await moving(p);
      await p.click('.deck-toggle');
      assert.equal(await p.getAttribute('.album-edit', 'href'), '/editor.html?id=' + id);
      await p.click('.album-more summary');
      assert.equal(await p.locator('.album-menu-items button:visible').count(), 2);
      await p.keyboard.press('Escape');
      await p.click('.deck-expand');
      await p.waitForSelector('.deck-viewer.expanded');
      await hasFullStage(p);
      assert.equal(await p.isVisible('.deck-rotate'), false);
      assert.equal(await p.locator('#shell').evaluate((el) => el.inert), true);
      await p.keyboard.press('ArrowRight');
      assert.equal(await time(p), 3);
      await p.keyboard.press('ArrowLeft');
      assert.equal(await time(p), 0);
      await p.keyboard.press('Escape');
      await p.waitForSelector('.deck-viewer:not(.expanded)');
      await p.waitForFunction(
        () => !document.fullscreenElement && document.querySelector('.deck-stage').clientHeight < 844
      );
      assert.equal(await p.locator('#shell').evaluate((el) => el.inert), false);
      await p.click('.deck-cc');
      assert.ok(!(await p.isVisible('.deck-caption')));
      await seek(p, 12.1);
      await p.waitForSelector('.deck-ending:visible');
      assert.equal(await p.innerText('.deck-ending strong'), '@river');
      await p.click('.deck-toggle');
      await p.waitForSelector('.deck-viewer:not(.playing)');
      assert.equal(await time(p), 0);
      assert.equal(await p.getAttribute('.deck-viewer', 'data-frame'), '0');
    }
  );

  for (const native of [true, false]) {
    await check(
      'phone fullscreen follows both turns and preserves pause ' + (native ? 'with API' : 'without API'),
      options({ width: 390, touch: true, locale: 'ru' }),
      async (ctx) => {
        const { p } = ctx;
        await open(ctx, { native, block: true });
        await p.waitForSelector('.deck-hear:visible');
        const [w, h] = await stage(p);
        assert.equal(w, 390);
        assert.ok(h > w);
        await p.tap('.deck-hear');
        await running(p);
        await p.tap('.deck-thumb:nth-child(2)');
        await p.waitForFunction(() => window.audioTrack.currentTime > 3.1);
        const before = await time(p);
        await p.setViewportSize({ width: 844, height: 390 });
        await p.waitForFunction(() => document.querySelector('.deck-stage').clientWidth === 844);
        await p.waitForFunction((t) => Number(document.querySelector('.deck-seek').value) > t + 0.15, before);
        assert.ok((await time(p)) < before + 2.5);
        assert.ok(!(await p.evaluate(() => window.audioTrack.paused)));
        await p.tap('.deck-toggle');
        const snapshot = () =>
          p.evaluate(() => [
            window.starts.length,
            document.querySelector('.deck-seek').value,
            document.querySelector('.deck-viewer').dataset.frame,
          ]);
        const state = await snapshot();
        await p.setViewportSize({ width: 390, height: 844 });
        await p.tap('.deck-expand');
        // Firefox's native fullscreen can replace the emulated phone with
        // the host monitor. Follow its actual orientation, never a CSS turn.
        await p.waitForSelector('.deck-viewer.expanded');
        const nativeWide =
          native &&
          process.env.TEST_ENGINE === 'firefox' &&
          (await p.evaluate(() => !!document.fullscreenElement && innerWidth > innerHeight));
        if (nativeWide) {
          assert.ok(await p.evaluate(() => screen.width > screen.height));
          await p.waitForSelector('.deck-rotate', { state: 'hidden' });
        }
        await hasFullStage(p, !nativeWide);
        assert.deepEqual(await snapshot(), state);
        assert.equal(await p.isVisible('.deck-rotate'), !nativeWide);
        assert.equal(await p.locator('.deck-stage').evaluate((s) => getComputedStyle(s).transform), 'none');
        assert.equal(await p.isVisible('.mobnav'), false);
        // Playwright can only resize the emulated phone, not a host monitor.
        // The separate CSS fullscreen case exercises both turns in Firefox too.
        if (!nativeWide) {
          await p.setViewportSize({ width: 844, height: 390 });
          await hasFullStage(p);
          await p.waitForSelector('.deck-rotate', { state: 'hidden' });
          assert.deepEqual(await snapshot(), state);
          await p.setViewportSize({ width: 390, height: 844 });
          await hasFullStage(p, true);
          assert.equal(await p.isVisible('.deck-rotate'), false);
        }
        assert.deepEqual(await p.evaluate(() => window.locks), []);
        assert.deepEqual(await snapshot(), state);
        await p.tap('.deck-expand');
        await p.waitForSelector('.deck-viewer:not(.expanded)');
        await p.waitForFunction(
          (h) => !document.fullscreenElement && document.querySelector('.deck-stage').clientHeight === h,
          h
        );
        assert.deepEqual(await stage(p), [w, h]);
        assert.deepEqual(await snapshot(), state);
        assert.ok(await p.isVisible('.mobnav'));
        await p.tap('.deck-toggle');
        await p.waitForFunction((t) => window.audioTrack.currentTime > t + 0.1, Number(state[1]));
      }
    );
  }
  await check(
    'turn prompt expires in five seconds while the same recording continues',
    options({ width: 390, touch: true }),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx, { native: false });
      await running(p);
      await p.tap('.deck-expand');
      await hasFullStage(p, true);
      await p.waitForSelector('.deck-rotate:visible');
      await p.waitForTimeout(4000);
      assert.equal(await p.isVisible('.deck-rotate'), true);
      await p.waitForSelector('.deck-rotate', { state: 'hidden', timeout: 2500 });
      assert.ok((await time(p)) >= 4);
      for (const [width, height] of [
        [844, 390],
        [390, 844],
      ]) {
        const before = await time(p);
        await p.setViewportSize({ width, height });
        await hasFullStage(p, width < height);
        await p.waitForFunction((t) => Number(document.querySelector('.deck-seek').value) > t + 0.15, before);
        assert.equal(await p.isVisible('.deck-rotate'), false);
        assert.equal(await p.evaluate(() => window.starts.length), 1);
        await running(p);
      }
      await p.tap('.deck-expand');
      await p.setViewportSize({ width: 844, height: 390 });
      await p.tap('.deck-expand');
      await hasFullStage(p);
      assert.equal(await p.isVisible('.deck-rotate'), false);
      assert.deepEqual(await p.evaluate(() => window.locks), []);
    }
  );
  await check(
    'compact fullscreen keeps long localized return and rotate controls apart',
    options({ width: 320, voice: null, touch: true, locale: 'id' }),
    async (ctx) => {
      const { p } = ctx;
      await p.setViewportSize({ width: 320, height: 568 });
      await open(ctx, { native: false });
      await moving(p);
      await p.tap('.deck-expand');
      await hasFullStage(p, true);
      await p.evaluate(() => document.fonts.ready);
      const back = await p.locator('.deck-leave').boundingBox();
      const rotate = await p.locator('.deck-rotate').boundingBox();
      assert.ok(back.x + back.width + 8 <= rotate.x);
      assert.ok(await p.getAttribute('.deck-leave', 'aria-label'));
      await p.tap('.deck-leave');
      await p.waitForSelector('.deck-viewer:not(.expanded)');
    }
  );
  await check(
    'a tall desktop monitor still gets a horizontal player',
    options({ width: 1024, voice: null }),
    async (ctx) => {
      const { p } = ctx;
      await p.setViewportSize({ width: 1024, height: 1440 });
      await open(ctx, { native: false });
      await moving(p);
      const [w, h] = await stage(p);
      assert.ok(w > h && h > 0);
      await p.click('.deck-expand');
      await p.waitForSelector('.deck-viewer.expanded');
      const [wide, high] = await stage(p);
      assert.ok(wide > high && high > 0);
      assert.equal(await p.isVisible('.deck-rotate'), false);
    }
  );
  for (const voice of ['note', 'gallery', 'late']) {
    await check('automatic playback of ' + voice + ' audio', options({ voice }), async (ctx) => {
      const { p } = ctx;
      await open(ctx);
      await moving(p);
      if (voice === 'late') {
        assert.equal(await p.evaluate(() => window.starts.length), 0);
        await seek(p, 2.85);
      }
      await running(p);
      assert.match(
        await p.evaluate(() => window.sourceByUrl?.[window.audioTrack.src] || window.audioTrack.src),
        new RegExp('voice-' + voice + '$')
      );
      if (voice === 'gallery') {
        await seek(p, 2.25);
        await p.waitForSelector('.deck-viewer[data-frame="1"]');
        assert.ok(await p.evaluate(() => window.audioTrack.currentTime >= 2));
      }
      if (voice === 'note') {
        await seek(p, 4.25);
        await p.waitForSelector('.deck-viewer[data-frame="1"]');
        assert.equal(await p.evaluate(() => window.audioTrack.paused), true);
      }
    });
  }
  await check(
    'silent album starts on its own and the optional mosaic retains manual navigation and timing',
    options({ voice: null, n: 13, video: true, user: 'owner' }),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx);
      await moving(p);
      assert.equal(await p.locator('.deck-viewer.playing').count(), 1);
      assert.equal(await p.locator('.deck-thumb').count(), 13);
      assert.equal(await p.locator('.deck-sound,.deck-board').count(), 0);
      assert.equal(await p.locator('.adaptive .cell').count(), 14);
      await p.click('.deck-grid');
      assert.equal(await p.locator('.deck-mosaic .deck-cell').count(), 10);
      assert.equal(await p.locator('.deck-continued .deck-cell').count(), 4);
      assert.equal(await p.locator('.deck-video').count(), 1);
      assert.equal(await p.locator('.deck-viewer,.adaptive').count(), 0);
      assert.equal(await p.evaluate(() => window.starts.length), 0);
      await p.click('.deck-tile[data-am=m2]');
      assert.equal(await p.locator('.deck-thumb').count(), 13);
      assert.equal(await time(p), 6);
      assert.equal(await p.locator('.playing,.deck-sound').count(), 0);
      assert.equal(await p.getAttribute('.deck-seek', 'max'), '42');
      await p.selectOption('.deck-tempo select', '5');
      assert.equal(await time(p), 10);
      assert.equal(await p.getAttribute('.deck-seek', 'max'), '68');
      assert.equal(await p.innerText('.deck-caption'), 'Harbour 2');
      await p.keyboard.press('Tab');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.deck-board');
      assert.equal(await p.evaluate(() => document.activeElement.dataset.am), 'm2');
      await p.click('.deck-play-all');
      await moving(p);
      await p.waitForSelector('.deck-viewer.playing');
      assert.equal(await p.evaluate(() => window.starts.length), 0);
      await p.click('.deck-return:not(.deck-leave)');
      await p.waitForSelector('.deck-board');
    }
  );
  await check('unavailable paths and stale cues cannot introduce hidden photos', options(), async (ctx) => {
    const { p } = ctx;
    await p.route('**/rpc/narration_get', (r) =>
      r.fulfill({
        json: {
          path: 'r2/voice-full',
          duration: 12,
          cues: [
            { album_media_id: 'hidden', at: 0 },
            { album_media_id: 'm2', at: 2 },
            { album_media_id: 'm0', at: 6 },
          ],
        },
      })
    );
    const signed = await open(ctx, { strip: ['r2/photo-2', 'r2/thumb-2'] });
    await moving(p);
    assert.equal(await p.locator('.deck-thumb').count(), 1);
    assert.equal(await p.locator('.deck-arrow').count(), 0);
    assert.ok(!signed.some((s) => s.includes('hidden')));
    await p.click('.deck-grid');
    assert.equal(await p.locator('.deck-tile').count(), 3);
    assert.equal(await p.locator('[data-am=m2]').count(), 0);
  });
  await check(
    'preview starts the story even while the high resolution photo is pending',
    options(),
    async (ctx) => {
      const { p } = ctx;
      let release;
      const waiting = new Promise((r) => {
        release = r;
      });
      try {
        await open(ctx, { originalGate: waiting });
        await moving(p);
        assert.equal(await p.locator('.deck-layer.visible > img').count(), 3);
      } finally {
        release();
      }
      await p.waitForFunction(() => document.querySelectorAll('.deck-layer.visible > img').length === 2);
    }
  );
  await check(
    'private draft retains the author link and hides public sharing',
    options({ user: 'owner', draft: true, locale: 'fr', width: 320, touch: true }),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx, { block: true });
      await p.waitForSelector('.deck-hear:visible');
      assert.equal(await p.getAttribute('.album-access a', 'href'), '/editor.html?id=' + id);
      assert.equal(await p.locator('.album-actions button:visible,.album-edit').count(), 0);
      await p.click('.album-more summary');
      assert.equal(await p.locator('.album-more button:visible').count(), 1);
      await p.keyboard.press('Escape');
      await p.click('.deck-grid');
      assert.equal(await p.locator('.album-access:visible').count(), 1);
      assert.equal(await p.locator('.album-actions button:visible').count(), 0);
    }
  );
  for (const [name, config] of [
    ['event', { event: true }],
    ['only video', { n: 0, video: true, voice: null }],
    ['empty', { n: 0, voice: null }],
  ]) {
    await check('untouched ' + name + ' album', options(config), async (ctx) => {
      const { p, requests } = ctx;
      await open(ctx);
      assert.equal(await p.locator('.album-hero:visible').count(), 1);
      assert.equal(await p.locator('.deck-stage,.deck-board').count(), 0);
      assert.equal(await p.evaluate(() => window.starts.length), 0);
      assert.equal(requests('/narration_get').length, 0);
    });
  }
  for (const [width, voice] of [
    [390, 'full'],
    [1280, 'full'],
    [360, null],
    [1440, null],
  ]) {
    await check(
      'accessible ' + (voice ? 'narrated player' : 'silent player and mosaic') + ' at ' + width,
      options({ width, voice, touch: width <= 390 }),
      async (ctx) => {
        const { p } = ctx;
        await open(ctx, { block: true });
        if (voice) {
          await p.waitForSelector('.deck-hear:visible');
          await noAxeIssues(p);
          await p.click('.deck-hear');
        }
        await moving(p);
        await p.click('.deck-toggle');
        await noAxeIssues(p);
        if (!voice) {
          await p.click('.deck-grid');
          await noAxeIssues(p);
        }
      }
    );
  }

  await check(
    'waiting for a tap and deliberate mute do not count as listening, audible delivery counts once',
    options(),
    async (ctx) => {
      const { p, requests } = ctx;
      await open(ctx, { block: true });
      await p.waitForSelector('.deck-hear:visible');
      assert.equal(requests('/stat_listen').length, 0);
      await p.click('.deck-hear');
      await running(p);
      await p.click('.deck-sound');
      await p.waitForFunction(() => Number(document.querySelector('.deck-seek').value) > 5.25, null, {
        timeout: 9500,
      });
      assert.equal(requests('/stat_listen').length, 0);
      await seek(p, 0);
      await p.click('.deck-sound');
      await running(p);
      await p.waitForFunction(() => window.audioTrack.currentTime > 5.5, null, { timeout: 9500 });
      assert.deepEqual(
        requests('/stat_listen').map((r) => r.body.p_album),
        [id]
      );
      await seek(p, 0);
      await running(p);
      assert.equal(requests('/stat_listen').length, 1);
    }
  );
  await check(
    'small phones keep long captions clear of arrows and the sound prompt',
    options({ width: 320, touch: true, locale: 'fr' }),
    async (ctx) => {
      const { p } = ctx;
      await p.setViewportSize({ width: 320, height: 568 });
      await open(ctx, { block: true });
      await p.waitForSelector('.deck-hear:visible');
      await p
        .locator('.deck-caption')
        .evaluate((el) => (el.textContent = 'Une longue légende au bord de la mer. '.repeat(9)));
      for (const [width, height] of [
        [320, 568],
        [344, 639],
        [390, 690],
        [640, 300],
        [844, 390],
        [960, 540],
      ]) {
        await p.setViewportSize({ width, height });
        const errors = await p.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const issues = [];
          const box = (sel) => document.querySelector(sel).getBoundingClientRect();
          const caption = box('.deck-caption');
          const nav = box('.mobnav');
          if (box('.deck-viewer').bottom > (nav.height ? nav.top : innerHeight) + 2) issues.push('bottom');
          for (const el of document.querySelectorAll(
            '.deck-arrow,.deck-hear,.deck-expand,.deck-toggle,.deck-sound'
          )) {
            const b = el.getBoundingClientRect();
            if (
              b.left < 0 ||
              b.right > innerWidth ||
              !el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
            )
              issues.push('hidden ' + el.className);
            if (
              Math.min(b.right, caption.right) > Math.max(b.left, caption.left) + 1 &&
              Math.min(b.bottom, caption.bottom) > Math.max(b.top, caption.top) + 1
            )
              issues.push('overlap ' + el.className);
          }
          return issues;
        });
        assert.deepEqual(errors, [], width + 'x' + height + ' ' + errors.join(', '));
      }
    }
  );
  await check(
    'scrolling away and playing another clip pause the narration',
    options({ n: 28 }),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx);
      await running(p);
      await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await p.waitForFunction(() => window.audioTrack.paused);
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.click('.deck-toggle');
      await running(p);
      await p.evaluate(() => {
        const clip = document.createElement('audio');
        document.querySelector('#app').append(clip);
        clip.dispatchEvent(new Event('play'));
      });
      assert.ok(await p.evaluate(() => window.audioTrack.paused));
    }
  );

  await check(
    'landscape thumbnails leave the caption button clear of long slide timings',
    options({ voice: null, n: 12, width: 844, touch: true, locale: 'vi' }),
    async (ctx) => {
      const { p } = ctx;
      await p.setViewportSize({ width: 844, height: 390 });
      await open(ctx);
      await moving(p);
      for (const [width, height] of [
        [844, 390],
        [568, 320],
        [640, 296],
      ]) {
        await p.setViewportSize({ width, height });
        await p.tap('.deck-cc');
        assert.equal(await p.isVisible('.deck-caption'), false);
        await p.tap('.deck-cc');
        assert.equal(await p.isVisible('.deck-caption'), true);
      }
    }
  );
  await check(
    'dragging the timeline seeks, preserves pause and resumes a running slideshow',
    options({ voice: null, n: 10 }),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx);
      await moving(p);
      const scrub = async (fraction) => {
        const { x, y, width, height } = await p.locator('.deck-seek').boundingBox();
        const cursor = (await time(p)) / 33;
        await p.mouse.move(x + cursor * width, y + height / 2);
        await p.mouse.down();
        await p.mouse.move(x + fraction * width, y + height / 2, { steps: 10 });
        await p.mouse.up();
        const pos = await time(p);
        assert.ok(Math.abs(pos - fraction * 33) < 0.9, 'actual ' + pos + ' requested ' + fraction * 33);
      };
      await scrub(0.51);
      await p.waitForSelector('.deck-viewer.playing');
      await p.click('.deck-toggle');
      await scrub(0.2);
      assert.equal(await p.locator('.deck-viewer.playing').count(), 0);
    }
  );
  await check(
    'rotated screen fallback supports touch seeking and Escape',
    options({ voice: null, n: 10, width: 390, touch: true }),
    async (ctx) => {
      const { p } = ctx;
      await open(ctx, { native: false });
      await moving(p);
      await p.tap('.deck-toggle');
      await p.tap('.deck-expand');
      await hasFullStage(p, true);
      await p.tap('.deck-rotate');
      await hasFullStage(p);
      assert.equal(await p.getAttribute('.deck-rotate', 'aria-pressed'), 'true');
      const { x, y, width, height } = await p.locator('.deck-seek').boundingBox();
      assert.ok(width < height);
      await p.touchscreen.tap(x + width / 2, y + 0.68 * height);
      const value = await time(p);
      assert.ok(Math.abs(value - 0.68 * 33) < 1, 'rotated seek value ' + value);
      await p.tap('.deck-rotate');
      await hasFullStage(p, true);
      assert.equal(await time(p), value);
      await p.locator('.deck-seek').focus();
      await p.keyboard.press('Escape');
      await p.waitForSelector('.deck-viewer:not(.expanded)');
      assert.equal(await time(p), value);
    }
  );
});
