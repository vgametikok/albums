// One composition and playback path for the editor and the viewer. Never
// accept a handle or a portrait from a form field, query string or post.
import { sb, currentProfile, currentUser } from './sb.js?v=ink261223c';
import { currentLang, el, icon, signUrls, t, avatarImg, dur, playTriangle, toast } from './ui.js?v=ink261223c';
import { storyPlayer, makeCanvas } from './storyplayer.js?v=ink261223c';
import { slidesFor } from './story-timing.js?v=ink261223c';
import { COLORS, designFrom, fontFor, validCredit } from './story-layout.js?v=ink261223c';
import { paper } from './story-draw.js?v=ink261223c';

const readDesign = (id) => sb.rpc('album_story_design_get', { p_album: id });
const readAudio = (id) => sb.rpc('narration_get', { p_album: id });
const btn = (label, cls, onclick, ...content) =>
  el(
    'button',
    {
      type: 'button',
      class: cls,
      onclick,
      'aria-label': t(label),
      title: t(label),
    },
    ...(content.length ? content : [t(label)])
  );

export async function publishedStory(d, all, signed) {
  const id = d.album.id;
  const [settings, audio] = await Promise.all([readDesign(id), d.has_narration ? readAudio(id) : null]);
  const narration = audio?.data;
  const [urls, narrationUrls] = await Promise.all([signed, narration?.path ? signUrls([narration.path]) : null]);
  if (narrationUrls) Object.assign(urls, narrationUrls);
  const author = settings.data?.username ? settings.data : d.author;
  const input = { media: all, galleries: d.galleries || [], narration, urls, mode: d.album.story_mode };
  const show = slidesFor(input);
  return { albumId: id, author, settings: settings.data, input, show, title: d.album.title };
}

export function mountSlideshow(host, data) {
  if (!host.isConnected || !data.show?.tracks.some((track) => track.src)) {
    host.remove();
    return;
  }
  const play = () => studio(data);
  const name = t(data.show.whole ? 'narr_listen' : 'story_watch');
  host.replaceChildren(
    el(
      'button',
      { type: 'button', class: 'narr-player', onclick: play },
      el('span', { class: 'narr-play' }, playTriangle(16)),
      el(
        'span',
        { class: 'narr-info' },
        el('span', { class: 'narr-label', text: name }),
        el('span', { class: 'muted', text: dur(data.show.duration) })
      )
    )
  );
  return true;
}
export function viewSlideshow(data) {
  studio(data);
}

export async function editSlideshow(ctx, mode) {
  const { album, items, galleries } = ctx.getState();
  if (!ctx.isOwner || album.is_event || ctx.actor !== currentUser()?.id) return;
  const media = items
    .filter((i) => i.media?.kind === 'photo')
    .sort((a, b) => a.position - b.position)
    .map((i) => ({
      kind: 'photo',
      am_id: i.id,
      path: i.media.storage_path,
      thumb: i.media.thumb_path,
      caption: i.caption,
      gallery_id: i.gallery_id,
      voice_path: i.voice?.storage_path,
      voice_duration: i.voice?.duration_seconds,
    }));
  const groups = galleries.map((g) => ({
    id: g.id,
    voice_path: g.voice?.storage_path,
    voice_duration: g.voice?.duration_seconds,
  }));
  const paths = media.flatMap((m) => [m.path, m.thumb, m.voice_path]).concat(groups.map((g) => g.voice_path));
  const [urls, settings, audio] = await Promise.all([
    signUrls(paths),
    readDesign(album.id),
    readAudio(album.id),
  ]);
  if (ctx.actor !== currentUser()?.id) return;
  if (settings.error || audio.error) throw new Error('Unavailable story settings');
  const narration = audio.data;
  if (narration?.path) Object.assign(urls, await signUrls([narration.path]));
  if (ctx.actor !== currentUser()?.id) return;
  const profile = currentProfile();
  const author = settings.data?.username
    ? settings.data
    : profile?.id === album.author_id
      ? { username: profile.username, avatar: profile.avatar_url }
      : {};
  const input = { media, galleries: groups, narration, urls, mode: mode || album.story_mode };
  const show = slidesFor(input);
  if (!show || media.some((m) => (!urls[m.path] && !urls[m.thumb]) || (m.voice_path && !urls[m.voice_path]))) {
    toast(t('studio_no_image'));
    return;
  }
  studio({ ctx, author, settings: settings.data, input, show, title: ctx.title || t('studio_default') });
}

function studio({ ctx, author, albumId, settings, input, show, title }) {
  if (document.querySelector('.studio-dialog[open]')) return;
  if (!show) {
    toast(t('studio_no_image'));
    return;
  }
  const design = designFrom(settings, currentLang());
  const effective = () => ({ ...design, title: design.title ?? title });
  const dialog = el('dialog', {
    class: 'studio-dialog film-dialog' + (ctx ? ' composing' : ' watching'),
    'aria-label': t('studio_preview'),
  });
  const titlePreview = makeCanvas(720, 226);
  titlePreview.className = 'type-preview';
  titlePreview.setAttribute('aria-hidden', 'true');
  const titleHelp = el('p', { class: 'type-help', hidden: true }, t('studio_clipped'));
  const titleInput = el('input', {
    type: 'text',
    class: 'studio-title',
    maxlength: 120,
    'aria-label': t('studio_title'),
    value: effective().title,
  });
  const nameInput = el('input', {
    type: 'text',
    class: 'studio-credit',
    maxlength: 48,
    dir: 'auto',
    autocomplete: 'off',
    'aria-label': t('studio_plain'),
    value: design.custom_name || '',
    placeholder: t('studio_plain'),
  });
  const validation = el('p', { role: 'alert', class: 'name-error', hidden: true }, t('studio_no_at'));
  const message = el('p', { class: 'design-status', role: 'status' });
  const footer = el('div', { class: 'design-footer' }, message);
  const retry = btn('net_error_retry', 'studio-ghost', () => persist());
  retry.hidden = true;
  footer.append(retry);
  const closeBtn = btn('req_close', 'studio-icon studio-close', () => finish(), icon('x', 22));
  const backBtn = btn('studio_back', 'studio-solid', () => finish());
  const controls = el('div', { class: 'studio-controls' });
  const preview = el('div', { class: 'studio-preview' });
  const heading = el('div', { class: 'studio-head' }, el('h2', {}, t('studio_preview')), closeBtn);
  let player,
    lastSpec,
    expanded = !ctx,
    disposed = false,
    saving = null,
    timer,
    changed = false,
    invalid = false;
  let stamp = settings?.updated_at || null,
    last = JSON.stringify(design),
    failed = false,
    stale = false;
  let pendingMode = null;
  const album = ctx?.getState().album;
  if (ctx && show.narrated && show.voiced && input.mode !== album.story_mode) pendingMode = input.mode;
  function expand() {
    if (!ctx) {
      if (document.fullscreenElement === dialog) document.exitFullscreen().catch(() => {});
      else if (dialog.requestFullscreen)
        dialog.requestFullscreen().catch(() => dialog.classList.toggle('immersive'));
      else dialog.classList.toggle('immersive');
      return;
    }
    expanded = !expanded;
    dialog.classList.toggle('watching', expanded);
    dialog.scrollTop = 0;
    closeBtn.focus({ preventScroll: true });
  }
  function build() {
    let old = player?.node;
    player?.dispose();
    player = storyPlayer({
      show,
      urls: input.urls,
      author,
      albumId,
      design: effective(),
      onExpand: expand,
      onTitle: ctx
        ? (spec, stage, g, credits) => {
            lastSpec = spec;
            titleHelp.hidden = !spec.clipped;
            const h = g.h - g.cy;
            const destH = (720 * h) / g.w;
            if (credits) {
              titlePreview.hidden = true;
              return;
            }
            titlePreview.hidden = false;
            titlePreview.height = destH;
            titlePreview.getContext('2d').drawImage(stage, 0, g.cy, g.w, h, 0, 0, 720, destH);
          }
        : null,
    });
    if (old) old.replaceWith(player.node);
    else preview.prepend(player.node);
  }
  const endBtn = btn(
    'studio_ending',
    'watch-end',
    () => {
      preview.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      player.ending();
    },
    icon('user', 18),
    t('studio_ending')
  );
  const mute = btn('studio_mute', 'studio-ghost film-mute', () => {
    const value = mute.getAttribute('aria-pressed') !== 'true';
    mute.setAttribute('aria-pressed', String(value));
    player.mute(value);
  });
  mute.hidden = !show.tracks.some((track) => track.src);
  mute.setAttribute('aria-pressed', 'false');
  function mark() {
    if (!ctx || disposed || invalid) return;
    changed = JSON.stringify(design) !== last || !!pendingMode;
    clearTimeout(timer);
    if (changed && !stale) {
      message.textContent = t('studio_saving');
      timer = setTimeout(persist, 700);
    } else if (!failed) message.textContent = '';
  }
  function refresh() {
    player.configure(effective());
    mark();
  }
  // Save a snapshot, then flush edits made during that request. The server
  // additionally rejects a stale revision from another tab or device.
  async function persist() {
    clearTimeout(timer);
    if (!ctx || disposed || invalid || stale) return false;
    if (saving) return saving;
    if (!changed) return true;
    failed = false;
    message.classList.remove('error');
    retry.hidden = true;
    ctx.busyInc();
    saving = (async () => {
      try {
        while (!invalid && (last !== JSON.stringify(design) || pendingMode)) {
          if (ctx.actor !== currentUser()?.id) throw new Error();
          if (last !== JSON.stringify(design)) {
            const snapshot = { ...design };
            if (!validCredit(snapshot.custom_name ?? '')) throw new Error();
            const { data, error } = await sb.rpc('album_story_design_set', {
              p_album: album.id,
              p_format: snapshot.format,
              p_theme: snapshot.theme,
              p_style: snapshot.style,
              p_locale: snapshot.locale,
              p_title: snapshot.title,
              p_custom_name: snapshot.custom_name,
              p_previous: stamp,
            });
            if (error || !data) {
              stale = error?.code === '40001';
              throw new Error();
            }
            stamp = data;
            last = JSON.stringify(snapshot);
          }
          if (pendingMode) {
            const mode = pendingMode;
            const result = await sb.rpc('album_story_mode_set', { p_album: album.id, p_mode: mode });
            if (result.error) throw new Error();
            if (pendingMode === mode) pendingMode = null;
            album.story_mode = mode === 'auto' ? null : mode;
            ctx.storyRefresh();
          }
        }
        changed = invalid;
        message.textContent = invalid ? '' : t('changes_saved');
        return !invalid;
      } catch {
        failed = true;
        message.classList.add('error');
        message.textContent = t(stale ? 'studio_stale' : 'save_error');
        retry.hidden = stale;
        return false;
      } finally {
        ctx.busyDec();
      }
    })();
    try {
      return await saving;
    } finally {
      saving = null;
    }
  }
  function group(label, choices, get, set, render) {
    const host = el('div', { class: 'studio-select', role: 'group', 'aria-label': label });
    const choose = (value) => {
      for (const b of host.children) b.setAttribute('aria-pressed', String(b.dataset.value === value));
    };
    for (const [value, word] of choices) {
      const button = el(
        'button',
        {
          type: 'button',
          'data-value': value,
          onclick: () => {
            if (value === get()) return;
            choose(value);
            set(value);
          },
        },
        word
      );
      render?.(button, value);
      host.append(button);
    }
    choose(get());
    return host;
  }

  function tools() {
    const fitHelp = el('p', { class: 'fit-help' });
    const setFit = () => {
      fitHelp.textContent = t(design.format.endsWith('fit') ? 'studio_fitHint' : 'studio_fillHint');
    };
    const orientation = group(
      t('studio_format'),
      [
        ['wide', '16:9'],
        ['tall', '9:16'],
      ],
      () => design.format.split('-')[0],
      (value) => {
        design.format = value + '-' + design.format.split('-')[1];
        refresh();
      }
    );
    orientation.classList.add('studio-aspect');
    const crop = group(
      t('studio_format'),
      [
        ['fit', t('studio_fit')],
        ['fill', t('studio_fill')],
      ],
      () => design.format.split('-')[1],
      (value) => {
        design.format = design.format.split('-')[0] + '-' + value;
        setFit();
        refresh();
      }
    );
    setFit();
    preview.append(el('div', { class: 'studio-formats' }, orientation, crop), fitHelp, endBtn);
    const narration = btn('album_add_voice', 'studio-ghost studio-narrate', () =>
      finish(() => ctx.openVoice())
    );
    const audio = el(
      'section',
      {},
      el('h3', {}, t('studio_sound')),
      el('div', { class: 'film-audio' }, narration, mute)
    );
    if (show.narrated && show.voiced) {
      const select = el(
        'select',
        {
          'aria-label': t('studio_sound'),
          onchange: () => {
            input.mode = select.value;
            pendingMode = input.mode;
            show = slidesFor(input);
            mute.setAttribute('aria-pressed', 'false');
            build();
            mark();
          },
        },
        el('option', { value: 'voices' }, t('story_src_voices')),
        el('option', { value: 'narration' }, t('story_src_narration'))
      );
      select.value = show.whole ? 'narration' : 'voices';
      audio.append(select);
    }
    audio.append(el('p', {}, t('studio_optional')));
    const typography = group(
      t('studio_fonts'),
      [
        ['hand', t('studio_hand')],
        ['type', t('studio_book')],
        ['clean', t('studio_clean')],
      ],
      () => design.style,
      (value) => {
        design.style = value;
        refresh();
      },
      (b, value) => {
        const [family, weight] = fontFor(design.locale, value);
        b.style.fontFamily = family + ', sans-serif';
        b.style.fontWeight = String(weight);
      }
    );
    function updateTitle() {
      if (titleInput.value === effective().title) return;
      design.title = titleInput.value === title ? null : titleInput.value;
      refresh();
      if (lastSpec?.clipped) {
        titleInput.value = design.title = lastSpec.text;
        refresh();
        titleHelp.hidden = false;
      }
    }
    titleInput.onfocus = () => {
      player.pause();
      if (player.position >= show.duration) player.jump(0);
    };
    titleInput.oninput = (e) => {
      if (!e.isComposing) updateTitle();
    };
    titleInput.oncompositionend = updateTitle;
    const theme = group(
      t('studio_paper'),
      Object.keys(COLORS).map((v) => [v, t('studio_' + v)]),
      () => design.theme,
      (value) => {
        design.theme = value;
        refresh();
      },
      (b, value) => {
        const swatch = makeCanvas(310, 310);
        paper(swatch.getContext('2d'), value, 310, 310);
        b.prepend(swatch);
      }
    );
    theme.classList.add('studio-papers');
    const owner = author.username ? '@' + author.username : t('studio_username');
    let usePlain = !!design.custom_name;
    const nameMode = group(
      t('studio_credit'),
      [
        ['profile', owner],
        ['plain', t('studio_plain')],
      ],
      () => (usePlain ? 'plain' : 'profile'),
      (value) => {
        usePlain = value === 'plain';
        nameInput.hidden = !usePlain;
        checkName();
        if (usePlain) nameInput.focus();
        else {
          player.pause();
          player.jump(show.duration + 1.6);
        }
      }
    );
    nameMode.classList.add('credits-choice');
    function checkName() {
      invalid = usePlain && !validCredit(nameInput.value);
      validation.hidden = !invalid;
      nameInput.setAttribute('aria-invalid', String(invalid));
      design.custom_name = (usePlain && !invalid && nameInput.value.trim()) || null;
      refresh();
      player.pause();
      player.jump(show.duration + 1.6);
      if (invalid) message.textContent = '';
    }
    nameInput.oninput = checkName;
    nameInput.hidden = !usePlain;
    const authorBox = el(
      'section',
      {},
      el('h3', {}, t('studio_credit')),
      el('div', { class: 'credit-row' }, avatarImg(author.avatar, author.username, 50), nameMode),
      nameInput,
      validation,
      el('p', {}, t('studio_credit_help'))
    );
    // A real disabled control, with a visible hint on touch and a tooltip
    // on the wrapper for browsers that suppress disabled-button hover.
    const unavailable = el(
      'div',
      { class: 'video-soon', title: t('studio_soon') },
      el(
        'button',
        { disabled: true, type: 'button', title: t('studio_soon') },
        icon('download', 20),
        t('studio_export'),
        el('small', {}, t('studio_soon'))
      )
    );
    controls.append(
      audio,
      el('section', {}, el('h3', {}, t('studio_title')), titleInput, titleHelp, titlePreview, typography),
      el('section', {}, el('h3', {}, t('studio_paper')), theme),
      authorBox,
      unavailable,
      backBtn,
      footer
    );
  }

  async function finish(after) {
    if (disposed) return;
    if (ctx && expanded && !after) return expand();
    player.pause();
    if (ctx && invalid) {
      if (!confirm(t('studio_discard'))) {
        nameInput.focus();
        nameInput.scrollIntoView({ block: 'center' });
        return;
      }
      if (saving) await saving;
    } else if (ctx && (changed || saving)) {
      if (!(await persist()) && !confirm(t('studio_discard'))) return;
    }
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    window.removeEventListener('beforeunload', protect);
    player.dispose();
    dialog.close();
    dialog.remove();
    after?.();
  }
  function protect(e) {
    if (changed || saving || invalid) {
      e.preventDefault();
      e.returnValue = '';
    }
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    finish();
  };
  dialog.onkeydown = (e) => {
    if (e.target.matches('input,textarea,select') || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === ' ' && !e.target.closest('button')) {
      e.preventDefault();
      player.toggle();
    }
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      player.next(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  dialog.append(heading, el('div', { class: 'studio-layout' }, preview, controls));
  document.body.append(dialog);
  dialog.showModal();
  build();
  if (ctx) {
    tools();
    window.addEventListener('beforeunload', protect);
    mark();
  } else {
    if (!mute.hidden) preview.append(mute);
    player.play();
  }
}
