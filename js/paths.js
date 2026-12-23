import { sb, currentUser } from './sb.js?v=ink261223c';
import { initI18n, t } from './i18n.js?v=ink261223c';
import { mountHeader, el, icon } from './ui.js?v=ink261223c';
import { formatUsd } from './money.js?v=ink261223c';
import { TIERS } from './checkout.js?v=ink261223c';
import { qrSvg } from './qr.js?v=ink261223c';
import { trackLandingVisit } from './landing-funnel.js?v=ink261223c';

const hub = !!document.getElementById('path-qr');

// Printed demo codes and bookmarks predate the split. Never pass an arbitrary
// destination, invitation or payment token from the query to another page.
function legacyPath() {
  const url = new URL(location.href);
  if (url.searchParams.has('q')) {
    const dest = new URL('/social/',url.origin);
    dest.searchParams.set('q',url.searchParams.get('q'));
    return dest;
  }
  const dest = new URL('/qr/',url.origin);
  if (['#buy','#demo','#how','#faq','#tier-small','#tier-medium','#tier-large'].includes(url.hash)) {
    dest.hash = url.hash;
    return dest;
  }
  // One release of backwards compatibility for an in-flight login on /.
  // The checkout module still validates the timestamp and asks to resume.
  try {
    const key = 'albums.checkout.v2';
    const choice = JSON.parse(sessionStorage.getItem(key) || 'null');
    const age = Date.now() - Number(choice?.at);
    if (choice?.path === '/' && ['cta-small','cta-medium','cta-large'].includes(choice.id) &&
        age >= 0 && age < 900000) {
      sessionStorage.setItem(key,JSON.stringify({id:choice.id,at:choice.at,path:dest.pathname}));
      dest.hash = '#buy';
      return dest;
    }
  } catch { /* unavailable */ }
}

async function main() {
  const lang = await initI18n();
  if (hub) {
    const dest = legacyPath();
    if (dest) {
      dest.searchParams.set('lang',lang);
      location.replace(dest);
      return;
    }
    addEventListener('hashchange', () => {
      if (['#buy','#demo','#how','#faq','#tier-small','#tier-medium','#tier-large'].includes(location.hash)) location.replace('/qr/' + location.hash);
    });
    document.querySelector('#path-code').append(qrSvg('https://albums.ink/qr/?lang='+lang+'#demo',168));
    // Preserve the pre-launch mixed-traffic denominator. A visit to /qr/
    // on the same day is deduplicated by landing_track.
    trackLandingVisit();
  }
  document.title = t(hub ? 'meta_hub' : 'meta_personal')+' | Albums.ink';
  document.querySelectorAll('[data-i18n]').forEach(n=>{
    n.textContent=t(n.dataset.i18n,{price:formatUsd(TIERS.small,lang)});
  });
  document.querySelectorAll('[data-i18n-aria]').forEach(n=>n.setAttribute('aria-label',t(n.dataset.i18nAria)));
  const guides=document.querySelector('footer a[href="/guides/"]');
  if (guides && lang!=='en') guides.href='/'+lang+'/guides/';
  void mountHeader(hub?'hub':'personal',{quiet:true}).then(resumeDraft);
  if (!hub) voiceTrial();
}

async function resumeDraft(me) {
  if (!me?.id) return;
  const {data}=await sb.from('albums').select('id').eq('author_id',me.id)
    .eq('is_event',false).is('event_source_id',null).is('published_at',null)
    .order('updated_at',{ascending:false}).limit(1);
  if (!data?.length || me.id!==currentUser()?.id) return;
  const link=el('a',{class:'path-resume',href:'/editor.html?id='+encodeURIComponent(data[0].id)},
    icon('edit',18),t('draft_resume'),icon('chevR',17));
  document.querySelector(hub?'.switchboard h1':'.voice-intro h1')?.before(link);
}

// Sample slideshow with a short, browser-only recording. No speech services,
// persistence, automatic mic access or automatic playback. Timed out, late
// and cancelled permission requests must also release their tracks.
function voiceTrial() {
  const studio = document.querySelector('#voice');
  const get = sel=>studio.querySelector(sel);
  const picture = get('.voice-picture');
  const strip = get('.voice-strip');
  const clock = get('.voice-time');
  const note = get('.voice-status');
  const record = get('.voice-rec'), play = get('.voice-play');
  const save = get('.voice-download'), remove = get('.voice-clear');
  const audio = get('audio');
  const maxSeconds = 15;
  let state = 'idle', generation = 0, stream, recorder, objectUrl, start, timer, timeout, length = maxSeconds;

  function frame(n) {
    picture.dataset.frame = String(n);
    Array.from(strip.children).forEach((b,i) => b.setAttribute('aria-pressed',String(i===n)));
  }
  function tick(seconds) {
    const f = n=>'0:'+String(Math.min(59,Math.floor(n))).padStart(2,'0');
    clock.textContent = f(seconds)+' / '+f(Math.ceil(length));
    frame(Math.max(0,Math.min(3,Math.floor(seconds * 4 / length))));
  }
  for (let i=0;i<4;i++) {
    strip.append(el('button',{type:'button','data-frame':String(i),'aria-label':t('file_number',{n:i+1}),
      onclick:()=>{
        if (state==='idle') frame(i);
        else if (state==='ready') {
          if (audio.readyState) audio.currentTime = length*i/4;
          frame(i);
        }
      }}));
  }
  function buttons(mode, message) {
    state=mode;
    const recording = mode==='recording', ready = mode==='ready';
    record.hidden=ready;
    record.disabled=mode==='unsupported' || mode==='finishing';
    record.classList.toggle('recording',recording);
    record.replaceChildren(icon(recording?'stop':mode==='waiting'?'x':'mic',19),
      t(mode==='waiting'?'req_close':recording?'narr_stop':'narr_record'));
    for (const control of [play,save,remove]) control.hidden=!ready;
    for (const control of strip.children) control.disabled=!(ready||mode==='idle'||mode==='unsupported');
    note.textContent = message;
    studio.classList.toggle('live',recording);
  }
  function release() {
    clearTimeout(timeout); clearInterval(timer);
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(tr=>tr.stop());
    stream=recorder=null;
  }
  function reset(message=t('voice_tip')) {
    generation++;
    release();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    save.removeAttribute('href');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl=null;
    length=maxSeconds;
    tick(0);
    buttons(available?'idle':'unsupported',available?message:t('voice_unavailable'));
  }
  function finish() {
    if (state!=='recording') return;
    length=Math.min(maxSeconds,Math.max(.1,(performance.now()-start)/1000));
    buttons('finishing',t('narr_stop'));
    release();
  }
  const available = window.isSecureContext && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder==='function';
  record.onclick=async ()=>{
    if (state==='waiting') return reset();
    if (state==='recording') return finish();
    if (state!=='idle') return;
    const token=++generation;
    buttons('waiting',t('voice_permission'));
    timeout=setTimeout(()=>reset(t('narr_mic_error')),30000);
    try {
      const input=await navigator.mediaDevices.getUserMedia({audio:true});
      if (token!==generation || document.hidden) {
        input.getTracks().forEach(tr=>tr.stop());
        if (token===generation) reset();
        return;
      }
      clearTimeout(timeout);
      stream=input;
      const chunks=[];
      const rec=recorder=new MediaRecorder(input);
      rec.ondataavailable=e=>{ if(e.data.size) chunks.push(e.data); };
      rec.onerror=()=>{ if(token===generation) reset(t('narr_mic_error')); };
      rec.onstop=()=>{
        if (token!==generation) return;
        if (state==='recording') finish();
        if (!chunks.length || length<.45) { reset(t('voice_short')); return; }
        const type=rec.mimeType||chunks[0].type||'audio/webm';
        objectUrl=URL.createObjectURL(new Blob(chunks,{type}));
        audio.src=save.href=objectUrl;
        audio.preload='auto';
        save.download='albums-voice.'+(/mp4|m4a/.test(type)?'m4a':/ogg/.test(type)?'ogg':'weba');
        play.textContent=t('narr_listen');
        tick(0);
        buttons('ready',t('voice_done'));
        play.focus({preventScroll:true});
      };
      rec.start();
      start=performance.now();
      buttons('recording',t('voice_recording'));
      tick(0);
      timer=setInterval(()=>tick((performance.now()-start)/1000),120);
      timeout=setTimeout(finish, maxSeconds*1000);
    } catch { if (token===generation) reset(t('narr_mic_error')); }
  };
  play.onclick=async ()=>{
    if (!audio.paused) { audio.pause(); return; }
    try { await audio.play(); } catch { note.textContent=t('voice_play_error'); }
  };
  audio.onplay=()=>{play.textContent=t('voice_pause');};
  audio.onpause=()=>{play.textContent=t('narr_listen');};
  audio.ontimeupdate=()=>{if(state==='ready') tick(audio.currentTime);};
  audio.onended=()=>{ play.textContent=t('narr_listen');tick(length); };
  remove.onclick=()=>{ reset();record.focus({preventScroll:true}); };
  document.querySelector('.voice-preview').addEventListener('click',()=>{
    (state==='ready'?play:record).focus({preventScroll:true});
  });
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden) return;
    if (state==='waiting') reset();
    if (state==='recording') finish();
    audio.pause();
  });
  addEventListener('pagehide',()=>reset());
  tick(0);
  buttons(available?'idle':'unsupported',t(available?'voice_tip':'voice_unavailable'));
}
main().catch(e=>console.error('Album paths',e?.name));
