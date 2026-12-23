// Страница дозагрузки в событийный альбом: перешёл по ссылке — добавил свои фото.
//
// Намеренно проще редактора: гость не правит альбом, не видит чужих приватных
// файлов и не может удалить чужое. Всё, что он делает, — кладёт своё и видит,
// что уже положил.
//
// Входить не обязательно: «Продолжить без входа» создаёт анонимную сессию,
// файлы ложатся в альбом без подписи. После загрузки предлагаем войти — тогда
// файлы можно забрать себе (guest_claim_start/finish) и, по желанию, подписать.
// Зарегистрированный участник сам выбирает, как подписывать: своим именем или
// анонимно (album_media.anon).
import { sb, isAuthed, isGuest, currentUser, signInAnonymously, signIn, isNetworkError } from './sb.js?v=ink261223d';
import {
  el, $, clear, mountShell, signUrls, toast, showLogin, emptyState, icon, t, thumbEl, dur, avatarImg,
  modal, rejectedBadge,
} from './ui.js?v=ink261223d';
import { resumeInvitation } from './auth-return.js?v=ink261223d';
import { uploadMedia, kindOf } from './upload.js?v=ink261223d';

const app = $('#app');
let token;

const CLAIM_KEY = 'albumsClaim';        // {code, pub, ts, album} — переезд гостевых файлов после входа
const AS_ANON_KEY = 'joinAsAnon';       // выбор подписи зарегистрированного участника
const SAT_HIDE_KEY = 'albumsSatHide';   // sessionStorage: гость закрыл карточку «сохраните себе»

let info = null;      // ответ album_invite_peek
let mine = [];        // мои файлы в этом альбоме
let busy = 0;
let satAlbumId = null; // альбом-спутник вызывающего (ответ event_satellite_sync)

(async function main() {
  // focused: гость пришёл по QR за одним делом — загрузить фото. Нижняя
  // панель ему только мешает (см. mountShell).
  await mountShell('join', { focused: true });
  token = resumeInvitation();
  document.title = t('join_title') + ' — Albums';

  if (!token) { app.appendChild(emptyState(t('join_bad_link'), t('join_bad_link_text'))); return; }

  const { data, error } = await sb.rpc('album_invite_peek', { p_token: token });
  // Сеть и «плохая ссылка» — разные беды, и раньше обе показывались как
  // «ссылка недействительна». Человек шёл выяснять у хозяина события, что
  // тот прислал, хотя на деле до сервера просто не дошёл запрос.
  if (error && isNetworkError(error)) {
    app.appendChild(emptyState(t('net_error_title'), t('net_error_text'),
      el('button', { class: 'btn btn-primary', onclick: () => location.reload() },
        t('net_error_retry'))));
    return;
  }
  if (error || !data?.ok) {
    const reason = {
      revoked: t('join_revoked'), expired: t('join_expired'),
      used_up: t('join_used_up'), not_found: t('join_bad_link_text'),
    }[data?.reason] || t('join_bad_link_text');
    app.appendChild(emptyState(t('join_unavailable'), reason));
    return;
  }
  info = data;
  await finishClaimIfAny();
  render();
})();

/**
 * Человек загрузил как гость, а теперь вернулся уже с настоящим аккаунтом:
 * предъявляем код и забираем файлы себе. Код одноразовый, попытка — тоже:
 * при ошибке ключ выбрасываем, чтобы не дёргать RPC на каждом заходе.
 */
function rememberClaim(code, pub) {
  try {
    sessionStorage.setItem(CLAIM_KEY, JSON.stringify({ code, pub, ts: Date.now(), album: info.album_id }));
    return true;
  } catch { return false; }
}

async function finishClaimIfAny() {
  if (!isAuthed() || isGuest()) return;
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(CLAIM_KEY) || localStorage.getItem(CLAIM_KEY) || 'null');
    sessionStorage.removeItem(CLAIM_KEY);
  } catch { /* invalid claim */ }
  try { localStorage.removeItem(CLAIM_KEY); } catch { /* storage disabled */ }
  if (!saved?.code || saved.album !== info.album_id || (Date.now() - (saved.ts || 0)) > 7 * 86400e3) return;
  const { data, error } = await sb.rpc('guest_claim_finish', {
    p_code: saved.code, p_public: !!saved.pub,
  });
  if (error) { toast(t('claim_failed')); return; }
  if (data?.moved > 0) {
    // Файлы теперь его — выполняем обещание карточки: тот же кадр появляется
    // и в СОБСТВЕННОМ альбоме человека (спека internal/GUEST-LOOP-PLAN.md).
    await syncSatellite(saved.album);
    toast(satAlbumId ? t('sat_claim_done') : t('claim_done'));
  }
}

/** Доносит мои файлы события в мой альбом-спутник. Молча: это фон, не действие. */
async function syncSatellite(albumId) {
  if (!albumId) return;
  const { data, error } = await sb.rpc('event_satellite_sync', { p_event: albumId });
  if (!error && data?.album_id) satAlbumId = data.album_id;
}

async function render() {
  clear(app);

  const urls = (info.cover_path || info.cover_full)
    ? await signUrls([info.cover_full, info.cover_path]) : {};
  const cover = urls[info.cover_full] || urls[info.cover_path];

  const hero = el('div', { class: 'join-hero' });
  if (cover) hero.appendChild(el('img', { src: cover, alt: info.title }));
  hero.appendChild(el('div', { class: 'join-hero-body' },
    el('div', { class: 'kicker', text: t('join_kicker') }),
    el('h1', { class: 'join-title', text: info.title }),
    el('div', { class: 'join-owner', text: t('join_by', { name: info.owner_name || info.owner_username }) })));
  app.appendChild(hero);

  // A host may leave a welcome note. Never tell guests that authentication
  // is required when the invitation explicitly supports anonymous upload.
  const greet = (info.greeting || '').trim();
  if (greet) app.append(el('div', { class: 'join-greet' },
    el('div', { class: 'join-greet-by' },
      avatarImg(info.owner_avatar, info.owner_name, 28),
      el('span', { text: info.owner_name || info.owner_username })),
    el('div', { text: greet })));

  if (!isAuthed()) {
    const guestBtn = el('button', { class: 'btn btn-primary', style: 'width:100%' }, t('join_guest_btn'));
    const joinError = el('p', { role: 'alert', class: 'auth-error', hidden: true });
    guestBtn.onclick = async () => {
      if (guestBtn.disabled) return;
      guestBtn.disabled = true;
      joinError.hidden = true;
      try { await signInAnonymously(); location.reload(); }
      catch (err) {
        joinError.textContent = t(err?.status === 429 || err?.code === 'over_request_rate_limit'
          ? 'guest_rate' : isNetworkError(err) ? 'net_error_text' : 'signin_failed');
        joinError.hidden = false;
        guestBtn.disabled = false;
      }
    };
    app.append(el('section', { class: 'guest-choice' },
      el('h2', {}, t('guest_start')),
      el('p', {}, t('guest_no_account')),
      guestBtn, joinError,
      el('p', { class: 'muted', text: t('guest_signed') })));
    return;
  }

  // вход есть — принимаем приглашение (идемпотентно) и открываем загрузку
  const acc = await sb.rpc('album_invite_accept', { p_token: token });
  if (acc.error) {
    app.appendChild(emptyState(t('join_unavailable'), isNetworkError(acc.error) ? t('net_error_text') : t('join_bad_link_text'),
      el('button', { class: 'btn btn-ghost', onclick: () => location.reload() }, t('net_error_retry'))));
    return;
  }

  const panel = el('div', { style: 'max-width:720px;margin-top:24px' });
  app.appendChild(panel);

  // Как подписывать файлы. Гость выбора не имеет: без аккаунта подпись ставить
  // не на кого — только анонимно (до переноса после входа).
  const pendingKey = info.album_id + ':' + currentUser().id;
  let asAnon = isGuest();
  try { asAnon ||= localStorage.getItem(AS_ANON_KEY) === '1'; } catch { /* optional */ }

  if (isGuest()) {
    panel.append(el('p', { class: 'guest-anon' }, t('join_guest_hint')));
  } else {
    const wrap = el('div', { class: 'vis-opts', style: 'margin-bottom:18px' });
    [[false, t('join_as_public'), t('join_as_public_d')], [true, t('join_as_anon'), t('join_as_anon_d')]]
      .forEach(([val, ttl, sub]) => {
        const input = el('input', {
          type: 'radio', name: 'joinas', checked: val === asAnon ? 'checked' : null,
          onchange: () => {
            asAnon = val;
            try { localStorage.setItem(AS_ANON_KEY, val ? '1' : '0'); } catch { /* optional */ }
            wrap.querySelectorAll('.vis-opt').forEach(n => n.classList.toggle('on', n.contains(input)));
          },
        });
        wrap.appendChild(el('label', { class: 'vis-opt' + (val === asAnon ? ' on' : '') },
          input, el('div', {}, el('b', { text: ttl }), el('span', { text: sub }))));
      });
    panel.append(
      el('div', { class: 'label', style: 'margin-bottom:8px', text: t('join_as_label') }),
      wrap);
  }

  const fileInput = el('input', {
    type: 'file', multiple: 'multiple', class: 'hide', accept: 'image/*,video/*',
    onchange: (e) => { addFiles([...e.currentTarget.files]); e.currentTarget.value = ''; },
  });
  const drop = el('button', {
    type: 'button', class: 'drop',
    onclick: () => fileInput.click(),
    ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); },
  },
    el('span', { class: 'upload-plus' }, icon('plus', 24)),
    el('strong', { text: t('join_drop') }),
    el('span', { class: 'muted', text: t('join_drop_hint') }));

  const status = el('div', { role: 'status', class: 'muted hide', style: 'margin-top:12px;font-size:14.5px' });
  const listHost = el('div', { style: 'margin-top:24px' });

  // После удачной пачки зона загрузки сменяется на «готово»: человек у стола
  // с QR-кодом должен понять, что дело сделано и страницу можно закрывать.
  const done = el('div', { role: 'status', class: 'side-card hide', style: 'text-align:center' },
    el('div', { style: 'font-size:19px;font-weight:700', text: t('join_done_title') }),
    el('div', { class: 'muted', style: 'font-size:14.5px;margin-top:6px', text: t('join_done_text') }),
    el('button', {
      class: 'btn btn-primary', style: 'margin-top:14px',
      onclick: () => { done.classList.add('hide'); drop.classList.remove('hide'); },
    }, t('join_add_more')));

  // Сюда после загрузки встаёт либо карточка «сохраните и себе» (гостю),
  // либо ссылка на собственный альбом-спутник (вошедшему).
  const saveHost = el('div');

  // Accepting the invite grants access through can_view_album. An ordinary
  // album link never includes the secret guest invitation.
  const view = el('a', { class: 'btn btn-ghost guest-view', style: 'margin-top:14px',
    href: '/album.html?id=' + encodeURIComponent(info.album_id),
  }, t('ev_open_album'), ' →');
  panel.append(fileInput, drop, done, view, status, saveHost, listHost);
  if (isGuest()) {
    panel.append(el('button', {
      type: 'button', class: 'btn btn-ghost guest-claim', onclick: openClaimModal,
    }, t('sign_in')));
  }
  loadMine();

  async function loadMine() {
    const { data } = await sb.from('album_media')
      // звёздочка: mod_rejected (060) приходит, а до миграции запрос не падает
      .select('*,media:media_id(id,kind,storage_path,thumb_path,duration_seconds,owner_id)')
      .eq('album_id', info.album_id)
      .order('position');
    mine = (data || []).filter(r => r.media?.owner_id === currentUser().id);
    drawMine();
  }

  async function drawMine() {
    clear(listHost);
    listHost.appendChild(el('div', { class: 'section-head', style: 'margin:0 0 14px' },
      el('h2', { style: 'font-size:20px', text: t('join_yours') }),
      el('span', { class: 'muted', style: 'font-size:14.5px', text: t('join_yours_count', { count: mine.length }) })));

    if (!mine.length) {
      listHost.appendChild(el('div', { class: 'muted', text: t('join_nothing_yet') }));
      return;
    }
    const u = await signUrls(mine.flatMap(r => [r.media.thumb_path, r.media.storage_path]));
    const grid = el('div', { class: 'lib-grid' });
    mine.forEach(r => {
      const m = r.media;
      const cell = el('div', { class: 'lib-cell' });
      const node = thumbEl(m.thumb_path || m.storage_path, u[m.thumb_path] || u[m.storage_path],
        m.thumb_path ? null : m.kind);
      if (node) cell.appendChild(node);
      if (m.kind === 'video') cell.appendChild(el('div', { class: 'tag', text: dur(m.duration_seconds) || t('video_tag') }));
      // Придержанный файл: автор альбома (или модератор) ещё не показал его
      // остальным. Загрузившему честно говорим, что кадр пока ждёт одобрения.
      if (r.mod_rejected) cell.appendChild(rejectedBadge());
      if (r.is_private) {
        cell.appendChild(el('div', {
          class: 'tag', style: 'bottom:auto;top:5px;background:rgba(201,162,39,.92)',
          text: t('join_on_review'),
        }));
      }
      cell.appendChild(el('button', {
        class: 'lib-remove', 'aria-label': t('remove'),
        onclick: async () => {
          if (!confirm(t('join_remove_confirm'))) return;
          const { error } = await sb.from('album_media').delete().eq('id', r.id);
          if (error) { toast(error.message); return; }
          loadMine();
        },
      }, '×'));
      grid.appendChild(cell);
    });
    listHost.appendChild(grid);
  }

  // Незалитые файлы: на «Повторить» и для продолжения после перезагрузки.
  let failedFiles = [];
  const retryMsg = el('div', { role: 'alert', style: 'font-size:17px;font-weight:700' });
  const retryCard = el('div', { class: 'side-card hide', style: 'text-align:center;margin-top:14px' },
    retryMsg,
    el('button', {
      class: 'btn btn-primary', style: 'margin-top:12px',
      onclick: () => { const f = failedFiles; failedFiles = []; retryCard.classList.add('hide'); addFiles(f); },
    }, t('join_retry')));
  panel.insertBefore(retryCard, saveHost);

  // Предупреждаем об уходе со страницы, пока идёт загрузка.
  addEventListener('beforeunload', (e) => { if (busy > 0) { e.preventDefault(); e.returnValue = ''; } });

  // Продолжить после перезагрузки: незалитое лежит в IndexedDB этого браузера.
  pendingAll(pendingKey).then((rows) => {
    if (!rows.length) return;
    const card = el('div', { class: 'side-card', style: 'text-align:center;margin-bottom:14px' },
      el('div', { style: 'font-size:16px;font-weight:600', text: t('join_resume', { count: rows.length }) }));
    card.append(
      el('button', {
        class: 'btn btn-primary', style: 'margin-top:12px',
        onclick: () => { card.remove(); addFiles(rows.map(r => r.file)); },
      }, t('join_resume_btn')),
      el('button', {
        class: 'btn btn-ghost', style: 'margin-top:12px;margin-left:8px',
        onclick: () => { card.remove(); pendingClear(pendingKey); },
      }, t('join_resume_discard')));
    panel.insertBefore(card, drop);
  });

  async function addFiles(files) {
    if (drop.disabled || !files.length) return;
    drop.disabled = true;
    view.hidden = true;
    try { await processBatch(files); }
    catch { toast(t('upload_failed')); }
    finally { view.hidden = false; drop.disabled = false; busy = 0; status.classList.add('hide'); }
  }

  async function processBatch(files) {
    let ok = 0;
    const total = files.length;
    // Кладём пачку в IndexedDB до начала: перезагрузка не теряет файлы.
    if (busy === 0) await pendingClear(pendingKey);
    const keys = await pendingPut(pendingKey, files);
    // Хвост общей последовательности альбома: редактор держит позиции плотными
    // (0..n), гостевые файлы продолжают их. Один запрос до пачки, дальше
    // локальный инкремент. Если политика чтения не отдала чужих строк —
    // отталкиваемся от максимума среди своих.
    const { data: tail } = await sb.from('album_media')
      .select('position').eq('album_id', info.album_id)
      .order('position', { ascending: false }).limit(1);
    let pos = (tail?.[0]?.position ?? Math.max(-1, ...mine.map(r => r.position))) + 1;
    for (const [i, f] of files.entries()) {
      busy++;
      status.classList.remove('hide');
      status.textContent = `${i + 1}/${total} · ` + t('join_uploading', { name: f.name });
      try {
        if (!['photo', 'video'].includes(kindOf(f)) || !f.size || f.type === 'image/svg+xml') {
          throw new Error(t('err_unsupported', { name: f.name }));
        }
        const media = await uploadMedia(f, (stage, p) => {
          const pct = (stage === 'transcoding' && p) ? ` ${Math.round(p * 100)}%` : '';
          status.textContent = `${i + 1}/${total} · ${f.name} — ${t('stage_' + (stage === 'converting' ? 'heic' : stage === 'transcoding' ? 'video' : stage))}${pct}`;
        }, { event: true });
        const { error } = await sb.from('album_media')
          .insert({ album_id: info.album_id, media_id: media.id, position: pos++, anon: asAnon });
        if (error) throw error;
        ok++;
        pendingDel(keys[i]);
      } catch (err) {
        failedFiles.push(f);
        toast(err.message || t('upload_failed'));
      }
      busy--;
    }
    status.classList.add('hide');
    loadMine();
    if (failedFiles.length && busy === 0) {
      // Частичный сбой — не «всё готово», а «X из N» и повтор только упавших.
      retryMsg.textContent = t('join_partial', { ok, total });
      retryCard.classList.remove('hide');
      drop.classList.remove('hide');
      done.classList.add('hide');
      return;
    }
    if (ok > 0 && busy === 0) {
      drop.classList.add('hide');
      done.classList.remove('hide');
      if (isGuest()) {
        // Ненавязчиво, карточкой, а не модалкой: загрузка уже удалась, вход —
        // предложение выгоды («сохраните и себе»), а не условие.
        let dismissed = false;
        try { dismissed = sessionStorage.getItem(SAT_HIDE_KEY) === '1'; } catch { /* optional */ }
        if (!dismissed) showSaveCard();
      } else {
        // Вошедший участник: фото сразу доносятся в его альбом-спутник.
        syncSatellite(info.album_id).then(showSatLink);
      }
    }
  }

  /** Ссылка на собственный альбом с этого события — доказательство обещания. */
  function showSatLink() {
    if (!satAlbumId) return;
    clear(saveHost);
    saveHost.appendChild(el('div', { class: 'side-card', style: 'margin-top:14px;text-align:center' },
      el('div', { class: 'muted', style: 'font-size:14.5px', text: t('sat_saved') }),
      el('a', {
        class: 'btn btn-ghost btn-sm', style: 'margin-top:8px',
        href: `album.html?id=${satAlbumId}`,
      }, t('sat_open'))));
  }

  /**
   * Карточка гостю после загрузки: «войдите — эти фото сохранятся и у вас».
   * Подпись именем — по умолчанию; «остаться анонимным» — галочка. Код
   * переноса просим ДО входа: после редиректа гостевой сессии уже не будет.
   */
  function showSaveCard() {
    clear(saveHost);
    const anonCb = el('input', { type: 'checkbox' });
    const googleBtn = el('button', { class: 'btn btn-primary', style: 'width:100%' },
      t('continue_google'));
    const otherBtn = el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:8px' },
      t('sat_banner_other'));
    const start = async (btn, go) => {
      btn.disabled = true;
      const { data, error } = await sb.rpc('guest_claim_start');
      if (error || !data?.code) { toast(error?.message || t('claim_failed')); btn.disabled = false; return; }
      if (!rememberClaim(data.code, !anonCb.checked)) {
          toast(t('claim_failed'));
          btn.disabled = false;
          return;
        }
      go();
    };
    googleBtn.onclick = () => start(googleBtn, () =>
      signIn().catch(err => { toast(err.message || t('signin_failed')); googleBtn.disabled = false; }));
    otherBtn.onclick = () => start(otherBtn, () => showLogin(t('claim_signin_reason')));

    const card = el('div', { class: 'side-card', style: 'margin-top:14px;position:relative' },
      el('button', {
        class: 'btn-icon', 'aria-label': t('not_now'),
        style: 'position:absolute;top:10px;right:10px',
        onclick: () => { try { sessionStorage.setItem(SAT_HIDE_KEY, '1'); } catch { /* optional */ } card.remove(); },
      }, '×'),
      el('div', { style: 'font-size:17px;font-weight:700', text: t('sat_banner_title') }),
      el('div', { class: 'muted', style: 'font-size:14.5px;line-height:1.55;margin:6px 0 14px', text: t('sat_banner_text') }),
      googleBtn, otherBtn,
      el('label', { style: 'display:flex;gap:8px;align-items:center;font-size:14px;margin-top:12px;cursor:pointer' },
        anonCb, el('span', { class: 'muted', text: t('sat_banner_anon') })));
    saveHost.appendChild(card);
  }

  /**
   * Предложение входа гостю из верхнего баннера (уже загружал раньше).
   * Та же семантика, что в карточке после загрузки: подпись именем — по
   * умолчанию, «остаться анонимным» — галочка. Код переноса просим ДО входа:
   * после редиректа гостевой сессии уже не будет.
   */
  function openClaimModal() {
    modal((box, close) => {
      const anonCb = el('input', { type: 'checkbox' });
      const start = async (btn, go) => {
        btn.disabled = true;
        const { data, error } = await sb.rpc('guest_claim_start');
        if (error || !data?.code) { toast(error?.message || t('claim_failed')); btn.disabled = false; return; }
        if (!rememberClaim(data.code, !anonCb.checked)) {
          toast(t('claim_failed'));
          btn.disabled = false;
          return;
        }
        close();
        go();
      };
      const googleBtn = el('button', { class: 'btn btn-primary', style: 'width:100%' },
        t('continue_google'));
      googleBtn.onclick = () => start(googleBtn, () =>
        signIn().catch(err => toast(err.message || t('signin_failed'))));
      const otherBtn = el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:10px' },
        t('sat_banner_other'));
      otherBtn.onclick = () => start(otherBtn, () => showLogin(t('claim_signin_reason')));

      box.append(
        el('h2', { text: t('claim_title_idle') }),
        el('p', { text: t('sat_banner_text') }),
        googleBtn, otherBtn,
        el('label', { style: 'display:flex;gap:8px;align-items:center;font-size:14px;margin-top:12px;cursor:pointer' },
          anonCb, el('span', { class: 'muted', text: t('sat_banner_anon') })),
        // Именно «не сейчас», а не «остаться анонимом»: рядом стоит галочка
        // про анонимность В АЛЬБОМЕ, и два почти одинаковых слова про разное
        // читались бы как одно и то же.
        el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:10px', onclick: close },
          t('not_now')));
    });
  }
}

/* ---------- IndexedDB: незалитые файлы гостя (переживают перезагрузку) ---------- */
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('albums-join', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('pending', { keyPath: 'k', autoIncrement: true });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  try {
    const db = await idb();
    return await new Promise((res, rej) => {
      const x = db.transaction('pending', mode); const st = x.objectStore('pending');
      const out = fn(st); x.oncomplete = () => { db.close(); res(out?.result ?? out); };
      x.onerror = x.onabort = () => { db.close(); rej(x.error); };
    });
  } catch (_) { return null; }   // приватный режим / нет места — просто без кеша
}
async function pendingPut(tok, files) {
  const reqs = await tx('readwrite', st => files.map(f => st.add({ tok, file: f, expires: Date.now() + 86400000 })));
  return (reqs || []).map(r => r.result);
}
function pendingDel(k) { if (k != null) tx('readwrite', st => st.delete(k)); }
async function pendingAll(tok) {
  const all = await tx('readonly', st => st.getAll());
  const now = Date.now();
  const expired = (all || []).filter(r => r.expires && r.expires < now);
  if (expired.length) await tx('readwrite', st => expired.forEach(r => st.delete(r.k)));
  // Recover unfinished uploads from the previous version on the original
  // invitation only. New records use the event and signed-in guest ID.
  return (all || []).filter(r => (!r.expires || r.expires >= now) &&
    (r.tok === tok || (!r.expires && r.tok === token)));
}
async function pendingClear(tok) {
  const rows = await pendingAll(tok);
  if (rows.length) await tx('readwrite', st => rows.forEach(r => st.delete(r.k)));
}
