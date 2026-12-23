// Локализация. Словари лежат по одному файлу на язык и грузятся по требованию,
// поэтому пользователь скачивает только свой.
//
// Множественные числа — через Intl.PluralRules: у русского one/few/many, у
// французского и испанского свои правила, у азиатских языков форм нет вовсе.
// Значение в словаре может быть строкой или объектом вида {one, few, many, other}.
//
// Даты и числа не переводим вручную: Intl.RelativeTimeFormat и NumberFormat
// сами дают «3 дня назад», «3 days ago», «3日前» и 24K / 2.4万.

import EN from './i18n/en.js?v=ink261223f';
import { captureFirstTouch } from './first-touch.js?v=ink261223f'; // сам вызывает capture при загрузке; импорт — чтобы запускалось на всех страницах
void captureFirstTouch;

export const LANGS = {
  en: 'English',
  ru: 'Русский',
  vi: 'Tiếng Việt',
  fr: 'Français',
  es: 'Español',
  de: 'Deutsch',
  'zh-CN': '简体中文',
  ko: '한국어',
  ja: '日本語',
  'pt-BR': 'Português (Brasil)',
  it: 'Italiano',
  id: 'Bahasa Indonesia',
};

// Match only static translations. Application routes, OAuth returns and
// invitation URLs must keep their path and query intact.
const translated = /^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(?:qr|personal|pricing|terms|privacy|refunds|wedding-photo-challenge)\/$/;
const landing = /^\/[a-z]{2}(?:-[A-Z]{2})?\/$/;
const guideArticle = /^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?guides\//;
export function publicPath(href, locale = lang) {
  if (!href.startsWith('/') || !Object.hasOwn(LANGS,locale)) return href;
  const path = href.split(/[?#]/,1)[0];
  const tail = href.slice(path.length);
  if (!/^\/(?:qr\/|personal\/|wedding-photo-challenge\/|guides\/|(?:pricing|terms|privacy|refunds)(?:\.html)?)?$/.test(path)) return href;
  const clean = path.replace(/\.html$/, '');
  if (locale === 'en') return clean + tail;
  return '/' + locale + clean + (clean.endsWith('/') ? '' : '/') + tail;
}
export function localizeLinks(root = document) {
  for (const a of root.querySelectorAll('a[href^="/"]:not([hreflang])')) {
    const href = a.getAttribute('href');
    const dest = publicPath(href);
    if (dest !== href) a.setAttribute('href',dest);
  }
}
const STORAGE_KEY = 'albums.lang';
const COOKIE_KEY = 'albums_lang';
let lang = 'en';
let dict = EN;
let pr = new Intl.PluralRules('en');

function persistLang(l) {
  try { localStorage.setItem(STORAGE_KEY, l); } catch (_) { /* private mode */ }
  try {
    document.cookie = `${COOKIE_KEY}=${encodeURIComponent(l)}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
  } catch (_) { /* без document */ }
}

function langFromCookie() {
  try {
    const m = document.cookie.match(/(?:^|; )albums_lang=([^;]*)/);
    const v = m && decodeURIComponent(m[1]);
    return v && Object.hasOwn(LANGS, v) ? v : null;
  } catch (_) { return null; }
}

/** Выбор пользователя, иначе язык браузера, иначе английский. */
export function detectLang() { return detect(); }
function detect() {
  // A localized URL is an explicit choice. English entry points retain
  // auto-detection for existing bookmarks and incoming campaigns.
  if (guideArticle.test(location.pathname) || document.documentElement.hasAttribute("data-localized")) {
    const guide = document.documentElement.lang;
    if (Object.hasOwn(LANGS, guide)) { persistLang(guide); return guide; }
  }
  // ?lang=de в ссылке (CTA гайдов и старые URL до 301 воркера) — выбор и запоминаем.
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q && Object.hasOwn(LANGS, q)) { persistLang(q); return q; }
  } catch (_) { /* без location — дальше по порядку */ }
  // Cookie ставит Worker при 301 /?lang=xx и /social/?lang=xx на чистый URL.
  const cookie = langFromCookie();
  if (cookie) { persistLang(cookie); return cookie; }
  let saved;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* storage disabled */ }
  if (saved && Object.hasOwn(LANGS, saved)) return saved;
  // Страница на конкретном языке (/de/guides/…): шапка и подвал на нём же.
  // Запоминаем, только если выбора ещё не было — иначе не перебиваем язык из переключателя.
  const page = document.documentElement.getAttribute('data-lang');
  if (page && Object.hasOwn(LANGS, page)) { persistLang(page); return page; }
  for (const raw of (navigator.languages || [navigator.language || 'en'])) {
    const l = String(raw);
    if (Object.hasOwn(LANGS, l)) return l;
    const base = l.split('-')[0].toLowerCase();
    if (base === 'zh') return 'zh-CN';
    const hit = Object.keys(LANGS).find(k => k.split('-')[0] === base);
    if (hit) return hit;
  }
  return 'en';
}

let _init = null;
export function initI18n() { return (_init ||= doInit()); }

async function doInit() {
  lang = detect();
  if (lang !== 'en') {
    try {
      const mod = await import(`./i18n/${lang}.js?v=ink261223f`);
      dict = { ...EN, ...(mod.default || {}) };   // недостающие ключи падают в английский
    } catch (_) {
      lang = 'en'; dict = EN;
    }
  }
  pr = new Intl.PluralRules(lang);
  document.documentElement.lang = lang;
  localizeLinks();
  return lang;
}

export function currentLang() { return lang; }

export function setLang(l) {
  if (!Object.hasOwn(LANGS, l) || l === lang) return;
  persistLang(l);
  const alt = document.querySelector('link[rel="alternate"][hreflang="' + l + '"]');
  if (alt || guideArticle.test(location.pathname)) {
    const dst = new URL(alt ? new URL(alt.href).pathname : publicPath('/guides/',l),location.origin);
    if (dst.origin === location.origin && (guideArticle.test(dst.pathname) || translated.test(dst.pathname) ||
        landing.test(dst.pathname) || /^\/(?:pricing|terms|privacy|refunds)?$/.test(dst.pathname))) {
      if (['#demo','#buy','#how','#faq','#free','#pro','#voice','#tier-small','#tier-medium','#tier-large'].includes(location.hash)) dst.hash = location.hash;
      location.assign(dst.href);
      return;
    }
  }
  const url = new URL(location.href);
  url.searchParams.set('lang', l);
  location.replace(url.href);
}

/**
 * t('key') · t('key', {name}) · t('n_photos', {count: 3})
 * Подстановки вида {name}. Для count выбирается форма по правилам языка.
 */
export function t(key, params) {
  let v = dict[key];
  if (v === undefined) v = EN[key];
  if (v === undefined) return key;

  if (typeof v === 'object') {
    const cat = params && typeof params.count === 'number' ? pr.select(params.count) : 'other';
    v = v[cat] ?? v.other ?? v.one ?? key;
  }
  if (!params) return v;
  return String(v).replace(/\{(\w+)\}/g, (m, k) => {
    if (params[k] === undefined) return m;
    // форму слова выбираем по точному числу, а показываем компактно: 24K, 2.4万
    if (k === 'count' && typeof params[k] === 'number') return fmtNumber(params[k]);
    return params[k];
  });
}

/* ---------------- форматирование ---------------- */

export function fmtNumber(n) {
  try {
    return new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(Number(n) || 0);
  } catch (_) {
    return String(Number(n) || 0);
  }
}

const UNITS = [
  ['year', 31536000], ['month', 2592000], ['week', 604800],
  ['day', 86400], ['hour', 3600], ['minute', 60],
];

export function fmtTimeAgo(iso) {
  if (!iso) return t('draft');
  const sec = (Date.now() - new Date(iso).getTime()) / 1000;
  try {
    const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
    for (const [unit, size] of UNITS) {
      if (Math.abs(sec) >= size) return rtf.format(-Math.round(sec / size), unit);
    }
    return rtf.format(0, 'second');
  } catch (_) {
    return new Date(iso).toLocaleDateString(lang);
  }
}

export function fmtMonthYear(iso) {
  if (!iso) return t('draft');
  try {
    return new Date(iso).toLocaleDateString(lang, { month: 'long', year: 'numeric' });
  } catch (_) {
    return new Date(iso).getFullYear();
  }
}

/** «8 фото · 1 видео · 2 аудио» — с правильными формами в каждом языке. */
export function composition(a) {
  const parts = [];
  if (a.photos_count) parts.push(t('n_photos', { count: a.photos_count }));
  if (a.videos_count) parts.push(t('n_videos', { count: a.videos_count }));
  if (a.audio_count) parts.push(t('n_audio', { count: a.audio_count }));
  return parts.join(' · ') || t('empty_album');
}

/** Категории хранятся в базе по-английски, переводим только показ. */
export function catLabel(c) {
  return c ? t('cat_' + c) : t('all');
}
