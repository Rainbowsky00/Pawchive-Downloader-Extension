// End-to-end verification of v1.9 incremental downloads (in-page selection -> start twice):
// First run downloads all 3 posts and records them per author; second run with skipDone skips all 3 posts without fetching them.
// Usage: node test/incremental_probe.mjs
import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SRC = process.env.PW_EXT || decodeURI(new URL('..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.join(os.tmpdir(), 'pw-incremental-' + Date.now());
const EXT = path.join(ROOT, 'ext');
const PROFILE = path.join(ROOT, 'profile');
const DL = path.join(ROOT, 'downloads');
const PORT_CDP = 9403;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- Copy the extension and allow the local test site ---------- */
// Note: do not use fs.cpSync for recursive copying; Node 22 crashes on paths containing non-ASCII characters, so copy manually.
function copyRecursive(from, to) {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copyRecursive(path.join(from, name), path.join(to, name));
  } else {
    fs.copyFileSync(from, to);
  }
}
fs.mkdirSync(EXT, { recursive: true });
for (const item of ['background.js', 'lang.js', 'redirect.js', 'offscreen.html', 'offscreen.js', 'content', 'popup', 'mini', 'icons', '_locales']) {
  copyRecursive(path.join(SRC, item), path.join(EXT, item));
}
const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
manifest.content_scripts[0].matches.push('http://127.0.0.1/*');
manifest.host_permissions = (manifest.host_permissions || []).concat(['http://127.0.0.1/*']);
fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.mkdirSync(path.join(PROFILE, 'Default'), { recursive: true });
fs.mkdirSync(DL, { recursive: true });
fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({
  download: { default_directory: DL, prompt_for_download: false },
}));

/* ---------- Mock site: 1 author, 3 posts, 2 images each ---------- */
const IMG = Buffer.from('x'.repeat(2048));
function postPage(id, title) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="published" content="2026-01-0${id}T00:00:00Z">
<meta name="service" content="local"><meta name="artist_name" content="Local Author">
<title>${title}</title></head><body>
<section id="page" class="site-section--post" data-service="local" data-user="1" data-id="p${id}">
  <h1 class="post__title"><span>${title}</span></h1>
  <a class="post__user-name" href="#">Local Author</a>
  <div class="post__published">2026-01-0${id}</div>
  <div class="post__content"><p>Test post ${id}</p></div>
  <div class="post__files">
    <a class="fileThumb" href="/img/${id}-1.jpg?f=${id}-1.jpg" download="${id}-1.jpg"><img src="/img/${id}-1.jpg"></a>
    <a class="fileThumb" href="/img/${id}-2.jpg?f=${id}-2.jpg" download="${id}-2.jpg"><img src="/img/${id}-2.jpg"></a>
  </div>
</section></body></html>`;
}
const authorPage = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="service" content="local"><meta name="artist_name" content="Local Author"><meta name="id" content="1">
<title>Posts of Local Author</title></head><body>
<h1 class="user-header__name"><span itemprop="name">Local Author</span></h1>
<article class="post-card"><a href="/post/1"></a><div class="post-card__header">Post One</div><div class="timestamp" datetime="2026-01-01">2026-01-01</div><div class="post-card__footer">2 attachments</div></article>
<article class="post-card"><a href="/post/2"></a><div class="post-card__header">Post Two</div><div class="timestamp" datetime="2026-01-02">2026-01-02</div><div class="post-card__footer">2 attachments</div></article>
<article class="post-card"><a href="/post/3"></a><div class="post-card__header">Post Three</div><div class="timestamp" datetime="2026-01-03">2026-01-03</div><div class="post-card__footer">2 attachments</div></article>
</body></html>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/author') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(authorPage);
  } else if (/^\/post\/\d+$/.test(u.pathname)) {
    const id = u.pathname.split('/').pop();
    const titles = { 1: 'Post One', 2: 'Post Two', 3: 'Post Three' };
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(postPage(id, titles[id]));
  } else if (u.pathname.startsWith('/img/')) {
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': IMG.length, 'Access-Control-Allow-Origin': '*' }); res.end(IMG);
  } else { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const AUTHOR_URL = `http://127.0.0.1:${PORT}/author`;

/* ---------- CDP ---------- */
const child = spawn(EDGE, [
  '--user-data-dir=' + PROFILE, '--remote-debugging-port=' + PORT_CDP,
  '--no-first-run', '--no-default-browser-check', '--disable-sync', 'about:blank',
], { stdio: 'ignore' });
let ws = null; let seq = 0; const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++seq; const m = { id, method, params }; if (sessionId) m.sessionId = sessionId;
  ws.send(JSON.stringify(m));
  return new Promise((res, rej) => { pending.set(id, { res, rej }); setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('timeout ' + method)); } }, 90000); });
}
async function connect() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT_CDP + '/json/version');
      if (r.ok) {
        const v = await r.json();
        ws = new WebSocket(v.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
        ws.addEventListener('message', (ev) => {
          const m = JSON.parse(ev.data);
          if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
        });
        return;
      }
    } catch { /* retry */ }
    await sleep(400);
  }
  throw new Error('CDP not ready');
}
const ev = async (expr, sid) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result?.value;
};
const walk = (d, p = '') => {
  const out = [];
  if (!fs.existsSync(d)) return out;
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const rel = p ? p + '/' + f.name : f.name;
    if (f.isDirectory()) out.push(...walk(path.join(d, f.name), rel));
    else out.push(rel);
  }
  return out.sort();
};

(async () => {
  await connect();
  const load = await send('Extensions.loadUnpacked', { path: EXT });
  const extId = load && (load.id || (load.result && load.result.id));
  log('ext', extId);

  const page = await send('Target.createTarget', { url: AUTHOR_URL });
  const gsid = (await send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, gsid);
  await sleep(2500);

  // Open an extension page as the driver, using real chrome.tabs / chrome.storage
  const helper = await send('Target.createTarget', { url: `chrome-extension://${extId}/popup/popup.html` });
  const psid = (await send('Target.attachToTarget', { targetId: helper.targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, psid);
  await sleep(1500);

  const tabId = await ev(`chrome.tabs.query({}).then(ts => (ts.find(t => t.url && t.url.includes('127.0.0.1')) || {}).id)`, psid);
  log('tabId', tabId);
  await ev(`(() => { globalThis.__msgs = []; chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'pawchiveCrawlProgress') globalThis.__msgs.push(m); }); return true; })()`, psid);

  // Options identical to what the popup saves
  await ev(`chrome.storage.local.set({ options: { rename: true, delay: 100, scope: 'all', limit: 0,
    dateFrom: '', dateTo: '', skipDone: true, imagesOnly: true, sameFolder: true, folderName: '',
    naming: false, folderTemplate: '', fileTemplate: '' } })`, psid);

  const enter = await ev(`chrome.tabs.sendMessage(${tabId}, { type: 'pawchiveSelectMode', on: true })`, psid);
  log('enter selection mode', JSON.stringify(enter));
  await sleep(600);

  const pick = await ev(`(() => {
    const bar = document.querySelector('.pwdl-bar');
    if (!bar) return { err: 'no bar' };
    bar.querySelector('[data-act="page"]').click();
    return { clicked: true };
  })()`, gsid);
  log('select this page', JSON.stringify(pick));
  await sleep(600);

  async function clickStart() {
    return ev(`(() => {
      const bar = document.querySelector('.pwdl-bar');
      if (!bar) return { err: 'no bar' };
      bar.querySelector('[data-act="start"]').click();
      return { clicked: true };
    })()`, gsid);
  }
  async function waitDone() {
    let d = null;
    for (let i = 0; i < 120; i++) {
      await sleep(1000);
      const msgs = await ev(`globalThis.__msgs.slice()`, psid);
      d = msgs.find((m) => m.phase === 'done') || null;
      if (d) break;
    }
    return d;
  }
  async function waitModal() {
    for (let i = 0; i < 40; i++) {
      await sleep(300);
      const m = await ev(`(() => {
        const box = document.querySelector('.pwdl-modal-box');
        if (!box) return null;
        const btns = Array.from(box.querySelectorAll('button')).map((b) => ({ text: b.textContent, disabled: b.disabled }));
        const confirm = box.querySelector('button.primary');
        return {
          summary: (box.querySelector('.pwdl-modal-summary') || {}).textContent || '',
          list: (box.querySelector('.pwdl-modal-list') || {}).textContent || '',
          btns,
          confirmDisabled: confirm ? confirm.disabled : true
        };
      })()`, gsid);
      if (m) return m;
    }
    return null;
  }
  async function clickModalButton(selector) {
    return ev(`(() => { const b = document.querySelector('.pwdl-modal-box ${selector}'); if (!b) return { err: 'no button' }; b.click(); return { clicked: true }; })()`, gsid);
  }

  // Run 1: scan first, preview files, export manifest, then confirm download
  log('start download (run 1)', JSON.stringify(await clickStart()));
  const modal1 = await waitModal();
  log('run 1 modal', JSON.stringify(modal1));
  const modalOk1 = !!modal1 && modal1.summary.includes('3') && modal1.list.includes('Post One')
    && modal1.list.includes('Local-Author') && !modal1.confirmDisabled && modal1.btns.length === 3;
  let manifest = null;
  if (modal1) {
    await clickModalButton('.pwdl-btn:not(.primary)');
    for (let i = 0; i < 20; i++) {
      await sleep(300);
      const jf = walk(DL).find((f) => /^pawchive-download-list-.*\.json$/.test(f));
      if (jf) { manifest = JSON.parse(fs.readFileSync(path.join(DL, jf), 'utf8')); break; }
    }
    log('run 1 exported manifest', JSON.stringify(manifest && manifest.summary));
  }
  const manifestOk = !!manifest && manifest.summary.posts === 3 && manifest.summary.files === 6
    && manifest.posts.length === 3 && manifest.posts[0].files.length === 2;
  if (modal1) await clickModalButton('.pwdl-btn.primary');
  const done1 = await waitDone();
  await sleep(1200);
  const files1 = walk(DL);
  log('run 1 result', JSON.stringify({ done1, files: files1 }));
  const ok1 = !!done1 && done1.posts === 3 && done1.skipped === 0
    && files1.filter((f) => f.endsWith('.jpg')).length === 6 && modalOk1 && manifestOk;

  // Run 2: incremental mode should skip all 3 recorded posts without refetching them
  await ev(`(() => { globalThis.__msgs = []; return true; })()`, psid);
  await sleep(300);
  log('start download (run 2)', JSON.stringify(await clickStart()));
  const modal2 = await waitModal();
  log('run 2 modal', JSON.stringify(modal2));
  if (modal2) {
    await ev(`(() => { const bs = document.querySelectorAll('.pwdl-modal-box button'); if (bs.length) bs[bs.length - 1].click(); return true; })()`, gsid);
  }
  await sleep(1200);
  const msgs2 = await ev(`globalThis.__msgs.slice()`, psid);
  const skipMsgs = msgs2.filter((m) => m.phase === 'skip' && m.already === true);
  const postRequests = msgs2.filter((m) => m.phase === 'post');
  const scanned2 = msgs2.find((m) => m.phase === 'scanned') || null;
  const files2 = walk(DL);
  log('run 2 result', JSON.stringify({ scanned2, skippedMsgs: skipMsgs.length, postRequests: postRequests.length, files: files2 }));
  const ok2 = !!modal2 && modal2.confirmDisabled === true && !!scanned2 && scanned2.posts === 0 && scanned2.skipped === 3
    && skipMsgs.length === 3 && postRequests.length === 0 && JSON.stringify(files2) === JSON.stringify(files1);
  log(ok1 && ok2 ? '✓ incremental skip works end to end' : '!! incremental skip verification failed');

  try { await send('Browser.close'); } catch { /* ignore */ }
  await sleep(500);
  try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); } catch { /* ignore */ }
  server.close();
  process.exit(ok1 && ok2 ? 0 : 2);
})().catch((e) => { console.error('FAIL', e.message); try { child.kill(); } catch { /* ignore */ } server.close(); process.exit(1); });



