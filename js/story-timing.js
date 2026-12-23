// Inputs must already be filtered to the viewer's permitted media. Never use
// a cue or a gallery ID to fetch media missing from the album response.
const STILL = 3;
const seconds = (x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : 0);

export function automaticCues(items, duration) {
  const d = seconds(duration);
  const count = Math.min(items.length, 500, Math.max(1, Math.floor(d * 10)));
  return Array.from({ length: count }, (_, i) => ({
    album_media_id: items[count === 1 ? 0 : Math.round((i * (items.length - 1)) / (count - 1))].am_id,
    at: Math.floor((d * 100 * i) / count) / 100,
  }));
}

export function slidesFor(input) {
  const { media, galleries = [], narration, mode, urls } = input;
  const photos = media.filter((m) => m.kind === 'photo' && (urls[m.thumb] || urls[m.path]));
  if (!photos.length) return null;
  const groups = new Map(galleries.filter((g) => g.voice_path && urls[g.voice_path]).map((g) => [g.id, g]));
  const voiced = photos.some((m) => (m.voice_path && urls[m.voice_path]) || groups.has(m.gallery_id));
  const narrated = !!(narration?.path && urls[narration.path]);
  const useTrack = narrated && (mode === 'narration' || !voiced);
  const frames = [],
    times = [],
    tracks = [];
  let duration = 0;
  function add(list, path, length, cues = null) {
    const span = seconds(length) || STILL * list.length;
    const start = duration;
    list.forEach((photo, i) => {
      frames.push(photo);
      times.push(start + (cues ? cues[i] : (i * span) / list.length));
    });
    tracks.push({ start, duration: span, path, src: urls[path] || null, estimate: !!path && !seconds(length) });
    duration += span;
  }
  if (useTrack) {
    const lookup = new Map(photos.map((m) => [m.am_id, m]));
    const length = seconds(narration.duration);
    const marks = (narration.cues || [])
      .filter((c) => lookup.has(c.album_media_id) && Number(c.at) >= 0 && (!length || Number(c.at) < length))
      .sort((a, b) => a.at - b.at)
      .filter((c, i, a) => !i || Number(c.at) > Number(a[i - 1].at));
    if (marks.length) {
      add(
        marks.map((c) => lookup.get(c.album_media_id)),
        narration.path,
        length,
        marks.map((c, i) => (i ? Number(c.at) : 0))
      );
    } else add(photos, narration.path, length);
  } else {
    for (let i = 0; i < photos.length; ) {
      const frame = photos[i];
      const gallery = groups.get(frame.gallery_id);
      if (gallery) {
        // A single gallery note is shared across its consecutive photos.
        const start = i++;
        while (i < photos.length && photos[i].gallery_id === frame.gallery_id) i++;
        add(photos.slice(start, i), gallery.voice_path, gallery.voice_duration);
      } else {
        const path = urls[frame.voice_path] ? frame.voice_path : null;
        add([frame], path, path ? frame.voice_duration : STILL);
        i++;
      }
    }
  }
  return { photos: frames, times, tracks, duration, narrated, voiced, whole: useTrack };
}

// Older mobile recordings can lack a duration. Resolve those segments from
// the audio itself, preserving the time and order of every subsequent frame.
export function setDuration(show, track, seconds) {
  if (!track.estimate || !Number.isFinite(seconds) || seconds <= 0) return;
  const delta = seconds - track.duration;
  const end = track.start + track.duration;
  for (let i = 0; i < show.times.length; i++) {
    const t = show.times[i];
    if (t >= end) show.times[i] += delta;
    else if (t > track.start) show.times[i] = track.start + ((t - track.start) * seconds) / track.duration;
  }
  for (const s of show.tracks) if (s.start >= end) s.start += delta;
  show.duration += delta;
  track.duration = seconds;
  track.estimate = false;
}
