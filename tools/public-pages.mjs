// Build canonical public URLs from the same copy and layouts as the app.
// All public facts, prices and controls are present without hydration.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGS, publicPath } from '../js/i18n.js';
import { formatUsd } from '../js/money.js';
import { stampHtml } from './static-version.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const site = 'https://albums.ink';
const locales = Object.keys(LANGS);
const tiers = { small:'39.99', medium:'69.99', large:'129.99' };
const policies = ['/terms','/privacy','/refunds'];
const routes = ['/','/personal/','/qr/','/pricing','/wedding-photo-challenge/', ...policies];
const fileFor = path => path.endsWith('/') ? path + 'index.html' : path + '.html';
const escape = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const text = s=>s.replace(/<[^>]+>/g,'').replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').trim();
const json = data=>'<script type="application/ld+json">' + JSON.stringify({'@context':'https://schema.org',...data}).replaceAll('<','\\u003c') + '</script>';
const linksFor = path=>[...locales,'x-default'].map(l=>`<link rel="alternate" hreflang="${l}" href="${site}${publicPath(path,l==='x-default'?'en':l)}">`).join('\n');

function policyTranslations(source) {
  const [intro,...docs] = source.trim().split(/^# /m);
  const [date,label,updated] = intro.trim().split('|');
  if (!date || !label || docs.length !== policies.length) throw Error('Missing document or date');
  return Object.fromEntries(docs.map((doc,i)=>{
    const [title,...lines] = doc.trim().split('\n');
    const path = policies[i];
    const content = lines.map(line=>{
      if (line.startsWith('## ')) return '<h2>' + escape(line.slice(3)) + '</h2>';
      return '<p>' + escape(line).replace(/(?:support|sales)@albums\.ink/g,mail=>`<a href="mailto:${mail}">${mail}</a>`) + '</p>';
    }).join('\n  ');
    return [path,`<h1>${escape(title)}</h1>
  <p class="doc-date">${escape(updated && path!=='/refunds' ? updated : date)}</p>
  <a class="doc-english" hreflang="en" href="${path}">${escape(label)} →</a>
  ${content}`];
  }));
}

function documentPage(template, path, lang, copy, translated) {
  const nav = policies.map(p=>`<a href="${p}"${p===path?' aria-current="page"':''}>${escape(copy['foot_'+p.slice(1)])}</a>`).join('\n    ');
  const content = translated?.[path] || template.match(/<main [^>]*>([\s\S]*?)<\/main>/)[1]
    .replace(/<nav class="policy-nav">[\s\S]*?<\/nav>/g,'').trim();
  return template.replace(/<main [^>]*>[\s\S]*?<\/main>/,()=>`<main class="wrap" lang="${lang}">
  <nav class="policy-nav">${nav}</nav>
  ${content}
</main>`)
    .replace(/<footer [^>]*>[\s\S]*?<\/footer>/,()=>`<footer class="policy-footer">
  <a href="/pricing">${escape(copy.foot_pricing)}</a>
  <a href="mailto:support@albums.ink">support@albums.ink</a>
  <a href="mailto:partners@albums.ink">partners@albums.ink</a>
</footer>`);
}

function localCopy(lang, copy) {
  return (key, values={})=>{
    if (typeof copy[key] !== 'string') throw Error('Missing '+lang+' '+key);
    const params = {price:formatUsd(tiers.small,lang),...values};
    return copy[key].replace(/\{(\w+)\}/g,(_,k)=>{
      if (!Object.hasOwn(params,k)) throw Error('Missing '+key+' '+k);
      return params[k];
    });
  };
}
function translate(source,path,lang,t) {
  const header = `<div id="shell" class="ink-shell">
  <header class="ink-head"><div class="ink-row">
    <a class="ink-brand" href="/"><img src="/icon.svg" width="33" height="33" alt="">albums.ink</a>
    <nav class="ink-links"><a class="ink-qr" href="/qr/">${escape(t('nav_qr_events'))}</a><a class="ink-feed" href="/social/">${escape(t('feed_short'))}</a><a class="ink-posts" href="/posts.html">${escape(t('nav_posts'))}</a><a href="/guides/">${escape(t('foot_guides'))}</a></nav>
    <div class="ink-tools"><a class="ink-create" href="/editor.html"><span aria-hidden="true">+</span>${escape(t('create_new_album'))}</a><a class="ink-login" href="${path==='/personal/'?'/editor.html':'/start.html'}">${escape(t('sign_in'))}</a></div>
  </div></header>
</div>`;
  let page = source.replace(/<html lang="en"(?: data-localized)?>/,()=>`<html lang="${lang}"${lang==='en'&&!policies.includes(path)?'':' data-localized'}>`)
    .replace(/<div id="shell" class="ink-shell">(?:\s*<header[\s\S]*?<\/header>\s*)?<\/div>/,()=>header)
    .replace(/(data-i18n="([\w]+)"[^>]*>)[^<]*/g,(_,open,key)=>open+escape(t(key)))
    .replace(/(data-i18n-n="(\w+)" data-n="(\d+)">)[^<]*/g,(_,open,key,n)=>open+escape(t(key,{n})))
    .replace(/aria-label="[^"]*" data-i18n-aria="(\w+)"/g,(_,key)=>`aria-label="${escape(t(key))}" data-i18n-aria="${key}"`)
    .replace(/(<noscript>)[^<]*(<a href="mailto:)/g,(_,open,link)=>open+escape(t('script_checkout'))+' '+link)
    .replace(/(<span id="(?:monthly|pro-price)">)[^<]+/g,(_,open)=>open+formatUsd('9.99',lang))
    .replace(/(<a [^>]*?href=")(\/[^"]*)("[^>]*>)/g,(tag,before,href,after)=>
      tag.includes('hreflang=') ? tag : before+publicPath(href,lang)+after);
  for (const [tier,amount] of Object.entries(tiers)) {
    page=page.replace(new RegExp('(<article class="tier" id="tier-'+tier+'">[\\s\\S]*?class="amount">)[^<]*'),(_,open)=>open+formatUsd(amount,lang))
      .replace(new RegExp('(<button [^>]*id="cta-'+tier+'"[^>]*>)[^<]*'),(_,open)=>open+escape(t('buy_plan',{plan:t('ea_tier_'+tier)})));
  }
  return page;
}

function structured(path, url, lang, title, desc, html, t) {
  const brand={'@type':'Organization','@id':site+'/#organization', name:'Albums.ink', url:site+'/', logo:site+'/icon.svg',email:'support@albums.ink'};
  const result = [];
  const page = {url,name:title,description:desc,inLanguage:lang,publisher:{'@id':brand['@id']}};
  if (path==='/') {
    result.push(brand,{'@type':'WebSite',...page,name:'Albums.ink'});
  } else if (path==='/personal/' || path==='/qr/') {
    const paid = path==='/qr/';
    const offers = paid ? Object.entries(tiers).map(([key,price])=>({
      '@type':'Offer', name:t('ea_tier_'+key), price, priceCurrency:'USD',url:url+'#tier-'+key,
    })) : [{'@type':'Offer',name:t('path_free'),price:'0',priceCurrency:'USD',url}];
    result.push(brand,{'@type':'WebApplication',...page,applicationCategory:'PhotoApplication',operatingSystem:'Web',offers});
  } else result.push({'@type':'WebPage',...page,publisher:brand});
  if (path==='/qr/' || path==='/pricing') {
    const rx = path==='/qr/' ? /<details><summary[^>]*>([^<]+)<\/summary><p[^>]*>([^<]+)<\/p><\/details>/g
      : /<p><b data-i18n="pr_q\d">([^<]+)<\/b>([\s\S]*?)<\/p>/g;
    const mainEntity = Array.from(html.matchAll(rx),m=>({'@type':'Question',name:text(m[1]),acceptedAnswer:{'@type':'Answer',text:text(m[2])}}));
    if (mainEntity.length !== (path==='/qr/'?13:3)) throw Error('Incomplete FAQ '+url+' '+mainEntity.length);
    result.push({'@type':'FAQPage',inLanguage:lang,mainEntity});
  }
  return result.map(json).join('\n');
}

function pageSeo(html,path,lang,t) {
  const url = site + publicPath(path,lang);
  const tags = {
    '/':[t('meta_hub'),t('meta_home_desc')],
    '/qr/':[t('meta_qr'),t('meta_qr_desc')],
    '/personal/':[t('meta_personal'),t('voice_intro')+' '+t('private_start')],
    '/wedding-photo-challenge/':[t('hunt_title'),t('hunt_link')+'. '+t('hunt_intro')],
    '/pricing':[t('foot_pricing')+' · '+t('path_price'), t('pr_lead')],
  };
  const [title,description] = tags[path] || [text(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1]),
    text(html.match(/<main[\s\S]*?<p>([\s\S]*?)<\/p>/)[1]).split(/(?<=[。.!?])\s/).slice(0,2).join(' ')];
  const kind=path==='/qr/' ? 'qr' : path==='/personal/' ? 'personal'
    : path==='/wedding-photo-challenge/' ? 'cards' : 'home';
  const img=site+'/img/og/products/'+kind+'-'+lang+'.jpg';
  const alt=escape(t({qr:'home_title',personal:'voice_title',cards:'hunt_title',home:'meta_hub'}[kind]));
  const headline=escape(title+' | Albums.ink');
  const desc=escape(description);
  const meta=`<!-- seo -->
<title>${headline}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
${linksFor(path)}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Albums.ink">
<meta property="og:locale" content="${new Intl.Locale(lang).maximize().language}_${new Intl.Locale(lang).maximize().region}">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${headline}">
<meta property="og:description" content="${desc}">
<meta property="og:image" content="${img}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${alt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${headline}">
<meta name="twitter:description" content="${desc}">
<meta name="twitter:image" content="${img}">
<meta name="twitter:image:alt" content="${alt}">
${structured(path,url,lang,title,description,html,t)}
<!-- /seo -->`;
  return html.replace(/<!-- seo -->[\s\S]*?<!-- \/seo -->/,()=>meta);
}

export async function buildPublicPages() {
  const templates = new Map();
  for (const route of routes) templates.set(route,await readFile(join(root,fileFor(route)),'utf8'));
  const mapFile = join(root,'sitemap.xml');
  const extra=[];
  const pending = [];
  for (const lang of locales) {
    const copy = (await import('../js/i18n/'+lang+'.js')).default;
    const t = localCopy(lang,copy);
    const translated = lang==='en' ? null : policyTranslations(await readFile(join(root,'tools/policies',lang+'.txt'),'utf8'));
    for (const [path,template] of templates) {
      let page = policies.includes(path) ? documentPage(template,path,lang,copy,translated) : template;
      page = stampHtml(pageSeo(translate(page,path,lang,t),path,lang,t));
      const local = publicPath(path,lang);
      if (lang!=='en' || path==='/wedding-photo-challenge/') extra.push(`  <url><loc>${site}${local}</loc></url>`);
      pending.push([join(root,fileFor(local)),page]);
    }
  }
  for (const [file,content] of pending) {
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,content);
  }
  const xml=(await readFile(mapFile,'utf8')).replace(/  <!-- public-pages -->[\s\S]*?<!-- \/public-pages -->\n?/g,'');
  const block=['  <!-- public-pages -->',...extra,'  <!-- /public-pages -->',''].join('\n');
  await writeFile(mapFile,xml.replace('</urlset>',block+'</urlset>'));
  console.log(pending.length,'public pages in',locales.length,'languages');
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) await buildPublicPages();
