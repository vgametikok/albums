// Offline HTTP fixtures. Exercise the real Supabase browser SDK, image
// processing and form handlers without a project, a transaction or a mailbox.
import { readFile } from 'node:fs/promises';
const config = await readFile(new URL('../../js/config.js', import.meta.url), 'utf8');
const testConfig = config
  .replace(/const SUPABASE_URL = '[^']+'/,"const SUPABASE_URL = location.origin")
  .replace(/const SUPABASE_KEY = '[^']+'/,"const SUPABASE_KEY = 'local-placeholder'");
export const owner = '11111111-1111-4111-8111-111111111111';
const friend = '22222222-2222-4222-8222-222222222222';
const example = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const event = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

// In-memory mono PCM, so the player has audio bytes to decode in offline tests.
export function tone(seconds) {
  const rate = 16000,
    length = seconds * rate * 2;
  const wav = Buffer.alloc(44 + length);
  wav.write('RIFF');
  wav.writeUInt32LE(length + 36, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(length, 40);
  for (let i = 0; i < length / 2; i++)
    wav.writeInt16LE(Math.round(1000 * Math.sin((440 * Math.PI * 2 * i) / rate)), 44 + i * 2);
  return wav;
}

function session(anonymous) {
  return {
    access_token: 'offline-session', refresh_token: 'offline-refresh', token_type: 'bearer',
    expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600,
    user: { id: owner, is_anonymous: anonymous, user_metadata: {} },
  };
}

export async function sandbox(context, origin, options = {}) {
  const requests = [];
  const tables = {
    albums: [], album_media: [], album_chapters: [], album_galleries: [], album_texts: [],
    album_collaborators: [], album_exceptions: [], media: [], profiles: [{ id: friend, username: 'friend' }],
    ...options.tables,
  };
  if (options.draft) tables.albums.push({id: example, title: 'Sunday picnic', visibility: 'private',
    published_at: null, author_id: owner, event_source_id: null, is_event: false});
  if (options.user) await context.addInitScript(({ origin, value }) => {
    if (location.origin === origin) localStorage.setItem('sb-127-auth-token', JSON.stringify(value));
  }, { origin, value: session(options.user === 'guest') });
  const roles = options.user === 'guest' ? 'guest' : 'person';
  const json = (r, data, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  let uploads = 0;
  const storage = new Map(options.storedMedia), designs = new Map(), narration = new Map();
  await context.route('**/*', async r => {
    const request = r.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (url.origin !== origin) {
      if (url.hostname === 'www.paypal.com') {
        requests.push({ path: '/fake-provider', method });
        return r.fulfill({ contentType: 'text/html', body: '<html>PayPal test</html>' });
      }
      if (url.hostname === 'telegram.org') return r.fulfill({ contentType:'text/javascript', body: '' });
      if (url.hostname === 'accounts.google.com') return r.fulfill({ contentType: 'text/html', body: 'Sign-in' });
      return r.abort();
    }
    if (path === '/js/config.js') return r.fulfill({ contentType: 'text/javascript', body: testConfig });
    if (!/^\/(?:rest|auth|functions|storage|fixture)\//.test(path)) {
      if (method !== 'GET') return r.abort();
      return r.continue();
    }
    const body = request.headers()['content-type']?.includes('application/json') && request.postData() ? request.postDataJSON() : {};
    requests.push({ path, method, body, search: url.search });
    if (options.fail?.includes(path)) return json(r, { code:'offline', message: 'Failed in fixture' }, 403);
    if (path === '/auth/v1/signup') return options.limited
      ? json(r,{code:'over_request_rate_limit',message:'Rate limit exceeded'},429) : json(r, session(true));
    if (path === '/auth/v1/authorize') return r.fulfill({ contentType: 'text/html', body: 'Sign-in' });
    if (path.startsWith('/fixture/') && options.storeMedia) {
      const key=url.searchParams.get('key');
      if (method==='PUT') {
        // Playwright WebKit does not expose Blob PUT bytes. It still sends
        // the request, but use the bundled fallback image when serving it.
        const bytes=request.postDataBuffer();
        if (bytes) storage.set(key,{contentType:request.headers()['content-type'],body:bytes});
        return json(r,{});
      }
      if (storage.has(key)) return r.fulfill(storage.get(key));
    }
    if (path.startsWith('/fixture/')) return json(r, {});
    if (path === '/functions/v1/r2-sign/sign-upload') {
      const mediaId = String(++uploads);
      return json(r, { mediaId, path: 'r2/photo-' + mediaId, thumbPath: 'r2/thumb-' + mediaId,
        putUrl: origin + '/fixture/put' + (options.storeMedia?'?key=r2/photo-'+mediaId:''),
        thumbPutUrl: origin + '/fixture/thumb' + (options.storeMedia?'?key=r2/thumb-'+mediaId:'') });
    }
    if (path === '/functions/v1/r2-sign/sign-view') {
      return json(r, { urls: Object.fromEntries((body.paths || []).map(k => [k, origin + (storage.has(k)?'/fixture/view?key='+k:'/img/demo/guest-photos.webp')])) });
    }
    if (path.startsWith('/functions/v1/paypal-webhook/')) {
      const charge = { small: '39.99', medium: '69.99', large: '129.99' };
      const result = { url: 'https://www.paypal.com/checkoutnow?token=mock', tier: body.tier,
        currency: 'USD', amount: charge[body.tier], ok: true };
      return json(r, { ...result, ...options.payment });
    }
    if (path.startsWith('/rest/v1/rpc/')) {
      const rpc = path.split('/').pop();
      if (rpc === 'album_collaborator_add') {
        tables.album_collaborators.push({ role:'editor', album_id:body.p_album, user_id:friend,
          profiles:{ username:body.p_username,display_name:'Chris' } });
        return json(r,{ok:true});
      }
      if (options.storeMedia) {
        if (rpc==='album_voice_set' || rpc==='album_voice_clear') {
          const item=tables.album_media.find(x=>x.id===body.p_am);
          const media=tables.media.find(x=>x.id===body.p_media);
          if (!item || rpc==='album_voice_set' && media?.kind!=='audio') return json(r,{message:'invalid link'},400);
          item.voice_media_id=media?.id || null;
          item.voice=media || null;
          return json(r,{ok:true});
        }
        if (rpc==='narration_set') {
          const m=tables.media.find(x=>x.id===body.p_media);
          narration.set(body.p_album,{path:m.storage_path,media_id:m.id,duration:body.p_duration,cues:[]});
          return json(r,{ok:true});
        }
        if (rpc==='narration_cues_set') {
          narration.get(body.p_album).cues=body.p_cues.map(c=>({...c,at:c.at_seconds}));
          return json(r,{ok:true});
        }
        if (rpc==='narration_get' && narration.has(body.p_album)) return json(r,narration.get(body.p_album));
        if (rpc==='album_story_design_set') {
          const updated_at=new Date().toISOString();
          const obj=Object.fromEntries(Object.entries(body).map(([k,v])=>[k.slice(2),v]));
          designs.set(body.p_album,{...obj,updated_at});
          return json(r,updated_at);
        }
        if (rpc==='album_story_design_get') return json(r,{username:roles,...designs.get(body.p_album)});
        if (rpc==='album_story_mode_set') {
          tables.albums.find(a=>a.id===body.p_album).story_mode=body.p_mode;
          return json(r,{ok:true});
        }
      }
      const values = {
        ensure_profile: { id: owner, display_name:'Alex', username:roles, plan:'free' },
        my_settings: { plan:'free' },
        my_event_credits: options.paid ? 1 : 0, my_event_albums: [],
        my_friends: { friends: [{ username:'friend', name:'Chris' }] }, album_collab_slots: { left:1, max:1, plan:'free' },
        album_invite_peek: { ok: true, title:'Mia & Leo', album_id:event, owner_name:'Mia', owner_username:'mia' },
        album_invite_accept: { ok:true }, album_text_upsert:{ id:'new',body:body.p_body,position:0 },
        ...options.rpc,
      };
      return json(r, values[rpc] ?? null);
    }
    if (!path.startsWith('/rest/v1/')) return json(r, {});
    const name = path.split('/').pop();
    if (!(name in tables)) return json(r, []);
    let rows = tables[name];
    for (const [col, value] of url.searchParams) {
      if (value.startsWith('eq.')) rows = rows.filter(x => String(x[col]) === value.slice(3));
      if (value === 'is.null') rows = rows.filter(x => x[col] == null);
      if (value === 'not.is.null') rows = rows.filter(x => x[col] != null);
      if (value.startsWith('in.(')) rows = rows.filter(x => value.slice(4, -1).split(',').includes(x[col]));
    }
    if (method === 'POST') {
      rows = (Array.isArray(body) ? body : [body]).map((x, i) => ({
        id: name === 'albums' ? example : name + '-' + (tables[name].length + i),
        ...(name==='albums'?{is_event:false, event_source_id:null, published_at:null}:{}), ...x,
      }));
      tables[name].push(...rows);
    }
    if (method === 'PATCH') rows.forEach(x => Object.assign(x, body));
    if (method === 'DELETE') tables[name] = tables[name].filter(x => !rows.includes(x));
    if (name === 'album_media') rows = rows.map(x => ({ ...x, media:tables.media.find(m => m.id === x.media_id) }));
    if (url.searchParams.has('limit')) rows = rows.slice(0, Number(url.searchParams.get('limit')));
    if (request.headers().accept?.includes('vnd.pgrst.object')) {
      if (rows.length !== 1) return json(r, {code:'PGRST116',message:'Unexpected number of rows'},406);
      return json(r, rows[0], method === 'POST' ? 201 : 200);
    }
    return json(r, rows, method === 'POST' ? 201 : 200);
  });
  return { requests, tables };
}
