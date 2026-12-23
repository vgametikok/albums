// Positions are reserved at selection time. A slow transfer must never move
// its photo behind a later one, even when a second batch joins the queue.
import { sb, currentUser } from './sb.js?v=ink261223c';
import { el, $, t, icon, thumbEl } from './ui.js?v=ink261223c';
import { uploadMedia, kindOf, localPreview } from './upload.js?v=ink261223c';

const stages = {
  converting: 'stage_heic',
  transcoding: 'stage_video',
  processing: 'stage_processing',
  uploading: 'stage_uploading',
  queued: 'queued',
  limit: 'studio_rate',
};

export function albumUploads(ctx) {
  const jobs = new Set();
  const queued = [];
  const previews = new Map();
  const strip = $('#quick-preview'),
    issue = $('#upload-error'),
    status = $('#upload-progress');
  let urls = {},
    active = 0,
    decoding = false,
    finishing = false,
    previewing = false;
  let autoCover = null;
  const hasErrors = () => [...jobs].some((j) => j.error);
  const running = () => !!(active || queued.length || finishing);
  const release = (url) => {
    if (url) URL.revokeObjectURL(url);
  };

  function preview(job, blob) {
    if (!blob || !jobs.has(job)) return;
    const old = job.url;
    job.url = URL.createObjectURL(blob);
    job.picture.src = job.url;
    job.picture.hidden = false;
    release(old);
  }

  async function preload() {
    if (previewing) return;
    previewing = true;
    try {
      for (const job of jobs) {
        if (
          job.url ||
          job.error ||
          job.sampled ||
          job.started ||
          job.kind === 'audio' ||
          (job.file.size > 60 * 1048576 && job.kind !== 'video')
        )
          continue;
        job.sampled = true;
        try {
          const blob = await localPreview(job.file);
          if (!job.url) preview(job, blob);
        } catch {
          /* HEIC and some video codecs get a poster during conversion. */
        }
      }
    } finally {
      previewing = false;
    }
  }

  function tile(job) {
    const pic = (job.picture = el('img', { alt: '', hidden: true, decoding: 'async' }));
    const meter = (job.meter = el('span', { class: 'upload-meter', 'aria-hidden': 'true' }));
    job.cell = el('span', { class: 'quick-thumb pending', role: 'img' }, pic, meter);
    update(job, 'queued');
  }

  function update(job, stage, p) {
    const percent = Number.isFinite(p) ? Math.min(100, Math.round(p * 100)) : null;
    const label = t(stages[stage] || stages.processing) + (percent != null ? ' ' + percent + '%' : '');
    job.cell.title = label;
    job.cell.dataset.stage = stage;
    job.cell.setAttribute('aria-label', job.file.name + ' · ' + label);
    job.meter.classList.toggle('determinate', percent != null && percent < 100);
    job.meter.style.setProperty('--progress', (percent || 0) + '%');
    job.meter.textContent = percent != null && percent < 100 ? percent + '%' : '';
  }

  function saved(item) {
    const m = item.media || {},
      path = m.thumb_path || m.storage_path;
    const cell = el('span', { class: 'quick-thumb', 'data-item': item.id });
    const previewUrl = previews.get(item.id);
    const src = previewUrl || urls[path];
    const img = thumbEl(path, src, previewUrl || m.thumb_path ? 'photo' : m.kind, '');
    if (img) cell.append(img);
    // Local blobs cover the gap until a signed thumbnail is available. Use
    // lazy server thumbnails after the batch, and release the temporary URLs.
    if (previewUrl && urls[path] && m.thumb_path && img) {
      img.addEventListener(
        'load',
        () => {
          if (previews.get(item.id) === previewUrl) {
            release(previewUrl);
            previews.delete(item.id);
          }
        },
        { once: true }
      );
      img.addEventListener(
        'error',
        () => {
          if (previews.get(item.id) === previewUrl) img.src = previewUrl;
        },
        { once: true }
      );
      img.src = urls[path];
    }
    if (!img) cell.append(icon(m.kind === 'audio' ? 'mic' : 'grid', 21));
    if (m.kind === 'video')
      cell.append(el('span', { class: 'thumb-clip', 'aria-label': t('n_videos', { count: 1 }) }, '▶'));
    if (item.voice_media_id) cell.append(el('span', { class: 'thumb-clip' }, icon('mic', 14)));
    if (item.is_private || item.mod_hold)
      cell.append(
        el(
          'span',
          { class: 'thumb-privacy', title: t(item.mod_hold ? 'on_review_hint' : 'is_private') },
          icon('lock', 14)
        )
      );
    return cell;
  }

  function errors() {
    const failed = [...jobs].filter((j) => j.error);
    issue.hidden = !failed.length;
    issue.replaceChildren();
    for (const j of failed) {
      const retry = el(
        'button',
        {
          type: 'button',
          onclick: () => {
            if (!j.error || !jobs.has(j) || ctx.isSaving()) return;
            j.error = null;
            j.cell.classList.remove('failed');
            j.cell.classList.add('pending');
            update(j, 'queued');
            enqueue(j);
            draw();
            pump();
          },
        },
        t('net_error_retry')
      );
      const remove = el(
        'button',
        {
          type: 'button',
          onclick: () => {
            if (!j.error || ctx.isSaving()) return;
            jobs.delete(j);
            release(j.url);
            draw();
          },
        },
        t('remove')
      );
      issue.append(
        el('div', { class: 'upload-failure' }, el('span', {}, j.file.name, ' · ', j.error), retry, remove)
      );
    }
  }

  function draw(signed) {
    if (signed) urls = signed;
    const { items, texts } = ctx.getState();
    const entries = [...items, ...jobs].sort((a, b) => a.position - b.position);
    // Keep in-flight elements in place so ring animation, scrolling and
    // images are not restarted for the whole batch on every response.
    const byId = new Map([...strip.querySelectorAll('[data-item]')].map((c) => [c.dataset.item, c]));
    for (const [id, url] of previews) {
      if (!items.some((it) => it.id === id)) {
        release(url);
        previews.delete(id);
      }
    }
    const nodes = entries.map((it) => it.cell || (!signed && byId.get(it.id)) || saved(it));
    if (!nodes.length && texts.length)
      nodes.push(el('span', { class: 'text-sample', text: texts[0].body || t('text_block') }));
    nodes.forEach((node, i) => {
      if (strip.children[i] !== node) strip.insertBefore(node, strip.children[i] || null);
    });
    while (strip.children.length > nodes.length) strip.lastElementChild.remove();
    const total = entries.length + texts.length;
    const failed = [...jobs].filter((j) => j.error).length;
    const limited = [...jobs].some((j) => !j.error && j.cell.dataset.stage === 'limit');
    strip.hidden = !total;
    status.textContent = limited
      ? t('studio_rate')
      : jobs.size > failed
        ? t('studio_uploaded', { n: items.length, total: entries.length })
        : !failed && items.length && previews.size
          ? t('upload_done')
          : '';
    errors();
    ctx.onGrid(
      total,
      running(),
      hasErrors(),
      entries.some((j) => !j.error && j.kind === 'photo'),
      entries.some((j) => !j.error && j.kind === 'video')
    );
  }

  function enqueue(job) {
    queued.push(job);
    ctx.busyInc();
  }
  function add(files) {
    if (!files.length || ctx.isSaving()) return;
    $('#save-error').hidden = true;
    const { items, texts } = ctx.getState();
    let pos = [...items, ...texts, ...jobs].reduce((p, it) => Math.max(p, it.position ?? 0), -1) + 1;
    for (const file of files) {
      const job = { file, kind: kindOf(file), position: pos++ };
      tile(job);
      jobs.add(job);
      enqueue(job);
    }
    draw(); // no awaits between change and the full selection being visible
    preload();
    pump();
  }

  async function transfer(job, ready) {
    const file = job.file;
    const user = currentUser()?.id;
    const check = () => {
      if (!user || user !== currentUser()?.id || user !== ctx.owner()) throw new Error(t('editor_retry'));
    };
    check();
    const opts = {
      event: !!ctx.getState().album?.is_event,
      beforeUpload: async () => {
        check();
        await ctx.ensureAlbum();
        ready();
      },
      onPreview: (blob) => preview(job, blob),
      onThrottle: () => {
        update(job, 'limit');
        draw();
      },
      onProgress: (p) => update(job, 'uploading', p),
    };
    const retry = !!job.media;
    const m = (job.media ||= await uploadMedia(file, (stage, p) => update(job, stage, p), opts));
    check();
    const albumId = await ctx.ensureAlbum();
    // If the connection dropped after a successful link, reuse that row.
    let data;
    if (retry) {
      const res = await sb
        .from('album_media')
        .select('*')
        .eq('album_id', albumId)
        .eq('media_id', m.id)
        .maybeSingle();
      if (res.error) throw new Error(t('upload_retry'));
      data = res.data;
    }
    if (!data) {
      const res = await sb
        .from('album_media')
        .insert({
          album_id: albumId,
          media_id: m.id,
          position: job.position,
        })
        .select('*')
        .single();
      if (res.error || !res.data) throw new Error(t('upload_retry'));
      data = res.data;
    }
    check();
    const { items } = ctx.getState();
    const item = { ...data, media: m, voice: null };
    items.push(item);
    items.sort((a, b) => a.position - b.position);
    if (job.url) previews.set(item.id, job.url);
    jobs.delete(job);
    job.cell.replaceWith(saved(item));
    draw();
  }

  async function finish() {
    finishing = true;
    try {
      const { album, items } = ctx.getState();
      const first = items.find((i) => i.media?.kind === 'photo')?.media?.id;
      if (
        first &&
        (!album?.cover_media_id || album.cover_media_id === autoCover) &&
        first !== album.cover_media_id &&
        currentUser()?.id === ctx.owner()
      ) {
        const result = await sb.from('albums').update({ cover_media_id: first }).eq('id', album.id);
        if (!result.error) {
          autoCover = first;
          ctx.onCover(first);
        }
      }
      await ctx.redraw();
    } finally {
      finishing = false;
      draw();
      pump();
    }
  }

  // One heavy decoder at a time, with up to two parallel signed transfers.
  function pump() {
    if (decoding || finishing || active >= 2 || !queued.length) return;
    const job = queued.shift();
    active++;
    decoding = true;
    job.started = true;
    let released = false;
    const ready = () => {
      if (!released) {
        released = true;
        decoding = false;
        pump();
      }
    };
    transfer(job, ready)
      .catch((err) => {
        job.error =
          err instanceof Error && !(err instanceof DOMException) && !(err instanceof TypeError)
            ? err.message
            : t('upload_retry');
        job.cell.classList.remove('pending');
        job.cell.classList.add('failed');
        job.cell.title = job.error;
        job.cell.setAttribute('aria-label', job.file.name + ' · ' + job.error);
        job.meter.textContent = '!';
      })
      .finally(async () => {
        ready();
        active--;
        try {
          if (!active && !queued.length) await finish();
          else {
            draw();
            pump();
          }
        } finally {
          ctx.busyDec();
        }
      });
  }

  return { add, draw, hasErrors, running };
}
