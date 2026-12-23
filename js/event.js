// Общий альбом события: постоянный QR для гостей + разбор того, что они залили.
//
// Две страницы в одном файле:
//   event.html          — список моих событий и создание нового (тратит квоту);
//   event.html?id=<uuid> — управление одним событием: обложка, слово гостям,
//                          QR, гости, разбор фотографий.
//
// Право на событие даёт квота event_quota.credits (её выдаёт админ после
// оплаты). Без квоты страница объясняет, что это, и ведёт на тариф.
import { sb, isAuthed, isGuest } from './sb.js?v=ink261223e';
import {
  el, $, clear, mountShell, signUrls, toast, showLogin, emptyState, icon, t,
  dur, modal, avatarImg,
} from './ui.js?v=ink261223e';
import { qrSvg, qrDownload } from './qr.js?v=ink261223e';
import { loadSign, openSignEditor, printSign, printPlainQr, signPreview, openDownloadDesign } from './qrsign.js?v=ink261223e';
import { downloadAlbumArchive } from './export.js?v=ink261223e';
import { uploadMedia } from './upload.js?v=ink261223e';

const app = $('#app');
const albumId = new URLSearchParams(location.search).get('id');

// Обложку меняют из двух мест — из своего блока и из просмотра фотографии.
// Чтобы картинка наверху не отставала, блок обложки оставляет здесь свою
// перерисовку.
let repaintCover = () => {};

(async function main() {
  await mountShell('events', { compact: true });
  document.title = `${t('ev_title')} — Albums`;

  if (!isAuthed() || isGuest()) {
    app.appendChild(emptyState(t('ev_title'), t('ev_signin_text'),
      el('button', { class: 'btn btn-primary', onclick: () => showLogin(t('ev_signin_text')) }, t('sign_in'))));
    return;
  }
  if (albumId) await renderOne();
  else {
    addEventListener('hashchange', () => {
      if (location.hash === '#create') {
        history.replaceState(null, '', location.pathname + location.search);
        document.getElementById('create-event')?.click();
      }
    });
    await renderList();
  }
})();

/* ================================================================ список */

async function renderList() {
  clear(app);
  const [balance, events, tiers] = await Promise.all([
    sb.rpc('my_event_credits'),
    sb.rpc('my_event_albums'),
    loadTierSplit(),
  ]);
  // Never suggest buying another album if the balance could not be read.
  if (balance.error || balance.data == null || events.error || !Array.isArray(events.data)) {
    app.appendChild(emptyState(t('net_error_title'), t('net_error_text'),
      el('button', { class:'btn btn-ghost', onclick:() => location.reload() }, t('net_error_retry'))));
    return;
  }
  const cr = balance.data;
  const list = events.data;
  const split = tiers || { small: Number(cr) || 0, medium: 0, large: 0, live: false };
  const credits = split.live ? split.small + split.medium + split.large : (Number(cr) || 0);
  const albums = list || [];

  app.appendChild(el('div', { class: 'section-head', style: 'margin:0 0 6px' },
    el('h1', { style: 'font-size:30px;letter-spacing:-.02em', text: t('ev_title') })));
  if (!albums.length) app.appendChild(el('p', { class: 'lede', style: 'margin:0 0 24px;max-width:720px',
    text: t(credits > 0 ? 'ea_s1_d' : 'home_intro') }));

  const quota = el('div', { class: 'side-card event-balance' });
  if (credits > 0) {
    quota.append(
      el('div', { class: 'available-events' }, t('ev_available'), el('strong', {}, String(credits))),
      el('button', { class: 'btn btn-primary', id:'create-event', onclick: () => openCreate(split) },
        icon('plus', 16, { sw: 2.4 }), t('ev_create')),
      el('p', { class: 'muted', text: t('ev_available_hint') }),
      el('details', {}, el('summary', {}, t('ea_all_plans')), tierTiles(split)));
    if (location.hash === '#create') {
      history.replaceState(null, '', location.pathname + location.search);
      openCreate(split);
    }
  } else if (!albums.length) {
    quota.append(
      el('div', { class: 'label', text: t('ev_none_title') }),
      el('div', { class: 'muted', style: 'font-size:15px;line-height:1.6;margin-top:8px', text: t('ev_none_text') }),
      el('a', { class: 'btn btn-primary', href: '/qr/#demo' }, t('try_demo')),
      el('a', { class: 'btn btn-ghost', href: '/qr/#buy' }, t('ev_see_pricing')));
  } else {
    quota.append(el('a', { class: 'btn btn-ghost', href: '/qr/#buy' }, t('ev_see_pricing')));
  }
  if (credits || !albums.length) app.appendChild(quota);

  if (!albums.length && !credits) app.appendChild(el('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;margin-top:22px;max-width:1080px' },
    featureCard('how_sign', 'how_sign_body'), featureCard('how_guest', 'how_guest_body'), featureCard('how_keep', 'how_keep_body')));

  if (!albums.length) return;

  app.appendChild(el('div', { class: 'section-head', style: 'margin:40px 0 16px' }, el('h2', { text: t('ev_my') })));

  const urls = await signUrls(albums.flatMap(a => [a.cover_path, a.thumb1]));
  const grid = el('div', { class: 'grid' });
  albums.forEach(a => {
    const cover = urls[a.cover_path] || urls[a.thumb1];
    const card = el('a', { href: `event.html?id=${a.id}`, style: 'display:block' });
    const box = el('div', { class: 'card-cover' });
    if (cover) box.appendChild(el('img', { src: cover, alt: a.title, style: 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover' }));
    box.appendChild(el('div', { class: 'badge' },
      icon('users', 12, { stroke: '#fff', sw: 2 }), t('ev_guests_n', { count: a.guests || 0 })));
    if (a.items_hidden > 0) {
      box.appendChild(el('div', { class: 'badge badge-lock', style: 'bottom:auto;top:12px;background:rgba(201,162,39,.92)',
        text: t('ev_to_review_n', { count: a.items_hidden }) }));
    }
    card.appendChild(box);
    card.appendChild(el('div', { class: 'card-meta' },
      el('div', { style: 'min-width:0' },
        el('span', { class: 'card-title', text: a.title }),
        tierPill(a.tier),
        el('span', { class: 'card-sub', text: statusText(a) }),
        el('div', { class: 'card-stat', text: t('ev_items_n', { count: a.items_total || 0 }) }))));
    grid.appendChild(card);
  });
  app.appendChild(grid);
  if (!credits) app.appendChild(quota);
}

/* ---------------------------------------------------------------- тарифы */

// Тарифы событийного альбома: гости и объём — те же цифры, что на /events/.
const TIERS = ['small', 'medium', 'large'];
const TIER_CAPS = { small: [100, 100], medium: [250, 200], large: [500, 400] };
const tierOf = (v) => (TIER_CAPS[v] ? v : 'small');

/**
 * Непотраченные кредиты по тарифам (миграция 054). Кредит без тарифа —
 * Small: до тарифов альбом стоил столько же. Пока 054 не применена, функции
 * нет — возвращаем null, и страница считает все кредиты Small.
 */
async function loadTierSplit() {
  try {
    const { data, error } = await sb.rpc('my_event_credit_tiers');
    if (error || !data || typeof data !== 'object') return null;
    return { small: Number(data.small) || 0, medium: Number(data.medium) || 0, large: Number(data.large) || 0, live: true };
  } catch (_) {
    return null;
  }
}

function tierCaps(k) {
  const [g, gb] = TIER_CAPS[k];
  return [t('ea_tier_guests', { n: g }), t('ea_tier_storage', { n: gb })];
}

/** Плитки Small / Medium / Large: сколько кредитов каждого тарифа осталось. */
function tierTiles(split) {
  const wrap = el('div', { class: 'ev-tiers' });
  TIERS.forEach(k => {
    const n = split[k] || 0;
    const name = t('ea_tier_' + k);
    const [guests, storage] = tierCaps(k);
    wrap.appendChild(el('div', {
      class: 'ev-tier' + (n ? '' : ' off'), role: 'group',
      'aria-label': t('ev_tier_aria', { tier: name, count: n }),
    },
      el('div', { class: 'ev-tier-top' },
        el('span', { class: 'ev-tier-name', text: name }),
        el('span', { class: 'ev-tier-n', 'aria-hidden': 'true', text: '×' + n })),
      el('div', { class: 'ev-tier-cap', text: guests }),
      el('div', { class: 'ev-tier-cap', text: storage }),
      n ? null : el('a', { class: 'ev-tier-buy', href: '/qr/#tier-' + k }, t('ev_tier_buy'))));
  });
  return wrap;
}

/** Метка тарифа на карточке созданного события (без тарифа — Small). */
function tierPill(v) {
  const k = tierOf(v);
  return el('span', { class: 'ev-tier-pill', title: tierCaps(k).join(' · '), text: t('ea_tier_' + k) });
}

function featureCard(titleKey, textKey) {
  return el('div', { class: 'side-card', style: 'margin:0' },
    el('div', { style: 'font-size:16px;font-weight:700', text: t(titleKey) }),
    el('div', { class: 'muted', style: 'font-size:14.5px;line-height:1.55;margin-top:6px', text: t(textKey) }));
}

function statusText(a) {
  if (a.visibility === 'private') return t('ev_st_private');
  if (!a.published_at) return t('ev_st_draft');
  if (a.moderation_status === 'pending') return t('ev_st_review');
  if (a.moderation_status === 'rejected') return t('ev_st_rejected');
  return a.visibility === 'friends' ? t('ev_st_friends') : t('ev_st_public');
}

function openCreate(split) {
  // Кредиты каких тарифов есть. Если больше одного — человек выбирает сам;
  // по умолчанию самый маленький, чтобы крупный не ушёл случайно.
  const avail = TIERS.filter(k => (split?.[k] || 0) > 0);
  if (!avail.length || document.querySelector('.event-create-form')) return;
  let tier = avail[0] || 'small';
  modal((box, close) => {
    box.classList.add('event-create-form');
    box.appendChild(el('h2', { text: t('ev_create') }));
    box.appendChild(el('p', { class: 'muted', style: 'margin:0 0 14px;font-size:14.5px', text: t('ev_create_hint') }));

    const title = el('input', { class: 'input', 'aria-label': t('ev_f_title'), placeholder: t('ev_f_title'), maxlength: '120' });
    const desc = el('textarea', { class: 'input', rows: '3', style: 'margin-top:10px;height:auto;padding:10px 14px',
      'aria-label': t('ev_f_desc'), placeholder: t('ev_f_desc'), maxlength: '600' });

    let vis = 'private';
    const wrap = visPicker('evvis', vis, (v) => { vis = v; });

    const go = el('button', { id: 'confirm-event', class: 'btn btn-primary', style: 'width:100%;margin-top:18px' }, t('ev_create_go'));
    go.onclick = async () => {
      if (go.disabled) return;
      if (!title.value.trim()) { toast(t('ev_need_title')); title.focus(); return; }
      if (vis !== 'private' && !confirm(t(vis === 'public' ? 'editor_confirm' : 'friends_warning'))) return;
      go.disabled = true;
      const args = { p_title: title.value.trim(), p_visibility: vis, p_description: desc.value.trim() || null };
      // p_tier понимает только функция из 054; до неё — прежний вызов
      if (split?.live) args.p_tier = tier;
      const { data, error } = await sb.rpc('event_album_create', args);
      if (error || !data?.album_id) {
        // An interrupted request may still have spent the credit. Reload the
        // server balance and list before offering another create action.
        close();
        toast(t('save_error'));
        await renderList();
        return;
      }
      close();
      location.href = '/event.html?id=' + encodeURIComponent(data.album_id);
    };

    const picker = avail.length > 1 ? tierPicker(avail, split, tier, (k) => { tier = k; }) : null;
    box.append(title, desc);
    if (picker) box.append(picker);
    box.append(wrap, go,
      el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:10px', onclick: close }, t('cancel')));
  });
}

/** Выбор тарифа кредита при создании: те же карточки-радио, что у видимости. */
function tierPicker(avail, split, initial, onPick) {
  const wrap = el('div', { class: 'vis-opts', role: 'radiogroup', 'aria-label': t('ev_pick_tier'), style: 'margin-top:4px' });
  avail.forEach(k => {
    const input = el('input', {
      type: 'radio', name: 'evtier', value: k, checked: k === initial ? 'checked' : null,
      onchange: () => {
        onPick(k);
        wrap.querySelectorAll('.vis-opt').forEach(n => n.classList.toggle('on', n.contains(input) && input.checked));
      },
    });
    wrap.appendChild(el('label', { class: 'vis-opt' + (k === initial ? ' on' : '') },
      input,
      el('div', { style: 'flex:1;min-width:0' }, el('b', { text: t('ea_tier_' + k) }), el('span', { text: tierCaps(k).join(' · ') })),
      el('span', { class: 'ev-tier-n', style: 'margin-left:auto', 'aria-label': t('ev_tier_aria', { tier: t('ea_tier_' + k), count: split[k] }), text: '×' + split[k] })));
  });
  return el('div', { style: 'margin-top:14px' },
    el('div', { class: 'label', style: 'margin-bottom:8px', text: t('ev_pick_tier') }), wrap);
}

function visPicker(name, initial, onPick) {
  const opts = [
    ['private', t('ev_vis_private'), t('ev_vis_private_d')],
    ['friends', t('ev_vis_friends'), t('ev_vis_friends_d')],
    ['public', t('ev_vis_public'), t('ev_vis_public_d')],
  ];
  const wrap = el('div', { class: 'vis-opts', style: 'margin-top:14px' });
  opts.forEach(([val, ttl, sub]) => {
    const input = el('input', {
      type: 'radio', name, value: val, checked: val === initial ? 'checked' : null,
      onchange: () => {
        onPick(val);
        wrap.querySelectorAll('.vis-opt').forEach(n => n.classList.toggle('on', n.contains(input) && input.checked));
      },
    });
    wrap.appendChild(el('label', { class: 'vis-opt' + (val === initial ? ' on' : '') },
      input, el('div', {}, el('b', { text: ttl }), el('span', { text: sub }))));
  });
  return wrap;
}

/* ================================================================ одно событие */

async function renderOne() {
  clear(app);
  const { data, error } = await sb.rpc('get_album', { p_id: albumId });
  if (error || !data) { app.appendChild(emptyState(t('album_not_found'), t('album_not_found_text'))); return; }
  const a = data.album;
  if (!data.is_author) { app.appendChild(emptyState(t('ev_not_yours'), t('ev_not_yours_text'))); return; }
  if (!a.is_event) { location.href = `editor.html?id=${a.id}`; return; }

  document.title = `${a.title} — Albums`;
  app.appendChild(el('a', { class: 'back', href: 'event.html' }, icon('back', 16, { sw: 2 }), t('ev_all')));
  app.appendChild(el('div', { class: 'section-head', style: 'margin:0 0 20px' },
    el('h1', { style: 'font-size:30px;letter-spacing:-.02em', text: a.title }),
    el('div', { class: 'rowx' },
      el('span', { class: 'chip', style: 'pointer-events:none', text: statusText(a) }),
      exportButton(data),
      el('a', { class: 'btn btn-ghost btn-sm', href: `album.html?id=${a.id}` }, t('ev_open_album')))));

  const cols = el('div', { class: 'album-cols event-layout' });
  const left = el('div', { class: 'event-content' });
  const right = el('aside', { class: 'event-controls' });
  cols.append(right, left);
  app.appendChild(cols);
  const qr = linkBox(a, data);
  const guests = guestsBox(a);
  const fold = (key, content) => el('details', { class:'event-more' }, el('summary',{}, t(key)), content);
  right.append(await qr, fold('ev_settings', settingsBox(a)));
  if (a.cover_path) await coverBox(left, a);
  else {
    const cover = el('details', { class: 'cover-optional' }, el('summary', {}, t('ev_cover_upload')));
    left.append(cover);
    await coverBox(cover, a);
  }
  await mediaBox(left, data);
  right.append(fold('ev_guests', await guests));
}

/* ---------------------------------------------------------------- обложка */

async function coverBox(host, a) {
  const box = el('div', { class: 'side-card', style: 'margin:0 0 28px;padding:0;overflow:hidden' });
  const stage = el('div', { class: 'ev-cover' });
  box.appendChild(stage);

  const body = el('div', { style: 'padding:16px 20px' });
  box.appendChild(body);
  host.appendChild(box);

  const paint = async (fresh) => {
    if (fresh) {
      const { data } = await sb.rpc('get_album', { p_id: a.id });
      if (data?.album) {
        a.cover_path = data.album.cover_path;
        a.cover_thumb = data.album.cover_thumb;
        a.cover_media_id = data.album.cover_media_id;
      }
    }
    clear(stage);
    if (a.cover_path || a.cover_thumb) {
      const u = await signUrls([a.cover_path, a.cover_thumb]);
      const src = u[a.cover_path] || u[a.cover_thumb];
      if (src) stage.appendChild(el('img', { src, alt: a.title }));
      else stage.appendChild(el('div', { class: 'ev-cover-empty', text: t('ev_cover_empty') }));
    } else {
      stage.appendChild(el('div', { class: 'ev-cover-empty' },
        el('div', { style: 'font-size:16px;font-weight:600', text: t('ev_cover_none') }),
        el('div', { class: 'muted', style: 'font-size:14px;margin-top:6px;max-width:460px;line-height:1.5',
          text: t('ev_cover_none_d') })));
    }
  };

  const file = el('input', {
    type: 'file', accept: 'image/*', class: 'hide',
    onchange: async (e) => {
      const f = e.currentTarget.files[0];
      e.currentTarget.value = '';
      if (!f) return;
      up.disabled = true;
      const old = up.textContent;
      up.textContent = t('ev_cover_uploading');
      try {
        const media = await uploadMedia(f, null, { event: true });
        const { error } = await sb.rpc('album_set_cover_media', { p_album: a.id, p_media: media.id });
        if (error) throw error;
        a.cover_path = media.storage_path;
        a.cover_thumb = media.thumb_path || media.storage_path;
        await paint();
        toast(t('ev_cover_set'));
      } catch (err) {
        toast(err.message || t('upload_failed'));
      }
      up.textContent = old;
      up.disabled = false;
    },
  });
  const up = el('button', { class: 'btn btn-ghost btn-sm', onclick: () => file.click() }, t('ev_cover_upload'));

  body.append(
    el('div', { class: 'label', text: t('ev_cover') }),
    el('div', { class: 'muted', style: 'font-size:14px;line-height:1.5;margin:6px 0 12px', text: t('ev_cover_hint') }),
    el('div', { class: 'rowx' }, up, file));
  repaintCover = () => paint(true);
  await paint();
}

/* ---------------------------------------------------------------- QR и ссылка */

// Rotating a printed code is irreversible. Keep it away from copy/print,
// require an explicit acknowledgement and never retry the mutation.
function confirmReplacement() {
  return new Promise(resolve => {
    const ack = el('input', { type:'checkbox' });
    const cancel = el('button', { type:'button', class:'btn btn-ghost' }, t('cancel'));
    const submit = el('button', { type:'button', class:'btn btn-primary', disabled:true }, t('ev_link_reset'));
    const dialog = el('dialog', { class:'replace-link', 'aria-labelledby':'replace-title' },
      el('h2', { id:'replace-title' }, t('ev_link_reset')),
      el('label', {}, ack, el('span', {}, t('ev_link_reset_confirm'))), cancel, submit);
    ack.onchange = () => { submit.disabled = !ack.checked; };
    cancel.onclick = () => dialog.close();
    submit.onclick = () => { if (ack.checked) dialog.close('replace'); };
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(ack.checked && dialog.returnValue === 'replace');
    }, { once:true });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

async function linkBox(a, albumData) {
  // сохранённая табличка (или дизайн по умолчанию) — её и печатает «Печать таблички»
  let { cfg: sign, saved } = await loadSign(a.id);
  let token = null;
  const media = [...(albumData?.chapters || []).flatMap(c => c.media || []), ...(albumData?.loose || [])];
  const box = el('div', { class: 'side-card' },
    el('div', { class: 'label', text: t('ev_link_title') }),
    el('div', { class: 'muted', style: 'font-size:14px;line-height:1.5;margin-top:6px', text: t('invite_link') }));
  const body = el('div', { style: 'margin-top:14px' });
  box.appendChild(body);

  const draw = (tok) => {
    token = tok;
    clear(body);
    const url = location.origin + '/join.html?t=' + encodeURIComponent(token);

    // сохранённая табличка — показываем её дизайн; не сохраняли — просто код
    const qrWrap = saved
      ? el('div', { class: 'ev-sign-prev', 'data-act': 'qs-preview', style: 'background:#F2EEE6;border-radius:16px;padding:14px;display:flex;justify-content:center' },
        el('div', { style: `width:${sign.orient === 'h' ? '100%' : '78%'}` }, signPreview(sign, { title: a.title, url })))
      : el('div', { style: 'background:#fff;border-radius:16px;padding:14px;display:flex;justify-content:center' }, qrSvg(url, 220));
    body.appendChild(qrWrap);

    // ссылка + компактная «Копировать» справа в той же строке
    const copyBtn = el('button', {
      class: 'mini ev-copy', 'data-act': 'copy-link', title: t('copy_link'), 'aria-label': t('copy_link'),
      onclick: async () => {
        try { await navigator.clipboard.writeText(url); toast(t('link_copied')); }
        catch (_) { toast(url); }
      },
      html: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    });
    copyBtn.appendChild(el('span', { text: t('copy_short') }));
    body.appendChild(el('div', { class: 'ev-link-row' },
      el('input', { class: 'input', readonly: 'readonly', 'aria-label': t('ev_link_title'), value: url, onclick: (e) => e.currentTarget.select() }),
      copyBtn));

    // Кнопки: «Изменить табличку» во всю ширину, ниже пары «скачать» и «печать».
    body.appendChild(el('div', { class: 'ev-qr-actions' },
      el('button', {
        class: 'mini ev-wide', 'data-act': 'qs-edit', onclick: () => openSignEditor({
          album: a, url, media, current: sign, onSaved: (c) => { sign = c; saved = true; draw(token); },
        }),
      }, t('qs_edit')),
      el('button', { class: 'mini', 'data-act': 'qr-download', onclick: () => qrDownload(url, `${safeName(a.title)}-qr.svg`) }, t('ev_qr_download')),
      el('button', { class: 'mini', 'data-act': 'qs-download', onclick: () => openDownloadDesign(sign, { title: a.title, url }) }, t('qs_download')),
      el('button', { class: 'mini', 'data-act': 'qr-print', onclick: () => printPlainQr(url, a.title) }, t('ev_qr_print_plain')),
      el('button', { class: 'mini', 'data-act': 'qs-print', onclick: () => printSign(sign, { title: a.title, url }) }, t('qs_print_design'))));
    const replace = el('button', { type:'button', class:'mini danger', 'data-act':'reset-link' }, t('ev_link_reset'));
    body.append(el('details', { class:'change-invite' }, el('summary', {}, t('ea_q7')),
      el('p', {}, t('invite_revoke_note')), replace));
    replace.onclick = async () => {
      if (replace.disabled) return;
      replace.disabled = true;
      if (!await confirmReplacement()) { replace.disabled = false; return; }
      // Do not leave a potentially invalid QR available to copy or download.
      clear(body).append(el('p', { role:'status' }, t('loading')));
      try {
        const {data,error} = await sb.rpc('event_link_reset', {p_album:a.id});
        if (error || !data?.token || data.token === tok) throw new Error('link');
        draw(data.token);
        body.prepend(el('p', { role:'status', class:'ev-link-updated' }, t('ev_link_reset_done')));
        body.querySelector('.ev-link-row input')?.focus();
      } catch { showLinkError(); }
    };
  };

  function showLinkError() {
    clear(body).append(el('p', { role:'alert' }, t('net_error_title')),
      el('button', { class: 'btn btn-ghost', onclick: () => location.reload() }, t('net_error_retry')));
  }
  box.classList.add('event-link-box');
  const { data, error } = await sb.rpc('event_link', { p_album: a.id });
  if (error || !data?.token) showLinkError();
  else draw(data.token);
  return box;
}

const safeName = (s) => String(s).replace(/[^\wЀ-ӿ -]/g, '').trim() || 'album';

/** «Скачать всё» — гостевые фото события забираются одним архивом. */
function exportButton(data) {
  const btn = el('button', { class: 'btn btn-ghost btn-sm' }, t('ex_download'));
  btn.onclick = async () => {
    btn.disabled = true;
    try { await downloadAlbumArchive(data); } finally { btn.disabled = false; }
  };
  return btn;
}

/* ---------------------------------------------------------------- настройки */

function settingsBox(a) {
  const box = el('div', { class: 'side-card', style: 'margin-top:18px' },
    el('div', { class: 'label', text: t('ev_settings') }));

  const title = el('input', { class: 'input', 'aria-label': t('ev_f_title'), style: 'margin-top:10px', value: a.title, maxlength: '120' });
  const desc = el('textarea', { class: 'input', rows: '3', style: 'margin-top:10px;height:auto;padding:10px 14px',
    maxlength: '600', 'aria-label': t('ev_f_desc'), placeholder: t('ev_f_desc') });
  desc.value = a.description || '';

  const greet = el('textarea', { class: 'input', rows: '4', style: 'margin-top:6px;height:auto;padding:10px 14px',
    maxlength: '1200', 'aria-label': t('ev_greeting'), placeholder: t('ev_greeting_ph') });
  greet.value = a.event_greeting || '';

  let vis = a.visibility;
  const wrap = visPicker('evvis2', vis, (v) => { vis = v; });

  const hold = el('input', { type: 'checkbox', checked: a.event_hold_guest ? 'checked' : null });
  const holdRow = el('label', { style: 'display:flex;gap:10px;align-items:flex-start;margin-top:14px;font-size:14.5px;line-height:1.45;cursor:pointer' },
    hold, el('div', {}, el('b', { text: t('ev_hold') }),
      el('div', { class: 'muted', style: 'font-size:13.5px;margin-top:2px', text: t('ev_hold_d') })));

  const save = el('button', { class: 'btn btn-primary', style: 'width:100%;margin-top:16px' }, t('save_changes'));
  save.onclick = async () => {
    save.disabled = true;
    if (vis !== a.visibility && vis !== 'private' && !confirm(t(vis === 'public' ? 'editor_confirm' : 'friends_warning'))) {
      save.disabled = false;
      return;
    }
    const patch = {
      title: title.value.trim() || a.title,
      description: desc.value.trim() || null,
      event_greeting: greet.value.trim() || null,
      visibility: vis,
      event_hold_guest: hold.checked,
    };
    // Приватное событие живёт черновиком: в ленту ему всё равно нельзя, а очередь
    // модерации незачем забивать. Как только его открывают — публикуем.
    if (vis === 'private') patch.published_at = null;
    else if (!a.published_at) patch.published_at = new Date().toISOString();

    const { error } = await sb.from('albums').update(patch).eq('id', a.id).select('id').single();
    save.disabled = false;
    if (error) { toast(t('save_error')); return; }
    toast(t('changes_saved'));
    location.reload();
  };

  box.append(title, desc,
    el('div', { class: 'label', style: 'margin-top:16px', text: t('ev_greeting') }),
    el('div', { class: 'muted', style: 'font-size:13.5px;line-height:1.45;margin-top:4px', text: t('ev_greeting_d') }),
    greet, wrap, holdRow, save);
  return box;
}

/* ---------------------------------------------------------------- гости */

async function guestsBox(a) {
  const box = el('div', { class: 'side-card', style: 'margin-top:18px' },
    el('div', { class: 'label', text: t('ev_guests') }));
  const { data } = await sb.rpc('album_contributors', { p_album: a.id });
  const list = (data || []).filter(g => g.username);
  if (!list.length) {
    box.appendChild(el('div', { class: 'muted', style: 'font-size:14.5px;margin-top:8px', text: t('ev_no_guests') }));
    return box;
  }
  const stack = el('div', { class: 'stack', style: 'margin-top:10px' });
  list.forEach(g => {
    // Гость без входа сидит под техническим профилем — вести на его страницу
    // некуда, показываем как анонима.
    const rel = g.is_guest ? t('ev_rel_noauth')
      : g.is_friend ? t('ev_rel_friend') : (g.is_follower ? t('ev_rel_follower') : t('ev_rel_guest'));
    const name = g.is_guest ? t('ev_unknown_guest') : (g.name || g.username);
    stack.appendChild(el('div', { style: 'display:flex;gap:10px;align-items:center' },
      g.is_guest
        ? el('span', { style: 'flex-shrink:0' }, avatarImg(null, name, 36))
        : el('a', { href: `profile.html?u=${encodeURIComponent(g.username)}`, style: 'flex-shrink:0' },
          avatarImg(g.avatar, g.name, 36)),
      el('div', { style: 'min-width:0;flex:1' },
        el('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' },
          g.is_guest
            ? el('span', { style: 'font-size:14.5px;font-weight:600', text: name })
            : el('a', { href: `profile.html?u=${encodeURIComponent(g.username)}`,
              style: 'font-size:14.5px;font-weight:600', text: name }),
          el('span', { class: 'ev-rel' + (g.is_friend ? ' friend' : g.is_follower ? ' follower' : ''), text: rel })),
        el('div', { class: 'muted', style: 'font-size:13px;margin-top:2px',
          text: t('ev_guest_stat', { total: g.uploaded || 0, shown: g.shown || 0, held: g.held || 0 }) }))));
  });
  box.appendChild(stack);
  return box;
}

/* ---------------------------------------------------------------- разбор фотографий */

async function mediaBox(host, data) {
  const a = data.album;
  const items = [
    ...(data.chapters || []).flatMap(c => c.media || []),
    ...(data.loose || []),
  ].filter(m => m.kind !== 'audio').sort((x, y) => (x.position ?? 0) - (y.position ?? 0));

  host.appendChild(el('div', { class: 'section-head', style: 'margin:0 0 6px' }, el('h2', { text: t('ev_photos') })));
  host.appendChild(el('p', { class: 'muted', style: 'margin:0 0 16px;font-size:14.5px;line-height:1.55', text: t('ev_photos_hint') }));

  if (!items.length) {
    host.appendChild(el('div', { class: 'side-card' },
      el('div', { style: 'font-size:16px;font-weight:600', text: t('ev_empty_title') }),
      el('div', { class: 'muted', style: 'font-size:14.5px;margin-top:6px', text: t('ev_empty_text') })));
    return;
  }

  const visOf = (m) => m.visibility || (m.is_private ? 'private' : 'all');
  const selected = new Set();
  let filter = 'all';
  let byUser = null;          // username или null = все
  let order = false;          // режим «порядок публикации»

  const filterRow = el('div', { class: 'chips', style: 'margin-bottom:10px' });
  const userRow = el('div', { class: 'chips', style: 'margin-bottom:14px' });
  host.append(filterRow, userRow);

  /* панель массовых действий */
  const bulk = el('div', { class: 'ev-bulk hide' });
  const bulkCount = el('span', { style: 'font-weight:600' });
  const setVis = async (value, ids) => {
    const list = ids || [...selected];
    if (!list.length) return;
    const { error } = await sb.rpc('album_media_set_visibility', { p_ids: list, p_visibility: value });
    if (error) { toast(error.message); return; }
    items.forEach(m => {
      if (!list.includes(m.am_id)) return;
      m.visibility = value;
      m.is_private = value === 'private' || value === 'friends';
    });
    if (!ids) selected.clear();
    draw();
    toast(t('ev_applied'));
  };
  bulk.append(bulkCount,
    el('div', { class: 'rowx', style: 'flex-wrap:wrap' },
      el('button', { class: 'mini', onclick: () => setVis(null) }, t('ev_set_all')),
      el('button', { class: 'mini', onclick: () => setVis('friends') }, t('ev_set_friends')),
      el('button', { class: 'mini', onclick: () => setVis('private') }, t('ev_set_hidden')),
      el('button', { class: 'mini', onclick: () => { selected.clear(); draw(); } }, t('ev_clear_sel'))));
  host.appendChild(bulk);

  const grid = el('div', { class: 'ev-grid' });
  host.appendChild(grid);

  const urls = await signUrls(items.flatMap(m => [m.thumb, m.path]));

  /* ---- превью плитки: если превью не отдалось, пробуем оригинал ---- */
  function tileMedia(m) {
    const th = urls[m.thumb], full = urls[m.path];
    if (!th && !full) {
      return el('div', { class: 'ev-broken' },
        el('div', { text: t('ev_no_preview') }),
        el('div', { style: 'font-size:11px;opacity:.7;margin-top:3px', text: t('ev_no_preview_d') }));
    }
    if (m.kind === 'video') {
      const v = el('video', { preload: 'metadata', muted: 'muted', playsinline: 'playsinline', tabindex: '-1' });
      v.controls = false;
      v.src = (full || th) + '#t=0.1';
      return v;
    }
    const img = el('img', { alt: m.caption || '', loading: 'lazy' });
    img.src = th || full;
    // Превью и оригинал лежат в R2 разными объектами: если превью не доехало,
    // молча показываем оригинал вместо пустого серого квадрата.
    if (th && full) img.onerror = () => { img.onerror = null; img.src = full; };
    return img;
  }

  const contributors = () => {
    const map = new Map();
    items.forEach(m => {
      const u = m.by?.username || '—';
      const cur = map.get(u) || { username: m.by?.username, name: m.by?.name || m.by?.username, n: 0 };
      cur.n++;
      map.set(u, cur);
    });
    return [...map.values()].sort((x, y) => y.n - x.n);
  };

  function visible() {
    return items.filter(m => {
      const v = visOf(m);
      if (byUser && m.by?.username !== byUser) return false;
      if (filter === 'shown') return v === 'all' || v === 'public';
      if (filter === 'friends') return v === 'friends';
      if (filter === 'hidden') return v === 'private';
      return true;
    });
  }

  function visLabel(v) {
    if (v === 'friends') return t('ev_q_friends');
    if (v === 'private') return t('ev_q_hidden');
    return t('ev_q_all');
  }

  /* ---- просмотр во весь экран: тут же видно, кто прислал, и меняется видимость ---- */
  function openViewer(startId) {
    const list = visible();
    let i = Math.max(0, list.findIndex(m => m.am_id === startId));

    const stage = el('div', { class: 'ev-view-stage' });
    const meta = el('div', { class: 'ev-view-meta' });
    const ctl = el('div', { class: 'ev-view-ctl' });

    const paint = () => {
      const m = list[i];
      clear(stage); clear(meta); clear(ctl);

      const src = urls[m.path] || urls[m.thumb];
      if (!src) stage.appendChild(el('div', { class: 'ev-broken', text: t('ev_no_preview') }));
      else if (m.kind === 'video') {
        const v = el('video', { src, controls: 'controls', playsinline: 'playsinline', autoplay: 'autoplay' });
        stage.appendChild(v);
      } else stage.appendChild(el('img', { src, alt: m.caption || '' }));

      meta.append(
        avatarImg(m.by?.avatar, m.by?.name, 32),
        el('div', { style: 'min-width:0' },
          el('div', { style: 'font-size:14.5px;font-weight:600', text: m.by?.name || m.by?.username || t('ev_unknown_guest') }),
          el('div', { style: 'font-size:12.5px;opacity:.7', text: `${i + 1} / ${list.length}${m.caption ? ' · ' + m.caption : ''}` })));

      const v = visOf(m);
      [['all', t('ev_q_all')], ['friends', t('ev_q_friends')], ['private', t('ev_q_hidden')]].forEach(([val, label]) => {
        ctl.appendChild(el('button', {
          class: 'ev-vbtn' + (v === val || (val === 'all' && v === 'public') ? ' on' : ''),
          onclick: async () => { await setVis(val === 'all' ? null : val, [m.am_id]); paint(); },
        }, label));
      });
      ctl.appendChild(el('button', {
        class: 'ev-vbtn' + (a.cover_media_id === m.id ? ' on' : ''), onclick: async () => {
          const { error } = await sb.rpc('album_set_cover', { p_am_id: m.am_id });
          if (error) { toast(error.message); return; }
          a.cover_media_id = m.id;
          await repaintCover();
          paint();
          toast(t('ev_cover_set'));
        },
      }, t('ev_make_cover')));
    };

    const step = (d) => { i = (i + d + list.length) % list.length; paint(); };
    const nav = (d) => el('button', { class: 'ev-view-nav ' + (d < 0 ? 'prev' : 'next'), onclick: () => step(d) },
      icon(d < 0 ? 'chevL' : 'chevR', 22, { stroke: '#141414', sw: 2 }));

    const overlay = el('div', { class: 'ev-view', onclick: (e) => { if (e.target === overlay) close(); } },
      el('button', { class: 'ev-view-x', onclick: () => close(), text: '✕' }),
      stage,
      el('div', { class: 'ev-view-bar' },
        list.length > 1 ? nav(-1) : null, meta, ctl, list.length > 1 ? nav(1) : null));

    function key(e) {
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
    }
    function close() { document.removeEventListener('keydown', key); overlay.remove(); draw(); }

    document.addEventListener('keydown', key);
    document.body.appendChild(overlay);
    paint();
  }

  async function move(m, d) {
    const shown = visible();
    const idx = shown.findIndex(x => x.am_id === m.am_id);
    const to = idx + d;
    if (to < 0 || to >= shown.length) return;
    [shown[idx], shown[to]] = [shown[to], shown[idx]];
    // порядок задаём по всему альбому, а не по текущему фильтру: иначе позиции
    // отфильтрованных файлов разъехались бы с видимыми
    const rest = items.filter(x => !shown.some(s => s.am_id === x.am_id));
    const finalOrder = [...shown, ...rest];
    finalOrder.forEach((x, k) => { x.position = k; });
    items.sort((x, y) => x.position - y.position);
    draw();
    const { error } = await sb.rpc('album_media_reorder', { p_ids: finalOrder.map(x => x.am_id) });
    if (error) toast(error.message);
  }

  function draw() {
    /* чипы: видимость */
    clear(filterRow);
    const pool = byUser ? items.filter(m => m.by?.username === byUser) : items;
    const c = {
      all: pool.length,
      shown: pool.filter(m => ['all', 'public'].includes(visOf(m))).length,
      friends: pool.filter(m => visOf(m) === 'friends').length,
      hidden: pool.filter(m => visOf(m) === 'private').length,
    };
    [['all', t('ev_flt_all'), c.all], ['shown', t('ev_flt_shown'), c.shown],
      ['friends', t('ev_flt_friends'), c.friends], ['hidden', t('ev_flt_hidden'), c.hidden]]
      .forEach(([key, label, n]) => {
        filterRow.appendChild(el('button', {
          class: 'chip' + (filter === key ? ' on' : ''),
          onclick: () => { filter = key; draw(); },
        }, `${label} · ${n}`));
      });
    filterRow.appendChild(el('button', {
      class: 'chip' + (order ? ' on' : ''),
      onclick: () => { order = !order; draw(); },
    }, t('ev_order_mode')));

    /* чипы: кто прислал */
    clear(userRow);
    const cons = contributors();
    if (cons.length > 1 || (cons.length === 1 && cons[0].username)) {
      userRow.appendChild(el('button', {
        class: 'chip' + (byUser === null ? ' on' : ''),
        onclick: () => { byUser = null; draw(); },
      }, `${t('ev_by_all')} · ${items.length}`));
      cons.forEach(u => {
        userRow.appendChild(el('button', {
          class: 'chip' + (byUser === u.username ? ' on' : ''),
          onclick: () => { byUser = byUser === u.username ? null : u.username; draw(); },
        }, `${u.name || t('ev_unknown_guest')} · ${u.n}`));
      });
    }

    /* панель выделения */
    bulk.classList.toggle('hide', selected.size === 0);
    bulkCount.textContent = t('ev_selected_n', { count: selected.size });

    /* плитки */
    clear(grid);
    const shown = visible();
    if (!shown.length) {
      grid.appendChild(el('div', { class: 'muted', style: 'grid-column:1/-1', text: t('ev_flt_empty') }));
      return;
    }

    shown.forEach((m, idx) => {
      const v = visOf(m);
      const on = selected.has(m.am_id);
      const isCover = a.cover_media_id && m.id === a.cover_media_id;
      const cell = el('div', {
        class: 'ev-cell' + (on ? ' sel' : '') + (v === 'private' ? ' dim' : ''),
        title: t('ev_open_photo'),
        onclick: (e) => { if (!e.target.closest('.ev-quick,.ev-pick,.ev-move')) openViewer(m.am_id); },
      });

      cell.appendChild(tileMedia(m));
      if (m.kind === 'video') cell.appendChild(el('div', { class: 'tag', text: dur(m.duration) || t('video_tag') }));

      cell.appendChild(el('button', {
        class: 'ev-pick' + (on ? ' on' : ''), 'aria-label': t('ev_select'),
        onclick: () => { on ? selected.delete(m.am_id) : selected.add(m.am_id); draw(); },
      }, on ? '✓' : ''));

      cell.appendChild(el('div', { class: 'ev-mark ' + v, text: isCover ? t('ev_is_cover') : visLabel(v) }));

      if (order) {
        cell.appendChild(el('div', { class: 'ev-move' },
          el('button', { disabled: idx === 0 ? 'disabled' : null, onclick: () => move(m, -1) }, '←'),
          el('span', { text: String(idx + 1) }),
          el('button', { disabled: idx === shown.length - 1 ? 'disabled' : null, onclick: () => move(m, 1) }, '→')));
      } else {
        const quick = el('div', { class: 'ev-quick' });
        [['all', t('ev_q_all')], ['friends', t('ev_q_friends')], ['private', t('ev_q_hidden')]].forEach(([val, label]) => {
          quick.appendChild(el('button', {
            class: 'ev-q' + (v === val || (val === 'all' && v === 'public') ? ' on' : ''),
            onclick: () => setVis(val === 'all' ? null : val, [m.am_id]),
          }, label));
        });
        cell.appendChild(quick);
      }

      if (m.by?.name || m.by?.username) {
        cell.appendChild(el('div', { class: 'ev-by', text: m.by.name || m.by.username }));
      }

      grid.appendChild(cell);
    });

    const allSel = shown.every(m => selected.has(m.am_id));
    grid.appendChild(el('button', {
      class: 'ev-selall',
      onclick: () => { shown.forEach(m => allSel ? selected.delete(m.am_id) : selected.add(m.am_id)); draw(); },
    }, allSel ? t('ev_unselect_all') : t('ev_select_all')));
  }

  draw();
}
