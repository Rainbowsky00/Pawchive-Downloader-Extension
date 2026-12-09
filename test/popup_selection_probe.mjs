// 弹窗 UI 测试：列表页不再在弹窗里勾选，而是用一个入口按钮把勾选交给网页本身。
// 用假的 chrome.tabs 返回列表页扫描结果，验证提示文案、按钮状态，
// 以及点击后确实向内容脚本发送 { type: 'pawchiveSelectMode', on: true }。
// 用法：node test/popup_selection_probe.mjs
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
  throw new Error('CDP 未就绪');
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
    install(window, 'close', () => { globalThis.__closed = true; });   // 保留页面，便于断言
    install(chrome.tabs, 'sendMessage', async (id, msg) => {
      if (msg.type === 'pawchiveScan') return scan;
      if (msg.type === 'pawchiveSelectMode') { globalThis.__selMsg = msg; return { ok: true, mode: true, count: 0 }; }
      if (msg.type === 'pawchiveCrawl') { globalThis.__crawlMsg = msg; return { started: true }; }
      return null;
    });
  })();`;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: fake }, sid);
  await send('Page.navigate', { url: `chrome-extension://${extId}/popup/popup.en.html` }, sid);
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
    // 两个下载按钮必须在「筛选日期」之后（DOM 顺序）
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
  check(s1.kind === 'List page (author / search results)', '识别列表页', s1);
  check(s1.error === '', '没有“页面版本过旧”报错', s1.error);
  check(s1.hasList === false, '弹窗内不再渲染帖子列表', s1.hasList);
  check(s1.btn === 'Select posts to download on this page', '入口按钮文案正确', s1.btn);
  check(s1.status === '', '不再显示“勾选在网页上进行”提示', s1.status);
  check(s1.crawlAll === true, '存在「下载该作者的全部帖子」按钮', s1.crawlAll);
  check(s1.imagesOnly === true, '存在「只下载图片」勾选框', s1.imagesOnly);
  check(s1.btnAfterDate === true && s1.crawlAfterDate === true,
    '两个下载按钮在「筛选日期」下方（DOM 顺序在其后）', { page: s1.btnAfterDate, all: s1.crawlAfterDate });
  check(s1.actionsVisible === true, '列表页显示下载区', s1.actionsVisible);
  check(!s1.sameFolderHidden.includes('hidden'), '「同一文件夹」始终可见（不再需要先勾“只下载图片”）', s1.sameFolderHidden);
  check(s1.folderPlaceholder === 'Empty = local-Local Author', '文件夹名默认值=作者 ID（占位提示）', s1.folderPlaceholder);
  check(s1.dateInOptions === true, '日期筛选在通用功能区', s1.dateInOptions);
  check(/^v\d/.test(s1.verText) && s1.verInFooter === true, '版本号在弹窗右下角', s1.verText);
  check(s1.hasRoot === false, '根目录输入框已删除', s1.hasRoot);
  check(s1.hasSaveZone === false && s1.hasDirText === false, '保存位置 / 浏览器下载目录展示已删除', {
    savezone: s1.hasSaveZone, dirText: s1.hasDirText
  });
  check(!/Save location|Browser download folder|Downloads/i.test(s1.actionText), '帖子区不再出现“保存位置”文案', s1.actionText.trim().slice(0, 60));
  check(s1.namingRow === true && s1.namingHidden.includes('hidden'), '命名规则开关存在且默认收起', {
    row: s1.namingRow, box: s1.namingHidden
  });

  // 勾「只下载图片」/「同一文件夹」：开关独立，勾了同一文件夹才出现文件夹名输入框
  await ev(`(() => { const c = document.getElementById('optImagesOnly'); c.checked = true; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const s2 = await snap();
  check(!s2.sameFolderHidden.includes('hidden'), '「同一文件夹」保持可见', s2.sameFolderHidden);
  check(s2.folderRowHidden.includes('hidden'), '未勾“同一文件夹”时不显示文件夹名输入框', s2.folderRowHidden);

  await ev(`(() => { const c = document.getElementById('optSameFolder'); c.checked = true; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const s3 = await snap();
  check(!s3.folderRowHidden.includes('hidden'), '勾选“同一文件夹”后出现文件夹名输入框', s3.folderRowHidden);
  check(s3.pathPreview === 'local-Local Author/', '保存路径预览变为单层作者目录', s3.pathPreview);
  const savedOpts = await ev(`chrome.storage.local.get('options').then(o => o.options || {})`, sid);
  check(savedOpts.sameFolder === true && savedOpts.imagesOnly === true, '两个开关写入 storage', savedOpts);

  // 自定义名字后保存，并随批量请求下发
  await ev(`(() => { const i = document.getElementById('optFolderName'); i.value = 'Kalina 合集'; i.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const savedOpts2 = await ev(`chrome.storage.local.get('options').then(o => o.options || {})`, sid);
  check(savedOpts2.folderName === 'Kalina 合集', '自定义文件夹名写入 storage', savedOpts2.folderName);

  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(400);
  const crawlMsg = await ev(`globalThis.__crawlMsg || null`, sid);
  check(!!crawlMsg && crawlMsg.scope === 'all', '点击后请求下载该作者全部帖子', crawlMsg);
  check(!!crawlMsg && crawlMsg.options && crawlMsg.options.folderName === 'Kalina 合集',
    '批量请求里带上自定义文件夹名', crawlMsg && crawlMsg.options);

  // 只勾「同一文件夹」、不勾「只下载图片」：开关独立，仍随请求下发
  await ev(`(() => { const c = document.getElementById('optImagesOnly'); c.checked = false; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(200);
  const s4 = await snap();
  check(s4.sameFolderChecked === true, '取消“只下载图片”后“同一文件夹”仍保持勾选', s4.sameFolderChecked);
  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(400);
  const crawlMsgNoImg = await ev(`globalThis.__crawlMsg || null`, sid);
  check(!!crawlMsgNoImg && crawlMsgNoImg.options.sameFolder === true && crawlMsgNoImg.options.imagesOnly === false,
    '不勾“只下载图片”时“同一文件夹”照样下发（不再被静默关掉）', crawlMsgNoImg && crawlMsgNoImg.options);

  // 自定义命名规则：开关 → 展开模板输入 + 占位符点选 + 实时预览；与「同一文件夹」互斥
  await ev(`(() => { const c = document.getElementById('optNaming'); c.checked = true; c.dispatchEvent(new Event('change')); })()`, sid);
  await sleep(250);
  const s5 = await snap();
  check(!s5.namingHidden.includes('hidden'), '勾选后展开命名规则输入区', s5.namingHidden);
  check(s5.chipsFolder === 8 && s5.chipsFile === 10, '占位符可点选（文件夹 8 个 / 文件名 10 个）', {
    folder: s5.chipsFolder, file: s5.chipsFile
  });
  check(s5.sameFolderChecked === false && s5.sameFolderDisabled === true,
    '启用命名规则后「同一文件夹」自动取消并置灰（两套目录规则互斥）', {
      checked: s5.sameFolderChecked, disabled: s5.sameFolderDisabled
    });
  check(s5.tplPreview.includes('local-Local Author') && s5.tplPreview.includes('.jpeg'),
    '默认模板示例已渲染（含作者 ID 和扩展名）', s5.tplPreview);

  await ev(`(() => {
    const f = document.getElementById('tplFolder');
    f.value = '{authorId}/{year}年{month}月/{title}';
    f.dispatchEvent(new Event('input'));
    f.dispatchEvent(new Event('change'));
    const g = document.getElementById('tplFile');
    g.value = '{date}_{index}';
    g.dispatchEvent(new Event('input'));
    g.dispatchEvent(new Event('change'));
  })()`, sid);
  await sleep(250);
  const s6 = await snap();
  check(s6.tplPreview.includes('local-Local Author/2026年01月/Post title/2026-01-01_01.jpeg'),
    '示例按模板展开（文件夹 + 文件名）', s6.tplPreview);
  check(s6.pathPreview.startsWith('local-Local Author/2026年01月/Post title'),
    '“保存路径”提示跟着模板走', s6.pathPreview);
  const namingOpts = await ev(`chrome.storage.local.get('options').then(o => o.options || {})`, sid);
  check(namingOpts.naming === true && namingOpts.folderTemplate === '{authorId}/{year}年{month}月/{title}'
    && namingOpts.fileTemplate === '{date}_{index}', '模板写入 storage', namingOpts);

  await ev(`document.getElementById('btnCrawlAll').click()`, sid);
  await sleep(400);
  const crawlMsg2 = await ev(`globalThis.__crawlMsg || null`, sid);
  check(!!crawlMsg2 && crawlMsg2.options.folderTemplate === '{authorId}/{year}年{month}月/{title}'
    && crawlMsg2.options.fileTemplate === '{date}_{index}' && crawlMsg2.options.naming === true,
    '批量请求里带上命名模板', crawlMsg2 && crawlMsg2.options);

  await ev(`document.getElementById('btnPageSelect').click()`, sid);
  await sleep(400);
  const sent = await ev(`globalThis.__selMsg || null`, sid);
  const closed = await ev(`globalThis.__closed === true`, sid);
  check(!!sent && sent.type === 'pawchiveSelectMode' && sent.on === true, '点击后向内容脚本开启页内勾选', sent);
  check(closed === true, '开启勾选后弹窗自动关闭', closed);

  try { await send('Browser.close'); } catch { /* ignore */ }
  await sleep(400);
  try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); } catch { /* ignore */ }
  process.exit(fail ? 2 : 0);
})().catch((e) => { console.error('FAIL', e.message); try { child.kill(); } catch { /* ignore */ } process.exit(1); });
