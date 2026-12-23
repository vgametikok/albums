// Layout coordinates match the two 1080p compositions. Playback is local.
export const END = 3;
export const FORMATS = ['wide-fit', 'wide-fill', 'tall-fit', 'tall-fill'];
export const LOCALES = ['ru', 'en', 'es', 'fr', 'de', 'it', 'pt-BR', 'vi', 'id', 'zh-CN', 'ja', 'ko'];
export const COLORS = {
  white: {
    paper: '#ffffff',
    ink: '#152720',
    muted: '#55635d',
    line: '#e3e9e5',
    past: '#20594c',
    active: '#e84d2d',
    wash: '#f8f7ee',
  },
  black: {
    paper: '#111413',
    ink: '#fff9ea',
    muted: '#d1d5d1',
    line: '#444846',
    past: '#e3dec9',
    active: '#ff8d67',
    wash: '#141914',
  },
  sea: {
    paper: '#f0f6f5',
    ink: '#0a384a',
    muted: '#3c5d64',
    line: '#c7dcdc',
    past: '#1a5e74',
    active: '#e14a29',
    wash: '#f1f8f5',
  },
  apricot: {
    paper: '#fff3e2',
    ink: '#4a281c',
    muted: '#77523c',
    line: '#ead7bf',
    past: '#9f4530',
    active: '#df3f1e',
    wash: '#fff2df',
  },
  fern: {
    paper: '#edf0e5',
    ink: '#15392b',
    muted: '#536254',
    line: '#ced8c7',
    past: '#28553f',
    active: '#d44324',
    wash: '#f0f3ea',
  },
};
export function geometry(format) {
  if (!FORMATS.includes(format)) throw new Error('Unknown story format');
  const tall = format.startsWith('tall'),
    fill = format.endsWith('fill');
  const base = { format, tall, fill, w: tall ? 1080 : 1920, h: tall ? 1920 : 1080, slots: tall ? 4 : 8 };
  switch (format) {
    case 'wide-fit':
      return {
        ...base,
        hero: [38, 32, 1844, 670, 38],
        cy: 748,
        thumb: 178,
        gap: 31,
        titleY: 909,
        titleSize: 95,
        titleMax: 1310,
        lineY: 1007,
        lineX: 108,
        clock: 37,
      };
    case 'wide-fill':
      return {
        ...base,
        hero: [0, 0, 1920, 810, 0],
        cy: 797,
        thumb: 170,
        gap: 29,
        titleY: 938,
        titleSize: 83,
        titleMax: 1640,
        lineY: 1018,
        lineX: 218,
        clock: 33,
      };
    case 'tall-fit':
      return {
        ...base,
        hero: [30, 32, 1020, 1220, 43],
        cy: 1292,
        thumb: 211,
        gap: 30,
        titleY: 1528,
        titleSize: 104,
        titleMax: 922,
        lineY: 1681,
        lineX: 86,
        clock: 36,
      };
    case 'tall-fill':
      return {
        ...base,
        hero: [0, 0, 1080, 1440, 0],
        cy: 1402,
        thumb: 207,
        gap: 32,
        titleY: 1615,
        titleSize: 96,
        titleMax: 945,
        lineY: 1755,
        lineX: 85,
        clock: 35,
      };
  }
}
export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const ease = (x) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
export const clock = (t) =>
  String(Math.floor(Math.max(0, t) / 60)) + ':' + String(Math.floor(Math.max(0, t)) % 60).padStart(2, '0');
export function atTime(times, duration, t) {
  let lo = 0,
    hi = times.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const current = lo;
  const start = times[current],
    end = times[current + 1] ?? duration;
  const enter = Math.min(0.23, (end - start) * 0.24);
  const fade = current === 0 ? 1 : ease((t - start) / enter);
  const before = Math.min(0.36, (end - start) * 0.3, (start - (times[current - 1] ?? 0)) * 0.3);
  const after = Math.min(0.36, (end - start) * 0.3, ((times[current + 2] ?? duration) - end) * 0.3);
  let pos = current;
  if (before > 0 && t < start + before) pos = current - 1 + ease(0.5 + (t - start) / (2 * before));
  if (after > 0 && t > end - after) pos = current + ease(0.5 + (t - end) / (2 * after));
  return { current, start, end, fade, pos };
}
export function graphemes(s, locale = 'en') {
  const chars = s
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, ' ')
    .replace(/[\u202a-\u202e\u2066-\u2069]/gu, '');
  return typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(chars), (x) => x.segment)
    : Array.from(chars);
}
export function fontFor(language, style) {
  const base = {
    ru: ['Caveat', 700, 1],
    vi: ['Patrick Hand', 400, 0.91],
    ja: ['Klee One', 600, 0.82],
    'zh-CN': ['Ma Shan Zheng', 400, 0.91],
    ko: ['Nanum Pen Script', 400, 1.1],
  };
  const editorial = {
    ja: ['Noto Serif JP', 600, 0.77],
    'zh-CN': ['Noto Serif SC', 600, 0.79],
    ko: ['Nanum Myeongjo', 700, 0.8],
  };
  if (style === 'type') return editorial[language] ?? ['Lora', 600, 0.76];
  if (style === 'clean')
    return (
      { 'zh-CN': ['sans-serif', 700, 0.75], ja: ['sans-serif', 700, 0.75], ko: ['sans-serif', 700, 0.77] }[
        language
      ] ?? ['Manrope', 800, 0.76]
    );
  return base[language] ?? ['Caveat', 700, 1];
}
export function fontString(family, weight, size) {
  const f = family === 'sans-serif' ? family : '"' + family + '", sans-serif';
  return weight + ' ' + size.toFixed(2) + 'px ' + f;
}
export function widthOf(ctx, str) {
  const m = ctx.measureText(str);
  return Math.max(m.width, (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || 0));
}
export function titleSpec(ctx, opt, geom = geometry(opt.format)) {
  const [family, weight, ratio] = fontFor(opt.locale, opt.style);
  const max = geom.titleSize * ratio,
    min = max * 0.72,
    maxW = geom.titleMax - 18;
  ctx.save();
  const chars = graphemes(String(opt.title).slice(0, 400), opt.locale);
  const pieces = chars.slice(0, 64);
  ctx.font = fontString(family, weight, min);
  while (pieces.length && widthOf(ctx, pieces.join('')) > maxW) pieces.pop();
  const text = pieces.join(''),
    w = widthOf(ctx, text);
  const size = clamp((0.996 * min * maxW) / Math.max(1, w), min, max);
  ctx.restore();
  return {
    text,
    font: fontString(family, weight, size),
    size,
    family,
    weight,
    clipped: pieces.length !== chars.length || String(opt.title).length > 400,
  };
}
export function asPhoto(img) {
  if (!(img.width > 0 && img.height > 0)) throw new RangeError('Missing image size');
  return { img, x: 0, y: 0, w: img.width, h: img.height, focusX: 0.5, focusY: 0.5 };
}

// Only the authoritative profile can supply a handle. Plain credits are
// independent of it and are never turned into profile links.
export function validCredit(name) {
  return (
    typeof name === 'string' &&
    [...name].length <= 48 &&
    !/[@\uFE6B\uFF20\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(name.normalize('NFKC'))
  );
}
export function credit(author, custom) {
  const name = validCredit(custom) ? custom.trim() : '';
  return name || (author?.username ? '@' + author.username : '');
}
export function designFrom(row, locale) {
  return {
    format: FORMATS.includes(row?.format) ? row.format : 'tall-fit',
    theme: Object.hasOwn(COLORS, row?.theme) ? row.theme : 'sea',
    style: ['hand', 'type', 'clean'].includes(row?.style) ? row.style : 'hand',
    locale: LOCALES.includes(row?.locale) ? row.locale : locale,
    title: row?.title ?? null,
    custom_name: validCredit(row?.custom_name) ? row.custom_name : null,
  };
}
