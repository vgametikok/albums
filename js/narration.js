import { sb } from './sb.js?v=ink261223d';
import { el, clear, icon, toast, t, signUrls, thumbEl, dur, modal } from './ui.js?v=ink261223d';
import { automaticCues } from './story-timing.js?v=ink261223d';
import { audioMeter, canRecord, microphone } from './voice-input.js?v=ink261223d';
import { uploadMedia } from './upload.js?v=ink261223d';

/* ================================================================ РЕДАКТОР */

export function openNarrationEditor(albumId, mediaItems, preview) {
  const visual = mediaItems.filter((m) => m.kind === 'photo' && m.am_id);
  let mediaId = null,
    duration = 0,
    cues = [];
  let pending = null,
    url = null,
    mic,
    player;
  let loading = true,
    saving = false,
    disposed = false;
  const meter = audioMeter();
  function release() {
    disposed = true;
    mic?.discard();
    player?.pause();
    meter.clear();
    if (url) URL.revokeObjectURL(url);
    document.removeEventListener('visibilitychange', pause);
    window.removeEventListener('pagehide', release);
  }
  function pause() {
    if (!document.hidden) return;
    player?.pause();
    if (mic.state === 'waiting') mic.discard();
    else mic.stop();
  }

  modal(
    (box, close) => {
      box.style.maxWidth = '640px';
      box.classList.add('narr-editor');
      box.append(el('h2', {}, t('narr_title')), el('p', {}, t('narr_hint')));

      const audioEl = (player = el('audio', { controls: true, style: 'width:100%;margin:8px 0' }));
      const recRow = el('div', { class: 'rowx', style: 'margin-bottom:12px' });
      const cueHost = el('div', {});
      const status = el('div', { class: 'muted', role: 'status', style: 'font-size:14px;margin:8px 0' });
      const picture = el('img', { class: 'take-image', alt: '' });
      const blur = el('img', { class: 'take-blur', alt: '' });
      const hero = el('div', { class: 'take-photo' }, blur, picture);
      const paint = () => {
        const seconds = Number.isFinite(audioEl.duration) ? audioEl.duration : duration;
        const time = audioEl.currentTime || 0;
        const marks = (cues.length ? cues : automaticCues(visual, seconds)).filter((c) => c.at <= time);
        const current =
          visual.find((m) => m.am_id === marks.sort((a, b) => b.at - a.at)[0]?.album_media_id) || visual[0];
        if (current?._url && current._url !== picture.src) {
          blur.src = picture.src = current._url;
          picture.alt = current.caption || '';
        }
        if (mic.state === 'idle') meter.draw(time || seconds, seconds > 0 ? time / seconds : 0);
      };
      audioEl.ontimeupdate = audioEl.onloadedmetadata = paint;
      const pauseBtn = el('button', { class: 'btn btn-ghost btn-sm', onclick: () => mic.pause() });
      mic = microphone(meter, {
        limit: 3600,
        onChange: update,
        onStop: selectFile,
        onError: (text) => {
          status.textContent = text;
          update();
        },
      });
      const recBtn = el('button', { class: 'btn btn-ghost btn-sm', onclick: toggleRec });
      const fileInput = el('input', {
        type: 'file',
        accept: 'audio/*,.weba',
        class: 'hide',
        onchange: (e) => {
          const f = e.currentTarget.files[0];
          e.currentTarget.value = '';
          if (f && mic.state === 'idle' && !saving) selectFile(f);
        },
      });
      const upBtn = el(
        'button',
        { class: 'btn btn-ghost btn-sm', onclick: () => fileInput.click() },
        t('narr_upload')
      );
      if (canRecord()) recRow.append(recBtn, pauseBtn);
      recRow.append(upBtn, fileInput);

      function update() {
        if (disposed) return;
        const busy = loading || mic.state === 'waiting' || saving || mic.state === 'stopping';
        const recording = mic.state === 'recording' || mic.state === 'paused';
        pauseBtn.hidden = !recording;
        pauseBtn.textContent = t(mic.state === 'paused' ? 'studio_resume' : 'voice_pause');
        meter.node.hidden = !recording && !pending && !mediaId;
        if (recording) status.textContent = t(mic.state === 'paused' ? 'studio_paused' : 'voice_recording');
        const hasAudio = !!(mediaId || pending);
        recBtn.disabled = busy;
        recBtn.classList.toggle('rec-on', recording);
        recBtn.replaceChildren(
          icon(recording ? 'stop' : 'mic', 16),
          t(recording ? 'narr_stop' : 'narr_record')
        );
        upBtn.disabled = busy || recording;
        upBtn.hidden = recording;
        save.disabled = busy || recording || !hasAudio || !visual.length;
        del.hidden = !mediaId || !!pending;
        del.disabled = busy || recording;
        cancel.disabled = saving;
        audioEl.hidden = !hasAudio || recording;
        cueHost.hidden = !hasAudio || recording;
        cueHost.inert = busy;
      }

      function toggleRec() {
        if (mic.state !== 'idle') return mic.stop();
        audioEl.pause();
        status.textContent = t('voice_permission');
        mic.start();
      }

      // Review locally. Neither a cancelled recording nor a file selected by
      // mistake should replace an existing narration or enter the media bucket.
      function selectFile(file, seconds = 0) {
        if (!file.size || (!file.type.startsWith('audio/') && !/\.weba$/i.test(file.name))) {
          status.textContent = t('err_audio');
          update();
          return;
        }
        pending = file.type.startsWith('audio/') ? file : new File([file], file.name, { type: 'audio/webm' });
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(pending);
        audioEl.src = url;
        duration = seconds;
        if (!seconds) meter.clear();
        audioEl.addEventListener(
          'loadedmetadata',
          () => {
            if (!disposed) meter.read(pending, seconds || audioEl.duration, audioEl);
          },
          { once: true }
        );
        cues = [];
        status.textContent = t('narr_ready');
        drawCues();
        update();
      }
      /* ---- метки ---- */
      // «Поставить метку»: текущая секунда дорожки привязывается к выбранному медиа.
      function drawCues() {
        clear(cueHost);
        if (!mediaId && !pending) {
          cueHost.appendChild(
            el('div', { class: 'muted', style: 'padding:8px 0', text: t('narr_need_audio') })
          );
          return;
        }
        cueHost.appendChild(el('div', { class: 'label', style: 'margin:12px 0 8px', text: t('narr_cues') }));
        const grid = el('div', { class: 'narr-grid' });
        visual.forEach((m) => {
          const cue = cues.find((c) => c.album_media_id === m.am_id);
          const cell = el('div', { class: 'narr-cell' + (cue ? ' has-cue' : '') });
          const node = thumbEl(m.thumb || m.path, m._url, m.thumb ? null : m.kind);
          if (node) cell.appendChild(node);
          cell.appendChild(
            el(
              'button',
              {
                class: 'narr-mark',
                onclick: () => {
                  const at = Math.max(0, audioEl.currentTime || 0);
                  cues = cues.filter((c) => c.album_media_id !== m.am_id);
                  cues.push({ album_media_id: m.am_id, at: Math.round(at * 10) / 10 });
                  drawCues();
                },
              },
              cue ? `${dur(cue.at)} ✎` : t('narr_set_here')
            )
          );
          if (cue) {
            cell.appendChild(
              el(
                'button',
                {
                  class: 'narr-clear',
                  'aria-label': t('remove'),
                  onclick: () => {
                    cues = cues.filter((c) => c.album_media_id !== m.am_id);
                    drawCues();
                  },
                },
                '×'
              )
            );
          }
          grid.appendChild(cell);
        });
        cueHost.appendChild(grid);
      }

      const save = el('button', { class: 'btn btn-primary', style: 'width:100%;margin-top:16px' }, t('save'));
      save.onclick = async () => {
        if (save.disabled) return;
        saving = true;
        audioEl.pause();
        update();
        try {
          if (pending) {
            status.textContent = t('narr_uploading');
            const media = await uploadMedia(pending, null, { audioSeconds: duration });
            if (disposed) return;
            duration =
              Number(media.duration_seconds) ||
              duration ||
              (Number.isFinite(audioEl.duration) ? audioEl.duration : 0);
            const result = await sb.rpc('narration_set', {
              p_album: albumId,
              p_media: media.id,
              p_duration: duration,
            });
            if (result.error) throw result.error;
            mediaId = media.id;
            pending = null;
          }
          const marks = cues.length ? cues : automaticCues(visual, duration);
          const result = await sb.rpc('narration_cues_set', {
            p_album: albumId,
            p_cues: marks.map((c) => ({ album_media_id: c.album_media_id, at_seconds: c.at })),
          });
          if (result.error) throw result.error;
          if (!disposed) {
            saving = false;
            close();
            toast(t('narr_saved'));
            preview?.();
          }
        } catch {
          status.textContent = t('save_error');
        } finally {
          saving = false;
          if (!disposed) update();
        }
      };
      const del = el(
        'button',
        {
          class: 'btn btn-ghost btn-sm',
          style: 'width:100%;margin-top:10px',
          onclick: async () => {
            if (!confirm(t('narr_delete_confirm'))) return;
            saving = true;
            update();
            try {
              const { error } = await sb.rpc('narration_clear', { p_album: albumId });
              if (error) throw error;
              saving = false;
              close();
              toast(t('narr_deleted'));
            } catch {
              status.textContent = t('save_error');
            } finally {
              saving = false;
              if (!disposed) update();
            }
          },
        },
        t('narr_delete')
      );
      const cancel = el(
        'button',
        { class: 'btn btn-ghost', style: 'width:100%;margin-top:10px', onclick: close },
        t('cancel')
      );
      box.append(hero, meter.node, recRow, audioEl, status, cueHost, save, del, cancel);
      update();
      document.addEventListener('visibilitychange', pause);
      window.addEventListener('pagehide', release);

      (async () => {
        const paths = visual.map((m) => m.thumb || m.path);
        const [urls, { data, error }] = await Promise.all([
          signUrls(paths),
          sb.rpc('narration_get', { p_album: albumId }),
        ]);
        if (error) throw error;
        if (disposed) return;
        visual.forEach((m) => {
          m._url = urls[m.thumb] || urls[m.path];
        });
        if (data?.media_id) {
          mediaId = data.media_id;
          duration = Number(data.duration) || 0;
          cues = (data.cues || []).map((c) => ({ album_media_id: c.album_media_id, at: Number(c.at) }));
          const u = await signUrls([data.path]);
          if (disposed) return;
          if (u[data.path]) audioEl.src = u[data.path];
          status.textContent = t('narr_ready');
        }
        loading = false;
        paint();
        update();
        drawCues();
      })().catch(() => {
        status.textContent = t('editor_retry');
      });
    },
    { wide: true, onClose: release, canClose: () => !saving }
  );
}
