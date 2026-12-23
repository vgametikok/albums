import { sb, currentUser } from './sb.js?v=ink261223f';
import { el, t, icon, signUrls, attachMediaRefresh } from './ui.js?v=ink261223f';
import { uploadMedia } from './upload.js?v=ink261223f';
import { audioMeter, canRecord, microphone } from './voice-input.js?v=ink261223f';

const take = (key, cls, onclick, ...content) =>
  el(
    'button',
    {
      class: cls,
      type: 'button',
      onclick,
      'aria-label': t(key),
      title: t(key),
    },
    ...(content.length ? content : [t(key)])
  );

export function composeVoice(ctx, initial) {
  const { items, album } = ctx.getState();
  const photos = items.filter((i) => i.media?.kind === 'photo').sort((a, b) => a.position - b.position);
  if (
    !photos.length ||
    !ctx.isOwner ||
    currentUser()?.id !== ctx.actor ||
    document.querySelector('.studio-dialog[open]')
  )
    return;
  // Never auto-replace media on a published album. For a draft, finish and
  // link the current take before allowing any navigation away from its photo.
  const draft = !album.published_at;
  const meter = audioMeter();
  const dialog = el('dialog', { class: 'studio-dialog voice-dialog', 'aria-labelledby': 'voice-heading' });
  const heading = el('h2', { id: 'voice-heading' });
  const message = el('p', { class: 'take-message', role: 'status', 'aria-live': 'polite' });
  const film = el('div', { class: 'take-strip' });
  const photo = el('img', { class: 'take-image', alt: '' });
  const blur = el('img', { class: 'take-blur', alt: '' });
  const hero = el('div', { class: 'take-photo' }, blur, photo);
  const status = (text, error = false) => {
    message.textContent = text;
    message.classList.toggle('has-error', error);
  };
  let index = Math.max(
    0,
    photos.findIndex((it) => it.id === initial)
  );
  let player = null,
    localUrl = null,
    urls = {},
    saving = false,
    disposed = false;
  let pending = null,
    afterSave = null,
    loading = true,
    transition = false;
  const item = () => photos[index];
  const current = () => ctx.actor === currentUser()?.id && album.id === ctx.albumId;
  const busy = () => saving || loading || transition;
  const mic = microphone(meter, {
    onChange: () => update(),
    onStop: (file, seconds) => newTake(file, seconds),
    onError: (err) => {
      afterSave = null;
      restore();
      status(err, true);
    },
  });
  const next = take('studio_next', 'take-next studio-solid', () =>
    leave(() => {
      if (index === photos.length - 1) preview();
      else select(index + 1);
    })
  );
  const view = take('studio_preview', 'take-view', () => leave(preview));
  const close = take('req_close', 'studio-icon take-close', () => leave(dismiss), icon('x', 22));
  const previous = take(
    'studio_previous',
    'studio-icon take-prev',
    () => leave(() => select(index - 1)),
    icon('chevL', 23)
  );
  const whole = take('studio_whole', 'take-whole', () =>
    leave(() => {
      dismiss();
      ctx.openWhole();
    })
  );
  const input = el('input', {
    type: 'file',
    accept: 'audio/*,.weba',
    hidden: true,
    onchange: (e) => {
      const file = e.currentTarget.files[0];
      e.currentTarget.value = '';
      if (!file || busy() || mic.state !== 'idle') return;
      if (!file.size || (!/^audio\//.test(file.type) && !/\.weba$/i.test(file.name))) {
        status(t('err_audio'), true);
        return;
      }
      newTake(file.type ? file : new File([file], file.name, { type: 'audio/webm' }));
    },
  });
  const upload = take('narr_upload', 'take-upload studio-ghost', () => input.click());
  const record = take(
    'narr_record',
    'take-record studio-solid',
    () => {
      player?.pause();
      status(t('voice_permission'));
      mic.start();
    },
    icon('mic', 20),
    t('narr_record')
  );
  const pause = take('voice_pause', 'take-pause studio-ghost', () => mic.pause());
  const stop = take('narr_stop', 'take-stop studio-solid', () => mic.stop(), icon('stop', 19), t('narr_stop'));
  const listen = take('studio_listen', 'take-listen studio-solid', async () => {
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    try {
      await player.play();
    } catch {
      status(t('studio_play_error'), true);
    }
  });
  const del = take('voice_delete', 'take-delete studio-ghost', remove, t('delete'));
  const retry = take('save', 'take-save studio-solid', save);
  const reset = take('cancel', 'take-cancel', () => {
    afterSave = null;
    mic.discard();
    restore();
  });
  const controls = el('div', { class: 'take-actions' }, input, record, upload, pause, stop, listen, del, retry);
  const nav = el('nav', { class: 'take-nav' }, previous, view, next);
  const seek = el('input', {
    type: 'range',
    min: 0,
    max: 1000,
    value: 0,
    'aria-label': t('studio_seek'),
    oninput: () => {
      if (player && length() > 0) player.currentTime = (Number(seek.value) * length()) / 1000;
    },
  });
  const waveform = el('div', { class: 'take-wave' }, meter.node, seek);
  const tiles = photos.map((it, i) =>
    el(
      'button',
      { type: 'button', class: 'take-tile', onclick: () => leave(() => select(i)) },
      el('img', { alt: '', loading: 'lazy' })
    )
  );
  film.append(...tiles);
  dialog.append(
    el(
      'div',
      { class: 'voice-inner' },
      el('header', { class: 'studio-head' }, heading, close),
      hero,
      film,
      waveform,
      message,
      controls,
      reset,
      nav,
      whole
    )
  );
  document.body.append(dialog);
  dialog.showModal();
  dialog.oncancel = (e) => {
    e.preventDefault();
    leave(dismiss);
  };
  document.addEventListener('visibilitychange', hide);
  window.addEventListener('pagehide', hide);
  window.addEventListener('beforeunload', guard);
  select(index);
  load();

  async function load() {
    try {
      const paths = photos.flatMap((it) => [
        it.media.thumb_path || it.media.storage_path,
        it.voice?.storage_path,
      ]);
      urls = await signUrls(paths);
      if (disposed) return;
      tiles.forEach((tile, i) => {
        const m = photos[i].media;
        const src = urls[m.thumb_path] || urls[m.storage_path];
        if (src) tile.firstChild.src = src;
      });
      loading = false;
      select(index);
    } catch {
      loading = false;
      update();
      status(t('editor_retry'), true);
    }
  }
  function update() {
    if (disposed) return;
    const state = mic.state;
    const active = state === 'recording' || state === 'paused';
    const occupied = state !== 'idle';
    const hasAudio = !!(item().voice_media_id || pending);
    const locked = busy() || state === 'stopping';
    const last = index === photos.length - 1;
    const resume = state === 'paused';
    const playing = player && !player.paused;
    heading.textContent = t('studio_frame', { n: index + 1, total: photos.length });
    hero.classList.toggle('listening', !!playing);
    waveform.classList.toggle('live', active);
    seek.hidden = occupied || !player || !hasAudio;
    record.hidden = occupied || !!pending || !canRecord();
    record.classList.toggle('again', hasAudio);
    record.lastChild.textContent = t(hasAudio ? 'studio_again' : 'narr_record');
    record.setAttribute('aria-label', record.lastChild.textContent);
    record.title = record.lastChild.textContent;
    upload.hidden = occupied || !!pending;
    reset.hidden = !active;
    pause.hidden = stop.hidden = !active;
    pause.textContent = t(resume ? 'studio_resume' : 'voice_pause');
    pause.setAttribute('aria-label', pause.textContent);
    pause.title = pause.textContent;
    listen.hidden = !hasAudio || occupied || !player;
    listen.textContent = t(playing ? 'voice_pause' : 'studio_listen');
    listen.setAttribute('aria-label', listen.textContent);
    listen.title = listen.textContent;
    del.hidden = occupied || !hasAudio;
    retry.hidden = !pending || saving;
    retry.textContent = t(pending?.failed ? 'net_error_retry' : 'save');
    retry.setAttribute('aria-label', retry.textContent);
    next.textContent = t(last ? 'studio_preview' : !hasAudio && !active ? 'studio_skip' : 'studio_next');
    next.setAttribute('aria-label', next.textContent);
    next.title = next.textContent;
    view.hidden = last;
    previous.disabled = locked || !index || state === 'waiting';
    for (const b of [record, upload, stop, pause, del, listen, retry, next, view, whole, reset]) {
      b.disabled = locked || state === 'waiting';
    }
    close.disabled = saving || state === 'stopping';
    tiles.forEach((tile, i) => {
      const voiced = !!photos[i].voice_media_id;
      tile.classList.toggle('has-voice', voiced);
      tile.setAttribute(
        'aria-label',
        t('studio_frame', { n: i + 1, total: photos.length }) + (voiced ? ' · ' + t('voice_saved') : '')
      );
      tile.setAttribute('aria-current', String(index === i));
      tile.disabled = locked || state === 'waiting';
    });
    if (active) status(t(resume ? 'studio_paused' : draft ? 'studio_recording' : 'voice_recording'));
  }
  function length() {
    return player && isFinite(player.duration) && player.duration > 0
      ? player.duration
      : Number(pending?.seconds || item().voice?.duration_seconds || 0);
  }
  function releasePlayer() {
    if (player) {
      const old = player;
      player = null;
      old.pause();
      old.removeAttribute('src');
      old.load();
    }
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = null;
  }
  function listenTo(url, path) {
    if (!url) return;
    const audio = (player = el('audio', { preload: 'metadata' }));
    const paint = () => {
      if (player !== audio || mic.state !== 'idle') return;
      const ratio = length() > 0 ? audio.currentTime / length() : 0;
      seek.value = String(Math.floor(ratio * 1000));
      meter.draw(audio.currentTime || length(), ratio);
    };
    audio.ontimeupdate = paint;
    audio.onloadedmetadata = paint;
    audio.onplay =
      audio.onpause =
      audio.onended =
        () => {
          if (player === audio) update();
        };
    if (path) attachMediaRefresh(audio, path);
    audio.src = url;
    paint();
  }
  function restore() {
    pending = null;
    releasePlayer();
    meter.clear();
    const path = item().voice?.storage_path;
    if (path) {
      const target = item();
      const connect = (url) => {
        if (disposed || item() !== target || pending || mic.state !== 'idle' || player) return;
        if (!url) {
          status(t('studio_play_error'), true);
          return;
        }
        urls[path] = url;
        listenTo(url, path);
        meter.read(url, length(), player);
        update();
      };
      if (urls[path]) connect(urls[path]);
      else
        signUrls([path]).then(
          (map) => connect(map[path]),
          () => connect(null)
        );
    }
    update();
    status(
      t(
        item().voice_media_id
          ? draft
            ? 'studio_saved'
            : 'voice_saved'
          : !canRecord()
            ? 'voice_unavailable'
            : draft
              ? 'studio_prompt'
              : 'studio_published'
      )
    );
  }
  function select(i) {
    if (disposed) return;
    index = i;
    const m = item().media;
    const thumb = urls[m.thumb_path] || urls[m.storage_path];
    if (thumb) {
      blur.src = photo.src = thumb;
      photo.alt = item().caption || t('studio_frame', { n: i + 1, total: photos.length });
    }
    if (!loading && !thumb) {
      photo.removeAttribute('src');
      blur.removeAttribute('src');
      photo.alt = t('studio_no_image');
    }
    restore();
    if (!loading) tiles[i].scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
  }
  function newTake(file, seconds = 0) {
    if (disposed || !current()) return;
    releasePlayer();
    if (!seconds) meter.clear();
    pending = { file, seconds };
    localUrl = URL.createObjectURL(file);
    listenTo(localUrl);
    if (!seconds) {
      const audio = player;
      audio.addEventListener(
        'loadedmetadata',
        () => {
          if (audio === player) meter.read(file, length(), player);
        },
        { once: true }
      );
    }
    update();
    if (draft) save();
    else {
      afterSave = null;
      status(t('studio_published'));
    }
  }
  async function save() {
    if (!pending || saving || !current()) return;
    const target = item(),
      take = pending;
    player?.pause();
    saving = true;
    ctx.busyInc();
    update();
    status(t('narr_uploading'));
    try {
      take.media ||= await uploadMedia(take.file, null, {
        audioSeconds: take.seconds,
        maxAudioSeconds: 301,
        beforeUpload: ctx.ensureAlbum,
        onThrottle: () => status(t('studio_rate')),
      });
      if (!current()) throw new Error();
      const m = take.media;
      const result = await sb.rpc('album_voice_set', { p_am: target.id, p_media: m.id });
      if (result.error || result.data?.ok !== true) throw new Error();
      target.voice_media_id = m.id;
      target.voice = { storage_path: m.storage_path, duration_seconds: m.duration_seconds };
      pending = null;
      status(t(draft ? 'studio_saved' : 'voice_saved'));
      ctx.storyRefresh();
      ctx.redraw().catch(() => {});
      // Local playback is immediately available. Reopening the photo uses
      // the server file, including after reloading on another device.
      signUrls([m.storage_path]).then(
        (map) => Object.assign(urls, map),
        () => {}
      );
    } catch (e) {
      afterSave = null;
      take.failed = true;
      status(e.message === t('studio_audio_limit') ? e.message : t('studio_save_error'), true);
    } finally {
      saving = false;
      ctx.busyDec();
      update();
    }
    if (!pending && afterSave) {
      const fn = afterSave;
      afterSave = null;
      fn();
    }
  }
  async function remove() {
    if (saving) return;
    if (pending) {
      afterSave = null;
      restore();
      return;
    }
    if (!current() || !item().voice_media_id || !confirm(t('studio_remove'))) return;
    const target = item();
    player?.pause();
    saving = true;
    ctx.busyInc();
    update();
    try {
      const result = await sb.rpc('album_voice_clear', { p_am: target.id });
      if (result.error || result.data?.ok !== true) throw new Error();
      target.voice_media_id = target.voice = null;
      ctx.storyRefresh();
      ctx.redraw().catch(() => {});
      restore();
    } catch {
      status(t('save_error'), true);
    } finally {
      saving = false;
      ctx.busyDec();
      update();
    }
  }
  function leave(fn) {
    if (disposed || saving || mic.state === 'stopping') return;
    if (mic.state === 'waiting') {
      mic.discard();
      dismiss();
      return;
    }
    if (mic.state !== 'idle') {
      afterSave = fn;
      mic.stop();
      return;
    }
    if (pending) {
      if (!confirm(t('studio_discard'))) return;
      pending = null;
    }
    fn();
  }
  function preview() {
    dismiss();
    ctx.openPreview('voices');
  }
  function guard(e) {
    if (pending || mic.state !== 'idle') {
      e.preventDefault();
      e.returnValue = '';
    }
  }
  function hide(e) {
    if (!document.hidden && e.type !== 'pagehide') return;
    player?.pause();
    if (mic.state === 'waiting') {
      mic.discard();
      restore();
    } else mic.stop();
  }
  function dismiss() {
    if (disposed) return;
    disposed = true;
    mic.discard();
    meter.clear();
    releasePlayer();
    document.removeEventListener('visibilitychange', hide);
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('beforeunload', guard);
    dialog.close();
    dialog.remove();
  }
}
