// The signed, idempotent capture response is the only proof of success.
// A query parameter, redirect, timeout or network error cannot prove payment.
import { sb } from './sb.js?v=ink261223c';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js?v=ink261223c';
import { initI18n, t } from './i18n.js?v=ink261223c';

await initI18n();
document.querySelectorAll('[data-i18n]').forEach(n => { n.textContent = t(n.dataset.i18n); });
function show(state) {
  document.querySelectorAll('[data-state]').forEach(n => { n.hidden = n.dataset.state !== state; });
  document.title = t('et_' + (state === 'manual' ? 'err' : state === 'loading' ? 'wait' : 'ok') + '_t') + ' — Albums.ink';
}

async function confirmOrder() {
  const orderId = new URLSearchParams(location.search).get('token');
  if (!/^[A-Z0-9]{8,32}$/i.test(orderId || '')) return false;
  const { data: { session } } = await sb.auth.getSession();
  if (!session || session.user.is_anonymous) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/paypal-webhook/capture-order`, {
      method: 'POST', signal: controller.signal, redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_KEY,
        Authorization: 'Bearer ' + session.access_token,
      },
      body: JSON.stringify({ order_id: orderId }),
    });
    return resp.ok && (await resp.json()).ok === true;
  } finally {
    clearTimeout(timer);
  }
}

show('loading');
if (await confirmOrder().catch(() => false)) {
  history.replaceState(null, '', location.pathname);
  show('ok');
} else {
  show('manual');
}
