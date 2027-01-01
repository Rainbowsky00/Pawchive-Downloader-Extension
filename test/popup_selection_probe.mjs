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
      if (msg.type === 'pawchiveScanPlan') {
        globalThis.__scanMsg = msg;
        return {
          ok: true, scanId: 'scan-test', scope: msg.scope,
          authorId: 'local-Local Author', author: 'Local Author', createdAt: Date.now(),
          options: msg.options || {},
          totals: { posts: 2, files: 3, images: 2, videos: 1, attachments: 0, txt: 0, skipped: 0, failed: 0 },
          posts: [
            { url: 'http://fake.test/post/1', title: 'Post One', date: '2026-01-01', folder: 'Local Author/2026-01-01-Post One',
              total: 2, counts: { image: 1, video: 1, file: 0, txt: 0 },
              files: [
                { kind: 'image', filename: 'Local Author/2026-01-01-Post One/01.jpeg', url: 'http://fake.test/f/1' },
                { kind: 'video', filename: 'Local Author/2026-01-01-Post One/02.mp4', url: 'http://fake.test/f/2' }
              ] },
            { url: 'http://fake.test/post/2', title: 'Post Two', date: '2026-01-02', folder: 'Local Author/2026-01-02-Post Two',
              total: 1, counts: { image: 1, video: 0, file: 0, txt: 0 },
              files: [{ kind: 'image', filename: 'Local Author/2026-01-02-Post Two/01.jpeg', url: 'http://fake.test/f/3' }] }
          ]
        };
      }
      if (msg.type === 'pawchiveConfirmScan') { globalThis.__confirmScan = msg; return { started: true }; }
      if (msg.type === 'pawchiveDiscardScan') { globalThis.__discardScan = msg; return { ok: true }; }
      if (msg.type === 'pawchiveCrawl') { globalThis.__crawlMsg = msg; return { started: true }; }
      return null;
    });
    install(chrome.runtime, 'sendMessage', async (msg) => {
      if (msg.type === 'pawchiveExportManifest') { globalThis.__exportMsg = msg; return { ok: true, filename: 'pawchive-download-list-test.json' }; }
      if (msg.type === 'pawchiveGetState') return globalThis.__fakeState || null;
      if (msg.type === 'pawchiveRetryFailed') {
        globalThis.__retryMsg = msg;
        if (globalThis.__fakeState) {
          globalThis.__fakeState = Object.assign({}, globalThis.__fakeState, {
            failed: 0, failedCount: 0, failedJobs: [],
            items: [{ filename: 'Author/2026-01-01-Post One/1.jpeg', kind: 'image', status: 'retry' }]
          });
        }
        return { ok: true, retried: 1 };
      }
      return { ok: true };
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
    crawlPage: (() => { const b = document.getElementById('btnCrawlPage'); return b ? { text: b.textContent, cls: b.className, disabled: b.disabled } : null; })(),
    pageBelowAll: (() => {
      const a = document.getElementById('btnCrawlAll'); const b = document.getElementById('btnCrawlPage');
      return !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
    })(),
    scanVisible: (() => { const b = document.getElementById('scanBox'); return !!b && !b.classList.contains('hidden'); })(),
    scanSummary: (document.getElementById('scanSummary') || {}).textContent || '',
    scanList: (document.getElementById('scanList') || {}).textContent || '',
    scanHint: (document.getElementById('scanHint') || {}).textContent || '',
    dlFailedVisible: (() => { const b = document.getElementById('dlFailed'); return !!b && !b.classList.contains('hidden'); })(),
    retryDisabled: !!(document.getElementById('btnRetryFailed') || {}).disabled,
    retryCls: (document.getElementById('btnRetryFailed') || {}).className || '',
    dlFailedText: (document.getElementById('dlFailedText') || {}).textContent || '',
    types: {
      downloadImages: !!document.getElementById('optDownloadImages'),
      downloadVideos: !!document.getElementById('optDownloadVideos'),
      downloadAttachments: !!document.getElementById('optDownloadAttachments')
    },
    typesChecked: {
      downloadImages: !!(document.getElementById('optDownloadImages') || {}).checked,
      downloadVideos: !!(document.getElementById('optDownloadVideos') || {}).checked,
      downloadAttachments: !!(document.getElementById('optDownloadAttachments') || {}).checked
    },
    typeInOptions: !!document.querySelector('#optBox #typeOptions'),
    typeHintHidden: (document.getElementById('typeHint') || {}).className || '',
    crawlProgress: (document.getElementById('crawlProgress') || {}).textContent || '',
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
  check(!!s1.crawlPage && s1.crawlPage.text === 'Download 2 posts on this page', 'current-page button shows dynamic post count', s1.crawlPage);
  check(!!s1.crawlPage && !/primary/.test(s1.crawlPage.cls), 'current-page button is grey (not primary)', s1.crawlPage && s1.crawlPage.cls);
  check(s1.pageBelowAll === true, 'current-page button sits below the download-all button', s1.pageBelowAll);
  check(s1.types.downloadImages && s1.types.downloadVideos && s1.types.downloadAttachments,
    'three independent download-type checkboxes exist', s1.types);
  check(s1.typesChecked.downloadImages && s1.typesChecked.downloadVideos && s1.typesChecked.downloadAttachments,
    'download types are all checked by default', s1.typesChecked);
  check(s1.typeInOptions === true, 'download-type checkboxes live in the general options section', s1.typeInOptions);
  check(s1.typeHintHidden.includes('hidden'), 'empty download-type hint is hidden while at least one type is checked', s1.typeHintHidden);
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

  // Toggle download types / one folder: switches are independent; the folder name input appears only when one folder is checked
  await ev(`(() => { const c = document.getElementById('optDownloadVideos'); c.checked = false; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const s2 = await snap();
  check(s2.typesChecked.downloadImages === true && s2.typesChecked.downloadVideos === false && s2.typesChecked.downloadAttachments === true,
    'download types can be toggled independently', s2.typesChecked);
  check(!s2.sameFolderHidden.includes('hidden'), 'one-folder switch stays visible', s2.sameFolderHidden);
  check(s2.folderRowHidden.includes('hidden'), 'folder name input hidden while one folder is unchecked', s2.folderRowHidden);

  await ev(`(() => { const c = document.getElementById('optSameFolder'); c.checked = true; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const s3 = await snap();
  check(!s3.folderRowHidden.includes('hidden'), 'folder name input appears when one folder is checked', s3.folderRowHidden);
  check(s3.pathPreview === 'local-Local Author/', 'save path preview switches to a single author folder level', s3.pathPreview);
  const savedOpts = await ev(`chrome.storage.local.get('options').then(o => o.options || {})`, sid);
  check(savedOpts.sameFolder === true && savedOpts.downloadImages === true
    && savedOpts.downloadVideos === false && savedOpts.downloadAttachments === true,
    'one-folder and independent download-type switches written to storage', savedOpts);

  // Custom name is saved and sent with the batch request
  await ev(`(() => { const i = document.getElementById('optFolderName'); i.value = 'Kalina Collection'; i.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const savedOpts2 = await ev(`chrome.storage.local.get('options').then(o => o.options || {})`, sid);
  check(savedOpts2.folderName === 'Kalina Collection', 'custom folder name written to storage', savedOpts2.folderName);

  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(500);
  const scanMsg = await ev(`globalThis.__scanMsg || null`, sid);
  check(!!scanMsg && scanMsg.scope === 'all', 'clicking download-all scans the target scope before downloading', scanMsg);
  check(!!scanMsg && scanMsg.options && scanMsg.options.folderName === 'Kalina Collection',
    'scan request carries the custom folder name', scanMsg && scanMsg.options);
  const sPrev = await snap();
  check(sPrev.scanVisible === true, 'scan preview panel appears before downloading', sPrev.scanVisible);
  check(sPrev.scanSummary.includes('2 posts') && sPrev.scanSummary.includes('3 files'), 'scan preview shows post and file totals', sPrev.scanSummary);
  check(sPrev.scanList.includes('Post One') && sPrev.scanList.includes('01.jpeg'), 'scan preview lists posts and planned files', sPrev.scanList.slice(0, 120));
  await ev(`document.getElementById('btnScanExport').click()`, sid);
  await sleep(350);
  const exportMsg = await ev(`globalThis.__exportMsg || null`, sid);
  const sExport = await snap();
  check(!!exportMsg && exportMsg.preview && exportMsg.preview.scanId === 'scan-test', 'export button exports the scanned manifest without downloading', !!exportMsg);
  check(sExport.scanHint.includes('pawchive-download-list-test.json'), 'export result is shown in the preview panel', sExport.scanHint);
  await ev(`document.getElementById('btnScanConfirm').click()`, sid);
  await sleep(400);
  const confirmMsg = await ev(`globalThis.__confirmScan || null`, sid);
  check(!!confirmMsg && confirmMsg.scanId === 'scan-test', 'confirm button starts the confirmed scan only', confirmMsg);
  const sAfterConfirm = await snap();
  check(sAfterConfirm.scanVisible === false, 'preview panel closes after confirmation', sAfterConfirm.scanVisible);
  await ev(`globalThis.__scanMsg = null`, sid);

  // Download-type validation: unchecking every type blocks scanning and shows the hint
  await ev(`(() => {
    for (const id of ['optDownloadImages', 'optDownloadVideos', 'optDownloadAttachments']) {
      const c = document.getElementById(id);
      c.checked = false;
      c.dispatchEvent(new Event('change'));
    }
  })()`, sid);
  await sleep(200);
  const sOff = await snap();
  check(sOff.typeHintHidden === '' || !sOff.typeHintHidden.includes('hidden'), 'hint appears when every download type is unchecked', sOff.typeHintHidden);
  check(sOff.sameFolderChecked === true, 'one-folder stays checked after unchecking download types', sOff.sameFolderChecked);
  await ev(`globalThis.__scanMsg = null`, sid);
  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(350);
  const blockedMsg = await ev(`globalThis.__scanMsg || null`, sid);
  const sBlocked = await snap();
  check(blockedMsg === null, 'scanning is blocked while every download type is unchecked', blockedMsg);
  check(sBlocked.crawlProgress.includes('Select at least one download type'), 'blocked scan explains that a download type is required', sBlocked.crawlProgress);

  // Check images only: one-folder is independent and the exact switch state is sent with the request
  await ev(`(() => { const c = document.getElementById('optDownloadImages'); c.checked = true; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  await ev(`globalThis.__scanMsg = null`, sid);
  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(500);
  const scanMsgKept = await ev(`globalThis.__scanMsg || null`, sid);
  check(!!scanMsgKept && scanMsgKept.options.sameFolder === true
    && scanMsgKept.options.downloadImages === true
    && scanMsgKept.options.downloadVideos === false
    && scanMsgKept.options.downloadAttachments === false,
    'scan request carries independent download-type switches (images only) and keeps one-folder', scanMsgKept && scanMsgKept.options);
  await ev(`globalThis.__scanMsg = null`, sid);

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
  await sleep(500);
  const scanMsg2 = await ev(`globalThis.__scanMsg || null`, sid);
  check(!!scanMsg2 && scanMsg2.options.folderTemplate === '{authorId}/{year}-{month}/{title}'
    && scanMsg2.options.fileTemplate === '{date}_{index}' && scanMsg2.options.naming === true,
    'scan request carries naming templates', scanMsg2 && scanMsg2.options);
  await ev(`globalThis.__scanMsg = null`, sid);
  await ev(`(() => { const f = document.getElementById('cFrom'); f.value = '2026-01-02'; f.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(250);
  const sDate = await snap();
  check(sDate.crawlPage && sDate.crawlPage.text === 'Download 1 post on this page', 'current-page button count follows the date filter', sDate.crawlPage);
  await ev(`document.getElementById('btnCrawlPage').click()`, sid);
  await sleep(500);
  const pageMsg = await ev(`globalThis.__scanMsg || null`, sid);
  check(!!pageMsg && pageMsg.scope === 'page' && pageMsg.dateFrom === '2026-01-02', 'current-page button scans only this page with the chosen date', pageMsg && { scope: pageMsg.scope, dateFrom: pageMsg.dateFrom });

  await ev(`globalThis.__fakeState = {
    items: [{ filename: 'Author/2026-01-01-Post One/1.jpeg', kind: 'image', status: 'failed' }],
    active: [], nextPending: [], diag: [], queued: 0, sent: 1, completed: 0, failed: 1,
    interrupted: 0, retried: 0, deduped: 0, running: false, paused: false, pauseReason: '',
    failedCount: 1, failedJobs: [{ filename: 'Author/2026-01-01-Post One/1.jpeg', error: 'NETWORK_FAILED', at: 1 }],
    doneCount: 0, downloadedPosts: 0
  }`, sid);
  await sleep(700);
  const sFail = await snap();
  check(sFail.dlFailedVisible === true, 'failure panel appears automatically when a retryable failure exists', sFail.dlFailedVisible);
  check(sFail.retryDisabled === false && /primary/.test(sFail.retryCls), 'Retry failed button is enabled and highlighted', { disabled: sFail.retryDisabled, cls: sFail.retryCls });
  check(sFail.dlFailedText.includes('NETWORK_FAILED'), 'failure panel shows the last download error', sFail.dlFailedText);
  await ev(`document.getElementById('btnRetryFailed').click()`, sid);
  await sleep(450);
  const retryMsg = await ev(`globalThis.__retryMsg || null`, sid);
  const sRetry = await snap();
  check(!!retryMsg && retryMsg.type === 'pawchiveRetryFailed', 'Retry failed button sends the retry request', retryMsg);
  check(sRetry.dlFailedVisible === false, 'failure panel clears once retry starts', sRetry.dlFailedVisible);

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
