// The signup and PayPal boundaries are local HTTP fixtures. These tests
// measure whether a task works, never a visitor's likelihood of doing it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { photo, runSuite } from './browser-env.mjs';
import { tone } from './fixture.mjs';
import { LANGS } from '../../js/i18n.js';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bytes = await readFile(photo);
const images = n => Array.from({length:n}, (_,i) => ({name:i + '.webp', mimeType:'image/webp', buffer:bytes}));
const wrong = {name:'bad.jpg', mimeType:'image/jpeg', buffer:Buffer.from('not an image')};
const makeAlbum = (owner, title, visibility = 'public') => ({
  album:{id, title, photos_count:2, visibility, moderation_status:'approved', published_at:'2026-10-01', cover_path:'r2/cover'},
  author:{name:'Alex Rivera', username:'alex'}, can_edit:owner, is_author:owner,
  has_narration:true, chapters:[], galleries:[],
  loose:[0,1].map(i=>({am_id:'m'+i, kind:'photo', mine:owner, path:'r2/photo-'+i, position:i})),
});
const narration_get = {path:'r2/audio',duration:42,cues:[{album_media_id:'m0',at:0}]};

const narrationMedia = {
  storeMedia: true,
  storedMedia: [[narration_get.path, {contentType:'audio/wav', body:tone(narration_get.duration)}]],
};
async function openNarrated(p,go) {
  await go('/album.html?id='+id);
  // A fresh tab can require a tap. Wait for decoded audio to advance,
  // not just the transient playing class while play() is still pending.
  const advanced=()=>Number(document.querySelector('.deck-seek')?.value)>0.15;
  await p.waitForFunction(()=>Number(document.querySelector('.deck-seek')?.value)>0.15 ||
    document.querySelector('.deck-hear:not([hidden])'));
  if(await p.isVisible('.deck-hear')) await p.click('.deck-hear');
  await p.waitForFunction(advanced);
  assert.ok(await p.isVisible('.deck-viewer.playing'));
  assert.equal(await p.isVisible('.deck-note'),false);
}

async function reachable(locator) {
  const el = locator.first();
  await el.waitFor({state:'visible'});
  const result = await el.evaluate(async control => {
    control.scrollIntoView({block:'center',behavior:'instant'});
    await document.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const b=control.getBoundingClientRect();
    const hit=document.elementFromPoint(b.x+b.width/2, b.y+b.height/2);
    if (control.disabled || b.left < -1 || b.right > innerWidth+1 || !control.contains(hit)) {
      return [control.className, control.textContent.slice(0,50), hit?.className, b.toJSON()];
    }
  });
  assert.equal(result,undefined,JSON.stringify(result));
}
async function signedOut(p,href='/start.html') {
  const login = p.locator('#shell .ink-login');
  await login.waitFor();
  assert.equal(await login.getAttribute('href'),href);
  assert.ok(await login.evaluate(el => {
    const box=el.getBoundingClientRect();
    return box.x > innerWidth/2 && box.y < 50 && box.right < innerWidth;
  }));
}

await runSuite(async check => {
  for (const [i,locale] of Object.keys(LANGS).entries()) {
    const width = [390,360,1280,320,768,414][i%6];
    for (const user of [null,'owner']) {
      const role = user ? 'returning' : 'visitor';
      await check('QR ' + locale + ' ' + role,{locale,width,user}, async ({p,go,requests})=>{
        await go('/');
        await p.waitForSelector('#path-code svg');
        if (!user) await signedOut(p);
        await reachable(p.locator('.ink-links .ink-feed[href="/social/"]'));
        await reachable(p.locator('#path-qr .path-label'));
        await p.click('#path-qr');
        await p.waitForSelector('#cta-small:enabled');
        assert.equal(await p.getAttribute('html','lang'),locale);
        await p.click('#cta-top');
        const input = p.locator('.demo input');
        assert.equal(await input.evaluate(el=>el.multiple),true);
        await input.setInputFiles(images(3));
        await p.waitForFunction(()=>document.querySelectorAll('.demo-upload').length===3);
        await p.locator('.demo-views button').last().click();
        await p.locator('.demo-cell button').first().click();
        await p.locator('.demo-views button').first().click();
        assert.equal(await p.locator('.demo-upload').count(),2);
        await reachable(p.locator('.demo-own'));
        await p.click('.demo-own');
        await p.waitForSelector('.demo[open]',{state:'detached'});
        assert.equal(requests('/sign-upload').length,0);
        assert.equal(requests('/create-order').length,0);
        await p.click('#cta-small');
        if (user) {
          await p.waitForURL('https://www.paypal.com/**');
          assert.equal(requests('/fake-provider').length,1);
          assert.deepEqual(requests('/create-order').map(r=>r.body),[{tier:'small'}]);
        } else {
          await reachable(p.locator('.pay-dialog .pay-primary'));
          await p.click('.pay-cancel');
          assert.equal(requests('/create-order').length,0);
        }
      });
      await check('Personal ' + locale + ' ' + role,{locale,width,user}, async ({p,go,tables,requests})=>{
        await go('/');
        await p.waitForSelector('#path-code svg');
        await reachable(p.locator('#path-free .path-label'));
        await p.click('#path-free');
        await p.waitForSelector('.voice-rec:enabled');
        if (!user) await signedOut(p,'/editor.html');
        assert.equal(await p.getAttribute('html','lang'),locale);
        assert.equal(await p.locator('#voice :is(.voice-play,.voice-clear,.voice-download):visible').count(),0);
        await p.locator('.voice-cta').first().click();
        if (user) {
          await p.waitForSelector('#choose-files:enabled');
          assert.equal(await p.locator('#voice-tools:visible,#finish-album:visible,#f-title:visible,#audience:visible').count(),0);
          await reachable(p.locator('#upload-label'));
          assert.equal(tables.albums.length,0);
          await p.locator('input[type=file]').first().setInputFiles(images(2));
          await p.waitForFunction(()=>document.querySelectorAll('#quick-preview .quick-thumb').length===2 &&
            document.querySelector('#finish-album:not(:disabled)'));
          await reachable(p.locator('#voice-tools button'));
          assert.equal(await p.inputValue('[name=vis]:checked'),'public');
          await p.fill('#f-title','Weekend');
          await p.click('#finish-album');
          await p.waitForSelector('dialog.review-dialog');
          assert.equal(tables.albums[0].visibility,'private');
          assert.ok(!tables.albums[0].published_at);
          await p.click('dialog.review-dialog .btn-primary');
          await p.waitForURL('**/album.html?id=*');
          assert.equal(tables.albums.length,1);
          assert.equal(tables.albums[0].visibility,'public');
          assert.equal(tables.album_media.length,2);
          assert.ok(tables.albums[0].published_at);
        } else {
          await reachable(p.locator('.create-google'));
          assert.equal(await p.locator('#voice-tools, #finish-album').count(),0);
        }
        assert.equal(requests('/create-order').length,0);
        assert.equal(requests('/create-subscription').length,0);
      });
    }
  }

  await check('mixed files, 12 previews, deletion, replace, cancel and reset',{width:320},async ({p,go,all})=>{
    await go('/qr/#demo');
    await p.waitForSelector('.demo[open]');
    const file = p.locator('.demo input');
    await file.setInputFiles([wrong,...images(2)]);
    await p.waitForFunction(()=>document.querySelectorAll('.demo-upload').length===2);
    assert.match(await p.innerText('.demo-status'),/1\D.*JPEG/);
    await file.setInputFiles(images(11));
    await p.waitForFunction(()=>document.querySelectorAll('.demo-upload').length===12);
    assert.equal(await p.locator('.demo-add:visible').count(),0);
    await p.locator('.demo-delete').last().click();
    assert.equal(await p.locator('.demo-upload').count(),11);
    await file.setInputFiles(images(1));
    await p.waitForFunction(()=>document.querySelectorAll('.demo-upload').length===12);
    await p.click('.demo-reset');
    assert.equal(await p.locator('.demo-upload').count(),0);
    await file.setInputFiles(images(12));
    await p.keyboard.press('Escape');
    await p.waitForSelector('.demo[open]',{state:'detached'});
    await p.click('#cta-top');
    assert.equal(await p.locator('.demo-upload').count(),0);
    assert.equal(all.length,0);
  });

  for (const mode of ['record','deny','cancel','hidden','unsupported']) {
    await check('voice trial ' + mode, {width:375}, async ({p,go,all})=>{
      // Generate synthetic audio in Chromium. No physical microphone, server,
      // storage bucket or third-party recorder is involved.
      await p.addInitScript(mode=>{
        window.captures=0;
        if (mode==='unsupported') {
          Object.defineProperty(window,'MediaRecorder',{value:undefined});
          return;
        }
        Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async ()=>{
          window.captures++;
          if (mode==='deny') throw new DOMException('Permission denied','NotAllowedError');
          const context = new AudioContext();
          window.context=context;
          const osc=context.createOscillator();
          const dest=context.createMediaStreamDestination();
          osc.connect(dest);
          osc.start();
          await context.resume();
          window.track=dest.stream.getAudioTracks()[0];
          if (mode==='cancel') await new Promise(r=>window.grant=r);
          return dest.stream;
        }});
      },mode);
      await go('/personal/');
      await p.waitForSelector('.voice-strip button');
      assert.equal(await p.evaluate(()=>window.captures),0);
      if (mode==='unsupported') {
        assert.ok(await p.isDisabled('.voice-rec') || !await p.isVisible('.voice-rec'));
        return;
      }
      await p.click('.voice-rec');
      if (mode==='deny') {
        await p.waitForSelector('.voice-rec:enabled');
        assert.equal(await p.locator('.voice-play:visible').count(),0);
        assert.match(await p.innerText('.voice-status'),/microphone/i);
        return;
      }
      if (mode==='cancel') {
        await p.waitForFunction(()=>!!window.grant);
        await p.click('.voice-rec');
        await p.evaluate(()=>window.grant());
      } else {
        await p.waitForSelector('.voice-rec.recording');
        await p.waitForTimeout(850);
        if (mode==='hidden') {
          await p.evaluate(()=>{
            Object.defineProperty(document,'hidden',{value:true,configurable:true});
            document.dispatchEvent(new Event('visibilitychange'));
          });
        } else await p.click('.voice-rec');
      }
      await p.waitForFunction(()=>window.track.readyState==='ended');
      if (mode==='cancel') assert.equal(await p.locator('.voice-download:visible').count(),0);
      else {
        await p.waitForSelector('.voice-play:visible');
        assert.match(await p.getAttribute('.voice-download','href'),/^blob:/);
        await p.click('.voice-play');
        await p.waitForFunction(()=>document.querySelector('audio').currentTime>0);
        const [dl]=await Promise.all([p.waitForEvent('download'),p.click('.voice-download')]);
        assert.ok((await readFile(await dl.path())).length>50);
        await p.click('.voice-clear');
        assert.equal(await p.getAttribute('.voice-download','href'),null);
        assert.equal(await p.getAttribute('audio','src'),null);
      }
      assert.equal(all.length,0);
    });
  }

  for(const isOwner of [false,true]) {
    await check('album controls ' + (isOwner?'owner':'reader'),{...narrationMedia,user:'owner',locale:'ru',width:390,
      rpc:{get_album:makeAlbum(isOwner,'Monkey Island Hiking'),narration_get}}, async ({p,go})=>{
      await openNarrated(p,go);
      assert.equal(await p.locator('.album-actions .btn-primary').count(),0);
      assert.equal(await p.locator('.album-edit').count(),isOwner?1:0);
      assert.equal(await p.locator('.album-actions [aria-pressed]').count(),isOwner?0:2);
      await p.click('.deck-toggle');
      if (isOwner) await p.click('.album-more summary');
      for (const width of [320,360,390,768,1280]) {
        await p.setViewportSize({width,height:720});
        await p.locator('.deck-credit h1').evaluate((h,width)=>{
          h.textContent=width===360?'Monkey Island Hiking':'Утро'.repeat(30);
        },width);
        for (const loc of await p.locator(':is(.deck-head,.deck-below) :is(a,summary,button):visible,.deck-toggle,.deck-expand,.deck-sound').all()) await reachable(loc);
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      }
    });
  }

  await check('feed search, filters, resume and responsive menu',{locale:'en',width:360,user:'owner',draft:true,rpc:{
    feed_recommended:[{id,title:'Weekend',cover_path:'r2/a',author_name:'Kate',author_username:'kate'}],
    trending_albums:[{id,title:'Trending today',cover_path:'r2/b'}],feed_albums:[], search_all:{albums:[],people:[]},
  }}, async ({p,go})=>{
    await go('/social/');
    await p.waitForSelector('.card-cover');
    assert.equal(await p.locator('.continue-album').count(),1);
    assert.equal(await p.locator('.ev-tile,.ev-feature').count(),0);
    await p.click('.ink-menu summary');
    await reachable(p.locator('.ink-panel .ink-qr[href="/qr/"]'));
    await reachable(p.locator('.ink-panel a[href="/editor.html"]'));
    assert.equal(await p.locator('.ink-panel a[href="/personal/"], .ink-panel a[href="/pricing.html"]').count(),0);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('.ink-menu[open]').count(),0);
    await p.click('[data-mode=trending]');
    await p.getByText('Trending today').waitFor();
    await p.click('[data-mode=fresh]');
    await p.waitForSelector('.feed-filters .chip');
    await p.fill('.community-search input','<b>Summer</b>');
    await p.press('.community-search input','Enter');
    await p.waitForSelector('#app h2');
    assert.ok((await p.innerText('#app')).includes('<b>Summer</b>'));
    assert.equal(await p.locator('#app h2 b').count(),0);
  });

  for (const action of ['save','cancel','dismiss','deny','manual','failed']) {
    await check('editor voice ' + action,{user:'owner',width:360,
      fail:action==='failed'?['/rest/v1/rpc/narration_set']:undefined},async({p,go,requests,tables})=>{
      await p.addInitScript(mode => {
        Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async ()=>{
          if (mode==='deny') throw new DOMException('denied','NotAllowedError');
          const ctx=new AudioContext();
          window.voiceCtx=ctx;
          const out=ctx.createMediaStreamDestination();
          const oscillator=ctx.createOscillator();
          oscillator.connect(out);
          oscillator.start();
          await ctx.resume();
          window.track=out.stream.getAudioTracks()[0];
          if(mode==='dismiss') await new Promise(resolve=>window.allow=resolve);
          return out.stream;
        }});
      },action);
      await go('/editor.html');
      await p.locator('input[type=file]').first().setInputFiles(images(2));
      await p.waitForFunction(()=>document.querySelectorAll('#quick-preview .quick-thumb').length===2 &&
        document.querySelector('#finish-album:not(:disabled)'));
      await p.click('#voice-tools button');
      await p.click('.take-whole');
      const record = p.locator('.narr-editor .rowx button').first();
      const save = p.locator('.narr-editor .btn-primary');
      await record.waitFor();
      assert.ok(await save.isDisabled());
      assert.equal(await p.locator('.narr-editor audio:visible').count(),0);
      await record.click();
      if (action==='deny') {
        await p.getByText('Could not access the microphone').waitFor();
        assert.ok(await save.isDisabled());
        assert.ok(await record.isEnabled());
        return;
      }
      if (action==='dismiss') {
        await p.waitForFunction(()=>!!window.allow);
        await p.keyboard.press('Escape');
        await p.evaluate(()=>window.allow());
      } else {
        await p.waitForSelector('.rec-on');
        assert.ok(await save.isDisabled());
        if (action==='cancel') await p.keyboard.press('Escape');
        else {
          await p.waitForTimeout(920);
          await record.click();
          await p.waitForSelector('.narr-editor audio:visible');
        }
      }
      await p.waitForFunction(()=>window.track.readyState==='ended');
      assert.equal(requests('/narration_set').length,0);
      assert.equal(tables.media.length,2);
      if (['cancel','dismiss'].includes(action)) {
        assert.equal(await p.locator('.narr-editor').count(),0);
        return;
      }
      if (action==='manual') await p.locator('.narr-mark').last().click();
      await reachable(save);
      await save.click();
      if (action==='failed') {
        await p.getByText('Could not save',{exact:true}).waitFor();
        assert.equal(requests('/narration_cues_set').length,0);
        assert.ok(await save.isEnabled());
        return;
      }
      await p.waitForSelector('.narr-editor',{state:'detached'});
      assert.equal(requests('/narration_set').length,1);
      assert.equal(tables.media[2].kind,'audio');
      const cues=requests('/narration_cues_set')[0].body.p_cues;
      assert.equal(cues[0].album_media_id,tables.album_media[action==='manual'?1:0].id);
      assert.equal(cues[0].at_seconds,0);
    });
  }

  await check('legacy voice without cues plays only for a visible photo',
    {...narrationMedia,rpc:{get_album:makeAlbum(false,'Kotor'),narration_get:{...narration_get,cues:[]}}},async({p,go})=>{
      await openNarrated(p,go);
      assert.equal(await p.locator('.deck-thumb').count(),2);
      assert.equal(await p.getAttribute('.deck-seek','max'),'45');
    });
  await check('empty albums have no play or post buttons',{user:'owner',
    rpc:{get_album:{...makeAlbum(true,'No photos','private'),loose:[],has_narration:false}}},async ({go,p})=>{
      await go('/album.html?id='+id);
      await p.waitForSelector('.album-hero');
      assert.equal(await p.locator('.album-actions,.album-sound,.album-more').count(),0);
    });
});
