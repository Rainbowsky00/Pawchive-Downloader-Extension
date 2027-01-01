/**
 * Pawchive Downloader - content script
  * Responsibilities: parse the current post page (author/title/date/original files/videos/body links) and crawl all posts of an author page.
  * Only collects hrefs of a.fileThumb (original files), skipping lazy-loaded img thumbnails (img.pawchive.pw/thumbnail).
 */
(() => {
  'use strict';

  // Guard against duplicate injection: the background and popup may re-inject this
  // script into tabs that were open before an extension update or reload.
  if (globalThis.__pawchiveContentLoaded) return;
  globalThis.__pawchiveContentLoaded = true;

  const T = (zh, en) => (globalThis.PawLang ? PawLang.pick(zh, en) : en);

  /* ---------------- Basic helpers ---------------- */

  const VIDEO_EXT_RE = /\.(mp4|m4v|webm|mov|mkv|avi|wmv|flv|mpg|mpeg|mpe|ts|3gp|ogv|m2ts|vob)$/i;
  const IMG_EXT_RE = /\.(jpe?g|png|gif|webp|bmp|ico|tiff?|apng|jfif|avif|heic|heif|svg)$/i;

  // Common attachment extensions (non-image/video files in the Downloads area or body)
  const FILE_EXT = [
    'zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'zst',
    'pdf', 'psd', 'psb', 'psdt', 'ai', 'eps', 'abr', 'pat', 'tpl',
    'clip', 'csp', 'sai', 'kra', 'xcf', 'procreate', 'blend', 'max', 'c4d',
    'fbx', 'obj', 'stl', 'ztl', 'swf', 'unitypackage',
    'txt', 'md', 'json', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
    'epub', 'mobi', 'azw3', 'cba', 'cbz', 'cbr', 'cb7', 'torrent', 'apk', 'ipa',
    'exe', 'msi', 'dmg', 'iso', 'wav', 'mp3', 'flac', 'm4a', 'ogg', 'opus', 'aac', 'aiff'
  ];

  // Explicit cloud drive / file transfer keywords (matched against host + path)
  const DRIVE_STRONG = [
    'dropbox', 'googledrive', 'drive.google', 'docs.google', 'mega.nz', 'mega.io',
    'terabox', '1drv', 'onedrive', 'sharepoint', 'pikpak', 'synology', 'quickconnect',
    'pcloud', 'mediafire', 'gofile', 'pixeldrain', 'wetransfer', 'we.tl', 'zippyshare',
    'sendspace', '4shared', 'megaup', 'krakenfiles', 'box.com', 'mirrobox', 'nephobox',
    'momerybox', 'tibibox', 'freeterabox', '1024tera', 'teraboxapp', 'bunkr', 'cyberdrop',
    'erome', 'catbox', 'litterbox', 'hitfile', 'nitroflare', 'rapidgator', 'turbobit',
    'fembed', 'streamtape', 'dood.', 'apkadmin', 'modsbase'
  ];
  // Generic keywords: a host containing any of these may be a cloud drive (lenient by design)
  const DRIVE_GENERIC = ['drive', 'pan.', 'disk', 'cloud', 'storage', 'nas', 'mega', 'sync', 'transfer', 'upload', 'file.'];
  // Common social / non-site hosts excluded from generic matching
  const SOCIAL_EXCLUDE = [
    'google.com', 'youtube', 'youtu.be', 'twitter.com', 'x.com', 't.me', 'telegram',
    'discord', 'reddit', 'patreon', 'fanbox', 'pixiv', 'fantia', 'github', 'gitlab',
    'linktr.ee', 'ko-fi', 'gumroad', 'boosty', 'subscribestar', 'onlyfans', 'instagram',
    'facebook', 'vk.com', 'theporndude', 'furaffinity', 'inkbunny', 'deviantart',
    'artstation', 'toyhou.se', 'bluesky', 'bsky.app', 'twitch', 'picarto', 'streamlabs'
  ];

  function absUrl(href, base) {
    if (!href) return '';
    try { return new URL(href, base).href; } catch (e) { return ''; }
  }

  /* Filename / extension parsing
    * Site data-plane links come in three shapes:
    *   t2.pawchive.pw/f/<hash>/<name>.jpg?e=..&s=.. (temporary signed URL, with extension)
    *   n2.pawchive.pw/data/<..>/<hash>.zip?f=<name>.zip (permanent, path includes extension)
    *   t1.pawchive.pw/d/<hash>/793461984.mp4?e=..&s=.. (short-lived direct link)
    * Paths may also have no extension at all, with the real name only in ?f=, so everything goes through effectiveName().
   */

  function nameFromQuery(u) {
    try {
      const f = new URL(u).searchParams.get('f');
      return f ? decodeURIComponent(f) : '';
    } catch (e) { return ''; }
  }

  function pathName(u) {
    try {
      const seg = new URL(u).pathname.split('/').filter(Boolean);
      return seg.length ? decodeURIComponent(seg[seg.length - 1]) : '';
    } catch (e) { return ''; }
  }

  function fileExtOf(name) {
    const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || '').trim());
    return m ? m[1].toLowerCase() : '';
  }

  function cleanHint(h) {
    return String(h || '').replace(/\s+/g, ' ').replace(/^\s*download\s+/i, '').trim();
  }

  // Link text is often the whole body; only trust hints that look like a filename
  function looksLikeFilename(s) {
    const t = cleanHint(s);
    return !!t && t.length <= 180 && !!fileExtOf(t) && !/[\r\n\t]/.test(t) && t.split(' ').length <= 6;
  }

  // Authoritative filename: download attribute / link text > ?f= parameter > last path segment
  function effectiveName(u, hint) {
    if (looksLikeFilename(hint)) return cleanHint(hint);
    const q = nameFromQuery(u);
    if (q) return q;
    const p = pathName(u);
    if (p) return p;
    return cleanHint(hint);
  }

  // Extension detection prefers ?f=: /data/ links may have no extension in the path
  function extProbe(u) {
    return nameFromQuery(u) || pathName(u);
  }

  function isVideoUrl(u) { return VIDEO_EXT_RE.test(extProbe(u)); }
  function isImageUrl(u) { return IMG_EXT_RE.test(extProbe(u)); }
  function isFileExt(name) { return FILE_EXT.indexOf(fileExtOf(name)) >= 0; }

  function urlPathname(u) {
    try { return new URL(u).pathname; } catch (e) { return u || ''; }
  }

  function urlFilename(u) {
    return effectiveName(u);
  }

  function urlExt(u, fallback) {
    const e = fileExtOf(effectiveName(u));
    return e || (fallback || 'jpg');
  }

  function isSiteHost(host) {
    return host === 'pawchive.pw' || /\.pawchive\.pw$/i.test(host);
  }

  // Site data plane: n*/data permanent files, t*/f signed files, t*/d short-lived direct links
  function isDataUrl(u) {
    try {
      const url = new URL(u);
      return isSiteHost(url.hostname.toLowerCase()) && /^\/(data|f|d)\//.test(url.pathname);
    } catch (e) { return false; }
  }

  function isPermanentUrl(u) {
    try { return /^\/data\//.test(new URL(u).pathname); } catch (e) { return false; }
  }

  function classifyLink(u) {
    let host = '', path = '';
    try {
      const url = new URL(u);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      host = url.hostname.toLowerCase();
      path = (url.pathname + url.search).toLowerCase();
    } catch (e) { return null; }
    // Direct video links (including the site data plane) are classified first
    if (isVideoUrl(u)) return 'video';
    // Other files on the site data plane = attachments (images are classified later by extension)
    if (isDataUrl(u)) return 'file';
    if (isSiteHost(host)) return null;
    const hay = host + path;
    if (DRIVE_STRONG.some((k) => hay.includes(k))) return 'drive';
    const isSocial = SOCIAL_EXCLUDE.some((k) => host.includes(k));
    if (!isSocial && DRIVE_GENERIC.some((k) => host.includes(k))) return 'drive';
    return null;
  }

  /* ---------------- Post parsing ---------------- */

  function pickTitle(section) {
    const h1 = section.querySelector('.post__title');
    if (!h1) return '';
    const spans = Array.from(h1.querySelectorAll('span')).map((s) => s.textContent.trim()).filter(Boolean);
    // Skip platform suffix spans such as "(Patreon)"
    const real = spans.find((t) => !/^\(.+\)$/.test(t));
    return real || h1.textContent.trim() || '';
  }

  function normalizeDate(text) {
    if (!text) return '';
    const m = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
  }

  // Extract links from a rich-text container (<a href> + bare links in text) and classify them
  function extractLinks(container, pageUrl) {
    const out = { drive: [], video: [], attach: [] };
    if (!container) return out;
    const seen = new Set();
    const push = (rawUrl, label) => {
      const u = String(rawUrl || '').trim().replace(/[)\]}>,.;!'"]+$/, '');
      if (!u || !/^https?:\/\//i.test(u) || seen.has(u)) return;
      seen.add(u);
      const name = effectiveName(u, label);
      const kind = classifyLink(u);
      if (kind === 'drive') out.drive.push(u);
      else if (kind === 'video') out.video.push({ url: u, filename: name });
      else if (kind === 'file') out.attach.push({ url: u, filename: name });
      else if (kind === null && (isFileExt(name) || isFileExt(pathName(u)))) {
        // External direct attachment links (archives / documents / project files, etc.)
        out.attach.push({ url: u, filename: name });
      }
    };
    container.querySelectorAll('a[href]').forEach((a) => push(
      absUrl(a.getAttribute('href'), pageUrl),
      a.getAttribute('download') || a.textContent
    ));
    // Bare links in the text
    const text = container.textContent || '';
    const re = /https?:\/\/[^\s<>"'（）【】]+/gi;
    let m;
    while ((m = re.exec(text)) !== null) push(m[0]);
    // Inline <video>
    container.querySelectorAll('video').forEach((v) => {
      const src = v.currentSrc || v.src || (v.querySelector('source') && v.querySelector('source').src);
      if (src && /^https?:/i.test(src) && !seen.has(src)) {
        seen.add(src);
        out.video.push({ url: src, filename: urlFilename(src) });
      }
    });
    return out;
  }

  function parsePost(doc, pageUrl) {
    const section = doc.querySelector('section#page.site-section--post') || doc.querySelector('section.site-section--post#page');
    if (!section) return null;

    const author = ((section.querySelector('.post__user-name') || {}).textContent || '').trim()
      || (doc.querySelector('meta[name="artist_name"]') || {}).content || '';

    const title = pickTitle(section);

    const published = (doc.querySelector('meta[name="published"]') || {}).content
      || ((section.querySelector('.post__published') || {}).textContent || '');
    const date = normalizeDate(published);

    // Download list assembly order:
    //   1. Downloads area (.post__attachments): authoritative site links, registered first so dedupe prefers permanent URLs
    //   2. Files area (href of a.fileThumb is the original file)
    //   3. Inline original images in the body
    //   4. Attachment / cloud drive / video links in the body
    //   5. Attachments merged at the end (numbered images/videos first, which feels more natural)
    const images = [];
    const videos = [];
    const media = [];          // Media in page order (images+videos+attachments mixed), numbered uniformly when renaming
    const attach = [];
    const byKey = new Map();   // filename -> entry: dedupe and prefer permanent URLs

    const nameKey = (url, name) => {
      const n = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
      return n.length > 2 ? 'n:' + n : 'u:' + url;
    };

    // The same file may appear in both the Downloads area (/data/ permanent) and Files area (/f/ temporary signed).
    // Dedupe keeps the permanent URL so a restored queue does not lose files after signatures expire.
    const upgradeUrl = (entry, url) => {
      if (!entry || !url || entry.url === url) return;
      if (!isPermanentUrl(entry.url) && isPermanentUrl(url)) entry.url = url;
    };

    const kindOf = (url, name) => {
      const n = String(name || '');
      if (isVideoUrl(url) || VIDEO_EXT_RE.test(n)) return 'video';
      if (isImageUrl(url) || IMG_EXT_RE.test(n)) return 'image';
      return 'file';
    };

    // Register a file: dedupe by filename and route by kind
    function addFile(url, hintName, extra) {
      if (!url || !/^https?:\/\//i.test(url)) return null;
      const name = effectiveName(url, hintName) || pathName(url);
      const key = nameKey(url, name);
      const existed = byKey.get(key);
      if (existed) {
        upgradeUrl(existed, url);
        if (extra && extra.password && !existed.password) existed.password = extra.password;
        return existed;
      }
      const kind = kindOf(url, name);
      const ext = fileExtOf(name) || urlExt(url, kind === 'video' ? 'mp4' : kind === 'image' ? 'jpg' : 'bin');
      const entry = { url, filename: name, ext, kind };
      if (extra && extra.password) entry.password = extra.password;
      byKey.set(key, entry);
      media.push(entry);
      if (kind === 'video') videos.push(entry);
      else if (kind === 'image') images.push(entry);
      else attach.push(entry);
      return entry;
    }

    // 1. Downloads area: a.post__attachment-link inside .post__attachments
    //    Archives may carry an extraction password (li[data-archive-password] or injected .archive-lock__password)
    const pendingAttach = [];
    const seenAtt = new Set();
    section.querySelectorAll('.post__attachments a[href], .post__attachment a[href]').forEach((a) => {
      const url = absUrl(a.getAttribute('href'), pageUrl);
      if (!url || seenAtt.has(url)) return;
      seenAtt.add(url);
      const name = effectiveName(url, a.getAttribute('download') || a.textContent);
      const li = a.closest('li[data-archive-password], li[data-archive]') || a.closest('li');
      let password = '';
      if (li) {
        password = li.getAttribute('data-archive-password') || '';
        if (!password) {
          const code = li.querySelector('.archive-lock__password');
          if (code) password = (code.textContent || '').trim();
        }
      }
      pendingAttach.push({ url, name, password });
    });

    // 2. Files area: href of a.fileThumb is the original image/video (some services lack .post__files; fall back to global lookup)
    let fileScope = section.querySelectorAll('.post__files a.fileThumb');
    if (!fileScope.length) fileScope = section.querySelectorAll('a.fileThumb');
    fileScope.forEach((a) => {
      addFile(absUrl(a.getAttribute('href'), pageUrl), a.getAttribute('download'), null);
    });

    // 3. Inline original images in the body (skip img.pawchive.pw thumbnails and site static assets)
    section.querySelectorAll('.post__content img').forEach((img) => {
      const src = img.getAttribute('data-src') || img.getAttribute('src') || '';
      if (!/^https?:\/\//i.test(src)) return;
      let host = '';
      try { host = new URL(src).hostname.toLowerCase(); } catch (e) { return; }
      if (isSiteHost(host) && (!isDataUrl(src) || host.startsWith('img.'))) return;
      // Prefer the wrapping <a> when it points to the original image
      const link = img.closest('a[href]');
      const href = link ? absUrl(link.getAttribute('href'), pageUrl) : '';
      const target = (href && (isDataUrl(href) || isImageUrl(href) || isVideoUrl(href))) ? href : src;
      addFile(target, img.getAttribute('alt'), null);
    });

    // 4. Links in the body: cloud drives / direct video links / attachments
    const links = extractLinks(section.querySelector('.post__content'), pageUrl);

    // 5. Attachments merged at the end: Downloads area first, then external attachment links in the body
    pendingAttach.forEach((it) => addFile(it.url, it.name, { password: it.password }));
    links.attach.forEach((it) => addFile(it.url, it.filename, null));

    return {
      kind: 'post',
      pageUrl,
      service: section.dataset.service || '',
      userId: section.dataset.user || '',
      postId: section.dataset.id || '',
      author,
      title,
      date,
      images,
      videos,
      media,
      attach,
      links
    };
  }

  /* ---------------- List page scanning (author page / posts page) ---------------- */

  // Whether the date falls inside the closed range [from, to]; empty from/to means unbounded on that side.
  // YYYY-MM-DD strings compare directly lexicographically.
  function inDateRange(date, from, to) {
    if (!from && !to) return true;
    if (!date) return false;          // A range is set but the post has no date -> treat as out of range
    if (from && date < from) return false;
    if (to && date > to) return false;
    return true;
  }

  // Filter post cards by date during listing (avoids fetching out-of-range posts).
  // earlyStop: every card on the page has a date and all are older than the start date -> site pages newest-first, stop early.
  function filterCardsByDate(cards, from, to) {
    const kept = [];
    let dated = 0;
    let older = 0;
    for (const c of cards) {
      if (!c.date) { kept.push(c); continue; }   // Keep undated cards; verify again on the post page
      dated++;
      if (inDateRange(c.date, from, to)) kept.push(c);
      else if (from && c.date < from) older++;
    }
    const earlyStop = !!(from && dated > 0 && dated === older && kept.length === 0);
    return { kept, earlyStop };
  }


  // Author identifier: service-authorId (e.g. fanbox-creator)
  // With htmx navigation the <head> meta may still hold the previous page value, so prefer the current URL for service
  // and the visible user header for the author; meta is only a fallback.
  function makeAuthorId(doc, pageUrl) {
    const meta = (name) => {
      const el = doc.querySelector(`meta[name="${name}"]`);
      return el ? (el.getAttribute('content') || '').trim() : '';
    };
    let service = '';
    try { service = new URL(pageUrl).pathname.split('/').filter(Boolean)[0] || ''; } catch (e) { /* ignore */ }
    if (!service) service = meta('service');

    let name = '';
    const header = doc.querySelector('.user-header__name, h1.site-section__heading');
    if (header) {
      const nameEl = header.querySelector('[itemprop="name"]');
      name = ((nameEl || header).textContent || '').trim();
    }
    if (!name) name = meta('artist_name');
    if (!name) name = meta('id');
    const clean = (s) => String(s || '')
      .replace(/[\\/:*?"<>|]/g, ' ')
      .replace(/\s+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '');
    return (clean(service) || 'pawchive') + '-' + (clean(name) || 'unknown');
  }

  function scanPage() {
    const payload = parsePost(document, location.href);
    if (payload) return { kind: 'post', payload };

    const cards = Array.from(document.querySelectorAll('article.post-card')).map((card) => {
      const a = card.querySelector('a[href*="/post/"]');
      const t = card.querySelector('.timestamp');
      return {
        url: a ? absUrl(a.getAttribute('href'), location.href) : '',
        title: ((card.querySelector('.post-card__header') || {}).textContent || '').trim(),
        date: t ? normalizeDate(t.getAttribute('datetime') || t.textContent || '') : '',
        attachments: ((((card.querySelector('.post-card__footer') || {}).textContent || '').match(/(\d+)\s*attachments?/i) || [])[1]) || ''
      };
    }).filter((c) => c.url);

    if (cards.length) {
      // Pagination: maximum ?o=N offset found in .paginator
      let maxOffset = 0;
      document.querySelectorAll('.paginator a[href*="o="]').forEach((a) => {
        try {
          const o = parseInt(new URL(absUrl(a.getAttribute('href'), location.href)).searchParams.get('o'), 10);
          if (Number.isFinite(o) && o > maxOffset) maxOffset = o;
        } catch (e) { /* ignore */ }
      });
      return {
        kind: 'cards',
        url: location.href,
        cards,
        maxOffset,
        authorId: makeAuthorId(document, location.href),
        selection: { on: sel.on, count: sel.urls.size }
      };
    }
    return { kind: 'other', url: location.href };
  }

  /* ---------------- In-page selection (selection mode) ----------------
    * A checkbox appears on the top-left of each post card; the floating bar at bottom-right handles select all/clear/start/stop.
    * Selections are stored per author in sessionStorage, so they survive htmx navigation and full reloads.
   */


  const SEL_STORE_KEY = 'pwdlSelection';
  const SEL_MODE_KEY = 'pwdlSelecting';

  const sel = {
    on: false,
    urls: new Set(),
    busy: false,
    bar: null,
    log: null,
    observer: null,
    syncTimer: null,
    decorated: false
  };

  let progressSink = null;   // Progress outlet for the in-page bar (visible even after the popup closes)

  function authorKey() {
    try { return makeAuthorId(document, location.href); } catch (e) { return location.pathname; }
  }

  function selStorageKey() { return SEL_STORE_KEY + ':' + authorKey(); }

  function loadSelection() {
    try {
      const raw = sessionStorage.getItem(selStorageKey());
      const arr = raw ? JSON.parse(raw) : [];
      sel.urls = new Set(Array.isArray(arr) ? arr.filter((u) => typeof u === 'string') : []);
    } catch (e) { sel.urls = new Set(); }
  }

  function saveSelection() {
    try { sessionStorage.setItem(selStorageKey(), JSON.stringify([...sel.urls])); } catch (e) { /* ignore */ }
  }

  function cardEls() {
    return Array.from(document.querySelectorAll('article.post-card'));
  }

  function cardUrlOf(card) {
    const a = card.querySelector('a[href*="/post/"]');
    return a ? cleanPostUrl(a.getAttribute('href'), location.href) : '';
  }

  function cardDateOf(card) {
    const t = card.querySelector('.timestamp');
    return t ? normalizeDate(t.getAttribute('datetime') || t.textContent || '') : '';
  }

  function pageMaxOffset() {
    let max = 0;
    document.querySelectorAll('.paginator a[href*="o="]').forEach((a) => {
      try {
        const o = parseInt(new URL(absUrl(a.getAttribute('href'), location.href)).searchParams.get('o'), 10);
        if (Number.isFinite(o) && o > max) max = o;
      } catch (e) { /* ignore */ }
    });
    return max;
  }

  async function savedOptions() {
    try {
      const got = await chrome.storage.local.get('options');
      return (got && got.options) || {};
    } catch (e) { return {}; }
  }

  function setCardState(card, on) {
    card.classList.toggle('is-sel', !!on);
    const cb = card.querySelector('.pwdl-box input');
    if (cb) cb.checked = !!on;
    const txt = card.querySelector('.pwdl-box .pwdl-txt');
    if (txt) txt.textContent = on ? T('已选', 'Selected') : T('选择', 'Select');
  }

  function toggleUrl(url, on) {
    if (on) sel.urls.add(url); else sel.urls.delete(url);
    cardEls().forEach((c) => { if (cardUrlOf(c) === url) setCardState(c, on); });
    saveSelection();
    updateBar();
  }

  function decorateCard(card) {
    if (card.dataset.pwdlReady === '1') return;
    const url = cardUrlOf(card);
    if (!url) return;
    card.dataset.pwdlReady = '1';
    card.classList.add('pwdl-card');
    const box = document.createElement('span');
    box.className = 'pwdl-box';
    box.setAttribute('role', 'button');
    box.title = T('勾选后加入下载队列', 'Tick to add this post');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.tabIndex = -1;
    const txt = document.createElement('span');
    txt.className = 'pwdl-txt';
    box.append(cb, txt);
    const guard = (e) => { e.preventDefault(); e.stopPropagation(); };
    box.addEventListener('mousedown', guard);
    box.addEventListener('click', (e) => {
      guard(e);
      toggleUrl(url, !sel.urls.has(url));
    });
    // Put it at the start of the card next to the <a> (outside the link to avoid accidental navigation)
    card.insertBefore(box, card.firstChild);
    setCardState(card, sel.urls.has(url));
  }

  function syncCards() {
    cardEls().forEach((card) => {
      decorateCard(card);
      const url = cardUrlOf(card);
      if (url) setCardState(card, sel.urls.has(url));
    });
    updateBar();
  }

  function scheduleSync() {
    if (sel.syncTimer) return;
    sel.syncTimer = setTimeout(() => {
      sel.syncTimer = null;
      if (sel.on) syncCards();
    }, 120);
  }

  function observeCards() {
    if (sel.observer || !document.body) return;
    sel.observer = new MutationObserver((muts) => {
      if (!sel.on) return;
      for (const m of muts) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches && (node.matches('article.post-card') || node.querySelector('article.post-card'))) {
            scheduleSync();
            return;
          }
        }
      }
    });
    sel.observer.observe(document.body, { childList: true, subtree: true });
  }

  function disconnectObserver() {
    if (sel.observer) { try { sel.observer.disconnect(); } catch (e) { /* ignore */ } }
    sel.observer = null;
  }

  function barLog(line) {
    if (!sel.log || !line) return;
    sel.log.textContent = (sel.log.textContent ? sel.log.textContent + '\n' : '') + line;
    const lines = sel.log.textContent.split('\n');
    if (lines.length > 40) sel.log.textContent = lines.slice(-40).join('\n');
    sel.log.scrollTop = sel.log.scrollHeight;
  }

  function formatBarLine(msg) {
    switch (msg.phase) {
      case 'list': return T(`[列表] 第 ${msg.page}/${msg.pages} 页`, `[list] page ${msg.page}/${msg.pages}`);
      case 'listExtend': return T('[列表] 追加下一页', '[list] extending');
      case 'listError': return T(`[列表] 抓取失败：${msg.url}`, `[list] failed: ${msg.url}`);
      case 'listed': return T(`[列表] 已加载 ${msg.count} 个帖子`, `[list] ${msg.count} posts loaded`);
      case 'scan': return T(`[扫描] 第 ${msg.index}/${msg.total} 帖：${msg.url}`, `[scan] post ${msg.index}/${msg.total}: ${msg.url}`);
      case 'scanPost': return T(`[扫描] 第 ${msg.index}/${msg.total} 帖：${msg.jobs} 个文件`, `[scan] post ${msg.index}/${msg.total}: ${msg.jobs} files`);
      case 'scanned': return T(`[扫描完成] ${msg.posts} 帖，${msg.files} 个文件`, `[scan complete] ${msg.posts} posts, ${msg.files} files`);
      case 'post': return T(`[帖子] ${msg.index}/${msg.total}`, `[post] ${msg.index}/${msg.total}`);
      case 'postQueued': return T(`[帖子] ${msg.index}/${msg.total}：入队 ${msg.jobs} 个文件`, `[post] ${msg.index}/${msg.total}: ${msg.jobs} files queued`);
      case 'postWait': return T(`[下载] 第 ${msg.index}/${msg.total} 帖：剩余 ${msg.pending} 个`, `[download] ${msg.index}/${msg.total}: ${msg.pending} left`);
      case 'skip': return msg.already ? T(`[跳过] 已下载：${msg.url}`, `[skip] already downloaded: ${msg.url}`) : T(`[跳过] ${msg.url}`, `[skip] ${msg.url}`);
      case 'postError': return T(`[失败] ${msg.url}（${msg.message}）`, `[failed] ${msg.url} (${msg.message})`);
      case 'retry': return T(`[重试] ${msg.url}`, `[retry] ${msg.url}`);
      case 'done': {
        let s = T(`[完成] 成功 ${msg.posts} 帖`, `[done] ${msg.posts} posts`);
        if (msg.failed) s += T(`，失败 ${msg.failed}`, `, ${msg.failed} failed`);
        if (msg.skipped) s += T(`，跳过 ${msg.skipped}`, `, ${msg.skipped} skipped`);
        if (msg.cancelled) s += T('（已停止）', ' (stopped)');
        return s;
      }
      default: return '';
    }
  }

  function onCrawlProgress(msg) {
    if (!sel.on || !sel.bar) return;
    const line = formatBarLine(msg);
    if (line) barLog(line);
    if (msg.phase === 'done') {
      sel.busy = false;
      const stop = sel.bar.querySelector('[data-act="stop"]');
      if (stop) stop.style.display = 'none';
      updateBar();
    }
  }

  function updateBar() {
    if (!sel.bar) return;
    const count = sel.urls.size;
    const num = sel.bar.querySelector('[data-pwdl-count]');
    if (num) num.textContent = String(count);
    const sub = sel.bar.querySelector('[data-pwdl-sub]');
    if (sub) sub.textContent = T(` / 本页 ${cardEls().length}`, ` / ${cardEls().length} on page`);
    const start = sel.bar.querySelector('[data-act="start"]');
    if (start) {
      start.textContent = count ? T(`开始下载 (${count})`, `Start (${count})`) : T('开始下载', 'Start');
      start.disabled = !count || sel.busy;
    }
  }

  function mountBar() {
    if (sel.bar) return;
    const bar = document.createElement('div');
    bar.className = 'pwdl-bar';
    bar.innerHTML = [
      '<div class="pwdl-hd">',
      `<span>${T('选择要下载的帖子', 'Select posts')}</span>`,
      `<button class="pwdl-x" type="button" data-act="exit" title="${T('退出勾选模式', 'Exit selection mode')}">✕</button>`,
      '</div>',
      '<div class="pwdl-bd">',
      `<div class="pwdl-count"><b data-pwdl-count>0</b> ${T('帖已选', 'selected')}<span class="pwdl-sub" data-pwdl-sub></span></div>`,
      '<div class="pwdl-row">',
      `<button class="pwdl-btn" type="button" data-act="page">${T('全选本页', 'This page')}</button>`,
      `<button class="pwdl-btn" type="button" data-act="all">${T('全选所有分页', 'All pages')}</button>`,
      `<button class="pwdl-btn" type="button" data-act="none">${T('清空', 'Clear')}</button>`,
      '</div>',
      '<div class="pwdl-row">',
      `<button class="pwdl-btn primary" type="button" data-act="start">${T('开始下载', 'Start')}</button>`,
      `<button class="pwdl-btn" type="button" data-act="stop" style="display:none">${T('停止', 'Stop')}</button>`,
      '</div>',
      '<div class="pwdl-log"></div>',
      '</div>',
      `<div class="pwdl-ft">${T('勾选卡片左上角的框，或用上面的按钮批量选择；选好后点「开始下载」。', 'Tick the box on each card or use the buttons above, then click Start.')}</div>`
    ].join('');
    bar.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!btn) return;
      const act = btn.getAttribute('data-act');
      if (act === 'exit') exitSelection();
      else if (act === 'page') selectVisible();
      else if (act === 'all') selectAllPages();
      else if (act === 'none') { sel.urls.clear(); saveSelection(); syncCards(); barLog(T('已清空勾选', 'Selection cleared')); }
      else if (act === 'start') startFromBar();
      else if (act === 'stop') stopFromBar();
    });
    document.body.appendChild(bar);
    sel.bar = bar;
    sel.log = bar.querySelector('.pwdl-log');
    updateBar();
  }

  function removeBar() {
    if (sel.bar && sel.bar.parentNode) sel.bar.parentNode.removeChild(sel.bar);
    sel.bar = null;
    sel.log = null;
  }

  async function selectVisible() {
    const o = await savedOptions();
    const from = o.dateFrom || '';
    const to = o.dateTo || '';
    let added = 0;
    let skipped = 0;
    cardEls().forEach((card) => {
      const url = cardUrlOf(card);
      if (!url) return;
      if ((from || to) && !inDateRange(cardDateOf(card), from, to)) { skipped++; return; }
      if (!sel.urls.has(url)) { sel.urls.add(url); added++; }
    });
    saveSelection();
    syncCards();
    barLog(T(`本页新增 ${added} 帖`, `${added} posts added`) + (skipped ? T(`，${skipped} 帖不在时间范围`, `, ${skipped} outside date range`) : ''));
  }

  async function selectAllPages() {
    if (crawling || listing) { barLog(T('已有任务在进行中，请稍后再试', 'A task is running, try again later')); return; }
    const o = await savedOptions();
    const from = o.dateFrom || '';
    const to = o.dateTo || '';
    const btn = sel.bar && sel.bar.querySelector('[data-act="all"]');
    if (btn) btn.disabled = true;
    barLog(T('正在收集所有分页的帖子…', 'Collecting posts from all pages…'));
    try {
      const res = await listPosts({ scope: 'all', delay: Number.isFinite(o.delay) ? o.delay : 800, maxOffset: pageMaxOffset(), dateFrom: from, dateTo: to });
      if (!res || !res.ok) {
        barLog(T('收集失败：', 'Failed: ') + ((res && res.message) || ''));
        return;
      }
      let added = 0;
      let skipped = 0;
      (res.posts || []).forEach((p) => {
        if ((from || to) && !inDateRange(p.date, from, to)) { skipped++; return; }
        if (!sel.urls.has(p.url)) { sel.urls.add(p.url); added++; }
      });
      saveSelection();
      syncCards();
      barLog(T(`已选 ${sel.urls.size} 帖（本次新增 ${added}）`, `${sel.urls.size} selected (${added} new)`)
        + (skipped ? T(`，${skipped} 帖不在时间范围`, `, ${skipped} outside date range`) : ''));
    } catch (e) {
      barLog(T('收集失败：', 'Failed: ') + ((e && e.message) || e));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function startFromBar() {
    if (sel.busy) return;
    const urls = [...sel.urls];
    if (!urls.length) return;
    const o = await savedOptions();
    const typeOpts = optionsDownloadTypes(o);
    if (!anyDownloadType(typeOpts)) {
      barLog(T('请至少勾选一种下载内容（图片、视频或附件）', 'Select at least one download type (images, videos or attachments)'));
      return;
    }
    sel.busy = true;
    updateBar();
    barLog(T(`正在扫描 ${urls.length} 个帖子…`, `Scanning ${urls.length} posts…`));
    try {
      const preview = await scanDownload({
        urls,
        scope: 'selected',
        delay: Number.isFinite(o.delay) ? o.delay : 800,
        skipDone: o.skipDone !== false,
        options: {
          rename: o.rename !== false,
          skipDone: o.skipDone !== false,
          downloadImages: typeOpts.images,
          downloadVideos: typeOpts.videos,
          downloadAttachments: typeOpts.attachments,
          sameFolder: !!o.sameFolder,
          folderName: o.folderName || '',
          naming: !!o.naming,
          folderTemplate: o.folderTemplate || '',
          fileTemplate: o.fileTemplate || '',
          delay: Number.isFinite(o.delay) ? o.delay : 800,
          dateFrom: o.dateFrom || '',
          dateTo: o.dateTo || ''
        }
      });
      if (!preview || !preview.ok) {
        sel.busy = false;
        updateBar();
        barLog((preview && preview.message) || T('扫描失败', 'Scan failed'));
        return;
      }
      showScanConfirm(preview);
    } catch (e) {
      sel.busy = false;
      updateBar();
      barLog(String((e && e.message) || e));
    }
  }

  function previewSummaryText(preview) {
    const t = (preview && preview.totals) || {};
    const base = T(
      `共 ${t.posts || 0} 个帖子，${t.files || 0} 个文件（图片 ${t.images || 0}、视频 ${t.videos || 0}、附件 ${t.attachments || 0}、清单 ${t.txt || 0}）`,
      `${t.posts || 0} posts, ${t.files || 0} files (images ${t.images || 0}, videos ${t.videos || 0}, attachments ${t.attachments || 0}, text ${t.txt || 0})`
    );
    const extra = [];
    if (t.skipped) extra.push(T(`跳过 ${t.skipped} 帖`, `${t.skipped} skipped`));
    if (t.failed) extra.push(T(`失败 ${t.failed} 帖`, `${t.failed} failed`));
    return base + (extra.length ? T('，', ', ') + extra.join(T('，', ', ')) : '');
  }

  function removeScanConfirm() {
    document.querySelectorAll('.pwdl-modal').forEach((el) => el.remove());
  }

  function showScanConfirm(preview) {
    removeScanConfirm();
    const totals = (preview && preview.totals) || {};
    const modal = document.createElement('div');
    modal.className = 'pwdl-modal';
    const box = document.createElement('div');
    box.className = 'pwdl-modal-box';
    const head = document.createElement('div');
    head.className = 'pwdl-hd';
    const title = document.createElement('span');
    title.textContent = T('确认下载范围', 'Confirm download scope');
    head.appendChild(title);
    const summary = document.createElement('div');
    summary.className = 'pwdl-modal-summary';
    summary.textContent = previewSummaryText(preview);
    const list = document.createElement('div');
    list.className = 'pwdl-modal-list';
    (preview.posts || []).forEach((post, i) => {
      const block = document.createElement('div');
      block.className = 'pwdl-post';
      const ph = document.createElement('div');
      ph.className = 'pwdl-post-title';
      ph.textContent = `${i + 1}. ${post.title || post.url}` + (post.date ? ` (${post.date})` : '');
      block.appendChild(ph);
      const meta = document.createElement('div');
      meta.className = 'pwdl-post-meta';
      meta.textContent = `${post.total || 0} ${T('个文件', 'files')} · ${post.url || ''}`;
      block.appendChild(meta);
      (post.files || []).forEach((f) => {
        const row = document.createElement('div');
        row.className = 'pwdl-file';
        const kind = f.kind === 'image' ? T('图片', 'image') : f.kind === 'video' ? T('视频', 'video') : f.kind === 'txt' ? T('清单', 'text') : T('附件', 'file');
        row.textContent = `[${kind}] ${f.filename || ''}` + (f.url && f.kind !== 'txt' ? ` — ${f.url}` : '');
        block.appendChild(row);
      });
      list.appendChild(block);
    });
    if (!list.childNodes.length) {
      const empty = document.createElement('div');
      empty.className = 'pwdl-post-meta';
      empty.textContent = T('没有可下载的文件。', 'No downloadable files were found.');
      list.appendChild(empty);
    }
    const hint = document.createElement('div');
    hint.className = 'pwdl-modal-hint';
    hint.textContent = T('请确认文件数量和对应内容，确认后才会开始下载。', 'Check the file count and contents first; downloading starts only after you confirm.');
    const row = document.createElement('div');
    row.className = 'pwdl-row';
    const btnConfirm = document.createElement('button');
    btnConfirm.type = 'button';
    btnConfirm.className = 'pwdl-btn primary';
    btnConfirm.textContent = T(`确认并开始下载 (${totals.posts || 0})`, `Confirm and start (${totals.posts || 0})`);
    btnConfirm.disabled = !(totals.posts > 0);
    const btnExport = document.createElement('button');
    btnExport.type = 'button';
    btnExport.className = 'pwdl-btn';
    btnExport.textContent = T('导出下载清单', 'Export download list');
    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'pwdl-btn';
    btnCancel.textContent = T('取消', 'Cancel');
    row.append(btnConfirm, btnExport, btnCancel);
    box.append(head, summary, list, hint, row);
    modal.appendChild(box);
    document.body.appendChild(modal);

    btnCancel.addEventListener('click', () => {
      try { chrome.runtime.sendMessage({ type: 'pawchiveDiscardScan', scanId: preview.scanId }); } catch (e) { /* ignore */ }
      removeScanConfirm();
      sel.busy = false;
      updateBar();
      barLog(T('已取消下载', 'Download cancelled'));
    });
    btnExport.addEventListener('click', async () => {
      btnExport.disabled = true;
      const res = await sendRuntimeAsync({ type: 'pawchiveExportManifest', preview });
      btnExport.disabled = false;
      if (res && res.ok) barLog(T(`下载清单已导出：${res.filename}`, `Download list exported: ${res.filename}`));
      else barLog(T('导出失败：', 'Export failed: ') + ((res && res.error) || ''));
    });
    btnConfirm.addEventListener('click', async () => {
      btnConfirm.disabled = true;
      removeScanConfirm();
      barLog(T(`正在确认并开始下载 ${totals.posts || 0} 帖…`, `Starting ${totals.posts || 0} posts…`));
      try {
        const res = await confirmScan(preview.scanId);
        if (!res || !res.started) {
          sel.busy = false;
          updateBar();
          barLog((res && res.message) || T('启动失败', 'Failed to start'));
          return;
        }
        if (sel.bar) {
          const stop = sel.bar.querySelector('[data-act="stop"]');
          if (stop) stop.style.display = '';
        }
      } catch (e) {
        sel.busy = false;
        updateBar();
        barLog(String((e && e.message) || e));
      }
    });
  }

  function stopFromBar() {
    cancelRequested = true;
    sel.busy = false;
    const stop = sel.bar && sel.bar.querySelector('[data-act="stop"]');
    if (stop) stop.style.display = 'none';
    sendRuntime({ type: 'pawchiveStopQueue' });   // Also clear the queue and cancel in-flight downloads in the background
    updateBar();
    barLog(T('已停止：队列已清空，在途下载全部取消', 'Stopped: queue cleared, in-flight downloads cancelled'));
  }

  function enterSelection() {
    sel.on = true;
    try { sessionStorage.setItem(SEL_MODE_KEY, '1'); } catch (e) { /* ignore */ }
    loadSelection();
    mountBar();
    progressSink = onCrawlProgress;
    syncCards();
    observeCards();
    return { ok: true, mode: true, count: sel.urls.size };
  }

  function exitSelection() {
    sel.on = false;
    try { sessionStorage.removeItem(SEL_MODE_KEY); } catch (e) { /* ignore */ }
    document.querySelectorAll('.pwdl-box').forEach((el) => el.remove());
    document.querySelectorAll('article.post-card.pwdl-card').forEach((c) => {
      c.classList.remove('pwdl-card', 'is-sel');
      delete c.dataset.pwdlReady;
    });
    removeBar();
    disconnectObserver();
    if (progressSink === onCrawlProgress) progressSink = null;
    return { ok: true, mode: false, count: sel.urls.size };
  }


  /* ---------------- Batch crawling ---------------- */

  let crawling = false;
  let cancelRequested = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function fetchText(url) {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  }

  // Retry on network hiccups / rate limits (shared by list pages and post pages)
  async function fetchTextRetry(url, tries = 3) {
    for (let k = 1; ; k++) {
      try {
        return await fetchText(url);
      } catch (e) {
        if (k >= tries) throw e;
        emitProgress({ type: 'pawchiveCrawlProgress', phase: 'retry', url, attempt: k, message: String(e) });
        await sleep(1500 * k);
      }
    }
  }

  function sendRuntime(msg) {
    try {
      const p = chrome.runtime.sendMessage(msg);
      if (p && p.catch) p.catch(() => { /* ignore when the popup is closed */ });
    } catch (e) { /* ignore */ }
  }

  // Progress goes to both the popup/monitor window and the in-page bar
  function emitProgress(msg) {
    if (progressSink) {
      try { progressSink(msg); } catch (e) { /* ignore */ }
    }
    sendRuntime(msg);
  }

  // Send a message to the background and wait for the response (used for per-post download status)
  function sendRuntimeAsync(msg) {
    return new Promise((resolve) => {
      try {
        const p = chrome.runtime.sendMessage(msg);
        if (p && typeof p.then === 'function') p.then(resolve).catch(() => resolve(null));
        else resolve(null);
      } catch (e) { resolve(null); }
    });
  }

  function cleanPostUrl(raw, base) {
    try {
      const u = new URL(raw, base || location.href);
      u.search = ''; u.hash = '';
      return u.href;
    } catch (e) { return ''; }
  }

  let listing = false;
  let postsCache = { key: '', posts: [] };

  // Collect posts from list pages (list pages only, never post details)
  async function collectList(opts) {
    const base = new URL(location.href);
    base.hash = '';
    const step = 50;
    const offsets = [0];
    if (opts.scope === 'all') {
      const maxO = Math.max(0, opts.maxOffset || 0);
      for (let o = step; o <= maxO; o += step) offsets.push(o);
    }

    const found = [];
    const seen = new Set();
    let extraPages = 0;
    for (let i = 0; i < offsets.length; i++) {
      if (cancelRequested) break;
      const u = new URL(base);
      if (offsets[i] > 0) u.searchParams.set('o', String(offsets[i]));
      else u.searchParams.delete('o');
      emitProgress({ type: 'pawchiveCrawlProgress', phase: 'list', page: i + 1, pages: offsets.length, url: u.href });
      try {
        const html = await fetchTextRetry(u.href);
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const cards = [];
        doc.querySelectorAll('article.post-card').forEach((card) => {
          const a = card.querySelector('a[href*="/post/"]');
          if (!a) return;
          const url = cleanPostUrl(a.getAttribute('href'), u.href);
          if (!url) return;
          const t = card.querySelector('.timestamp');
          const header = card.querySelector('.post-card__header');
          const footer = card.querySelector('.post-card__footer');
          cards.push({
            url,
            title: ((header && header.textContent) || '').trim(),
            date: normalizeDate((t && (t.getAttribute('datetime') || t.textContent)) || ''),
            attachments: ((((footer && footer.textContent) || '').match(/(\d+)\s*attachments?/i) || [])[1]) || ''
          });
        });
        // Date early stop: every card on the page is older than the start date -> site is newest-first, later pages are older
        if (opts.dateFrom && cards.length) {
          const dated = cards.filter((c) => c.date);
          if (dated.length && dated.every((c) => c.date < opts.dateFrom)) {
            emitProgress({ type: 'pawchiveCrawlProgress', phase: 'earlyStop', page: i + 1, url: u.href });
            break;
          }
        }
        let addedNew = 0;
        for (const c of cards) {
          if (!seen.has(c.url)) { seen.add(c.url); found.push(c); addedNew++; }
        }
        // Planned pages exhausted but the last page still had new posts -> append the next page
        if (i === offsets.length - 1 && opts.scope === 'all' && cards.length > 0 && addedNew > 0
            && !cancelRequested && extraPages < 200) {
          offsets.push(offsets[i] + 50);
          extraPages++;
          emitProgress({ type: 'pawchiveCrawlProgress', phase: 'listExtend', page: offsets.length, url: u.href });
        }
      } catch (e) {
        emitProgress({ type: 'pawchiveCrawlProgress', phase: 'listError', url: u.href, message: String(e) });
      }
      if (i < offsets.length - 1 && !cancelRequested) await sleep(opts.delay);
    }
    return found;
  }

  // Load only the post list (for popup selection); result is cached in the tab
  async function listPosts(opts) {
    if (listing || crawling) return { ok: false, message: T('已有任务在进行中', 'A task is already running') };
    listing = true;
    cancelRequested = false;
    try {
      const posts = await collectList(opts);
      postsCache = { key: location.href, posts };
      emitProgress({ type: 'pawchiveCrawlProgress', phase: 'listed', count: posts.length });
      return { ok: true, posts };
    } finally {
      listing = false;
    }
  }

  // Wait for the background to settle every job of this post (complete/failed/discarded) before fetching the next
  async function waitPostDone(postKey, index, total) {
    const deadline = Date.now() + 30 * 60e3;
    while (!cancelRequested && Date.now() < deadline) {
      const st = await sendRuntimeAsync({ type: 'pawchivePostStatus', postKey });
      if (!st || st.unknown || st.pending <= 0) return;
      emitProgress({
        type: 'pawchiveCrawlProgress', phase: 'postWait',
        index, total, pending: st.pending, done: st.done, failed: st.failed, postTotal: st.total
      });
      await sleep(1000);
    }
  }

  // Downloaded-post records saved by the background: { authorKey: { [postUrl]: { postId, date, at, full } } }.
  async function loadDonePosts() {
    try {
      const got = await chrome.storage.local.get('pawchiveDonePosts');
      return (got && got.pawchiveDonePosts) || {};
    } catch (e) { return {}; }
  }

  // Resolve the three independent download-type switches; older saved options only had imagesOnly.
  function optionsDownloadTypes(o) {
    const opts = o || {};
    const hasExplicit = opts.downloadImages !== undefined || opts.downloadVideos !== undefined || opts.downloadAttachments !== undefined;
    if (!hasExplicit) {
      const legacyImagesOnly = !!opts.imagesOnly;
      return { images: true, videos: !legacyImagesOnly, attachments: !legacyImagesOnly };
    }
    return {
      images: opts.downloadImages !== false,
      videos: opts.downloadVideos !== false,
      attachments: opts.downloadAttachments !== false
    };
  }

  function anyDownloadType(types) {
    return !!(types && (types.images || types.videos || types.attachments));
  }

  // A completed post record covers the current request only if every requested type was downloaded before.
  function postRecordCoversRequest(hit, wanted) {
    if (!hit) return false;
    if (hit.full) return true;
    if (hit.types) {
      return (!wanted.images || !!hit.types.images)
        && (!wanted.videos || !!hit.types.videos)
        && (!wanted.attachments || !!hit.types.attachments);
    }
    // Legacy record without types: an images-only run.
    return !!wanted.images && !wanted.videos && !wanted.attachments;
  }

  function normPostUrl(u) {
    try { const x = new URL(u); x.search = ''; x.hash = ''; return x.href; } catch (e) { return String(u || ''); }
  }

  async function crawl(opts) {
    if (crawling || listing) return { started: false, message: T('已有任务在进行中', 'A task is already running') };
    crawling = true;
    cancelRequested = false;
    // Each Start click is a new session; late posts from the same session are rejected after Stop
    const session = 's' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    (async () => {
      try {
        const explicit = Array.isArray(opts.urls) && opts.urls.length > 0;
        let urls;
        if (explicit) {
          // Posts ticked in the popup: use these URLs directly, do not collect the list again
          const seen = new Set();
          urls = [];
          for (const raw of opts.urls) {
            const u = cleanPostUrl(raw, location.href);
            if (u && !seen.has(u)) { seen.add(u); urls.push({ url: u }); }
          }
        } else {
          const found = await collectList(opts);
          urls = found;
        }
        if (opts.limit > 0 && urls.length > opts.limit) urls = urls.slice(0, opts.limit);

        // In one-folder mode the folder name is fixed to this page's author ID (same as shown in the popup)
        const postOptions = Object.assign({}, opts.options || {}, { authorId: authorKey() });

        // Incremental mode: skip posts whose previously downloaded types cover the current selection.
        const skipDone = !!(opts.skipDone || (opts.options && opts.options.skipDone));
        const wantedTypes = optionsDownloadTypes(postOptions);
        const authorRecords = skipDone ? ((await loadDonePosts())[authorKey()] || {}) : {};
        const isPostDone = (u) => postRecordCoversRequest(authorRecords[normPostUrl(u)], wantedTypes);

        // Per post: fetch -> parse -> enqueue -> wait for this post to finish -> next
        let done = 0;
        let failed = 0;
        let skipped = 0;
        for (const item of urls) {
          if (cancelRequested) break;
          const index = done + failed + skipped + 1;
          if (skipDone && isPostDone(item.url)) {
            skipped++;
            emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, already: true });
            continue;
          }
          emitProgress({ type: 'pawchiveCrawlProgress', phase: 'post', index, total: urls.length, url: item.url });
          try {
            const html = await fetchTextRetry(item.url);
            if (cancelRequested) break;        // Stop clicked during fetch: no more parsing or enqueueing
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const payload = parsePost(doc, item.url);
            if (!payload) {
              skipped++;
              emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, reason: T('解析失败（非帖子页）', 'parse failed (not a post page)') });
            } else if (!explicit && !inDateRange(payload.date, opts.dateFrom, opts.dateTo)) {
              skipped++;
              emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, date: payload.date });
            } else {
              if (cancelRequested) break;      // Final gate before enqueue
              const res = await sendRuntimeAsync({ type: 'pawchivePost', payload, options: postOptions, session });
              if (!res || !res.ok) {
                failed++;
                emitProgress({ type: 'pawchiveCrawlProgress', phase: 'postError', url: item.url, message: (res && res.error) || 'enqueue failed' });
              } else {
                if (res.jobs > 0 && res.postKey) {
                  emitProgress({ type: 'pawchiveCrawlProgress', phase: 'postQueued', index, total: urls.length, jobs: res.jobs, folder: res.folder });
                  await waitPostDone(res.postKey, index, urls.length);
                }
                done++;
              }
            }
          } catch (e) {
            failed++;
            emitProgress({ type: 'pawchiveCrawlProgress', phase: 'postError', url: item.url, message: String(e) });
          }
          if (!cancelRequested) await sleep(opts.delay);
        }
        emitProgress({ type: 'pawchiveCrawlProgress', phase: 'done', posts: done, failed, skipped, cancelled: cancelRequested });
      } finally {
        crawling = false;
      }
    })();
    return { started: true };
  }

  /* ---------------- Pre-download scan and confirmation ---------------- */

  let scanning = false;
  let scanSeq = 0;
  const scanCache = new Map();

  function currentPageCards() {
    const sc = scanPage();
    return sc && sc.kind === 'cards' && Array.isArray(sc.cards) ? sc.cards : [];
  }

  function currentAuthorName(fallback) {
    try {
      const meta = document.querySelector('meta[name="artist_name"]');
      if (meta && meta.content) return meta.content.trim();
      const header = document.querySelector('h1, .artist-name, .profile-name');
      if (header && header.textContent) return header.textContent.trim();
    } catch (e) { /* ignore */ }
    return fallback || '';
  }

  async function scanDownload(opts) {
    if (scanning || listing || crawling) return { ok: false, message: T('已有任务在进行中', 'A task is already running') };
    scanning = true;
    cancelRequested = false;
    const scanId = 'scan-' + (++scanSeq) + '-' + Date.now().toString(36);
    try {
      const explicit = Array.isArray(opts.urls) && opts.urls.length > 0;
      let urlItems;
      if (explicit) {
        const seen = new Set();
        urlItems = [];
        for (const raw of opts.urls) {
          const u = cleanPostUrl(raw, location.href);
          if (u && !seen.has(u)) { seen.add(u); urlItems.push({ url: u }); }
        }
      } else if (opts.scope === 'page') {
        const cards = currentPageCards();
        if (!cards.length) return { ok: false, message: T('当前页面没有可下载的帖子', 'No posts found on this page') };
        const seen = new Set();
        urlItems = [];
        for (const c of cards) {
          const u = cleanPostUrl(c.url, location.href);
          if (u && !seen.has(u)) { seen.add(u); urlItems.push({ url: u }); }
        }
      } else {
        const found = await collectList(opts);
        const seen = new Set();
        urlItems = [];
        for (const c of found) {
          const u = cleanPostUrl(c.url, location.href);
          if (u && !seen.has(u)) { seen.add(u); urlItems.push({ url: u }); }
        }
      }
      if (opts.limit > 0 && urlItems.length > opts.limit) urlItems = urlItems.slice(0, opts.limit);

      const postOptions = Object.assign({}, opts.options || {}, { authorId: authorKey() });
      const skipDone = !!(opts.skipDone || postOptions.skipDone);
      const wantedTypes = optionsDownloadTypes(postOptions);
      const authorRecords = skipDone ? ((await loadDonePosts())[authorKey()] || {}) : {};
      const isPostDone = (u) => postRecordCoversRequest(authorRecords[normPostUrl(u)], wantedTypes);

      const entries = [];
      const posts = [];
      let skipped = 0;
      let failed = 0;
      const total = urlItems.length;
      for (let i = 0; i < urlItems.length; i++) {
        if (cancelRequested) return { ok: false, cancelled: true, message: T('已取消扫描', 'Scan cancelled') };
        const item = urlItems[i];
        emitProgress({ type: 'pawchiveCrawlProgress', phase: 'scan', index: i + 1, total, url: item.url });
        if (skipDone && isPostDone(item.url)) {
          skipped++;
          emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, already: true });
          continue;
        }
        try {
          const html = await fetchTextRetry(item.url);
          if (cancelRequested) return { ok: false, cancelled: true, message: T('已取消扫描', 'Scan cancelled') };
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const payload = parsePost(doc, item.url);
          if (!payload) {
            skipped++;
            emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, reason: T('解析失败（非帖子页）', 'parse failed (not a post page)') });
          } else if (!explicit && !inDateRange(payload.date, opts.dateFrom, opts.dateTo)) {
            skipped++;
            emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, date: payload.date });
          } else {
            const plan = await sendRuntimeAsync({ type: 'pawchivePlanPost', payload, options: postOptions });
            if (!plan || !plan.ok) {
              failed++;
              emitProgress({ type: 'pawchiveCrawlProgress', phase: 'postError', url: item.url, message: (plan && plan.error) || 'plan failed' });
            } else if (!plan.jobs) {
              skipped++;
              emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, reason: T('没有可下载的文件', 'no downloadable files') });
            } else {
              entries.push({ url: item.url, payload, postOptions });
              posts.push({
                url: item.url,
                title: payload.title || `post-${payload.postId || ''}`,
                date: payload.date || '',
                author: payload.author || '',
                folder: plan.folder || '',
                counts: { image: plan.images || 0, video: plan.videos || 0, file: plan.files || 0, txt: plan.txt || 0 },
                total: plan.jobs || 0,
                files: (plan.planned || []).map((f) => ({ kind: f.kind || '', filename: f.filename || '', url: f.url || '' }))
              });
              emitProgress({
                type: 'pawchiveCrawlProgress', phase: 'scanPost', index: i + 1, total,
                url: item.url, jobs: plan.jobs || 0, folder: plan.folder || ''
              });
            }
          }
        } catch (e) {
          failed++;
          emitProgress({ type: 'pawchiveCrawlProgress', phase: 'postError', url: item.url, message: String(e) });
        }
        if (!cancelRequested && i < urlItems.length - 1) await sleep(opts.delay);
      }

      const totals = {
        posts: posts.length,
        files: posts.reduce((n, p) => n + (p.total || 0), 0),
        images: posts.reduce((n, p) => n + ((p.counts && p.counts.image) || 0), 0),
        videos: posts.reduce((n, p) => n + ((p.counts && p.counts.video) || 0), 0),
        attachments: posts.reduce((n, p) => n + ((p.counts && p.counts.file) || 0), 0),
        txt: posts.reduce((n, p) => n + ((p.counts && p.counts.txt) || 0), 0),
        skipped,
        failed
      };
      const preview = {
        ok: true,
        scanId,
        scope: opts.scope || 'all',
        authorId: authorKey(),
        author: (entries[0] && entries[0].payload && entries[0].payload.author) || currentAuthorName(''),
        createdAt: Date.now(),
        options: Object.assign({}, postOptions, { dateFrom: opts.dateFrom || '', dateTo: opts.dateTo || '' }),
        totals,
        posts
      };
      scanCache.set(scanId, { entries, preview, createdAt: Date.now() });
      for (const [k, v] of scanCache) {
        if (Date.now() - v.createdAt > 10 * 60e3) scanCache.delete(k);
      }
      emitProgress({
        type: 'pawchiveCrawlProgress', phase: 'scanned', scanId,
        posts: totals.posts, files: totals.files, skipped: totals.skipped, failed: totals.failed
      });
      return preview;
    } finally {
      scanning = false;
    }
  }

  async function confirmScan(scanId) {
    const cached = scanCache.get(scanId);
    if (!cached) return { started: false, message: T('扫描结果已过期，请重新扫描', 'Scan result expired; scan again') };
    if (scanning || listing || crawling) return { started: false, message: T('已有任务在进行中', 'A task is already running') };
    crawling = true;
    cancelRequested = false;
    const entries = cached.entries;
    const skippedInitial = (cached.preview && cached.preview.totals && cached.preview.totals.skipped) || 0;
    const delay = Number.isFinite(cached.preview && cached.preview.options && cached.preview.options.delay)
      ? cached.preview.options.delay : 800;
    const session = 's' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    (async () => {
      try {
        let done = 0;
        let failed = 0;
        for (let i = 0; i < entries.length; i++) {
          if (cancelRequested) break;
          const e = entries[i];
          const index = i + 1;
          const total = entries.length;
          emitProgress({ type: 'pawchiveCrawlProgress', phase: 'post', index, total, url: e.url });
          try {
            const res = await sendRuntimeAsync({ type: 'pawchivePost', payload: e.payload, options: e.postOptions, session });
            if (!res || !res.ok) {
              failed++;
              emitProgress({ type: 'pawchiveCrawlProgress', phase: 'postError', url: e.url, message: (res && res.error) || 'enqueue failed' });
            } else {
              if (res.jobs > 0 && res.postKey) {
                emitProgress({ type: 'pawchiveCrawlProgress', phase: 'postQueued', index, total, jobs: res.jobs, folder: res.folder });
                await waitPostDone(res.postKey, index, total);
              }
              done++;
            }
          } catch (e2) {
            failed++;
            emitProgress({ type: 'pawchiveCrawlProgress', phase: 'postError', url: e.url, message: String(e2) });
          }
          if (!cancelRequested && i < entries.length - 1) await sleep(delay);
        }
        emitProgress({
          type: 'pawchiveCrawlProgress', phase: 'done',
          posts: done, failed, skipped: skippedInitial, cancelled: cancelRequested
        });
        scanCache.delete(scanId);
      } finally {
        crawling = false;
      }
    })();
    return { started: true };
  }

  /* ---------------- Message entry points ---------------- */

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return;
    try {
      if (msg.type === 'pawchiveScan') {
        sendResponse(scanPage());
        return;
      }
      if (msg.type === 'pawchiveCrawl') {
        crawl(msg).then(sendResponse).catch((e) => sendResponse({ ok: false, message: String(e) }));
        return true;
      }
      if (msg.type === 'pawchiveScanPlan') {
        scanDownload(msg).then(sendResponse).catch((e) => sendResponse({ ok: false, message: String(e) }));
        return true;
      }
      if (msg.type === 'pawchiveConfirmScan') {
        confirmScan(msg.scanId).then(sendResponse).catch((e) => sendResponse({ ok: false, started: false, message: String(e) }));
        return true;
      }
      if (msg.type === 'pawchiveDiscardScan') {
        if (msg.scanId) scanCache.delete(msg.scanId);
        sendResponse({ ok: true });
        return;
      }
      if (msg.type === 'pawchiveListPosts') {
        listPosts(msg).then(sendResponse).catch((e) => sendResponse({ ok: false, message: String(e) }));
        return true;
      }
      if (msg.type === 'pawchiveGetPosts') {
        const same = postsCache.key === location.href;
        sendResponse({ ok: true, cached: same && postsCache.posts.length > 0, posts: same ? postsCache.posts : [] });
        return;
      }
      if (msg.type === 'pawchiveCrawlCancel') {
        cancelRequested = true;
        sendResponse({ ok: true });
        return;
      }
      if (msg.type === 'pawchiveSelectMode') {
        const res = msg.on ? enterSelection() : exitSelection();
        sendResponse(res);
        return;
      }
      if (msg.type === 'pawchiveSelectStatus') {
        sendResponse({ ok: true, mode: sel.on, count: sel.urls.size });
        return;
      }
    } catch (e) {
      try { sendResponse({ ok: false, error: String((e && e.message) || e) }); } catch (_) { /* ignore */ }
    }
  });

  // After a full reload / site navigation, restore selection mode automatically if it was active (bar + checkboxes)
  try {
    const onPostPage = !!document.querySelector('section#page.site-section--post');
    if (!onPostPage && sessionStorage.getItem(SEL_MODE_KEY) === '1') enterSelection();
  } catch (e) { /* ignore */ }

  // For debugging / tests (content script runs in an isolated world, never exposed to pages)
  globalThis.__pawchiveParse = {
    parsePost, scanPage, classifyLink, urlFilename, urlExt, inDateRange,
    filterCardsByDate, makeAuthorId, effectiveName, isFileExt, isDataUrl
  };
})();
