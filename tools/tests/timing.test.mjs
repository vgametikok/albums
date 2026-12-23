import test from 'node:test';
import assert from 'node:assert/strict';
import { slidesFor, setDuration, automaticCues } from '../../js/story-timing.js';
import { atTime, END, credit, geometry, FORMATS, validCredit, designFrom } from '../../js/story-layout.js';

const media = Array.from({ length: 6 }, (_, i) => ({
  kind: 'photo',
  am_id: 'id' + i,
  path: 'path' + i,
  position: i,
}));
const urls = Object.fromEntries(
  [...media.map((m) => m.path), 'voice', 'group', 'whole'].map((k) => [k, 'https://example.com/' + k])
);
const ids = (show) => show.photos.map((x) => x.am_id);
test('all four compositions have the approved dimensions, strip size, fill and transition', () => {
  assert.equal(FORMATS.length, 4);
  for (const format of FORMATS) {
    const g = geometry(format);
    assert.equal(g.w * g.h, 1920 * 1080);
    assert.equal(g.slots, g.tall ? 4 : 8);
    if (g.fill) assert.equal(g.hero[3], g.h * 0.75);
    assert.ok(g.cy > g.hero[3] * 0.92);
    assert.ok(g.titleY > g.cy && g.lineY > g.titleY && g.lineY < g.h);
  }
  assert.equal(END, 3);
  const times = [0, 3, 6, 9, 12];
  assert.equal(atTime(times, 15, 6).current, 2);
  assert.equal(atTime(times, 15, 6).pos, 1.5);
  assert.ok(atTime(times, 15, 6.1).pos > 1.5);
});
test('credit uses only a real handle or plain Unicode text', () => {
  const author = { username: 'original' };
  for (const name of ['﹫impostor', '＠test', 'A @person', '@original', 'abc\u202Efoo', '\n', 'a'.repeat(49)]) {
    assert.equal(validCredit(name), false);
    assert.equal(credit(author, name), '@original');
  }
  assert.equal(credit(author, '  '), '@original');
  assert.equal(credit(author, 'Мой друг · 浩之'), 'Мой друг · 浩之');
  assert.equal(credit({}, null), '');
  assert.equal(designFrom({ theme: '__proto__' }, 'en').theme, 'sea');
});
test('silent albums use 3 seconds per permitted photo and never include a video', () => {
  const input = {
    urls,
    media: [{ ...media[5], kind: 'video' }, ...media.slice(0, 3), { kind: 'photo', path: 'hidden' }],
  };
  const show = slidesFor(input);
  assert.deepEqual(ids(show), ['id0', 'id1', 'id2']);
  assert.equal(show.duration, 9);
  assert.ok(show.tracks.every((t) => !t.src));
  assert.equal(slidesFor({ ...input, media: [input.media[0]] }), null);
  assert.equal(slidesFor({ ...input, urls: {} }), null);
});
test('per-frame clips and gallery audio play on one timeline, unknown lengths propagate', () => {
  const data = media.map((m, i) => ({
    ...m,
    voice_path: i === 0 ? 'voice' : null,
    gallery_id: i === 2 || i === 3 ? 'g' : null,
  }));
  const show = slidesFor({
    media: data,
    urls,
    galleries: [{ id: 'g', voice_path: 'group', voice_duration: 10 }],
  });
  assert.equal(show.voiced, true);
  assert.deepEqual(show.times, [0, 3, 6, 11, 16, 19]);
  setDuration(show, show.tracks[0], 4.25);
  assert.deepEqual(show.times, [0, 4.25, 7.25, 12.25, 17.25, 20.25]);
  assert.equal(show.duration, 23.25);
  assert.equal(show.tracks[2].start, 7.25);
});
test('whole narration can only reference permitted photographs', () => {
  const narration = {
    path: 'whole',
    duration: 12,
    cues: [
      { album_media_id: 'deleted', at: 0 },
      { album_media_id: 'id3', at: 4 },
      { album_media_id: 'id1', at: 2 },
      { album_media_id: 'id5', at: 5 },
    ],
  };
  const input = { media: media.slice(0, 5), narration, urls };
  const show = slidesFor(input);
  assert.deepEqual(ids(show), ['id1', 'id3']);
  assert.deepEqual(show.times, [0, 4]);
  assert.equal(show.duration, 12);
  assert.equal(slidesFor({ ...input, media: [] }), null);
  assert.equal(automaticCues(Array(600).fill(media[1]), 100).length, 500);
});
