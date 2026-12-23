// Страница альбома: обложка, главы, медиа, голосовые заметки, сайдбар, комментарии.
import { sb, currentUser } from './sb.js?v=ink261223f';
import {
  el, $, clear, mountShell, signUrls, attachMediaRefresh, icon, playTriangle, toast, needAuth,
  currentLang, composition, fmtCount, timeAgo, dur, avatarImg, emptyState, albumCard, t,
  modal, thumbEl, moreButton, proSet, rejectedBadge,
} from './ui.js?v=ink261223f';

// am_id кадров события, отклонённых модератором (060)
const REJECTED = new Set();
import { mountComments } from './comments.js?v=ink261223f';
import { trackAlbumView } from './stats.js?v=ink261223f';
import { renderStory, audioRow, videoEl, ratioOf, byBadge } from './albumview.js?v=ink261223f';
import { publishedStory } from './album-story.js?v=ink261223f';
import { downloadAlbumArchive } from './export.js?v=ink261223f';

const app = $('#app');
const id = new URLSearchParams(location.search).get('id');

(async function main() {
  // The edge may have inserted the public sharing card in #app. Replace
  // it before waiting for the session or the first album request.
  const loading = el('span');
  const boot = $('#album-boot') || el('div', { class: 'album-entry album-loading', role: 'status' });
  boot.append(loading);
  app.replaceChildren(boot);
  document.body.classList.add('album-presenting');
  await mountShell('album');
  if (!id) {
    document.body.classList.remove('album-presenting');
    clear(app).append(emptyState(t('album_no_id'), t('album_no_id_text')));
    return;
  }
  loading.textContent = t('loading');
  const { data, error } = await sb.rpc('get_album', { p_id: id });
  if (!data || error) {
    document.body.classList.remove('album-presenting');
    clear(app);
  }

  if (error) { app.appendChild(emptyState(t('album_load_error'), error.message)); return; }
  if (!data) {
    app.appendChild(emptyState(t('album_unavailable'), t('album_unavailable_text')));
    return;
  }
  render(data, loading).catch(() => {
    document.body.classList.remove('album-presenting');
    clear(app).append(emptyState(t('album_load_error'), t('net_error_text')));
  });
  // Просмотр и удержание. Раньше здесь был вызов log_album_view без await —
  // supabase-js ленив, запрос не уходил, и просмотры не считались вообще.
  trackAlbumView(id);
})();

async function render(d, loading) {
  const a = d.album, author = d.author;
  document.title = `${a.title} — Albums`;


  // все медиа-пути одним батчем (включая голосовые кадров и галерей)
  const paths = [a.cover_path];
  // Сквозной порядок «от первого к последнему загруженному»: position уникален в пределах альбома.
  const all = [...(d.chapters || []).flatMap(c => c.media || []), ...(d.loose || [])]
    .sort((x, y) => (x.position ?? 0) - (y.position ?? 0));
  all.forEach(m => { paths.push(m.path, m.thumb); if (m.voice_path) paths.push(m.voice_path); });
  (d.galleries || []).forEach(g => { if (g.voice_path) paths.push(g.voice_path); });
  // Start permission checks and story metadata together. The reader
  // doesn't need to wait for the canvas editor to download.
  const hasSlides = !a.is_event && all.some(m => m.kind === 'photo');
  if (hasSlides) loading.textContent = t('studio_loading');
  const signed = signUrls(paths);
  let story;
  const getStory = () => story ??= publishedStory(d, all, signed)
    .catch(err => { story = null; throw err; });
  const entry = hasSlides
    ? Promise.all([import('./album-entry.js?v=ink261223f'), getStory()])
        .then(([module, data]) => ({ mount: module.mountAlbumEntry, data }))
        .catch(() => null)
    : null;
  const getStudio = () => Promise.all([import('./slideshow.js?v=ink261223f'), getStory()]);
  const [pro, urls, ready] = await Promise.all([proSet([author?.username]), signed, entry]);
  const show = ready?.data.show;

  // 060: отклонённые модератором кадры события — с пометкой (колонки до миграции нет — тихо пусто)
  if (a.is_event) {
    const { data: rj } = await sb.from('album_media').select('id').eq('album_id', a.id).eq('mod_rejected', true);
    (rj || []).forEach(r => REJECTED.add(r.id));
  }

  if (!show) document.body.classList.remove('album-presenting');
  clear(app);
  const mine = d.is_author && !a.is_event;
  const back = el('a', { class: 'back', href: mine ? '/start.html' : '/social/' },
    icon('back', 16, { sw: 2 }), t(mine ? 'my_albums' : 'back_to_feed'));
  app.append(back);
  const sharedDraft = !a.is_event && !a.published_at && a.visibility === 'friends';
  const canShare = !!a.published_at && ['friends', 'public'].includes(a.visibility) && a.moderation_status === 'approved';
  if (d.is_author && (!canShare || a.visibility === 'friends')) {
    const status = a.is_event && a.visibility === 'private' ? 'ev_st_private'
      : sharedDraft ? 'shared_access' : !a.published_at ? (a.visibility === 'private' ? 'status_draft' : 'draft') : a.moderation_status === 'rejected' ? 'album_rejected'
      : a.moderation_status === 'pending' ? 'status_review' : a.visibility === 'friends' ? 'editor_friends'
      : a.is_event ? 'ev_st_private' : 'editor_private';
    const href = (a.is_event ? '/event.html?id=' : '/editor.html?id=') + encodeURIComponent(a.id);
    app.appendChild(el('aside', { class: 'album-access' },
      el('span', {}, t(status)), el('a', {
        href: href + (a.published_at && !a.is_event ? '#audience' : ''),
      }, t(a.is_event ? 'et_slow_cta' : a.published_at ? 'step_share' : 'draft_resume'), ' →')));
  }

  // Keep the cover independent of the title, audio player and owner controls.
  // Neither long translations nor a second row of tools should crop the card.
  const visual = all.filter(m => m.kind !== 'audio' && (urls[m.path] || (m.kind === 'photo' && urls[m.thumb])));
  const firstPhoto = all.find(m => m.kind === 'photo' && (urls[m.path] || urls[m.thumb]));
  const cover = urls[a.cover_path] || (firstPhoto && (urls[firstPhoto.path] || urls[firstPhoto.thumb]));
  const date = a.published_at
    ? new Date(a.published_at).toLocaleDateString(currentLang(), { month: 'long', year: 'numeric' })
    : t('draft');
  const details = el('div', { class: 'album-details' },
    el('h1', { text: a.title }),
    el('div', { class: 'album-by' },
      el('a', { href: '/profile.html?u=' + encodeURIComponent(author.username) },
        avatarImg(author.avatar, author.name, 30, pro.has(author.username)), author.name || author.username),
      el('span', { text: date })),
    el('div', { class: 'album-count', text: composition(a) }),
    (!d.is_author && a.published_at && a.moderation_status === 'pending')
      ? el('div', { class: 'pill', text: t('album_on_review') }) : null);
  const eligible = !!firstPhoto && !a.is_event;
  const hero = el('section', { class: 'album-hero' + (cover ? '' : ' no-cover') }, details);

  const actions = el('div', { class: 'album-actions' });
  function fallback() {
    app.insertBefore(hero, columns);
    if (cover) hero.prepend(el('div', { class: 'album-photo' },
      el('img', { src: cover, alt: '', fetchpriority: 'high' })));
    if (!(d.has_narration || d.has_voices) || !eligible) return;
    const sound = el('div', { class: 'album-sound' });
    details.append(sound);
    getStudio().then(([module, data]) => {
      if (module.mountSlideshow(sound, data)) {
        actions.querySelector('.btn-primary')?.remove();
        if (!actions.childElementCount) actions.remove();
      }
    }).catch(() => sound.remove());
  }

  if (visual.length) actions.append(el('button', { class: 'btn btn-primary', onclick: watch },
    playTriangle(16), t(firstPhoto && !a.is_event ? 'studio_preview' : 'watch_album')));
  if (!d.is_author && canShare) actions.append(likeBtn(a, d.liked), saveBtn(a, d.saved));
  if (canShare || (d.is_author && sharedDraft)) actions.append(shareBtn());
  if (!d.is_author) actions.append(moreButton('album', a.id, author.username));
  if (actions.childElementCount) details.append(actions);

  const tools = el('div', { class: 'album-tools' });
  // The access notice already has a direct link to resume a draft.
  if (d.can_edit && (!d.is_author || a.published_at || a.is_event)) {
    tools.append(el('a', { class:'album-edit', 'aria-label':t('edit'), href:'/editor.html?id=' + encodeURIComponent(a.id) },
      icon('edit',17), t('edit')));
  }
  const menu = el('details', { class: 'album-more' },
    el('summary', { 'aria-label': t('album_manage') }, icon('dots',19), t('more')));
  const own = visual.filter(m => m.mine && !m.is_private && !REJECTED.has(m.am_id));
  if (own.length && canShare && !a.is_event) menu.append(el('button', {
    onclick: () => openAlbumComposer(own, urls, a),
  }, t('post_from_album')));
  if (d.is_author && all.length) {
    const dl = el('button', {}, t('ex_download'));
    dl.onclick = async () => {
      dl.disabled = true;
      try { await downloadAlbumArchive(d); } finally { dl.disabled = false; }
    };
    menu.append(dl);
  }
  if (menu.childElementCount > 1) {
    const items = el('div', { class: 'album-menu-items' });
    items.append(...Array.from(menu.querySelectorAll('button')));
    menu.append(items);
    tools.append(menu);
  }
  if (tools.childElementCount) details.append(tools);

  const left = el('div', {});
  const right = el('aside', {});
  const columns = el('div', { class: 'album-cols' }, left, right);
  app.appendChild(columns);
  if (a.description) left.appendChild(el('p', { class: 'lede', text: a.description }));

  /* ---- переключатель вида ---- */
  const body = el('div', {});
  let setMosaic;
  if (all.length) {
    const modeRow = el('div', { style: 'margin-top:32px' });
    const toggle = el('div', { class: 'view-toggle' });
    let overview = false, view, layout;
    try { view = localStorage.getItem('albumView'); } catch { /* optional */ }
    const setMode = (m, remember = false) => {
      if (remember) {
        view = m;
        try { localStorage.setItem('albumView', m); } catch { /* optional */ }
      }
      for (const button of toggle.children) {
        const active = button.dataset.mode === m;
        button.classList.toggle('on', active);
        button.setAttribute('aria-pressed', String(active));
      }
      layout = m;
      clear(body);
      // The mosaic already contains the visual grid. Keep standalone
      // audio and the chapter view available without repeating the photos.
      if (m === 'grid' && overview) {
        for (const item of all) if (item.kind === 'audio') body.append(audioRow(item, urls, VIEW));
      } else if (m === 'grid') renderGrid(body, all, urls, d.can_edit);
      else renderStory(body, d, urls, VIEW);
    };
    // Свой придержанный кадр в сторис-режиме: загрузившему говорим, что кадр
    // ждёт одобрения. Владельцу не показываем — он сам его и скрыл.
    VIEW.mark = (m) => REJECTED.has(m.am_id) ? Object.assign(rejectedBadge(), { style: 'position:relative;top:0;left:0;margin-top:6px' }) : (m.mine && m.is_private && !d.can_edit
      ? el('div', { class: 'muted', style: 'font-size:13px;margin-top:4px', text: t('media_on_review') })
      : null);
    [['story', t('view_story')], ['grid', t('view_grid')]].forEach(([m, label]) => {
      toggle.appendChild(el('button', {
        'data-mode': m,
        onclick: () => {
          setMode(m, true);
          if (overview && m === 'grid') app.querySelector('.deck-board')?.scrollIntoView({ block: 'start' });
        },
      }, label));
    });
    modeRow.appendChild(toggle);
    left.append(modeRow, body);
    const preferred = () => view === 'grid' ? 'grid' : 'story';
    setMosaic = (active, compact = false) => {
      const target = compact ? preferred() : 'grid';
      if (active === overview && layout === target) return;
      overview = active;
      setMode(target);
    };
    // The player or mosaic picks its own initial view. Do not start
    // downloading every full-size photo while the first frame loads.
    if (!show) setMode(preferred());
  } else {
    left.appendChild(el('p', { class: 'muted', style: 'margin-top:32px', text: t('album_no_media') }));
  }

  /* ---- сайдбар ---- */
  const side = el('div', { class: 'sticky' });
  side.appendChild(el('div', { class: 'side-card' },
    el('a', { href: `profile.html?u=${encodeURIComponent(author.username)}`, style: 'display:flex;gap:14px;align-items:center' },
      avatarImg(author.avatar, author.name, 56, pro.has(author.username)),
      el('div', { style: 'min-width:0' },
        el('div', { style: 'font-size:17px;font-weight:700', text: author.name || author.username }),
        el('div', { class: 'card-sub', text: '@' + author.username }))),
    el('div', { style: 'margin-top:18px;border-top:1px solid var(--line);padding-top:16px' },
      stat(t('side_in_album'), composition(a)),
      stat(t('side_views'), fmtCount(a.views_count)),
      stat(t('side_likes'), fmtCount(a.likes_count)),
      stat(t('side_published'), a.published_at ? timeAgo(a.published_at) : t('draft')))));
  right.appendChild(side);

  loadMore(side, author.username, a.id, urls);

  /* ---- комментарии ---- */
  const cHost = el('div', {});
  left.appendChild(cHost);
  mountComments(cHost, 'album', a.id, { isOwner: d.is_author, creator: { name: author?.name || author?.username, avatar: author?.avatar } });

  async function watch() {
    if (!eligible) return lightbox(visual, urls, 0);
    try {
      const [module, data] = await getStudio();
      module.viewSlideshow(data);
    } catch { toast(t('net_error_text')); lightbox(visual,urls,0); }
  }

  if (!show) return fallback();
  const access = app.querySelector('.album-access');
  const pending = details.querySelector('.pill');
  const slot = el('div', { class: 'album-entry' });
  app.prepend(slot);
  try {
    // One viewer stays mounted through rotation, resize and fullscreen.
    // Move the actual controls so no sharing or owner rules are duplicated.
    ready.mount(slot, {
      data: ready.data, album: a, author, date, pro: pro.has(author.username),
      back, access, pending, actions, tools, setMosaic, mark: VIEW.mark, lightbox,
    });
    actions.querySelector('.btn-primary')?.remove();
  } catch {
    document.body.classList.remove('album-presenting');
    slot.remove();
    app.prepend(back, ...[access].filter(Boolean));
    if (pending) details.append(pending);
    details.append(actions, tools);
    setMosaic(false, true);
    fallback();
  }
}

/* ---- пост из альбома ---- */
function openAlbumComposer(own, urls, album) {
  if (!needAuth(t('signin_to_post'))) return;
  const picked = [];

  modal((box, close) => {
    const strip = el('div', { class: 'picked-strip' });
    const grid = el('div', { class: 'lib-grid' });
    const caption = el('textarea', { class: 'textarea', placeholder: t('caption_ph'), maxlength: '2200' });
    const vis = el('select', { class: 'select', 'aria-label': t('who_can_see') },
      el('option', { value: 'public' }, t('vis_public')),
      el('option', { value: 'friends' }, t('friends_only')),
      el('option', { value: 'private' }, t('only_me')));
    if (!album.published_at || album.visibility !== 'public') vis.value = 'private';
    const share = el('button', { class: 'btn btn-primary', style: 'width:100%;margin-top:18px' }, t('share'));

    const redraw = () => {
      clear(strip);
      picked.forEach((m, i) => {
        const c = el('div', { class: 'p' });
        const src = urls[m.thumb] || urls[m.path];
        const node = thumbEl(m.thumb || m.path, src, m.thumb ? null : m.kind);
        if (node) c.appendChild(node);
        c.append(el('div', { class: 'n', text: String(i + 1) }),
          el('button', { class: 'x', onclick: () => { picked.splice(i, 1); redraw(); mark(); } }, '×'));
        strip.appendChild(c);
      });
    };
    const mark = () => {
      grid.querySelectorAll('.lib-cell').forEach(cell => {
        const idx = picked.findIndex(x => x.id === cell.dataset.id);
        cell.classList.toggle('on', idx >= 0);
        cell.querySelector('.num')?.remove();
        if (idx >= 0) cell.appendChild(el('div', { class: 'num', text: String(idx + 1) }));
      });
    };

    own.forEach(m => {
      const cell = el('div', {
        class: 'lib-cell', 'data-id': m.id,
        onclick: () => {
          const i = picked.findIndex(x => x.id === m.id);
          if (i >= 0) picked.splice(i, 1);
          else if (picked.length < 10) picked.push(m);
          else { toast(t('max_slides', { n: 10 })); return; }
          redraw(); mark();
        },
      });
      const src = urls[m.thumb] || urls[m.path];
      const node = thumbEl(m.thumb || m.path, src, m.thumb ? null : m.kind);
      if (node) cell.appendChild(node);
      if (m.kind === 'video') cell.appendChild(el('div', { class: 'tag', text: t('video_tag') }));
      grid.appendChild(cell);
    });

    share.onclick = async () => {
      if (!picked.length) { toast(t('add_one_file')); return; }
      share.disabled = true;
      clear(share).appendChild(el('span', { class: 'spinner' }));
      try {
        const { data: post, error } = await sb.from('posts').insert({
          author_id: currentUser().id,
          caption: caption.value.trim() || null,
          visibility: vis.value,
          album_id: album.id,
        }).select().single();
        if (error) throw error;
        const rows = picked.map((m, i) => ({ post_id: post.id, position: i, media_id: m.id }));
        const r = await sb.from('post_media').insert(rows);
        if (r.error) throw r.error;
        close();
        toast(t('posted'));
      } catch (err) {
        toast(err.message || t('post_error'));
        share.disabled = false;
        clear(share).appendChild(document.createTextNode(t('share')));
      }
    };

    box.append(
      el('h2', { text: t('post_from_album') }),
      el('p', { text: t('post_from_album_hint') }),
      grid, strip,
      el('div', { class: 'form-row', style: 'margin-top:16px' }, el('label', { class: 'label', text: t('caption') }), caption),
      el('div', { class: 'form-row' }, el('label', { class: 'label', text: t('who_can_see') }), vis),
      share,
      el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:10px', onclick: close }, t('cancel')));
  }, { wide: true });
}

function stat(k, v) {
  return el('div', { style: 'display:flex;justify-content:space-between;gap:12px;padding:6px 0;font-size:15px' },
    el('span', { class: 'muted', text: k }), el('b', { text: String(v) }));
}

// Вёрстка глав, подписей, видео и голосовых заметок переехала в albumview.js —
// её же показывает панель модерации. Здесь только то, чего у модератора нет:
// лайтбокс и переподпись ссылок под сессией пользователя.
const VIEW = {
  refresh: attachMediaRefresh,
  onImageClick: (items, i, urls) => lightbox(items, urls, i),
};

/* ---- режим «Grid»: адаптивная раскладка, ничего не обрезается ---- */
function renderGrid(host, all, urls, canEdit) {
  const visual = all.filter(m => m.kind !== 'audio');
  const audio = all.filter(m => m.kind === 'audio');

  const wrap = el('div', { class: 'adaptive', style: 'margin-top:24px' });
  const cells = [];
  visual.forEach((m, i) => {
    const ratio = ratioOf(m) || (m.kind === 'video' ? 16 / 9 : 3 / 2);
    const cell = el('div', { class: 'cell' + (m.kind === 'video' ? ' video-cell' : ''), 'data-am': m.am_id || '' });
    if (m.kind === 'video') {
      const v = videoEl(m, urls, VIEW);
      v.style.aspectRatio = '';          // размер ячейки уже точен, кадр вписывается целиком
      cell.appendChild(v);
      if (m.duration) cell.appendChild(el('div', { class: 'vbadge', text: dur(m.duration) }));
    } else {
      const img = el('img', { alt: m.caption || '', loading: 'lazy', style: 'cursor:zoom-in' });
      if (urls[m.thumb] || urls[m.path]) img.src = urls[m.thumb] || urls[m.path];
      img.onclick = () => lightbox(visual, urls, i);
      cell.appendChild(img);
      if (m.caption) cell.appendChild(el('div', { class: 'cap', text: m.caption }));
    }
    const by = byBadge(m);
    if (by) cell.appendChild(by);
    if (REJECTED.has(m.am_id)) cell.appendChild(rejectedBadge());
    if (m.mine && m.is_private && !canEdit) {
      cell.appendChild(el('div', { class: 'vbadge', style: 'right:auto;left:10px;background:rgba(201,162,39,.92)', text: t('join_on_review') }));
    }
    cells.push({ el: cell, ratio });
    wrap.appendChild(cell);
  });
  host.appendChild(wrap);

  justify(wrap, cells);
  const onResize = () => justify(wrap, cells);
  addEventListener('resize', onResize, { passive: true });
  // страница живёт до перезагрузки, но если блок убрали — снимаем слушатель
  new MutationObserver((_, obs) => {
    if (!document.contains(wrap)) { removeEventListener('resize', onResize); obs.disconnect(); }
  }).observe(document.body, { childList: true, subtree: true });

  audio.forEach(m => host.appendChild(audioRow(m, urls, VIEW)));
}

/**
 * Justified rows: набираем ряд, пока он не заполнит ширину, затем подбираем высоту
 * ряда так, чтобы он занял её ровно. Пропорции каждого медиа сохраняются точно.
 */
export function justify(wrap, cells, target = null, gap = 12) {
  const W = wrap.clientWidth;
  if (!W || !cells.length) return;
  const rowH = target || (W < 560 ? 180 : 260);

  let row = [], sum = 0;
  const flush = (isLast) => {
    if (!row.length) return;
    // -1px запаса: при точном попадании в ширину округление роняет последний элемент на новую строку
    const avail = W - gap * (row.length - 1) - 1;
    let h = avail / sum;
    // последний неполный ряд не растягиваем на всю ширину — иначе одиночное фото станет гигантским
    if (isLast && h > rowH * 1.35) h = rowH;
    row.forEach(c => {
      c.el.style.height = `${Math.round(h)}px`;
      c.el.style.width = `${Math.floor(h * c.ratio)}px`;   // floor, чтобы ряд не переполнялся
    });
    row = []; sum = 0;
  };

  for (const c of cells) {
    row.push(c); sum += c.ratio;
    if (sum * rowH + gap * (row.length - 1) >= W) flush(false);
  }
  flush(true);
}

/* ---- лайтбокс «Watch» ---- */
function lightbox(items, urls, start) {
  let i = start;
  const stage = el('div', { style: 'position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center' });
  const cap = el('div', { style: 'display:none;text-align:center;color:#fff;font-size:14.5px;max-width:min(1100px,92vw);padding:0 10px' });
  const byLine = el('div', { style: 'display:none;text-align:center;font-size:13px' });
  const draw = () => {
    clear(stage);
    const m = items[i];
    clear(byLine);
    byLine.style.display = 'none';
    if (m.by && m.anon === false) {
      byLine.style.display = 'block';
      byLine.appendChild(el('a', {
        href: `profile.html?u=${encodeURIComponent(m.by.username)}`,
        style: 'color:#cfcac2', text: m.by.name || m.by.username,
      }));
    }
    if (m.kind === 'video') {
      const v = el('video', { controls: 'controls', autoplay: 'autoplay', playsinline: 'playsinline', style: 'max-width:100%;max-height:100%' });
      if (urls[m.path]) v.src = urls[m.path];
      stage.appendChild(v);
    } else {
      const img = el('img', { alt: m.caption || '', style: 'max-width:100%;max-height:100%;object-fit:contain;border-radius:12px' });
      if (urls[m.path] || urls[m.thumb]) img.src = urls[m.path] || urls[m.thumb];
      stage.appendChild(img);
    }
    cap.textContent = m.caption || '';
    cap.style.display = m.caption ? 'block' : 'none';
    counter.textContent = `${i + 1} / ${items.length}`;
  };

  const bg = el('div', {
    class: 'modal-bg',
    style: 'background:rgba(12,10,8,.92);flex-direction:column;gap:14px',
    onclick: (e) => { if (e.target === bg) close(); },
  });
  const counter = el('div', { style: 'color:#fff;font-size:14.5px' });
  const nav = (dir) => el('button', {
    class: 'car-nav ' + (dir < 0 ? 'prev' : 'next'),
    style: 'position:static;transform:none',
    onclick: () => { i = (i + dir + items.length) % items.length; draw(); },
  }, icon(dir < 0 ? 'chevL' : 'chevR', 20, { stroke: '#141414', sw: 2 }));

  bg.append(
    el('div', { style: 'width:min(1100px,92vw);height:min(72vh,740px);position:relative' }, stage),
    cap, byLine,
    el('div', { style: 'display:flex;gap:14px;align-items:center' },
      items.length > 1 ? nav(-1) : null,
      counter,
      items.length > 1 ? nav(1) : null,
      el('button', { class: 'car-nav', style: 'position:static;transform:none', onclick: () => close() },
        icon('x', 20, { stroke: '#141414', sw: 2 }))));

  function close() { bg.remove(); document.removeEventListener('keydown', key); }
  function key(e) {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') { i = (i + 1) % items.length; draw(); }
    if (e.key === 'ArrowLeft') { i = (i - 1 + items.length) % items.length; draw(); }
  }
  document.addEventListener('keydown', key);
  draw();
  document.body.appendChild(bg);
}

/* ---- кнопки ---- */
function likeBtn(a, liked) {
  let on = !!liked;
  const b = el('button', { class: 'btn-round' + (on ? ' on' : '') });
  b.setAttribute('aria-label', t('c_like'));
  const paint = () => {
    clear(b);
    b.className = 'btn-round' + (on ? ' on' : '');
    b.setAttribute('aria-pressed', String(on));
    b.appendChild(icon('heart', 20, { fill: on ? '#C9A227' : 'none', stroke: on ? '#C9A227' : '#141414' }));
  };
  b.onclick = async () => {
    if (!needAuth(t('signin_to_like'))) return;
    const uid = currentUser().id;
    on = !on; paint();
    const q = on
      ? sb.from('likes').insert({ subject_type: 'album', subject_id: a.id, user_id: uid })
      : sb.from('likes').delete().eq('subject_type', 'album').eq('subject_id', a.id).eq('user_id', uid);
    b.disabled = true;
    try {
      const { error } = await q;
      if (error) throw error;
    } catch { on = !on; paint(); toast(t('like_error')); }
    finally { b.disabled = false; }
  };
  paint();
  return b;
}

function saveBtn(a, saved) {
  let on = !!saved;
  const b = el('button', { class: 'btn-round' });
  b.setAttribute('aria-label', t('save'));
  const paint = () => {
    clear(b);
    b.className = 'btn-round' + (on ? ' on' : '');
    b.setAttribute('aria-pressed', String(on));
    b.appendChild(icon('bookmark', 19, { fill: on ? '#C9A227' : 'none', stroke: on ? '#C9A227' : '#141414' }));
  };
  b.onclick = async () => {
    if (!needAuth(t('signin_to_save'))) return;
    const uid = currentUser().id;
    on = !on; paint();
    const q = on
      ? sb.from('saves').insert({ album_id: a.id, user_id: uid })
      : sb.from('saves').delete().eq('album_id', a.id).eq('user_id', uid);
    b.disabled = true;
    try {
      const { error } = await q;
      if (error) throw error;
    } catch { on = !on; paint(); toast(t('like_error')); }
    finally { b.disabled = false; }
  };
  paint();
  return b;
}

function shareBtn() {
  const shareUrl = `${location.origin}${location.pathname}?id=${encodeURIComponent(id)}`;
  return el('button', {
    class: 'btn-round', 'aria-label': t('share'),
    onclick: async () => {
      if (navigator.share) { try { await navigator.share({ url: shareUrl }); } catch (_) { /* отмена */ } return; }
      try {
        await navigator.clipboard.writeText(shareUrl);
        toast(t('link_copied'));
      } catch (_) { toast(shareUrl); }
    },
  }, icon('share', 19));
}

async function loadMore(side, username, exceptId, urls) {
  const { data } = await sb.rpc('get_profile', { p_username: username });
  const others = (data?.albums || []).filter(x => x.id !== exceptId && x.published_at).slice(0, 3);
  if (!others.length) return;
  const more = await signUrls(others.map(o => o.cover_path || o.thumb1));
  const card = el('div', { class: 'side-card', style: 'margin-top:18px' },
    el('div', { class: 'kicker kicker-muted', style: 'margin-bottom:14px', text: t('side_more_from') }));
  others.forEach(o => {
    const src = more[o.cover_path] || more[o.thumb1];
    const th = el('div', { style: 'width:76px;height:56px;border-radius:10px;overflow:hidden;background:var(--ph);flex-shrink:0' });
    if (src) th.appendChild(el('img', { src, alt: '', style: 'width:100%;height:100%;object-fit:cover' }));
    card.appendChild(el('a', {
      href: `album.html?id=${o.id}`, style: 'display:flex;gap:12px;align-items:center;padding:8px 0',
    }, th, el('div', { style: 'min-width:0' },
      el('div', { style: 'font-size:15.5px;font-weight:700;line-height:1.3', text: o.title }),
      el('div', { class: 'card-stat', text: composition(o) }))));
  });
  side.appendChild(card);
}
