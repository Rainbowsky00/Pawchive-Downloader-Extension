// 本地模拟站点验证「只下载图片 + 图片存到作者 ID 文件夹」：
//  - 作者页批量下载全部帖子（scope=all）
//  - imagesOnly：不下载 mp4 / zip，也不生成 links.txt
//  - sameFolder：所有图片落到 <作者ID>/ 一个文件夹，文件名带「日期-帖子ID」前缀，互不覆盖
// 用法：node test/local_images_probe.mjs
import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SRC = process.env.PW_EXT || decodeURI(new URL('..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.join(os.tmpdir(), 'pw-imgonly-' + Date.now());
const EXT = path.join(ROOT, 'ext');
const PROFILE = path.join(ROOT, 'profile');
const DL = path.join(ROOT, 'downloads');
const PORT_CDP = 9395;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 构造测试扩展 ---------- */
// 注意：这里手工递归复制（不用 fs.cpSync 递归），某些安全软件下 cpSync 递归会直接 crash
function copyTree(src, dst) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const name of fs.readdirSync(src)) copyTree(path.join(src, name), path.join(dst, name));
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}
fs.mkdirSync(EXT, { recursive: true });
for (const item of ['background.js', 'lang.js', 'redirect.js', 'offscreen.html', 'offscreen.js', 'content', 'popup', 'mini', 'icons', '_locales']) {
  copyTree(path.join(SRC, item), path.join(EXT, item));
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

/* ---------- 模拟站点：每帖 2 图 + 1 视频 + 1 压缩包 + 1 网盘链接 ---------- */
const BIN = Buffer.from('x'.repeat(4096));
function postPage(id, title) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="published" content="2026-01-0${id}T00:00:00Z">
<meta name="service" content="local"><meta name="artist_name" content="Local Author">
<title>${title}</title></head><body>
<section id="page" class="site-section--post" data-service="local" data-user="1" data-id="p${id}">
  <h1 class="post__title"><span>${title}</span></h1>
  <a class="post__user-name" href="#">Local Author</a>
  <div class="post__published">2026-01-0${id}</div>
  <div class="post__attachments"><ul>
    <li><a class="post__attachment-link" href="/att/${id}.zip?f=pack${id}.zip" download="pack${id}.zip">pack${id}.zip</a></li>
  </ul></div>
  <div class="post__content"><p>Test post ${id}</p><a href="https://mega.nz/file/abc${id}">mega</a></div>
  <div class="post__files">
    <a class="fileThumb" href="/img/${id}-1.jpg?f=${id}-1.jpg" download="${id}-1.jpg"><img src="/img/${id}-1.jpg"></a>
    <a class="fileThumb" href="/img/${id}-2.jpg?f=${id}-2.jpg" download="${id}-2.jpg"><img src="/img/${id}-2.jpg"></a>
    <a class="fileThumb" href="/vid/${id}.mp4?f=${id}.mp4" download="${id}.mp4"><img src="/thumb.png"></a>
  </div>
</section></body></html>`;
}
const authorPage = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="service" content="local"><meta name="artist_name" content="Local Author"><meta name="id" content="1">
<title>Posts of Local Author</title></head><body>
<h1 class="user-header__name"><span itemprop="name">Local Author</span></h1>
<article class="post-card"><a href="/post/1"></a><div class="post-card__header">Post One</div><div class="timestamp" datetime="2026-01-01">2026-01-01</div><div class="post-card__footer">2 attachments</div></article>
<article class="post-card"><a href="/post/2"></a><div class="post-card__header">Post Two</div><div class="timestamp" datetime="2026-01-02">2026-01-02</div><div class="post-card__footer">2 attachments</div></article>
</body></html>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const html = (body) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(body); };
  if (u.pathname === '/author') return html(authorPage);
  if (u.pathname === '/post/1') return html(postPage(1, 'Post One'));
  if (u.pathname === '/post/2') return html(postPage(2, 'Post Two'));
  if (u.pathname.startsWith('/img/')) {
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': BIN.length, 'Access-Control-Allow-Origin': '*' });
    return res.end(BIN);
  }
  if (u.pathname.startsWith('/vid/')) {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': BIN.length, 'Access-Control-Allow-Origin': '*' });
    return res.end(BIN);
  }
  if (u.pathname.startsWith('/att/')) {
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': BIN.length, 'Access-Control-Allow-Origin': '*' });
    return res.end(BIN);
  }
  res.writeHead(404); res.end();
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
  throw new Error('CDP 未就绪');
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
  await sleep(2000);

  const popup = await send('Target.createTarget', { url: `chrome-extension://${extId}/popup/popup.html` });
  const psid = (await send('Target.attachToTarget', { targetId: popup.targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, psid);
  await sleep(2200);
  await ev(`(() => { globalThis.__msgs = []; chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'pawchiveCrawlProgress') globalThis.__msgs.push(m); }); return true; })()`, psid);

  const tabId = await ev(`chrome.tabs.query({}).then(ts => (ts.find(t => t.url && t.url.startsWith('http://127.0.0.1')) || {}).id)`, psid);
  let scan = null;
  for (let k = 0; k < 20; k++) {
    scan = await ev(`chrome.tabs.sendMessage(${tabId}, { type: 'pawchiveScan' })`, psid).catch(() => null);
    if (scan && scan.kind === 'cards') break;
    await sleep(500);
  }
  if (!scan || !scan.cards) throw new Error('扫描失败');
  log('作者 ID:', scan.authorId, '/ 本页帖子:', scan.cards.length);

  let pass = 0, fail = 0;
  const check = (cond, label, data) => { log((cond ? '✓ ' : '!! ') + label, JSON.stringify(data)); cond ? pass++ : fail++; };

  async function runBatch(options, label, prev = []) {
    await ev(`globalThis.__msgs.length = 0`, psid);
    const started = await ev(`chrome.tabs.sendMessage(${tabId}, ${JSON.stringify({
      type: 'pawchiveCrawl', scope: 'all', maxOffset: 0, delay: 100, dateFrom: '', dateTo: '', options
    })})`, psid);
    if (!started || !started.started) throw new Error('crawl not started: ' + JSON.stringify(started));
    let done = null;
    for (let i = 0; i < 180; i++) {
      await sleep(1000);
      const msgs = await ev(`globalThis.__msgs.slice()`, psid);
      done = msgs.find((m) => m.phase === 'done') || null;
      if (done) break;
    }
    await sleep(1200);   // 等文件落盘
    const files = walk(DL);
    const added = files.filter((f) => !prev.includes(f));
    log(label, JSON.stringify({ done: done && { posts: done.posts, failed: done.failed, skipped: done.skipped }, added }));
    return { done, files, added };
  }

  // 1) 只下载图片 + 全部图片存到作者 ID 文件夹
  const r1 = await runBatch({ rename: true, imagesOnly: true, sameFolder: true }, '只下载图片+同一文件夹');
  const id = scan.authorId;
  const expect1 = [
    `${id}/2026-01-01-p1-1.jpg`,
    `${id}/2026-01-01-p1-2.jpg`,
    `${id}/2026-01-02-p2-1.jpg`,
    `${id}/2026-01-02-p2-2.jpg`
  ].sort();
  check(r1.done && r1.done.posts === 2, '两个帖子都处理完成', r1.done);
  check(JSON.stringify(r1.added) === JSON.stringify(expect1), '图片全部落在作者 ID 文件夹，且互不覆盖', r1.added);
  check(!r1.files.some((f) => /\.(mp4|zip)$/i.test(f)), '没有下载视频与压缩包', r1.files.filter((f) => /\.(mp4|zip)$/i.test(f)));
  check(!r1.files.some((f) => /links\.txt$/i.test(f)), '没有生成 links.txt', r1.files.filter((f) => /links\.txt$/.test(f)));

  // 2) 清空记录后验证「不同一文件夹」：仍按帖子目录归档，只下图片
  await ev(`chrome.runtime.sendMessage({ type: 'pawchiveResetRecords' })`, psid);
  await sleep(800);
  const r2 = await runBatch({ rename: true, imagesOnly: true, sameFolder: false }, '只下载图片（不同一文件夹）', r1.files);
  const expect2 = [
    'Local Author/2026-01-01-Post One/1.jpg',
    'Local Author/2026-01-01-Post One/2.jpg',
    'Local Author/2026-01-02-Post Two/1.jpg',
    'Local Author/2026-01-02-Post Two/2.jpg'
  ].sort();
  check(JSON.stringify(r2.added) === JSON.stringify(expect2), '关闭同一文件夹后回到“作者/日期-标题”目录', r2.added);

  // 3) 自定义文件夹名（留空才用作者 ID）
  await ev(`chrome.runtime.sendMessage({ type: 'pawchiveResetRecords' })`, psid);
  await sleep(800);
  const r3 = await runBatch({ rename: true, imagesOnly: true, sameFolder: true, folderName: 'Kalina 精选' }, '自定义文件夹名', r2.files);
  const expect3 = [
    'Kalina 精选/2026-01-01-p1-1.jpg',
    'Kalina 精选/2026-01-01-p1-2.jpg',
    'Kalina 精选/2026-01-02-p2-1.jpg',
    'Kalina 精选/2026-01-02-p2-2.jpg'
  ].sort();
  check(JSON.stringify(r3.added) === JSON.stringify(expect3), '自定义文件夹名生效（不再用作者 ID）', r3.added);

  // 3.5) 自定义命名规则：文件夹模板 + 文件名模板（真实落盘）
  await ev(`chrome.runtime.sendMessage({ type: 'pawchiveResetRecords' })`, psid);
  await sleep(800);
  const r35 = await runBatch({
    rename: true, imagesOnly: true, naming: true,
    folderTemplate: '{authorId}/{year}年{month}月/{title}',
    fileTemplate: '{date}_{index}'
  }, '自定义命名规则', r3.files);
  const expect35 = [
    `${id}/2026年01月/Post One/2026-01-01_1.jpg`,
    `${id}/2026年01月/Post One/2026-01-01_2.jpg`,
    `${id}/2026年01月/Post Two/2026-01-02_1.jpg`,
    `${id}/2026年01月/Post Two/2026-01-02_2.jpg`
  ].sort();
  check(JSON.stringify(r35.added) === JSON.stringify(expect35),
    '命名模板真实生效（文件夹按模板分层，文件名按模板 + 自动扩展名）', r35.added);

  // 4) 暂停即全停：暂停期间批量入队，一个文件都不许落地
  await ev(`chrome.runtime.sendMessage({ type: 'pawchiveResetRecords' })`, psid);
  await sleep(800);
  const before4 = walk(DL);
  await ev(`chrome.runtime.sendMessage({ type: 'pawchivePauseQueue' })`, psid);
  await sleep(300);
  const pausedState = await ev(`chrome.runtime.sendMessage({ type: 'pawchiveGetState' })`, psid);
  check(!!pausedState && pausedState.paused === true, '暂停指令生效', pausedState && pausedState.paused);
  await ev(`globalThis.__msgs.length = 0`, psid);
  await ev(`chrome.tabs.sendMessage(${tabId}, ${JSON.stringify({
    type: 'pawchiveCrawl', scope: 'all', maxOffset: 0, delay: 100, dateFrom: '', dateTo: '',
    options: { rename: true, imagesOnly: true, sameFolder: true, folderName: '暂停测试' }
  })})`, psid);
  await sleep(7000);
  const during = walk(DL).filter((f) => !before4.includes(f));
  const pausedQueued = await ev(`chrome.runtime.sendMessage({ type: 'pawchiveGetState' })`, psid);
  check(during.length === 0, '暂停期间不落地任何文件', during);
  check(!!pausedQueued && pausedQueued.queued > 0, '任务留在队列里等继续', pausedQueued && pausedQueued.queued);
  // 继续 → 队列补齐（抓取会接着把后面的帖子也走完）
  await ev(`chrome.runtime.sendMessage({ type: 'pawchiveResumeQueue' })`, psid);
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    const msgs = await ev(`globalThis.__msgs.slice()`, psid);
    if (msgs.some((m) => m.phase === 'done')) break;
  }
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const st = await ev(`chrome.runtime.sendMessage({ type: 'pawchiveGetState' })`, psid);
    if (st && st.queued === 0 && !st.running) break;
  }
  await sleep(1500);
  const after4 = walk(DL).filter((f) => !before4.includes(f));
  check(after4.length === 4 && after4.every((f) => f.startsWith('暂停测试/')),
    '继续后把暂停期间排队的任务下完', after4);

  // 5) 暂停状态跟着队列一起持久化：扩展重载（= SW 重启）后绝不自动续传
  await ev(`chrome.runtime.sendMessage({ type: 'pawchiveResetRecords' })`, psid);
  await sleep(800);
  const before5 = walk(DL);
  await ev(`chrome.runtime.sendMessage({ type: 'pawchivePauseQueue' })`, psid);
  await sleep(200);
  const postPayload = {
    kind: 'post', postId: 'p9', date: '2026-01-09', author: 'Local Author', title: 'Restart',
    images: [
      { url: `http://127.0.0.1:${PORT}/img/r1.jpg`, filename: 'r1.jpg', ext: 'jpg' },
      { url: `http://127.0.0.1:${PORT}/img/r2.jpg`, filename: 'r2.jpg', ext: 'jpg' }
    ],
    videos: [], attach: [], links: { drive: [], video: [], attach: [] }
  };
  const enq5 = await ev(`chrome.runtime.sendMessage(${JSON.stringify({
    type: 'pawchivePost', payload: postPayload,
    options: { rename: true, imagesOnly: true, sameFolder: true, folderName: '重启测试' }
  })})`, psid);
  check(!!enq5 && enq5.jobs === 2, '暂停中照常入队但不下载', enq5 && enq5.jobs);

  await sleep(700);   // 等队列落盘（真实场景 SW 空闲 30s 才被回收，远大于此）
  await ev(`chrome.runtime.reload()`, psid).catch(() => {});
  await sleep(3000);
  const p2 = await send('Target.createTarget', { url: `chrome-extension://${extId}/popup/popup.html` });
  const psid2 = (await send('Target.attachToTarget', { targetId: p2.targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, psid2);
  await sleep(2500);
  const st5 = await ev(`chrome.runtime.sendMessage({ type: 'pawchiveGetState' })`, psid2);
  check(!!st5 && st5.paused === true, 'SW 重启后仍保持暂停',
    st5 && { paused: st5.paused, queued: st5.queued });
  check(!!st5 && st5.queued === 2, '队列被恢复且不丢任务', st5 && st5.queued);
  await sleep(4000);
  const during5 = walk(DL).filter((f) => !before5.includes(f));
  check(during5.length === 0, 'SW 重启后不会自己开始下载', during5);
  await ev(`chrome.runtime.sendMessage({ type: 'pawchiveResumeQueue' })`, psid2);
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    const st = await ev(`chrome.runtime.sendMessage({ type: 'pawchiveGetState' })`, psid2);
    if (st && st.queued === 0 && !st.running) break;
  }
  await sleep(1500);
  const after5 = walk(DL).filter((f) => !before5.includes(f));
  check(after5.length === 2 && after5.every((f) => f.startsWith('重启测试/')),
    '手动继续后恢复的任务正常下完', after5);

  try { await send('Browser.close'); } catch { /* ignore */ }
  await sleep(500);
  try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); } catch { /* ignore */ }
  server.close();
  log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 2 : 0);
})().catch((e) => { console.error('FAIL', e.message); try { child.kill(); } catch { /* ignore */ } server.close(); process.exit(1); });
