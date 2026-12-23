// One audio element across the whole show, including iOS. A clip's clock
// follows actual playback. Silent slides and the outro use elapsed time.
import { storyClock } from './story-clock.js?v=ink261223e';
import { el, icon, t, playTriangle, resignUrl } from './ui.js?v=ink261223e';
import { asPhoto, atTime, clamp, clock, fontFor, fontString, geometry } from './story-layout.js?v=ink261223e';
import { makeRenderer } from './story-canvas.js?v=ink261223e';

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
      return {
        ready: !!(thumb?.pic || full?.pic),
        failed: (!thumb || thumb.failed) && (!full || full.failed),
      };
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
  const button = el('button', { class: 'player-toggle', type: 'button', onclick: () => playback.toggle() });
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
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let renderer = null,
    disposed = false,
    redraw = 0,
    paintAt = -1,
    version = 0,
    previous = -1;
  const playback = storyClock({
    show,
    albumId,
    paint,
    buttons,
    onDuration() {
      total();
      build();
    },
    onError() {
      announce(t('studio_play_error'));
    },
  });
  const { duration, jump } = playback;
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
    const playing = playback.playing;
    button.replaceChildren(playing ? icon('pause', 19) : playTriangle(19));
    const label = t(playing ? 'voice_pause' : 'studio_play');
    button.setAttribute('aria-label', label);
    button.title = label;
    screen.setAttribute('aria-label', label + ' · ' + t('studio_preview'));
    node.classList.toggle('playing', playing);
  }
  function paint(force = false) {
    if (disposed || !renderer) return;
    const pos = playback.position;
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
    if (!playback.stalled)
      announce(state.failed ? t('studio_no_image') : state.ready ? '' : t('studio_loading'));
    renderer.draw(pos);
    if (force && onTitle) onTitle(renderer.title, stage, renderer.g, credits);
    seek.value = String(pos);
    const label = clock(pos) + ' / ' + clock(duration());
    if (time.textContent !== label) {
      time.textContent = label;
      seek.setAttribute('aria-valuetext', label);
    }
  }
  function clickScreen(e) {
    const pos = playback.position;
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
    playback.toggle();
  }
  function dispose() {
    disposed = true;
    playback.dispose();
    cancelAnimationFrame(redraw);
    resources.dispose();
    renderer?.dispose();
    stage.width = stage.height = 1;
  }
  buttons();
  configure(design);
  const { play, pause, toggle, mute, next, ending } = playback;
  return {
    node,
    play,
    pause,
    toggle,
    jump,
    mute,
    next,
    ending,
    dispose,
    configure,
    get position() {
      return playback.position;
    },
  };
}
