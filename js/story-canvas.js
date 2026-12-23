// The renderer consumes only authorized photographs. The image cache loads
// a small moving window, so albums are not limited to the size of the demo.
import {
  geometry,
  atTime,
  COLORS,
  fontString,
  titleSpec,
  clamp,
  clock,
  ease,
  widthOf,
  credit,
} from './story-layout.js?v=ink261223f';
import {
  box,
  paint,
  dot,
  stroke,
  place,
  mainImage,
  brand,
  caption,
  paper,
  makeThumb,
  thumbnail,
} from './story-draw.js?v=ink261223f';
export function makeRenderer(canvas, opt, make) {
  const g = geometry(opt.format),
    c = canvas.getContext('2d', { alpha: false });
  const { w, h, tall, fill } = g,
    { times, duration, photos } = opt,
    colors = COLORS[opt.theme];
  if (!colors || !photos.length || !duration) throw new Error('Empty story');
  if (Math.abs(canvas.width / canvas.height - w / h) > 0.003)
    throw new RangeError('Canvas aspect ratio mismatch');
  const title = titleSpec(c, opt, g);
  const bg = make(w, h),
    b = bg.getContext('2d');
  paper(b, opt.theme, w, h);
  const center = fill || tall;
  if (title.text)
    caption(
      b,
      title.text,
      center ? w / 2 : g.lineX,
      g.titleY,
      colors.ink,
      title.font,
      center ? 'center' : 'left'
    );
  const outro = make(w, h),
    o = outro.getContext('2d');
  paper(o, opt.theme, w, h, true);
  const cached = new Map(),
    pp = new Map();
  function surface(cache, which, isThumb) {
    const p = opt.image(which, isThumb),
      existing = cache.get(which);
    if (existing?.source === p) return existing.canvas;
    if (existing) existing.canvas.width = 1;
    const surface = isThumb ? makeThumb(make, p, g.thumb + 8) : mainImage(make, p, g);
    cache.delete(which);
    cache.set(which, { source: p, canvas: surface });
    if (cache.size > (isThumb ? g.slots + 3 : 2)) {
      const first = cache.keys().next().value;
      cache.get(first).canvas.width = 1;
      cache.delete(first);
    }
    return surface;
  }
  const large = (which) => surface(cached, which, false);
  function rail(pos) {
    const { thumb, gap, cy } = g;
    const step = gap + thumb,
      n = photos.length,
      slots = Math.min(g.slots, n);
    const strip = slots * step - gap,
      start = (w - strip) / 2;
    const offset = clamp(pos - Math.floor((slots - 1) / 2), 0, n - slots);
    c.save();
    box(c, start - 13, cy - thumb / 2 - 30, strip + 26, thumb + 67, 16);
    c.clip();
    for (let k = Math.max(0, Math.floor(offset) - 1); k < Math.min(n, Math.ceil(offset) + slots + 1); k++) {
      const cx = start + thumb / 2 + (k - offset) * step;
      if (cx < start - thumb * 0.5 - 20 || cx > start + strip + thumb * 0.5 + 20) continue;
      const weight = 1 - ease(Math.abs(k - pos));
      const into = ease(Math.min((cx - start + thumb / 2) / thumb, (start + strip - cx + thumb / 2) / thumb));
      const extent = thumb * (0.74 + 0.26 * into);
      c.save();
      c.globalAlpha = into;
      thumbnail(c, surface(pp, k, true), cx, cy, extent, weight, colors);
      c.restore();
    }
    c.restore();
  }
  function track(t, s) {
    const { lineX: x, lineY: y } = g,
      span = w - 2 * x;
    const pos = x + span * clamp(t / duration);
    const height = tall ? 16 : 13;
    const divide = Math.min(tall ? 9 : 10, (span / duration) * 0.12);
    for (let k = 0; k < times.length; k++) {
      const left = x + (times[k] / duration) * span + (k ? divide / 2 : 0);
      const right =
        x + ((times[k + 1] ?? duration) / duration) * span - (k === times.length - 1 ? 0 : divide / 2);
      if (right <= left) continue;
      paint(c, left, y - height / 2, right - left, height, 6, colors.line);
      if (k === s.current) {
        c.save();
        c.globalAlpha = 0.32;
        paint(c, left, y - height / 2, right - left, height, 6, colors.active);
        c.restore();
      }
      if (pos > left)
        paint(
          c,
          left,
          y - height / 2,
          Math.min(pos, right) - left,
          height,
          6,
          k === s.current ? colors.active : colors.past
        );
    }
    const f = fontString('Manrope', 800, g.clock);
    if (tall) {
      caption(c, clock(t), x, y + 76, colors.muted, f, 'left');
      caption(c, clock(duration), w - x, y + 76, colors.muted, f, 'right');
    } else if (fill) {
      caption(c, clock(t), x - 59, y, colors.muted, f, 'right');
      caption(c, clock(duration), w - x + 59, y, colors.muted, f, 'left');
    } else caption(c, clock(t) + ' / ' + clock(duration), w - x, g.titleY + 6, colors.muted, f, 'right');
    const size = tall ? 65 : 54;
    c.save();
    c.shadowOffsetY = 4;
    c.shadowBlur = 8;
    c.shadowColor = '#24150b29';
    paint(c, pos - size * 0.57, y - size * 0.57, size * 1.14, size * 1.14, size * 0.31, '#fffdf7');
    c.restore();
    brand(c, pos, y, size);
    return { x: pos, y };
  }
  function story(t) {
    c.globalAlpha = 1;
    c.drawImage(bg, 0, 0);
    const state = atTime(times, duration, t);
    if (opt.still) {
      state.pos = state.current;
      state.fade = 1;
    }
    const [x, y] = g.hero;
    if (state.fade < 1 && state.current > 0) {
      c.drawImage(large(state.current - 1), x, y);
      c.globalAlpha = state.fade;
    }
    c.drawImage(large(state.current), x, y);
    c.globalAlpha = 1;
    rail(state.pos);
    return track(t, state);
  }
  const handle = credit(opt.author, opt.custom_name);
  let nameSize = tall ? 106 : 93;
  c.save();
  c.font = fontString('Manrope', 800, nameSize);
  nameSize = Math.min(nameSize, (nameSize * (w * (tall ? 0.86 : 0.72))) / Math.max(1, widthOf(c, handle)));
  c.restore();
  const centerX = w / 2,
    centerY = tall ? 740 : 367;
  const diameter = tall ? 446 : 356;
  const headY = tall ? 1095 : 666,
    brandY = tall ? 1374 : 849;
  const traceColor = opt.theme === 'black' ? '#ff976d' : '#e55434';
  let lastScene = false;
  function finish(time) {
    if (opt.still) time = 2;
    const reveal = ease(time / 0.38),
      round = ease((time - 0.09) / 0.55);
    let play = { x: w - g.lineX, y: g.lineY };
    if (reveal < 1) {
      play = story(duration - 0.001);
      c.globalAlpha = reveal;
    }
    c.drawImage(outro, 0, 0);
    c.globalAlpha = 1;
    const u = clamp((time - 0.08) / 0.68),
      pop = 1 + 2.4 * (u - 1) ** 3 + 1.4 * (u - 1) ** 2;
    if (u > 0) {
      c.save();
      c.globalAlpha = ease(u * 2.4);
      c.translate(centerX, centerY + 84 * (1 - round));
      c.scale(pop, pop);
      c.rotate((1 - u) * -0.17);
      const r = diameter / 2;
      c.shadowColor = '#34260f30';
      c.shadowBlur = 35;
      c.shadowOffsetY = 14;
      dot(c, 0, 0, r + 19, '#fffdfa');
      c.shadowColor = 'transparent';
      dot(c, 0, 0, r + 10, colors.past);
      dot(c, 0, 0, r + 5, '#fffdfa');
      c.beginPath();
      c.arc(0, 0, r - 6, 0, 2 * Math.PI);
      c.clip();
      place(c, opt.portrait(), -r, -r, 2 * r, 2 * r);
      c.restore();
    }
    for (let k = 0; k < 7; k++) {
      const step = clamp((time - (0.42 + 0.025 * k)) / 0.75),
        arc = [-2.88, -2.59, -2.3, -1.13, -0.85, -0.56, -0.29][k];
      if (step <= 0 || step >= 1) continue;
      const inner = diameter / 2 + 27 + ease(step) * 79;
      const outer = inner + Math.sin(step * Math.PI) * (k % 2 === 0 ? 39 : 56);
      const ray = (dist) => [centerX + Math.cos(arc) * dist, centerY + Math.sin(arc) * dist];
      c.save();
      c.globalAlpha = Math.sin(step * Math.PI);
      stroke(c, ...ray(inner), ...ray(outer), k % 2 === 0 ? traceColor : colors.past, 10);
      c.restore();
    }
    const show = ease((time - 0.34) / 0.46);
    if (show > 0 && handle) {
      c.save();
      c.globalAlpha = show;
      caption(c, handle, centerX, headY + 40 * (1 - show), colors.ink, fontString('Manrope', 800, nameSize));
      const pen = ease((time - 0.74) / 0.6);
      if (pen > 0) {
        const x0 = centerX - 131,
          y0 = headY + nameSize * 0.82;
        c.strokeStyle = traceColor;
        c.lineWidth = 9;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(x0, y0);
        for (let m = 1; m <= Math.ceil(100 * pen); m++) {
          const v = m / 100;
          c.lineTo(x0 + v * 262, y0 - 10 * Math.sin(v * 2.5) + 6 * v);
        }
        c.stroke();
      }
      c.restore();
    }
    const a = ease((time - 0.46) / 0.59),
      fs = tall ? 62 : 55,
      mark = tall ? 81 : 73;
    c.save();
    c.font = fontString('Manrope', 800, fs);
    const width = c.measureText('albums.ink').width;
    const off = centerX - width / 2 - mark * 0.61;
    const travel = ease(time / 0.94);
    const xx = play.x + (off + mark * 0.5 - play.x) * travel,
      yy = play.y + (brandY - play.y) * travel - 140 * Math.sin(Math.PI * travel);
    if (a > 0) {
      c.globalAlpha = a;
      caption(
        c,
        'albums.ink',
        off + mark + 16,
        brandY + (1 - a) * 14,
        colors.ink,
        fontString('Manrope', 800, fs),
        'left'
      );
    }
    c.globalAlpha = 1;
    brand(
      c,
      xx,
      yy,
      54 + (mark - 54) * travel,
      -0.41 * Math.sin(Math.PI * travel) +
        0.08 * Math.sin(7.4 * time) * Math.sin(Math.PI * ease((time - 0.93) / 0.55))
    );
    c.restore();
  }
  function draw(t) {
    c.save();
    c.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    if (t < duration) story(clamp(t, 0, duration));
    else finish(t - duration);
    lastScene = t >= duration;
    c.restore();
    return lastScene;
  }
  function dispose() {
    for (const obj of [...pp.values(), ...cached.values()]) obj.canvas.width = 1;
    bg.width = outro.width = 1;
    pp.clear();
    cached.clear();
  }
  return { draw, dispose, g, title };
}
