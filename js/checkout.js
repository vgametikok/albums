// PayPal is the only active provider. The server owns the amount and
// entitlement. A redirect to the provider or back is never proof of payment.
import { sb, signIn, ready, takeAuthError } from './sb.js?v=ink261223c';
import { SUPABASE_URL, SUPABASE_KEY, TELEGRAM_BOT } from './config.js?v=ink261223c';
import { t, currentLang } from './i18n.js?v=ink261223c';
import { formatUsd } from './money.js?v=ink261223c';
import { el, telegramButton } from './ui.js?v=ink261223c';

export const TIERS = Object.freeze({ small: '39.99', medium: '69.99', large: '129.99' });
const INTENT = 'albums.checkout.v2';
const MAX_AGE = 15 * 60 * 1000;

export function paymentUrl(result, tier) {
  if (tier && (!Object.hasOwn(TIERS, tier) || result?.tier !== tier ||
      String(result.amount) !== TIERS[tier] || result.currency !== 'USD')) return null;
  try {
    const dest = new URL(result.url);
    if (!['https://www.paypal.com', 'https://paypal.com'].includes(dest.origin) ||
        dest.username || dest.password) return null;
    return dest.href;
  } catch { return null; }
}

// Only the current tab can restore a choice. Never create an order on page
// load, even after a successful sign-in. A fresh click is always required.
function remember(id) {
  try {
    if (!id) sessionStorage.removeItem(INTENT);
    else sessionStorage.setItem(INTENT, JSON.stringify({ id, at: Date.now(), path: location.pathname }));
  } catch { /* checkout still works without web storage */ }
}
function takeChoice() {
  try {
    const entry = JSON.parse(sessionStorage.getItem(INTENT) || 'null');
    remember(null);
    if (!entry || entry.path !== location.pathname) return;
    const age = Date.now() - Number(entry.at);
    if (age >= 0 && age < MAX_AGE) return entry.id;
  } catch { remember(null); }
}

function promptCheckout(tier, state) {
  return new Promise(resolve => {
    const title = tier
      ? t('ea_tier_' + tier) + ' · ' + formatUsd(TIERS[tier], currentLang())
      : 'Pro · ' + formatUsd('9.99', currentLang()) + ' ' + t('pr_month');
    const text = state === 'signin' ? t(tier ? 'checkout_help' : 'buy_signin') :
      state === 'resume' ? t(tier ? 'ea_cta_note' : 'pr_pro_per') :
      t(state === 'auth-failed' ? 'signin_failed' : 'checkout_error');
    const card = el('dialog', { class: 'pay-dialog', 'aria-labelledby': 'pay-title', 'aria-describedby': 'pay-desc' });
    const button = (label, action, primary) => el('button', {
      type: 'button', class: primary ? 'pay-primary' : 'pay-cancel',
      onclick: () => card.close(action),
    }, t(label));
    card.append(
      el('div', { class: 'pay-brand' }, 'Albums.ink   /   PayPal'),
      el('h2', { id: 'pay-title' }, title),
      el('p', { id: 'pay-desc' }, text)
    );
    if (state === 'signin') {
      card.append(button('continue_google', 'google', true));
      if (TELEGRAM_BOT) card.append(telegramButton());
    } else if (state === 'resume') {
      card.append(button('resume_checkout', 'go', true));
    } else {
      card.append(el('a', { class: 'pay-support', href: 'mailto:support@albums.ink' }, t('foot_support')));
    }
    card.append(button(state === 'signin' || state === 'resume' ? 'not_now' : 'req_close', 'cancel'));
    card.addEventListener('close', () => {
      card.remove();
      resolve(card.returnValue);
    }, { once: true });
    document.body.append(card);
    card.showModal();
  });
}

export function wireCheckout(ids, route) {
  const buttons = ids.map(id => document.getElementById(id)).filter(Boolean);
  const event = route === 'create-order';
  if (!buttons.length || (!event && route !== 'create-subscription')) return;
  const previous = takeChoice();
  // Retire legacy flags that used to trigger a charge flow on a later visit.
  try {
    for (const k of ['event_after_login', 'pro_after_login']) localStorage.removeItem(k);
  } catch { /* private browsing */ }
  let busy = false, timer;
  function unlock() {
    busy = false;
    clearTimeout(timer);
    for (const button of buttons) {
      button.removeAttribute('aria-busy');
      button.disabled = false;
      if (button.dataset.label) button.textContent = button.dataset.label;
    }
  }

  async function begin(button, resume = false) {
    if (busy || document.querySelector('dialog[open]')) return;
    const tier = event ? button.dataset.tier : undefined;
    if (event && !Object.hasOwn(TIERS, tier)) return;
    busy = true;
    for (const item of buttons) item.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = t('checkout_pending');
    try {
      await ready();
      const { data: { session }, error } = await sb.auth.getSession();
      if (error) throw error;
      if (!session?.user || session.user.is_anonymous) {
        if (resume) {
          if (takeAuthError()) await promptCheckout(tier, 'auth-failed');
        } else {
          remember(button.id);
          if (await promptCheckout(tier, 'signin') === 'google') {
            try {
              await signIn();
              timer = setTimeout(unlock, 8000);
              return;
            } catch { await promptCheckout(tier, 'auth-failed'); }
          }
          remember(null);
        }
        unlock();
        button.focus({ preventScroll: true });
        return;
      }
      if (resume && await promptCheckout(tier, 'resume') !== 'go') {
        unlock();
        return;
      }
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), 20000);
      try {
        const response = await fetch(`${SUPABASE_URL}/functions/v1/paypal-webhook/${route}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: SUPABASE_KEY,
            Authorization: 'Bearer ' + session.access_token,
          },
          body: JSON.stringify(event ? { tier } : {}),
          signal: abort.signal, redirect: 'error',
        });
        const dest = response.ok && paymentUrl(await response.json(), tier);
        if (!dest) throw new Error('Invalid order');
        timer = setTimeout(unlock, 8000);
        location.assign(dest);
        return;
      } finally { clearTimeout(timeout); }
    } catch {
      remember(null);
      await promptCheckout(tier, 'error');
    }
    unlock();
    button.focus({ preventScroll: true });
  }

  for (const button of buttons) {
    button.dataset.label = button.textContent;
    button.addEventListener('click', () => begin(button));
  }
  addEventListener('pageshow', e => { if (e.persisted) unlock(); });
  unlock();
  const chosen = buttons.find(b => b.id === previous);
  if (chosen) void begin(chosen, true);
}
