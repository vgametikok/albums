// Загрузка медиа: декод (включая HEIC) → WebP на клиенте → приватный бакет → строка в media.
//
// Политика (решено 2026-07-19):
//   фото  — длинная сторона ≤2048px, WebP q0.80 (JPEG-фолбэк), превью 640px;
//           апскейла нет — меньшее остаётся меньшим; оригинал не хранится (HD — на платном тарифе);
//           EXIF стирается при перекодировании, включая GPS — геометки не утекают;
//   HEIC  — конвертируется в браузере через WASM (libheif), статус «в обработке»;
//   GIF   — заливается как есть (анимация сохраняется), превью — первый кадр;
//   видео — пока как есть + постер; перекодирование в MP4 через WebCodecs — следующий шаг.
import { sb, currentUser } from './sb.js?v=ink261223e';
import { LIMITS, SUPABASE_URL, SUPABASE_KEY } from './config.js?v=ink261223e';
import { canTranscode, needsTranscode, transcodeToMp4, posterFromVideo } from './transcode.js?v=ink261223e';
import { readCaptureDate } from './exif.js?v=ink261223e';
import { t } from './i18n.js?v=ink261223e';

const MAX_EDGE = 2048;
const MAX_EDGE_PRO = 3840;      // 4K по длинной стороне — возможность тарифа Pro
const THUMB_EDGE = 640;
const Q_FULL = 0.80;
const Q_THUMB = 0.75;
// Альбомы событий (QR): гостевые кадры — главное, что покупают, поэтому не
// пережимаем: только вписываем в 4K (меньшие не увеличиваем) и кодируем почти
// без потерь. Оригинал как есть не кладём: в нём EXIF с GPS гостя.
const MAX_EDGE_EVENT = 3840;
const Q_EVENT = 0.92;

const EXT = {
  'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v',
  'audio/webm': 'weba', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav',
};

// Бэкенд хранилища медиа: 'r2' (боевой) | 'supabase' (откат — вернуть старый путь записи).
const MEDIA_BACKEND = 'r2';

// Тариф спрашиваем один раз за сессию: он решает размер стороны фото и потолок
// файла. Настоящую проверку всё равно делает сервер при выдаче подписи.
let _plan = null;
async function plan() {
  if (_plan) return _plan;
  const { data } = await sb.rpc('my_settings');
  _plan = data?.plan === 'pro' ? 'pro' : 'free';
  return _plan;
}
const limitFor = (kind, p) => (p === 'pro' ? { photo: 60, video: 500, audio: 50 }[kind] * 1048576 : LIMITS[kind]);
const isR2Path = (p) => typeof p === 'string' && p.startsWith('r2/');
// MIME без параметров (audio/webm;codecs=opus -> audio/webm) и в нижнем регистре.
const cleanType = (m) => (m || '').split(';')[0].trim().toLowerCase();

/* ---------------- R2: подпись и заливка через edge-функцию r2-sign ---------------- */
async function authToken() {
  return (await sb.auth.getSession()).data.session?.access_token || SUPABASE_KEY;
}
async function r2SignUpload(payload, onThrottle) {
  const resp = await fetch(SUPABASE_URL + '/functions/v1/r2-sign/sign-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + await authToken() },
    body: JSON.stringify(payload),
  });
  // The signer allows 30 upload tickets per minute. Back off once for a
  // large batch, rather than failing the remaining files in quick succession.
  if (resp.status === 429 && onThrottle) {
    const owner=currentUser()?.id;
    onThrottle();
    const wait=Number(resp.headers.get('Retry-After')) || 61;
    await new Promise(resolve=>setTimeout(resolve, Math.max(1,Math.min(wait,120))*1000));
    if (!owner || owner!==currentUser()?.id) throw new Error(t('err_signin_first'));
    return r2SignUpload(payload);
  }
  if (!resp.ok) {
    const e = await resp.json().catch(() => ({}));
    throw new Error(t('err_upload') + (e.error ? ` (${e.error})` : ''));
  }
  return resp.json();
}
async function r2Put(url, blob, contentType, progress) {
  // Only the editor needs upload events. Keep the same signed PUT, without
  // credentials or extra headers. An uploaded body still needs a database link.
  if (progress && typeof XMLHttpRequest !== 'undefined') {
    return new Promise(resolve => {
      const xhr = new XMLHttpRequest();
      xhr.upload.onprogress = e => {
        if (e.lengthComputable && e.total) progress(e.loaded / e.total);
      };
      xhr.open('PUT', url);
      xhr.timeout = 20 * 60 * 1000;
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
      xhr.onerror = xhr.onabort = xhr.ontimeout = () => resolve(false);
      xhr.send(blob);
    });
  }
  const r = await fetch(url, { method: 'PUT', body: blob, headers: { 'Content-Type': contentType } });
  return r.ok;
}
// Основная загрузка: подпись -> миниатюра первой (мелкая) -> оригинал -> вернуть пути.
async function r2Write({ kind, body, origType, thumb, thumbType, progress, onThrottle }) {
  const sign = await r2SignUpload({
    kind, contentType: origType, size: body.size,
    thumbType: thumb ? thumbType : undefined, thumbSize: thumb ? thumb.size : undefined,
  }, onThrottle);
  let thumbPath = sign.thumbPath;
  if (thumb && sign.thumbPutUrl) {
    if (!(await r2Put(sign.thumbPutUrl, thumb, thumbType))) thumbPath = null;   // без превью не критично
  } else {
    thumbPath = null;
  }
  if (!(await r2Put(sign.putUrl, body, origType, progress))) throw new Error(t('err_upload'));   // ретрай = новая загрузка
  return { id: sign.mediaId, path: sign.path, thumbPath };
}
// GET-ссылка на собственный объект (для backfill постера R2-видео).
async function r2GetUrl(path) {
  const resp = await fetch(SUPABASE_URL + '/functions/v1/r2-sign/sign-view', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + await authToken() },
    body: JSON.stringify({ paths: [path] }),
  });
  if (!resp.ok) return null;
  const { urls } = await resp.json();
  return (urls && urls[path]) || null;
}

/** Тип файла. HEIC часто приходит с пустым file.type — поэтому смотрим и на расширение. */
export function kindOf(file) {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return 'photo';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  const n = (file.name || '').toLowerCase();
  if (/\.(heic|heif|jpe?g|png|webp|gif|bmp|avif)$/.test(n)) return 'photo';
  if (/\.(mp4|webm|mov|m4v)$/.test(n)) return 'video';
  if (/\.(mp3|m4a|aac|wav|ogg|opus|weba)$/.test(n)) return 'audio';
  return null;
}

export function isHeic(file) {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/heic') || mime.startsWith('image/heif')) return true;
  return /\.(heic|heif)$/i.test(file.name || '');
}

/* ---------------- кодирование ---------------- */

let _webp = null;
async function webpSupported() {
  if (_webp !== null) return _webp;
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const b = await new Promise(r => c.toBlob(r, 'image/webp', 0.8));
  _webp = !!b && b.type === 'image/webp';
  return _webp;
}

// Prefer native decoding. The fallback uses a separate, CSP-compatible
// worker and returns a bitmap directly, avoiding an extra lossy JPEG pass.
async function decode(file, onStage) {
  const options = { imageOrientation: 'from-image' };
  if (!isHeic(file)) return createImageBitmap(file, options);
  onStage?.('converting');
  let timer;
  try {
    try { return await createImageBitmap(file, options); }
    catch { /* common in Chromium and Firefox */ }
    const fallback = import('./vendor/heic-to.js?v=ink261223e')
      .then(({ heicTo }) => heicTo({ blob: file, type: 'bitmap', options }));
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), 45000);
    });
    return await Promise.race([fallback, timeout]);
  } catch {
    throw new Error(t('err_heic'));
  } finally { clearTimeout(timer); }
}

/** Ужимает до maxEdge (никогда не увеличивает) и кодирует в WebP, если браузер умеет. */
async function encodeFrom(bmp, maxEdge, quality) {
  const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';   // качественный ресайз — можно держать q ниже без видимой потери
  ctx.drawImage(bmp, 0, 0, w, h);
  const type = (await webpSupported()) ? 'image/webp' : 'image/jpeg';
  const blob = await new Promise(r => c.toBlob(r, type, quality));
  if (!blob) throw new Error(t('err_image_process'));
  return { blob, width: w, height: h };
}

async function videoMeta(file) {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.preload = 'metadata'; v.muted = true; v.playsInline = true; v.src = url;
    await new Promise((res, rej) => {
      v.onloadeddata = res;
      v.onerror = () => rej(new Error(t('err_video_open')));
      setTimeout(() => rej(new Error(t('err_video_slow'))), 20000);
    });
    const duration = isFinite(v.duration) ? v.duration : null;
    try {
      v.currentTime = Math.min(0.2, (v.duration || 1) / 4);
      await new Promise((res) => { v.onseeked = res; setTimeout(res, 3000); });
    } catch (_) { /* постер снимем с первого кадра */ }
    const w = v.videoWidth || 0, h = v.videoHeight || 0;
    const scale = Math.min(1, THUMB_EDGE / Math.max(w || 1, h || 1));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    const type = (await webpSupported()) ? 'image/webp' : 'image/jpeg';
    const thumb = await new Promise(r => c.toBlob(r, type, Q_THUMB));
    return { thumb, width: w, height: h, duration };
  } finally { URL.revokeObjectURL(url); }
}

// Small previews for queued items. Decoding full camera images concurrently
// on mobile can exhaust the tab before the first PUT completes.
export async function localPreview(file) {
  if (kindOf(file) === 'video') return (await videoMeta(file)).thumb;
  if (kindOf(file) !== 'photo' || file.type === 'image/svg+xml') return null;
  const bmp = await createImageBitmap(file, { resizeWidth: 128, resizeQuality: 'low' });
  try { return (await encodeFrom(bmp, 128, .55)).blob; }
  finally { bmp.close?.(); }
}

async function audioDuration(file) {
  const url = URL.createObjectURL(file);
  try {
    const a = document.createElement('audio');
    a.preload = 'metadata'; a.src = url;
    await new Promise((res, rej) => {
      a.onloadedmetadata = res;
      a.onerror = () => rej(new Error(t('err_audio')));
      setTimeout(res, 8000);
    });
    if (!isFinite(a.duration)) {
      // Chrome: у webm-записи с микрофона duration = Infinity, пока не
      // домотать до конца. Известный трюк: seek в «бесконечность» заставляет
      // браузер досчитать реальную длительность.
      a.currentTime = 1e101;
      await new Promise((res) => {
        a.ondurationchange = () => { if (isFinite(a.duration)) res(); };
        setTimeout(res, 3000);
      });
    }
    return isFinite(a.duration) ? a.duration : null;
  } catch (_) { return null; } finally { URL.revokeObjectURL(url); }
}

/* ---------------- основной путь ---------------- */

/**
 * Загружает один файл и возвращает строку media.
 * onStage('converting'|'processing'|'uploading') — для индикатора «в обработке».
 * opts.event — кадр для альбома события: 4K и качество 0.92 вместо 2K/0.80.
 */
export async function uploadMedia(file, onStage, opts = {}) {
  const user = currentUser();
  if (!user) throw new Error(t('err_signin_first'));
  const kind = kindOf(file);
  if (!kind || !file.size || file.type === 'image/svg+xml') throw new Error(t('err_unsupported', { name: file.name }));
  const myPlan = await plan();
  const cap = limitFor(kind, myPlan);
  if (file.size > cap) {
    throw new Error(t('err_too_large', { name: file.name, mb: Math.round(cap / 1048576) }));
  }

  let body = file, thumb = null, width = null, height = null, duration = null;

  // Дату съёмки читаем из ОРИГИНАЛА до сжатия: при перекодировании в WebP EXIF
  // (и GPS вместе с ним) стирается. Координаты не сохраняем — только момент времени.
  let capturedAt = null, capturedFrom = null;
  try {
    capturedAt = await readCaptureDate(file);
    if (capturedAt) capturedFrom = 'exif';
  } catch (_) { /* без даты — не критично */ }

  if (kind === 'photo') {
    const animated = (file.type || '').toLowerCase() === 'image/gif';
    const bmp = await decode(file, onStage);
    onStage && onStage('processing');
    try {
      thumb = (await encodeFrom(bmp, THUMB_EDGE, Q_THUMB)).blob;
      opts.onPreview?.(thumb);
      if (animated) {
        body = file; width = bmp.width; height = bmp.height;   // анимацию не трогаем
      } else {
        const full = opts.event
          ? await encodeFrom(bmp, MAX_EDGE_EVENT, Q_EVENT)
          : await encodeFrom(bmp, myPlan === 'pro' ? MAX_EDGE_PRO : MAX_EDGE, Q_FULL);
        body = full.blob; width = full.width; height = full.height;
      }
    } finally { bmp.close?.(); }
  } else if (kind === 'video') {
    // Приводим к MP4/H.264 — .mov и прочие кодеки открываются не у всех.
    if (canTranscode() && await needsTranscode(file)) {
      onStage && onStage('transcoding', 0);
      try {
        const out = await transcodeToMp4(file, (p) => onStage && onStage('transcoding', p));
        if (out) {
          body = new File([out.blob], 'video.mp4', { type: 'video/mp4' });
          width = out.width; height = out.height; duration = out.duration;
        }
      } catch (_) { /* не вышло — грузим оригинал как есть */ }
    }
    onStage && onStage('processing');
    // Сначала надёжный путь: декодируем первый кадр без воспроизведения.
    // На телефоне снять кадр через <video>+canvas не выходит, поэтому он лишь запасной.
    try { thumb = await posterFromVideo(body); } catch (_) { /* ниже запасной путь */ }
    try {
      const m = await videoMeta(body);
      thumb = thumb || m.thumb;
      width = width || m.width; height = height || m.height; duration = duration || m.duration;
    } catch (_) {
      // Браузер не открывает этот кодек — грузим файл как есть, размеры возьмём из транскода.
    }
  } else {
    onStage && onStage('processing');
    duration = opts.audioSeconds > 0 && Number.isFinite(opts.audioSeconds)
      ? opts.audioSeconds : await audioDuration(file);
    if (opts.maxAudioSeconds && (!(duration>0) || duration>opts.maxAudioSeconds)) {
      throw new Error(t('studio_audio_limit'));
    }
  }

  if (kind === 'video' && thumb) opts.onPreview?.(thumb);

  // Let the editor create a private draft only after local validation
  // and conversion, before issuing a URL or writing a file.
  if (opts.beforeUpload) await opts.beforeUpload();
  if (user.id !== currentUser()?.id) throw new Error(t('err_signin_first'));
  onStage && onStage('uploading');
  const inputType = cleanType(body.type) || cleanType(file.type);
  const origType = kind === 'audio' && ['audio/x-wav','audio/wave'].includes(inputType) ? 'audio/wav'
    : kind === 'audio' && inputType === 'audio/x-m4a' ? 'audio/mp4' : inputType;
  const thumbType = thumb ? (cleanType(thumb.type) || 'image/jpeg') : null;

  let id, path, thumbPath;
  if (MEDIA_BACKEND === 'r2') {
    ({ id, path, thumbPath } = await r2Write({ kind, body, origType, thumb, thumbType, progress: opts.onProgress, onThrottle: opts.onThrottle }));
  } else {
    id = crypto.randomUUID();
    path = `${user.id}/${id}/orig.${EXT[origType] || 'bin'}`;
    const up = await sb.storage.from('media').upload(path, body, { contentType: body.type || file.type, upsert: false });
    if (up.error) throw up.error;
    thumbPath = null;
    if (thumb) {
      thumbPath = `${user.id}/${id}/thumb.${EXT[thumbType] || 'jpg'}`;
      const up2 = await sb.storage.from('media').upload(thumbPath, thumb, { contentType: thumb.type, upsert: true });
      if (up2.error) thumbPath = null;
    }
  }

  const { data, error } = await sb.from('media').insert({
    id, owner_id: user.id, kind, storage_path: path, thumb_path: thumbPath,
    width, height, duration_seconds: duration, size_bytes: body.size,
    captured_at: capturedAt, captured_from: capturedFrom,
  }).select().single();
  if (error) throw error;
  return data;
}

/**
 * Дозаполнение постера для уже загруженного видео. Ролики, залитые до того, как
 * появился надёжный способ снять кадр, лежат без превью — восстанавливаем их,
 * когда владелец открывает редактор.
 */
export async function backfillPoster(media) {
  const user = currentUser();
  if (!user || !media || media.kind !== 'video' || media.thumb_path) return null;
  if (media.owner_id && media.owner_id !== user.id) return null;

  if (isR2Path(media.storage_path)) {
    const getUrl = await r2GetUrl(media.storage_path);
    if (!getUrl) return null;
    let blob;
    try {
      const resp = await fetch(getUrl);
      if (!resp.ok) return null;
      const file = new File([await resp.blob()], 'v.mp4', { type: 'video/mp4' });
      blob = await posterFromVideo(file);
    } catch (_) { return null; }
    if (!blob) return null;
    const tType = cleanType(blob.type) || 'image/jpeg';
    let sign;
    try { sign = await r2SignUpload({ target: 'thumb', mediaId: media.id, thumbType: tType, thumbSize: blob.size }); }
    catch (_) { return null; }
    if (!sign.thumbPutUrl || !(await r2Put(sign.thumbPutUrl, blob, tType))) return null;
    const { error } = await sb.from('media').update({ thumb_path: sign.thumbPath }).eq('id', media.id);
    if (error) return null;
    media.thumb_path = sign.thumbPath;
    return sign.thumbPath;
  }

  // ── легаси: Supabase Storage ──
  const { data: signed } = await sb.storage.from('media').createSignedUrl(media.storage_path, 300);
  if (!signed?.signedUrl) return null;

  let blob;
  try {
    const resp = await fetch(signed.signedUrl);
    if (!resp.ok) return null;
    const file = new File([await resp.blob()], 'v.mp4', { type: 'video/mp4' });
    blob = await posterFromVideo(file);
  } catch (_) { return null; }
  if (!blob) return null;

  const path = `${user.id}/${media.id}/thumb.${EXT[blob.type] || 'jpg'}`;
  const up = await sb.storage.from('media').upload(path, blob, { contentType: blob.type, upsert: true });
  if (up.error) return null;
  const { error } = await sb.from('media').update({ thumb_path: path }).eq('id', media.id);
  if (error) return null;
  media.thumb_path = path;
  return path;
}

/** Аватар/баннер — публичный бакет, стабильный URL. */
export async function uploadAvatar(file, which = 'avatar') {
  const user = currentUser();
  if (!user) throw new Error(t('err_signin_first'));
  if (kindOf(file) !== 'photo') throw new Error(t('err_images_only'));
  const bmp = await decode(file);
  let out;
  try {
    out = await encodeFrom(bmp, which === 'banner' ? 1920 : 512, 0.85);
  } finally { bmp.close?.(); }
  const path = `${user.id}/${which}.${EXT[out.blob.type] || 'jpg'}`;
  const { error } = await sb.storage.from('avatars').upload(path, out.blob, {
    contentType: out.blob.type, upsert: true,
  });
  if (error) throw error;
  const { data } = sb.storage.from('avatars').getPublicUrl(path);
  return `${data.publicUrl}?v=${Date.now()}`;
}
