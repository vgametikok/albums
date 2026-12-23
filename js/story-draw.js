import { COLORS, clamp, ease } from './story-layout.js?v=ink261223c';
export function box(c, x, y, w, h, r = 0) {
  c.beginPath();
  c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}
export function paint(c, x, y, w, h, r, color) {
  if (w <= 0 || h <= 0) return;
  box(c, x, y, w, h, r);
  c.fillStyle = color;
  c.fill();
}
export function dot(c, x, y, r, color) {
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fillStyle = color;
  c.fill();
}
export function stroke(c, x, y, x1, y1, color, w) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x1, y1);
  c.lineCap = 'round';
  c.lineWidth = w;
  c.strokeStyle = color;
  c.stroke();
}
export function place(c, p, x, y, w, h, fit = false) {
  const s = (fit ? Math.min : Math.max)(w / p.w, h / p.h);
  if (fit) {
    c.drawImage(p.img, p.x, p.y, p.w, p.h, x + (w - p.w * s) / 2, y + (h - p.h * s) / 2, p.w * s, p.h * s);
    return;
  }
  const sx = clamp((p.focusX ?? 0.5) * p.w - w / (s * 2), 0, Math.max(0, p.w - w / s));
  const sy = clamp((p.focusY ?? 0.5) * p.h - h / (s * 2), 0, Math.max(0, p.h - h / s));
  c.drawImage(p.img, p.x + sx, p.y + sy, w / s, h / s, x, y, w, h);
}
// Operate on a tiny scratch copy only. Blur even on older iOS canvas implementations.
export function softened(make, p, w, h) {
  const sw = Math.max(2, Math.round(w / 10)),
    sh = Math.max(2, Math.round(h / 10));
  const tmp = make(sw, sh),
    ctx = tmp.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#172824';
  ctx.fillRect(0, 0, sw, sh);
  place(ctx, p, 0, 0, sw, sh);
  let id;
  try {
    id = ctx.getImageData(0, 0, sw, sh);
  } catch {
    // Some signed media are display-only. Downscale then smooth them without
    // reading pixels or sending a second request with different credentials.
    const small = make(10, 8);
    small.getContext('2d').drawImage(tmp, 0, 0, 10, 8);
    ctx.drawImage(small, 0, 0, sw, sh);
    return tmp;
  }
  const a = id.data,
    b = new Uint8ClampedArray(a.length);
  const radius = Math.max(3, Math.round(Math.max(sw, sh) * 0.055));
  function blur(input, out, length, lines, xStep, yStep) {
    for (let j = 0; j < lines; j++)
      for (let k = 0; k < 4; k++) {
        const row = j * yStep + k;
        let sum = 0;
        for (let i = -radius; i <= radius; i++) sum += input[row + clamp(i, 0, length - 1) * xStep];
        for (let i = 0; i < length; i++) {
          out[row + i * xStep] = sum / (2 * radius + 1);
          sum +=
            input[row + Math.min(length - 1, i + radius + 1) * xStep] -
            input[row + Math.max(0, i - radius) * xStep];
        }
      }
  }
  for (let n = 0; n < 3; n++) {
    blur(a, b, sw, sh, 4, sw * 4);
    blur(b, a, sh, sw, sw * 4, 4);
  }
  ctx.putImageData(id, 0, 0);
  return tmp;
}
export function mainImage(make, p, geom) {
  const [, , w, h, r] = geom.hero;
  const canvas = make(w, h),
    c = canvas.getContext('2d');
  box(c, 0, 0, w, h, r);
  c.clip();
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  if (!geom.fill) {
    const soft = softened(make, p, w, h);
    c.drawImage(soft, 0, 0, w, h);
    c.fillStyle = 'rgba(7,15,20,.32)';
    c.fillRect(0, 0, w, h);
    place(c, p, 0, 0, w, h, true);
  } else {
    c.fillStyle = '#172720';
    c.fillRect(0, 0, w, h);
    place(c, p, 0, 0, w, h);
  }
  return canvas;
}
function sprig(c, x, y) {
  c.save();
  c.translate(x, y);
  c.rotate(0.54);
  c.beginPath();
  c.moveTo(0, 16);
  c.quadraticCurveTo(3, 5, 0, -13);
  c.stroke();
  for (const y of [3, -5]) {
    c.beginPath();
    c.moveTo(1, y + 1);
    c.bezierCurveTo(-10, y - 1, -10, y - 10, -9, y - 10);
    c.quadraticCurveTo(-1, y - 8, 1, y + 1);
    c.stroke();
    c.beginPath();
    c.moveTo(1, y + 4);
    c.quadraticCurveTo(10, y + 1, 10, y - 5);
    c.quadraticCurveTo(3, y - 4, 1, y + 4);
    c.stroke();
  }
  c.restore();
}
export function paper(c, theme, w, h, end = false) {
  const color = COLORS[theme];
  c.fillStyle = end ? color.wash : color.paper;
  c.fillRect(0, 0, w, h);
  if (['black', 'white'].includes(theme)) return;
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (theme === 'sea') {
    c.lineWidth = 2;
    c.strokeStyle = '#145979';
    c.globalAlpha = 0.105;
    for (let j = -1; j < h / 87 + 1; j++)
      for (let i = -1; i < w / 141 + 1; i++) {
        const x = i * 141 + (j % 2) * 69,
          y = j * 87 + 28;
        for (let k = 0; k < 2; k++) {
          c.beginPath();
          c.moveTo(x, y + 8 * k);
          c.bezierCurveTo(x + 10, y - 11 + k * 8, x + 19, y + 11 + k * 8, x + 31, y + k * 8);
          c.bezierCurveTo(x + 41, y - 11 + k * 8, x + 51, y + 11 + k * 8, x + 61, y + k * 8);
          c.stroke();
        }
      }
  } else if (theme === 'apricot') {
    c.lineWidth = 2.7;
    c.strokeStyle = '#bc562a';
    c.globalAlpha = 0.16;
    for (let j = -1; j < h / 100 + 1; j++)
      for (let i = -1; i < w / 155 + 1; i++) {
        const x = i * 155 + (j % 2) * 77 + 16,
          y = j * 100 + 42;
        for (let m = 0; m < 8; m++) {
          const dx = Math.cos(m * Math.PI * 0.25),
            dy = Math.sin(m * Math.PI * 0.25);
          stroke(c, x + dx * 8, y + dy * 8, x + dx * 16, y + dy * 16, '#b24a28', 2.8);
        }
        dot(c, x, y, 3, '#b24a28');
        dot(c, x + 58, y + 25, 2.6, '#b24a28');
      }
  } else if (theme === 'fern') {
    c.lineWidth = 2.1;
    c.strokeStyle = '#315737';
    c.globalAlpha = 0.125;
    for (let j = -1; j < h / 93 + 1; j++)
      for (let i = -1; i < w / 124 + 1; i++) sprig(c, i * 124 + (j % 2) * 62, j * 93 + 32);
  }
  c.restore();
}
// Render the mark as vectors. Same construction as albums.ink/icon.svg.
export function brand(c, x, y, size, rotation = 0) {
  c.save();
  c.translate(x, y);
  c.rotate(rotation);
  c.scale(size / 48, size / 48);
  c.translate(-24, -24);
  c.beginPath();
  c.moveTo(2, 11);
  c.quadraticCurveTo(1, 5, 7, 4);
  c.lineTo(27, 1);
  c.quadraticCurveTo(33, 0, 34, 6);
  c.lineTo(38, 32);
  c.quadraticCurveTo(39, 38, 33, 39);
  c.lineTo(13, 42);
  c.quadraticCurveTo(7, 43, 6, 37);
  c.closePath();
  c.fillStyle = '#ff9972';
  c.fill();
  c.translate(28, 26.5);
  c.rotate(Math.PI / 30);
  c.translate(-28, -26.5);
  paint(c, 11, 7, 34, 39, 6, '#df3e20');
  dot(c, 34, 18, 4, '#fffdf8');
  c.beginPath();
  c.moveTo(16, 35);
  c.lineTo(24, 21);
  c.quadraticCurveTo(24.8, 19.6, 25.7, 21);
  c.lineTo(30.8, 29);
  c.lineTo(33.6, 25.4);
  c.quadraticCurveTo(34.5, 24.3, 35.4, 25.5);
  c.lineTo(40, 35);
  c.closePath();
  c.fillStyle = '#fffdf8';
  c.fill();
  c.restore();
}
export function caption(c, s, x, y, color, font, align = 'center') {
  c.save();
  c.font = font;
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  const m = c.measureText(s);
  c.fillText(s, x, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  c.restore();
}
export function makeThumb(make, p, size) {
  const can = make(size, size),
    c = can.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.fillStyle = '#152f26';
  c.fillRect(0, 0, size, size);
  place(c, p, 0, 0, size, size);
  return can;
}
export function thumbnail(c, pic, cx, cy, size, active, palette) {
  const s = size + active * 9,
    r = s * 0.205,
    x = cx - s / 2,
    y = cy - s / 2;
  c.save();
  c.shadowOffsetY = 6;
  c.shadowBlur = 20;
  c.shadowColor = 'rgba(0,0,0,.21)';
  paint(c, x - 2, y - 2, s + 4, s + 4, r + 2, palette.paper);
  c.shadowColor = 'transparent';
  if (active > 0.001) {
    c.globalAlpha = active;
    paint(c, x - 4, y - 4, s + 8, s + 8, r + 4, palette.past);
    c.globalAlpha = 1;
  }
  const pad = 8 + active * 3;
  paint(c, x + active * 4, y + active * 4, s - active * 8, s - active * 8, r - active * 4, '#fffdf8');
  box(c, x + pad, y + pad, s - 2 * pad, s - 2 * pad, r - pad + 1);
  c.clip();
  c.drawImage(pic, x + pad, y + pad, s - 2 * pad, s - 2 * pad);
  c.restore();
}
