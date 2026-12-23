-- Personal albums and QR events use post-moderation. Keep audience rules,
-- existing moderation decisions and the host's event_hold_guest setting.
-- CREATE OR REPLACE preserves the existing grants and trigger bindings.
create or replace function public.trg_album_media_mod_hold()
returns trigger language plpgsql security definer set search_path = public as $$
declare event_album boolean; published boolean; replaced boolean;
begin
  if current_setting('albums.mod_release',true) = 'on' then return new; end if;
  select a.is_event, a.published_at is not null into event_album, published
    from albums a where a.id = new.album_id;

  replaced := tg_op = 'UPDATE' and (new.media_id is distinct from old.media_id
                                      or new.album_id is distinct from old.album_id);
  new.mod_hold := false;
  new.mod_hold_vis := null;
  new.mod_rejected := false;

  if tg_op = 'UPDATE' and not replaced then
    new.mod_rejected := old.mod_rejected;
    -- Normal metadata edits must not undo a moderator's decision.
    if old.mod_hold or exists (select 1 from mod_media_queue
        where am_id = new.id and decision = 'hidden' and not event_album) then
      new.mod_hold := old.mod_hold;
      new.mod_hold_vis := case when new.visibility is distinct from old.visibility
                           then new.visibility else old.mod_hold_vis end;
      new.visibility := 'private';
      new.is_private := true;
    end if;
    return new;
  end if;

  -- An already rejected file cannot bypass a decision by being reused.
  if exists (select 1 from mod_media_queue where media_id = new.media_id and decision = 'hidden')
     or exists (select 1 from mod_cover_queue where media_id = new.media_id and decision = 'hidden') then
    new.mod_hold := true;
    new.mod_hold_vis := new.visibility;
    new.visibility := 'private';
    new.is_private := true;
  end if;

  -- A replacement must not inherit the previous file's review.
  if replaced then
    if event_album or published then
      insert into mod_media_queue(am_id,album_id,media_id) values(new.id,new.album_id,new.media_id)
      on conflict (am_id) do update set album_id=excluded.album_id, media_id=excluded.media_id,
        added_at=now(), reviewed_at=null, reviewed_by=null, decision=null;
    else
      delete from mod_media_queue where am_id = old.id;
    end if;
  end if;
  return new;
end $$;

-- Inserts to a published album (or an event) enter review immediately.
-- Personal drafts wait for publication. Queue membership no longer requires a hold.
create or replace function public.trg_mod_media_enqueue()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from albums where id=new.album_id and (is_event or published_at is not null))
     and (new.mod_hold or not mod_media_is_approved(new.media_id,new.album_id)) then
    insert into mod_media_queue(am_id,album_id,media_id) values(new.id,new.album_id,new.media_id)
    on conflict (am_id) do nothing;
  end if;
  return new;
end $$;

create or replace function public.mod_on_publish(p_album uuid, p_first boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into mod_media_queue(am_id,album_id,media_id)
  select am.id,am.album_id,am.media_id from album_media am
   where am.album_id=p_album
     and not exists (select 1 from mod_media_queue q where q.am_id=am.id)
     and not mod_media_is_approved(am.media_id,p_album)
  on conflict (am_id) do nothing;
  perform mod_enqueue_cover(p_album);
end $$;

-- Allow a new standalone cover immediately, but never expose private frames
-- through the owner-cover exception in can_view_media.
create or replace function public.mod_cover_ok(p_album uuid, p_media uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from album_media am
                      where am.media_id=p_media and (am.mod_hold or am.mod_rejected or am.is_private))
     and not exists (select 1 from mod_media_queue where media_id=p_media and decision='hidden')
     and not exists (select 1 from mod_cover_queue where media_id=p_media and decision='hidden');
$$;

-- A rejected event frame cannot be recovered via the cover branch.
create or replace function public.can_view_media(m_id uuid, viewer uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    -- владелец файла (гость события всегда видит то, что залил сам)
    exists (select 1 from media where id = m_id and owner_id = viewer)
    -- открытый файл в видимом альбоме
    or exists (select 1 from album_media am
               where am.media_id = m_id and not am.is_private
                 and can_view_album(am.album_id, viewer)
                 and (not am.mod_rejected
                      or exists (select 1 from albums a0 where a0.id = am.album_id and a0.author_id = viewer)
                      or exists (select 1 from album_collaborators c0
                                 where c0.album_id = am.album_id and c0.user_id = viewer)))
    -- файл «только для друзей автора» внутри видимого альбома
    or exists (select 1 from album_media am join albums a on a.id = am.album_id
               where am.media_id = m_id and am.visibility = 'friends'
                 and can_view_album(am.album_id, viewer)
                 and (not am.mod_rejected
                      or exists (select 1 from albums a0 where a0.id = am.album_id and a0.author_id = viewer)
                      or exists (select 1 from album_collaborators c0
                                 where c0.album_id = am.album_id and c0.user_id = viewer))
                 and (a.author_id = viewer or are_friends(a.author_id, viewer)))
    -- скрытый файл: только владелец альбома и РЕДАКТОР. Гость события — нет.
    -- (сюда же попадают кадры, придержанные до решения модератора, 058)
    or exists (select 1 from album_media am
               where am.media_id = m_id and am.visibility = 'private'
                 and (exists (select 1 from albums a where a.id = am.album_id and a.author_id = viewer)
                      or exists (select 1 from album_collaborators c
                                 where c.album_id = am.album_id and c.user_id = viewer and c.role = 'editor')))
    -- обложка видимого альбома: открытый кадр этого же альбома либо файл
    -- автора альбома с учётом решений модератора и приватности кадра
    or exists (select 1 from albums al
               where al.cover_media_id = m_id and can_view_album(al.id, viewer)
                 and (exists (select 1 from album_media am
                              where am.album_id = al.id and am.media_id = m_id and not am.is_private and not am.mod_rejected)
                      or (exists (select 1 from media m where m.id = m_id and m.owner_id = al.author_id)
                          and mod_cover_ok(al.id, m_id))))
    -- слайд видимого поста
    or exists (select 1 from post_media pm
               where pm.media_id = m_id and can_view_post(pm.post_id, viewer))
    -- аудио-рассказ виден тем же, кому виден альбом, но только если запись
    -- принадлежит автору альбома (страж ниже держит это и на входе)
    or exists (select 1 from album_narrations n join albums a on a.id = n.album_id
               where n.media_id = m_id and can_view_album(n.album_id, viewer)
                 and exists (select 1 from media m where m.id = m_id and m.owner_id = a.author_id))
    -- голосовая открытого кадра — тем, кому виден альбом
    or exists (select 1 from album_media am
               where am.voice_media_id = m_id and not am.is_private
                 and can_view_album(am.album_id, viewer))
    -- голосовая friends-кадра — друзьям автора (и самому автору)
    or exists (select 1 from album_media am join albums a on a.id = am.album_id
               where am.voice_media_id = m_id and am.visibility = 'friends'
                 and can_view_album(am.album_id, viewer)
                 and (a.author_id = viewer or are_friends(a.author_id, viewer)))
    -- голосовая скрытого кадра — только владельцу альбома и редакторам
    or exists (select 1 from album_media am
               where am.voice_media_id = m_id and am.visibility = 'private'
                 and (exists (select 1 from albums a where a.id = am.album_id and a.author_id = viewer)
                      or exists (select 1 from album_collaborators c
                                 where c.album_id = am.album_id and c.user_id = viewer and c.role = 'editor')))
    -- голосовая галереи
    or exists (select 1 from album_galleries g
               where g.voice_media_id = m_id
                 and (exists (select 1 from albums a where a.id = g.album_id and a.author_id = viewer)
                      or exists (select 1 from album_collaborators c
                                 where c.album_id = g.album_id and c.user_id = viewer and c.role = 'editor')
                      or (can_view_album(g.album_id, viewer)
                          and exists (select 1 from album_media am join albums a2 on a2.id = am.album_id
                                      where am.gallery_id = g.id and am.album_id = g.album_id
                                        and (not am.is_private
                                             or (am.visibility = 'friends'
                                                 and are_friends(a2.author_id, viewer)))))));
$$;

-- Lock the row before testing queue state when two moderators act at once.
create or replace function public.mod_media_review(
  p_am_id uuid, p_approve boolean, p_login text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c mod_cover_queue;
begin
  perform 1 from album_media where id=p_am_id for update;
  if exists (select 1 from mod_media_queue where am_id = p_am_id and reviewed_at is null for update) then
    return mod_media_set(p_am_id, p_approve, p_login);
  end if;

  select * into c from mod_cover_queue where id = p_am_id and reviewed_at is null for update;
  if not found then return jsonb_build_object('error', 'not_in_queue'); end if;
  update mod_cover_queue
     set reviewed_at = now(), reviewed_by = p_login,
         decision = case when p_approve then 'approved' else 'hidden' end
   where id = p_am_id;
  insert into mod_actions (login, action, subject_type, subject_id, note)
  values (p_login, case when p_approve then 'approve' else 'hide' end, 'album', c.album_id,
          'cover ' || c.media_id::text);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.trg_notify_album_review()
returns trigger language plpgsql security definer set search_path = public as $$
declare author text; n_all int; n_pending int; d text;
begin
  select username into author from profiles where id = new.author_id;
  select count(*), count(*) filter (where exists (select 1 from mod_media_queue q where q.am_id=album_media.id and q.reviewed_at is null)) into n_all, n_pending
    from album_media where album_id = new.id;
  d := nullif(btrim(coalesce(new.description, '')), '');
  perform notify_telegram(
    '🖼 Альбом опубликован' || chr(10) ||
    '«' || left(new.title, 120) || '» — @' || coalesce(author, '?') || chr(10) ||
    coalesce(new.category || ' · ', '') ||
    case when new.is_event then 'событие · ' else '' end ||
    case when n_all = 0 then '⚠️ пустой альбом, медиа нет'
         else n_all || ' медиа, на модерации: ' || n_pending end || chr(10) ||
    case when d is not null
         then '📝 ' || left(d, 300) || case when length(d) > 300 then '…' else '' end || chr(10)
         else '' end ||
    'Доступ выбрал автор. Проверьте новые файлы в New media.' || chr(10) ||
    mod_album_public_link(new.id) || chr(10) ||
    mod_album_link(new.id));
  return new;
exception when others then
  return new;   -- сборка текста не должна ронять публикацию альбома
end $$;
