// Limit provider callbacks to route context. Keep private invitations in
// this tab, including when an auth widget builds its link before the click.
const key = 'albums.invite.return';
const lifetime = 30 * 60 * 1000;

export function authReturnUrl() {
  const back = new URL(location.pathname, location.origin);
  // A path starting with // must never override the origin.
  if (back.origin !== location.origin) return location.origin + '/start.html';
  const query = new URLSearchParams(location.search);
  const fields = ['lang'];
  if (['/album.html', '/editor.html', '/event.html'].includes(back.pathname)) fields.push('id');
  if (back.pathname === '/editor.html' && query.get('audience') === '1') back.searchParams.set('audience', '1');
  if (back.pathname === '/profile.html') fields.push('u');
  for (const field of fields) {
    const value = query.get(field);
    if (value && value.length <= 100) back.searchParams.set(field, value);
  }
  const token = query.get('t');
  if (back.pathname === '/join.html' && token && token.length <= 512) {
    try {
      const nonce = crypto.randomUUID();
      sessionStorage.setItem(key, JSON.stringify({ token, nonce, at: Date.now() }));
      back.searchParams.set('resume', nonce);
    } catch { /* The original QR can still be scanned again. */ }
  }
  return back.href;
}

// Only the return with the matching nonce can consume a saved invitation.
// Restore it after PKCE consumed ?code, so reloading the guest page works.
export function resumeInvitation() {
  const url = new URL(location.href);
  if (url.pathname !== '/join.html') return null;
  if (url.searchParams.has('t')) return url.searchParams.get('t');
  const nonce = url.searchParams.get('resume');
  if (!nonce) return null;
  try {
    const data = JSON.parse(sessionStorage.getItem(key));
    if (!data || data.nonce !== nonce) return null;
    sessionStorage.removeItem(key);
    const age = Date.now() - data.at;
    if (!(age >= 0 && age < lifetime) || typeof data.token !== 'string') return null;
    url.searchParams.delete('resume');
    url.searchParams.set('t', data.token);
    history.replaceState(null, '', url);
    return data.token;
  } catch { return null; }
}
