-- Optional presentation settings. No copy of the username, avatar, media paths
-- or permissions. Changing a handle must also change credits on old albums.
create table public.album_story_designs (
  album_id uuid primary key references public.albums(id) on delete cascade,
  format text not null check (format in ('tall-fit','tall-fill','wide-fit','wide-fill')),
  theme text not null check (theme in ('white','black','sea','apricot','fern')),
  style text not null check (style in ('hand','type','clean')),
  locale text not null check (locale in ('en','ru','fr','de','es','pt-BR','it','id','vi','zh-CN','ko','ja')),
  title text check (char_length(title) <= 120 and title !~ '[[:cntrl:]]'),
  -- null selects the owner's live profile. A free-form signature can never be a handle.
  custom_name text check (
    char_length(custom_name) between 1 and 48 and btrim(custom_name) <> ''
    and normalize(custom_name, NFKC) !~ U&'[@\FE6B\FF20\202A-\202E\2066-\2069\2028\2029[:cntrl:]]'
  ),
  updated_at timestamptz not null default now()
);
alter table public.album_story_designs enable row level security;
revoke all on public.album_story_designs from public, anon, authenticated;

create function public.album_story_design_get(p_album uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'username', p.username, 'avatar', p.avatar_url,
    'format', d.format, 'theme', d.theme, 'style', d.style, 'locale', d.locale,
    'title', d.title, 'custom_name', d.custom_name, 'updated_at', d.updated_at
  ) from public.albums a
    join public.profiles p on p.id = a.author_id
    left join public.album_story_designs d on d.album_id = a.id
  where a.id = p_album and not a.is_event and public.can_view_album(a.id, auth.uid())
$$;

create function public.album_story_design_set(
  p_album uuid, p_format text, p_theme text, p_style text, p_locale text,
  p_title text, p_custom_name text, p_previous timestamptz
) returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  stamp timestamptz;
begin
  -- Lock the parent, including for a first save in two different tabs.
  perform 1 from public.albums a where a.id = p_album and a.author_id = auth.uid()
    and public.can_edit_album(a.id) and not a.is_event for update;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  if (select updated_at from public.album_story_designs where album_id = p_album)
     is distinct from p_previous then
    raise exception 'stale design' using errcode = '40001';
  end if;
  insert into public.album_story_designs(album_id, format, theme, style, locale, title, custom_name)
    values (p_album,p_format,p_theme,p_style,p_locale,p_title,nullif(btrim(p_custom_name),''))
    on conflict (album_id) do update set
      format=excluded.format, theme=excluded.theme, style=excluded.style,
      locale=excluded.locale, title=excluded.title, custom_name=excluded.custom_name,
      updated_at=clock_timestamp()
    returning updated_at into stamp;
  return stamp;
end $$;

revoke all on function public.album_story_design_get(uuid),
  public.album_story_design_set(uuid,text,text,text,text,text,text,timestamptz)
  from public, anon, authenticated;
grant execute on function public.album_story_design_get(uuid) to anon, authenticated;
grant execute on function public.album_story_design_set(uuid,text,text,text,text,text,text,timestamptz) to authenticated;
notify pgrst, 'reload schema';
