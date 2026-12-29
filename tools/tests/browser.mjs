// Run locally with npm --prefix tools run test:browser. No external requests.
import { runSuite, file, photo } from './browser-env.mjs';
import { owner, event } from './fixture.mjs';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { DecodeHintType, RGBLuminanceSource, HybridBinarizer, BinaryBitmap, QRCodeReader } from '@zxing/library';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import en from '../../js/i18n/en.js';

const person = {user:'owner'};
const media = 'input[type=file]';
const created = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const payment = '/functions/v1/paypal-webhook/';
const imageFail = {name:'wrong.jpg', mimeType:'image/jpeg', buffer:Buffer.from('not-an-image')};
const noSVG = {name:'test.svg', mimeType:'image/svg+xml', buffer:Buffer.from('<svg></svg>')};
async function upload(p, files = photo) {
  await p.locator(media).first().setInputFiles(files);
  await p.waitForFunction(() => document.querySelector('#finish-album:not(:disabled)') &&
    (document.querySelector('#quick-preview')?.children.length || !document.querySelector('#upload-error')?.hidden));
}
async function decode(page, selector = '#qr-demo svg', size = 640) {
  const pixels = await page.locator(selector).first().evaluate(async (svg, size) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const c = canvas.getContext('2d');
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await img.decode();
    c.drawImage(img, 0, 0, size, size);
    const pixels = c.getImageData(0, 0, size, size).data;
    const gray = pixels.filter((x,i) => i % 4 === 0);
    let result = '';
    for (let i = 0; i < gray.length; i += 32768) result += String.fromCharCode(...gray.subarray(i,i + 32768));
    return btoa(result);
  }, size);
  const gray = Uint8ClampedArray.from(Buffer.from(pixels,'base64'));
  const rgba = new Uint8ClampedArray(gray.length * 4);
  for (let i = 0; i < gray.length; i++) {
    rgba[4*i] = rgba[4*i+1] = rgba[4*i+2] = gray[i];
    rgba[4*i+3] = 255;
  }
  const found = jsQR(rgba,size,size,{inversionAttempts:'dontInvert'});
  assert.ok(found,'Camera detection failed at ' + size);
  // The input here is a clean square render. Check the exact content
  // independently with a second decoder in pure image mode.
  if (size >= 600) {
    const source = new RGBLuminanceSource(gray, size, size);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    const read = new QRCodeReader().decode(bitmap,new Map([[DecodeHintType.PURE_BARCODE,true]]));
    assert.equal(found.data, read.getText());
  }
  return found.data;
}

await runSuite(async check => {
  await check('print QR resolves to a localized, usable demo', {width:1390}, async ({p,go}) => {
    await go('/qr/?lang=pt-BR');
    assert.equal(await decode(p),'https://albums.ink/qr/?lang=pt-BR#demo');
    await p.click('#cta-top');
    await p.waitForSelector('.demo[open]');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !location.hash);
  });

  await check('camera reads varied full-length event codes on mobile and print', {width:320}, async ({p,go}) => {
    await go('/event.html');
    await p.evaluate(() => {
      const host = document.createElement('div');
      host.id = 'test-codes';
      document.body.append(host);
    });
    for (let i = 0; i < 16; i++) {
      const token = createHash('sha256').update('fixture-' + i).digest('hex');
      const url = 'https://albums.ink/join.html?t=' + token;
      await p.evaluate(async url => {
        const { qrSvg } = await import('/js/qr.js');
        document.querySelector('#test-codes').replaceChildren(qrSvg(url,220));
      },url);
      for (const size of [220,640]) {
        assert.equal(await decode(p,'#test-codes svg',size),url);
      }
    }
  });

  await check('demo sample, local photo, moderation and cleanup', {}, async ({p, go, all}) => {
    await p.addInitScript(() => {
      const original = URL.revokeObjectURL;
      window.released = [];
      URL.revokeObjectURL = url => { window.released.push(url); original.call(URL, url); };
    });
    await go('/#demo');
    await p.waitForSelector('.demo[open]');
    assert.equal(await p.locator('.demo-cell').count(), 3);
    await p.click('.demo-add .alt-action');
    assert.equal(await p.locator('.demo-cell').count(), 4);
    await p.locator('.demo input').setInputFiles(imageFail);
    await p.getByText(en.demo_error, {exact:true}).waitFor();
    await p.locator('.demo input').setInputFiles(photo);
    const src = await p.locator('.demo-upload').getAttribute('src');
    assert.match(src, /^blob:/);
    await p.locator('.demo-views button').last().click();
    await p.locator('.demo-cell button').first().click();
    await p.locator('.demo-views button').first().click();
    assert.equal(await p.locator('.demo-cell').count(), 4);
    await p.click('.demo-own');
    await p.waitForFunction(preview => location.hash === '#buy' && window.released.includes(preview),src);
    assert.equal((await p.evaluate(() => window.released)).filter(u=>u===src).length,1);
    assert.equal(await p.locator('.demo-upload').count(),0);
    assert.equal(all.length,0);
  });

  await check('closing the demo releases the preview before the next frame', {}, async ({p,go,all})=>{
    await go('/qr/#demo');
    await p.waitForSelector('.demo[open]');
    await p.locator('.demo input').setInputFiles(photo);
    await p.waitForSelector('.demo-upload');
    const result=await p.evaluate(()=>{
      const src=document.querySelector('.demo-upload').src;
      const released=[];
      const original=URL.revokeObjectURL;
      URL.revokeObjectURL=url=>{ released.push(url); original.call(URL,url); };
      document.querySelector('.demo-x').click();
      const empty=!document.querySelector('.demo-upload') && !document.querySelector('.demo[open]');
      const revoked=released.includes(src);
      location.hash='#demo';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      return {empty,revoked,reopened:!!document.querySelector('.demo[open]'),clean:!document.querySelector('.demo-upload')};
    });
    assert.deepEqual(result,{empty:true,revoked:true,reopened:true,clean:true});
    assert.equal(all.length,0);
  });

  for (const user of [null, 'guest']) {
    await check('buy requires account ' + user, {user}, async ({p,go,requests}) => {
      await go('/qr/');
      await p.click('#cta-small');
      await p.waitForSelector('.pay-dialog[open] .pay-primary');
      assert.match(await p.innerText('#pay-title'),/39\.99/);
      assert.equal(requests('/create-order').length,0);
      await p.keyboard.press('Escape');
      await p.waitForSelector('#cta-small:enabled');
      assert.equal(await p.evaluate(() => sessionStorage.getItem('albums.checkout.v2')),null);
    });
  }
  for (const tier of ['small','medium','large','pro']) {
    const pro = tier === 'pro';
    await check('PayPal ' + tier + ' single checkout', person, async ({go,p,requests}) => {
      await go(pro ? '/pricing.html' : '/#buy');
      const selector = pro ? '#pro-cta' : '#cta-' + tier;
      await p.waitForSelector(selector + ':enabled');
      await p.locator(selector).evaluate(b => { b.click(); b.click(); });
      await p.waitForURL('https://www.paypal.com/**');
      assert.equal(requests('/fake-provider').length,1);
      const orders = requests(pro ? '/create-subscription' : '/create-order');
      assert.equal(orders.length,1);
      assert.deepEqual(orders[0].body,pro ? {} : {tier});
    });
  }
  for (const [i, response] of [
    {tier:'medium'}, {currency:'EUR'}, {amount:'39.90'}, {url:'http://www.paypal.com/x'},
    {url:'https://www.paypal.com.example.org/'}, {url:'https://someone@www.paypal.com/x'},
    {url:'javascript:alert(1)'}, {url:null},
  ].entries()) {
    await check('invalid order ' + i, {...person, payment:response}, async ({p,go,requests}) => {
      await go('/qr/');
      await p.click('#cta-small');
      await p.waitForSelector('.pay-dialog[open] .pay-support');
      assert.equal(requests('/fake-provider').length,0);
      await p.click('.pay-cancel');
      await p.waitForSelector('#cta-small:enabled');
    });
  }
  await check('sign-in choice is single-use, click to resume', person, async ({go,p,requests}) => {
    await go('/start.html?overview=1');
    await p.waitForSelector('.start-option');
    await p.evaluate(() => sessionStorage.setItem('albums.checkout.v2', JSON.stringify({at:Date.now(),id:'cta-medium',path:'/'})));
    await go('/');
    await p.waitForSelector('.pay-dialog[open]');
    assert.equal(requests('/create-order').length,0);
    await p.click('.pay-cancel');
    await p.reload();
    await p.waitForSelector('#cta-medium:enabled');
    assert.equal(await p.locator('.pay-dialog').count(),0);
    assert.equal(requests('/create-order').length,0);
  });

  const order = 'ABCD12345TEST0000';
  for (const [name, options, token, count, state] of [
    ['success',person, '?token=' + order,1,'ok'],
    ['no session',{}, '?token=' + order,0,'manual'],
    ['anonymous',{user:'guest'}, '?token=' + order,0,'manual'],
    ['cancelled',person, '?paddle=test',0,'manual'],
    ['invalid',person, '?token=no',0,'manual'],
    ['capture failed',{...person, payment:{ok:false}}, '?token=' + order,1,'manual'],
    ['http error',{...person, fail:[payment + 'capture-order']}, '?token=' + order,1,'manual'],
  ]) {
    await check('PayPal return ' + name, options, async ({p,go,requests}) => {
      await go('/event-thanks.html' + token);
      await p.waitForSelector('[data-state="' + state + '"]:visible');
      assert.equal(requests('/capture-order').length, count);
      assert.equal(await p.locator('[data-state]:visible').count(), 1);
      if (count) assert.deepEqual(requests('/capture-order')[0].body,{order_id:order});
      if (state === 'ok') assert.equal(new URL(p.url()).search,'');
    });
  }
  await check('Pro activation uses profile state', {...person,tables:{profiles:[{id:owner,plan:'pro'}]}}, async ({p,go}) => {
    await go('/pro-thanks.html');
    await p.waitForSelector('[data-state="ok"]:visible');
  });

  await check('host uses a paid credit, prints, scans and joins', {...person, paid:true, rpc:{
    my_event_credit_tiers:{small:0,medium:1,large:0},
    event_album_create:{album_id:event},
    get_album:{album:{id:event,title:'Mia & Leo',visibility:'private',is_event:true,author_id:owner},
      is_author:true,loose:[],chapters:[]},
    event_link:{token:'e283c9cccce7468f8b7a69531b18702f3a9001b139774c45ab16a8b070ef0b5d'}, album_contributors:[],
  }}, async ({p,go,requests,origin}) => {
    const fontRequests = [];
    p.on('request', r => {
      if (r.url().includes('fonts.googleapis.com')) fontRequests.push(new URL(r.url()));
    });
    await go('/event-thanks.html?token=ORDER12345');
    await p.click('[data-state=ok] .cta');
    await p.waitForSelector('.event-create-form');
    assert.doesNotMatch(await p.locator('.event-create-form').innerText(), /null|undefined/);
    assert.equal(requests('/event_album_create').length,0);
    assert.equal(await p.locator('[name=evvis]:checked').inputValue(),'private');
    await p.fill('.event-create-form input[maxlength="120"]','Mia & Leo');
    await p.locator('#confirm-event').evaluate(b => { b.click(); b.click(); });
    const url = origin + '/join.html?t=e283c9cccce7468f8b7a69531b18702f3a9001b139774c45ab16a8b070ef0b5d';
    assert.equal(await p.locator('.ev-link-row input').inputValue(),url);
    const create = requests('/event_album_create');
    assert.equal(create.length,1);
    assert.deepEqual(create[0].body,{p_tier:'medium',p_title:'Mia & Leo',p_visibility:'private',p_description:null});
    const decoded = await decode(p,'.event-link-box svg');
    assert.equal(decoded,url);
    for (const fmt of ['svg','png','pdf']) {
      if (fmt !== 'svg') await p.click('[data-act=qs-download]');
      const [download] = await Promise.all([
        p.waitForEvent('download',{timeout:18000}),
        p.click(fmt === 'svg' ? '[data-act=qr-download]' : '.qs-dl-opt[data-fmt=' + fmt + ']'),
      ]);
      assert.ok(download.suggestedFilename().endsWith('.' + fmt));
      const bytes = await readFile(await download.path());
      assert.ok(bytes.length > 2000);
      if (fmt === 'svg') assert.match(bytes.toString(),/<svg/);
      if (fmt === 'png') assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[2480,3508]);
      if (fmt === 'pdf') assert.equal(bytes.toString('ascii',0,5),'%PDF-');
    }
    assert.ok(fontRequests.length);
    assert(!fontRequests.some(u => u.searchParams.has('text')));
    await p.goto(decoded);
    await p.waitForSelector('.drop');
    assert.equal(requests('/album_invite_peek').at(-1).body.p_token,'e283c9cccce7468f8b7a69531b18702f3a9001b139774c45ab16a8b070ef0b5d');
  });

  for (const fail of [false,true]) {
    await check('guest code replacement requires consent, unavailable: ' + fail,
      {...person,fail:fail?['/rest/v1/rpc/event_link_reset']:[],rpc:{
        get_album:{album:{id:event,title:'Summer picnic',visibility:'private',is_event:true,author_id:owner},
          is_author:true,loose:[],chapters:[]},
        event_link:{token:'old-invite'}, event_link_reset:{token:'new-invite'}, album_contributors:[],
      }},async ({p,go,origin,requests})=>{
        await go('/event.html?id=' + event);
        await p.click('.change-invite summary');
        await p.click('[data-act=reset-link]');
        assert(await p.isDisabled('.replace-link .btn-primary'));
        await p.keyboard.press('Escape');
        await p.waitForSelector('[data-act=reset-link]:enabled');
        assert.equal(requests('/event_link_reset').length,0);
        assert.equal(await p.locator('.ev-link-row input').inputValue(),origin+'/join.html?t=old-invite');
        await p.click('[data-act=reset-link]');
        await p.check('.replace-link input');
        await p.click('.replace-link .btn-primary');
        if (fail) {
          await p.waitForSelector('.event-link-box [role=alert]');
          assert.equal(await p.locator('.ev-link-row input, [data-act=qr-download]').count(),0);
        } else {
          await p.waitForSelector('.ev-link-updated');
          assert.equal(await p.locator('.ev-link-row input').inputValue(),origin+'/join.html?t=new-invite');
          assert.equal(await decode(p,'.event-link-box svg'),origin+'/join.html?t=new-invite');
        }
        assert.equal(requests('/event_link_reset').length,1);
        assert.equal(requests('/event_link_reset')[0].body.p_album,event);
      });
  }

  await check('private settings surface previous editors with an explicit remove action',person, async ({p,go,requests}) => {
    await go('/editor.html');
    await upload(p);
    await p.click('label.vis-opt:has(input[value=shared])');
    await p.selectOption('#friend-invite','friend');
    await p.waitForSelector('#finish-album:enabled');
    await p.click('label.vis-opt:has(input[value=private])');
    await p.waitForSelector('.revoke-note');
    assert.equal(requests('/album_collaborator_remove').length,0);
    await p.click('.collaborators .mini.danger');
    await p.waitForSelector('.revoke-note',{state:'detached'});
    assert.equal(requests('/album_collaborator_remove').length,1);
    assert.equal(await p.inputValue('[name=vis]:checked'),'private');
  });

  await check('host with unreadable balance is never prompted to pay again',
    {...person,fail:['/rest/v1/rpc/my_event_credits']}, async ({go,p,requests}) => {
      await go('/event.html#create');
      await p.getByText(en.net_error_retry,{exact:true}).waitFor();
      assert.equal(await p.locator('.event-balance,.event-create-form,a[href="/qr/#buy"]').count(),0);
      assert.equal(requests('/event_album_create').length,0);
    });

  await check('workspace shows owner drafts and purchased events', {...person, draft:true,paid:true}, async ({go,p,requests}) => {
    await go('/start.html');
    await p.waitForSelector('.album-link');
    assert.equal(await p.locator('.album-link').count(),1);
    assert.match(await p.innerText('.album-link'),/Sunday picnic/);
    assert.equal(await p.locator('.start-option').last().getAttribute('href'),'/event.html');
    for (const req of requests('/albums')) assert.ok(req.search.includes('author_id=eq.' + owner));
    await p.click('.album-link');
    assert.equal(await p.inputValue('#f-title'), 'Sunday picnic');
  });

  await check('editor rejects empty and unsupported submissions', person, async ({go,p,tables}) => {
    await go('/editor.html');
    await p.waitForSelector('#upload-label');
    assert.equal(await p.isVisible('#finish-album'),false);
    await upload(p,noSVG);
    assert.equal(tables.albums.length,0);
    await p.waitForSelector('#upload-error:visible');
  });

  await check('editor still rejects publishing an empty existing draft', {...person,draft:true}, async ({p,go,tables})=>{
    await go('/editor.html?id=' + created);
    assert.equal(await p.inputValue('[name=vis]:checked'),'private');
    await p.click('#finish-album');
    await p.waitForSelector('#save-error:visible');
    assert.ok(!tables.albums[0].published_at);
  });

  for (const target of ['private','public','draft']) {
    await check('editor saves ' + target, person, async ({p,go,tables,requests}) => {
      await p.route('**/album.html?*', r => r.fulfill({contentType:'text/html',body:'Saved'}));
      await go('/editor.html');
      await p.waitForSelector('#choose-files:enabled');
      assert.equal(await p.inputValue('input[name="vis"]:checked'),'public');
      await upload(p,[photo,photo]);
      await p.waitForSelector('#upload-error',{state:'hidden'});
      assert.equal(tables.album_media.length,2);
      assert.deepEqual(tables.album_media.map(m => m.position),[0,1]);
      assert.equal(tables.albums[0].visibility, 'private');
      assert.equal(tables.albums[0].draft_audience, 'public');
      assert.ok(!tables.albums[0].published_at);
      await p.fill('#f-title','Weekend');
      if (target === 'private') await p.click('label.vis-opt:has(input[value=private])');
      if (target === 'public') {
        assert.equal(await p.innerText('#finish-album'), en.publish_public);
        await p.click('#finish-album');
        await p.click('dialog.review-dialog .btn-ghost');
        assert.ok(!tables.albums[0].published_at);
        await p.click('#finish-album');
        await p.click('dialog.review-dialog .btn-primary');
      } else await p.click(target === 'draft' ? '#save-draft' : '#finish-album');
      await p.waitForURL(target === 'draft' ? '**/start.html' : '**/album.html?id=*');
      assert.equal(tables.albums.length,1);
      assert.equal(tables.albums[0].title,'Weekend');
      assert.equal(!!tables.albums[0].published_at, target !== 'draft');
      assert.equal(tables.albums[0].visibility,target === 'draft' ? 'private' : target);
      assert.equal(tables.albums[0].draft_audience,target === 'draft' ? 'public' : null);
      assert.equal(requests('/albums').filter(r => r.method === 'POST').length,1);
    });
  }
  for (const selection of ['public', 'private', 'friends', 'friends_except']) {
    await check('draft remembers ' + selection + ' without granting access', {...person,touch:true,width:360}, async ({p,go,tables}) => {
      await go('/editor.html?first=1');
      await upload(p);
      await p.fill('#f-title','Weekend');
      await p.click('label.vis-opt:has(input[value=' + selection + '])');
      if (selection === 'friends_except') await p.check('#audience input[type=checkbox]');
      await p.click('#save-draft');
      await p.waitForURL('**/start.html');
      assert.ok(!tables.albums[0].published_at);
      assert.equal(tables.albums[0].visibility,'private');
      await go('/editor.html?id=' + created);
      assert.equal(await p.inputValue('[name=vis]:checked'), selection);
      assert.equal(tables.albums.length,1);
    });
  }
  for (const visibility of ['public','friends','private']) {
    await check('audience link preserves published ' + visibility, {...person,tables:{albums:[{
      id:created,title:'Sunday',author_id:owner,published_at:'2026-01-01',visibility,draft_audience:'public',
    }]}}, async ({p,go,requests}) => {
      await go('/editor.html?id=' + created + '&audience=1');
      await p.waitForSelector('#audience input:focus');
      assert.equal(await p.inputValue('[name=vis]:checked'),visibility);
      assert.ok(requests('/albums').every(r=>r.method==='GET'));
    });
  }
  await check('editor HEIC and MP4 with production CSP', person, async ({p,go,tables}) => {
    p.setDefaultTimeout(20000);
    await go('/editor.html');
    await upload(p,[file('fixture.heic'),file('fixture.mp4')]);
    assert.equal(await p.isVisible('#upload-error'),false);
    assert.deepEqual(tables.media.map(m => [m.kind,m.width,m.height]),[['photo',96,64],['video',240,160]]);
  });

  for (const stale of [false,true]) {
    await check('shared draft stays off the feed, stale: ' + stale, person, async ({p,go,tables}) => {
      await p.route('**/album.html?*', r => r.fulfill({contentType:'text/html',body:'Saved'}));
      await go('/editor.html');
      await upload(p);
      await p.fill('#f-title','Our weekend');
      await p.click('label.vis-opt:has(input[value=shared])');
      await p.click('#finish-album');
      await p.waitForSelector('#save-error:visible');
      assert.equal(tables.albums[0].visibility,'private');
      await p.selectOption('#friend-invite','friend');
      await p.waitForSelector('#finish-album:enabled');
      assert.equal(tables.album_collaborators.length,1);
      if (stale) tables.albums[0].published_at = '2026-01-01';
      await p.click('#finish-album');
      if (stale) {
        await p.waitForSelector('#save-error:visible');
        assert.equal(tables.albums[0].visibility,'private');
      } else {
        await p.waitForURL('**/album.html?id=*');
        assert.equal(tables.albums[0].visibility,'friends');
        assert.ok(!tables.albums[0].published_at);
      }
    });
  }
  const denied = '/rest/v1/album_exceptions';
  await check('failed exclusions do not broaden visibility', {...person,fail:[denied]}, async ({p,go,tables}) => {
    await go('/editor.html');
    await upload(p);
    await p.fill('#f-title','Friends');
    await p.locator('label.vis-opt:has(input[value=friends_except])').click();
    await p.locator('#audience input[type=checkbox]').check();
    await p.click('#finish-album');
    await p.click('.review-dialog .btn-primary');
    await p.waitForSelector('#save-error:visible');
    assert.equal(tables.albums[0].visibility,'private');
    assert.ok(!tables.albums[0].published_at);
  });
  for (const visibility of ['private','friends','public']) {
    const album = {id:created,title:'Taken together',published_at:'2026-01-01',visibility,moderation_status:'approved'};
    const get_album = {album,author:{name:'Alex',username:'person'},is_author:true,can_edit:true,loose:[],chapters:[],galleries:[]};
    await check('album viewer respects ' + visibility, {...person,rpc:{get_album}},async ({go,p}) => {
      await go('/album.html?id=' + created);
      await p.waitForSelector('.album-hero');
      const sharing = p.locator('.btn-round[aria-label="' + en.share + '"]');
      assert.equal(await sharing.count(), visibility === 'private' ? 0 : 1);
      assert.equal(await p.locator('.album-access').count(),visibility === 'public' ? 0 : 1);
    });
  }

  await check('guest invitation stays in tab through auth', {}, async ({go,p,requests}) => {
    await go('/join.html?t=private-link&token=payer&access_token=secret&utm_campaign=picnic');
    await p.waitForSelector('.guest-choice');
    const back = await p.evaluate(async () => (await import('/js/auth-return.js')).authReturnUrl());
    assert(!/private-link|payer|secret/.test(back));
    const ref = await p.evaluate(() => JSON.parse(localStorage.getItem('albums_first_touch')));
    assert.equal(ref.landing,'/join.html');
    assert.deepEqual(ref.utm,{utm_campaign:'picnic'});
    await p.goto(back);
    await p.waitForSelector('.guest-choice');
    assert.equal(new URL(p.url()).searchParams.get('t'),'private-link');
    assert.equal(requests('/album_invite_peek').at(-1).body.p_token,'private-link');
    await p.goto(back);
    await p.waitForSelector('#app > *');
    assert.equal(await p.locator('.guest-choice').count(),0);
  });
  await check('guest retry on network rate limit', {limited:true}, async ({p,go,requests}) => {
    await go('/join.html?t=invite');
    await p.click('.guest-choice .btn-primary');
    await p.getByText(en.guest_rate,{exact:true}).waitFor();
    assert.equal(requests('/album_invite_accept').length,0);
    assert(await p.isEnabled('.guest-choice .btn-primary'));
  });
  await check('guest uploads without a permanent account', {}, async ({p,go,tables,requests}) => {
    await go('/join.html?t=invite');
    await p.click('.guest-choice .btn-primary');
    await p.locator('#app input[type=file]').setInputFiles(photo);
    await p.waitForSelector('[role="status"].side-card:visible');
    assert.equal(requests('/auth/v1/signup').length,1);
    assert.equal(tables.album_media.length,1);
    assert.equal(tables.album_media[0].album_id,event);
    assert.equal(tables.album_media[0].anon,true);
    assert.equal(await p.getAttribute('.guest-view','href'), '/album.html?id=' + event);
  });
  await check('failed guest file can be retried independently', {user:'guest'}, async ({p,go,tables}) => {
    await go('/join.html?t=invite');
    await p.locator('#app input[type=file]').setInputFiles([
      {name:'tiny.webp',mimeType:'image/webp',buffer:await (await import('node:fs/promises')).readFile(photo)},noSVG]);
    await p.waitForSelector('.side-card [role=alert]:visible');
    assert.equal(await p.isVisible('.side-card[role=status]'), false);
    assert.equal(tables.album_media.length, 1);
  });

  await check('directory filter and localized landing', {}, async ({p,go}) => {
    await go('/ru/guides/');
    await p.click('button[data-kind=event]');
    assert.equal(await p.locator('.directory-card[data-type=personal]:visible').count(),0);
    await p.fill('.directory-filter input','xx_missing_term_xx');
    await p.waitForSelector('#no-articles:visible');
    await go('/ru/guides/qr-code-for-photo-sharing/');
    await p.click('.guide-next a');
    await p.waitForSelector('dialog.demo[open]');
    assert.equal(await p.getAttribute('html','lang'),'ru');
    await go('/pt-BR/guides/private-social-network-for-family/');
    await p.click('.guide-next a');
    await p.waitForSelector('.voice-rec:enabled');
    await p.locator('.voice-cta').first().click();
    await p.waitForSelector('.create-google');
    assert.equal(await p.getAttribute('html','lang'),'pt-BR');
  });
});
