// Real 055 queue/mark + 066 SQL, in memory. Fake auth, net and time travel.
// No production accounts, network calls or email.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const sql = name => readFile(new URL('../../supabase/migrations/'+name+'.sql', import.meta.url),'utf8');
const previous = await sql('055_email_log');
const migration = await sql('066_album_reminders');
const uid = n => '11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const album = n => '22222222-2222-4222-8222-'+String(n).padStart(12,'0');
const edit = (n, patch) => "update albums set "+patch+" where id='"+album(n)+"';";
const insert = (n, owner, phase='draft', extras='') => `
  insert into albums(id,author_id,visibility,published_at) values
  ('${album(n)}','${uid(owner)}','${phase==='draft'?'private':phase}',${phase==='draft'?'null':"now() - interval '30 days'"});`+
  (extras ? edit(n, extras) : '');

test('album mail, server clock, privacy, retries and one-time release', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const run = s => db.exec(s);
  const scalar = async s => Object.values((await db.query('select '+s)).rows[0])[0];
  const count = (table, cond = 'true') => scalar('count(*)::integer from '+table+' where '+cond);
  const due = n => scalar("due_at from album_mail.schedule where album_id='"+album(n)+"' and due_at is not null");
  const forceDue = () => run("update album_mail.schedule set due_at=now() - interval '1 second' where due_at is not null and job_id is null");
  const invoke = () => scalar('email_claim(20)');
  const inspect = id => scalar('email_album_check('+id+')');
  await run(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create table auth.users(id uuid primary key, email text, is_anonymous boolean default false,
      email_confirmed_at timestamptz default now(), deleted_at timestamptz, banned_until timestamptz, raw_user_meta_data jsonb);
    create schema net;
    create table net.calls(id serial, url text);
    create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$
      insert into net.calls (url) values(url) returning id::bigint $$;
    create table profiles(id uuid primary key, display_name text, username text, plan_until timestamptz,
      banned_at timestamptz, deleted_at timestamptz);
    create type visibility_level as enum ('private','public','friends');
    create table albums(id uuid primary key, author_id uuid references profiles, title text, visibility visibility_level,
      published_at timestamptz, created_at timestamptz default now(), hidden_at timestamptz, moderation_status text default 'approved', is_event boolean default false,
      event_source_id uuid, event_tier text, event_storage_gb int, event_storage_until timestamptz);
    create table paypal_orders (order_id text, tier text, kind text, storage_gb int, amount numeric);
    insert into profiles(id) values ${Array.from({length:16},(_,n)=>"('"+uid(n+1)+"')").join(',')};
    insert into auth.users(id,email) select id, id::text||'@example.org' from profiles;
    ${previous.slice(previous.indexOf('create table if not exists public.email_config'),previous.indexOf('create or replace function public.email_kick()'))}
    ${previous.slice(previous.indexOf('create or replace function public.email_mark('),previous.indexOf('-- ---------------------------------------------------------------- расписание'))}
    set test.uid='${uid(1)}';
    update email_user_state set locale='ru' where user_id='${uid(1)}';
    ${insert(1,1,'public') + insert(2,1,'private') + insert(3,1,'friends') + insert(4,1,'draft',"visibility='public',moderation_status='pending'")}
    ${insert(5,2,'draft') + insert(6,2,'public',"hidden_at=now()") + insert(7,2,'private',"moderation_status='rejected'")}
    ${insert(8,2,'private','is_event=true') + insert(9,2,'draft',"event_source_id='"+album(8)+"'")}
    ${[3,4,5,6,7,8,9].map(n=>insert(n+10,n,'public')).join('')}
    update auth.users set email='tg123@telegram.local' where id='${uid(3)}';
    update auth.users set email_confirmed_at=null where id='${uid(4)}';
    update auth.users set deleted_at=now() where id='${uid(5)}';
    update auth.users set banned_until=now()+interval '1 day' where id='${uid(6)}';
    update auth.users set is_anonymous=true where id='${uid(7)}';
    update profiles set deleted_at=now() where id='${uid(8)}';
    update profiles set banned_at=now() where id='${uid(9)}';
  `);
  await run(migration);
  await run(migration);
  await t.test('no send or visibility changes on installation, no client access', async () => {
    await run('select email_kick()');
    for (const table of ['email_log','net.calls','album_mail.schedule']) assert.equal(await count(table),0);
    assert.equal(await count('album_mail.eligible'),5);
    assert.equal(await count('albums','draft_audience is not null'),0);
    assert.equal(await scalar("visibility from albums where id='"+album(2)+"'"),'private');
    for (const role of ['authenticated','anon']) {
      assert.equal(await scalar("has_schema_privilege('"+role+"','album_mail','USAGE')"),false);
      for (const rpc of ['email_claim(integer)','email_kick()','email_album_check(bigint)','email_album_disable(uuid)']) {
        assert.equal(await scalar("has_function_privilege('"+role+"','"+rpc+"','EXECUTE')"),false);
        assert.equal(await scalar("has_function_privilege('service_role','"+rpc+"','EXECUTE')"),true);
      }
    }
  });
  await t.test('one digest per author, correct lists and no duplicate queue', async () => {
    assert.equal(await scalar('album_mail.start_once()'),5);
    assert.equal(await scalar('album_mail.start_once()'),0);
    await run('select email_kick(); select email_kick()');
    assert.equal(await count('email_log'),2);
    assert.equal(await inspect(1),null);
    const jobs = await invoke();
    assert.equal(jobs.length,2);
    assert.equal(jobs[0].count,4);
    assert.equal(jobs[0].kind,'album_reminder');
    assert.equal(jobs[0].to,null);
    assert.deepEqual(await invoke(),[]);
    const info = await inspect(1);
    assert.equal(info.locale,'ru');
    assert.equal(info.to,uid(1)+'@example.org');
    assert.match(info.payload.dates[album(1)],/^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(info.payload.closed,[album(2),album(3)]);
    assert.deepEqual(info.payload.draft,[album(4)]);
    assert.deepEqual(info.payload.public,[album(1)]);
    assert.equal((await inspect(2)).to,uid(2)+'@example.org');
    assert.ok(!JSON.stringify(jobs).includes(info.payload.token));
  });
  await t.test('late publication, removal, opt-out, no stale links at send time', async () => {
    await run(edit(4,"published_at=now(),moderation_status='approved'")+edit(2,"hidden_at=now()")+
      "delete from albums where id='"+album(3)+"'");
    let before = await inspect(1);
    assert.deepEqual(before.payload.draft,[]);
    assert.deepEqual(before.payload.closed,[]);
    assert.deepEqual(before.payload.public,[album(1)]);
    await run("select email_mark(1,'sent','sent-1')");
    assert.equal(await inspect(1),null);
    const opt = (await inspect(2)).payload.token;
    await run("select email_album_disable('"+opt+"'); select email_album_disable('"+opt+"')");
    assert.equal(await inspect(2),null);
    await run("select email_mark(2,'skipped');"+insert(20,2,'draft'));
    assert.equal(await count('album_mail.schedule',"user_id='"+uid(2)+"' and due_at is not null"),0);
    assert.equal(await count('album_mail.schedule',"album_id='"+album(3)+"'"),0);
  });
  await t.test('exact 24h server clock, delayed publish, state switches and one lifetime reminder per phase',async()=>{
    assert.equal(await scalar('album_mail.start_once()'),0);
    await run(insert(21,1,'draft',"draft_audience='public'"));
    assert.equal(await scalar("visibility from albums where id='"+album(21)+"'"),'private');
    const initial = await due(21);
    assert.ok(Math.abs(initial.getTime()-Date.now()-86400000)<10000);
    await run(edit(21,"title='A new title',visibility='private'"));
    assert.deepEqual(await due(21),initial);
    await run("set test.uid='"+uid(2)+"'");
    await assert.rejects(run(edit(21,"draft_audience='friends'")),/Only the album owner/);
    await run("set test.uid='"+uid(1)+"'");
    await run(edit(21,"published_at='2020-01-01',visibility='friends'"));
    assert.equal(await scalar("draft_audience from albums where id='"+album(21)+"'"),null);
    assert.equal(await count('album_mail.schedule',"phase='draft' and due_at is not null and album_id='"+album(21)+"'"),0);
    const after = await due(21);
    assert.ok(after.getTime()>=initial.getTime());
    await run(edit(21,"visibility='private'"));
    assert.deepEqual(await due(21),after);
    await run("select email_kick()");
    assert.deepEqual(await invoke(),[]);
    await forceDue();
    await run("select email_kick()");
    const [job] = await invoke();
    assert.deepEqual((await inspect(job.id)).payload.closed,[album(21)]);
    assert.deepEqual((await inspect(job.id)).payload.public,[album(4)]);
    await run("select email_mark("+job.id+",'sent','sent-2');"+edit(21,"visibility='public'")+edit(21,"visibility='private'"));
    await forceDue();
    assert.equal(await scalar('album_mail.enqueue_due()'),0);
  });
  await t.test('retry refreshes status, opt-out leaves account mail alone, limits protect purchases',async()=>{
    await run(insert(22,10,'draft')+insert(23,11,'private')+insert(24,12,'public')+insert(25,13,'public'));
    await forceDue();
    await run("select email_kick();update email_config set daily_cap=23");
    const jobs=await invoke();
    assert.equal(jobs.length,1);
    const id=jobs[0].id;
    const opt=(await inspect(id)).payload.token;
    await run("select email_mark("+id+",'retry',null,'network');select email_album_disable('"+opt+"')");
    assert.equal(await scalar("status from email_log where id="+id),'skipped');
    await run("insert into email_log(kind,user_id,dedupe_key) values('welcome','"+uid(10)+"','welcome10')");
    assert.deepEqual((await invoke()).map(j=>j.kind),['welcome']);
    assert.deepEqual(await invoke(),[]);
    await run('update email_config set daily_cap=90; update album_mail.settings set enabled=false');
    assert.deepEqual(await invoke(),[]);
    await run('update album_mail.settings set enabled=true');
    const retry = await invoke();
    assert.equal(retry.length,3);
    await run("select email_mark("+retry[0].id+",'retry');update email_log set send_after=now();"+
      "update auth.users set banned_until=now()+interval '1 day' where id='"+uid(11)+"'");
    assert.equal((await invoke())[0].id,retry[0].id);
    assert.equal(await inspect(retry[0].id),null);
  });
});
