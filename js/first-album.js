import { publicPath } from './i18n.js?v=ink261229a';
import { signIn } from './sb.js?v=ink261229a';
import { TELEGRAM_BOT } from './config.js?v=ink261229a';
import { el, icon, t, telegramButton } from './ui.js?v=ink261229a';

export function steps() {
  return el('ol', { class: 'create-steps' },
    ['step_photos', 'step_name', 'step_share'].map((key, i) =>
      el('li', {}, el('span', { 'aria-hidden': 'true' }, String(i + 1)), t(key))));
}

// Authentication returns to the same page. A visitor coming from a guide
// about personal photos starts in the editor, a general sign-in opens /start.
export function signInPanel(editor) {
  const existing = editor && !!new URLSearchParams(location.search).get('id');
  const error = el('p', { class: 'auth-error', role: 'alert', hidden: true });
  const google = el('button', { class: 'btn btn-primary create-google', type: 'button' },
    el('span', { 'aria-hidden': 'true', class: 'google-mark' }, 'G'), t('continue_google'));
  google.onclick = async () => {
    error.hidden = true;
    google.disabled = true;
    try { await signIn(); }
    catch {
      google.disabled = false;
      error.textContent = t('signin_failed');
      error.hidden = false;
    }
  };
  addEventListener('pageshow', () => { google.disabled = false; });
  const sign = el('div', { class: 'create-auth', id: 'signin' },
    el('h2', {}, t('sign_in')),
    el('p', {}, t(existing ? 'reminders_signin' : 'intro_auth')), google,
    TELEGRAM_BOT && telegramButton(), error,
    el('div', { class: 'create-fine' },
      el('a', { href: publicPath('/privacy.html') }, t('foot_privacy')),
      el('a', { href: publicPath('/terms.html') }, t('foot_terms'))));
  if (existing) {
    return el('section', { class: 'access' },
      el('div', { class: 'create-intro' }, icon('lock', 30), el('h1', {}, t('edit_album'))), sign);
  }
  const info = el('div', { class: 'create-intro' },
    el('div', { class: 'print-pair', 'aria-hidden': 'true' }, el('i'), el('i')),
    el('h1', {}, t(editor ? 'free_action' : 'my_albums')),
    editor ? steps() : el('p', {}, t('personal_reason')),
    editor && el('p', { class: 'privacy-help' }, icon('lock', 17), t('private_start')),
    editor ? el('a', { class: 'create-link', href: publicPath('/personal/') }, icon('mic', 19), t('voice_try'), ' →') :
      el('a', { class: 'create-link', href: publicPath('/qr/') }, icon('qr', 19), t('path_qr'), ' →'));
  return el('section', { class: 'access' }, info, sign);
}
