// New-account and community flows use local HTTP fixtures only.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runSuite, file, photo } from './browser-env.mjs';
import { LANGS } from '../../js/i18n.js';
import { owner } from './fixture.mjs';

const viewer = {user:'owner'};
const published = {id:'a',author_id:owner,title:'Paris',published_at:'2026-04-01',is_event:false};
const invalid = {name:'broken.jpg', mimeType:'image/jpeg',buffer:Buffer.from('bad jpg')};
const input = 'input[type=file]';
const first = '#app.upload-start #choose-files';
const row = i => ({
  id:'aaaa1111-1111-4111-8111-' + String(i).padStart(12, '0'), title:'Photo ' + i, description:i===1 ? 'Day one. <b>Hello</b>' : null,
  author_name:'Sarah', author_username:'sarah', cover_path:'r2/cover'+i, thumb1_path:'r2/first'+i, thumb2_path:'r2/second'+i,
});
const html = await readFile(file('../../social/index.html'),'utf8');
const cached = html.replace('id="feed-ssr"', 'id="feed-ssr" data-seed="same123" data-ssr="1"');
const cards = '.album-stream > [data-album-id]';
const widthCheck = (locator) => locator.evaluate(el=>{
  const b=el.getBoundingClientRect();
  return b.top>=0 && b.bottom<=innerHeight && b.left>=0 && b.right<=innerWidth &&
    el.contains(document.elementFromPoint(b.x+b.width/2, b.y+b.height/2));
});

await runSuite(async check=>{
  for (const locale of Object.keys(LANGS)) {
    await check('first upload ' + locale,{...viewer,locale,width:360},async({p,go,tables,requests})=>{
      await go('/start.html');
      await p.waitForSelector(first);
      assert.equal(new URL(p.url()).pathname,'/editor.html');
      assert.equal(await p.getAttribute('html','lang'),locale);
      const copy = (await import('../../js/i18n/'+locale+'.js')).default;
      assert.equal(await p.innerText('#upload-welcome h1'),copy.upload_first);
      assert.equal((await p.textContent('#upload-label')).trim(),copy.upload_button);
      assert.equal(await p.locator('#app .editor-side:visible, #voice-tools:visible, #f-title:visible, .start-option:visible').count(),0);
      for (const [width,height] of [[320,568],[360,640],[390,844],[1280,860]]) {
        await p.setViewportSize({width,height});
        await p.evaluate(()=>document.fonts.ready);
        const hit = await widthCheck(p.locator('#upload-label'));
        assert.ok(hit,locale+' '+width+' CTA is in first viewport');
        const b = await p.locator(first).boundingBox();
        if (width<500 && height>600) assert.ok(b.width>=width*.86 && b.height>=height*.5);
        assert.ok(await widthCheck(p.locator('.ink-feed')));
        assert.equal(await p.innerText('.ink-feed'),copy.feed_short);
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
      }
      const [chooser]=await Promise.all([p.waitForEvent('filechooser'),p.click(first,{position:{x:30,y:40}})]);
      assert.equal(chooser.isMultiple(),true);
      await chooser.setFiles([]);
      assert.equal(tables.albums.length,0);
      assert.equal(requests('/sign-upload').length,0);
      assert.equal(requests('/create-order').length,0);
    });
  }
  await check('broken first photo, retry then one private draft',viewer,async({p,go,tables,requests})=>{
    await go('/editor.html');
    await p.locator(input).first().setInputFiles(invalid);
    await p.waitForSelector('#upload-error:visible');
    assert.equal(tables.albums.length,0);
    assert.equal(requests('/sign-upload').length,0);
    await p.waitForSelector('.quick-thumb.failed');
    await p.click('.upload-failure button:last-child');
    await p.locator(input).first().setInputFiles([photo,photo,photo]);
    await p.waitForSelector('#finish-album:enabled');
    assert.equal(await p.locator('#upload-label:visible,#upload-error:visible').count(),0);
    assert.equal(await p.locator('#quick-preview .quick-thumb').count(),3);
    assert.equal(tables.albums.length,1);
    assert.equal(tables.albums[0].visibility,'private');
    assert.ok(!tables.albums[0].published_at);
    assert.equal(await p.inputValue('input[name=vis]:checked'),'public');
    assert.ok(await p.locator('#voice-tools button').isVisible());
    assert.equal(await p.locator('#f-title').inputValue(),'');
    assert.equal(await p.locator('.ink-feed').getAttribute('href'),'/social/');
  });
  await check('text entry and cancel do not require a photo',viewer,async({p,go,tables,requests})=>{
    await go('/editor.html');
    await p.click('#editor-text');
    await p.keyboard.press('Escape');
    assert.equal(tables.albums.length,0);
    await p.click('#editor-text');
    await p.fill('.modal textarea','First chapter');
    await p.click('.modal .btn-primary');
    await p.waitForSelector('#f-title');
    assert.equal(tables.albums.length,1);
    assert.equal(requests('/sign-upload').length,0);
    assert.equal(await p.innerText('.text-sample'),'First chapter');
    assert.equal(await p.inputValue('input[name=vis]:checked'),'public');
    assert.equal(tables.albums[0].visibility,'private');
    assert.equal(tables.albums[0].draft_audience,'public');
    assert.equal(await p.isVisible('#voice-tools'),false);
  });
  await check('new user can leave the editor without a redirect loop',{...viewer,width:1280},async({p,go,tables})=>{
    await go('/start.html');
    await p.waitForSelector(first);
    await p.click('.ink-work');
    await p.waitForSelector('.start-options');
    assert.equal(tables.albums.length,0);
    await p.click('.start-option[href="/editor.html"]');
    await p.waitForSelector(first);
  });
  for (const [name,options,selector] of [
    ['guest',{user:'guest'},'.create-google'],['signed out',{user:null},'.create-google'],
    ['returning',{draft:true},'.album-link'],['published',{tables:{albums:[published]}},'.album-link'],
    ['host',{paid:true},'.start-option[href="/event.html"]'],
    ['existing event',{rpc:{my_event_albums:[{id:'test'}]}},'.start-option[href="/event.html"]'],
    ['invited',{rpc:{my_shared_albums:[{...published,role:'editor',visibility:'friends'}]}},'.album-link'],
    ['unknown balance',{fail:['/rest/v1/rpc/my_event_credits']},'.load-issue'],
    ['unknown albums',{fail:['/rest/v1/albums']},'.load-issue'],
  ]) await check('workspace preserves '+name,{...viewer,...options},async({p,go,requests})=>{
    await go('/start.html');
    await p.waitForSelector(selector);
    assert.equal(new URL(p.url()).pathname,'/start.html');
    assert.equal(requests('/sign-upload').length,0);
    assert.equal(requests('/create-order').length,0);
  });

  for (const option of ['&audience=1','']) {
    await check('reminder after sign in restores album and audience ' + option, {}, async ({p,go})=>{
      const id = row(1).id;
      await go('/editor.html?id=' + id + option + '&ignore=invalid');
      await p.waitForSelector('.create-google');
      assert.equal(await p.innerText('.create-intro h1'),'Edit album');
      assert.equal(await p.locator('.create-steps, .create-link').count(),0);
      await p.click('.create-google');
      await p.waitForURL('**/auth/v1/authorize?*');
      const callback = new URL(new URL(p.url()).searchParams.get('redirect_to'));
      assert.equal(callback.pathname,'/editor.html');
      assert.equal(callback.searchParams.get('id'),id);
      assert.equal(callback.searchParams.has('ignore'),false);
      assert.equal(callback.searchParams.get('audience'),option ? '1' : null);
    });
  }
  for (const lang of Object.keys(LANGS)) {
    await check('reminder opt-out needs a user click ' + lang, {width:320,touch:true}, async ({p,go,all})=>{
      const copy = (await import('../../js/i18n/'+lang+'.js')).default;
      const token = row(1).id;
      let calls=0;
      await p.route('**/functions/v1/notify/unsubscribe',async r=>{
        calls++;
        assert.equal(r.request().method(),'POST');
        assert.equal(r.request().postData(),'token='+token);
        assert.equal(r.request().headers().referer,undefined);
        await r.fulfill({json:{ok:true}});
      });
      await go('/reminders.html?lang='+lang+'#'+token);
      await p.waitForSelector('button:visible');
      assert.equal(await p.innerText('button'),copy.reminders_button);
      assert.equal(await p.innerText('h1'),copy.reminders_title);
      assert.equal(new URL(p.url()).hash,'');
      assert.equal(calls,0);
      assert.equal(all.length,0);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await p.click('button');
      await p.waitForSelector('button',{state:'hidden'});
      assert.equal(calls,1);
      assert.equal(await p.innerText('#message'),copy.reminders_off);
      await go('/reminders.html?lang='+lang+'#bad');
      await p.getByText(copy.reminders_invalid,{exact:true}).waitFor();
      assert.equal(await p.locator('button:visible').count(),0);
      assert.equal(calls,1);
    });
  }
  await check('header sign-in in personal path returns directly to editor',{},async({p,go})=>{
    await go('/personal/');
    await p.click('.ink-login');
    await p.click('.create-google');
    await p.waitForURL('**/auth/v1/authorize?*');
    const callback = new URL(new URL(p.url()).searchParams.get('redirect_to'));
    assert.equal(callback.pathname,'/editor.html');
  });
  await check('single rectangular cover, short description and compact byline',{
    width:390,rpc:{feed_recommended:[row(1),{...row(2),cover_path:null},row(3)]},
  },async({p,go,requests})=>{
    await go('/');
    await p.click('.ink-feed');
    await p.waitForSelector(cards);
    assert.equal(new URL(p.url()).pathname,'/social/');
    assert.deepEqual(requests('/sign-view').at(-1).body.paths,['r2/cover1','r2/first2','r2/cover3']);
    assert.equal(await p.locator('.card-cover img').count(),3);
    assert.equal(await p.locator('.card-description').count(),1);
    assert.equal(await p.locator('.card-description b').count(),0);
    assert.equal(await p.locator('.card-description').textContent(),'Day one. <b>Hello</b>');
    for (const width of [320,360,384,390,414,555,600,720]) {
      await p.setViewportSize({width,height:820});
      const bounds = await p.locator(cards).evaluateAll(ns => ns.map(n=>{
        const rect = s=>n.querySelector(s).getBoundingClientRect();
        return { x:rect('.card-cover').left,w:rect('.card-cover').width,top:rect('.card-cover').top,
          bottom:rect('.card-meta').bottom,radius:getComputedStyle(n.querySelector('.card-cover')).borderRadius };
      }));
      assert.ok(bounds.every(b=>Math.abs(b.x)<.1 && Math.abs(b.w-width)<.1 && b.radius==='0px'),JSON.stringify(bounds));
      for (let i=1;i<bounds.length;i++) assert.ok(Math.abs(bounds[i].top-bounds[i-1].bottom)<=3.1);
    }
  });
  await check('reload cached feed, fixed seed for pagination, no repeated albums',{width:390},async({p,go})=>{
    const seeds=[];
    await p.route('**/social/',r=>r.fulfill({contentType:'text/html',body:cached}));
    await p.route('**/rest/v1/rpc/feed_recommended',r=>{
      const body=r.request().postDataJSON();
      seeds.push(body);
      return r.fulfill({json:body.p_offset?[row(26),row(27),row(27)]:Array.from({length:26},(_,i)=>row(i+1))});
    });
    await go('/social/');
    await p.waitForSelector(cards);
    assert.equal(seeds[0].p_seed,'same123');
    const initial=await p.locator(cards).first().getAttribute('data-album-id');
    await p.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
    await p.waitForFunction(sel=>document.querySelectorAll(sel).length===27,cards);
    assert.equal(seeds[0].p_seed,seeds[1].p_seed);
    assert.equal(seeds[1].p_offset,26);
    await p.reload();
    await p.waitForSelector(cards);
    assert.notEqual(seeds[2].p_seed,seeds[0].p_seed);
    assert.notEqual(await p.locator(cards).first().getAttribute('data-album-id'),initial);
    assert.equal(await p.evaluate(()=>scrollY),0);
    await p.click('.ink-feed');
    await p.waitForSelector(cards);
    assert.notEqual(seeds.at(-1).p_seed,'same123');
    assert.notEqual(seeds.at(-1).p_seed,seeds[2].p_seed);
  });
  await check('desktop mosaics and trending ranking survive reload',{width:1240,rpc:{
    feed_recommended:[row(1),row(2)],trending_albums:[row(2),row(1)]}},
    async({p,go,origin})=>{
      await p.route('**/functions/v1/r2-sign/sign-view', r=>{
        const urls = Object.fromEntries(r.request().postDataJSON().paths.map(k=>[k,origin+'/img/demo/coast.webp?'+k]));
        return r.fulfill({json:{urls}});
      });
      await go('/social/');
      await p.waitForSelector(cards);
      assert.equal(await p.locator('.card-cover img').count(),6);
      await p.click('[data-mode="trending"]');
      await p.waitForSelector('.feed-tabs [data-mode=trending].on');
      await p.reload();
      await p.waitForSelector(cards);
      assert.equal(await p.locator('.card-title').first().textContent(),'Photo 2');
    });
});
