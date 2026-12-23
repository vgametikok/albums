import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('the slideshow author is the current album owner, even after a profile rename', async () => {
  const db = new PGlite();
  const id = (n) => '00000000-0000-4000-8000-00000000000' + n;
  const author = id(1),
    other = id(2),
    album = id(3);
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.test',true),'')::uuid
      $$;
      create table profiles(id uuid primary key, username text, avatar_url text);
      create table albums(id uuid primary key, author_id uuid, is_event bool default false, shared bool default false);
      insert into profiles values ('${author}', 'kate', null),('${other}', 'sam', null);
      insert into albums(id,author_id) values ('${album}','${author}');
      create function can_view_album(uuid,uuid) returns boolean language sql stable as $$
        select shared or author_id = $2 from public.albums where id=$1
      $$;
      create function can_edit_album(uuid) returns boolean language sql as $$ select true $$;
    `);
    await db.exec(
      await readFile(new URL('../../supabase/migrations/064_album_story_designs.sql', import.meta.url), 'utf8')
    );
    const login = (u) =>
      db.exec("reset role; set request.test='" + (u || '') + "'; set role " + (u ? 'authenticated' : 'anon'));
    const read = async () =>
      (await db.query('select album_story_design_get($1) as design', [album])).rows[0].design;
    const save = async (name, prev = null) =>
      (
        await db.query(
          "select album_story_design_set($1,'tall-fill','sea','hand','ru',null,$2,$3)::text as stamp",
          [album, name, prev]
        )
      ).rows[0].stamp;
    await login(null);
    assert.equal(await read(), null);
    await assert.rejects(save('Me'), /permission denied/);
    await login(other);
    await assert.rejects(save('Guest'), /not allowed/);
    await login(author);
    await assert.rejects(db.query('select * from album_story_designs'), /permission denied/);
    assert.equal((await read()).username, 'kate');
    for (const spoof of ['@sam', 'x@sam', '＠sam', '﹫sam', 'ab\u202Eс', '\nsam', 'X'.repeat(49)])
      await assert.rejects(save(spoof), /check constraint/);
    const stamp = await save('秋と夏 · Лена');
    assert.equal((await read()).custom_name, '秋と夏 · Лена');
    await assert.rejects(save('Old tab'), /stale design/);
    await assert.rejects(save('@kate', stamp), /check constraint/);
    await save(null, stamp);
    await db.exec(
      "reset role; update profiles set username='katya' where username='kate'; update albums set shared=true"
    );
    await login(null);
    assert.equal((await read()).username, 'katya');
    assert.equal((await read()).custom_name, null);
    await login(other);
    await assert.rejects(save('Collaborator'), /not allowed/);
    await db.exec('reset role; update albums set is_event = true');
    await login(author);
    assert.equal(await read(), null);
    await assert.rejects(save('Event'), /not allowed/);
    await db.exec('reset role; delete from albums');
    assert.equal((await db.query('select * from album_story_designs')).rows.length, 0);
  } finally {
    await db.close();
  }
});
