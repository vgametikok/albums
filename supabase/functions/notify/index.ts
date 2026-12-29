// notify — отправка служебных писем из очереди email_log (миграции 055, 066).
//
// Кто зовёт: сама база через pg_net (email_kick) сразу после постановки
// письма и раз в 5 минут по pg_cron; можно и вручную POST-ом. Тело не важно:
// функция лишь забирает созревшие строки (email_claim), рендерит их
// (../_shared/email.ts) и шлёт через Resend, отмечая итог (email_mark).
//
// verify_jwt=false и без секрета — сознательно: вызов может только ускорить
// отправку того, что база уже решила отправить. Лимиты, дедупликация и
// бюджет Resend живут в базе, не здесь.
//
// Секреты: RESEND_API_KEY (нет — строки ждут, в лог одна строка),
// EMAIL_DRY_RUN=1 — ничего не слать, только логировать (строки -> skipped).

import { optOut } from './opt-out.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { drain, sendResend, type EmailJob } from '../_shared/email.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const sb = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } });
const API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const DRY = Deno.env.get('EMAIL_DRY_RUN') === '1';

const json = (status: number, obj: unknown) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  const path = new URL(req.url).pathname.replace(/\/+$/, '');
  if (path.endsWith('/unsubscribe')) {
    return optOut(req, async token => {
      const result = await sb.rpc('email_album_disable', { p_token: token });
      if (result.error) throw new Error('Unable to disable album reminders');
    });
  }
  if (!(path === '' || path.endsWith('/notify'))) return json(404, { error: 'not found' });
  if (req.method !== 'POST') return json(405, { error: 'method' });
  try {
    const out = await drain({
      apiKey: API_KEY,
      dryRun: DRY,
      async claim(limit) {
        const r = await sb.rpc('email_claim', { p_limit: limit });
        if (r.error) throw new Error('email_claim: ' + r.error.message);
        return (Array.isArray(r.data) ? r.data : []) as EmailJob[];
      },
      unsubscribeBase: url + '/functions/v1/notify/unsubscribe',
      async checkReminder(id) {
        const r = await sb.rpc('email_album_check', { p_id: id });
        if (r.error) throw new Error('Unable to validate album reminder');
        return r.data;
      },
      async mark(id, status, providerId, error) {
        const r = await sb.rpc('email_mark', { p_id: id, p_status: status, p_provider_id: providerId ?? null, p_error: error ?? null });
        if (r.error) console.error('email_mark', id, r.error.message);
      },
      send: (m) => sendResend(API_KEY, m),
      log: (...a) => console.log(...a),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    }, 6); // Sequential requests plus final access checks within pg_net's timeout.
    return json(200, { ok: true, ...out });
  } catch (e) {
    console.error('notify:', e instanceof Error ? e.message : e);
    return json(200, { ok: false });   // pg_net ответ не читает; ошибка уже в логе
  }
});
