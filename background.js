// Load shared language helper (service worker only; skipped in test environments).
if (typeof importScripts === 'function') {
  try { importScripts('lang.js'); } catch (e) { /* ignore */ }
}
if (!globalThis.PawLang) {
  let __lang = 'en';
  try { __lang = (typeof navigator !== 'undefined' && navigator.language) || __lang; } catch (e) { /* ignore */ }
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n && chrome.i18n.getUILanguage) {
      __lang = navigator && navigator.language ? __lang : chrome.i18n.getUILanguage();
    }
  } catch (e) { /* ignore */ }
  const __lc = String(__lang || 'en').toLowerCase().replace(/_/g, '-');
  globalThis.PawLang = {
    lang: __lang,
    isZh: /^zh-(cn|hans|sg|my)(-|$)/.test(__lc),
    pick(zh, en) { return this.isZh ? zh : en; }
  };
}

// Localized string helper: Simplified Chinese -> zh, everything else -> en.
const T = (zh, en) => ((globalThis.PawLang && PawLang.isZh) ? zh : en);

/**
  * Pawchive Downloader - background service worker (v1.9)
 *
  * Design goals: work across all Chromium browsers (Chrome / Edge).
  *  - No File System Access writer, no ArrayBuffer over ports, no data: URL as the primary path
  *  - Primary path = chrome.downloads.download direct link (native browser streaming;
  *    filenames and folder layout behave the same in every browser)
  *  - When the site rejects a direct link (rate limit / 0 bytes), fall back to fetch bytes -> data: URL save
  *  - Archive layout: root / author / YYYY-MM-DD-title / numbered files; drive and video links go to links.txt
 *
  * Reliability:
  *  - Queue concurrency 2, dispatching jobs immediately (no artificial cooldown or dispatch interval)
  *  - Queue persistence: unfinished tasks resume after SW restart / browser reopen
  *  - uid dedupe for completed files: re-crawling the same author skips finished files
  *  - 15s heartbeat keeps the MV3 SW alive so the queue is not dropped on idle timeout
  *  - Transient errors retry immediately (no cooldown, no automatic pause)
 */

/* ---------------- DNR: fix data-plane request headers (avoid hotlink blocks / rate limits) ---------------- */

const DNR_RULE_ID = 1;

function setupDnr() {
  try {
    chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [DNR_RULE_ID],
      addRules: [{
        id: DNR_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            // The site wants download tools to use an identifiable UA; pretending to be a browser gets banned
            { header: 'User-Agent', operation: 'set', value: 'PawchiveDownloader/1.5 (browser extension)' },
            // Chrome/Edge add Sec-CH-UA*/Sec-Fetch-* client hints that conflict with the tool UA and trigger 429s; strip them
            { header: 'Sec-CH-UA', operation: 'remove' },
            { header: 'Sec-CH-UA-Mobile', operation: 'remove' },
            { header: 'Sec-CH-UA-Platform', operation: 'remove' },
            { header: 'Sec-Fetch-Site', operation: 'remove' },
            { header: 'Sec-Fetch-Mode', operation: 'remove' },
            { header: 'Sec-Fetch-Dest', operation: 'remove' },
            { header: 'Sec-Fetch-User', operation: 'remove' },
            { header: 'Accept', operation: 'set', value: '*/*' },
            { header: 'Referer', operation: 'set', value: 'https://pawchive.pw/' }
          ]
        },
        condition: {
          // Covers the data plane: n*/data permanent files and t*/f signed files; main_frame is required (downloads are main-frame requests)
          regexFilter: '^https://[a-z0-9]+\\.pawchive\\.pw/(data|f)/',
          resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'image', 'media', 'other']
        }
      }]
    });
  } catch (e) { /* ignore */ }
}

setupDnr();

// Re-inject the content script into tabs that were already open when the extension was
// installed, updated, or reloaded. Existing tabs keep an orphaned content script until
// they are refreshed, which makes popup messages fail with a misleading site error.
const CONTENT_SCRIPT_FILES = ['lang.js', 'content/content.js'];
const CONTENT_CSS_FILES = ['content/selection.css'];

async function injectContentIntoOpenTabs() {
  if (!chrome.scripting || !chrome.tabs || !chrome.tabs.query) return;
  try {
    const tabs = await chrome.tabs.query({
      url: ['https://pawchive.pw/*', 'https://*.pawchive.pw/*', 'http://pawchive.pw/*', 'http://*.pawchive.pw/*']
    });
    for (const tab of tabs || []) {
      if (!tab || typeof tab.id !== 'number') continue;
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_SCRIPT_FILES });
        if (chrome.scripting.insertCSS) {
          try { await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: CONTENT_CSS_FILES }); } catch (e) { /* ignore */ }
        }
      } catch (e) { /* tab may be discarded, mid-navigation, or restricted */ }
    }
  } catch (e) { /* ignore */ }
}

chrome.runtime.onInstalled.addListener(() => { setupDnr(); injectContentIntoOpenTabs(); });
chrome.runtime.onStartup.addListener(setupDnr);

/* ---------------- Filename fallback: onDeterminingFilename ----------------
  * Chromium (Chrome / Edge) has a long-standing behavior: if any extension registers
  * chrome.downloads.onDeterminingFilename, the filename passed to downloads.download()
  * is ignored and replaced by a name derived from URL / Content-Disposition (subfolders are lost too).
  * Common download-manager extensions (IDM, Bulk Image Downloader, etc.) register that listener,
  * which is why rename rules fail in Edge and files pile up in the download root.
 *
  * Fix: this extension also registers the listener and only re-suggests target paths for its own downloads;
  * other extensions keep the default via suggest().
  * When several extensions suggest names, Chromium uses the suggestion of the last installed extension.
 */
const pendingFilenameByUrl = new Map();   // url -> [target relative path, ...] (FIFO by dispatch order)

function rememberFilename(url, filename) {
  if (!url || !filename) return;
  const arr = pendingFilenameByUrl.get(url);
  if (arr) arr.push(filename);
  else pendingFilenameByUrl.set(url, [filename]);
}

function forgetFilename(url, filename) {
  const arr = pendingFilenameByUrl.get(url);
  if (!arr) return;
  const i = arr.indexOf(filename);
  if (i >= 0) arr.splice(i, 1);
  if (!arr.length) pendingFilenameByUrl.delete(url);
}

function consumeFilename(url) {
  const arr = pendingFilenameByUrl.get(url);
  if (!arr || !arr.length) return '';
  const f = arr.shift();
  if (!arr.length) pendingFilenameByUrl.delete(url);
  return f;
}

// After a download completes, verify the real path: if another extension overrode the naming suggestion, log it in diagnostics
function noteNameCheck(actualPath, expected) {
  if (!actualPath || !expected) return;
  const norm = String(actualPath).replace(/\\/g, '/');
  const want = String(expected).replace(/\\/g, '/');
  if (!norm.endsWith('/' + want)) {
    state.namingConflict = true;
    pushDiag({ type: 'naming', filename: want, actual: norm });
  }
}

// Chromium rule: when multiple extensions suggest names, the last installed one wins.
// This extension names downloads correctly when installed after common download managers;
// the popup / monitor window warns "filenames overridden by another extension" otherwise.
try {
  if (chrome.downloads && chrome.downloads.onDeterminingFilename) {
    chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
      const want = consumeFilename(item && item.url);
      if (want) suggest({ filename: want, conflictAction: 'overwrite' });
      else suggest();   // Downloads not started by this extension: accept default naming
    });
  }
} catch (e) { /* ignore if the browser does not support this event */ }

/* ---------------- Naming helpers ---------------- */

// Strip all emoji (including ZWJ sequences, variation selectors, skin tones, keycaps)
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu;

function stripEmoji(s) {
  return (s || '').replace(EMOJI_RE, '').replace(/[\u200B-\u200F\u202A-\u202E]/g, '');
}

function sanitizeText(s, maxLen) {
  let out = stripEmoji(String(s || ''));
  out = out.replace(/[\\/:*?"<>|]/g, ' ');      // Replace Windows-invalid characters with spaces
  out = out.replace(/[\u0000-\u001F\u007F]/g, '');
  out = out.replace(/\s+/g, ' ').trim();
  out = out.replace(/[.\s]+$/, '');
  if (maxLen && out.length > maxLen) out = out.slice(0, maxLen).replace(/[.\s]+$/, '');
  return out;
}

function sanitizePathSegment(s) {
  return String(s || '')
    .split(/[\\/]+/)
    .map((p) => sanitizeText(p, 120))
    .filter((p) => p && p !== '.' && p !== '..');
}

function joinPath(parts) {
  return parts.flatMap((p) => sanitizePathSegment(p)).join('/');
}

// Padding rule: width = number of digits in the total (<=9 -> 1..9; 10-99 -> 01..; 100-999 -> 001..)
function padIndex(i, total) {
  return String(i).padStart(String(total).length, '0');
}

/* ---------------- Custom naming templates (folder / filename) ----------------
  * Only two placeholder groups are exposed: folder structure and filename. Download root and absolute paths are not configurable;
  * every expanded segment goes through sanitizeText and rejects . / .. so it can never escape the browser download directory.
 */
const TPL_TOKEN_RE = /\{(authorId|author|date|year|month|day|title|postId|index|name|ext)\}/g;
// Post-distinguishing placeholders: without them, different posts end up in the same directory
const TPL_POST_RE = /\{(title|date|postId|name)\}/;

function namingContext(payload, extra) {
  const rawDate = String((payload && payload.date) || '').trim();
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(rawDate);
  const two = (v) => String(v).padStart(2, '0');
  return Object.assign({
    author: sanitizeText((payload && payload.author) || '', 80),
    authorId: '',
    date: m ? `${m[1]}-${two(m[2])}-${two(m[3])}` : '',
    year: m ? m[1] : '',
    month: m ? two(m[2]) : '',
    day: m ? two(m[3]) : '',
    title: sanitizeText((payload && payload.title) || '', 80),
    postId: String((payload && payload.postId) || ''),
    index: '',
    name: '',
    ext: ''
  }, extra || {});
}

function expandTemplate(tpl, ctx) {
  return String(tpl || '').replace(TPL_TOKEN_RE, (all, k) => {
    const v = ctx[k];
    return v === undefined || v === null || v === '' ? '' : String(v);
  });
}

// Clean up leftovers when placeholders expand to empty: repeated separators and leading/trailing - _ . spaces
function tidyName(s) {
  return String(s || '')
    .replace(/-{2,}/g, '-')
    .replace(/_{2,}/g, '_')
    .replace(/^[\s._-]+|[\s._-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandFolderTemplate(tpl, ctx) {
  return String(tpl || '')
    .split('/')
    .map((seg) => tidyName(sanitizeText(expandTemplate(seg, ctx), 120)))
    .filter(Boolean)
    .join('/');
}

function urlBasename(u) {
  try {
    const url = new URL(u);
    const f = url.searchParams.get('f');
    if (f) return f;
    const seg = url.pathname.split('/').filter(Boolean);
    return seg.length ? decodeURIComponent(seg[seg.length - 1]) : '';
  } catch (e) { return ''; }
}

function urlExt(u, fallback) {
  const base = urlBasename(u) || '';
  const m = /\.([a-z0-9]{1,5})$/i.exec(base);
  return m ? m[1].toLowerCase() : (fallback || '');
}

function sanitizeFilename(name, fallbackBase, fallbackExt) {
  let n = sanitizeText(String(name || ''), 150);
  if (!n) n = `${fallbackBase}.${fallbackExt}`;
  return n;
}

/* ---------------- Persistence and dedupe ---------------- */

const QUEUE_KEY = 'pawchiveDlQueue';
const DONE_KEY = 'pawchiveDlDone';
const FOLDER_KEY = 'pawchiveFolderOwner';   // folderPath -> postId, prevents different posts from sharing a folder
const OPTS_KEY = 'pawchiveLastOptions';     // Last used options (fallback)
const PAUSE_KEY = 'pawchivePaused';         // Pause state: stays paused after SW restart, never auto-resumes
const FAILED_KEY = 'pawchiveFailedJobs';    // Failed jobs: survive SW restart so Retry failed always works
const POST_DONE_KEY = 'pawchiveDonePosts';  // authorKey -> { [postUrl]: { postId, date, at, full, types } }
const POST_DONE_MAX_PER_AUTHOR = 2000;
const POST_DONE_MAX_AUTHORS = 200;

const doneSet = new Set();
const pendingSet = new Set();               // Queued + in-flight uids (prevents duplicate enqueue)
const queue = [];
let folderOwner = {};
let lastOptions = { rename: true, root: '', scope: 'all', limit: 0, dateFrom: '', dateTo: '', downloadImages: true, downloadVideos: true, downloadAttachments: true, sameFolder: false, folderName: '' };

let persistTimer = null;
let doneDirty = [];
let doneTimer = null;
let folderTimer = null;
let donePosts = {};
let postDoneTimer = null;
const postMetaByKey = new Map();   // postKey -> { authorKey, url, postId, date, full, types }

function normalizePostUrl(u) {
  try {
    const x = new URL(u);
    x.search = '';
    x.hash = '';
    return x.href;
  } catch (e) { return String(u || ''); }
}

// Persist the per-author downloaded-post records (debounced).
function schedulePostDonePersist() {
  if (postDoneTimer) return;
  postDoneTimer = setTimeout(() => {
    postDoneTimer = null;
    chrome.storage.local.set({ [POST_DONE_KEY]: donePosts }).catch(() => {});
  }, 800);
}

// Author key used by downloaded-post records. Must match makeAuthorId() in content.js:
// service-author-name with whitespace turned into hyphens.
function authorRecordKey(payload, opts) {
  const raw = (opts && opts.authorId) ||
    ((payload && payload.service ? payload.service + '-' : '') + ((payload && payload.author) || 'unknown-author'));
  const clean = String(raw || '')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return clean || 'unknown-author';
}

// Mark a post as fully downloaded for its author so later incremental runs can skip it.
function markPostDownloadedByMeta(meta) {
  if (!meta || !meta.authorKey || !meta.url) return;
  const rec = donePosts[meta.authorKey] || (donePosts[meta.authorKey] = {});
  rec[meta.url] = {
    postId: meta.postId || '',
    date: meta.date || '',
    at: Date.now(),
    full: !!meta.full,
    types: meta.types ? {
      images: !!meta.types.images,
      videos: !!meta.types.videos,
      attachments: !!meta.types.attachments
    } : undefined
  };
  const keys = Object.keys(rec);
  if (keys.length > POST_DONE_MAX_PER_AUTHOR) {
    keys.sort((a, b) => ((rec[a] && rec[a].at) || 0) - ((rec[b] && rec[b].at) || 0));
    for (const k of keys.slice(0, keys.length - POST_DONE_MAX_PER_AUTHOR)) delete rec[k];
  }
  const authors = Object.keys(donePosts);
  if (authors.length > POST_DONE_MAX_AUTHORS) {
    const lastAt = (name) => {
      let m = 0;
      for (const v of Object.values(donePosts[name] || {})) m = Math.max(m, (v && v.at) || 0);
      return m;
    };
    authors.sort((a, b) => lastAt(a) - lastAt(b));
    for (const k of authors.slice(0, authors.length - POST_DONE_MAX_AUTHORS)) delete donePosts[k];
  }
  schedulePostDonePersist();
}

function jobUid(job) {
  // txt dataUrl contains the export time, so use the target path as uid to dedupe across runs
  if (job.kind === 'txt') return 'T' + job.filename;
  return 'U' + (job.url || '') + '>' + job.filename;
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    chrome.storage.local.set({ [QUEUE_KEY]: queue.map((j) => ({ ...j })) }).catch(() => {});
  }, 400);
}

// Flush immediately (pause/stop are moments when the user walks away; do not wait for debounce)
function flushPersist() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  return chrome.storage.local.set({ [QUEUE_KEY]: queue.map((j) => ({ ...j })) }).catch(() => {});
}

function markDone(uid) {
  doneSet.add(uid);
  doneDirty.push(uid);
  if (doneTimer) return;
  doneTimer = setTimeout(() => {
    doneTimer = null;
    const batch = doneDirty;
    doneDirty = [];
    chrome.storage.local.get(DONE_KEY).then(({ [DONE_KEY]: prev = [] }) =>
      chrome.storage.local.set({ [DONE_KEY]: prev.concat(batch).slice(-5000) })
    ).catch(() => {});
  }, 1000);
}

function scheduleFolderPersist() {
  if (folderTimer) return;
  folderTimer = setTimeout(() => {
    folderTimer = null;
    chrome.storage.local.set({ [FOLDER_KEY]: folderOwner }).catch(() => {});
  }, 800);
}

function refreshNextPending() {
  state.nextPending = queue.slice(0, 15).map((j) => j.filename);
}

/* ---------------- State ---------------- */

const state = {
  running: false,
  paused: false,
  stopped: false,       // Stop latch: while true no job is dispatched
  pauseReason: '',
  queued: 0,
  sent: 0,
  failed: 0,
  completed: 0,
  interrupted: 0,
  retried: 0,
  deduped: 0,
  namingConflict: false, // Another extension overrode this extension's filename suggestion
  lastError: '',
  items: [],           // Recent jobs {filename, kind, status}
  active: [],          // In-flight jobs [{filename, received, total}]
  nextPending: [],     // Upcoming filenames (first 15)
  diag: []             // Diagnostics (actual result of each job)
};

const failedJobs = [];

function persistFailedJobs() {
  const payload = failedJobs.map((f) => ({ job: { ...(f.job || {}) }, filename: f.filename, error: f.error, at: f.at }));
  chrome.storage.local.set({ [FAILED_KEY]: payload }).catch(() => {});
}

const DIAG_MAX = 40;
function pushDiag(entry) {
  entry.t = new Date().toLocaleTimeString();
  state.diag.push(entry);
  if (state.diag.length > DIAG_MAX) state.diag.shift();
}
const activeCancels = new Map();   // key -> cancel function (interrupts in-flight downloads on pause/stop)
let cancelSeq = 0;

function registerActiveCancel(key, fn) { activeCancels.set(key, fn); }
function unregisterActiveCancel(key) { activeCancels.delete(key); }
function cancelActiveDownloads() {
  for (const fn of activeCancels.values()) {
    try { fn(); } catch (e) { /* ignore */ }
  }
  activeCancels.clear();
}

// Tab running the crawl (stop actions cancel the crawl too)
let crawlTabId = null;
// Stop latch: records stopped crawl sessions; any late post from the same session is rejected
const blockedSessions = new Set();
let lastSession = '';
function blockSession(s) {
  if (!s) return;
  blockedSessions.add(s);
  while (blockedSessions.size > 8) {
    blockedSessions.delete(blockedSessions.values().next().value);
  }
}
function setStopLatch() {
  state.stopped = true;
  blockSession(lastSession);
}
function clearStopLatch() {
  state.stopped = false;   // Blocked old sessions stay in blockedSessions, so late posts are still rejected
}
function cancelCrawl() {
  if (crawlTabId !== null) {
    try { chrome.tabs.sendMessage(crawlTabId, { type: 'pawchiveCrawlCancel' }).catch?.(() => {}); } catch (e) { /* ignore */ }
  }
}

/* ---------------- SW startup: restore queue / done marks / options ---------------- */

// The custom save directory from old versions (v1.4.x) was removed; clean up the leftover key
chrome.storage.local.remove(['customDirName']).catch(() => {});

// Temporary site links look like ...&e=<unix seconds>&s=<signature>; expired links cannot be retried, drop them on restore
function isExpiredJob(job) {
  try {
    const u = new URL(job.url);
    const e = u.searchParams.get('e');
    if (!e || !/^\d+$/.test(e)) return false;
    return Number(e) * 1000 < Date.now() - 60e3;
  } catch (e) { return false; }
}

chrome.storage.local.get([QUEUE_KEY, DONE_KEY, FOLDER_KEY, OPTS_KEY, PAUSE_KEY, POST_DONE_KEY, FAILED_KEY]).then((vals) => {
  const saved = vals[QUEUE_KEY] || [];
  (vals[DONE_KEY] || []).forEach((u) => doneSet.add(u));
  if (vals[POST_DONE_KEY] && typeof vals[POST_DONE_KEY] === 'object') donePosts = vals[POST_DONE_KEY];
  if (vals[FOLDER_KEY] && typeof vals[FOLDER_KEY] === 'object') folderOwner = vals[FOLDER_KEY];
  if (vals[OPTS_KEY] && typeof vals[OPTS_KEY] === 'object') lastOptions = vals[OPTS_KEY];
  if (Array.isArray(vals[FAILED_KEY])) {
    for (const f of vals[FAILED_KEY].slice(-100)) {
      if (!f || !f.job || !f.filename) continue;
      failedJobs.push({ job: f.job, filename: f.filename, error: f.error || '', at: f.at || Date.now() });
    }
    if (failedJobs.length) state.failed = failedJobs.length;
  }
  // Pause state persists with the queue: after the SW is recycled it stays paused instead of resuming
  if (vals[PAUSE_KEY] && vals[PAUSE_KEY].paused) {
    state.paused = true;
    state.pauseReason = vals[PAUSE_KEY].reason || T('手动暂停', 'manual pause');
    pushDiag({ type: 'paused', detail: T('Service Worker 重启：保持暂停状态，等待手动继续', 'Service worker restarted: stay paused until resumed') });
  }
  if (Array.isArray(saved) && saved.length) {
    let resumed = 0;
    let expired = 0;
    for (const j of saved) {
      if (!j || !j.filename) continue;
      if (doneSet.has(jobUid(j))) continue;
      if (!j.dataUrl && isExpiredJob(j)) { expired++; continue; }
      if (j.postKey && j.postMeta && !postMetaByKey.has(j.postKey)) postMetaByKey.set(j.postKey, j.postMeta);
      queue.push(j);
      resumed++;
    }
    // Rebuild per-post stats from postKey so content scripts can keep waiting across SW restarts
    const restoredByPost = new Map();
    for (const j of queue) {
      if (!j.postKey) continue;
      restoredByPost.set(j.postKey, (restoredByPost.get(j.postKey) || 0) + 1);
    }
    for (const [key, total] of restoredByPost) {
      if (!postStats.has(key)) postStats.set(key, { total, pending: total, done: 0, failed: 0, ok: 0, at: Date.now() });
    }
    chrome.storage.local.set({ [QUEUE_KEY]: [] }).catch(() => {});
    // Sync UI counters after restore (otherwise popup/mini shows queued 0 while the queue still has tasks)
    state.queued = queue.length;
    refreshNextPending();
    if (expired) {
      pushDiag({ type: 'skipped', detail: T(`${expired} 个旧任务的下载链接已过期，已丢弃；请重新爬取该帖子`, `${expired} old tasks had expired download links and were dropped; re-crawl the post`) });
      state.lastError = T(`${expired} 个旧任务的链接已过期，请重新爬取`, `${expired} old tasks had expired links; re-crawl the post`);
    }
    if (resumed && !state.paused) pump();   // Paused queues restore only; wait for the user to click Resume
  }
}).catch(() => {});

/* ---------------- Queue and downloads ---------------- */

const CONCURRENCY = 2;
const JOB_TIMEOUT_MS = { image: 3 * 60e3, txt: 60e3, video: 20 * 60e3, file: 20 * 60e3 };
const MAX_ATTEMPTS = 5;

let pumping = false;
let heartbeat = null;
let controlGen = 0;   // Control generation: incremented on pause/stop/reset so in-flight jobs notice control changes

function enqueueJob(job) {
  if (state.stopped) return false;   // Stopped: do not enqueue any job
  const uid = jobUid(job);
  if (doneSet.has(uid) || pendingSet.has(uid)) { state.deduped++; return false; }
  pendingSet.add(uid);
  queue.push(job);
  state.queued++;
  refreshNextPending();
  schedulePersist();
  return true;
}

/* ---------------- Per-post progress (lets content script wait for a post to finish) ---------------- */
const postStats = new Map();   // postKey -> {total, pending, done, failed, ok, at}
let postSeq = 0;

function trackPost(postKey, total, meta) {
  if (!postKey || !total) return;
  if (meta) postMetaByKey.set(postKey, meta);
  postStats.set(postKey, { total, pending: total, done: 0, failed: 0, ok: 0, at: Date.now() });
}

// Decrement the pending count of the post when a job settles (complete / failed / discarded).
// success=true only for real completed downloads; when every job succeeded the post is recorded
// as downloaded for this author (used by the incremental skip option).
function settlePost(job, ok, success) {
  if (!job || !job.postKey) return;
  const s = postStats.get(job.postKey);
  if (!s || s.pending <= 0) return;
  s.pending--;
  s.done++;
  if (!ok) s.failed++;
  if (success) s.ok++;
  if (s.pending <= 0 && s.failed === 0 && s.ok === s.total) {
    const meta = postMetaByKey.get(job.postKey);
    if (meta) markPostDownloadedByMeta(meta);
    postMetaByKey.delete(job.postKey);
  }
}

function getPostStatus(postKey) {
  const s = postStats.get(postKey);
  if (!s) return { unknown: true, total: 0, pending: 0, done: 0, failed: 0 };
  return { total: s.total, pending: s.pending, done: s.done, failed: s.failed };
}

// Prune stats that drained more than 30 minutes ago to avoid unbounded growth
function prunePostStats() {
  const cutoff = Date.now() - 30 * 60e3;
  for (const [k, s] of postStats) {
    if (s.pending <= 0 && s.at < cutoff) { postStats.delete(k); postMetaByKey.delete(k); }
  }
}

function ensureHeartbeat() {
  if (heartbeat) return;
  heartbeat = setInterval(() => {
    if (!queue.length && !pumping) {
      clearInterval(heartbeat);
      heartbeat = null;
      return;
    }
    try { chrome.runtime.getPlatformInfo(() => {}); } catch (e) { /* ignore */ }
  }, 15000);
}

async function pump() {
  if (pumping) return;
  pumping = true;
  state.running = true;
  ensureHeartbeat();
  const inflight = new Set();
  while (queue.length || inflight.size) {
    if (state.paused || state.stopped) break;
    while (queue.length && inflight.size < CONCURRENCY) {
      if (state.paused || state.stopped) break;
      if (!queue.length || state.paused || state.stopped) break;
      const job = queue.shift();
      state.queued = queue.length;
      refreshNextPending();
      schedulePersist();
      const p = downloadJob(job).finally(() => inflight.delete(p));
      inflight.add(p);
    }
    if (inflight.size) await Promise.race(inflight);
  }
  state.running = false;
  pumping = false;
}

// Direct-link download: primary path. Caller checks the authoritative byte count afterwards (0 bytes -> fallback)
function attemptDownload(job) {
  return new Promise((resolve) => {
    const item = { filename: job.filename, kind: job.kind, status: 'sending', id: null };
    pushItem(item);
    let settled = false;
    let onChange = null;
    let cap = null;
    const finish = (outcome, error) => {
      if (settled) return;
      settled = true;
      if (onChange) chrome.downloads.onChanged.removeListener(onChange);
      if (cap) clearTimeout(cap);
      // Timeout = stop tracking the job (counted as complete); release the handle so a finished job is not cancelled later
      if (item.id !== null) unregisterActiveCancel('dl' + item.id);
      resolve({ outcome, error, id: item.id });
    };
    cap = setTimeout(() => finish('timeout'), JOB_TIMEOUT_MS[job.kind] || 3 * 60e3);
    rememberFilename(job.url, job.filename);   // Fallback for onDeterminingFilename
    try {
      chrome.downloads.download({
        url: job.url,
        filename: job.filename,
        conflictAction: 'overwrite',   // Folders are isolated per post, so overwrite is safe
        saveAs: false
      }, (id) => {
        if (chrome.runtime.lastError || id === undefined) {
          forgetFilename(job.url, job.filename);
          item.status = 'failed';
          state.lastError = (chrome.runtime.lastError && chrome.runtime.lastError.message) || T('download() 返回空', 'download() returned no id');
          finish('accept-failed', state.lastError);
          return;
        }
        item.id = id;
        if (state.paused || state.stopped) {
          // Pause/stop was clicked before the callback returned: cancel right away so the file never lands
          try { chrome.downloads.cancel(id); } catch (e) { /* ignore */ }
          try { chrome.downloads.erase({ id }); } catch (e) { /* ignore */ }
          item.status = 'interrupted';
          finish('interrupted', state.stopped ? 'stopped' : 'paused');
          return;
        }
        item.status = 'downloading';
        registerActiveCancel('dl' + id, () => { try { chrome.downloads.cancel(id); } catch (e) { /* ignore */ } });
        const onState = (st, error) => {
          if (st === 'complete') { item.status = 'done'; finish('complete'); }
          else if (st === 'interrupted') { item.status = 'interrupted'; item.error = error || ''; finish('interrupted', error || ''); }
        };
        onChange = (delta) => {
          if (delta.id !== id || !delta.state) return;
          onState(delta.state.current, delta.error && delta.error.current);
        };
        chrome.downloads.onChanged.addListener(onChange);
        // Fallback: completion/failure can fire before the listener is registered (instant finish / rejection)
        try {
          chrome.downloads.search({ id }, (items) => {
            const it = items && items[0];
            if (it && !settled) onState(it.state, it.error);
          });
        } catch (e) { /* ignore */ }
      });
    } catch (e) {
      forgetFilename(job.url, job.filename);
      item.status = 'failed';
      state.lastError = String(e);
      finish('accept-failed', String(e));
    }
  });
}

/* ---------------- Offscreen document: Blob URL download (reliable filenames across browsers) ---------------- */

let offscreenCreating = null;

async function ensureOffscreen() {
  const has = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL('offscreen.html')]
  }).then((ctxs) => ctxs.length > 0).catch(() => false);
  if (has) return true;
  if (!offscreenCreating) {
    offscreenCreating = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS'],
      justification: 'Use a Blob URL so the requested filename is honored across browsers'
    }).then(() => true).catch((e) => {
      offscreenCreating = null;
      if (String(e && e.message || e).includes('single')) return true;   // Already exists
      return false;
    });
  }
  return offscreenCreating;
}

let blobSaveSeq = 0;

// Create a Blob URL through the offscreen document and let the background start the download.
// That way filename suggestions come only from this extension's onDeterminingFilename listener,
// avoiding multiple listeners from the offscreen page overriding each other.
async function saveViaOffscreen(b64, mime, filename) {
  const ok = await ensureOffscreen();
  if (!ok) return { ok: false, unavailable: true };
  try {
    const res = await chrome.runtime.sendMessage({ type: 'pwSaveBlob', id: ++blobSaveSeq, b64, mime, filename });
    return res || { ok: false, error: T('offscreen 无响应', 'offscreen did not respond') };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

// Fallback path: fetch bytes -> data: URL -> downloadLocal
function downloadLocal(dataUrl, filename) {
  return new Promise((resolve) => {
    if (state.stopped) { resolve({ ok: false, acceptError: 'stopped' }); return; }
    if (state.paused) { resolve({ ok: false, acceptError: 'paused' }); return; }
    let settled = false;
    let onChange = null;
    let locId = null;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (onChange) chrome.downloads.onChanged.removeListener(onChange);
      if (locId !== null) unregisterActiveCancel('loc' + locId);
      resolve(res);
    };
    try {
      rememberFilename(dataUrl, filename);   // Fallback for onDeterminingFilename
      chrome.downloads.download({
        url: dataUrl, filename, conflictAction: 'overwrite', saveAs: false
      }, (id) => {
        if (chrome.runtime.lastError || id === undefined) {
          forgetFilename(dataUrl, filename);
          finish({ ok: false, acceptError: (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'unknown' });
          return;
        }
        locId = id;
        if (state.paused || state.stopped) {
          // Got the id after pause/stop: cancel immediately so the blob / data URL never lands
          try { chrome.downloads.cancel(id); } catch (e) { /* ignore */ }
          try { chrome.downloads.erase({ id }); } catch (e) { /* ignore */ }
          finish({ ok: false, acceptError: state.stopped ? 'stopped' : 'paused' });
          return;
        }
        registerActiveCancel('loc' + id, () => { try { chrome.downloads.cancel(id); } catch (e) { /* ignore */ } });
        const onState = (st, error) => {
          if (st === 'complete') {
            try {
              chrome.downloads.search({ id }, (items) => {
                const it = items && items[0];
                if (it) noteNameCheck(it.filename, filename);
                finish({ ok: true });
              });
              return;
            } catch (e) { /* ignore */ }
            finish({ ok: true });
          } else if (st === 'interrupted') finish({ ok: false, acceptError: error || 'interrupted' });
        };
        onChange = (delta) => {
          if (delta.id !== id || !delta.state) return;
          onState(delta.state.current, delta.error && delta.error.current);
        };
        chrome.downloads.onChanged.addListener(onChange);
        // Fallback: completion can fire before the listener is registered
        try {
          chrome.downloads.search({ id }, (items) => {
            const it = items && items[0];
            if (it && !settled) onState(it.state, it.error);
          });
        } catch (e) { /* ignore */ }
      });
    } catch (e) {
      forgetFilename(dataUrl, filename);
      finish({ ok: false, acceptError: String(e) });
    }
  });
}

// Streaming fetch (fallback path): calls onChunk(Uint8Array) for each chunk
async function fetchBytes(job, onChunk, onProgress) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 180e3);
  const abortKey = 'fetch' + (++cancelSeq);
  registerActiveCancel(abortKey, () => ac.abort());   // Abort in-flight fetch immediately on pause/stop
  try {
    const res = await fetch(job.url, { credentials: 'omit', signal: ac.signal });
    if (!res.ok) return { ok: false, status: res.status };
    const total = Number(res.headers.get('content-length')) || 0;
    const mime = res.headers.get('content-type') || 'application/octet-stream';
    let received = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await onChunk(value);
        received += value.byteLength;
        if (onProgress) onProgress(received, total);
      }
    } else {
      const buf = await res.arrayBuffer();
      await onChunk(new Uint8Array(buf));
      received = buf.byteLength;
      if (onProgress) onProgress(received, total);
    }
    return { ok: true, received, total, mime };
  } catch (e) {
    return { ok: false, networkError: String(e && e.message || e) };
  } finally {
    clearTimeout(timer);
    unregisterActiveCancel(abortKey);
  }
}

function bytesToBase64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

// Fallback: fetch all bytes -> save via offscreen Blob URL (reliable filenames across browsers)
async function fetchAndSave(job, onProgress) {
  if (state.stopped || state.paused) return { ok: false, stopped: true };   // Stopped/paused: do not even send the request
  const chunks = [];
  const r = await fetchBytes(
    job,
    (chunk) => { chunks.push(chunk); },
    (n, t) => onProgress && onProgress(n, t)
  );
  if (!r.ok) return r;
  if (r.received > 64 * 1024 * 1024) return { ok: false, tooBig: true };
  if (state.stopped || state.paused) return { ok: false, stopped: true };   // Stopped/paused: do not write any file
  let all;
  if (chunks.length === 1) all = chunks[0];
  else {
    all = new Uint8Array(r.received);
    let off = 0;
    for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  }
  const saved = await saveViaOffscreen(bytesToBase64(all), r.mime, job.filename);
  if (saved.ok) return { ok: true, bytes: r.received };
  // Offscreen unavailable -> data: URL as the last resort
  const dataUrl = `data:${r.mime};base64,${bytesToBase64(all)}`;
  const dlRes = await downloadLocal(dataUrl, job.filename);
  return dlRes.ok ? { ok: true, bytes: r.received } : dlRes;
}

const TRANSIENT_ERR_RE = /(NETWORK_|SERVER_UNREACHABLE|SERVER_FORBIDDEN|SERVER_TIMEOUT|SERVER_CONTENT_LENGTH_MISMATCH|SERVER_FAILED|CRASH)/;

// Single job: direct-link primary path + fetch-save fallback + immediate retries for transient errors
async function downloadJob(job) {
  const uid = jobUid(job);
  const gen = controlGen;                      // Capture control generation (bumped by pause/stop/reset)
  if (state.stopped) {                         // Job reached after stop: discard, send no request
    settlePost(job, true);
    pendingSet.delete(uid);
    pushDiag({ type: 'discarded', filename: job.filename });
    return;
  }
  if (state.paused) {                          // Job reached after pause: send no request, put back at queue head
    queue.unshift(job);
    state.queued = queue.length;
    pendingSet.delete(uid);
    refreshNextPending();
    pushDiag({ type: 'paused', filename: job.filename });
    return;
  }
  const activeEntry = { filename: job.filename, received: 0, total: 0 };
  state.active.push(activeEntry);
  let requeued = false;
  try {
    for (let attempt = 1; ; attempt++) {
      if (state.stopped || state.paused) {     // Stop/pause clicked before retry: send no more requests
        if (state.paused && !state.stopped) {
          queue.unshift(job);                  // Pause: put back at queue head, re-downloaded on resume (not a failure)
          state.queued = queue.length;
          refreshNextPending();
          pushItem({ filename: job.filename, kind: job.kind, status: 'sending' });
          pushDiag({ type: 'paused', filename: job.filename });
          return;
        }
        settlePost(job, true);
        pushItem({ filename: job.filename, kind: job.kind, status: 'failed' });
        pushDiag({ type: 'discarded', filename: job.filename });
        return;
      }
      let outcome = null;      // 'complete' | 'transient' | 'fatal'
      let errMsg = '';
      const progressCb = (received, total) => {
        activeEntry.received = received;
        activeEntry.total = total;
      };

      if (job.dataUrl) {
          // Local content such as txt: save through a data: URL (no network request)
          const r = await downloadLocal(job.dataUrl, job.filename);
          if (r.ok) outcome = 'complete';
          else if (TRANSIENT_ERR_RE.test(r.acceptError || '') || gen !== controlGen) { outcome = 'transient'; errMsg = r.acceptError; }
          else { outcome = 'fatal'; errMsg = r.acceptError || T('data URL 落地失败', 'data URL save failed'); }
        } else {
          // Primary path: direct-link download
          const r = await attemptDownload(job);
          if (r.outcome === 'complete') {
            // Verify authoritative byte count: 0 bytes = rejected by site -> remove and run fetch-save fallback
          const item = await new Promise((res) =>
            chrome.downloads.search({ id: r.id }, (arr) => res((arr && arr[0]) || null)));
          activeEntry.via = T('直链', 'direct');
          if (item) noteNameCheck(item.filename, job.filename);
          if (item && item.bytesReceived === 0) {
            try { await chrome.downloads.removeFile(r.id); } catch (e) { /* ignore */ }
            try { await chrome.downloads.erase({ id: r.id }); } catch (e) { /* ignore */ }
            const fetched = await fetchAndSave(job, progressCb);
            if (fetched.ok) outcome = 'complete';
            else if (fetched.networkError || fetched.acceptError) { outcome = 'transient'; errMsg = fetched.networkError || fetched.acceptError; }
            else if (typeof fetched.status === 'number') {
              outcome = (fetched.status === 404 || fetched.status === 410) ? 'fatal' : 'transient';
              errMsg = `HTTP ${fetched.status}`;
            } else { outcome = 'transient'; errMsg = 'fetch failed'; }
          } else {
            outcome = 'complete';
          }
          if (activeEntry.via !== T('直链+回退', 'direct+fallback') && item && item.bytesReceived === 0) activeEntry.via = T('直链', 'direct');
        } else if (r.outcome === 'timeout') {
          // Timeout: the download is still running and the manager will settle it (cancel handle kept so pause/stop still works)
          outcome = 'complete';
        } else if (r.outcome === 'interrupted' && !state.paused && !state.stopped
                   && (gen !== controlGen || (TRANSIENT_ERR_RE.test(r.error || '') && !r.error.includes('SERVER_BAD_CONTENT')))) {
          // Direct link rejected by site / network error -> fetch-save fallback (fetch headers are cleaner)
          // Pause/stop interruptions do not use the fallback; the control-generation branch below re-queues them so no request fires after pause
          const fetched = await fetchAndSave(job, progressCb);
          if (fetched.ok) { outcome = 'complete'; activeEntry.via = T('直链+回退', 'direct+fallback'); }
          else if (fetched.networkError || fetched.acceptError) { outcome = 'transient'; errMsg = fetched.networkError || fetched.acceptError; }
          else if (typeof fetched.status === 'number') {
            outcome = (fetched.status === 404 || fetched.status === 410) ? 'fatal' : 'transient';
            errMsg = `HTTP ${fetched.status}`;
          } else { outcome = 'transient'; errMsg = 'fetch failed'; }
        } else {
          outcome = (r.outcome === 'accept-failed' || r.outcome === 'interrupted') ? 'fatal' : 'transient';
          errMsg = r.error || r.outcome;
        }
      }

      if (outcome === 'complete') {
        // Files completed before stop are still counted and marked (they are already on disk)
        state.sent++; state.completed++;
        settlePost(job, true, true);
        markDone(uid);
        pushDiag({ type: 'done', filename: job.filename, bytes: activeEntry.received, via: activeEntry.via || T('直链', 'direct') });
        return;
      }
      // After pause/stop/reset: no more retries and no failure counted
      if (gen !== controlGen) {
        if (state.paused && !state.stopped) {
          // Pause: put unfinished task back at the queue head; it will be re-downloaded on resume
          queue.unshift(job);
          state.queued = queue.length;
          requeued = true;
          refreshNextPending();
        }
        // Paused tasks are re-queued and not settled; only stop/reset settles here
        if (!state.paused) settlePost(job, true);
        pushItem({ filename: job.filename, kind: job.kind, status: state.paused ? 'sending' : 'failed' });
        pushDiag({ type: state.paused ? 'paused' : 'discarded', filename: job.filename });
        return;
      }
      if (outcome === 'fatal' || attempt >= MAX_ATTEMPTS) {
        state.sent++; state.failed++;
        settlePost(job, false);
        state.lastError = errMsg || 'download failed';
        const wasEmpty = failedJobs.length === 0;
        failedJobs.push({ job: { ...job }, filename: job.filename, error: state.lastError, at: Date.now() });
        if (failedJobs.length > 100) failedJobs.shift();
        persistFailedJobs();
        pushDiag({ type: 'failed', filename: job.filename, error: state.lastError, bytes: activeEntry.received });
        // Surface the retry UI as soon as a download fails (focus the monitor if it is already open)
        if (wasEmpty) {
          try { openMonitor(true); } catch (e) { /* ignore */ }
        }
        return;
      }
      // Transient error -> retry immediately (no cooldown or backoff wait)
      state.retried++;
      pushItem({ filename: job.filename, kind: job.kind, status: 'retry' });
    }
  } finally {
    const i = state.active.indexOf(activeEntry);
    if (i >= 0) state.active.splice(i, 1);
    pendingSet.delete(uid);
    refreshNextPending();
  }
}

function pushItem(item) {
  state.items.push(item);
  if (state.items.length > 300) state.items.splice(0, state.items.length - 300);
}

/* ---------------- links.txt generation ---------------- */

function buildTxt(payload) {
  const L = [];
  L.push(`${T('帖子', 'Post')}: ${payload.title || payload.postId || T('(无标题)', '(untitled)')}`);
  L.push(`${T('作者', 'Author')}: ${payload.author || T('(未知)', '(unknown)')}`);
  L.push(`${T('日期', 'Date')}: ${payload.date || T('(未知)', '(unknown)')}`);
  L.push(`${T('页面', 'Page')}: ${payload.pageUrl}`);
  L.push(`${T('导出时间', 'Exported')}: ${new Date().toLocaleString()}`);
  const section = (title, entries) => {
    if (!entries || !entries.length) return;
    L.push('', `${T('【', '[')}${title}${T('】', ']')} (${entries.length})`);
    entries.forEach((e) => {
      const url = typeof e === 'string' ? e : e.url;
      const name = typeof e === 'string' ? '' : (e.filename ? `  (${e.filename})` : '');
      const pwd = typeof e === 'string' ? '' : (e.password ? `  ${T('密码', 'password')}: ${e.password}` : '');
      L.push(`- ${url}${name}${pwd}`);
    });
  };
  // Attachments: Downloads area (actually downloaded) + external attachment links in the body, deduped by URL
  const attachAll = [];
  const attachSeen = new Set();
  [...(payload.attach || []), ...((payload.links && payload.links.attach) || [])].forEach((e) => {
    const u = typeof e === 'string' ? e : (e && e.url);
    if (!u || attachSeen.has(u)) return;
    attachSeen.add(u);
    attachAll.push(e);
  });
  section(T('云盘链接', 'Cloud storage links'), payload.links && payload.links.drive);
  section(T('视频链接', 'Video links'), payload.links && payload.links.video);
  section(T('附件', 'Attachments'), attachAll);
  return L.join('\r\n') + '\r\n';
}

/* ---------------- Enqueue / plan one post ---------------- */

// Same date+title but different post -> append [postId] suffix so files do not mix.
// dryRun=true only looks at existing owners so preview planning never mutates queue state.
function resolveFolder(baseFolder, postId, dryRun) {
  const pid = String(postId || '');
  if (!pid) return baseFolder;
  const owner = folderOwner[baseFolder];
  if (!owner || owner === pid) {
    if (!owner && !dryRun) { folderOwner[baseFolder] = pid; scheduleFolderPersist(); }
    return baseFolder;
  }
  for (let k = 1; k < 50; k++) {
    const cand = `${baseFolder} [${pid}${k > 1 ? '-' + k : ''}]`;
    const o2 = folderOwner[cand];
    if (!o2 || o2 === pid) {
      if (!o2 && !dryRun) { folderOwner[cand] = pid; scheduleFolderPersist(); }
      return cand;
    }
  }
  return `${baseFolder} [${pid}]`;
}

// Resolve the three independent download-type switches.
// Legacy options saved before v1.9.8 only had imagesOnly: true/false.
function normalizeDownloadTypes(options) {
  const o = options || {};
  const hasExplicit = o.downloadImages !== undefined || o.downloadVideos !== undefined || o.downloadAttachments !== undefined;
  if (!hasExplicit) {
    const legacyImagesOnly = !!o.imagesOnly;
    return { images: true, videos: !legacyImagesOnly, attachments: !legacyImagesOnly };
  }
  return {
    images: o.downloadImages !== false,
    videos: o.downloadVideos !== false,
    attachments: o.downloadAttachments !== false
  };
}

// Build the exact job list for one post without touching the download queue.
// mutateFolders=true is used when actually enqueueing so folder conflict resolution is preserved.
function buildPostPlan(payload, options, mutateFolders) {
  if (!payload || payload.kind !== 'post') return { ok: false, error: T('无效的帖子数据', 'Invalid post data') };
  const opts = options || lastOptions || {};
  const rename = opts.rename !== false;            // Rename enabled by default
  const root = opts.root || '';
  const types = normalizeDownloadTypes(opts);
  // One-folder mode is a standalone switch: it does not require images-only first.
  // When checked it keeps a single "author / custom name" folder level and never creates per-post date-title subfolders.
  const sameFolder = !!opts.sameFolder;

  const author = sanitizeText(payload.author, 80) || 'unknown-author';
  const titlePart = sanitizeText(payload.title, 80) || `post-${payload.postId || Date.now()}`;
  const sub = payload.date ? `${payload.date}-${titlePart}` : titlePart;
  const baseFolder = joinPath([root, author, sub]);
  // One-folder mode: folder name uses the custom name, or the author ID (e.g. patreon-kalina) when empty
  const authorFolderId = sanitizeText(opts.authorId || payload.author, 80) || author;
  const customFolder = sanitizeText(opts.folderName, 80);

  // Custom naming rules only apply when explicitly enabled and templates are non-empty; otherwise default rules
  const namingOn = !!opts.naming;
  const folderTpl = namingOn ? String(opts.folderTemplate || '').trim() : '';
  const rawFileTpl = namingOn ? String(opts.fileTemplate || '').trim() : '';
  // If the filename template has no {index}, append a sequence suffix: N images in one post must never share a name
  const fileTpl = rawFileTpl ? (/\{index\}/.test(rawFileTpl) ? rawFileTpl : rawFileTpl + '-{index}') : '';
  const namingCtx = namingContext(payload, { authorId: authorFolderId });

  const folder = (() => {
    // One-folder mode has the highest priority: it leaves only the author folder; naming templates do not affect folder structure
    if (sameFolder) return joinPath([root, customFolder || authorFolderId]);
    if (folderTpl) {
      const expanded = expandFolderTemplate(folderTpl, namingCtx);
      if (expanded) {
        const full = joinPath([root, expanded]);
        // Template lacks post-distinguishing placeholders -> different posts would share a folder; append [postId] automatically
        return TPL_POST_RE.test(folderTpl) ? full : resolveFolder(full, payload.postId, !mutateFolders);
      }
    }
    return resolveFolder(baseFolder, payload.postId, !mutateFolders);
  })();

  // Images from different posts in the same folder collide (1.jpeg / 2.jpeg); add a "date-postId" prefix to keep names unique
  // (Applied in default naming and in one-folder mode when the template has no post-distinguishing placeholder)
  const postPrefix = [(payload.date || ''), String(payload.postId || '')].filter(Boolean).join('-') + '-';
  const usePostPrefix = sameFolder && (!fileTpl || !TPL_POST_RE.test(fileTpl));

  // Unified media order: Files area order (images+videos mixed) + inline videos from the body
  let ordered = Array.isArray(payload.media) && payload.media.length
    ? payload.media.slice()
    : [
        ...(payload.images || []).map((i) => ({ ...i, kind: 'image' })),
        ...(payload.videos || []).map((v) => ({ ...v, kind: 'video', ext: v.ext || urlExt(v.url, 'mp4') })),
      ];
  const inMedia = new Set(ordered.map((m) => m.url));
  (payload.videos || []).forEach((v) => { if (v && v.url && !inMedia.has(v.url)) ordered.push({ ...v, kind: 'video', ext: v.ext || urlExt(v.url, 'mp4') }); });
  ((payload.links && payload.links.video) || []).forEach((v) => { if (v && v.url && !inMedia.has(v.url)) ordered.push({ ...v, kind: 'video', ext: (v && v.ext) || urlExt(v.url, 'mp4') }); });
  const seenAll = new Set();
  ordered = ordered.filter((m) => (m && m.url && !seenAll.has(m.url)) ? (seenAll.add(m.url), true) : false);

  // Filter media by the independent image / video / attachment switches
  ordered = ordered.filter((m) => {
    if (!m) return false;
    const kind = m.kind === 'video' || m.kind === 'file' ? m.kind : 'image';
    if (kind === 'video') return types.videos;
    if (kind === 'file') return types.attachments;
    return types.images;
  });

  const jobs = [];
  const counts = { image: 0, video: 0, file: 0, txt: 0 };
  // Numbering applies only to images/videos; attachments (kind=file) always keep their original filename
  const numberedTotal = ordered.filter((m) => m && m.kind !== 'file').length;
  let numberedIdx = 0;

  ordered.forEach((m, i) => {
    const kind = m.kind === 'video' || m.kind === 'file' ? m.kind : 'image';
    const ext = sanitizeText(m.ext || urlExt(m.url, kind === 'video' ? 'mp4' : kind === 'file' ? 'bin' : 'jpg'), 8) || 'bin';
    if (kind === 'file') {
      // Attachments keep their original filename (no image numbering applied)
      const base = m.filename || urlBasename(m.url) || `attachment-${i + 1}`;
      jobs.push({ url: m.url, filename: `${folder}/${sanitizeFilename(base, `attachment-${i + 1}`, ext)}`, kind });
      counts.file++;
      return;
    }
    if (rename || fileTpl) {
      numberedIdx++;
      const idx = padIndex(numberedIdx, numberedTotal);
      if (fileTpl) {
        // Custom filename: expand template -> sanitize -> extension fallback ({ext} in template wins)
        const base = String(m.filename || urlBasename(m.url) || '');
        const nameOnly = base.replace(/\.[A-Za-z0-9]{1,6}$/, '');
        const raw = expandTemplate(fileTpl, Object.assign({}, namingCtx, { index: idx, name: nameOnly, ext }));
        let name = tidyName(sanitizeText(raw, 150)) || idx;
        if (!/\{ext\}/.test(fileTpl) || !/\.[A-Za-z0-9]{1,6}$/.test(name)) name = `${name}.${ext}`;
        const prefix = usePostPrefix ? postPrefix : '';
        jobs.push({ url: m.url, filename: `${folder}/${prefix}${name}`, kind });
      } else {
        // Unified numbering: 1 / 01 / 001 (extension kept); no original filenames appear in the folder
        jobs.push({ url: m.url, filename: `${folder}/${usePostPrefix ? postPrefix : ''}${idx}.${ext}`, kind });
      }
      counts[kind]++;
    } else {
      const base = m.filename || urlBasename(m.url) || `file-${i + 1}`;
      const prefix = usePostPrefix ? postPrefix : '';
      jobs.push({ url: m.url, filename: `${folder}/${prefix}${sanitizeFilename(base, `file-${i + 1}`, ext)}`, kind });
      counts[kind]++;
    }
  });

  // Cloud drives / video links / attachments -> links.txt follows the attachment switch
  const links = payload.links || {};
  if (types.attachments && ((links.drive && links.drive.length) || (links.video && links.video.length)
      || (links.attach && links.attach.length) || (payload.attach && payload.attach.length))) {
    const txt = buildTxt(payload);
    const b64 = bytesToBase64(new TextEncoder().encode(txt));
    jobs.push({
      kind: 'txt',
      b64,
      mime: 'text/plain',
      dataUrl: 'data:text/plain;charset=utf-8,' + encodeURIComponent(txt),   // Fallback
      // In one-folder mode all links.txt files share one level, distinguished by the "date-postId-" prefix
      filename: `${folder}/${sameFolder ? postPrefix : ''}links.txt`
    });
    counts.txt++;
  }

  return {
    ok: true,
    folder,
    jobs,
    images: counts.image,
    videos: counts.video,
    files: counts.file,
    txt: counts.txt,
    total: jobs.length
  };
}

// Non-mutating preview used by the pre-download confirmation step.
function planPost(payload, options) {
  const plan = buildPostPlan(payload, options, false);
  if (!plan.ok) return plan;
  return {
    ok: true,
    folder: plan.folder,
    images: plan.images,
    videos: plan.videos,
    files: plan.files,
    txt: plan.txt,
    jobs: plan.total,
    planned: plan.jobs.map((j) => ({ kind: j.kind, filename: j.filename, url: j.url || '' }))
  };
}

function enqueuePost(payload, options, session) {
  if (!payload || payload.kind !== 'post') return { error: T('无效的帖子数据', 'Invalid post data') };
  // Late posts from a stopped crawl session are always rejected; never restart the download
  if (session && blockedSessions.has(session)) {
    return { ok: false, stopped: true, error: T('已停止下载', 'Stopped') };
  }
  // Any new enqueue action (new session / popup single post) = explicit download intent, clear the stop latch
  if (state.stopped) clearStopLatch();
  const opts = options || lastOptions || {};
  const plan = buildPostPlan(payload, opts, true);
  if (!plan.ok) return plan;
  const folder = plan.folder;
  // One key per post, so the content script can wait for this post to finish before fetching the next
  const postKey = 'p' + (++postSeq) + '-' + (payload.postId || 'x') + '-' + Date.now().toString(36);
  // Metadata used to remember fully downloaded posts per author (incremental downloads).
  const types = normalizeDownloadTypes(opts);
  const postMeta = {
    authorKey: authorRecordKey(payload, opts),
    url: normalizePostUrl(payload.pageUrl),
    postId: String(payload.postId || ''),
    date: payload.date || '',
    full: types.images && types.videos && types.attachments,
    types
  };

  let added = 0;
  const counts = { image: 0, video: 0, file: 0 };
  for (const job of plan.jobs) {
    if (enqueueJob(Object.assign({}, job, { postKey, postMeta }))) {
      added++;
      if (job.kind === 'file') counts.file++;
      else if (job.kind === 'video') counts.video++;
      else if (job.kind === 'image') counts.image++;
    }
  }

  trackPost(postKey, added, added > 0 ? postMeta : null);
  if (added > 0) {
    pushDiag({ type: 'queued', filename: folder + '/ (' + added + T(' 个任务', ' tasks') + ')' });
    openMonitor(false);
  }
  pump();
  return {
    ok: true,
    postKey,
    folder,
    images: counts.image,
    videos: counts.video,
    files: counts.file,
    jobs: added
  };
}

/* ---------------- Controls: pause / resume / stop / reset ---------------- */

function doPauseQueue() {
  controlGen++;
  state.paused = true;
  pushDiag({ type: 'action', detail: T('暂停下载（在途已中断，暂停状态已保存）', 'Pause requested (in-flight cancelled, pause state saved)') });
  state.pauseReason = T('手动暂停', 'manual pause');
  cancelActiveDownloads();   // Interrupt in-flight downloads immediately (re-queued, re-downloaded on resume)
  flushPersist();            // Write the queue to storage as soon as pause is clicked; survives browser close/restart
  // Persist pause state: after SW is recycled it stays paused instead of resuming by itself
  chrome.storage.local.set({ [PAUSE_KEY]: { paused: true, reason: state.pauseReason, at: Date.now() } }).catch(() => {});
  return { ok: true, queued: queue.length };
}

function doResumeQueue() {
  state.paused = false;
  clearStopLatch();          // Resume = clear the stop latch (otherwise new jobs cannot be queued)
  pushDiag({ type: 'action', detail: T('继续下载', 'Resume requested') });
  state.pauseReason = '';
  chrome.storage.local.remove(PAUSE_KEY).catch(() => {});
  pump();
  return { ok: true, queued: queue.length };
}

function doStopQueue() {
  controlGen++;
  setStopLatch();                     // Latch first: late posts of the same crawl session cannot enqueue, pump stops dispatching
  pushDiag({ type: 'action', detail: T('结束下载（队列已清空）', 'Stop requested (queue cleared)') });
  for (const j of queue) settlePost(j, true);
  queue.length = 0;
  pendingSet.clear();
  state.queued = 0;
  state.paused = false;
  state.pauseReason = '';
  cancelActiveDownloads();            // Interrupt in-flight downloads immediately (including in-flight fetch and blob saves)
  cancelCrawl();                      // Cancel the crawl as well
  chrome.storage.local.remove([QUEUE_KEY, PAUSE_KEY]).catch(() => {});
  refreshNextPending();
  return { ok: true, stopped: true };
}

function doResetRecords() {
  controlGen++;
  setStopLatch();
  pushDiag({ type: 'action', detail: T('清空下载记录', 'Download records cleared') });
  doneSet.clear();
  folderOwner = {};
  for (const j of queue) settlePost(j, true);
  queue.length = 0;
  postStats.clear();
  pendingSet.clear();
  cancelActiveDownloads();
  cancelCrawl();
  state.queued = 0; state.sent = 0; state.failed = 0;
  state.completed = 0; state.interrupted = 0;
  state.retried = 0; state.deduped = 0;
  state.items.length = 0; state.lastError = '';
  state.paused = false; state.pauseReason = '';
  failedJobs.length = 0;
  donePosts = {};
  if (postDoneTimer) { clearTimeout(postDoneTimer); postDoneTimer = null; }
  postMetaByKey.clear();
  chrome.storage.local.remove([QUEUE_KEY, DONE_KEY, FOLDER_KEY, PAUSE_KEY, POST_DONE_KEY, FAILED_KEY]).catch(() => {});
  // Also clear this extension's records from the browser download history
  try {
    chrome.downloads.erase({ urlRegex: 'pawchive|^data:' }, () => void chrome.runtime.lastError);
  } catch (e) { /* ignore */ }
  return { ok: true };
}

// Re-queue every failed job (exposed in popup and monitor window).
function doRetryFailed() {
  const entries = failedJobs.splice(0, failedJobs.length);
  const jobs = entries.map((f) => f.job).filter(Boolean);
  if (!jobs.length) {
    persistFailedJobs();
    return { ok: true, retried: 0 };
  }
  clearStopLatch();
  let retried = 0;
  for (const job of jobs) {
    if (enqueueJob({ ...job })) retried++;
  }
  persistFailedJobs();
  pushDiag({ type: 'action', detail: T(`已重试失败项：${retried} 个任务重新入队`, `Retry failed: ${retried} tasks re-queued`) });
  if (retried) pump();
  return { ok: true, retried };
}

function getStateSnapshot() {
  const out = JSON.parse(JSON.stringify(state));
  out.failedJobs = failedJobs.slice(-20).map((f) => ({ filename: f.filename, error: f.error, at: f.at }));
  out.failedCount = failedJobs.length;
  out.doneCount = doneSet.size;
  out.downloadedPosts = Object.values(donePosts).reduce((n, rec) => n + Object.keys(rec || {}).length, 0);
  return out;
}

/* ---------------- Monitor window ---------------- */

let monitorWindowId = null;

async function openMonitor(focus) {
  try {
    if (monitorWindowId !== null) {
      await chrome.windows.get(monitorWindowId);
      if (focus) await chrome.windows.update(monitorWindowId, { focused: true });
      return;
    }
  } catch (e) {
    monitorWindowId = null;
  }
  try {
    const win = await chrome.windows.create({
      url: 'mini/mini.html',
      type: 'popup',
      width: 420,
      height: 600,
      focused: !!focus
    });
    monitorWindowId = win.id;
  } catch (e) { /* ignore */ }
}

chrome.windows.onRemoved.addListener((wid) => {
  if (wid === monitorWindowId) monitorWindowId = null;
});

/* ---------------- Download list manifest export ---------------- */

function manifestTimestamp(ms) {
  const d = new Date(ms || Date.now());
  const two = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
}

function buildDownloadManifest(preview) {
  const p = preview || {};
  const authorId = sanitizeText(p.authorId || 'posts', 60) || 'posts';
  const createdAt = p.createdAt || Date.now();
  const opts = p.options || {};
  const manifestTypes = normalizeDownloadTypes(opts);
  const totals = Object.assign({ posts: 0, files: 0, images: 0, videos: 0, attachments: 0, txt: 0, skipped: 0, failed: 0 }, p.totals || {});
  let version = '';
  try { version = chrome.runtime.getManifest().version || ''; } catch (e) { /* ignore */ }
  const manifest = {
    generator: 'Pawchive Downloader',
    version,
    exportedAt: new Date().toISOString(),
    scanId: p.scanId || '',
    scope: p.scope || 'all',
    authorId: p.authorId || '',
    author: p.author || '',
    options: {
      dateFrom: opts.dateFrom || '',
      dateTo: opts.dateTo || '',
      skipDone: opts.skipDone !== false,
      downloadImages: manifestTypes.images,
      downloadVideos: manifestTypes.videos,
      downloadAttachments: manifestTypes.attachments,
      sameFolder: !!opts.sameFolder,
      folderName: opts.folderName || '',
      naming: !!opts.naming,
      folderTemplate: opts.folderTemplate || '',
      fileTemplate: opts.fileTemplate || '',
      delay: Number.isFinite(opts.delay) ? opts.delay : 800
    },
    summary: {
      posts: totals.posts || 0,
      files: totals.files || 0,
      images: totals.images || 0,
      videos: totals.videos || 0,
      attachments: totals.attachments || 0,
      textFiles: totals.txt || 0,
      skipped: totals.skipped || 0,
      failed: totals.failed || 0
    },
    posts: (p.posts || []).map((post, i) => ({
      index: i + 1,
      url: post.url || '',
      title: post.title || '',
      date: post.date || '',
      folder: post.folder || '',
      fileCount: post.total || 0,
      files: (post.files || []).map((f) => ({
        kind: f.kind || '',
        filename: f.filename || '',
        url: f.url || ''
      }))
    }))
  };
  const filename = `pawchive-download-list-${authorId}-${manifestTimestamp(createdAt)}.json`;
  return { filename, text: JSON.stringify(manifest, null, 2) + '\n', manifest };
}

function saveTextFile(filename, text) {
  const bytes = new TextEncoder().encode(text);
  const b64 = bytesToBase64(bytes);
  // Prefer the offscreen Blob path for large manifests; fall back to a data: URL when offscreen is unavailable
  return Promise.resolve()
    .then(() => saveViaOffscreen(b64, 'application/json', filename))
    .then((res) => {
      if (res && (!res.unavailable || res.ok)) return res;
      return saveViaDataUrl(filename, b64);
    })
    .catch(() => saveViaDataUrl(filename, b64));
}

function saveViaDataUrl(filename, b64) {
  const url = 'data:application/json;base64,' + b64;
  return new Promise((resolve) => {
    try {
      rememberFilename(url, filename);
      chrome.downloads.download({
        url, filename, conflictAction: 'uniquify', saveAs: false
      }, (id) => {
        if (chrome.runtime.lastError || id === undefined) {
          forgetFilename(url, filename);
          resolve({ ok: false, error: (chrome.runtime.lastError && chrome.runtime.lastError.message) || T('导出失败', 'export failed') });
          return;
        }
        resolve({ ok: true, id, filename });
      });
    } catch (e) {
      resolve({ ok: false, error: String((e && e.message) || e) });
    }
  });
}

function saveManifestFile(preview) {
  const out = buildDownloadManifest(preview);
  return saveTextFile(out.filename, out.text).then((res) => Object.assign({}, res, { filename: out.filename }));
}

/* ---------------- Message entry points ---------------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;
  const respondError = (e) => {
    try { sendResponse({ ok: false, error: String((e && e.message) || e) }); } catch (_) { /* ignore */ }
  };
  try {
    if (sender && sender.tab && (msg.type === 'pawchivePost' || msg.type === 'pawchiveCrawlProgress')) {
      crawlTabId = sender.tab.id;   // Remember the crawling tab (stop actions can cancel the crawl too)
    }
    if (msg.type === 'pawchiveEnqueue' || msg.type === 'pawchivePost') {
      if (msg.options) {
        lastOptions = msg.options;
        chrome.storage.local.set({ [OPTS_KEY]: msg.options }).catch(() => {});
      }
      if (msg.session) lastSession = msg.session;   // Remember the current crawl session (used to block late posts on stop)
      sendResponse(enqueuePost(msg.payload, msg.options || lastOptions, msg.session || ''));
      return;
    }
    if (msg.type === 'pawchivePlanPost') {
      sendResponse(planPost(msg.payload, msg.options || lastOptions));
      return;
    }
    if (msg.type === 'pawchiveExportManifest') {
      saveManifestFile(msg.preview).then(sendResponse).catch(respondError);
      return true;
    }
    if (msg.type === 'pawchivePauseQueue') { sendResponse(doPauseQueue()); return; }
    if (msg.type === 'pwDownloadBlobUrl') {
      // Blob URL created by offscreen: downloaded by the background, naming handled via onDeterminingFilename
      downloadLocal(msg.url, msg.filename).then((r) => sendResponse(r)).catch(respondError);
      return true;
    }
    if (msg.type === 'pawchiveResumeQueue') { sendResponse(doResumeQueue()); return; }
    if (msg.type === 'pawchiveStopQueue') { sendResponse(doStopQueue()); return; }
    if (msg.type === 'pawchiveResetRecords') { sendResponse(doResetRecords()); return; }
    if (msg.type === 'pawchiveRetryFailed') { sendResponse(doRetryFailed()); return; }
    if (msg.type === 'pawchiveGetState') { sendResponse(getStateSnapshot()); return; }
    if (msg.type === 'pawchivePostStatus') {
      prunePostStats();
      sendResponse(getPostStatus(msg.postKey));
      return;
    }
    if (msg.type === 'pawchiveOpenMonitor') {
      openMonitor(true).then(() => sendResponse({ ok: true })).catch(respondError);
      return true;
    }
  } catch (e) {
    respondError(e);
  }
});

// For tests / debugging (SW isolated world, never exposed to pages)
globalThis.__pawchiveBg = {
  enqueue: enqueuePost,
  plan: planPost,
  buildManifest: buildDownloadManifest,
  pause: doPauseQueue,
  resume: doResumeQueue,
  stop: doStopQueue,
  reset: doResetRecords,
  retryFailed: doRetryFailed,
  getState: getStateSnapshot,
  openMonitor
};
