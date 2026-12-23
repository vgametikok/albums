// Главная: лента рекомендаций альбомов + режим поиска (?q=).
import { sb, currentUser, isGuest } from './sb.js?v=ink261223f';
import { CATEGORIES } from './config.js?v=ink261223f';
import {
  el, $, clear, mountShell, albumCard, skeletonGrid, signUrls, emptyState,
  avatarImg, icon, t, catLabel, proSet,
} from './ui.js?v=ink261223f';
import { observeImpressions } from './stats.js?v=ink261223f';

const app = $('#app');
const PAGE = 24;
const phone = matchMedia('(max-width: 720px)');

// Альбомы, скрытые ТОЛЬКО из ленты главной (все вкладки: «Для вас», «В тренде»,
// «Свежее» и категории). В профиле автора, по прямой ссылке и в поиске они
// остаются. Флага «не в ленту» в базе нет (hidden_at — модерация, прячет
// альбом везде), поэтому список ведётся здесь. Добавить — вписать id альбома
// (из адреса album.html?id=…) с комментарием, чей и какой.
const FEED_HIDE = new Set([
  '0bc7d74c-cc94-4409-acf4-5b0c1bbf6631', // «Chole Bhature» — Mohd Kaif (@kaifkhanlte)
  '1ff670a7-bb3b-44dd-90c7-fc8a8ec01b28', // «Cat» — Mohd Kaif (@kaifkhanlte)
]);
// Берём с запасом на размер списка, чтобы после фильтра страница была полной.
const LIMIT = PAGE + FEED_HIDE.size;

// Cloudflare can serve the same pre-rendered recommendations for several
// visits. Hydrate that particular snapshot once per tab. A reload, even
// with storage disabled, must request a new order. Keep it for every page.
const ssrSeed = $('#feed-ssr')?.dataset.seed;
const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
let hydrate = !reload && /^[a-z0-9]{1,16}$/.test(ssrSeed || '');
let previousTop;
try {
  previousTop = sessionStorage.getItem('feedTop');
  if (hydrate && sessionStorage.getItem('feedSnapshot') === ssrSeed) hydrate = false;
  if (ssrSeed) sessionStorage.setItem('feedSnapshot', ssrSeed);
} catch { hydrate = false; }
const seed = hydrate ? ssrSeed : Math.random().toString(36).slice(2, 12);

let category = null, offset = 0, loading = false, done = false, grid = null;

// Режим ленты: for-you (персональная), trending (в тренде), fresh (как было — всё подряд).
let mode = 'for-you';
try {
  const saved = localStorage.getItem('feedMode');
  if (['for-you', 'trending', 'fresh'].includes(saved)) mode = saved;
} catch { /* storage disabled */ }
let trendPeriod = 'week';

(async function main() {
  await mountShell('home');
  const q = (new URLSearchParams(location.search).get('q') || '').trim().slice(0,120);
  const head = $('#home-event');
  // The edge renderer wraps this section and the first recommendation.
  // The hydrated grid includes that same album, so keep just the heading.
  $('#feed-ssr-feat')?.replaceWith(head);
  head.querySelectorAll('[data-i18n]').forEach(n => { n.textContent = t(n.dataset.i18n); });
  const input = el('input', { type:'search', name:'q', maxlength:120, value:q,
    placeholder:t('search_ph'), 'aria-label':t('search_ph') });
  head.append(el('form', { class:'community-search', role:'search', action:'/social/', method:'get',
    onsubmit:e=>{
      e.preventDefault();
      const value = input.value.trim();
      if (value || q) location.assign('/social/' + (value ? '?q=' + encodeURIComponent(value) : ''));
      else input.focus();
    } }, input,
    el('button', { type:'submit', 'aria-label':t('st_src_search') }, icon('search',21))));
  if (q) {
    head.querySelector('p').replaceChildren(el('a', { href:'/social/' }, '← ',t('back_to_feed')));
    return renderSearch(q);
  }
  if (reload && !location.hash) {
    history.scrollRestoration = 'manual';
    window.scrollTo({ top:0, behavior:'instant' });
  }
  renderFeed();
  if (currentUser() && !isGuest()) {
    const { data } = await sb.from('albums').select('id').eq('author_id', currentUser().id)
      .eq('is_event', false).is('event_source_id', null).is('published_at', null)
      .order('updated_at', { ascending:false }).limit(1);
    if (data?.length) head.firstElementChild.append(el('a', {
      class:'continue-album', href:'/editor.html?id=' + encodeURIComponent(data[0].id),
    }, t('draft_resume'), icon('chevR',15)));
  }
})();

const wide = (n) => { n.style.gridColumn = '1 / -1'; return n; };

function renderFeed() {
  let revision = 0;
  const tabs = el('div', { class: 'view-toggle feed-tabs' });
  const chips = el('div', { class: 'chips feed-filters' });
  grid = el('div', { class: 'grid album-stream' });
  const sentinel = el('div', { style: 'height:1px' });

  const drawTabs = () => {
    clear(tabs);
    [['for-you', t('feed_for_you')], ['trending', t('feed_trending')], ['fresh', t('feed_fresh')]]
      .forEach(([m, label]) => tabs.appendChild(el('button', {
        class: mode === m ? 'on' : '', 'data-mode': m, 'aria-pressed':String(mode === m),
        onclick: () => { if (mode !== m) { mode = m; try { localStorage.setItem('feedMode', m); } catch { /* optional */ } reset(); } },
      }, label)));
  };

  const drawChips = () => {
    clear(chips);
    // в трендах — переключатель периода; в «свежем» — категории;
    // в «для вас» чипов нет: категории учитываются рекомендациями сами
    if (mode === 'trending') {
      [['week', t('period_week')], ['month', t('period_month')]].forEach(([p, label]) =>
        chips.appendChild(el('button', {
          'aria-pressed':String(trendPeriod === p), class: 'chip' + (trendPeriod === p ? ' on' : ''),
          onclick: () => { trendPeriod = p; reset(); },
        }, label)));
      return;
    }
    if (mode !== 'fresh') return;
    [null, ...CATEGORIES].forEach(c => {
      chips.appendChild(el('button', {
        'aria-pressed':String(category === c), class: 'chip' + (category === c ? ' on' : ''),
        onclick: () => { category = c; reset(); },
      }, catLabel(c)));
    });
  };
  drawTabs();
  drawChips();

  const shown = new Set();
  const pre = (mode === 'for-you' && hydrate && $('#feed-ssr')) || skeletonGrid(6);
  pre.classList.add('album-stream');
  app.replaceChildren(tabs, chips, pre, grid, sentinel);

  function reset() {
    ++revision;
    offset = 0;
    done = loading = false;
    pre.remove();
    clear(grid);
    shown.clear();
    drawTabs();
    drawChips();
    load();
  }

  async function load() {
    if (loading || done) return;
    const rev = revision;
    loading = true;
    grid.setAttribute('aria-busy','true');
    try {
      const { data, error } = await (mode === 'trending'
        ? sb.rpc('trending_albums', { p_period: trendPeriod, p_limit: 48 + FEED_HIDE.size })
        : mode === 'for-you'
          ? sb.rpc('feed_recommended', { p_seed: seed, p_limit: LIMIT, p_offset: offset })
          : sb.rpc('feed_albums', { p_seed: seed, p_category: category, p_limit: LIMIT, p_offset: offset }));
      if (rev !== revision) return;
      if (error) throw error;

      const raw = data || [];
      const batch = new Map();
      for (const a of raw) {
        if (!FEED_HIDE.has(a.id) && !shown.has(a.id)) batch.set(a.id, a);
      }
      const rows = [...batch.values()];
      // A highly ranked album can win again even with a new seed. Keep
      // all the recommendations and give the next one the first slot.
      if (!offset && mode === 'for-you' && rows.length > 1 && rows[0].id === previousTop) {
        rows.push(rows.shift());
      }
      const { urls, options } = await prepareCards(rows);
      if (rev !== revision) return;
      pre.remove();
      done = mode === 'trending' || raw.length < LIMIT;
      offset += raw.length;
      if (mode === 'for-you' && !shown.size && rows.length) {
        try { sessionStorage.setItem('feedTop', rows[0].id); } catch { /* optional */ }
      }
      rows.forEach(a => {
        grid.appendChild(albumCard(a, urls, options));
        shown.add(a.id);
      });
      if (!grid.childElementCount && done) {
        grid.append(wide(emptyState(t('feed_empty_title'), t('feed_empty_text'))));
      }
      observeImpressions(app);
    } catch {
      if (rev !== revision) return;
      pre.remove();
      done = true;
      const retry = el('button', { class:'btn btn-ghost', onclick:() => {
        notice.remove();
        done = false;
        load();
      } }, t('net_error_retry'));
      const notice = wide(emptyState(t('feed_error'), '', retry));
      grid.append(notice);
    } finally {
      if (rev === revision) {
        loading = false;
        grid.removeAttribute('aria-busy');
        if (!done && sentinel.getBoundingClientRect().top < innerHeight + 600) load();
      }
    }
  }
  // IntersectionObserver + scroll-фолбэк (в throttled-окружениях IO не срабатывает).
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) load(); }, { rootMargin: '600px' });
  io.observe(sentinel);
  addEventListener('scroll', () => {
    if (innerHeight + scrollY > document.body.offsetHeight - 900) load();
  }, { passive: true });

  load();
}

// Recommendations and Fresh include descriptions. Trending and search
// omit that column. Fetch only the already-visible IDs, under album RLS,
// in one optional request. A missing caption must never block the feed.
async function descriptions(rows) {
  const missing = rows.filter(a => a.description === undefined);
  if (!missing.length) return;
  try {
    const { data } = await sb.from('albums').select('id,description')
      .in('id', missing.map(a => a.id)).not('published_at','is',null).is('hidden_at',null);
    const byId = new Map((data || []).map(a => [a.id, a.description]));
    for (const row of missing) row.description = byId.get(row.id);
  } catch { /* titles and authors are still useful offline */ }
}

async function prepareCards(rows) {
  const single = phone.matches;
  const paths = rows.flatMap(a => single ? [a.cover_path || a.thumb1_path || a.thumb2_path]
    : [a.cover_path, a.thumb1_path, a.thumb2_path]);
  const [urls, pro] = await Promise.all([
    signUrls(paths), proSet(rows.map(a => a.author_username)), descriptions(rows),
  ]);
  if (single) {
    const fallback = rows.filter(a => !urls[a.cover_path || a.thumb1_path || a.thumb2_path])
      .flatMap(a => [a.thumb1_path, a.thumb2_path]);
    if (fallback.some(Boolean)) Object.assign(urls, await signUrls(fallback));
  }
  return { urls, options:{ pro, single, feed:true } };
}

async function renderSearch(q) {
  clear(app).append(
    el('h2', { style: 'overflow-wrap:anywhere;font-size:24px;font-weight:800;letter-spacing:-.02em;margin:8px 0 24px', text: t('search_title', { q }) }),
    skeletonGrid(4));

  const { data, error } = await sb.rpc('search_all', { p_q: q });
  if (error) { clear(app).appendChild(emptyState(t('search_failed'), error.message || '')); return; }

  const albums = data?.albums || [], people = data?.people || [];
  clear(app).appendChild(el('h2', {
    style: 'overflow-wrap:anywhere;font-size:24px;font-weight:800;letter-spacing:-.02em;margin:8px 0 24px', text: t('search_title', { q }),
  }));

  if (people.length) {
    const pro = await proSet(people.map(p => p.username));
    app.appendChild(el('div', { class: 'section-head' }, el('h2', { text: t('search_people') })));
    const row = el('div', { class: 'grid' });
    people.forEach(p => row.appendChild(el('a', {
      class: 'side-card', href: `/profile.html?u=${encodeURIComponent(p.username)}`,
      style: 'display:flex;gap:14px;align-items:center',
    },
      avatarImg(p.avatar, p.name, 52, pro.has(p.username)),
      el('div', { style: 'min-width:0' },
        el('div', { style: 'font-size:17px;font-weight:700', text: p.name || p.username }),
        el('div', { class: 'card-sub', text: '@' + p.username })))));
    app.appendChild(row);
  }

  app.appendChild(el('div', { class: 'section-head' }, el('h2', { text: t('search_albums') })));
  if (!albums.length) {
    app.appendChild(emptyState(t('search_no_albums'), t('search_try_other')));
    return;
  }
  const rows = albums.map(a => ({ ...a, thumb1_path:a.thumb1, thumb2_path:a.thumb2 }));
  const { urls, options } = await prepareCards(rows);
  const g = el('div', { class: 'grid album-stream' });
  rows.forEach(a => g.appendChild(albumCard(a, urls, options)));
  app.appendChild(g);
}
