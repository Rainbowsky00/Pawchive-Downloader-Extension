// Popup recovery test: when the active pawchive tab has no live content script
// (for example right after an extension update/reload), the popup must inject it
// on demand and retry instead of showing the "only works on pawchive.pw" error.
// Also verifies that a genuine non-pawchive page still shows the site error.
// Usage: node test/popup_recovery_probe.mjs
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXT = process.env.PW_EXT || decodeURI(new URL('..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.join(os.tmpdir(), 'pw-puprec-' + Date.now());
const PROFILE = path.join(ROOT, 'profile');
const PORT = 9394;
fs.mkdirSync(path.join(PROFILE, 'Default'), { recursive: true });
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result && r.result.value;
};

function fakeScript(mode) {
  return `(() => {
    const mode = ${JSON.stringify(mode)};
    const calls = { messages: 0, scripts: 0 };
    window.__calls = calls;
    const scan = { kind: 'post', payload: {
      pageUrl: 'https://pawchive.pw/patreon/user/1/post/2', service: 'patreon', userId: '1', postId: '2',
      author: 'Recovery Author', title: 'Recovery Post', date: '2026-01-01',
      images: [], videos: [], media: [], attach: [],
      links: { drive: [], video: [], attach: [] }
    } };
    const install = (obj, key, fn) => { try { obj[key] = fn; } catch (e) { try { Object.defineProperty(obj, key, { value: fn, configurable: true }); } catch (e2) {} } };
    install(chrome.tabs, 'query', async () => [{ id: 1, url: 'https://pawchive.pw/patreon/user/1/post/2' }]);
    install(chrome.tabs, 'sendMessage', async (id, msg) => {
      if (!msg || msg.type !== 'pawchiveScan') return { ok: true };
      calls.messages++;
      if (mode === 'recover' && calls.messages === 1) throw new Error('Could not establish connection. Receiving end does not exist.');
      if (mode === 'fail') throw new Error('Could not establish connection. Receiving end does not exist.');
      return scan;
    });
    install(chrome.scripting, 'executeScript', async () => {
      calls.scripts++;
      if (mode === 'fail') throw new Error('Cannot access contents of url. Extension manifest must request permission.');
      return [];
    });
    install(chrome.scripting, 'insertCSS', async () => []);
    install(chrome.runtime, 'sendMessage', async () => null);
  })();`;
}

async function runCase(extId, mode) {
  const t = await send('Target.createTarget', { url: 'about:blank' });
  const sid = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
  await send('Page.enable', {}, sid);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: fakeScript(mode) }, sid);
  await send('Page.navigate', { url: `chrome-extension://${extId}/popup/popup.html` }, sid);
  await sleep(2500);
  const out = await ev(`(() => {
    const err = document.getElementById('errorBox');
    return {
      pageKind: (document.getElementById('pageKind') || {}).textContent || '',
      postAuthor: (document.getElementById('pAuthor') || {}).textContent || '',
      postTitle: (document.getElementById('pTitle') || {}).textContent || '',
      errorHidden: err ? err.classList.contains('hidden') : true,
      errorText: err ? err.textContent : '',
      calls: window.__calls || null
    };
  })()`, sid);
  await send('Target.closeTarget', { targetId: t.targetId });
  return out;
}

let failed = 0;
function ok(cond, label, detail) {
  if (cond) console.log('ok   ' + label);
  else { failed++; console.log('FAIL ' + label + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}

(async () => {
  await connect();
  const load = await send('Extensions.loadUnpacked', { path: EXT });
  const extId = load && (load.id || (load.result && load.result.id));

  const recover = await runCase(extId, 'recover');
  ok(!!recover.calls && recover.calls.messages === 2, 'retries scan after injecting missing content script', recover);
  ok(!!recover.calls && recover.calls.scripts === 1, 'injects content script exactly once', recover);
  ok(recover.errorHidden, 'hides error box after recovery', recover);
  ok(recover.postTitle === 'Recovery Post' && recover.postAuthor === 'Recovery Author', 'renders post details after recovery', recover);

  const normal = await runCase(extId, 'normal');
  ok(!!normal.calls && normal.calls.messages === 1 && normal.calls.scripts === 0, 'does not inject when content script already responds', normal);
  ok(normal.errorHidden && normal.postTitle === 'Recovery Post', 'normal scan renders without error', normal);

  const blocked = await runCase(extId, 'fail');
  ok(!!blocked.calls && blocked.calls.messages === 1 && blocked.calls.scripts === 1, 'tries injection once before reporting site error', blocked);
  ok(!blocked.errorHidden && /pawchive\.pw/i.test(blocked.errorText), 'shows site error when the tab cannot be scripted', blocked);

  console.log(failed ? `${failed} check(s) failed` : 'all popup recovery checks passed');
  try { await send('Browser.close'); } catch { /* ignore */ }
  await sleep(300);
  try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); } catch { /* ignore */ }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('ERR', e);
  try { child.kill(); } catch { /* ignore */ }
  process.exit(1);
});
