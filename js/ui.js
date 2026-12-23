// Общие UI-помощники: безопасный DOM, шапка, подписанные URL, карточки, модалки.
import { authReturnUrl } from './auth-return.js?v=ink261223f';
import {
  sb, ready, currentUser, currentProfile, isAuthed, isGuest, signIn, signOut,
  takeAuthError, TG_CALLBACK,
} from './sb.js?v=ink261223f';
import { SUPABASE_URL, SUPABASE_KEY, TELEGRAM_BOT, BLOG_URL } from './config.js?v=ink261223f';
import {
  t, initI18n, fmtNumber, fmtTimeAgo, composition, catLabel,
  LANGS, currentLang, setLang, publicPath,
} from './i18n.js?v=ink261223f';

// Форматирование и склонения живут в i18n, но исторически импортируются отсюда.
export { t, composition, catLabel, LANGS, currentLang, setLang };
export const fmtCount = fmtNumber;
export const timeAgo = fmtTimeAgo;

/* ---------------- безопасный DOM ---------------- */
// Текст всегда через textContent — пользовательские данные никогда не идут в innerHTML.
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;          // только для статических иконок
    else if (k === 'style') n.setAttribute('style', v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    n.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  return n;
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); return n; };

/* ---------------- иконки (статические) ---------------- */
const I = {
  edit: '<path d="m4 15 12-12a2.8 2.8 0 0 1 4 4L8 19l-5 1zM14 5l4 4"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.5" ry="9.5"/><path d="M2.5 12h19"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  book: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M4 17h16M9 3v14"/>',
  chart: '<path d="M4 19V9m8 10V4m8 15v-6"/>',
  tag: '<path d="M3 3h9l9 9-9 9-9-9z"/><circle cx="8" cy="8" r="1"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
  comment: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  chevL: '<path d="M15 18l-6-6 6-6"/>',
  chevR: '<path d="M9 18l6-6-6-6"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  dots: '<circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M3 9h18M8 2.5v4M16 2.5v4"/>',
  mic: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
  shrink: '<path d="M8 4v5H3m18 0h-5V4M8 20v-5H3m18 0h-5v5"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  timer: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  muted: '<path d="M11 4 6 8H3v8h3l5 4ZM16 9l6 6m0-6-6 6"/>',
  sound: '<path d="M11 4 6 8H3v8h3l5 4ZM15 8q4 4 0 8m3-11q7 7 0 14"/>',
  captions: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M5.5 12h4m3 0h6m-13 4h7m3 0h3"/>',
  replay: '<path d="M3.4 10a9 9 0 1 1 .6 6M3.4 4v6H9"/>',
  rotate: '<g transform="rotate(-38 12 12)"><rect x="7.5" y="4.5" width="9" height="15" rx="1.8"/><path d="M11 17h2"/></g><path d="M13 2a9 9 0 0 1 9 9m-3-2 3 2 1-3M11 22a9 9 0 0 1-9-9m3 2-3-2-1 3"/>',
  expand: '<path d="M8 3H3v5m13-5h5v5M8 21H3v-5m13 5h5v-5"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  stop: '<rect x="5.5" y="5.5" width="13" height="13" rx="2"/>',
  posts: '<rect x="3.5" y="4" width="17" height="16" rx="3"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',
  grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a7 7 0 0 1 16 0v1"/>',
  // Три «глаза» QR-кода и пара модулей: узнаётся с 18px, в отличие от
  // попытки нарисовать настоящий узор.
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3M14 20h6"/>',
};
export function icon(name, size = 20, opts = {}) {
  const s = el('span', { class: 'ic' });
  s.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${opts.fill || 'none'}"
    stroke="${opts.stroke || 'currentColor'}" stroke-width="${opts.sw || 1.8}"
    stroke-linecap="round" stroke-linejoin="round" style="display:block">${I[name] || ''}</svg>`;
  return s.firstElementChild;
}
export function playTriangle(size = 13, color = '#fff') {
  const s = el('span');
  s.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${color}"
    style="display:block;margin-left:2px"><polygon points="6,4 20,12 6,20"/></svg>`;
  return s.firstElementChild;
}

/* ---------------- форматирование ---------------- */
export function dur(sec) {
  if (!sec) return '';
  const s = Math.round(Number(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/* ---------------- подписанные URL для приватного бакета ---------------- */
// Медиа живёт в двух бэкендах: старое — в Supabase Storage, новое — в R2 (путь
// с префиксом `r2/`). Ветвление здесь, в единственной точке; 17 вызывающих мест
// работают с одной map `path -> url` и префикса не замечают.
const urlCache = new Map();
const isR2 = p => typeof p === 'string' && p.startsWith('r2/');
const R2_SIGN_VIEW = SUPABASE_URL + '/functions/v1/r2-sign/sign-view';

/**
 * Свежая подписанная ссылка мимо кэша urlCache: новая подпись = новый URL,
 * которого заведомо нет в HTTP-кэше браузера (см. qrsign.js, банер в файле).
 */
export async function freshSignedUrl(path) {
  if (!path) return null;
  if (!isR2(path)) {
    const { data } = await sb.storage.from('media').createSignedUrl(path, 3600);
    return data?.signedUrl || null;
  }
  const token = (await sb.auth.getSession()).data.session?.access_token || SUPABASE_KEY;
  const resp = await fetch(R2_SIGN_VIEW, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token },
    body: JSON.stringify({ paths: [path] }),
  });
  if (!resp.ok) return null;
  return (await resp.json()).urls?.[path] || null;
}

export async function signUrls(paths) {
  const now = Date.now();
  const need = [...new Set(paths.filter(p => p && !(urlCache.get(p)?.exp > now)))];
  const legacy = need.filter(p => !isR2(p));
  const r2 = need.filter(isR2);
  const jobs = [];

  // старое — Supabase Storage, ссылка живёт час
  for (let i = 0; i < legacy.length; i += 100) {
    const chunk = legacy.slice(i, i + 100);
    jobs.push((async () => {
      const { data } = await sb.storage.from('media').createSignedUrls(chunk, 3600);
      (Array.isArray(data) ? data : []).forEach(d => {
        if (d.signedUrl) urlCache.set(d.path, { url: d.signedUrl, exp: now + 3400e3 });
      });
    })());
  }

  // новое — edge-функция sign-view (гость шлёт публичный ключ, юзер — свой JWT)
  if (r2.length) {
    jobs.push((async () => {
      const token = (await sb.auth.getSession()).data.session?.access_token || SUPABASE_KEY;
      for (let i = 0; i < r2.length; i += 240) {
        const chunk = r2.slice(i, i + 240);
        try {
          const resp = await fetch(R2_SIGN_VIEW, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token },
            body: JSON.stringify({ paths: chunk }),
          });
          if (!resp.ok) throw new Error('sign-view HTTP ' + resp.status);
          const { urls, exp } = await resp.json();
          const cacheExp = exp ? Math.max(now, exp * 1000 - 60e3) : now + 240e3;
          Object.entries(urls || {}).forEach(([p, u]) => urlCache.set(p, { url: u, exp: cacheExp }));
        } catch (e) {
          // Глотаем, как и легаси-ветка (thumbEl вернёт null -> карточка без превью),
          // но с предупреждением: иначе сбой r2-sign невидим.
          console.warn('r2 sign-view failed:', e);
        }
      }
    })());
  }

  await Promise.all(jobs);
  const out = {};
  for (const p of paths) if (p && urlCache.get(p)) out[p] = urlCache.get(p).url;
  return out;
}

/** Принудительная переподпись одного пути: сбросить кэш и получить свежую
 *  ссылку. Нужна плееру истории — у него один <audio> на много дорожек, и
 *  вешать attachMediaRefresh на каждую смену src нельзя (обработчики копятся). */
export async function resignUrl(path) {
  if (!path) return null;
  urlCache.delete(path);
  const map = await signUrls([path]);
  return map[path] || null;
}

// Подписи R2 живут 5–15 минут, поэтому у долгоживущих <video>/<audio> ссылка может
// протухнуть к моменту перемотки или позднего play. Ловим `error`, переподписываем
// и возвращаем позицию. Троттлинг 30с — защита от петли, если источник реально мёртв.
export function attachMediaRefresh(mediaEl, path) {
  if (!isR2(path)) return;   // легаси-ссылки живут час, им это не нужно
  let last = 0;
  mediaEl.addEventListener('error', async () => {
    const t = Date.now();
    if (t - last < 30000) return;
    last = t;
    urlCache.delete(path);
    const map = await signUrls([path]);
    if (!map[path]) return;
    const pos = mediaEl.currentTime || 0;
    mediaEl.src = map[path];
    try { mediaEl.load(); } catch (_) { /* no-op */ }
    if (pos) mediaEl.addEventListener('loadedmetadata', function once() {
      try { mediaEl.currentTime = pos; } catch (_) { /* no-op */ }
      mediaEl.removeEventListener('loadedmetadata', once);
    }, { once: true });
  });
}

/* ---------------- toast ---------------- */
let toastTimer = null;
export function toast(msg) {
  const old = $('.toast'); if (old) old.remove();
  const t = el('div', { class: 'toast', role: 'status', text: msg });
  document.body.appendChild(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3200);
}

/* ---------------- модалки ---------------- */
export function modal(build, opts = {}) {
  const box = el('div', { class: 'modal' + (opts.wide ? ' wide' : '') });
  const bg = el('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) close(); } }, box);
  const previous = document.activeElement;
  const focusable = () => [...box.querySelectorAll('button,a[href],input,select,textarea,iframe,[tabindex]')]
    .filter(n => n.tabIndex >= 0 && !n.disabled && n.getClientRects().length);
  function close() {
    if (!bg.isConnected || opts.canClose?.() === false) return;
    opts.onClose?.();
    bg.remove();
    document.removeEventListener('keydown', onKey);
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }
  function onKey(e) {
    if (e.defaultPrevented || document.querySelector('dialog[open]') ||
        [...document.querySelectorAll('.modal-bg')].at(-1) !== bg) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key !== 'Tab') return;
    const nodes = focusable();
    if (!nodes.length) { e.preventDefault(); box.focus(); return; }
    if (e.shiftKey && [box, nodes[0]].includes(document.activeElement)) {
      e.preventDefault();
      nodes.at(-1).focus();
    } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
      e.preventDefault();
      nodes[0].focus();
    }
  }
  build(box, close);
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const heading = box.querySelector('h1,h2,h3');
  if (heading) box.setAttribute('aria-label', heading.textContent);
  box.tabIndex = -1;
  document.addEventListener('keydown', onKey);
  document.body.appendChild(bg);
  box.focus({ preventScroll: true });
  return close;
}

/**
 * Вход: Google и Telegram. Telegram-виджет рисует Telegram своей кнопкой в
 * iframe — появляется только когда задан @username бота (config.TELEGRAM_BOT)
 * и домен привязан в @BotFather; до этого в окне только Google.
 */
export function showLogin(reason) {
  modal((box, close) => {
    box.append(
      el('h2', { text: t('welcome_title') }),
      el('p', { text: reason || t('signin_reason_default') }),
      el('button', {
        class: 'btn btn-primary', style: 'width:100%',
        onclick: async (e) => {
          const google = e.currentTarget;
          google.disabled = true;
          try { await signIn(); } catch (err) { toast(t('signin_failed')); google.disabled = false; }
        },
      }, t('continue_google')));

    if (TELEGRAM_BOT) box.appendChild(telegramButton());

    box.append(el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:10px', onclick: close }, t('not_now')));
  });
}

/**
 * Кнопка Telegram — это официальный виджет: <script> подменяет себя на iframe
 * с кнопкой «Log in with Telegram». Redirect-режим (data-auth-url) вместо
 * колбэка: колбэк исполнялся бы через eval, а CSP у нас без 'unsafe-eval'.
 * Telegram уводит на свою страницу и возвращает уже на tg-auth/callback.
 */
export function telegramButton() {
  const host = el('div', { style: 'display:flex;justify-content:center;margin-top:10px;min-height:48px' });
  const back = authReturnUrl();
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://telegram.org/js/telegram-widget.js?22';
  s.setAttribute('data-telegram-login', TELEGRAM_BOT);
  s.setAttribute('data-size', 'large');
  s.setAttribute('data-radius', '12');
  s.setAttribute('data-auth-url', `${TG_CALLBACK}?return=${encodeURIComponent(back)}`);
  host.appendChild(s);
  return host;
}

/**
 * Пожаловаться / заблокировать. Одна точка на все типы объектов, чтобы кнопка
 * выглядела и вела себя одинаково на альбоме, посте, комментарии и в профиле.
 */
export function openReport(subjectType, subjectId, ownerUsername) {
  if (!needAuth(t('signin_reason_default'))) return;
  const REASONS = ['spam', 'abuse', 'nudity', 'violence', 'copyright', 'other'];

  modal((box, close) => {
    const sel = el('select', { class: 'select' },
      ...REASONS.map(r => el('option', { value: r }, t('reason_' + r))));
    const note = el('textarea', { class: 'textarea', maxlength: '1000', placeholder: t('report_note_ph') });
    const send = el('button', { class: 'btn btn-primary', style: 'width:100%;margin-top:8px' }, t('report_send'));

    send.onclick = async () => {
      send.disabled = true;
      const { error } = await sb.rpc('report_submit', {
        p_subject_type: subjectType, p_subject_id: subjectId,
        p_reason: sel.value, p_note: note.value.trim() || null,
      });
      if (error) { toast(error.message || t('report_error')); send.disabled = false; return; }
      close();
      toast(t('report_sent'));
    };

    box.append(
      el('h2', { text: t('report_title') }),
      el('p', { text: t('report_hint') }),
      el('div', { class: 'form-row' }, el('label', { class: 'label', text: t('report_reason') }), sel),
      el('div', { class: 'form-row' }, el('label', { class: 'label', text: t('report_note') }), note),
      send);

    if (ownerUsername) {
      box.append(el('div', { style: 'border-top:1px solid var(--line);margin-top:18px;padding-top:16px' },
        el('div', { class: 'muted', style: 'font-size:14px;margin-bottom:10px', text: t('block_hint') }),
        el('button', {
          class: 'btn btn-ghost', style: 'width:100%',
          onclick: async () => {
            if (!confirm(t('block_confirm', { name: ownerUsername }))) return;
            const { error } = await sb.rpc('block_user', { p_username: ownerUsername });
            if (error) { toast(error.message); return; }
            close();
            toast(t('blocked_done'));
            location.href = '/social/';
          },
        }, t('block_user'))));
    }
    box.append(el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:10px', onclick: close }, t('cancel')));
  });
}

/** Кнопка «…» с жалобой — ставится рядом с контентом чужого автора. */
export function moreButton(subjectType, subjectId, ownerUsername) {
  return el('button', {
    class: 'btn-icon', 'aria-label': t('report_title'), title: t('report_title'),
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); openReport(subjectType, subjectId, ownerUsername); },
  }, icon('dots', 20));
}

/** Возвращает true, если пользователь авторизован; иначе открывает модалку. */
export function needAuth(reason) {
  if (isAuthed()) return true;
  showLogin(reason);
  return false;
}

/* ---------------- шапка ---------------- */
// Keep the same navigation across the site. Avoid a second create action
// while editing, choosing an album or managing a private event.
export async function mountHeader(active, opts = {}) {
  await Promise.all([ready(), initI18n()]);
  const host = $('#shell');
  if (!host) return;
  const me = isGuest() ? null : currentProfile();
  const focused = opts.focused;
  const lang = currentLang();
  const language = el('div', { class:'ink-language', id:'language' },
    icon('globe',18), el('span', { 'aria-hidden':'true', id:'language-code' }, lang.split('-')[0].toUpperCase()), langPicker());
  const profile = me && '/profile.html?u=' + encodeURIComponent(me.username);
  const guides = (lang === 'en' ? '' : '/' + lang) + '/guides/';
  const workspace = active === 'editor' ? '/start.html?overview=1' : '/start.html';
  const offerCreate = !focused && !['workspace', 'editor', 'events', 'join'].includes(active);
  const group = ['home','album'].includes(active) ? 'community' : active;
  const links = [
    ['qr', '/qr/', 'nav_qr_events', 'qr'],
    ['community', '/social/', 'feed_short', 'grid'],
    ['posts', '/posts.html', 'nav_posts', 'posts'],
    ['guides', guides, 'foot_guides', 'book'],
  ];
  const item = ([k, href, label, glyph], showIcon = false) => el('a', {
    href:publicPath(href), 'aria-current': location.pathname === publicPath(href) ? 'page' : null,
    class:[group === k && 'is-current', k === 'community' && 'ink-feed',
      k === 'qr' && 'ink-qr', k === 'posts' && 'ink-posts', k === 'create' && 'ink-mobile-create'].filter(Boolean).join(' '),
  }, (showIcon || k === 'community' || k === 'qr') && icon(glyph,18), t(label));
  const wide = el('nav', {class:'ink-links', 'aria-label':t('path_menu')}, links.map(link=>item(link)));
  const menu = el('details', {class:'ink-menu'});
  const toggle = el('summary', { 'aria-label':t('path_menu') }, icon('menu',23), icon('x',23));
  const panel = el('nav', {class:'ink-panel','aria-label':t('path_menu')},
    links.filter(([k])=>k !== 'community').map(link=>item(link,true)),
    el('hr'),
    offerCreate && item(['create','/editor.html','create_new_album','plus'],true),
    me && item(['friends','/friends.html','nav_friends','users'],true),
    me && item(['stats','/stats.html','st_title','chart'],true),
    me && item(['workspace',workspace,'my_albums','book'],true),
    me && item(['events','/event.html','et_slow_cta','qr'],true));
  menu.append(toggle, panel);
  function dismiss(e) {
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  }
  document.addEventListener('click', dismiss);
  document.addEventListener('focusin', dismiss);
  menu.addEventListener('keydown', e=>{
    if (e.key === 'Escape') { menu.open = false; toggle.focus(); }
  });
  panel.addEventListener('click', () => { menu.open = false; });
  addEventListener('pageshow', () => { menu.open = false; });
  const actions = el('div', {class:'ink-tools'});
  actions.append(language);
  const create = offerCreate && el('a', {class:'ink-create', href:'/editor.html'},
    icon('plus',17), t('create_new_album'));
  if (me) {
    if (!focused && !opts.quiet) {
      const bell = el('span', {class:'ink-bell'});
      actions.append(bell);
      import('./notifications.js?v=ink261223f').then(({notifButton})=>{
        if (bell.isConnected) bell.append(notifButton());
      }).catch(()=>bell.remove());
    }
    if (create) actions.append(create);
    if (!focused && active !== 'workspace') {
      actions.append(el('a', {class:'ink-work', href:workspace}, t('my_albums')));
    }
    actions.append(el('a', {class:'ink-avatar', href:profile, 'aria-label':t('nav_profile'), title:t('nav_profile')},
      avatarImg(opts.quiet ? null : me.avatar_url, me.display_name || me.username, 37)));
  } else if (!focused) {
    if (create) actions.append(create);
    const signing = ['workspace','editor'].includes(active);
    actions.append(el('a', {class:'ink-login', id:'account', href:signing ? '#signin' : active === 'personal' ? '/editor.html' : workspace,
      onclick:signing ? e=>{
        const sign = document.getElementById('signin');
        if (!sign) return;
        e.preventDefault();
        sign.scrollIntoView({block:'center'});
        sign.querySelector('button')?.focus({preventScroll:true});
      } : null,
    }, t('sign_in')));
  } else if (active === 'join' && !isGuest()) {
    // Let the invitation flow build its own protected auth return URL.
    actions.append(el('button', {class:'ink-login',type:'button',onclick:()=>showLogin(t('join_signin_reason'))}, t('sign_in')));
  }
  const brand = el('a',{class:'ink-brand',href:publicPath('/'), 'aria-label':'albums.ink'},
    el('img',{src:'/icon.svg',alt:'',width:33,height:33}), el('span',{},'albums.ink'));
  const row = el('div',{class:'ink-row'}, !focused && menu, brand, !focused && wide, actions);
  clear(host).append(el('header',{class:'ink-head'+(opts.compact || focused ? ' compact-header' : '')},row));
  if (host.parentElement.classList.contains('wrap')) document.body.prepend(host);
  host.classList.add('ink-shell');
  return me;
}

export async function mountShell(active, opts = {}) {
  const me = await mountHeader(active,opts);
  if (takeAuthError()) toast(t('auth_error'));
  if (!opts.compact && !opts.focused) mountMobileNav(active,me,opts.onCreatePost);
  if (opts.footer !== false) mountFooter();
}

// Подвал: правовые страницы и контакты. Реквизиты продавца (имя и ИНН) отсюда
// убраны 2026-07-22 — их требовал Prodamus, а он отказал.
function mountFooter() {
  document.querySelector('.site-foot')?.remove();
  document.body.appendChild(el('footer', {
    class: 'site-foot',
    style: 'text-align:center;padding:28px 16px 56px;color:var(--muted);font-size:12.5px;line-height:1.7',
  },
    // flex с переносом: el() кладёт ссылки без пробельных узлов, и nowrap-цепочка
    // иначе слипается в одну строку шире телефона — страницу распирало вбок.
    el('div', { style: 'margin-bottom:8px;display:flex;flex-wrap:wrap;justify-content:center;column-gap:16px;row-gap:2px' },
      // Ссылка на блог (BLOG_URL, ключ foot_blog) вернётся, когда появится
      // /blog/ — старый поддомен blog.albums.ink не существует в DNS.
      // Обе витрины доступны с каждой страницы.
      ['/qr/|foot_events', '/personal/|path_free', '/social/|path_feed', (currentLang() === 'en' ? '' : '/' + currentLang()) + '/guides/|foot_guides', `/pricing.html|foot_pricing`,
        '/terms.html|foot_terms', '/privacy.html|foot_privacy', '/refunds.html|foot_refunds']
        .map(s => s.split('|'))
        .map(([href, key]) => el('a', {
          href:publicPath(href), style: 'color:var(--muted);text-decoration:underline;white-space:nowrap',
        }, t(key)))),
    el('div', {}, t('foot_support') + ': ',
      el('a', { href: 'mailto:support@albums.ink', style: 'color:var(--muted);text-decoration:underline' }, 'support@albums.ink')),
    el('div', {}, t('foot_partnership') + ': ',
      el('a', { href: 'mailto:partners@albums.ink', style: 'color:var(--muted);text-decoration:underline' }, 'partners@albums.ink')),
  ));
}

/**
 * Нижняя панель на телефоне. Раньше «Посты» и «Друзья» были в шапке с классом
 * hide-sm и на узком экране просто исчезали — попасть в ленту постов с телефона
 * было невозможно вообще.
 */
function mountMobileNav(active, me, onCreatePost) {
  document.querySelector('.mobnav')?.remove();
  const item = (key, href, iconName, label) => el('a', {
    class: 'mobnav-item' + (active === key ? ' on' : ''), href, 'aria-current': active === key ? 'page' : null,
  }, icon(iconName, 22, { sw: active === key ? 2.2 : 1.8 }), el('span', { text: label }));

  document.body.appendChild(el('nav', { class: 'mobnav', 'aria-label':t('path_feed') },
    item('home', '/social/', 'home', t('feed_short')),
    item('posts', '/posts.html', 'posts', t('nav_posts')),
    // Скринридеру нужна полная формулировка: у кнопки только «+», и короткое
    // «Альбом» из шапки здесь не объясняло бы, что она делает.
    el(onCreatePost ? 'button' : 'a', {
      class:'mobnav-item mobnav-add',
      'aria-label':t(onCreatePost ? 'new_post' : 'new_album_title'),
      ...(onCreatePost ? { type:'button', onclick:onCreatePost } : { href:'/editor.html' }),
    }, icon('plus',24,{sw:2.6, stroke:'#fff'})),
    me && item('friends','/friends.html','users',t('nav_friends')),
    me ? item('profile', '/profile.html?u=' + encodeURIComponent(me.username), 'user',t('nav_profile'))
      : item('personal','/personal/','mic',t('personal_name')),
  ));
  document.body.classList.add('has-mobnav');
}

/** Переключатель языка. Выбор запоминается и применяется перезагрузкой страницы. */
export function langPicker() {
  const sel = el('select', {
    class: 'lang-select', title: t('language'), 'aria-label': t('language'),
    onchange: (e) => setLang(e.currentTarget.value),
  });
  for (const [code, label] of Object.entries(LANGS)) {
    sel.appendChild(el('option', { value: code, selected: code === currentLang() ? 'selected' : null }, label));
  }
  return sel;
}

/**
 * Превью медиа для карточек. Если постера нет и подставлен сам ролик, показываем
 * <video> с меткой #t=0.1 — браузер отрисует кадр без воспроизведения. Раньше путь
 * к .mp4 попадал в <img>, и на месте превью была битая картинка.
 */
export function thumbEl(path, url, kind, alt = '') {
  if (!url) return null;
  const isVideoFile = kind === 'video' && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(String(path || ''));
  if (!isVideoFile) return el('img', { src: url, alt, loading: 'lazy' });
  const v = el('video', {
    src: url + '#t=0.1', preload: 'metadata', muted: 'muted',
    playsinline: 'playsinline', tabindex: '-1', 'aria-label': alt,
  });
  v.controls = false;
  return v;
}

// Ниже этого размера плашку уже физически не разобрать, там остаётся только
// кольцо. Порог низкий намеренно: подпись нужна везде, где её видно, — мелкая
// не страшна.
const PRO_TAG_MIN = 28;

export function avatarImg(url, name, size = 44, pro = false) {
  // Без ссылки — заглушка с инициалом: <img> без src местами рисуется как битая
  // картинка, а аватар и правда не всегда есть (гости, старые записи, search_all).
  let node;
  if (!url) {
    node = el('span', {
      class: 'avatar avatar-ph', 'aria-label': name || 'avatar',
      style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px`,
      text: ([...String(name || '').trim()][0] || '').toUpperCase(),
    });
  } else {
    node = el('img', {
      class: 'avatar', alt: name || 'avatar',
      style: `width:${size}px;height:${size}px`,
      referrerpolicy: 'no-referrer',
    });
    node.src = url;
  }
  if (!pro) return node;

  // Обёртка только у Pro: у остальных аватар остаётся тем же узлом, что и был,
  // и вёрстка полутора десятков мест не меняется.
  const wrap = el('span', { class: 'ava-pro', style: `width:${size}px;height:${size}px` }, node);
  if (size >= PRO_TAG_MIN) {
    wrap.appendChild(el('span', {
      class: 'pro-tag',
      style: `font-size:${Math.max(9, Math.min(12, Math.round(size * 0.135)))}px`,
      text: 'PRO',                       // название тарифа, не переводится
    }));
  }
  return wrap;
}

/**
 * У кого из перечисленных логинов тариф Pro.
 *
 * Тариф лежит открыто в profiles (политика чтения — using(true)) и уже отдаётся
 * в get_profile, поэтому спрашиваем таблицу напрямую и не переписываем ради
 * золотого кольца полтора десятка ядровых выдач. Ответы кэшируем на страницу:
 * в ленте один и тот же автор встречается по нескольку раз.
 */
const proCache = new Map();
export async function proSet(usernames) {
  const all = [...new Set((usernames || []).filter(Boolean))];
  const need = all.filter(u => !proCache.has(u));
  if (need.length) {
    // Промах кэша помечаем заранее: иначе профиль без строки (удалённый,
    // технический) спрашивался бы заново на каждую перерисовку.
    need.forEach(u => proCache.set(u, false));
    const { data } = await sb.from('profiles').select('username,plan').in('username', need);
    (data || []).forEach(r => proCache.set(r.username, r.plan === 'pro'));
  }
  return new Set(all.filter(u => proCache.get(u)));
}

/**
 * Пометка о доступе на обложке. Общий альбом события — отдельный вид приватности:
 * его видит каждый, кто вошёл по ссылке-приглашению, поэтому подпись «Только мне»
 * на нём была бы неправдой. Публичное событие тоже помечаем — по карточке должно
 * быть видно, что это общий альбом, а не обычный.
 */
function albumBadge(a) {
  if (a.is_event) {
    const invitedOnly = a.visibility === 'private';
    return el('div', { class: 'badge badge-lock' },
      icon(invitedOnly ? 'lock' : 'users', 12, { sw: 2 }),
      invitedOnly ? t('badge_invited') : t('ev_title'));
  }
  if (!a.visibility || a.visibility === 'public') return null;
  return el('div', { class: 'badge badge-lock' },
    icon(a.visibility === 'friends' ? 'users' : 'lock', 12, { sw: 2 }),
    a.visibility === 'friends' ? t('friends') : t('private'));
}

/* ---------------- карточка альбома ---------------- */
export function albumCard(a, urls = {}, opts = {}) {
  const href = `/album.html?id=${a.id}`;
  // A missing or expired banner must not hide a valid first picture.
  const coverPath = [a.cover_path || a.cover, a.thumb1_path || a.thumb1, a.thumb2_path || a.thumb2]
    .find(path => path && urls[path]);
  const cover = urls[coverPath];
  const t1 = urls[a.thumb1_path || a.thumb1] || null;
  const t2 = urls[a.thumb2_path || a.thumb2] || null;

  const cell = (path, src, kind) => {
    const c = el('div', {});
    const node = thumbEl(path, src, kind);
    if (node) c.appendChild(node);
    if (kind === 'video') c.appendChild(el('div', { class: 'play-dot' }, el('i', {}, playTriangle(13))));
    return c;
  };

  const coverKind = coverPath === (a.thumb1_path || a.thumb1) ? (a.thumb1_kind || a.thumb1_type)
    : coverPath === (a.thumb2_path || a.thumb2) ? (a.thumb2_kind || a.thumb2_type) : null;
  const big = el('div', { class: 'big' });
  const coverNode = thumbEl(coverPath, cover, coverKind, a.title || '');
  if (coverNode) big.appendChild(coverNode);
  else big.append(el('span', { class:'cover-missing', 'aria-hidden':'true' }, icon('book',42)));

  const extras = opts.single ? [] : [
    [a.thumb1_path || a.thumb1, t1, a.thumb1_kind || a.thumb1_type],
    [a.thumb2_path || a.thumb2, t2, a.thumb2_kind || a.thumb2_type],
  ].filter(([path, src],i,all) => src && src !== cover && all.findIndex(row => row[0] === path) === i);
  const link = el('a', { class: 'card-cover', href, 'aria-label': a.title || t('watch_album') },
    el('div', { class: 'mosaic tiles-' + (1 + extras.length) }, big,
      extras.map(row => cell(...row))),
    el('div', { class: 'badge' },
      (a.videos_count > 0 ? playTriangle(11) : null), composition(a)),
    albumBadge(a),
  );

  const meta = el('div', { class: 'card-meta' });
  if (!opts.hideAuthor && a.author_username) {
    meta.appendChild(el('a', { href: `/profile.html?u=${encodeURIComponent(a.author_username)}`, 'aria-label': a.author_name || a.author_username, style: 'flex-shrink:0' },
      avatarImg(a.author_avatar, a.author_name, 44, !!opts.pro?.has(a.author_username))));
  }
  const info = el('div', { style: 'min-width:0' },
    el('a', { class: 'card-title', href, text: a.title || t('watch_album') }));
  if (opts.feed && a.description?.trim()) {
    info.append(el('p', { class:'card-description', text:a.description.trim() }));
  }
  if (!opts.hideAuthor && a.author_username) {
    info.appendChild(el('a', {
      class: 'card-sub', href: `/profile.html?u=${encodeURIComponent(a.author_username)}`,
      text: a.author_name || a.author_username,
    }));
  }
  info.appendChild(el('div', {
    class: 'card-stat',
    text: [a.views_count && t('n_views', { count: a.views_count }), a.published_at && fmtTimeAgo(a.published_at)].filter(Boolean).join(' · '),
  }));
  meta.appendChild(info);

  // data-album-id — метка для учёта показов (js/stats.js наблюдает за карточками).
  return el('div', { 'data-album-id': a.id }, link, meta);
}

export function skeletonGrid(n = 8) {
  const g = el('div', { class: 'grid' });
  for (let i = 0; i < n; i++) {
    g.appendChild(el('div', {},
      el('div', { class: 'skel', style: 'aspect-ratio:3/2' }),
      el('div', { class: 'skel', style: 'height:18px;margin-top:14px;width:70%;border-radius:6px' }),
      el('div', { class: 'skel', style: 'height:14px;margin-top:8px;width:45%;border-radius:6px' })));
  }
  return g;
}

export function emptyState(title, text, action) {
  const box = el('div', { class: 'empty' }, el('h3', { text: title }), el('div', { text: text || '' }));
  if (action) box.appendChild(el('div', { style: 'margin-top:20px' }, action));
  return box;
}

export { signOut };

/**
 * 060: пометка «отклонено модератором» у кадра альбома события. Кадр остаётся
 * в альбоме; подсказка — по наведению (title + CSS) и по тапу на телефоне.
 */
export function rejectedBadge() {
  return el('button', {
    type: 'button', class: 'rej-badge', title: t('media_rejected_hint'),
    'aria-label': t('media_rejected_hint'),
    onclick: (e) => {
      e.stopPropagation(); e.preventDefault();
      modal((box, close) => box.append(
        el('p', { style: 'margin:0 0 16px;font-size:15.5px;line-height:1.55', text: t('media_rejected_hint') }),
        el('button', { class: 'btn btn-primary', onclick: close }, 'OK')));
    },
  }, '⚠ ' + t('media_rejected'));
}
