// QR-код общего альбома. Рисуем в SVG, а не в canvas: код печатают на табличке
// у входа в зал, и вектор одинаково чёток и на экране телефона, и на бумаге.
//
// Оставляем всю коррекцию H на блики и повреждения при печати. Наложение
// плашки в центре мешало сканировать часть кодов в зависимости от ссылки.
import qrcode from './vendor/qrcode.js?v=ink261223f';

const NS = 'http://www.w3.org/2000/svg';

/** Чистый QR с четырьмя светлыми модулями со всех сторон. */
export function qrSvg(text, size = 240) {
  const quiet = 4;
  const qr = qrcode(0, 'H');
  qr.addData(text);
  qr.make();

  const n = qr.getModuleCount();
  const total = n + quiet * 2;

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('xmlns', NS);
  svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR');

  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', String(total));
  bg.setAttribute('height', String(total));
  bg.setAttribute('fill', '#fff');
  svg.appendChild(bg);

  // Одним path вместо тысячи <rect>: узел легче и печатается без швов между
  // соседними модулями.
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#141414');
  svg.appendChild(path);

  return svg;
}

/** Тот же QR отдельным файлом — чтобы отправить в чат или отдать в печать. */
export function qrDownload(text, filename = 'album-qr.svg', size = 1024) {
  const svg = qrSvg(text, size);
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
