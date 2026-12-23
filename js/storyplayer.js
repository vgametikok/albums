// One audio element across the whole show, including iOS. A clip's clock
// follows actual playback. Silent slides and the outro use elapsed time.
import { sb } from './sb.js?v=ink261221c';
import { el, icon, t, playTriangle, resignUrl } from './ui.js?v=ink261221c';
import { country, lang } from './stats.js?v=ink261221c';
import {
  END,
  asPhoto,
  atTime,
  clamp,
  clock,
  fontFor,
  fontString,
  geometry,
} from './story-layout.js?v=ink261221c';
import { makeRenderer } from './story-canvas.js?v=ink261221c';
import { setDuration } from './story-timing.js?v=ink261221c';

export function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

// Do not preload an entire camera roll into RAM. At most two large photos
// and a strip of thumbnails remain decoded, regardless of album length.
function pictures(show, urls, author, changed) {
  const cache = new Map(),
    thumbs = new Map();
  const fallback = makeCanvas(240, 240),
    c = fallback.getContext('2d');
  c.fillStyle = '#d8e3db';
  c.fillRect(0, 0, 240, 240);
  const empty = asPhoto(fallback);
  const portrait = makeCanvas(440, 440),
    p = portrait.getContext('2d');
  p.fillStyle = '#174f45';
  p.fillRect(0, 0, 440, 440);
  p.textAlign = 'center';
  p.textBaseline = 'middle';
  p.fillStyle = '#fffaf5';
  p.font = 'bold 190px Manrope,sans-serif';
  p.fillText(Array.from(author?.username || author?.name || 'a')[0].toUpperCase(), 220, 220);
  let avatar = asPhoto(portrait),
    disposed = false;
  const avatarImg = new Image();
  avatarImg.onload = () => {
    if (!disposed && avatarImg.naturalWidth) {
      avatar = asPhoto(avatarImg);
      changed();
    }
  };
  avatarImg.referrerPolicy = 'no-referrer';
  if (author?.avatar) avatarImg.src = author.avatar;
  function get(store, path, limit) {
    if (!path || !urls[path]) return null;
    const existing = store.get(path);
    if (existing) {
      store.delete(path);
      store.set(path, existing);
      return existing;
    }
    if (store.size >= limit) {
      const oldest = store.keys().next().value;
      const old = store.get(oldest);
      old.img.onload = old.img.onerror = null;
      old.img.removeAttribute('src');
      store.delete(oldest);
    }
    const img = new Image();
    const slot = { img, pic: null, failed: false };
    store.set(path, slot);
    img.decoding = 'async';
    img.onload = () => {
      if (disposed || store.get(path) !== slot || !img.naturalWidth) return;
      slot.pic = asPhoto(img);
      changed();
    };
    img.onerror = async () => {
      img.onerror = () => {
        slot.failed = true;
        changed();
      };
      const fresh = await resignUrl(path).catch(() => null);
      if (disposed || store.get(path) !== slot) return;
      if (fresh) {
        urls[path] = fresh;
        img.src = fresh;
      } else {
        slot.failed = true;
        changed();
      }
    };
    img.src = urls[path];
    return slot;
  }
  return {
    image(i, small) {
      const m = show.photos[i];
      const thumb = get(thumbs, m.thumb || m.path, 12);
      const full = !small && m.thumb ? get(cache, m.path, 2) : null;
      return full?.pic || thumb?.pic || empty;
    },
    prepare(i) {
      const m = show.photos[i],
        next = show.photos[i + 1];
      const thumb = get(thumbs, m.thumb || m.path, 12);
      const full = m.thumb ? get(cache, m.path, 2) : null;
      if (next) get(thumbs, next.thumb || next.path, 12);
      return { ready: !!(thumb?.pic || full?.pic), failed: (!thumb || thumb.failed) && (!full || full.failed) };
    },
    portrait: () => avatar,
    dispose() {
      disposed = true;
      for (const { img } of [...cache.values(), ...thumbs.values(), { img: avatarImg }]) {
        img.onload = img.onerror = null;
        img.removeAttribute('src');
      }
      cache.clear();
      thumbs.clear();
    },
  };
}

export function storyPlayer({ show, urls, author, albumId, design, onExpand, onTitle }) {
  const stage = el('canvas', { class: 'narr-stage', role: 'img', 'aria-label': t('studio_preview') });
  const screen = el('button', { type: 'button', class: 'studio-screen', onclick: clickScreen }, stage);
  const note = el('div', { class: 'screen-notice', role: 'status', hidden: true });
  const button = el('button', { class: 'player-toggle', type: 'button', onclick: toggle });
  const time = el('span', { class: 'player-clock' });
  const seek = el('input', {
    type: 'range',
    class: 'player-seek',
    min: 0,
    step: 0.01,
    value: 0,
    'aria-label': t('studio_seek'),
    oninput: (e) => jump(Number(e.target.value)),
  });
  const larger = el(
    'button',
    {
      type: 'button',
      class: 'player-wide',
      'aria-label': t('studio_expand'),
      title: t('studio_expand'),
      onclick: onExpand,
    },
    icon('expand', 22)
  );
  const caption = el('div', { class: 'studio-caption' });
  const node = el(
    'div',
    { class: 'studio-player' },
    el('div', { class: 'player-display' }, screen, note),
    caption,
    el('div', { class: 'player-controls' }, button, seek, time, larger)
  );
  const audio = el('audio', { preload: 'auto' });
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let renderer = null,
    track = null,
    playing = false,
    ended = false,
    disposed = false,
    silent = false;
  let pos = 0,
    last = 0,
    raf = 0,
    redraw = 0,
    paintAt = -1,
    version = 0,
    previous = -1;
  let listened = 0,
    reported = false,
    playId = 0,
    stalled = false;
  const duration = () => show.duration + END;
  const refresh = () => {
    if (disposed || redraw) return;
    redraw = requestAnimationFrame(() => {
      redraw = 0;
      paint(true);
    });
  };
  const resources = pictures(show, urls, author, refresh);
  const total = () => {
    seek.max = duration();
  };
  total();
  function build() {
    const g = geometry(design.format);
    node.classList.toggle('tall', g.tall);
    if (stage.width !== g.w || stage.height !== g.h) {
      stage.width = g.w;
      stage.height = g.h;
    }
    renderer?.dispose();
    renderer = makeRenderer(
      stage,
      { ...show, ...design, author, image: resources.image, portrait: resources.portrait, still: reduce },
      makeCanvas
    );
    paint(true);
  }
  function configure(next) {
    const token = ++version;
    design = next;
    build();
    if (!document.fonts) return;
    const [family, weight] = fontFor(design.locale, design.style);
    Promise.all([
      document.fonts.load(fontString(family, weight, 90), design.title || 'Aa'),
      document.fonts.load(
        '800 60px Manrope',
        'albums.ink 0123456789 @' + (author?.username || '') + (design.custom_name || '')
      ),
    ])
      .then(() => {
        if (token === version && !disposed) build();
      })
      .catch(() => {});
  }
  function announce(text) {
    if (note.textContent !== text) note.textContent = text;
    note.hidden = !text;
  }
  function buttons() {
    button.replaceChildren(playing ? icon('pause', 19) : playTriangle(19));
    const label = t(playing ? 'voice_pause' : 'studio_play');
    button.setAttribute('aria-label', label);
    button.title = label;
    screen.setAttribute('aria-label', label + ' · ' + t('studio_preview'));
    node.classList.toggle('playing', playing);
  }
  function paint(force = false) {
    if (disposed || !renderer) return;
    if (!force && Math.abs(paintAt - pos) < 1 / 30) return;
    paintAt = pos;
    const frame = atTime(show.times, show.duration, pos).current;
    const credits = pos >= show.duration;
    const i = credits ? -1 : frame;
    const state = credits ? { ready: true } : resources.prepare(frame);
    if (i !== previous || force) {
      const m = show.photos[i];
      stage.dataset.frame = credits ? 'end' : String(i);
      stage.setAttribute(
        'aria-label',
        credits ? t('studio_credit') : m.caption || t('studio_frame', { n: i + 1, total: show.photos.length })
      );
      caption.textContent = (albumId && m?.caption) || '';
      caption.hidden = !caption.textContent;
      previous = i;
    }
    if (!stalled) announce(state.failed ? t('studio_no_image') : state.ready ? '' : t('studio_loading'));
    renderer.draw(pos);
    if (force && onTitle) onTitle(renderer.title, stage, renderer.g, credits);
    seek.value = String(pos);
    const label = clock(pos) + ' / ' + clock(duration());
    if (time.textContent !== label) {
      time.textContent = label;
      seek.setAttribute('aria-valuetext', label);
    }
  }
  function count(delta) {
    if (!albumId || reported || silent || !track?.src) return;
    listened += Math.max(0, Math.min(0.5, delta));
    if (listened >= 5) {
      reported = true;
      sb.rpc('stat_listen', { p_album: albumId, p_country: country(), p_lang: lang() }).then(
        () => {},
        () => {}
      );
    }
  }
  function pause() {
    playing = false;
    ++playId;
    audio.pause();
    cancelAnimationFrame(raf);
    buttons();
  }
  function fail() {
    if (disposed) return;
    pause();
    stalled = true;
    announce(t('studio_play_error'));
  }
  async function playAudio() {
    const id = ++playId;
    try {
      await audio.play();
    } catch (err) {
      if (id !== playId || disposed || !playing || err.name === 'AbortError') return;
      if (err.name === 'NotAllowedError' || !audio.error) fail();
    }
  }
  function sync() {
    ++playId;
    audio.pause();
    const idx = show.tracks.findIndex((s) => pos >= s.start && pos < s.start + s.duration);
    track = show.tracks[idx] || null;
    last = performance.now();
    if (track?.src && !silent) {
      if (audio.src !== track.src || audio.error) audio.src = track.src;
      try {
        audio.currentTime = Math.max(0, pos - track.start);
      } catch {
        /* start from metadata */
      }
      if (playing) playAudio();
    }
  }
  function jump(seconds) {
    pos = clamp(seconds, 0, duration());
    ended = pos >= duration();
    stalled = false;
    if (ended) pause();
    sync();
    paint(true);
  }
  function advance() {
    if (!track) return;
    const i = show.tracks.indexOf(track);
    jump(show.tracks[i + 1]?.start ?? show.duration);
  }
  function tick(now) {
    if (!playing || disposed) return;
    const before = pos;
    if (track?.src && !silent) {
      pos = track.start + Math.min(audio.currentTime, track.duration);
      count(pos - before);
      if (audio.ended || (!track.estimate && pos >= track.start + track.duration)) advance();
    } else {
      pos += Math.max(0, (now - last) / 1000);
      if (track && pos >= track.start + track.duration) advance();
    }
    last = now;
    if (pos >= duration()) {
      pos = duration();
      ended = true;
      pause();
      paint(true);
      return;
    }
    paint();
    if (playing) raf = requestAnimationFrame(tick);
  }
  function play() {
    if (disposed || playing) return;
    if (ended) pos = 0;
    ended = stalled = false;
    playing = true;
    sync();
    // Unlock the single element on the first gesture, even if the first
    // few frames are silent. Do not play the beginning of a later note.
    if (!track?.src && !audio.src && !silent) {
      const first = show.tracks.find((s) => s.src);
      if (first) {
        audio.src = first.src;
        audio.muted = true;
        audio
          .play()
          .then(() => {
            if (!track?.src) audio.pause();
            audio.muted = false;
          })
          .catch(() => {
            audio.muted = false;
          });
      }
    }
    buttons();
    paint(true);
    raf = requestAnimationFrame(tick);
  }
  function toggle() {
    playing ? pause() : play();
  }
  function clickScreen(e) {
    const g = renderer.g,
      r = stage.getBoundingClientRect();
    const x = ((e.clientX - r.left) * g.w) / r.width,
      y = ((e.clientY - r.top) * g.h) / r.height;
    if (pos < show.duration && e.detail > 0) {
      const slots = Math.min(g.slots, show.photos.length),
        step = g.thumb + g.gap;
      const start = (g.w - (slots * step - g.gap)) / 2;
      if (Math.abs(y - g.cy) < g.thumb * 0.6 && x >= start && x <= g.w - start) {
        const i = atTime(show.times, show.duration, pos).current;
        const offset = clamp(i - Math.floor((slots - 1) / 2), 0, show.photos.length - slots);
        jump(show.times[offset + Math.floor((x - start) / step)]);
        return;
      }
      if (Math.abs(y - g.lineY) < 60) {
        jump(clamp((x - g.lineX) / (g.w - 2 * g.lineX)) * show.duration);
        return;
      }
    }
    toggle();
  }
  audio.ondurationchange = () => {
    if (
      track?.src &&
      audio.src === track.src &&
      track.estimate &&
      Number.isFinite(audio.duration) &&
      audio.duration > 0
    ) {
      setDuration(show, track, audio.duration);
      total();
      build();
    }
  };
  audio.onended = () => {
    if (playing && track?.src && !silent && audio.ended) advance();
  };
  audio.onerror = async () => {
    const s = track;
    if (disposed || !s?.path || silent || !audio.error || audio.src !== s.src) return;
    if (Date.now() - (s.retryAt || 0) < 30000) return fail();
    s.retryAt = Date.now();
    const url = await resignUrl(s.path).catch(() => null);
    if (disposed || s !== track || silent) return;
    if (!url) return fail();
    s.src = url;
    sync();
  };
  const hide = () => {
    if (document.hidden) pause();
  };
  document.addEventListener('visibilitychange', hide);
  window.addEventListener('pagehide', pause);
  function dispose() {
    disposed = true;
    pause();
    cancelAnimationFrame(redraw);
    document.removeEventListener('visibilitychange', hide);
    window.removeEventListener('pagehide', pause);
    audio.onerror = audio.ondurationchange = audio.onended = null;
    audio.removeAttribute('src');
    audio.load();
    resources.dispose();
    renderer?.dispose();
    stage.width = stage.height = 1;
  }
  buttons();
  configure(design);
  return {
    node,
    play,
    toggle,
    pause,
    jump,
    dispose,
    configure,
    get position() {
      return pos;
    },
    ending: () => {
      jump(show.duration);
      play();
    },
    mute(value) {
      silent = value;
      stalled = false;
      sync();
      paint(true);
    },
    next(step) {
      const i = atTime(show.times, show.duration, pos).current;
      jump(show.times[clamp(i + step, 0, show.times.length - 1)]);
    },
  };
}
