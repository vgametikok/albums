import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const sql = (name) =>
  readFile(new URL('../../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
async function routine(file, name) {
  const src = await sql(file);
  const start = src.indexOf('create or replace function public.' + name + '(');
  assert.ok(start >= 0);
  return src.slice(start, src.indexOf('$$;', src.indexOf('$$', start) + 2) + 3);
}

test('post-moderation preserves audiences, rejection and review of published media', async () => {
  const db = new PGlite();
  const id = (i) => "'10000000-0000-4000-8000-" + String(i).padStart(12, '0') + "'";
  const [owner, guest, personal, event, photo, other, cover, third] = Array.from({ length: 8 }, (_, i) =>
    id(i)
  );
  const get = async (expr) => (await db.query('select ' + expr + ' as result')).rows[0].result;
  const visible = (file, viewer = guest) => get('can_view_media(' + file + ',' + viewer + ')');
  const waiting = () => get('(select count(*)::int from mod_media_queue where reviewed_at is null)');
  const exec = (s) => db.exec(s);
  try {
    await exec(`
 create schema auth;
 create function auth.uid() returns uuid language sql as $$select ${guest}::uuid$$;
 create type visibility_level as enum('private','public','friends');
 create table albums(id uuid primary key, author_id uuid, is_event boolean default false,event_hold_guest boolean default false,published_at timestamptz,moderation_status text default 'approved',cover_media_id uuid,visibility text default 'private');
 create table media(id uuid primary key,owner_id uuid);
 create table album_media(id uuid primary key,album_id uuid,media_id uuid,visibility visibility_level,is_private boolean default false,mod_hold boolean default false,mod_hold_vis visibility_level,mod_rejected boolean default false,voice_media_id uuid,gallery_id uuid);
 create table mod_media_queue(am_id uuid primary key,media_id uuid,album_id uuid,added_at timestamptz default now(),reviewed_at timestamptz,decision text,reviewed_by text);
 create table mod_cover_queue(id uuid primary key default gen_random_uuid(),album_id uuid,media_id uuid,reviewed_at timestamptz,decision text,reviewed_by text,unique(album_id,media_id));
 create table mod_actions(login text,action text,subject_type text,subject_id uuid,note text);
 create table album_collaborators(album_id uuid,user_id uuid,role text);
 create table album_narrations(album_id uuid,media_id uuid);
 create table album_galleries(id uuid,album_id uuid,voice_media_id uuid);
 create table post_media(post_id uuid,media_id uuid);
 create function can_view_album(uuid,uuid) returns boolean language sql as $$select exists(select 1 from albums where id=$1 and (author_id=$2 or (published_at is not null and visibility='public')))$$;
 create function are_friends(uuid,uuid) returns boolean language sql as $$select false$$;
 create function can_view_post(uuid,uuid) returns boolean language sql as $$select false$$;
 `);
    for (const [file, fn] of [
      ['026_event_albums_paid', 'trg_album_media_visibility'],
      ['058_media_only_moderation', 'mod_media_is_approved'],
      ['058_media_only_moderation', 'mod_enqueue_cover'],
      ['060_event_postmoderation', 'mod_media_set'],
      ['058_media_only_moderation', 'trg_album_mod_publish'],
    ])
      await exec(await routine(file, fn));
    const migration = await sql('065_album_postmoderation');
    await exec(migration);
    await exec(migration);
    await exec(`
 create trigger album_media_visibility_t before insert or update on album_media for each row execute function trg_album_media_visibility();
 create trigger album_media_zz_mod_hold_t before insert or update on album_media for each row execute function trg_album_media_mod_hold();
 create trigger trg_mod_media_enqueue_t after insert on album_media for each row execute function trg_mod_media_enqueue();
 create trigger trg_albums_mod_publish_t after insert or update of published_at,cover_media_id on albums for each row execute function trg_album_mod_publish();
 insert into albums(id,author_id) values(${personal},${owner});
 insert into media values(${photo},${owner}),(${other},${owner}),(${cover},${owner}),(${third},${owner});
 insert into album_media(id,album_id,media_id) values(${id(20)},${personal},${photo});
 `);
    assert.equal(await waiting(), 0);
    assert.equal(await visible(photo), false);
    assert.equal(await visible(photo, owner), true);
    await exec(`update albums set published_at=now() where id=${personal}`);
    assert.equal(await waiting(), 1);
    assert.equal(await visible(photo), false);
    await exec(`update albums set visibility='public',cover_media_id=${photo} where id=${personal}`);
    assert.equal(await visible(photo), true);
    await exec(
      `insert into album_media(id,album_id,media_id,visibility) values(${id(21)},${personal},${other},'friends')`
    );
    assert.equal(await visible(other), false);
    assert.equal(await waiting(), 2);
    await exec(`select mod_media_review(${id(21)},true,'test')`);
    assert.equal(await visible(other), false);
    await exec(`select mod_media_review(${id(20)},false,'test')`);
    assert.equal(await visible(photo), false);
    await exec(`update album_media set visibility='public' where id=${id(20)}`);
    assert.equal(await visible(photo), false);
    assert.equal((await get(`mod_media_review(${id(20)},true,'test')`)).error, 'not_in_queue');
    await exec(`select mod_media_set(${id(20)},true,'test')`);
    assert.equal(await visible(photo), true);
    await exec(`update album_media set media_id=${third} where id=${id(20)}`);
    assert.equal(await waiting(), 1);
    assert.equal(await visible(third), true);
    await exec(`update albums set cover_media_id=${cover} where id=${personal}`);
    assert.equal(await visible(cover), true);
    await exec("select mod_media_review(id,false,'test') from mod_cover_queue");
    assert.equal(await visible(cover), false);
    await exec(`insert into albums(id,author_id,is_event,event_hold_guest,visibility,published_at) values(${event},${owner},true,true,'public',now());
 insert into album_media(id,album_id,media_id) values(${id(22)},${event},${id(40)});
 insert into album_media(id,album_id,media_id,visibility) values(${id(23)},${event},${id(41)},'public');`);
    assert.equal(await visible(id(40)), false);
    assert.equal(await visible(id(41)), true);
    await exec(
      `update albums set cover_media_id=${id(41)} where id=${event};select mod_media_review(${id(23)},false,'test')`
    );
    assert.equal(await visible(id(41)), false);
    assert.equal(await waiting(), 2);
  } finally {
    await db.close();
  }
});
