// A shared timeline for the canvas preview and the desktop album. Drive
// narrated segments from one Audio element; muted playback never calls play()
// on that element or counts towards listening statistics.
import { sb } from './sb.js?v=ink261223e';
import { el, resignUrl } from './ui.js?v=ink261223e';
import { country, lang } from './stats.js?v=ink261223e';
import { END, atTime, clamp } from './story-layout.js?v=ink261223e';
import { setDuration } from './story-timing.js?v=ink261223e';

export function storyClock({ show, albumId, paint, buttons, onDuration, onError, onFinish, onSilentStart }) {
  const audio = el('audio', { preload: 'auto' });
  let track = null,
    playing = false,
    ended = false,
    disposed = false,
    silent = false;
  let pos = 0,
    last = 0,
    raf = 0,
    automatic = false;
  let listened = 0,
    reported = false,
    playId = 0,
    stalled = false;
  const duration = () => show.duration + END;
  function count(delta) {
    if (!albumId || reported || silent || !track?.src) return;
    listened += Math.max(0, Math.min(0.5, delta));
    if (listened >= 5) {
      reported = true;
      sb.rpc('stat_listen', { p_album: albumId, p_country: country(), p_lang: lang() }).then(
        () => {},
        () => {}
      );
    }
  }
  function pause() {
    automatic = false;
    playing = false;
    ++playId;
    audio.pause();
    cancelAnimationFrame(raf);
    buttons();
  }
  function fail() {
    if (disposed) return;
    // A browser may refuse sound on a fresh navigation. Keep the visual
    // timeline moving, without pretending this counted as a listen.
    if (automatic && onSilentStart && playing) {
      automatic = false;
      silent = true;
      sync();
      onSilentStart();
      paint(true);
      return;
    }
    pause();
    stalled = true;
    onError();
  }
  async function playAudio() {
    const id = ++playId;
    try {
      await audio.play();
    } catch (err) {
      if (id !== playId || disposed || !playing || err.name === 'AbortError') return;
      if (err.name === 'NotAllowedError' || !audio.error) fail();
    }
  }
  function sync() {
    ++playId;
    audio.pause();
    const idx = show.tracks.findIndex((s) => pos >= s.start && pos < s.start + s.duration);
    track = show.tracks[idx] || null;
    last = performance.now();
    audio.muted = silent;
    if (track?.src && !silent && playing) {
      if (audio.src !== track.src || audio.error) audio.src = track.src;
      try {
        audio.currentTime = Math.max(0, pos - track.start);
      } catch {
        /* start from metadata */
      }
      playAudio();
    }
  }
  function jump(seconds) {
    pos = clamp(seconds, 0, duration());
    ended = pos >= duration();
    stalled = false;
    if (ended) pause();
    sync();
    paint(true);
  }
  function advance() {
    if (!track) return;
    const i = show.tracks.indexOf(track);
    jump(show.tracks[i + 1]?.start ?? show.duration);
  }
  function tick(now) {
    if (!playing || disposed) return;
    const before = pos;
    if (track?.src && !silent) {
      pos = track.start + Math.min(audio.currentTime, track.duration);
      if (!audio.paused && !audio.muted && !audio.seeking) {
        // Some devices resolve play() before producing any sound. Keep
        // the opening fallback available until the audio actually advances.
        if (pos - track.start > 0.2) automatic = false;
        count(pos - before);
      }
      if (audio.ended || (!track.estimate && pos >= track.start + track.duration)) advance();
    } else {
      pos += Math.max(0, (now - last) / 1000);
      if (track && pos >= track.start + track.duration) advance();
    }
    last = now;
    if (pos >= duration()) {
      pos = duration();
      ended = true;
      pause();
      paint(true);
      onFinish?.();
      return;
    }
    paint();
    if (playing) raf = requestAnimationFrame(tick);
  }
  function play(auto = false) {
    if (disposed || playing || document.hidden) return;
    automatic = auto === true;
    if (ended) pos = 0;
    ended = stalled = false;
    playing = true;
    sync();
    // Unlock the single element on the first gesture, even if the first
    // few frames are silent. Do not play the beginning of a later note.
    if (!automatic && !track?.src && !audio.src && !silent) {
      const first = show.tracks.find((s) => s.src);
      if (first) {
        audio.src = first.src;
        audio.muted = true;
        audio
          .play()
          .then(() => {
            if (!track?.src) audio.pause();
            audio.muted = silent;
          })
          .catch(() => {
            audio.muted = silent;
          });
      }
    }
    buttons();
    paint(true);
    raf = requestAnimationFrame(tick);
  }
  function toggle() {
    playing ? pause() : play();
  }
  audio.ondurationchange = () => {
    if (
      track?.src &&
      audio.src === track.src &&
      track.estimate &&
      Number.isFinite(audio.duration) &&
      audio.duration > 0
    ) {
      setDuration(show, track, audio.duration);
      onDuration();
    }
  };
  audio.onended = () => {
    if (playing && track?.src && !silent && audio.ended) advance();
  };
  audio.onerror = async () => {
    const s = track;
    if (disposed || !playing || !s?.path || silent || !audio.error || audio.src !== s.src) return;
    if (Date.now() - (s.retryAt || 0) < 30000) return fail();
    s.retryAt = Date.now();
    const url = await resignUrl(s.path).catch(() => null);
    if (disposed || s !== track || silent || !playing) return;
    if (!url) return fail();
    s.src = url;
    sync();
  };
  const hide = () => {
    if (document.hidden) pause();
  };
  document.addEventListener('visibilitychange', hide);
  window.addEventListener('pagehide', pause);
  function dispose() {
    disposed = true;
    pause();
    document.removeEventListener('visibilitychange', hide);
    window.removeEventListener('pagehide', pause);
    audio.onerror = audio.ondurationchange = audio.onended = null;
    audio.removeAttribute('src');
    audio.load();
  }
  return {
    play,
    toggle,
    pause,
    jump,
    dispose,
    duration,
    get playing() {
      return playing;
    },
    get ended() {
      return ended;
    },
    get silent() {
      return silent;
    },
    get stalled() {
      return stalled;
    },
    get position() {
      return pos;
    },
    ending: () => {
      jump(show.duration);
      play();
    },
    mute(value) {
      automatic = false;
      silent = value;
      stalled = false;
      sync();
      paint(true);
    },
    next(step) {
      const i = atTime(show.times, show.duration, pos).current;
      jump(show.times[clamp(i + step, 0, show.times.length - 1)]);
    },
  };
}
