import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { drain, render, sendResend, LOCALES, type EmailJob, type Outgoing, type DrainDeps } from './email.ts';
import { optOut } from '../notify/opt-out.ts';

const id = (n: number) => '00000000-1111-4222-8333-' + String(n).padStart(12, '0');
const unSub = 'https://project.supabase.co/functions/v1/notify/unsubscribe';
const to = 'owner@example.org';
const payload = { draft: [id(1), id(2)], closed: [id(3)], public: [id(4)], token: id(5) };
const job: EmailJob = {
  kind: 'album_reminder', id: 9, name: '<private name>', username: 'secret', to: null, payload,
  album: { id: id(7), title: 'private album title' },
};

Deno.test('each combination has HTML and plain text in each language, no personal content', () => {
  for (const locale of LOCALES) {
    const subjects = new Set<string>();
    for (let mask = 1; mask < 8; mask++) {
      const opts = { draft: mask & 1 ? payload.draft : [], closed: mask & 2 ? payload.closed : [],
        public: mask & 4 ? payload.public : [], token: payload.token };
      const r = render({ ...job, locale, payload: opts })!;
      assert(r);
      assertEquals(r.locale, locale);
      assertStringIncludes(r.html, 'lang="' + locale + '"');
      assert(r.subject.length > 4 && r.subject.length < 120);
      subjects.add(r.subject);
      for (const part of [r.html.replaceAll('&amp;', '&'), r.text]) {
        assert(!/private name|private album title|secret|[{}]|\bundefined\b|join[.]html|<img/i.test(part));
        for (const draft of opts.draft) assertStringIncludes(part, 'https://albums.ink/editor.html?id=' + draft);
        for (const closed of opts.closed) assertStringIncludes(part, 'https://albums.ink/editor.html?id=' + closed + '&audience=1');
        for (const pub of opts.public) assertStringIncludes(part, 'https://albums.ink/album.html?id=' + pub);
        assertStringIncludes(part, 'https://albums.ink/reminders.html?lang=' + locale + '#' + payload.token);
        for (const key of ['draft','closed','public'] as const) {
          for (const album of payload[key]) assertEquals(part.split(album).length - 1, Number(opts[key].includes(album)));
        }
        assertEquals(part.split(payload.token).length - 1, 1);
      }
    }
    assertEquals(subjects.size,4);
  }
});

Deno.test('multiple albums are identifiable by date, same-day links have distinct labels', () => {
  const dates = { [id(1)]: '2026-12-09', [id(2)]: '2026-12-09', [id(3)]: '2026-02-22' };
  const message = render({ ...job, locale: 'en', payload: { ...payload, dates, draft:[id(1),id(2),id(3)], closed:[],public:[] } })!;
  assertStringIncludes(message.text, 'Dec 9, 2026 · 1');
  assertStringIncludes(message.text, 'Dec 9, 2026 · 2');
  assertStringIncludes(message.text, 'Feb 22, 2026');
});

Deno.test('no empty, duplicate or injected links', () => {
  for (const bad of [{}, { ...payload, token: 'invalid' }, { ...payload, public: [id(1)] },
    { ...payload, draft: [], public: [], closed: [] }, { ...payload, closed: ['" onclick="alert(1)'] }]) {
    assertEquals(render({...job,payload:bad}),null);
  }
});

Deno.test('refresh each job at delivery, suppress stale items, transient failure retries, RFC 8058',async()=>{
  const sent: Outgoing[] = [];
  const status: string[] = [];
  const logs: unknown[] = [];
  const deps: DrainDeps = {
    apiKey: 'offline', unsubscribeBase: unSub, log: (...args)=>logs.push(args),
    claim: async () => [job,{...job,id:10,to},{...job,id:11,to}],
    mark: async (_id,result) => { status.push(result); },
    checkReminder: async n => {
      if (n===10) return null;
      if (n===11) throw Error('temporary outage');
      return { to, locale:'ru', payload: { ...payload, closed: [], draft: [] } };
    },
    send: async message => {
      sent.push(message);
      return await sendResend('test', message, async (_url, options)=>{
        const req = JSON.parse(String(options.body));
        assertEquals(req.headers['List-Unsubscribe'], '<' + unSub + '?token=' + payload.token + '>');
        assertEquals(req.headers['List-Unsubscribe-Post'],'List-Unsubscribe=One-Click');
        assertEquals(req.to,[to]);
        return Response.json({id:'test'});
      });
    },
  };
  await drain(deps);
  assertEquals(sent.length,1);
  assertEquals(status,['sent','skipped','retry']);
  assertEquals(sent[0].ref,'albums-email-9');
  assert(!sent[0].text.includes(id(1)) && !sent[0].text.includes(id(3)));
  assertStringIncludes(sent[0].text,id(4));
  assertStringIncludes(sent[0].subject,'соцсетях');
  assert(!JSON.stringify(logs).includes(to));
  assert(!JSON.stringify(logs).includes(payload.token));
  await drain({...deps,dryRun:true});
  assertEquals(sent.length,1);
  assert(!JSON.stringify(logs).includes(to));
  assert(!JSON.stringify(logs).includes(payload.token));
});

Deno.test('unsubscribe needs a deliberate POST, is scoped and never echoes a token',async()=>{
  const calls: string[]=[];
  const disable = async (key: string) => { calls.push(key); };
  const url = unSub + '?token=' + payload.token;
  const post = (u:string,body:BodyInit) => new Request(u,{method:'POST',body});
  assertEquals((await optOut(new Request(url), disable)).status,405);
  assertEquals((await optOut(post(url,new URLSearchParams({})),disable)).status,400);
  assertEquals((await optOut(post(unSub,new URLSearchParams({token:'no'})),disable)).status,400);
  assertEquals((await optOut(post(unSub,'{}'),disable)).status,415);
  assertEquals(calls.length,0);
  const form = new FormData();
  form.set('List-Unsubscribe','One-Click');
  const human = () => post(unSub,new URLSearchParams({token:payload.token}));
  for (const request of [human(), post(url,new URLSearchParams({'List-Unsubscribe':'One-Click'})),post(url,form)]) {
    const result=await optOut(request,disable);
    assertEquals(result.status,200);
    assertEquals(result.headers.get('Access-Control-Allow-Origin'),'https://albums.ink');
    assertEquals(await result.json(),{ok:true});
  }
  assertEquals(calls,[payload.token,payload.token,payload.token]);
  assertEquals((await optOut(human(), async () => { throw Error('offline'); })).status,503);
});
