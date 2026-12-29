-- Personal albums. This migration does NOT mail the existing user base.
-- Deploy notify and the unsubscribe page before the one-time operator start.
-- Reuse 055's protected queue, Resend limits, retries and email-drain cron.

-- A publication preference has no role in can_view_album/can_view_media.
-- Legacy and QR rows stay NULL. No update of any existing visibility.
alter table public.albums add column if not exists draft_audience text
  check (draft_audience in ('private','friends','public'));

create schema if not exists album_mail;
revoke all on schema album_mail from public, anon, authenticated, service_role;

create or replace function album_mail.guard_preference() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.draft_audience is distinct from old.draft_audience
      and old.author_id is distinct from auth.uid() then
    raise exception 'Only the album owner can choose the audience' using errcode = '42501';
  end if;
  if new.published_at is not null or new.visibility <> 'private' or new.is_event or new.event_source_id is not null then
    new.draft_audience := null;
  end if;
  return new;
end $$;
drop trigger if exists albums_draft_audience_t on public.albums;
create trigger albums_draft_audience_t before insert or update of draft_audience, visibility,
  published_at, is_event, event_source_id on public.albums
  for each row execute function album_mail.guard_preference();

alter table public.email_log drop constraint if exists email_log_kind_check;
alter table public.email_log add constraint email_log_kind_check check (kind in
  ('welcome','signin','mod_pending','mod_approved','purchase_event','purchase_pro','storage80','album_reminder'));

create table if not exists album_mail.settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  backfilled_at timestamptz
);
insert into album_mail.settings (id) values(true) on conflict do nothing;
create table if not exists album_mail.preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  disabled_at timestamptz
);
-- One row per owner, album and phase. A job groups all of one owner's due
-- reminders. No email address, title, content or guest invitation is copied.
create table if not exists album_mail.schedule (
  album_id uuid not null references public.albums(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  phase text not null check (phase in ('draft','closed','public')),
  due_at timestamptz,
  historical boolean not null default false,
  job_id bigint,
  primary key (album_id, user_id, phase)
);
create index if not exists album_mail_due on album_mail.schedule(due_at, user_id) where job_id is null and due_at is not null;
create index if not exists album_mail_job on album_mail.schedule(job_id) where job_id is not null;
create index if not exists album_mail_user on album_mail.schedule(user_id);
alter table album_mail.settings enable row level security;
alter table album_mail.preferences enable row level security;
alter table album_mail.schedule enable row level security;

-- A private QR event is a live guest room, not an unfinished personal album.
-- Automatic guest copies are not user-created drafts.
create or replace function album_mail.phase(a public.albums) returns text
language sql immutable set search_path = '' as $$
  select case
    when a.is_event or a.event_source_id is not null then null
    when a.published_at is null then 'draft'
    when a.visibility = 'public' then 'public'
    else 'closed' end
$$;

-- Base eligibility for the one-off run, automatic batches and last-mile check.
-- Includes private, friends and friends-with-exceptions publications. Only a
-- published, approved album may be recommended for public sharing.
create or replace view album_mail.eligible as
  select a.id as album_id, a.author_id as user_id, album_mail.phase(a) as phase,
         u.email, coalesce(s.locale, nullif(u.raw_user_meta_data->>'locale',''), 'en') as locale,
         coalesce(a.published_at, a.created_at) as phase_at
    from public.albums a
    join public.profiles p on p.id = a.author_id
    join auth.users u on u.id = a.author_id
    left join public.email_user_state s on s.user_id = a.author_id
    left join album_mail.preferences pref on pref.user_id = a.author_id
   where album_mail.phase(a) is not null
     and a.hidden_at is null and a.moderation_status <> 'rejected'
     and (a.published_at is null or a.moderation_status = 'approved')
     and p.banned_at is null and p.deleted_at is null and u.deleted_at is null
     and (u.banned_until is null or u.banned_until <= now())
     and not coalesce(u.is_anonymous, false) and u.email_confirmed_at is not null
     and u.email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     and u.email !~* '[.](local|invalid|test|example)$'
     and pref.disabled_at is null;

-- Start the clock on a server-observed transition, never on a client-supplied
-- date or title edit. Revoke the old phase even when a job was already claimed.
create or replace function album_mail.track() returns trigger
language plpgsql security definer set search_path = '' as $$
declare next_phase text := album_mail.phase(new);
begin
  if tg_op = 'UPDATE' then
    if new.author_id = old.author_id and next_phase is not distinct from album_mail.phase(old) then
      return new;
    end if;
    update album_mail.schedule set due_at = null where album_id = new.id and due_at is not null;
  end if;
  if next_phase is null or exists (select 1 from album_mail.preferences
                                   where user_id = new.author_id and disabled_at is not null) then
    return new;
  end if;
  insert into album_mail.schedule as r (album_id,user_id,phase,due_at)
  values (new.id,new.author_id,next_phase,now() + interval '24 hours')
  on conflict (album_id,user_id,phase) do update
    set due_at = excluded.due_at, job_id = null, historical = false
    where r.job_id is null or exists (
      select 1 from public.email_log e where e.id = r.job_id and e.status in ('pending','skipped','expired')
    );
  return new;
exception when others then
  -- Mail trouble must never prevent saving an album.
  raise warning 'album reminder scheduling failed (%)', sqlstate;
  return new;
end $$;
drop trigger if exists albums_mail_track_t on public.albums;
create trigger albums_mail_track_t after insert or update of published_at, visibility, author_id, is_event, event_source_id
  on public.albums for each row execute function album_mail.track();

-- Operator only. Existing authors get one message with sections per phase.
-- A repeat is a no-op, including for albums created after the first call.
create or replace function album_mail.start_once() returns integer
language plpgsql set search_path = '' as $$
declare inserted integer;
begin
  update album_mail.settings set enabled = true, backfilled_at = now()
   where id and backfilled_at is null;
  if not found then return 0; end if;
  insert into album_mail.schedule (album_id,user_id,phase,due_at,historical)
  select album_id,user_id,phase,now(),true from album_mail.eligible
  on conflict do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end $$;

-- The existing email-drain runs every five minutes. Claim all currently due
-- rows for one owner together, even across multiple phases. Never split a
-- user across concurrent kicks. Avoid touching old user data at every kick.
create or replace function album_mail.enqueue_due() returns integer
language plpgsql security definer set search_path = '' as $$
declare recipient uuid; message_id bigint; made integer := 0; total integer;
begin
  if not exists (select 1 from album_mail.settings where id and enabled)
     or not exists (select 1 from public.email_config where id and enabled)
     or not exists (select 1 from album_mail.schedule where job_id is null and due_at <= now())
     or not pg_try_advisory_xact_lock(26066, 1) then return 0; end if;

  -- Expire withdrawn, blocked, opted-out or inaccessible items without mail.
  update album_mail.schedule r set due_at = null
   where r.job_id is null and r.due_at <= now() and
    (r.due_at < now() - interval '7 days' or not exists (
      select 1 from album_mail.eligible a where a.album_id = r.album_id
        and a.user_id = r.user_id and a.phase = r.phase));

  for recipient in
    select user_id from album_mail.schedule where job_id is null and due_at <= now()
      group by user_id order by min(due_at),user_id limit 100
  loop
    insert into album_mail.preferences (user_id) values (recipient) on conflict do nothing;
    insert into public.email_log (kind,user_id,dedupe_key)
      values ('album_reminder',recipient,'album_reminder:' || gen_random_uuid()::text)
      returning id into message_id;
    update album_mail.schedule set job_id = message_id
      where user_id = recipient and due_at <= now() and job_id is null;
    get diagnostics total = row_count;
    if total = 0 then
      delete from public.email_log where id = message_id;
    else
      update public.email_log set item_count = total where id = message_id;
      made := made + 1;
    end if;
  end loop;
  return made;
end $$;

-- Only notify can resolve the recipient, current owned links and opaque
-- one-purpose opt-out token. Check immediately before each Resend request,
-- including retries. Never persist the token in email_log or return old links.
create or replace function public.email_album_check(p_id bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'to', a.email, 'locale', a.locale,
    'payload', jsonb_build_object(
      'token', pref.token,
      'dates', jsonb_object_agg(r.album_id, (a.phase_at at time zone 'UTC')::date),
      'draft', coalesce(jsonb_agg(r.album_id order by a.phase_at desc,r.album_id) filter(where r.phase = 'draft'), '[]'::jsonb),
      'closed', coalesce(jsonb_agg(r.album_id order by a.phase_at desc,r.album_id) filter(where r.phase = 'closed'), '[]'::jsonb),
      'public', coalesce(jsonb_agg(r.album_id order by a.phase_at desc,r.album_id) filter(where r.phase = 'public'), '[]'::jsonb)
    ))
  from public.email_log e
  join album_mail.schedule r on r.job_id = e.id and r.user_id = e.user_id
  join album_mail.eligible a on a.album_id = r.album_id and a.user_id = r.user_id and a.phase = r.phase
  join album_mail.preferences pref on pref.user_id = e.user_id
  where e.id = p_id and e.kind = 'album_reminder' and e.status = 'sending'
    and r.due_at <= now() and r.due_at > now() - interval '7 days'
    and exists (select 1 from album_mail.settings where id and enabled)
    and exists (select 1 from public.email_config where id and enabled)
  group by a.email, a.locale, pref.token
$$;

-- No user IDs, no account access and no resubscribe capability. Repeated
-- requests and absent tokens produce the same response.
create or replace function public.email_album_disable(p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare recipient uuid;
begin
  update album_mail.preferences set disabled_at = now()
    where token = p_token and disabled_at is null returning user_id into recipient;
  if not found then return; end if;
  update album_mail.schedule set due_at = null where user_id = recipient and due_at is not null;
  update public.email_log set status = 'skipped',last_error = 'reminders disabled'
    where user_id = recipient and kind = 'album_reminder' and status = 'pending';
end $$;

-- Keep the same 055 hook and pg_cron schedule. New reminders are disabled
-- until start_once(), independently of transactional mail.
create or replace function public.email_kick() returns void
language plpgsql security definer set search_path = public as $$
declare cfg email_config;
begin
  select * into cfg from email_config where id;
  if cfg.id is null or not cfg.enabled or coalesce(cfg.notify_url, '') = '' then return; end if;
  begin
    perform album_mail.enqueue_due();
  exception when others then
    raise warning 'album reminder enqueue failed (%)', sqlstate;
  end;
  if not exists (
    select 1 from email_log
     where ((status = 'pending' and send_after <= now())
        or (status = 'sending' and claimed_at < now() - interval '15 minutes'))
      and (kind <> 'album_reminder' or exists (select 1 from album_mail.settings where id and enabled))) then
    return;
  end if;
  perform net.http_post(
    url := cfg.notify_url,
    body := jsonb_build_object('drain', true),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 10000);
exception when others then
  raise warning 'email_kick: %', sqlerrm;
end $$;

-- 055 claim with serialized budget checks, an enforced daily reserve and
-- reminders behind every existing priority. No recipient until revalidation.
create or replace function public.email_claim(p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cfg email_config; day_n int; month_n int; budget int; priority_due int; res jsonb;
begin
  select * into cfg from email_config where id for update;
  if cfg.id is null or not cfg.enabled then return '[]'::jsonb; end if;

  update email_log set status = 'expired'
   where status = 'pending'
     and created_at < now() - case kind
           when 'signin'         then interval '6 hours'
           when 'storage80'      then interval '14 days'
           when 'album_reminder' then interval '7 days'
           when 'purchase_event' then interval '30 days'
           when 'purchase_pro'   then interval '30 days'
           else interval '3 days' end;
  update email_log set status = 'failed', last_error = coalesce(last_error, 'too many attempts')
   where status = 'sending' and claimed_at < now() - interval '15 minutes' and attempts >= 4;

  select count(*) into day_n from email_log
   where status in ('sent', 'sending') and coalesce(sent_at, claimed_at) > now() - interval '24 hours';
  select count(*) into month_n from email_log
   where status in ('sent', 'sending') and coalesce(sent_at, claimed_at) > now() - interval '30 days';
  budget := least(greatest(coalesce(p_limit, 20), 1), 50, cfg.daily_cap - day_n, cfg.monthly_cap - month_n);
  -- Count priority rows in this batch so other mail can never consume the
  -- last 20 daily slots reserved for purchases and welcome messages.
  select count(*) into priority_due from email_log
   where kind in ('purchase_event','purchase_pro','welcome')
     and ((status = 'pending' and send_after <= now())
       or (status = 'sending' and claimed_at < now() - interval '15 minutes'));
  budget := least(budget, greatest(priority_due, cfg.daily_cap - day_n - 20));
  if budget <= 0 then return '[]'::jsonb; end if;

  with c as (
    select id from email_log
     where ((status = 'pending' and send_after <= now())
            or (status = 'sending' and claimed_at < now() - interval '15 minutes'))
       and (kind <> 'album_reminder' or exists (select 1 from album_mail.settings where id and enabled))
     order by case kind when 'purchase_event' then 0 when 'purchase_pro' then 0 when 'welcome' then 1
                        when 'storage80' then 2 when 'signin' then 3 when 'mod_approved' then 4
                        when 'album_reminder' then 6 else 5 end,
              send_after, id
     limit budget
     for update skip locked),
  upd as (
    update email_log e set status = 'sending', claimed_at = now(), attempts = e.attempts + 1
      from c where e.id = c.id
    returning e.*)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'kind', e.kind, 'count', e.item_count, 'attempt', e.attempts,
      'created_at', e.created_at, 'payload', e.payload,
      'to', case when e.kind <> 'album_reminder' then u.email end, 'anon', coalesce(u.is_anonymous, false),
      'locale', s.locale, 'name', p.display_name, 'username', p.username,
      'plan_until', p.plan_until,
      'album', case when a.id is null then null else jsonb_build_object(
          'id', a.id, 'title', a.title, 'is_event', a.is_event, 'tier', a.event_tier,
          'storage_gb', a.event_storage_gb, 'storage_until', a.event_storage_until) end,
      'order', (select jsonb_build_object('tier', coalesce(o.tier,
                    case o.kind when 'event_medium' then 'medium' when 'event_large' then 'large' else 'small' end),
                    'storage_gb', o.storage_gb, 'amount', o.amount)
                  from paypal_orders o where o.order_id = e.payload->>'order_id')
    ) order by e.id), '[]'::jsonb) into res
    from upd e
    left join auth.users u on u.id = e.user_id
    left join profiles p on p.id = e.user_id
    left join email_user_state s on s.user_id = e.user_id
    left join albums a on a.id = e.album_id;
  return res;
end $$;

revoke all on all tables in schema album_mail from public, anon, authenticated, service_role;
revoke all on all functions in schema album_mail from public, anon, authenticated, service_role;
revoke execute on function public.email_album_check(bigint), public.email_album_disable(uuid),
  public.email_claim(integer), public.email_kick() from public, anon, authenticated;
grant execute on function public.email_album_check(bigint), public.email_album_disable(uuid),
  public.email_claim(integer), public.email_kick() to service_role;
notify pgrst, 'reload schema';
