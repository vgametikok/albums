import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { sandbox } from './fixture.mjs';
import assert from 'node:assert/strict';

export const file = name => fileURLToPath(new URL(name, import.meta.url));
export const photo = file('../../img/demo/guest-photos.webp');

export async function runSuite(define) {
  const port = 20000 + (process.pid % 20000);
  const origin = 'http://127.0.0.1:' + port;
  const serve = spawn(process.execPath, [file('../../serve.js')], {
    env:{...process.env, PORT:String(port)}, stdio:['ignore','pipe','inherit'],
  });
  let browser;
  const results = [];
  try {
    await Promise.race([once(serve.stdout,'data'), once(serve,'exit').then(() => { throw Error('Dev server exited'); })]);
    const executablePath = process.env.CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    const engine = {chromium,firefox,webkit}[process.env.TEST_ENGINE || 'chromium'];
    browser = await engine.launch({headless:true, executablePath:engine===chromium?executablePath:engine.executablePath()});
    async function check(name, options, fn) {
      if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
      const context = await browser.newContext({ locale:options.locale || 'en-US', viewport:{width:options.width || 390,height:844},
        serviceWorkers:'block', reducedMotion:options.motion?'no-preference':'reduce', hasTouch:!!options.touch, isMobile:engine!==firefox && !!options.touch });
      const errors = [];
      const data = await sandbox(context, origin, options);
      const p = await context.newPage();
      p.setDefaultTimeout(6500);
      p.on('pageerror', err => errors.push(String(err.stack?.slice(0,300) || err)));
      p.on('console', msg => {
        if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text().slice(0,240));
      });
      p.on('response', res => {
        const url = new URL(res.url());
        if (url.origin === origin && res.status() >= 400 && !(res.status() === 429 && options.limited) && !options.fail?.includes(url.pathname)) {
          errors.push(res.status() + ' ' + url.pathname);
        }
      });
      const go = async path => p.goto(origin + path, {waitUntil:'domcontentloaded'});
      const requests = suffix => data.requests.filter(r => r.path.endsWith(suffix));
      try {
        await fn({p, go, requests, origin, ...{tables:data.tables, all:data.requests}, context});
        assert.deepEqual(errors, []);
        console.log('OK', name);
        results.push(true);
      } catch (e) {
        console.error('FAIL', name, p.url(), e.stack?.slice(0,680) || e, errors.slice(0,4));
        results.push(false);
        process.exitCode = 1;
      } finally { await context.close(); }
    }
    await define(check);
    console.log(results.filter(Boolean).length + ' / ' + results.length + ' scenarios passed');
    assert(results.length, 'No test matched');
  } finally {
    await browser?.close();
    serve.kill();
  }
}
