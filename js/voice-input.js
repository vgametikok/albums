// A shared microphone and real signal meter for both narration modes.
// The MediaRecorder writes only to memory. Its owner decides when to upload.
import { el, t } from './ui.js?v=ink261223f';
import { clock } from './story-layout.js?v=ink261223f';

export const canRecord = () => !!(globalThis.MediaRecorder && navigator.mediaDevices?.getUserMedia);
const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
const bars = 55;
const amplitude = (v) => Math.min(1, Math.sqrt(v) * 1.8);

export function audioMeter() {
  const canvas = el('canvas', { width: 660, height: 106, 'aria-hidden': 'true' });
  const time = el('time', {}, '0:00');
  const node = el('div', { class: 'signal-meter' }, canvas, time);
  const c = canvas.getContext('2d');
  let samples = [],
    decoded = [],
    version = 0;
  let decoding;
  function draw(seconds, ratio, live = false) {
    c.clearRect(0, 0, 660, 106);
    const levels = decoded.length ? decoded : samples;
    const count = levels.length;
    for (let i = 0; i < bars; i++) {
      let peak = 0;
      if (live) peak = levels[count - bars + i] || 0;
      else
        for (let j = Math.floor((i * count) / bars); j < Math.ceil(((i + 1) * count) / bars); j++)
          peak = Math.max(peak, levels[j] || 0);
      const h = Math.max(7, Math.ceil(100 * peak));
      c.strokeStyle = live && peak ? '#be3d21' : i < ratio * bars ? '#174f45' : '#98b5a9';
      c.lineWidth = 7;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(i * 12 + 6, 56 - h / 2);
      c.lineTo(i * 12 + 6, 50 + h / 2);
      c.stroke();
    }
    time.textContent = clock(seconds);
  }
  function clear() {
    version++;
    decoding?.abort();
    samples = [];
    decoded = [];
    draw(0, 0);
  }
  // Read back only a bounded audio file for the seek waveform. No sample
  // data or signed URL ever leaves this origin for analysis.
  async function read(source, seconds, player) {
    if (!Context || !source || !seconds || seconds > 300) return;
    const id = ++version;
    decoding?.abort();
    decoding = new AbortController();
    const maxBytes = 10 * 1024 * 1024;
    let context;
    try {
      let blob = source;
      if (typeof source === 'string') {
        const response = await fetch(source, { signal: decoding.signal });
        const size = Number(response.headers.get('content-length'));
        if (!response.ok || !size || size > maxBytes) {
          decoding.abort();
          return;
        }
        blob = await response.blob();
      }
      if (id !== version || blob.size > maxBytes) return;
      context = new Context({ sampleRate: 12000 });
      const data = await context.decodeAudioData(await blob.arrayBuffer());
      if (id !== version) return;
      const signal = data.getChannelData(0);
      decoded = Array.from({ length: bars }, (_, i) => {
        let sum = 0;
        const from = Math.floor((i * signal.length) / bars),
          to = Math.floor(((i + 1) * signal.length) / bars);
        for (let j = from; j < to; j++) sum += signal[j] * signal[j];
        return amplitude(Math.sqrt(sum / Math.max(1, to - from)));
      });
      draw(player.currentTime || seconds, player.currentTime / seconds);
    } catch {
      /* Live samples, elapsed time and playback remain usable. */
    } finally {
      context?.close().catch(() => {});
    }
  }
  clear();
  return {
    node,
    draw,
    clear,
    read,
    sample: (rms, seconds) => {
      samples.push(amplitude(rms));
      draw(seconds, 1, true);
    },
  };
}

export function microphone(meter, { limit = 300, onChange, onStop, onError }) {
  let stream = null,
    rec = null,
    context = null,
    timer,
    timeout,
    started,
    elapsed,
    generation = 0;
  let state = 'idle';
  const change = (next) => {
    state = next;
    onChange(state);
  };
  function release() {
    clearTimeout(timeout);
    clearInterval(timer);
    stream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    context?.close().catch(() => {});
    context = stream = null;
  }
  function discard() {
    generation++;
    if (rec && rec.state !== 'inactive') rec.stop();
    rec = null;
    release();
    change('idle');
  }
  function stop() {
    if (!rec || !['recording', 'paused'].includes(state)) return;
    if (state === 'recording') elapsed += performance.now() - started;
    change('stopping');
    if (rec.state !== 'inactive') rec.stop();
    release();
  }
  function pause() {
    if (state === 'recording') {
      rec.pause();
      elapsed += performance.now() - started;
      stream.getAudioTracks().forEach((track) => {
        track.enabled = false;
      });
      change('paused');
    } else if (state === 'paused') {
      stream.getAudioTracks().forEach((track) => {
        track.enabled = true;
      });
      rec.resume();
      started = performance.now();
      change('recording');
    }
  }
  async function start() {
    if (state !== 'idle') return;
    const token = ++generation;
    const fail = () => {
      if (token !== generation) return;
      discard();
      onError(t('narr_mic_error'));
    };
    change('waiting');
    timeout = setTimeout(fail, 30000);
    // Resume from the original user gesture, before the permission prompt.
    try {
      context = new Context();
      context.resume().catch(() => {});
    } catch {
      /* recording still works */
    }
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (token !== generation || document.hidden) {
        input.getTracks().forEach((track) => track.stop());
        if (token === generation) discard();
        return;
      }
      clearTimeout(timeout);
      stream = input;
      const chunks = [];
      const recorder = (rec = new MediaRecorder(stream));
      let analyser, signal;
      try {
        analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        context.createMediaStreamSource(stream).connect(analyser);
        signal = new Uint8Array(analyser.fftSize);
        context.resume().catch(() => {});
      } catch {
        analyser = null;
      }
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = fail;
      recorder.onstop = () => {
        if (token !== generation) return;
        if (state === 'recording') elapsed += performance.now() - started;
        release();
        rec = null;
        change('idle');
        if (!chunks.length || elapsed < 450) {
          onError(t('voice_short'));
          return;
        }
        const type = recorder.mimeType || chunks[0].type || 'audio/webm';
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'weba';
        const file = new File(chunks, 'voice.' + ext, { type });
        onStop(file, elapsed / 1000);
      };
      stream.getTracks().forEach((track) => {
        track.onended = stop;
      });
      elapsed = 0;
      started = performance.now();
      meter.clear();
      recorder.start(1000);
      change('recording');
      timer = setInterval(() => {
        if (state !== 'recording') return;
        const seconds = (elapsed + performance.now() - started) / 1000;
        let sum = 0;
        if (analyser) {
          analyser.getByteTimeDomainData(signal);
          for (const v of signal) sum += ((v - 128) / 128) ** 2;
        }
        meter.sample(analyser ? Math.sqrt(sum / signal.length) : 0, seconds);
        if (seconds >= limit) stop();
      }, 70);
    } catch {
      fail();
    }
  }
  return {
    get state() {
      return state;
    },
    start,
    discard,
    stop,
    pause,
  };
}
