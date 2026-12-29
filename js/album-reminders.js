// No session required. Keep the opaque token out of request URLs, browser
// history, referrals and analytics. Following a link never mutates preferences.
import { SUPABASE_URL } from './config.js?v=ink261229a';
import { initI18n, t } from './i18n.js?v=ink261229a';

await initI18n();
document.title = t('reminders_title') + ' · Albums.ink';
document.querySelector('h1').textContent = t('reminders_title');
const status = document.getElementById('message');
const button = document.querySelector('button');
let token;
function readLink() {
  token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname + location.search);
  const valid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(token);
  status.textContent = t(valid ? 'reminders_stop' : 'reminders_invalid');
  button.textContent = t('reminders_button');
  button.hidden = !valid;
  button.disabled = !valid;
}
readLink();
addEventListener('hashchange', readLink);
button.addEventListener('click', async () => {
  if (button.hidden || button.disabled) return;
  const key = token;
  button.disabled = true;
  button.textContent = t('studio_saving');
  try {
    const res = await fetch(SUPABASE_URL + '/functions/v1/notify/unsubscribe', {
      method: 'POST', body: new URLSearchParams({ token }), credentials: 'omit',
      referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout?.(15000),
    });
    if (!res.ok || (await res.json()).ok !== true) throw new Error();
    if (key !== token) return;
    button.hidden = true;
    status.textContent = t('reminders_off');
  } catch {
    if (key !== token) return;
    button.textContent = t('net_error_retry');
    button.disabled = false;
    status.textContent = t('reminders_invalid');
  }
});
