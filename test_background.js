/** background.js logic stub tests: naming rules, zero padding, emoji cleanup, links.txt, dedupe, persistence, v1.9 features */
const fs = require('fs');
const path = require('path');

const captured = [];
const dlListeners = [];
const installedListeners = [];
const dlState = { hold: false, held: [], fireState: null };
const memStorage = { data: {} };
globalThis.__pwTestFast = true;
globalThis.PawLang = { isZh: false, pick: (zh, en) => en };
   // Skip rate-limit interval

// fetch stub: returns 1KB fake binary; can switch to 429 / 404
const fetchState = { mode: 'ok' };
globalThis.fetch = async (url) => {
  if (fetchState.mode === '429') return { ok: false, status: 429, headers: new Headers() };
  if (fetchState.mode === '404') return { ok: false, status: 404, headers: new Headers() };
  const body = new Uint8Array(1024).fill(7);
  return {
    ok: true, status: 200,
    headers: new Headers({ 'content-type': 'image/jpeg' }),
    arrayBuffer: async () => body.buffer,
  };
};

globalThis.chrome = {
  declarativeNetRequest: {
    updateSessionRules() {},
    getSessionRules() { return Promise.resolve([]); }
  },
  runtime_getContexts_offscreen: true,
  runtime: {
    onInstalled: { addListener(fn) { installedListeners.push(fn); } },
    onStartup: { addListener() {} },
    onMessage: { listeners: [], addListener(fn) { this.listeners.push(fn); } },
    onConnect: { addListener() {} },
    // offscreen mock: pwSaveBlob messages are acknowledged immediately (no real offscreen document in stub env)
    sendMessage(msg) {
      if (msg && msg.type === 'pwSaveBlob') {
        setTimeout(() => {
          this.onMessage.listeners.forEach((fn) => fn({ type: 'pwSaveBlobAck', id: msg.id, ok: true }));
        }, 0);
      }
      return Promise.resolve(undefined);
    },
    lastError: null,
    getPlatformInfo(cb) { if (cb) cb({}); return Promise.resolve({}); },
    getURL(p) { return 'chrome-extension://test/' + p; },
    getContexts(cfg) { return Promise.resolve([]); }   // no offscreen document in unit test env
  },
  offscreen: {
    createDocument(cfg) { return Promise.resolve(); }
  },
  storage: {
    local: {
      get(keys) {
        const out = {};
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => { if (k in memStorage.data) out[k] = memStorage.data[k]; });
        return Promise.resolve(out);
      },
      set(obj) { Object.assign(memStorage.data, obj); return Promise.resolve(); },
      remove(keys) {
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => { delete memStorage.data[k]; });
        return Promise.resolve();
      }
    }
  },
  windows: {
    create: async () => ({ id: 1 }),
    get: async () => ({ id: 1 }),
    update: async () => ({}),
    onRemoved: { addListener() {} }
  },
  downloads: {
    // Synchronous mock: download() accepts immediately and fires complete (hold mode keeps them pending until release)
    download(opts, cb) {
      const id = captured.length + 1000;
      captured.push(Object.assign({ _id: id }, opts));
      if (dlState.hold) dlState.held.push(id);   // register hold before callback (search fallback needs it)
      cb(id);
      if (dlState.hold) return;
      if (dlState.fireState) {
        dlListeners.forEach((fn) => fn({
          id,
          state: { current: dlState.fireState },
          error: dlState.fireState === 'interrupted' ? { current: 'SERVER_FAILED' } : undefined
        }));
        return;
      }
      const bytes = dlState.zeroBytes ? 0 : 2048;
      dlListeners.forEach((fn) => fn({
        id,
        state: { current: 'complete' },
        bytesReceived: { previous: bytes, current: bytes }
      }));
    },
    removeFile(id, cb) { if (cb) cb(); },
    erase(query, cb) { if (cb) cb([]); },
    cancel(id, cb) { if (cb) cb(); },
    search(query, cb) {
      const id = query && query.id;
      const it = captured.find((c) => c._id === id);
      if (it && dlState.hold && dlState.held.includes(id)) {
        cb([{ id, state: 'in_progress' }]);   // hold mode: pending tasks do not report complete
        return;
      }
      if (it && dlState.fireState) {
        // Consistent with fireState: injected failure states are also seen by the search fallback
        cb([{ id, state: dlState.fireState, error: dlState.fireState === 'interrupted' ? 'SERVER_FAILED' : '' }]);
        return;
      }
      cb(it ? [{ id, state: 'complete', bytesReceived: dlState.zeroBytes ? 0 : 2048 }] : []);
    },
    onChanged: {
      addListener(fn) { dlListeners.push(fn); },
      removeListener(fn) { const i = dlListeners.indexOf(fn); if (i >= 0) dlListeners.splice(i, 1); }
    }
  }
};

const src = fs.readFileSync(path.join(__dirname, 'background.js'), 'utf8');
// Export references inside the same eval (const from indirect eval does not enter the global lexical env)
(0, eval)(src + '\n;globalThis.__bg = { state, queue, doneSet, postStats, failedJobs };');

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { pass++; console.log(`  ok  ${label}`); }
  else { fail++; console.log(`FAIL  ${label}\n      expected ${e}\n      actual   ${a}`); }
}

const sleepMsWrap = (ms) => new Promise((r) => setTimeout(r, ms));

function releaseHeld() {
  const ids = dlState.held.splice(0);
  ids.forEach((id) => dlListeners.forEach((fn) => fn({ id, state: { current: 'complete' } })));
}

// Wait for the concurrent pump to really drain (rate-limit pacing uses real timers, poll)
async function drain() {
  const bg = () => globalThis.__bg;
  for (let i = 0; i < 400; i++) {
    if (bg() && bg().queue.length === 0 && !bg().state.running) {
      await new Promise((r) => setTimeout(r, 30));
      if (bg().queue.length === 0 && !bg().state.running) return;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}
const clearDone = () => globalThis.__bg.doneSet.clear();

(async () => {
  /* 1. Zero-padding rules */
  eq([1, 5, 9].map(i => padIndex(i, 9)), ['1', '5', '9'], 'up to 9: 1-9 without padding');
  eq([1, 9, 10, 25, 99].map(i => padIndex(i, 99)), ['01', '09', '10', '25', '99'], '10-99: first 9 padded to 2 digits');
  eq([1, 9, 10, 99, 100, 150, 999].map(i => padIndex(i, 150)), ['001', '009', '010', '099', '100', '150', '999'], '100-999: 1-9 padded to 3 digits, 10-99 to 2');
  eq([1, 9, 10, 99, 100, 999, 1000].map(i => padIndex(i, 1000)), ['0001', '0009', '0010', '0099', '0100', '0999', '1000'], '1000: padding width 4');

  /* 2. Emoji / invalid character cleanup */
  eq(stripEmoji('🔥Test “title” with emoji😀🫡~'), 'Test “title” with emoji~', 'all emoji removed, normal punctuation kept');
  eq(sanitizeText('A steamy bath~', 80), 'A steamy bath~', 'normal title unchanged');
  eq(sanitizeText('Re: File/Update? *Beta* v1.0.', 80), 'Re File Update Beta v1.0', 'invalid chars replaced, trailing dot removed');
  eq(sanitizeText('Long title '.repeat(20), 80).length, 80, 'title capped at 80 chars');

  /* 3. Path joining */
  eq(joinPath(['', 'Kouki', '2026-11-09-A steamy bath~']), 'Kouki/2026-11-09-A steamy bath~', 'no extra segment when root is empty');
  eq(joinPath(['Pawchive', 'Kouki', 'sub']), 'Pawchive/Kouki/sub', 'root segment kept');
  eq(joinPath(['a/b', '..\\c', 'd']), 'a/b/c/d', 'root may have multiple levels and .. is dropped');

  /* 4. Full post enqueue (real example data) */
  const payload = {
    kind: 'post',
    pageUrl: 'https://pawchive.pw/patreon/user/69106319/post/174845157',
    service: 'patreon', userId: '69106319', postId: '174845157',
    author: 'Kouki',
    title: '"A steamy bath~"',
    date: '2026-11-09',
    images: [
      { url: 'https://n3.pawchive.pw/data/a/1.jpeg?f=IMG_4566.jpeg', filename: 'IMG_4566.jpeg', ext: 'jpeg' },
      { url: 'https://n3.pawchive.pw/data/a/2.jpeg?f=IMG_4567.jpeg', filename: 'IMG_4567.jpeg', ext: 'jpeg' },
      { url: 'https://n1.pawchive.pw/data/a/3.jpeg?f=IMG_4568.jpeg', filename: 'IMG_4568.jpeg', ext: 'jpeg' },
      { url: 'https://n1.pawchive.pw/data/a/4.jpeg?f=IMG_4569.jpeg', filename: 'IMG_4569.jpeg', ext: 'jpeg' },
      { url: 'https://n4.pawchive.pw/data/a/5.jpeg?f=IMG_4570.jpeg', filename: 'IMG_4570.jpeg', ext: 'jpeg' }
    ],
    videos: [{ url: 'https://n4.pawchive.pw/data/z/w/hash2.mp4?f=clip.mp4', filename: 'clip.mp4' }],
    attach: [],
    links: {
      drive: ['https://mega.nz/file/abc', 'https://www.dropbox.com/s/xyz/file.zip'],
      video: [{ url: 'https://n1.pawchive.pw/data/1/2/abc.mp4', filename: 'abc.mp4' }],
      attach: []
    }
  };

  enqueuePost(payload, { rename: true, root: '' });
  await drain();
  eq(captured.length, 8, '5 images + 2 videos + 1 links.txt = 8 tasks');
  const files = captured.map(c => c.filename);
  eq(files.slice(0, 7), [
    'Kouki/2026-11-09-A steamy bath~/1.jpeg',
    'Kouki/2026-11-09-A steamy bath~/2.jpeg',
    'Kouki/2026-11-09-A steamy bath~/3.jpeg',
    'Kouki/2026-11-09-A steamy bath~/4.jpeg',
    'Kouki/2026-11-09-A steamy bath~/5.jpeg',
    'Kouki/2026-11-09-A steamy bath~/6.mp4',
    'Kouki/2026-11-09-A steamy bath~/7.mp4'
  ], 'rename mode: images and videos numbered 1-7 in order (extensions kept)');
  const txtJob = captured.find(c => c.filename.endsWith('links.txt'));
  eq(!!txtJob, true, 'links.txt generated');
  if (txtJob) {
    const txt = decodeURIComponent(txtJob.url.replace('data:text/plain;charset=utf-8,', ''));
    eq(/\[Cloud storage links\] ?\(2\)/.test(txt) && txt.includes('https://mega.nz/file/abc'), true, 'txt has cloud storage links section');
    eq(/\[Video links\] ?\(1\)/.test(txt) && txt.includes('abc.mp4'), true, 'txt has video links section');
    eq(txt.includes('Post: ') && txt.includes('Author: ') && txt.includes('Kouki'), true, 'txt header has title and author');
  }

  /* 5. No-rename mode + emoji title + large count padding */
  const bigPayload = JSON.parse(JSON.stringify(payload));
  bigPayload.title = '🔥Emo😀ji Title/Test?';
  bigPayload.images = Array.from({ length: 123 }, (_, i) => ({
    url: `https://n1.pawchive.pw/data/a/${i}.jpeg?f=pic${i}.jpeg`, filename: `pic${i}.jpeg`, ext: 'jpeg'
  }));
  bigPayload.videos = []; bigPayload.links = { drive: [], video: [], attach: [] };
  enqueuePost(bigPayload, { rename: true, root: 'Pawchive' });
  await drain();
  const bigFiles = captured.slice(8).map(c => c.filename);
  eq(bigFiles[0], 'Pawchive/Kouki/2026-11-09-Emoji Title Test/001.jpeg', '123 files: first padded to 00, emoji and invalid chars cleaned');
  eq(bigFiles[9], 'Pawchive/Kouki/2026-11-09-Emoji Title Test/010.jpeg', '10th padded to 2 digits');
  eq(bigFiles[99], 'Pawchive/Kouki/2026-11-09-Emoji Title Test/100.jpeg', '100th numbered normally');
  eq(bigFiles.length, 123, '123 tasks in total');

  /* 6. No rename: keep original ?f= filenames */
  const smallPayload = JSON.parse(JSON.stringify(payload));
  smallPayload.images = smallPayload.images.slice(0, 3);
  smallPayload.videos = []; smallPayload.links = { drive: [], video: [], attach: [] };
  enqueuePost(smallPayload, { rename: false, root: '' });
  await drain();
  eq(captured.slice(131).map(c => c.filename), [
    'Kouki/2026-11-09-A steamy bath~/IMG_4566.jpeg',
    'Kouki/2026-11-09-A steamy bath~/IMG_4567.jpeg',
    'Kouki/2026-11-09-A steamy bath~/IMG_4568.jpeg'
  ], 'no rename: keep original ?f= filenames');

  /* 7. No links.txt when there are no videos/links + duplicate enqueue dedupe */
  const noLinks = JSON.parse(JSON.stringify(payload));
  noLinks.videos = []; noLinks.links = { drive: [], video: [], attach: [] };
  enqueuePost(noLinks, { rename: true, root: '' });
  await drain();
  eq(captured.length, 134, 'duplicate enqueue deduped by doneSet: 0 new tasks (134 = 8+123+3)');

  clearDone();
  enqueuePost(noLinks, { rename: true, root: '' });
  await drain();
  eq(captured.length, 139, 're-enqueue after clearing doneSet adds 5 image tasks');
  eq(globalThis.__bg.state.deduped, 5, 'dedupe count = 5');

  /* 8. Persistence: no leftover tasks in storage after the queue drains (wait for 400ms debounce) */
  await new Promise((r) => setTimeout(r, 700));
  eq((memStorage.data.pawchiveDlQueue || []).length, 0, 'no leftover tasks in storage after drain');

  /* 9. Same-name post protection: same date+title but different postId -> append [id] suffix */
  const dupA = JSON.parse(JSON.stringify(payload));
  dupA.postId = '7234424'; dupA.title = 'KEEP OUT!'; dupA.date = '2024-01-01';
  dupA.images = dupA.images.slice(0, 2); dupA.videos = []; dupA.links = { drive: [], video: [], attach: [] };
  captured.length = 0;
  enqueuePost(dupA, { rename: true, root: '' });
  await drain();
  eq(captured[0].filename, 'Kouki/2024-01-01-KEEP OUT!/1.jpeg', 'first post uses base folder');

  const dupB = JSON.parse(JSON.stringify(dupA));
  dupB.postId = '7146142';
  captured.length = 0;
  enqueuePost(dupB, { rename: true, root: '' });
  await drain();
  eq(captured[0].filename.startsWith('Kouki/2024-01-01-KEEP OUT! [7146142]/'), true, 'different post with same name gets [postId] suffix');

  // Re-running the same post -> same folder (no extra suffix)
  captured.length = 0;
  enqueuePost(dupB, { rename: true, root: '' });
  await drain();
  eq(captured.length, 0, 're-run of same post fully deduped by doneSet (0 new tasks)');
  captured.length = 0;
  clearDone();
  enqueuePost(dupB, { rename: true, root: '' });
  await drain();
  eq(captured[0].filename.startsWith('Kouki/2024-01-01-KEEP OUT! [7146142]/'), true, 'after clearing doneSet the same post keeps the same folder');

  /* 10. Queue-level dedupe: duplicate enqueue of an unfinished task keeps only one copy (while direct link is pending) */
  clearDone();
  captured.length = 0;
  dlState.hold = true;
  dlState.held.length = 0;
  const dedBefore = globalThis.__bg.state.deduped;
  enqueuePost(smallPayload, { rename: false, root: '' });
  await drain();
  const heldCount = captured.length;
  enqueuePost(smallPayload, { rename: false, root: '' });
  await drain();
  eq(globalThis.__bg.state.deduped - dedBefore, 3, 'duplicate enqueue of unfinished tasks deduped by pendingSet');
  dlState.hold = false;
  const compBefore = globalThis.__pawchiveBg.getState().completed;
  releaseHeld();
  await drain();
  eq(globalThis.__pawchiveBg.getState().completed - compBefore, 3, 'all 3 complete after release');

  /* 11.5 Transient failures retry immediately (no cooldown/backoff) and never auto-pause the queue */
  clearDone();
  captured.length = 0;
  dlState.hold = false;
  dlState.fireState = 'interrupted';   // every download attempt fails transiently
  const retriedBefore = globalThis.__pawchiveBg.getState().retried;
  const failedBefore = globalThis.__pawchiveBg.getState().failed;
  enqueuePost(smallPayload, { rename: false, root: '' });
  await drain();
  dlState.fireState = null;
  const stRetry = globalThis.__pawchiveBg.getState();
  eq(stRetry.paused, false, 'transient failures do not auto-pause the queue');
  eq(stRetry.failed - failedBefore, 3, 'all failed jobs are reported after immediate retries are exhausted');
  eq(stRetry.retried - retriedBefore, 12, 'each failed job retries immediately up to the attempt limit');
  eq(stRetry.cooldownUntil === undefined && stRetry.throttled === undefined, true, 'queue state has no cooldown or throttle fields');
  globalThis.__bg.failedJobs.length = 0;

  /* 12. Stop: clear remaining queue, completed files kept, in-flight downloads finish naturally */
  clearDone();
  captured.length = 0;
  dlState.hold = true;
  dlState.held.length = 0;
  enqueuePost(smallPayload, { rename: false, root: '' });
  await drain();
  const stopBase = captured.length;
  console.log('   [stop dbg] after drain captured:', JSON.stringify(captured.map(c => [c._id, c.filename.split('/').pop(), c.url.slice(0, 30)])), '/ held:', JSON.stringify(dlState.held), '/ queued:', globalThis.__bg.queue.length, '/ running:', globalThis.__bg.state.running);
  const stopped = globalThis.__pawchiveBg.stop();
  eq(stopped.stopped, true, 'stop() returns success');
  eq(globalThis.__bg.queue.length, 0, 'queue cleared');
  eq((memStorage.data.pawchiveDlQueue || []).length, 0, 'persisted queue cleared');
  eq(globalThis.__bg.state.queued, 0, 'queued is 0 after stop');
  dlState.hold = false;
  releaseHeld();
  await drain();
  console.log('   [stop dbg] stopBase:', stopBase, '/ captured:', captured.length, '/ completed:', globalThis.__pawchiveBg.getState().completed, '/ held:', JSON.stringify(dlState.held));
  const stStop = globalThis.__pawchiveBg.getState();
  eq(captured.length, stopBase, 'no new downloads dispatched after stop (queued tasks cancelled)');
  eq(stStop.doneCount, 2, 'the 2 in-flight downloads finish naturally');


  /* Per-post status: enqueue returns postKey, pending drops to 0 when all jobs settle */
  clearDone();
  dlState.hold = true;
  dlState.held = [];
  const trackPayload = {
    kind: 'post', postId: 'track1', author: 'A', title: 'Track', date: '2026-01-01',
    images: [
      { url: 'https://track.test/1.jpg', filename: '1.jpg', ext: 'jpg' },
      { url: 'https://track.test/2.jpg', filename: '2.jpg', ext: 'jpg' },
      { url: 'https://track.test/3.jpg', filename: '3.jpg', ext: 'jpg' }
    ],
    videos: [], media: [], attach: [], links: { drive: [], video: [], attach: [] }
  };
  const tracked = enqueuePost(trackPayload, { rename: true, root: '' });
  eq(tracked.jobs, 3, 'per-post enqueue returns jobs=3');
  eq(typeof tracked.postKey, 'string', 'per-post enqueue returns postKey');
  const ts0 = globalThis.__bg.postStats.get(tracked.postKey);
  eq([ts0.total, ts0.pending, ts0.done], [3, 3, 0], 'after enqueue the post has pending=3');
  dlState.hold = false;
  releaseHeld();
  await drain();
  const ts1 = globalThis.__bg.postStats.get(tracked.postKey);
  eq([ts1.pending, ts1.done, ts1.failed], [0, 3, 0], 'after all files finish pending=0');

  /* 13. Images only / put all images in the author ID folder */
  const imgPayload = {
    kind: 'post', service: 'patreon', userId: '1', postId: '999',
    author: 'Kouki', title: 'Only images', date: '2026-03-01',
    images: [
      { url: 'https://n1.pawchive.pw/data/b/1.jpeg?f=a1.jpeg', filename: 'a1.jpeg', ext: 'jpeg' },
      { url: 'https://n1.pawchive.pw/data/b/2.jpeg?f=a2.jpeg', filename: 'a2.jpeg', ext: 'jpeg' }
    ],
    videos: [{ url: 'https://n1.pawchive.pw/data/b/3.mp4?f=c.mp4', filename: 'c.mp4' }],
    attach: [{ url: 'https://n1.pawchive.pw/data/b/4.zip?f=z.zip', filename: 'z.zip' }],
    links: { drive: ['https://mega.nz/file/x'], video: [], attach: [] }
  };

  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: true, sameFolder: true, authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename), [
    'patreon-kouki/2026-03-01-999-1.jpeg',
    'patreon-kouki/2026-03-01-999-2.jpeg'
  ], 'images only + one folder: only images queued, folder=author ID, filenames get date-postId prefix');

  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: true, sameFolder: false });
  await drain();
  eq(captured.map(c => c.filename), [
    'Kouki/2026-03-01-Only images/1.jpeg',
    'Kouki/2026-03-01-Only images/2.jpeg'
  ], 'images only (no one-folder): still archived per post, no links.txt');

  /* 13. Pause stops everything: enqueueing while paused sends no downloads; pause state is persisted */
  clearDone();
  captured.length = 0;
  dlState.fireState = null;
  dlState.hold = false;
  globalThis.__pawchiveBg.pause();
  const beforePause = captured.length;
  enqueuePost(smallPayload, { rename: false, root: '' });
  await sleepMsWrap(150);
  eq(captured.length, beforePause, 'posts enqueued while paused do not start downloads');
  eq(globalThis.__pawchiveBg.getState().queued, 3, 'tasks stay in the queue until resume');
  eq(memStorage.data.pawchivePaused && memStorage.data.pawchivePaused.paused, true,
    'pause state is written to storage (SW restart does not auto-resume)');
  globalThis.__pawchiveBg.resume();
  await drain();
  eq(captured.length - beforePause, 3, 'queue drains after resume');
  eq(memStorage.data.pawchivePaused === undefined, true, 'pause state removed after resume');

  /* 14. Images in one folder: custom folder name */
  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: true, sameFolder: true, folderName: 'My Gallery', authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename), [
    'My Gallery/2026-03-01-999-1.jpeg',
    'My Gallery/2026-03-01-999-2.jpeg'
  ], 'custom folder name is used instead of author ID');

  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: true, sameFolder: true, folderName: 'a/b:c*?', authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename), [
    'a b c/2026-03-01-999-1.jpeg',
    'a b c/2026-03-01-999-2.jpeg'
  ], 'invalid chars in folder name become spaces (no extra levels)');

  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: true, sameFolder: true, folderName: '   ', authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename)[0], 'patreon-kouki/2026-03-01-999-1.jpeg', 'blank folder name falls back to author ID');

  /* 14b. One-folder mode no longer depends on images-only: videos also land in the author folder, links.txt gets a post prefix */
  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: false, sameFolder: true, authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename), [
    'patreon-kouki/2026-03-01-999-1.jpeg',
    'patreon-kouki/2026-03-01-999-2.jpeg',
    'patreon-kouki/2026-03-01-999-3.mp4',
    'patreon-kouki/2026-03-01-999-links.txt'
  ], 'one folder only (without images only): all files in author folder, no date subfolder, links.txt prefixed');

  // One folder + naming templates left over from older versions: one-folder still wins
  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, {
    rename: true, imagesOnly: true, sameFolder: true, naming: true,
    folderTemplate: '{author}/{date}-{title}', authorId: 'patreon-kouki'
  });
  await drain();
  eq(captured.map(c => c.filename), [
    'patreon-kouki/2026-03-01-999-1.jpeg',
    'patreon-kouki/2026-03-01-999-2.jpeg'
  ], 'one folder wins over folder template: no author/date-title subfolder');

  /* 14c. Independent image / video / attachment switches */
  const typePayload = {
    kind: 'post', service: 'patreon', userId: '1', postId: '1000',
    author: 'Kouki', title: 'Types', date: '2026-03-02',
    media: [
      { url: 'https://n1.pawchive.pw/data/b/1.jpeg?f=a1.jpeg', filename: 'a1.jpeg', ext: 'jpeg', kind: 'image' },
      { url: 'https://n1.pawchive.pw/data/b/2.mp4?f=c.mp4', filename: 'c.mp4', ext: 'mp4', kind: 'video' },
      { url: 'https://n1.pawchive.pw/data/b/3.zip?f=z.zip', filename: 'z.zip', ext: 'zip', kind: 'file' }
    ],
    images: [], videos: [], attach: [], links: { drive: [], video: [], attach: [] }
  };
  const planTypes = (opts) => globalThis.__pawchiveBg.plan(typePayload, opts);
  eq(planTypes({ downloadImages: true, downloadVideos: true, downloadAttachments: true }).planned.map(f => f.kind),
    ['image', 'video', 'file'], 'all three download types enabled plans every media kind');
  eq(planTypes({ downloadImages: true, downloadVideos: false, downloadAttachments: false }).planned.map(f => f.kind),
    ['image'], 'images only switch keeps images and drops videos and attachments');
  eq(planTypes({ downloadImages: false, downloadVideos: true, downloadAttachments: false }).planned.map(f => f.kind),
    ['video'], 'videos only switch keeps videos and drops images and attachments');
  eq(planTypes({ downloadImages: false, downloadVideos: false, downloadAttachments: true }).planned.map(f => f.kind),
    ['file'], 'attachments only switch keeps attachments and drops images and videos');
  eq(planTypes({ downloadImages: false, downloadVideos: false, downloadAttachments: false }).planned.map(f => f.kind),
    [], 'all download types disabled plans no files');

  // links.txt follows the attachment switch
  eq(planTypes({
    downloadImages: true, downloadVideos: false, downloadAttachments: true
  }).planned.map(f => f.kind), ['image', 'file'], 'attachments switch also includes attachments from media');
  const linksOnlyPayload = Object.assign({}, typePayload, {
    media: [],
    images: [{ url: 'https://n1.pawchive.pw/data/b/1.jpeg?f=a1.jpeg', filename: 'a1.jpeg', ext: 'jpeg' }],
    links: { drive: ['https://mega.nz/file/x'], video: [], attach: [] }
  });
  const linksOn = globalThis.__pawchiveBg.plan(linksOnlyPayload, {
    downloadImages: true, downloadVideos: false, downloadAttachments: true
  });
  const linksOff = globalThis.__pawchiveBg.plan(linksOnlyPayload, {
    downloadImages: true, downloadVideos: false, downloadAttachments: false
  });
  eq(linksOn.planned.map(f => f.kind), ['image', 'txt'], 'attachments switch enables links.txt');
  eq(linksOff.planned.map(f => f.kind), ['image'], 'disabling attachments also suppresses links.txt');

  // Explicit video-only enqueue downloads only the video
  clearDone();
  captured.length = 0;
  enqueuePost(typePayload, {
    rename: true, downloadImages: false, downloadVideos: true, downloadAttachments: false,
    sameFolder: true, authorId: 'patreon-kouki'
  });
  await drain();
  eq(captured.map(c => c.filename), ['patreon-kouki/2026-03-02-1000-1.mp4'],
    'video-only enqueue downloads just the video file');

  // Legacy imagesOnly option still behaves like images=true, videos=false, attachments=false
  eq(planTypes({ imagesOnly: true }).planned.map(f => f.kind), ['image'],
    'legacy imagesOnly option maps to images only');
  eq(planTypes({ imagesOnly: false }).planned.map(f => f.kind), ['image', 'video', 'file'],
    'legacy imagesOnly=false maps to all three types enabled');

  /* 15. Custom naming rules: folder templates */
  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, {
    rename: true, imagesOnly: true, naming: true,
    folderTemplate: '{authorId}/{year}-{month}/{date}-{title}', authorId: 'patreon-kouki'
  });
  await drain();
  eq(captured.map(c => c.filename), [
    'patreon-kouki/2026-03/2026-03-01-Only images/1.jpeg',
    'patreon-kouki/2026-03/2026-03-01-Only images/2.jpeg'
  ], 'folder template: multi-level folder + date/title placeholders');

  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, {
    rename: true, imagesOnly: true, naming: true,
    folderTemplate: '../{authorId}/..', authorId: 'patreon-kouki'
  });
  await drain();
  eq(captured.map(c => c.filename)[0], 'patreon-kouki/1.jpeg', 'folder template cannot escape (.. segments dropped)');

  // Template lacks post-distinguishing placeholders -> append [postId] so posts do not mix
  const imgPayload2 = JSON.parse(JSON.stringify(imgPayload));
  imgPayload2.postId = '1000';
  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload2, { rename: true, imagesOnly: true, naming: true, folderTemplate: '{authorId}', authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename)[0], 'patreon-kouki [1000]/1.jpeg', 'folder template without post placeholder gets [postId]');

  /* 16. Custom naming rules: filename templates */
  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, {
    rename: true, imagesOnly: true, naming: true,
    fileTemplate: '{date}_{postId}_{index}', authorId: 'patreon-kouki'
  });
  await drain();
  eq(captured.map(c => c.filename), [
    'Kouki/2026-03-01-Only images/2026-03-01_999_1.jpeg',
    'Kouki/2026-03-01-Only images/2026-03-01_999_2.jpeg'
  ], 'filename template: date + postId + index, extension appended');

  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: true, naming: true, fileTemplate: '{index}.{ext}', authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename)[0], 'Kouki/2026-03-01-Only images/1.jpeg', 'template with {ext} does not duplicate extension');

  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: true, naming: true, fileTemplate: '{title}', authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename), [
    'Kouki/2026-03-01-Only images/Only images-1.jpeg',
    'Kouki/2026-03-01-Only images/Only images-2.jpeg'
  ], 'template without {index}: -index appended automatically to avoid overwriting images');

  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, { rename: true, imagesOnly: true, naming: true, fileTemplate: '{name}', authorId: 'patreon-kouki' });
  await drain();
  eq(captured.map(c => c.filename), [
    'Kouki/2026-03-01-Only images/a1-1.jpeg',
    'Kouki/2026-03-01-Only images/a2-2.jpeg'
  ], 'filename template {name}: original filename without extension, plus index to avoid collisions');

  /* 17. Templates are ignored when naming rules are off */
  clearDone();
  captured.length = 0;
  enqueuePost(imgPayload, {
    rename: true, imagesOnly: true, naming: false,
    folderTemplate: '{postId}', fileTemplate: '{title}_{index}', authorId: 'patreon-kouki'
  });
  await drain();
  eq(captured.map(c => c.filename), [
    'Kouki/2026-03-01-Only images/1.jpeg',
    'Kouki/2026-03-01-Only images/2.jpeg'
  ], 'naming rules unchecked: templates ignored, default naming used');

  /* 18. v1.9 incremental: a fully downloaded post is recorded per author */
  clearDone();
  const dlBefore = globalThis.__pawchiveBg.getState().downloadedPosts;
  const incPayload = {
    kind: 'post', pageUrl: 'https://pawchive.pw/patreon/user/1/post/900001?utm=1',
    postId: '900001', service: 'patreon', author: 'Incremental Author', title: 'Incremental Post', date: '2026-04-01',
    images: [
      { url: 'https://inc.test/1.jpg', filename: '1.jpg', ext: 'jpg' },
      { url: 'https://inc.test/2.jpg', filename: '2.jpg', ext: 'jpg' }
    ],
    videos: [], media: [], attach: [], links: { drive: [], video: [], attach: [] }
  };
  const incRes = enqueuePost(incPayload, { rename: true, imagesOnly: true, authorId: 'patreon-inc-author' });
  await drain();
  eq(incRes.jobs, 2, 'incremental test post queues 2 images');
  eq(globalThis.__pawchiveBg.getState().downloadedPosts, dlBefore + 1, 'completed post recorded in downloadedPosts');
  await new Promise((r) => setTimeout(r, 900));
  const rec = (memStorage.data.pawchiveDonePosts || {})['patreon-inc-author'] || {};
  const hit = rec['https://pawchive.pw/patreon/user/1/post/900001'];
  eq(!!hit && hit.postId === '900001' && hit.full === false, true, 'done post persisted per author with normalized URL and images-only flag');

  /* 19. v1.9 failed items: list with reason + retry failed re-queues and completes */
  clearDone();
  captured.length = 0;
  dlState.zeroBytes = true;
  fetchState.mode = '404';
  const failPayload = {
    kind: 'post', pageUrl: 'https://pawchive.pw/patreon/user/2/post/900002',
    postId: '900002', service: 'patreon', author: 'Retry Author', title: 'Retry Post', date: '2026-04-02',
    images: [{ url: 'https://retry.test/1.jpg', filename: '1.jpg', ext: 'jpg' }],
    videos: [], media: [], attach: [], links: { drive: [], video: [], attach: [] }
  };
  enqueuePost(failPayload, { rename: true, imagesOnly: true, authorId: 'patreon-retry-author' });
  await drain();
  const stFail = globalThis.__pawchiveBg.getState();
  eq(stFail.failedCount, 1, 'failed job is exposed via failedCount');
  eq((memStorage.data.pawchiveFailedJobs || []).length, 1, 'failed jobs are persisted to storage');
  eq(stFail.failedJobs.length, 1, 'failedJobs exposes the failed item');
  eq(/1\.jpg$/.test(stFail.failedJobs[0].filename), true, 'failed item carries the target filename');
  eq(String(stFail.failedJobs[0].error || '').length > 0, true, 'failed item carries the error reason');
  dlState.zeroBytes = false;
  fetchState.mode = 'ok';
  const doneBeforeRetry = globalThis.__pawchiveBg.getState().doneCount;
  const retryRes = globalThis.__pawchiveBg.retryFailed();
  eq(retryRes.retried, 1, 'retryFailed re-queues the failed job');
  await drain();
  const stAfterRetry = globalThis.__pawchiveBg.getState();
  eq(stAfterRetry.doneCount, doneBeforeRetry + 1, 'retried job completes');
  eq(stAfterRetry.failedCount, 0, 'failed list clears after retry');
  eq((memStorage.data.pawchiveFailedJobs || []).length, 0, 'persisted failed list clears after retry');

  /* 20. v1.9.5 dry-run planning leaves queue/folders untouched and matches real enqueue naming */
  clearDone();
  captured.length = 0;
  const planPayload = {
    kind: 'post', pageUrl: 'https://pawchive.pw/patreon/user/1/post/900003',
    postId: '900003', service: 'patreon', author: 'Plan Author', title: 'Plan Post', date: '2026-04-03',
    images: [{ url: 'https://plan.test/1.jpg', filename: '1.jpg', ext: 'jpg' }],
    videos: [{ url: 'https://plan.test/2.mp4', filename: '2.mp4', ext: 'mp4' }],
    media: [], attach: [{ url: 'https://plan.test/a.zip', filename: 'a.zip', ext: 'zip' }],
    links: { drive: [], video: [], attach: [] }
  };
  const planOpts = { rename: true, imagesOnly: false, sameFolder: true, folderName: 'Plan Folder', authorId: 'patreon-plan-author' };
  const queuedBeforePlan = globalThis.__pawchiveBg.getState().queued;
  const plan = globalThis.__pawchiveBg.plan(planPayload, planOpts);
  eq(plan.ok, true, 'planPost returns ok');
  eq(plan.jobs, 3, 'planPost counts image, video and attachment jobs');
  eq(plan.folder, 'Plan Folder', 'planPost resolves same-folder path using author/custom folder only');
  eq(plan.planned.map((f) => f.filename.split('/').slice(0, -1).join('/')), [
    'Plan Folder', 'Plan Folder', 'Plan Folder'
  ], 'planPost lists target filenames without date/post subfolders in same-folder mode');
  eq(plan.planned.every((f) => f.filename.split('/').length === 2), true, 'planPost filenames stay one level under the author folder');
  eq(globalThis.__pawchiveBg.getState().queued, queuedBeforePlan, 'planPost does not enqueue jobs');
  eq(captured.length, 0, 'planPost does not start downloads');
  const enqRes = enqueuePost(planPayload, Object.assign({}, planOpts, { skipDone: false }));
  await drain();
  eq(captured.map((c) => c.filename), plan.planned.map((f) => f.filename), 'planPost filenames match the real download filenames');
  eq(enqRes.jobs, 3, 'real enqueue after planning queues the same jobs');

  /* 21. v1.9.5 exported manifest describes scope, options, totals and planned files */
  const manifestOut = globalThis.__pawchiveBg.buildManifest({
    scanId: 'scan-1', scope: 'selected', authorId: 'patreon-plan-author', author: 'Plan Author',
    createdAt: new Date(2026, 3, 3, 12, 34, 56).getTime(),
    options: planOpts,
    totals: { posts: 1, files: 3, images: 1, videos: 1, attachments: 1, txt: 0, skipped: 0, failed: 0 },
    posts: [{ url: planPayload.pageUrl, title: 'Plan Post', date: '2026-04-03', folder: plan.folder, total: 3, files: plan.planned }]
  });
  const manifest = JSON.parse(manifestOut.text);
  eq(manifestOut.filename, 'pawchive-download-list-patreon-plan-author-20260403-123456.json', 'manifest filename carries author and timestamp');
  eq(manifest.generator, 'Pawchive Downloader', 'manifest carries generator');
  eq(manifest.scope, 'selected', 'manifest carries scan scope');
  eq(manifest.summary.files, 3, 'manifest summary carries total file count');
  eq(manifest.posts.length, 1, 'manifest lists planned posts');
  eq(manifest.posts[0].files.map((f) => f.kind), ['image', 'video', 'txt'], 'manifest lists file kinds in order');
  eq(manifest.posts[0].files[0].filename, plan.planned[0].filename, 'manifest lists target filenames');
  eq(manifest.options.downloadImages, true, 'manifest carries downloadImages option');
  eq(manifest.options.downloadVideos, true, 'manifest carries downloadVideos option');
  eq(manifest.options.downloadAttachments, true, 'manifest carries downloadAttachments option');

  /* 22. v1.9.9 recovery: onInstalled re-injects content scripts into open pawchive tabs, errors are contained */
  const injected = [];
  const injectedCss = [];
  let queried = null;
  globalThis.chrome.tabs = {
    query: async (q) => { queried = q; return [{ id: 11 }, { id: 22 }, { id: 33 }]; }
  };
  globalThis.chrome.scripting = {
    executeScript: async (opts) => {
      if (opts.target.tabId === 22) throw new Error('discarded tab');
      injected.push(opts);
    },
    insertCSS: async (opts) => { injectedCss.push(opts); }
  };
  installedListeners.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 20));
  eq(injected.map((o) => o.target.tabId), [11, 33], 'onInstalled injects into open tabs and skips failed tabs');
  eq(injected[0].files, ['lang.js', 'content/content.js'], 'onInstalled injects language helper before content script');
  eq(injectedCss.map((o) => o.target.tabId), [11, 33], 'onInstalled also inserts selection styles');
  eq(!!queried && queried.url.includes('https://pawchive.pw/*') && queried.url.includes('https://*.pawchive.pw/*'), true, 'onInstalled only targets pawchive tabs');
  let errResponse = null;
  const badMsg = { type: 'pawchiveEnqueue', payload: { kind: 'post', get postId() { throw new Error('boom'); } }, options: { rename: true } };
  globalThis.chrome.runtime.onMessage.listeners.forEach((fn) => { fn(badMsg, {}, (r) => { errResponse = r; }); });
  eq(!!errResponse && errResponse.ok === false && /boom/.test(errResponse.error || ''), true, 'background message handler contains exceptions and responds with an error');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('TEST FATAL', e); process.exit(1); });
