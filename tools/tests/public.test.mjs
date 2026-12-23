import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LANGS, publicPath } from '../../js/i18n.js';
import { formatUsd } from '../../js/money.js';

const read = file => readFile(new URL('../../'+file,import.meta.url),'utf8');
const origin = 'https://albums.ink';
const locales = Object.keys(LANGS);
const policies = ['/terms','/refunds','/privacy'];
const paths = ['/','/personal/','/qr/','/pricing','/wedding-photo-challenge/',...policies];
const sitemap = new Set([...(await read('sitemap.xml')).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]));
const plain = source => source.replace(/<[^>]+>/g,'').replaceAll('&amp;','&')
  .replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').trim();

test('localization is restricted to public page paths', () => {
  for (const href of ['/editor.html','/event.html#create','/profile.html?u=me','/join.html?t=example',
    '/album.html?id=id','/pricing-other','//example.org/qr/','/fr/qr/','https://example.org/','/social/?q=q']) {
    assert.equal(publicPath(href,'ru'),href);
  }
  assert.equal(publicPath('/terms.html','ja'),'/ja/terms/');
  assert.equal(publicPath('/qr/?utm_source=x#buy','zh-CN'),'/zh-CN/qr/?utm_source=x#buy');
  assert.equal(publicPath('/qr/','unknown'),'/qr/');
});

for (const lang of locales) {
  const dict = (await import('../../js/i18n/'+lang+'.js')).default;
  test(lang+' public pages work without JavaScript, match each other and the sitemap', async () => {
    for (const route of paths) {
      const path = publicPath(route,lang);
      const canonical = origin+path;
      const html = await read(path.slice(1)+(path.endsWith('/')?'index.html':'.html'));
      assert(sitemap.has(canonical),canonical);
      assert(html.includes('<html lang="'+lang+'"'),path);
      assert.equal(html.match(/<h1[ >]/g)?.length,1,path);
      assert.equal(html.match(/<title>/g)?.length,1,path);
      assert.equal(html.match(/<link rel="canonical"/g)?.length,1,path);
      assert(html.includes('rel="canonical" href="'+canonical+'"'),path);
      assert(html.includes('property="og:url" content="'+canonical+'"'),path);
      const poster = html.match(/property="og:image" content="([^"]+)"/)[1];
      assert(poster.startsWith(origin+'/img/og/products/') && poster.endsWith('-'+lang+'.jpg'),poster);
      assert((await readFile(new URL('../../'+new URL(poster).pathname.slice(1),import.meta.url))).length>10000);
      assert.match(html,/<meta name="description" content="[^"]{20,}">/,path);
      assert.doesNotMatch(html,/\{(?:price|n|plan)\}|noindex|cdn\.paddle|unsafe-eval/i,path);
      assert.equal(html.match(/<link rel="alternate" hreflang=/g)?.length,locales.length+1,path);
      for (const locale of [...locales,'x-default']) {
        const target = origin+publicPath(route,locale==='x-default'?'en':locale);
        assert(html.includes('hreflang="'+locale+'" href="'+target+'"'),path+' '+locale);
        assert(sitemap.has(target),target);
      }
      assert(html.includes('class="ink-brand" href="'+publicPath('/',lang)+'"'),path);
      assert(html.includes('class="ink-feed" href="/social/">'+dict.feed_short+'</a><a class="ink-posts" href="/posts.html">'+dict.nav_posts+'</a>'),path);
      const nav=html.split('class="ink-row"')[1].split('</header>')[0];
      assert(nav.includes('class="ink-qr" href="'+publicPath('/qr/',lang)+'">'+dict.nav_qr_events+'</a>'),path);
      assert(nav.includes('class="ink-create" href="/editor.html"') && nav.includes(dict.create_new_album),path);
      assert.doesNotMatch(nav,/href="[^"]*\/(personal|pricing)(?:\/|\.|")/);
      assert.equal(html.match(/\/css\/navigation\.css\?v=/g)?.length,1,path);
      const body = html.split('<body')[1];
      for (const [,key,value] of body.matchAll(/data-i18n="(\w+)"[^>]*>([^<]*)/g)) {
        assert(Object.hasOwn(dict,key),key);
        assert.equal(plain(value),dict[key].replaceAll('{price}',formatUsd('39.99',lang)).trim(),path+' '+key);
      }
      const schema = [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map(m=>JSON.parse(m[1]));
      const page = schema.find(e => e.url===canonical && e.inLanguage===lang);
      assert(page,path);
      assert.equal(page.description,plain(html.match(/<meta name="description" content="([^"]+)">/)[1]),path);
      if (route==='/qr/' || route==='/pricing') {
        const q = schema.find(s=>s['@type']==='FAQPage').mainEntity;
        assert.equal(q.length,route==='/qr/'?13:3,path);
        for (const item of q) {
          assert(plain(body).includes(item.name),item.name);
          assert(plain(body).includes(item.acceptedAnswer.text),item.acceptedAnswer.text);
        }
      }
      if (route==='/qr/' || route==='/personal/') {
        assert.equal(page['@type'],'WebApplication');
        assert.deepEqual(page.offers.map(e=>e.price),route==='/qr/'?['39.99','69.99','129.99']:['0']);
        for (const offer of page.offers) {
          assert.equal(offer.priceCurrency,'USD');
          assert.equal(offer.url.split('#')[0],canonical);
          if (offer.url.includes('#')) assert(body.includes('id="'+offer.url.split('#')[1]+'"'));
        }
      }
      if (policies.includes(route)) {
        assert.equal(body.match(/class="policy-nav"/g)?.length,1,path);
        assert(body.includes('href="'+path+'" aria-current="page"'),path);
        assert(body.includes('support@albums.ink') && body.includes('PayPal'),path);
        assert.doesNotMatch(body,/Paddle|Prodamus/i);
        if (lang!=='en') assert(body.includes('hreflang="en" href="'+route+'"'),path);
      }
      if (route==='/wedding-photo-challenge/') {
        assert.equal(body.match(/class="print-card"/g)?.length,4);
        assert.equal(new Set([...body.matchAll(/data-i18n="hunt_p\d+">([^<]+)<\/span>/g)].map(m=>m[1])).size,12);
        assert(body.includes('href="'+publicPath('/qr/#demo',lang)+'"'));
        assert.doesNotMatch(body.split('class="sheet"')[1].split('</main>')[0],/<a |<img |\/join\.html|#demo/);
      }
    }
  });
}

test('search references use live public destinations and exclude private app routes',async()=>{
  const robots=await read('robots.txt');
  assert.equal(robots.match(/^User-agent:/gm)?.length,1);
  assert.match(robots,/^User-agent: \*$/m);
  for (const path of ['/editor.html','/join.html','/event-thanks.html','/*?id=','/*?*token=','/start.html']) {
    assert(robots.includes('Disallow: '+path),path);
  }
  for (const page of ['profile','album','start','editor','join','event','event-thanks','pro-thanks']) {
    assert.match(await read(page+'.html'),/name="robots" content="noindex/,page);
  }
  for (const file of ['llms.txt','llms-full.txt']) {
    for (const [,url] of (await read(file)).matchAll(/\]\((https:\/\/albums\.ink\/[^)]+)\)/g)) {
      const path = new URL(url).pathname;
      if (!['/editor.html','/start.html','/llms-full.txt'].includes(path)) assert(sitemap.has(origin+path),url);
    }
  }
});
