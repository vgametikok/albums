// Ephemeral guest album. Files never leave this tab. Decode a single original
// at a time and keep only small previews, even for a large camera-roll selection.
import { el, t } from './ui.js?v=ink261223c';

const max = 12;
const limits = { 'image/jpeg': [255, 216, 255], 'image/png': [137, 80, 78, 71, 13, 10, 26, 10], 'image/webp': [82, 73, 70, 70] };

async function preview(file) {
  const sig = limits[file.type];
  if (!sig || !file.size || file.size > 12 * 1024 * 1024) throw new Error('type');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!sig.every((b, i) => b === bytes[i]) ||
      (file.type === 'image/webp' && String.fromCharCode(...bytes.slice(8)) !== 'WEBP')) throw new Error('file');
  const url = URL.createObjectURL(file);
  try {
    const probe = new Image();
    probe.src = url;
    await probe.decode();
    const w = probe.naturalWidth, h = probe.naturalHeight;
    if (!w || !h || w * h > 64000000) throw new Error('resolution');
    const scale = Math.min(1, 720 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(probe, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .87));
    if (!blob) throw new Error('image');
    return URL.createObjectURL(blob);
  } finally { URL.revokeObjectURL(url); }
}

export function wireDemo() {
  const root = el('dialog', { class: 'demo', 'aria-labelledby': 'demo-title' });
  document.body.append(root);
  const items = el('div', { class: 'demo-grid' });
  const status = el('p', { class: 'demo-status', role: 'status', 'aria-live': 'polite' });
  const hide = new Set(), photos = new Map();
  let host = false, example = false, generation = 0, next = 4, busy = false;

  const file = el('input', { type: 'file', multiple: true, accept: Object.keys(limits).join(','), hidden: true, 'aria-label': t('batch_add') });
  const add = el('button', { class: 'action main-action', type: 'button', onclick: () => file.click() }, '+ ' + t('batch_add'));
  const sample = el('button', { class: 'action alt-action', type: 'button', onclick: () => {
    example = true;
    switchView(false);
  } }, t('sample_photo'));
  const controls = el('div', { class: 'demo-add' }, file, add, sample);
  const guestBtn = el('button', { type: 'button', onclick: () => switchView(false) }, t('guest_view'));
  const hostBtn = el('button', { type: 'button', onclick: () => switchView(true) }, t('host_view'));
  const reset = el('button', { type: 'button', class: 'demo-reset', onclick: () => { clear(); switchView(false); guestBtn.focus(); } }, t('demo_reset'));
  const close = el('button', { type: 'button', class: 'demo-x', 'aria-label': t('req_close'), onclick: dismiss }, '×');
  const hint = el('p', { class: 'demo-disclaimer' }, t('demo_notice'));
  root.append(
    el('div', { class: 'demo-head' }, el('h2', { id: 'demo-title' }, t('demo_album')), reset, close),
    el('div', { class: 'demo-views', role: 'group', 'aria-label': t('demo_album') }, guestBtn, hostBtn),
    status, controls, hint, items,
    el('a', { class: 'action demo-own', href: '#buy', onclick: dismiss }, t('see_prices'), ' →')
  );

  function clear() {
    generation++;
    for (const url of photos.values()) URL.revokeObjectURL(url);
    photos.clear();
    hide.clear();
    example = busy = false;
    next = 4;
    items.replaceChildren();
    file.value = '';
  }

  function paint() {
    items.replaceChildren();
    const order = [...photos.keys(), ...(example ? [3] : []), 0, 1, 2];
    for (const i of order) {
      if (!host && hide.has(i)) continue;
      const label = t('file_number', { n: i + 1 });
      const thumb = photos.has(i)
        ? el('img', { src: photos.get(i), alt: label, class: 'demo-upload' })
        : el('span', { class: 'moment photo-' + i, role: 'img', 'aria-label': label });
      const cell = el('div', { class: 'demo-cell' }, thumb);
      if (host) {
        const toggle = el('button', { type: 'button' });
        function sync() {
          const off = hide.has(i);
          cell.classList.toggle('masked', off);
          toggle.textContent = t(off ? 'demo_show' : 'demo_hide');
          toggle.setAttribute('aria-label', toggle.textContent + ' · ' + label);
        }
        toggle.onclick = () => {
          if (hide.has(i)) hide.delete(i); else hide.add(i);
          sync();
          status.textContent = hide.has(i) ? t('demo_hidden') : t('demo_manage');
        };
        sync();
        cell.append(toggle);
      } else if (photos.has(i)) {
        const remove = el('button', { type: 'button', class: 'demo-delete', 'aria-label':t('remove')+' · '+label, disabled:busy }, '×');
        remove.onclick = () => {
          if (busy) return;
          URL.revokeObjectURL(photos.get(i));
          photos.delete(i);
          switchView(false);
          add.focus({preventScroll:true});
        };
        cell.append(remove);
      }
      items.append(cell);
    }
    if (!items.children.length) items.append(el('p', { class: 'demo-empty' }, t('demo_empty')));
  }

  function switchView(asHost) {
    host = asHost;
    hostBtn.setAttribute('aria-pressed', String(host));
    guestBtn.setAttribute('aria-pressed', String(!host));
    controls.hidden = host || photos.size >= max;
    add.disabled = sample.disabled = busy;
    sample.hidden = example;
    status.textContent = host ? t('demo_manage') : busy ? t('batch_busy') :
      photos.size >= max ? t('batch_full',{max}) :
      photos.size ? t('batch_ready', { n: photos.size, max }) : example ? t('demo_success') : t('batch_pick', { max });
    paint();
  }

  file.onchange = async () => {
    if (busy || !file.files?.length) return;
    const chosen = Array.from(file.files).slice(0, max - photos.size);
    file.value = '';
    const id = ++generation;
    busy = true;
    switchView(host);
    let failed = 0;
    for (const photo of chosen) {
      if (id !== generation || !root.open) return;
      try {
        const url = await preview(photo);
        if (!root.open || id !== generation) { URL.revokeObjectURL(url); return; }
        photos.set(next++, url);
      } catch { failed++; }
    }
    if (id !== generation || !root.open) return;
    busy = false;
    switchView(host);
    if (failed) status.textContent = (failed === chosen.length ? '' : t('batch_skipped',{n:failed})+' ') + t('demo_error');
  };
  root.addEventListener('click', e => {
    if (e.target !== root) return;
    const rect = root.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) dismiss();
  });
  // The native close event is queued for a later frame. Release images
  // before following the pricing link or allowing a rapid reopen.
  function dismiss() {
    clear();
    if (root.open) root.close();
    if (location.hash === '#demo') history.replaceState(null, '', location.pathname + location.search);
  }
  root.addEventListener('cancel', e => {
    e.preventDefault();
    dismiss();
  });
  root.addEventListener('close', () => {
    // Also handle native or programmatic dismissals outside these controls.
    if (!root.open && (photos.size || busy || items.childElementCount)) dismiss();
  });
  function syncHash() {
    if (location.hash === '#demo') {
      if (!root.open) {
        if (photos.size || busy || items.childElementCount) clear();
        switchView(false);
        root.showModal();
        guestBtn.focus({ preventScroll: true });
        root.scrollTop = 0;
      }
    } else if (root.open) dismiss();
  }
  addEventListener('hashchange', syncHash);
  addEventListener('pagehide', dismiss);
  addEventListener('pageshow', syncHash);
  syncHash();
}
