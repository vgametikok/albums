// Responsive presentation of an already authorised get_album response. It
// doesn't request media by ID, infer permissions, or change a user's design.
import {
  avatarImg,
  composition,
  currentLang,
  el,
  icon,
  playTriangle,
  resignUrl,
  t,
  thumbEl,
} from './ui.js?v=ink261223e';
import { byBadge } from './albumview.js?v=ink261223e';
import { atTime, clock, credit, designFrom, fontFor } from './story-layout.js?v=ink261223e';
import { storyClock } from './story-clock.js?v=ink261223e';

function label(button, key) {
  button.title = t(key);
  button.setAttribute('aria-label', button.title);
}
function button(key, cls, onclick, ...children) {
  const node = el('button', { type: 'button', class: cls, onclick }, ...children);
  label(node, key);
  return node;
}
function control(key, cls, onclick, glyph) {
  return button(key, 'deck-control ' + cls, onclick, icon(glyph, 21));
}
const voiceIcon = () =>
  el(
    'span',
    { class: 'deck-waves', 'aria-hidden': 'true' },
    Array.from({ length: 5 }, () => el('i'))
  );
const two = (n) => String(n).padStart(2, '0');
const frameLabel = (i, total) => t('studio_frame', { n: i + 1, total });

export function mountAlbumEntry(slot, ctx) {
  const { data, album, author, date, pro, back, access, pending, actions, tools, setMosaic, mark, lightbox } =
    ctx;
  const { input, albumId } = data;
  // Timing adjustments and refreshed tracks are private to this player.
  const show = { ...data.show, times: [...data.show.times], tracks: data.show.tracks.map((s) => ({ ...s })) };
  const { urls } = input;
  const { photos } = show;
  const firstVoice = show.tracks.find((s) => s.src);
  const hasVoice = !!firstVoice;
  const visual = input.media.filter((m) =>
    m.kind === 'photo' ? urls[m.thumb] || urls[m.path] : m.kind === 'video' && urls[m.path]
  );
  const indices = new Map(photos.map((item, i) => [item, i]));
  const design = designFrom(data.settings, currentLang());
  const name = author.name || author.username;
  const profile = '/profile.html?u=' + encodeURIComponent(author.username);
  const count = composition(album);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const frameCount = photos.length;
  const abort = new AbortController();
  const listen = (target, event, handler, capture = false) =>
    target.addEventListener(event, handler, { signal: abort.signal, capture });
  const photoKey = (m) => (urls[m.thumb] ? m.thumb : m.path);
  const panel = el('div', { class: 'deck-buttons' }, actions, tools);
  const dates = () => el('span', { class: 'deck-meta' }, date, count && el('span', {}, ' · ' + count));
  const by = (size) =>
    el(
      'a',
      { class: 'deck-author', href: profile },
      avatarImg(author.avatar, name, size, pro),
      el('span', { dir: 'auto', text: name })
    );
  const controls = el('div', { class: 'deck-permissions' }, access, pending);
  const hasCaptions = photos.some((m) => m.caption);
  let disposed = false,
    mode = '',
    selected = -1,
    fromBoard = false,
    captionOn = true;
  let board,
    viewer,
    full = false,
    lastFocus,
    seconds = 3,
    cycle = 0;
  const repairs = new Map();
  // Only refresh paths returned to this viewer, coalescing thumbnail and
  // original failures. A missing/forbidden image must never expose its path.
  function recover(node, path, fallback) {
    node.addEventListener(
      'error',
      async function retry() {
        if (disposed || !node.isConnected) return;
        let repair = repairs.get(path);
        if (!repair || Date.now() - repair.at > 30000) {
          repair = { at: Date.now(), promise: resignUrl(path).catch(() => null) };
          repairs.set(path, repair);
        }
        const fresh = await repair.promise;
        if (disposed || !node.isConnected) return;
        if (!fresh || fresh === node.src) return fallback?.();
        urls[path] = fresh;
        if (fallback) node.addEventListener('error', fallback, { once: true });
        node.src = fresh;
      },
      { once: true }
    );
    return node;
  }
  const image = (m, small, { alt = '', fallback, active = false } = {}) => {
    const path = small ? photoKey(m) : urls[m.path] ? m.path : m.thumb;
    const node = el('img', {
      alt,
      draggable: 'false',
      decoding: 'async',
      loading: small && !active ? 'lazy' : 'eager',
      fetchpriority: active ? 'high' : 'auto',
    });
    recover(node, path, fallback);
    node.src = urls[path];
    return node;
  };
  const menu = tools.querySelector('details');
  function closeMenu() {
    if (menu) menu.open = false;
  }
  function showBoard() {
    if (full) leaveFull();
    auto = false;
    playback.pause();
    mode = 'board';
    closeMenu();
    if (!board) board = makeBoard();
    const { root, heading, bar, buttons } = board;
    bar.replaceChildren(back, controls);
    buttons.prepend(panel);
    slot.replaceChildren(root);
    slot.dataset.view = 'mosaic';
    setMosaic(true);
    (lastFocus?.isConnected ? lastFocus : heading).focus({ preventScroll: true });
    if (lastFocus?.isConnected) lastFocus.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    else root.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function makeBoard() {
    const bar = el('div', { class: 'deck-links' });
    const heading = el('h1', { tabindex: '-1', dir: 'auto', text: album.title, title: album.title });
    const text = el(
      'div',
      { class: 'deck-intro' },
      bar,
      heading,
      el('div', { class: 'deck-line' }, by(34), dates())
    );
    const play = el(
      'button',
      { type: 'button', class: 'deck-play-all', onclick: () => openAt(0, true, play) },
      playTriangle(18),
      t(hasVoice ? 'narr_listen' : 'player_show'),
      el('span', { text: clock(playback.duration()) })
    );
    const buttons = el('div', { class: 'deck-board-actions' }, play);
    const tiles = visual.map((item, index) => {
      const video = item.kind === 'video';
      const key = photoKey(item);
      const tile = el('button', {
        type: 'button',
        class: 'deck-tile',
        'data-am': item.am_id,
        'aria-label':
          (video
            ? t('studio_play')
            : frameLabel(indices.get(item) ?? index, indices.has(item) ? frameCount : visual.length)) +
          (item.caption ? ' · ' + item.caption : ''),
        onclick: () => {
          if (video || !indices.has(item)) return lightbox(visual, urls, index);
          openAt(indices.get(item), false, tile);
        },
      });
      if (video) {
        const preview = thumbEl(key, urls[key], urls[item.thumb] ? null : 'video');
        if (preview) tile.append(recover(preview, key));
        tile.append(el('span', { class: 'deck-video' }, playTriangle(21)));
      } else {
        tile.append(image(item, index !== 0));
      }
      tile.append(
        el(
          'span',
          { class: 'tile-hint' },
          el('span', { dir: 'auto', text: item.caption || '' }),
          icon('expand', 18)
        )
      );
      return el('div', { class: 'deck-cell' }, tile, byBadge(item), mark(item));
    });
    const first = el(
      'div',
      { class: 'deck-mosaic', 'data-count': Math.min(tiles.length, 10) },
      tiles.slice(0, 10)
    );
    const more = tiles.length > 10 ? el('div', { class: 'deck-continued' }, tiles.slice(10)) : null;
    const root = el(
      'section',
      { class: 'deck-board' },
      el('div', { class: 'deck-heading' }, text, buttons),
      first,
      more
    );
    return { root, heading, bar, buttons };
  }

  const layers = [el('div', { class: 'deck-layer' }), el('div', { class: 'deck-layer' })];
  const screen = button('studio_play', 'deck-photos', toggle, ...layers);
  const endCredit = credit(data.author, design.custom_name);
  const ending = el(
    'div',
    { class: 'deck-ending' },
    avatarImg(data.author.avatar, data.author.username || name, 108),
    el('strong', { dir: 'auto', text: endCredit || name }),
    el('span', {}, el('img', { src: '/icon.svg', alt: '' }), 'albums.ink')
  );
  const note = el('span', { class: 'deck-note', role: 'status', hidden: true });
  const spoken = el('div', { class: 'deck-caption', hidden: true, dir: 'auto' });
  const heads = el('div', { class: 'deck-head' });
  const frameAuthor = el('div', { class: 'deck-contributor' });
  const title = el('h1', { dir: 'auto', text: design.title || album.title, title: album.title });
  const [family, weight, ratio] = fontFor(design.locale, design.style);
  title.style.fontFamily = family + ', Manrope, sans-serif';
  title.style.fontWeight = String(weight);
  title.style.setProperty('--scale', ratio);
  const creditLine = el('div', { class: 'deck-credit' }, title);
  const portrait = matchMedia('(orientation: portrait) and (max-width: 720px)');
  const authorLink = by(41);
  const meta = dates();
  const byline = el('div', { class: 'deck-byline' });
  const below = el('div', { class: 'deck-below' }, byline);
  const counter = el('span', { class: 'deck-count' });
  const hear = button('player_listen', 'deck-hear', toggle, icon('sound', 24), t('player_listen'));
  hear.hidden = true;
  const later =
    firstVoice?.start > 0
      ? button(
          'player_voice_at',
          'deck-later',
          () => {
            auto = false;
            playback.jump(firstVoice.start);
            if (playback.silent) playback.mute(false);
            if (!playback.playing) playback.play();
          },
          voiceIcon(),
          t('player_voice_at', { time: clock(firstVoice.start) })
        )
      : null;
  if (later) {
    later.title = later.textContent;
    later.setAttribute('aria-label', later.title);
  }
  const info = el(
    'div',
    { class: 'deck-info' },
    creditLine,
    el('div', { class: 'deck-status' }, counter, later)
  );
  const prev = control('studio_previous', 'deck-arrow left', () => step(-1), 'chevL');
  const next = control('studio_next', 'deck-arrow right', () => step(1), 'chevR');
  const play = button('studio_play', 'deck-toggle', toggle);
  const time = el('span', { class: 'deck-time' });
  const position = el(
    'span',
    { class: 'deck-progress' },
    el('span', { class: 'deck-dot' }, el('img', { alt: '', src: '/icon.svg' }))
  );
  const track = el('input', {
    type: 'range',
    class: 'deck-seek',
    min: 0,
    value: 0,
    step: 0.01,
    'aria-label': t('studio_seek'),
  });
  const segments = el('div', { class: 'deck-segments' });
  const line = el(
    'div',
    { class: 'deck-timeline' },
    el('div', { class: 'deck-rail' }, position, segments),
    track
  );
  const thumbs = el('div', { class: 'deck-strip', role: 'group', 'aria-label': t('player_all') });
  const captions = control(
    'player_captions',
    'deck-cc',
    () => {
      captionOn = !captionOn;
      captions.setAttribute('aria-pressed', String(captionOn));
      updateCaption();
    },
    'captions'
  );
  captions.setAttribute('aria-pressed', 'true');
  const sound = control(
    'player_mute',
    'deck-sound',
    () => {
      if (playback.blocked) return toggle();
      const start = playback.silent;
      playback.mute(!start);
      if (start && !playback.playing) playback.play();
    },
    'sound'
  );
  const pace = el('span', { text: t('player_seconds', { n: seconds }) });
  const speed = el(
    'select',
    { 'aria-label': t('player_delay', { n: seconds }), onchange: changeSpeed },
    [2, 3, 5, 8].map((n) => el('option', { value: n, selected: n === seconds }, t('player_delay', { n })))
  );
  const tempo = el('label', { class: 'deck-tempo' }, icon('timer', 17), pace, icon('down', 13), speed);
  const expand = control('studio_expand', 'deck-expand', toggleFull, 'expand');
  const boardButton = control('player_all', 'deck-grid', showBoard, 'grid');
  const extras = el(
    'div',
    { class: 'deck-extras' },
    hasCaptions && captions,
    hasVoice ? sound : tempo,
    boardButton,
    expand
  );
  const tray = el(
    'div',
    { class: 'deck-tray' },
    line,
    el('div', { class: 'deck-bar' }, el('div', { class: 'deck-start' }, play, time), thumbs, extras)
  );
  const allPhotos = button('player_all', 'deck-return', showBoard, icon('grid', 17), t('player_all'));
  const leave = button(
    'back_to_album',
    'deck-return deck-leave',
    leaveFull,
    icon('back', 17),
    t('back_to_album')
  );
  const rotate = button('player_rotate', 'deck-rotate', turnStage, icon('rotate', 23), t('player_rotate'));
  rotate.hidden = true;
  const stage = el(
    'div',
    { class: 'deck-stage' },
    screen,
    ending,
    heads,
    leave,
    rotate,
    hasVoice && hear,
    frameCount > 1 && prev,
    frameCount > 1 && next,
    frameAuthor,
    spoken,
    note,
    info,
    tray
  );
  viewer = el('section', { class: 'deck-viewer', 'aria-label': t('studio_preview') }, stage);
  let lastThumb,
    front = 0,
    drawAt = -1,
    lastLabel = '',
    firstReady = false,
    auto = false,
    scrolling = false,
    missingImage = false;
  const playback = storyClock({
    show,
    albumId,
    buttons,
    paint,
    onDuration: durationChanged,
    onError() {
      if (!playback.blocked) announce(t('studio_play_error'));
    },
    onFinish() {
      // Leave the first photo visible after the credit instead of covering
      // the album indefinitely with its author's name.
      playback.jump(0);
      play.replaceChildren(icon('replay', 21));
      label(play, 'player_replay');
    },
  });
  function announce(msg) {
    note.hidden = !msg;
    if (note.textContent !== msg) note.textContent = msg;
  }
  function durationChanged() {
    const total = playback.duration();
    track.max = String(total);
    const marks = frameCount <= 70 ? [...show.times.slice(1), show.duration] : [show.duration];
    segments.replaceChildren(...marks.map((t) => el('i', { style: 'left:' + (100 * t) / total + '%' })));
    if (board) board.buttons.querySelector('.deck-play-all span:last-child').textContent = clock(total);
  }
  function changeSpeed() {
    if (hasVoice) return;
    const n = Number(speed.value);
    if (![2, 3, 5, 8].includes(n)) return;
    const position = playback.position;
    const target =
      position < show.duration ? (position / seconds) * n : frameCount * n + (position - show.duration);
    seconds = n;
    pace.textContent = t('player_seconds', { n });
    speed.setAttribute('aria-label', t('player_delay', { n }));
    // A silent album has one timing segment per visible photo.
    show.duration = frameCount * n;
    show.tracks.forEach((s, i) => {
      s.start = show.times[i] = i * n;
      s.duration = n;
    });
    durationChanged();
    playback.jump(target);
  }
  function buttons() {
    if (disposed) return;
    play.replaceChildren(playback.playing ? icon('pause', 21) : playTriangle(21, 'currentColor'));
    hear.hidden = !playback.blocked;
    const key = playback.playing ? 'voice_pause' : playback.blocked ? 'player_listen' : 'studio_play';
    if (hasVoice) label(sound, playback.blocked || playback.silent ? 'player_sound' : 'player_mute');
    label(play, key);
    label(screen, key);
    viewer.classList.toggle('playing', playback.playing);
  }
  function updateCaption() {
    spoken.textContent = photos[selected]?.caption || '';
    spoken.hidden = !spoken.textContent || !captionOn || playback.position >= show.duration;
  }
  function step(delta) {
    auto = false;
    const i = (selected + delta + frameCount) % frameCount;
    playback.jump(show.times[i]);
  }
  function toggle() {
    auto = false;
    playback.toggle();
  }
  function maybeStart() {
    if (!auto || !firstReady || document.hidden || disposed || mode !== 'show') return;
    const box = viewer.getBoundingClientRect();
    if (box.bottom <= 0 || box.top >= innerHeight) return;
    auto = false;
    playback.play(true);
  }
  function reveal(index) {
    const current = photos[index];
    const id = ++cycle;
    const previous = layers[front],
      layer = layers[1 - front];
    const valid = () => !disposed && id === cycle && mode === 'show';
    const canPreview =
      urls[current.thumb] && urls[current.path] && urls[current.thumb] !== urls[current.path];
    let ready = false,
      remaining = canPreview ? 2 : 1;
    const showPhoto = (missing = false) => {
      if (!valid() || ready) return;
      ready = true;
      previous.classList.remove('visible');
      layer.classList.add('visible');
      firstReady = true;
      missingImage = missing;
      if (!playback.stalled) announce(missing ? t('studio_no_image') : '');
      maybeStart();
    };
    const failed = () => {
      if (!valid() || ready || --remaining) return;
      // Keep the narration and the next frames available, even if this
      // particular photo has disappeared or its URL could not be renewed.
      layer.replaceChildren();
      showPhoto(true);
    };
    const active = { alt: current.caption || frameLabel(index, frameCount), fallback: failed, active: true };
    const imageNode = image(current, false, active);
    imageNode.hidden = true;
    const blur = image(current, true);
    blur.className = 'deck-blur';
    const preview = canPreview ? image(current, true, active) : null;
    preview?.addEventListener('load', () => showPhoto(), { once: true });
    imageNode.addEventListener(
      'load',
      () => {
        if (!valid()) return;
        imageNode.hidden = false;
        preview?.remove();
        showPhoto();
      },
      { once: true }
    );
    layer.replaceChildren(blur, ...(preview ? [preview] : []), imageNode);
    front = 1 - front;
    missingImage = false;
    if (!firstReady) announce(t('studio_loading'));
    frameAuthor.replaceChildren(...[byBadge(current), mark(current)].filter(Boolean));
    counter.textContent = two(index + 1) + ' / ' + two(frameCount);
    viewer.dataset.frame = String(index);
    if (lastThumb) lastThumb.removeAttribute('aria-current');
    lastThumb = thumbs.children[index];
    lastThumb.setAttribute('aria-current', 'true');
    scrollStrip();
  }
  function scrollStrip() {
    if (!lastThumb || !thumbs.clientWidth) return;
    const left = lastThumb.offsetLeft - (thumbs.clientWidth - lastThumb.offsetWidth) / 2;
    thumbs.scrollTo({ left, behavior: reduce.matches ? 'instant' : 'smooth' });
  }
  function paint(force = false) {
    if (disposed || mode !== 'show') return;
    const pos = playback.position;
    if (!force && Math.abs(drawAt - pos) < 1 / 30) return;
    drawAt = pos;
    const credits = pos >= show.duration;
    if (later) later.hidden = pos >= firstVoice.start || playback.blocked;
    const index = atTime(show.times, show.duration, pos).current;
    if (index !== selected || credits !== viewer.classList.contains('credits')) {
      viewer.classList.toggle('credits', credits);
      if (credits) {
        viewer.dataset.frame = 'end';
        announce('');
      } else reveal(index);
      selected = index;
      updateCaption();
    }
    if (force) {
      if (hasVoice) {
        sound.replaceChildren(icon(playback.silent ? 'muted' : 'sound', 21));
        label(sound, playback.blocked || playback.silent ? 'player_sound' : 'player_mute');
      }
      if (!playback.stalled && firstReady && !missingImage) announce('');
    }
    const total = playback.duration();
    if (!scrolling) track.value = String(pos);
    position.style.width = (100 * pos) / total + '%';
    const stamp = clock(pos) + ' / ' + clock(total);
    if (stamp !== lastLabel) {
      lastLabel = stamp;
      time.textContent = stamp;
      track.setAttribute('aria-valuetext', stamp);
    }
  }

  // Keep the photo clear on phones. Reuse the real owner and viewer
  // controls across rotation without remounting the clock or the frame.
  function placeDetails() {
    if (mode !== 'show' || disposed) return;
    const backButton = fromBoard ? allPhotos : back;
    if (portrait.matches && !full) {
      heads.replaceChildren(backButton);
      byline.replaceChildren(authorLink, meta);
      below.append(panel, controls);
      slot.append(below);
    } else {
      below.remove();
      heads.replaceChildren(backButton, controls, panel);
      creditLine.append(authorLink, meta);
    }
  }
  listen(portrait, 'change', placeDetails);
  if (menu) {
    listen(menu, 'toggle', () => {
      if (!menu.open || !below.contains(menu)) return;
      menu.querySelector('.album-menu-items')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
  }

  function openAt(index = 0, playNow = false, trigger = null) {
    // A new visit starts the player as soon as the first image is ready,
    // including albums without sound. A deliberate tile selection stays still.
    auto = !trigger;
    fromBoard = !!trigger;
    lastFocus = trigger;
    closeMenu();
    for (const media of document.querySelectorAll('#app audio,#app video')) media.pause();
    boardButton.hidden = fromBoard;
    hear.hidden = true;
    if (!thumbs.childElementCount) {
      thumbs.append(
        ...photos.map((photo, i) => {
          const jump = button(
            'studio_play',
            'deck-thumb',
            () => {
              auto = false;
              playback.jump(show.times[i]);
            },
            image(photo, true)
          );
          jump.title = photo.caption || frameLabel(i, frameCount);
          jump.setAttribute('aria-label', frameLabel(i, frameCount));
          return jump;
        })
      );
    }
    slot.replaceChildren(viewer);
    slot.dataset.view = 'slideshow';
    setMosaic(false);
    mode = 'preparing';
    playback.pause();
    playback.mute(false);
    buttons();
    playback.jump(show.times[index]);
    mode = 'show';
    placeDetails();
    selected = -1;
    firstReady = false;
    durationChanged();
    paint(true);
    if (trigger) {
      viewer.scrollIntoView({ block: 'start', behavior: 'instant' });
      play.focus({ preventScroll: true });
    }
    if (playNow) playback.play();
  }
  const inactive = [];
  function isolateScreen(active) {
    if (!active) {
      inactive.splice(0).forEach((node) => {
        node.inert = false;
      });
      return;
    }
    // CSS fullscreen must not leave a keyboard path to the hidden page.
    for (const node of document.querySelectorAll('#shell,.mobnav,.site-foot,.album-cols')) {
      if (!node.inert) {
        node.inert = true;
        inactive.push(node);
      }
    }
  }
  // The device stays in control of orientation. A temporary button also
  // lets someone turn the stage by hand when system rotation is disabled.
  const upright = matchMedia('(orientation: portrait)');
  const touchScreen = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  viewer.classList.toggle('touch', touchScreen);
  let turnTimer;
  function resetTurn() {
    clearTimeout(turnTimer);
    rotate.hidden = true;
    viewer.classList.remove('turned');
    rotate.setAttribute('aria-pressed', 'false');
  }
  function turnStage() {
    clearTimeout(turnTimer);
    if (viewer.classList.contains('turned')) {
      resetTurn();
      expand.focus({ preventScroll: true });
    } else {
      viewer.classList.add('turned');
      rotate.setAttribute('aria-pressed', 'true');
    }
    scrollStrip();
  }
  listen(upright, 'change', () => {
    resetTurn();
    scrollStrip();
  });
  function styleFull(value) {
    full = value;
    placeDetails();
    isolateScreen(full);
    viewer.classList.toggle('expanded', full);
    document.body.classList.toggle('deck-full', full);
    expand.replaceChildren(icon(full ? 'shrink' : 'expand', 21));
    label(expand, full ? 'player_exit' : 'studio_expand');
    resetTurn();
    if (full && upright.matches && touchScreen) {
      rotate.hidden = false;
      turnTimer = setTimeout(() => {
        if (document.activeElement === rotate) expand.focus({ preventScroll: true });
        rotate.hidden = true;
      }, 5000);
    }
    if (!disposed) expand.focus({ preventScroll: true });
    scrollStrip();
  }
  async function toggleFull() {
    if (full) return leaveFull();
    closeMenu();
    // Expanding a blocked player is a playback gesture. Do not resume a
    // manually paused album or override a deliberate mute.
    if (playback.blocked) toggle();
    styleFull(true);
    try {
      await viewer.requestFullscreen?.({ navigationUI: 'hide' });
    } catch {
      /* The CSS stage still fills the viewport on embedded and iOS browsers. */
    }
  }
  function leaveFull() {
    styleFull(false);
    if (document.fullscreenElement === viewer) document.exitFullscreen().catch(() => {});
  }
  listen(document, 'fullscreenchange', () => {
    if (document.fullscreenElement !== viewer && full) styleFull(false);
  });
  listen(window, 'pagehide', () => {
    if (full) leaveFull();
  });
  listen(document, 'click', (e) => {
    if (!tools.contains(e.target)) closeMenu();
  });
  listen(document, 'keydown', (e) => {
    if (e.key === 'Escape' && full) {
      leaveFull();
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && tools.querySelector('[open]')) {
      closeMenu();
      tools.querySelector('summary')?.focus();
      return;
    }
    if (
      mode !== 'show' ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.defaultPrevented ||
      document.querySelector('dialog[open],.modal-bg,.ink-menu[open]') ||
      e.target.closest('input,select,textarea,[contenteditable]')
    )
      return;
    if (!viewer.contains(e.target) && e.target !== document.body) return;
    const box = viewer.getBoundingClientRect();
    if (!full && (box.bottom < innerHeight * 0.4 || box.top > innerHeight * 0.6)) return;
    if (e.key === 'Escape' && fromBoard) showBoard();
    else if (e.key === ' ' && !e.target.closest('button,summary,a')) toggle();
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else return;
    e.preventDefault();
  });
  listen(track, 'input', () => {
    auto = false;
    playback.jump(Number(track.value));
  });
  let resume = false;
  listen(track, 'pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    auto = false;
    scrolling = true;
    resume = playback.playing || playback.blocked;
    if (resume) playback.pause();
    // Native range controls capture their own thumb, including on WebKit.
  });
  function release() {
    if (!scrolling) return;
    scrolling = false;
    if (resume && mode === 'show' && !playback.ended) playback.play();
    resume = false;
  }
  listen(track, 'lostpointercapture', release);
  listen(window, 'pointerup', release);
  listen(window, 'pointercancel', release);
  listen(window, 'resize', scrollStrip);
  // A clip, a chapter note and the main story should never talk over each other.
  listen(
    document,
    'play',
    (e) => {
      if (e.target.matches?.('video,audio') && !e.target.muted) {
        auto = false;
        if (playback.playing) playback.pause();
      }
    },
    true
  );
  listen(slot, 'click', (e) => {
    if (e.target.closest('.deck-buttons,.deck-permissions')) {
      auto = false;
      if (playback.playing) playback.pause();
    }
  });
  // Start a newly opened background tab on its first visit. Never
  // resume a session the visitor has already left or manually paused.
  listen(document, 'visibilitychange', maybeStart);
  const visible = new IntersectionObserver(([entry]) => {
    if (mode !== 'show') return;
    if (entry.isIntersecting) maybeStart();
    else if (playback.playing) playback.pause();
  });
  visible.observe(viewer);
  function dispose() {
    disposed = true;
    if (full) leaveFull();
    abort.abort();
    visible.disconnect();
    playback.dispose();
    cycle++;
  }
  try {
    openAt();
    return { dispose };
  } catch (e) {
    dispose();
    throw e;
  }
}
