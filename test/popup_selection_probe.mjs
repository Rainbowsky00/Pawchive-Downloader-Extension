// Popup UI test: list pages no longer render checkboxes inside the popup; a button hands selection to the page itself.
// Fake chrome.tabs returns list-page scan results to verify prompt text, button states,
// and that clicking really sends { type: 'pawchiveSelectMode', on: true } to the content script.
// Usage: node test/popup_selection_probe.mjs
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXT = process.env.PW_EXT || decodeURI(new URL('..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.join(os.tmpdir(), 'pw-popusel-' + Date.now());
const PROFILE = path.join(ROOT, 'profile');
const PORT = 9392;
fs.mkdirSync(path.join(PROFILE, 'Default'), { recursive: true });
const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const child = spawn(EDGE, [
  '--user-data-dir=' + PROFILE, '--remote-debugging-port=' + PORT,
  '--no-first-run', '--no-default-browser-check', '--disable-sync', '--lang=en-US', 'about:blank',
], { stdio: 'ignore' });
let ws = null; let seq = 0; const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++seq; const m = { id, method, params }; if (sessionId) m.sessionId = sessionId;
  ws.send(JSON.stringify(m));
  return new Promise((res, rej) => { pending.set(id, { res, rej }); setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('timeout ' + method)); } }, 30000); });
}
async function connect() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/version');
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
};

(async () => {
  await connect();
  const load = await send('Extensions.loadUnpacked', { path: EXT });
  const extId = load && (load.id || (load.result && load.result.id));
  log('ext', extId);

  const t = await send('Target.createTarget', { url: 'about:blank' });
  const sid = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
  await send('Page.enable', {}, sid);
  const fake = `(() => {
    const posts = [
      { url: 'http://fake.test/post/1', title: 'Post One', date: '2026-01-01', attachments: '2' },
      { url: 'http://fake.test/post/2', title: 'Post Two', date: '2026-01-02', attachments: '3' }
    ];
    const scan = { kind: 'cards', url: 'http://fake.test/author', cards: posts, maxOffset: 0,
      authorId: 'local-Local Author', selection: { on: false, count: 0 } };
    const install = (obj, key, fn) => { try { obj[key] = fn; } catch (e) { try { Object.defineProperty(obj, key, { value: fn, configurable: true }); } catch (e2) {} } };
    install(chrome.tabs, 'query', async () => [{ id: 1, url: 'http://fake.test/author' }]);
    install(window, 'close', () => { globalThis.__closed = true; });   // keep the page alive for assertions
    install(chrome.tabs, 'sendMessage', async (id, msg) => {
      if (msg.type === 'pawchiveScan') return scan;
      if (msg.type === 'pawchiveSelectMode') { globalThis.__selMsg = msg; return { ok: true, mode: true, count: 0 }; }
      if (msg.type === 'pawchiveCrawl') { globalThis.__crawlMsg = msg; return { started: true }; }
      return null;
    });
  })();`;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: fake }, sid);
  await send('Page.navigate', { url: `chrome-extension://${extId}/popup/popup.html` }, sid);
  await sleep(2500);

  const snap = () => ev(`(() => ({
    kind: document.getElementById('pageKind').textContent,
    btn: (document.getElementById('btnPageSelect') || {}).textContent || '',
    status: (document.getElementById('selStatus') || {}).textContent || '',
    hasList: !!document.getElementById('postList'),
    crawlAll: !!document.getElementById('btnCrawlAll'),
    imagesOnly: !!document.getElementById('optImagesOnly'),
    sameFolderHidden: (document.getElementById('sameFolderField') || {}).className || '',
    sameFolderChecked: !!(document.getElementById('optSameFolder') || {}).checked,
    sameFolderDisabled: !!(document.getElementById('optSameFolder') || {}).disabled,
    folderPlaceholder: (document.getElementById('optFolderName') || {}).placeholder || '',
    folderRowHidden: (document.getElementById('folderNameRow') || {}).className || '',
    dateInOptions: !!document.querySelector('#optBox #cFrom'),
    // The two download buttons must come after the date filter (DOM order)
    btnAfterDate: (() => {
      const d = document.getElementById('cFrom');
      const b = document.getElementById('btnPageSelect');
      return !!(d && b && (d.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
    })(),
    crawlAfterDate: (() => {
      const d = document.getElementById('cFrom');
      const b = document.getElementById('btnCrawlAll');
      return !!(d && b && (d.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
    })(),
    actionsVisible: (() => {
      const a = document.getElementById('cardsActions');
      return !!a && !a.classList.contains('hidden');
    })(),
    verText: (document.getElementById('verText') || {}).textContent || '',
    verInFooter: !!document.querySelector('.foot #verText'),
    hasRoot: !!document.getElementById('optRoot'),
    hasSaveZone: !!document.querySelector('.savezone'),
    hasDirText: !!document.getElementById('dirText2'),
    actionText: (document.getElementById('actionBox') || {}).textContent || '',
    namingRow: !!document.getElementById('optNaming'),
    namingHidden: (document.getElementById('namingBox') || {}).className || '',
    chipsFolder: document.querySelectorAll('#chipsFolder .chip').length,
    chipsFile: document.querySelectorAll('#chipsFile .chip').length,
    tplPreview: (document.getElementById('tplPreview') || {}).textContent || '',
    pathPreview: (document.getElementById('pathPreview') || {}).textContent || '',
    error: document.getElementById('errorBox').classList.contains('hidden') ? '' : document.getElementById('errorBox').textContent
  }))()`, sid);

  let fail = 0;
  const check = (cond, label, data) => { log((cond ? '✓ ' : '!! ') + label, JSON.stringify(data)); if (!cond) fail++; };

  const s1 = await snap();
  check(s1.kind === 'List page (author / search results)', 'list page detected', s1);
  check(s1.error === '', 'no stale-page-version error', s1.error);
  check(s1.hasList === false, 'popup no longer renders the post list', s1.hasList);
  check(s1.btn === 'Select posts to download on this page', 'entry button label matches', s1.btn);
  check(s1.status === '', 'no longer shows select on the page hint', s1.status);
  check(s1.crawlAll === true, 'download all posts button exists', s1.crawlAll);
  check(s1.imagesOnly === true, 'images only checkbox exists', s1.imagesOnly);
  check(s1.btnAfterDate === true && s1.crawlAfterDate === true,
    'both download buttons come below the date filter (DOM order)', { page: s1.btnAfterDate, all: s1.crawlAfterDate });
  check(s1.actionsVisible === true, 'download section is visible on list pages', s1.actionsVisible);
  check(!s1.sameFolderHidden.includes('hidden'), 'one-folder switch is always visible (no longer requires images only first)', s1.sameFolderHidden);
  check(s1.folderPlaceholder === 'Empty = local-Local Author', 'folder name default = author ID (placeholder hint)', s1.folderPlaceholder);
  check(s1.dateInOptions === true, 'date filter lives in the general options section', s1.dateInOptions);
  check(/^v\d/.test(s1.verText) && s1.verInFooter === true, 'version appears at the bottom right of the popup', s1.verText);
  check(s1.hasRoot === false, 'download root input was removed', s1.hasRoot);
  check(s1.hasSaveZone === false && s1.hasDirText === false, 'save location / browser download folder display was removed', {
    savezone: s1.hasSaveZone, dirText: s1.hasDirText
  });
  check(!/Save location|Browser download folder|Downloads/i.test(s1.actionText), 'no save location text in the posts section', s1.actionText.trim().slice(0, 60));
  check(s1.namingRow === true && s1.namingHidden.includes('hidden'), 'naming rules toggle exists and is collapsed by default', {
    row: s1.namingRow, box: s1.namingHidden
  });

  // Toggle images only / one folder: switches are independent; the folder name input appears only when one folder is checked
  await ev(`(() => { const c = document.getElementById('optImagesOnly'); c.checked = true; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const s2 = await snap();
  check(!s2.sameFolderHidden.includes('hidden'), 'one-folder switch stays visible', s2.sameFolderHidden);
  check(s2.folderRowHidden.includes('hidden'), 'folder name input hidden while one folder is unchecked', s2.folderRowHidden);

  await ev(`(() => { const c = document.getElementById('optSameFolder'); c.checked = true; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const s3 = await snap();
  check(!s3.folderRowHidden.includes('hidden'), 'folder name input appears when one folder is checked', s3.folderRowHidden);
  check(s3.pathPreview === 'local-Local Author/', 'save path preview switches to a single author folder level', s3.pathPreview);
  const savedOpts = await ev(`chrome.storage.local.get('options').then(o => o.options || {})`, sid);
  check(savedOpts.sameFolder === true && savedOpts.imagesOnly === true, 'both switches written to storage', savedOpts);

  // Custom name is saved and sent with the batch request
  await ev(`(() => { const i = document.getElementById('optFolderName'); i.value = 'Kalina Collection'; i.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const savedOpts2 = await ev(`chrome.storage.local.get('options').then(o => o.options || {})`, sid);
  check(savedOpts2.folderName === 'Kalina Collection', 'custom folder name written to storage', savedOpts2.folderName);

  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(400);
  const crawlMsg = await ev(`globalThis.__crawlMsg || null`, sid);
  check(!!crawlMsg && crawlMsg.scope === 'all', 'clicking requests downloading all posts of the author', crawlMsg);
  check(!!crawlMsg && crawlMsg.options && crawlMsg.options.folderName === 'Kalina Collection',
    'batch request carries the custom folder name', crawlMsg && crawlMsg.options);

  // Only one-folder checked, images only unchecked: switches are independent and still sent with the request
  await ev(`(() => { const c = document.getElementById('optImagesOnly'); c.checked = false; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const s4 = await snap();
  check(s4.sameFolderChecked === true, 'one-folder stays checked after unchecking images only', s4.sameFolderChecked);
  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(400);
  const crawlMsgNoImg = await ev(`globalThis.__crawlMsg || null`, sid);
  check(!!crawlMsgNoImg && crawlMsgNoImg.options.sameFolder === true && crawlMsgNoImg.options.imagesOnly === false,
    'one-folder is still sent without images only (no longer silently disabled)', crawlMsgNoImg && crawlMsgNoImg.options);

  // Custom naming rules: toggle -> template inputs + placeholder chips + live preview; mutually exclusive with one-folder
  await ev(`(() => { const c = document.getElementById('optNaming'); c.checked = true; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(250);
  const s5 = await snap();
  check(!s5.namingHidden.includes('hidden'), 'naming rules input area expands when checked', s5.namingHidden);
  check(s5.chipsFolder === 8 && s5.chipsFile === 10, 'placeholders are clickable (8 folder / 10 filename)', {
    folder: s5.chipsFolder, file: s5.chipsFile
  });
  check(s5.sameFolderChecked === false && s5.sameFolderDisabled === true,
    'enabling naming rules unchecks and disables one-folder (the two folder rule sets are mutually exclusive)', {
      checked: s5.sameFolderChecked, disabled: s5.sameFolderDisabled
    });
  check(s5.tplPreview.includes('local-Local Author') && s5.tplPreview.includes('.jpeg'),
    'default template sample rendered (with author ID and extension)', s5.tplPreview);

  await ev(`(() => {
    const f = document.getElementById('tplFolder');
    f.value = '{authorId}/{year}-{month}/{title}';
    f.dispatchEvent(new Event('input'));
    f.dispatchEvent(new Event('change'));
    const g = document.getElementById('tplFile');
    g.value = '{date}_{index}';
    g.dispatchEvent(new Event('input'));
    g.dispatchEvent(new Event('change'));
  })()`, sid);
  await sleep(250);
  const s6 = await snap();
  check(s6.tplPreview.includes('local-Local Author/2026-01/Post title/2026-01-01_01.jpeg'),
    'sample expands from the template (folder + filename)', s6.tplPreview);
  check(s6.pathPreview.startsWith('local-Local Author/2026-01/Post title'),
    'save path hint follows the template', s6.pathPreview);
  const namingOpts = await ev(`chrome.storage.local.get('options').then(o => o.options || {})`, sid);
  check(namingOpts.naming === true && namingOpts.folderTemplate === '{authorId}/{year}-{month}/{title}'
    && namingOpts.fileTemplate === '{date}_{index}', 'templates written to storage', namingOpts);

  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(400);
  const crawlMsg2 = await ev(`globalThis.__crawlMsg || null`, sid);
  check(!!crawlMsg2 && crawlMsg2.options.folderTemplate === '{authorId}/{year}-{month}/{title}'
    && crawlMsg2.options.fileTemplate === '{date}_{index}' && crawlMsg2.options.naming === true,
    'batch request carries naming templates', crawlMsg2 && crawlMsg2.options);

  await ev(`document.getElementById('btnPageSelect').click()`, sid);
  await sleep(400);
  const sent = await ev(`globalThis.__selMsg || null`, sid);
  const closed = await ev(`globalThis.__closed === true`, sid);
  check(!!sent && sent.type === 'pawchiveSelectMode' && sent.on === true, 'clicking enables in-page selection on the content script', sent);
  check(closed === true, 'popup closes automatically after enabling selection', closed);

  try { await send('Browser.close'); } catch { /* ignore */ }
  await sleep(400);
  try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); } catch { /* ignore */ }
  process.exit(fail ? 2 : 0);
})().catch((e) => { console.error('FAIL', e.message); try { child.kill(); } catch { /* ignore */ } process.exit(1); });
