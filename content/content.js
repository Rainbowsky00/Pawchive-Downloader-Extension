/**
 * Pawchive Downloader - content script
 * 负责：解析当前帖子页（作者/标题/日期/原图/视频/正文链接），以及批量爬取作者页的全部帖子。
 * 只收集 a.fileThumb 的 href（原图），跳过 lazy 加载的 img 缩略图（img.pawchive.pw/thumbnail）。
 */
(() => {
  'use strict';

  /* ---------------- 基础工具 ---------------- */

  const VIDEO_EXT_RE = /\.(mp4|m4v|webm|mov|mkv|avi|wmv|flv|mpg|mpeg|mpe|ts|3gp|ogv|m2ts|vob)$/i;
  const IMG_EXT_RE = /\.(jpe?g|png|gif|webp|bmp|ico|tiff?|apng|jfif|avif|heic|heif|svg)$/i;

  // 常见附件扩展名（Downloads 区 / 正文里出现的非图片视频文件）
  const FILE_EXT = [
    'zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'zst',
    'pdf', 'psd', 'psb', 'psdt', 'ai', 'eps', 'abr', 'pat', 'tpl',
    'clip', 'csp', 'sai', 'kra', 'xcf', 'procreate', 'blend', 'max', 'c4d',
    'fbx', 'obj', 'stl', 'ztl', 'swf', 'unitypackage',
    'txt', 'md', 'json', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
    'epub', 'mobi', 'azw3', 'cba', 'cbz', 'cbr', 'cb7', 'torrent', 'apk', 'ipa',
    'exe', 'msi', 'dmg', 'iso', 'wav', 'mp3', 'flac', 'm4a', 'ogg', 'opus', 'aac', 'aiff'
  ];

  // 明确的网盘 / 文件中转站关键词（匹配 host + path）
  const DRIVE_STRONG = [
    'dropbox', 'googledrive', 'drive.google', 'docs.google', 'mega.nz', 'mega.io',
    'terabox', '1drv', 'onedrive', 'sharepoint', 'pikpak', 'synology', 'quickconnect',
    'pcloud', 'mediafire', 'gofile', 'pixeldrain', 'wetransfer', 'we.tl', 'zippyshare',
    'sendspace', '4shared', 'megaup', 'krakenfiles', 'box.com', 'mirrobox', 'nephobox',
    'momerybox', 'tibibox', 'freeterabox', '1024tera', 'teraboxapp', 'bunkr', 'cyberdrop',
    'erome', 'catbox', 'litterbox', 'hitfile', 'nitroflare', 'rapidgator', 'turbobit',
    'fembed', 'streamtape', 'dood.', 'apkadmin', 'modsbase'
  ];
  // 泛化关键词：只要 host 里带这些词就"可能是网盘"（按需求宽松收录）
  const DRIVE_GENERIC = ['drive', 'pan.', 'disk', 'cloud', 'storage', 'nas', 'mega', 'sync', 'transfer', 'upload', 'file.'];
  // 泛化匹配时排除的常见社交/非网站 host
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

  /* 文件名 / 扩展名解析
   * 站点数据面的链接有三种形态：
   *   t2.pawchive.pw/f/<hash>/<原名>.jpg?e=..&s=..（临时签名，带扩展名）
   *   n2.pawchive.pw/data/<..>/<hash>.zip?f=<原名>.zip（永久，路径带扩展名）
   *   t1.pawchive.pw/d/<hash>/793461984.mp4?e=..&s=..（短时直链）
   * 也有路径完全不带扩展名、真名只在 ?f= 里的情况，所以统一走 effectiveName()。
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

  // 链接文字常是整段正文，只有“像文件名”的提示才采信
  function looksLikeFilename(s) {
    const t = cleanHint(s);
    return !!t && t.length <= 180 && !!fileExtOf(t) && !/[\r\n\t]/.test(t) && t.split(' ').length <= 6;
  }

  // 权威文件名：download 属性 / 链接文字 > ?f= 参数 > 路径末段
  function effectiveName(u, hint) {
    if (looksLikeFilename(hint)) return cleanHint(hint);
    const q = nameFromQuery(u);
    if (q) return q;
    const p = pathName(u);
    if (p) return p;
    return cleanHint(hint);
  }

  // 扩展名判断用 ?f= 优先：/data/ 链接的路径可能没有扩展名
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

  // 站点数据面：n*/data 永久文件、t*/f 临时签名文件、t*/d 短时直链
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
    // 视频直链（含站内数据面）先分流
    if (isVideoUrl(u)) return 'video';
    // 站内数据面的其它文件 = 附件（图片稍后按扩展名归类）
    if (isDataUrl(u)) return 'file';
    if (isSiteHost(host)) return null;
    const hay = host + path;
    if (DRIVE_STRONG.some((k) => hay.includes(k))) return 'drive';
    const isSocial = SOCIAL_EXCLUDE.some((k) => host.includes(k));
    if (!isSocial && DRIVE_GENERIC.some((k) => host.includes(k))) return 'drive';
    return null;
  }

  /* ---------------- 帖子解析 ---------------- */

  function pickTitle(section) {
    const h1 = section.querySelector('.post__title');
    if (!h1) return '';
    const spans = Array.from(h1.querySelectorAll('span')).map((s) => s.textContent.trim()).filter(Boolean);
    // 跳过 "(Patreon)" 这类平台后缀
    const real = spans.find((t) => !/^\(.+\)$/.test(t));
    return real || h1.textContent.trim() || '';
  }

  function normalizeDate(text) {
    if (!text) return '';
    const m = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
  }

  // 从一段富文本容器里抽取链接（<a href> + 文本中的裸链接），分类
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
        // 站外附件直链（压缩包 / 文档 / 工程文件等）
        out.attach.push({ url: u, filename: name });
      }
    };
    container.querySelectorAll('a[href]').forEach((a) => push(
      absUrl(a.getAttribute('href'), pageUrl),
      a.getAttribute('download') || a.textContent
    ));
    // 文本里的裸链接
    const text = container.textContent || '';
    const re = /https?:\/\/[^\s<>"'（）【】]+/gi;
    let m;
    while ((m = re.exec(text)) !== null) push(m[0]);
    // 内嵌 <video>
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

    // 下载清单的组装顺序：
    //   ① Downloads 区（.post__attachments）——站点给出的权威下载链接，先登记以便去重时优先保留永久链接
    //   ② Files 区（a.fileThumb 的 href 即原文件）
    //   ③ 正文内嵌原图
    //   ④ 正文里的附件/云盘/视频链接
    //   ⑤ 附件并入末尾（图片视频编号在前，更符合直觉）
    const images = [];
    const videos = [];
    const media = [];          // 按页面顺序的媒体（图片+视频+附件混排），重命名时统一编号
    const attach = [];
    const byKey = new Map();   // 文件名 -> entry：去重 + 永久链接优先

    const nameKey = (url, name) => {
      const n = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
      return n.length > 2 ? 'n:' + n : 'u:' + url;
    };

    // 同一个文件可能同时出现在 Downloads 区（/data/ 永久）和 Files 区（/f/ 临时签名）。
    // 去重时保留永久链接，签名过期后队列恢复也不会丢文件。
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

    // 登记一个文件：按文件名去重，按类型分流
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

    // ① Downloads 区：.post__attachments 里的 a.post__attachment-link
    //    压缩包可能带解压密码（li[data-archive-password] 或页面注入的 .archive-lock__password）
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

    // ② Files 区：a.fileThumb 的 href 即原图/视频原文件（部分服务可能没有 .post__files 容器，兜底全局找）
    let fileScope = section.querySelectorAll('.post__files a.fileThumb');
    if (!fileScope.length) fileScope = section.querySelectorAll('a.fileThumb');
    fileScope.forEach((a) => {
      addFile(absUrl(a.getAttribute('href'), pageUrl), a.getAttribute('download'), null);
    });

    // ③ 正文里的内嵌原图（排除 img.pawchive.pw 缩略图与站点静态资源）
    section.querySelectorAll('.post__content img').forEach((img) => {
      const src = img.getAttribute('data-src') || img.getAttribute('src') || '';
      if (!/^https?:\/\//i.test(src)) return;
      let host = '';
      try { host = new URL(src).hostname.toLowerCase(); } catch (e) { return; }
      if (isSiteHost(host) && (!isDataUrl(src) || host.startsWith('img.'))) return;
      // 外层 <a> 指向原图时以它为准
      const link = img.closest('a[href]');
      const href = link ? absUrl(link.getAttribute('href'), pageUrl) : '';
      const target = (href && (isDataUrl(href) || isImageUrl(href) || isVideoUrl(href))) ? href : src;
      addFile(target, img.getAttribute('alt'), null);
    });

    // ④ 正文里的链接：云盘 / 视频直链 / 附件
    const links = extractLinks(section.querySelector('.post__content'), pageUrl);

    // ⑤ 附件并入末尾：Downloads 区优先，其次正文里的站外附件链接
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

  /* ---------------- 列表页扫描（作者页 / posts 页） ---------------- */

  // 日期是否落在 [from, to] 闭区间内；from/to 为空表示该侧不限制。
  // YYYY-MM-DD 字符串可直接做字典序比较。
  function inDateRange(date, from, to) {
    if (!from && !to) return true;
    if (!date) return false;          // 设了范围但帖子无日期 → 视为不在范围内
    if (from && date < from) return false;
    if (to && date > to) return false;
    return true;
  }

  // 列表阶段按日期过滤帖子卡片（省去抓取范围外帖子的请求）。
  // earlyStop：整页卡片都有日期且全部早于起始日 → 站点是最新在前翻页，可以提前停止。
  function filterCardsByDate(cards, from, to) {
    const kept = [];
    let dated = 0;
    let older = 0;
    for (const c of cards) {
      if (!c.date) { kept.push(c); continue; }   // 无日期的保留，帖子阶段再核对
      dated++;
      if (inDateRange(c.date, from, to)) kept.push(c);
      else if (from && c.date < from) older++;
    }
    const earlyStop = !!(from && dated > 0 && dated === older && kept.length === 0);
    return { kept, earlyStop };
  }


  // 作者标识：渠道-作者ID（如 fanbox-creator）
  // htmx 换页时 <head> 的 meta 可能仍是上一页的值，所以渠道优先取当前 URL，
  // 作者优先取当前可见的用户头部，meta 只作兜底。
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
      // 分页：.paginator 里 ?o=N 的最大偏移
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

  /* ---------------- 页面内勾选（选择模式） ----------------
   * 帖子卡片左上角出现勾选框，右下角浮动工具条负责全选/清空/开始/停止。
   * 勾选结果按“作者”存在 sessionStorage 里，htmx 换页或整页刷新都不会丢。
   */

  const T = (zh, en) => (globalThis.PawLang ? PawLang.pick(zh, en) : en);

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

  let progressSink = null;   // 页内工具条的进度出口（弹窗关闭后也能看到进度）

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
    // 放在卡片最前面，与 <a> 同级（不在链接内部，避免误跳转）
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
      case 'post': return T(`[帖子] ${msg.index}/${msg.total}`, `[post] ${msg.index}/${msg.total}`);
      case 'postQueued': return T(`[帖子] ${msg.index}/${msg.total}：入队 ${msg.jobs} 个文件`, `[post] ${msg.index}/${msg.total}: ${msg.jobs} files queued`);
      case 'postWait': return T(`[下载] 第 ${msg.index}/${msg.total} 帖：剩余 ${msg.pending} 个`, `[download] ${msg.index}/${msg.total}: ${msg.pending} left`);
      case 'skip': return T(`[跳过] ${msg.url}`, `[skip] ${msg.url}`);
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
    barLog(T(`本页新增 ${added} 帖`, `${added} posts added` ) + (skipped ? T(`，${skipped} 帖不在时间范围`, `, ${skipped} outside date range`) : ''));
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
    sel.busy = true;
    updateBar();
    barLog(T(`开始下载 ${urls.length} 个帖子…`, `Starting ${urls.length} posts…`));
    try {
      const res = await crawl({
        urls,
        scope: 'selected',
        delay: Number.isFinite(o.delay) ? o.delay : 800,
        limit: 0,
        options: {
          rename: o.rename !== false,
          imagesOnly: !!o.imagesOnly,
          sameFolder: !!o.sameFolder,
          folderName: o.folderName || '',   // 自定义文件夹名，留空后台回退作者 ID
          naming: !!o.naming,               // 自定义命名规则（文件夹 / 文件名模板）
          folderTemplate: o.folderTemplate || '',
          fileTemplate: o.fileTemplate || ''
        }
      });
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
  }

  function stopFromBar() {
    cancelRequested = true;
    sel.busy = false;
    const stop = sel.bar && sel.bar.querySelector('[data-act="stop"]');
    if (stop) stop.style.display = 'none';
    sendRuntime({ type: 'pawchiveStopQueue' });   // 同时通知后台：清空队列 + 中断在途下载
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


  /* ---------------- 批量爬取 ---------------- */

  let crawling = false;
  let cancelRequested = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function fetchText(url) {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  }

  // 网络抖动 / 限流时重试（列表页与帖子页共用）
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
      if (p && p.catch) p.catch(() => { /* popup 未打开时忽略 */ });
    } catch (e) { /* ignore */ }
  }

  // 进度同时给弹窗/监控小窗和页内工具条
  function emitProgress(msg) {
    if (progressSink) {
      try { progressSink(msg); } catch (e) { /* ignore */ }
    }
    sendRuntime(msg);
  }

  // 给后台发消息并等待响应（用于逐帖下载状态）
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

  // 收集列表页里的帖子（只抓列表页，不抓帖子详情）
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
        // 日期提前停止：整页卡片都早于起始日期 → 站点按最新在前排序，后面的分页只会更早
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
        // 计划分页用尽但最后一页仍有新帖子 → 追加下一页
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

  // 只加载帖子列表（供弹窗勾选），结果缓存在标签页内
  async function listPosts(opts) {
    if (listing || crawling) return { ok: false, message: 'A task is already running' };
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

  // 等后台把这一帖的任务全部结案（完成/失败/丢弃），再抓下一帖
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

  async function crawl(opts) {
    if (crawling || listing) return { started: false, message: (globalThis.PawLang ? PawLang.pick('已有任务在进行中', 'A task is already running') : 'A task is already running') };
    crawling = true;
    cancelRequested = false;
    // 每次「开始下载」一个新会话；停止后同一会话迟到的帖子会被后台拒绝入队
    const session = 's' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    (async () => {
      try {
        const explicit = Array.isArray(opts.urls) && opts.urls.length > 0;
        let urls;
        if (explicit) {
          // 弹窗里勾选的帖子：直接用这些 URL，不再收集列表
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

        // 「图片存到同一个文件夹」时，目录名固定为当前页面的作者 ID（与弹窗里显示的 ID 一致）
        const postOptions = Object.assign({}, opts.options || {}, { authorId: authorKey() });

        // 逐帖：抓取 → 解析 → 入队 → 等这一帖下载完 → 下一帖
        let done = 0;
        let failed = 0;
        let skipped = 0;
        for (const item of urls) {
          if (cancelRequested) break;
          const index = done + failed + skipped + 1;
          emitProgress({ type: 'pawchiveCrawlProgress', phase: 'post', index, total: urls.length, url: item.url });
          try {
            const html = await fetchTextRetry(item.url);
            if (cancelRequested) break;        // 抓取期间点了停止：不再解析、不再入队
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const payload = parsePost(doc, item.url);
            if (!payload) {
              skipped++;
              emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, reason: (globalThis.PawLang ? PawLang.pick('解析失败（非帖子页）', 'parse failed (not a post page)') : 'parse failed (not a post page)') });
            } else if (!explicit && !inDateRange(payload.date, opts.dateFrom, opts.dateTo)) {
              skipped++;
              emitProgress({ type: 'pawchiveCrawlProgress', phase: 'skip', url: item.url, date: payload.date });
            } else {
              if (cancelRequested) break;      // 入队前最后一道闸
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

  /* ---------------- 消息入口 ---------------- */

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'pawchiveScan') {
      sendResponse(scanPage());
      return;
    }
    if (msg.type === 'pawchiveCrawl') {
      crawl(msg).then(sendResponse);
      return true;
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
  });

  // 整页刷新 / 整站翻页后，如果之前停在勾选模式，就自动恢复（工具条 + 勾选框）
  try {
    const onPostPage = !!document.querySelector('section#page.site-section--post');
    if (!onPostPage && sessionStorage.getItem(SEL_MODE_KEY) === '1') enterSelection();
  } catch (e) { /* ignore */ }

  // 供调试 / 测试使用（content script 运行在 isolated world，不会泄漏给页面）
  globalThis.__pawchiveParse = {
    parsePost, scanPage, classifyLink, urlFilename, urlExt, inDateRange,
    filterCardsByDate, makeAuthorId, effectiveName, isFileExt, isDataUrl
  };
})();
