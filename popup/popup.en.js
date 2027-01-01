/** Pawchive Downloader - popup logic (English UI) */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const els = {
    pageKind: $('pageKind'),
    errorBox: $('errorBox'),
    postBox: $('postBox'), cardsBox: $('cardsBox'), optBox: $('optBox'), actionBox: $('actionBox'),
    cardsActions: $('cardsActions'),
    pAuthor: $('pAuthor'), pTitle: $('pTitle'), pDate: $('pDate'), pCounts: $('pCounts'),
    cUrl: $('cUrl'), cCount: $('cCount'), cDelay: $('cDelay'), selStatus: $('selStatus'),
    cFrom: $('cFrom'), cTo: $('cTo'), btnPageSelect: $('btnPageSelect'),
    btnCrawlAll: $('btnCrawlAll'),
    btnCrawlPage: $('btnCrawlPage'),
    btnCrawlCancel: $('btnCrawlCancel'), crawlProgress: $('crawlProgress'),
    scanBox: $('scanBox'), scanTitle: $('scanTitle'), scanSummary: $('scanSummary'),
    scanList: $('scanList'), btnScanConfirm: $('btnScanConfirm'), btnScanExport: $('btnScanExport'),
    btnScanCancel: $('btnScanCancel'), scanHint: $('scanHint'),
    optRename: $('optRename'), pathPreview: $('pathPreview'),
    optNaming: $('optNaming'), namingBox: $('namingBox'), tplFolder: $('tplFolder'), tplFile: $('tplFile'),
    chipsFolder: $('chipsFolder'), chipsFile: $('chipsFile'), tplPreview: $('tplPreview'),
    optSkipDone: $('optSkipDone'), optDownloadImages: $('optDownloadImages'), optDownloadVideos: $('optDownloadVideos'), optDownloadAttachments: $('optDownloadAttachments'), typeHint: $('typeHint'), optSameFolder: $('optSameFolder'),
    dlFailed: $('dlFailed'), dlFailedText: $('dlFailedText'), btnRetryFailed: $('btnRetryFailed'),
    sameFolderField: $('sameFolderField'), folderNameRow: $('folderNameRow'),
    optFolderName: $('optFolderName'),
    btnDownload: $('btnDownload'), postResult: $('postResult'),
    dlBox: $('dlBox'), dlSummary: $('dlSummary'), dlItems: $('dlItems'),
    dlPaused: $('dlPaused'), dlPausedText: $('dlPausedText'), btnResume: $('btnResume'),
    btnMonitor: $('btnMonitor'), btnMonitor2: $('btnMonitor2'), btnPauseDl: $('btnPauseDl'), btnStopDl: $('btnStopDl'),
    dlActive: $('dlActive'), verText: $('verText')
  };

  function show(el, on) { el.classList.toggle('hidden', !on); }

  // DOM integrity check: browsers cache unpacked-extension HTML, so after an update the
  // page can still be the old version. Report it clearly instead of silently failing.
  const REQUIRED_IDS = ['pageKind', 'errorBox', 'optRename', 'optNaming', 'tplFolder', 'tplFile',
    'cFrom', 'cTo', 'btnPageSelect', 'btnCrawlAll', 'btnCrawlPage', 'scanBox', 'btnScanConfirm', 'btnScanExport', 'btnScanCancel', 'optSkipDone', 'optDownloadImages', 'optDownloadVideos', 'optDownloadAttachments', 'typeHint', 'optSameFolder', 'optFolderName',
    'cardsActions', 'btnDownload', 'dlBox', 'btnResume', 'verText'];
  const missingEls = REQUIRED_IDS.filter((id) => !document.getElementById(id));
  if (missingEls.length) {
    document.title = '⚠ Pawchive Downloader needs a full browser restart';
    els.pageKind.textContent = '⚠ Extension page is outdated';
    els.errorBox.textContent = 'Old cached extension page detected (missing elements: ' + missingEls.join(', ') + '). ';
    els.errorBox.textContent += 'Fix: fully quit Edge/Chrome (close all windows; if "continue running background apps" is enabled, end the background process first), reopen the browser, then click "Reload" on the extensions page.';
    show(els.errorBox, true);
    return;
  }

  let scan = null;      // content-script scan result
  let tabId = null;
  let crawlActive = false;
  let receivedPosts = 0;
  let scanPreview = null;
  let scanBusy = false;

  // Download-type switches apply to every download mode (single post, page, all posts, in-page selection).
  // sameFolder only applies to author-page batches and in-page selection downloads.
  const DEFAULT_OPTIONS = {
    rename: true, delay: 800, scope: 'all', limit: 0,
    dateFrom: '', dateTo: '', skipDone: true,
    downloadImages: true, downloadVideos: true, downloadAttachments: true,
    sameFolder: false, folderName: '', naming: false, folderTemplate: '', fileTemplate: ''
  };

  function getOptions() {
    const naming = !!(els.optNaming && els.optNaming.checked);
    return {
      rename: els.optRename.checked,
      delay: Math.max(0, parseInt((els.cDelay && els.cDelay.value) || '0', 10) || 0),
      scope: 'all',
      limit: 0,
      dateFrom: (els.cFrom && els.cFrom.value) || '',
      dateTo: (els.cTo && els.cTo.value) || '',
      skipDone: !(els.optSkipDone && !els.optSkipDone.checked),
      downloadImages: !!(els.optDownloadImages && els.optDownloadImages.checked),
      downloadVideos: !!(els.optDownloadVideos && els.optDownloadVideos.checked),
      downloadAttachments: !!(els.optDownloadAttachments && els.optDownloadAttachments.checked),
      sameFolder: !!(els.optSameFolder && els.optSameFolder.checked),
      folderName: ((els.optFolderName && els.optFolderName.value) || '').trim(),
      // Off = send empty templates, so the background uses the default rules
      naming,
      folderTemplate: naming ? ((els.tplFolder && els.tplFolder.value) || '').trim() : '',
      fileTemplate: naming ? ((els.tplFile && els.tplFile.value) || '').trim() : ''
    };
  }

  function hasDownloadType(o) {
    return !!(o && (o.downloadImages || o.downloadVideos || o.downloadAttachments));
  }

  function updateDownloadTypesUI() {
    const on = ['optDownloadImages', 'optDownloadVideos', 'optDownloadAttachments']
      .some((id) => els[id] && els[id].checked);
    if (els.typeHint) show(els.typeHint, !on);
  }

  function saveOptions() {
    chrome.storage.local.set({ options: getOptions() });
    updatePathPreview();
  }

  async function loadOptions() {
    const { options } = await chrome.storage.local.get('options');
    const o = Object.assign({}, DEFAULT_OPTIONS, options || {});
    // Legacy options only carried imagesOnly; map it onto the three independent switches once.
    const hasTypeFlags = !!(options && (options.downloadImages !== undefined
      || options.downloadVideos !== undefined || options.downloadAttachments !== undefined));
    if (!hasTypeFlags && options && options.imagesOnly) {
      o.downloadImages = true;
      o.downloadVideos = false;
      o.downloadAttachments = false;
    }
    els.optRename.checked = !!o.rename;
    if (els.cDelay) els.cDelay.value = o.delay;
    if (els.cFrom) els.cFrom.value = o.dateFrom || '';
    if (els.cTo) els.cTo.value = o.dateTo || '';
    if (els.optSkipDone) els.optSkipDone.checked = o.skipDone !== false;
    if (els.optDownloadImages) els.optDownloadImages.checked = o.downloadImages !== false;
    if (els.optDownloadVideos) els.optDownloadVideos.checked = o.downloadVideos !== false;
    if (els.optDownloadAttachments) els.optDownloadAttachments.checked = o.downloadAttachments !== false;
    if (els.optSameFolder) els.optSameFolder.checked = !!o.sameFolder;
    if (els.optFolderName) els.optFolderName.value = o.folderName || '';
    if (els.optNaming) els.optNaming.checked = !!o.naming;
    // Older versions could store both naming rules and "one folder": keep "one folder"
    // (checking it means the user wants a single flat directory).
    if (els.optNaming && els.optSameFolder && els.optSameFolder.checked) els.optNaming.checked = false;
    if (els.tplFolder) els.tplFolder.value = o.folderTemplate || '';
    if (els.tplFile) els.tplFile.value = o.fileTemplate || '';
    updateNamingUI();
    updateSameFolderUI();
    updateDownloadTypesUI();
    updatePathPreview();
  }

  /* ---------------- naming rules (folder / filename templates) ---------------- */

  // Only these two kinds of placeholders are exposed: folder structure and filename.
  // Download location / absolute paths are deliberately not configurable.
  const FOLDER_TOKENS = [
    ['{authorId}', 'Author ID (e.g. patreon-kalina)'],
    ['{author}', 'Author display name'],
    ['{date}', 'Publish date 2026-11-09'],
    ['{year}', 'Year 2026'],
    ['{month}', 'Month 11'],
    ['{day}', 'Day 09'],
    ['{title}', 'Post title'],
    ['{postId}', 'Post ID']
  ];
  const FILE_TOKENS = [
    ['{index}', 'Index (1 / 01 / 001, auto padded)'],
    ['{name}', 'Original filename (no extension)'],
    ['{ext}', 'Extension (appended automatically)'],
    ['{date}', 'Publish date'],
    ['{year}', 'Year'],
    ['{month}', 'Month'],
    ['{day}', 'Day'],
    ['{title}', 'Post title'],
    ['{postId}', 'Post ID'],
    ['{authorId}', 'Author ID']
  ];

  function buildChips(box, tokens, input) {
    if (!box || !input) return;
    box.replaceChildren(...tokens.map(([tok, tip]) => {
      const b = document.createElement('span');
      b.className = 'chip';
      b.textContent = tok;
      b.title = tip;
      b.addEventListener('click', () => insertToken(input, tok));
      return b;
    }));
  }

  function insertToken(input, tok) {
    const s = input.selectionStart ?? input.value.length;
    const e = input.selectionEnd ?? s;
    input.value = input.value.slice(0, s) + tok + input.value.slice(e);
    input.focus();
    input.selectionStart = input.selectionEnd = s + tok.length;
    saveOptions();
  }

  function updateNamingUI() {
    const on = !!(els.optNaming && els.optNaming.checked);
    if (els.namingBox) show(els.namingBox, on);
    updatePreviewLine();
  }

  function previewCtx() {
    const p = (scan && scan.kind === 'post' && scan.payload) || {};
    const date = /^\d{4}-\d{2}-\d{2}/.test(p.date || '') ? p.date.slice(0, 10) : '2026-01-01';
    return {
      authorId: (scan && scan.authorId) || p.author || 'author-id',
      author: p.author || (scan && scan.authorId) || 'Author',
      date,
      year: date.slice(0, 4), month: date.slice(5, 7), day: date.slice(8, 10),
      title: p.title || 'Post title',
      postId: String(p.postId || '123456'),
      index: '01', name: 'raw-name', ext: 'jpeg'
    };
  }

  function expandTpl(tpl, ctx) {
    const out = String(tpl || '').replace(/\{(\w+)\}/g, (all, k) => (ctx[k] !== undefined ? String(ctx[k]) : all));
    return out.replace(/[-\s]*\/(?:[-\s]*\/)+/g, '/').replace(/-{2,}/g, '-')
      .split('/').map((s) => s.replace(/^[-\s]+|[-\s]+$/g, '')).filter(Boolean).join('/');
  }

  function updatePreviewLine() {
    if (!els.tplPreview) return;
    const on = !!(els.optNaming && els.optNaming.checked);
    if (!on) { els.tplPreview.textContent = ''; return; }
    const ctx = previewCtx();
    const folderTpl = ((els.tplFolder && els.tplFolder.value) || '').trim();
    let fileTpl = ((els.tplFile && els.tplFile.value) || '').trim();
    const folder = expandTpl(folderTpl || '{author}/{date}-{title}', ctx);
    if (!/\{index\}/.test(fileTpl)) fileTpl = fileTpl ? fileTpl + '-{index}' : '{index}';
    let name = expandTpl(fileTpl, ctx);
    if (!/\{ext\}/.test(fileTpl)) name += '.' + ctx.ext;
    els.tplPreview.textContent = 'Example: ' + folder + '/' + name;
  }

  // "One folder" is a standalone switch: it keeps a single "author (or custom name)/" level
  // and stops creating per-post "date-title" subfolders, with or without "images only".
  // It and "custom naming rules" are two different directory rules, so they are made mutually exclusive.
  function updateSameFolderUI() {
    const sameOn = !!(els.optSameFolder && els.optSameFolder.checked);
    const namingOn = !!(els.optNaming && els.optNaming.checked);
    if (els.sameFolderField) show(els.sameFolderField, true);   // always visible
    if (els.folderNameRow) show(els.folderNameRow, sameOn && !namingOn);
    if (els.optFolderName) {
      const def = (scan && scan.authorId) || 'author ID';
      els.optFolderName.placeholder = 'Empty = ' + def;   // default folder name is the author ID
    }
    if (els.optSameFolder) els.optSameFolder.disabled = namingOn;
  }

  function sanitizePreview(s) {
    return (s || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function updatePathPreview() {
    const namingOn = !!(els.optNaming && els.optNaming.checked);
    const folderTpl = namingOn ? ((els.tplFolder && els.tplFolder.value) || '').trim() : '';
    if (folderTpl) {
      els.pathPreview.textContent = expandTpl(folderTpl, previewCtx()) + '/';
      return;
    }
    // List page with "all images in one folder": a single author-named level only
    if (!namingOn && scan && scan.kind === 'cards' && els.optSameFolder && els.optSameFolder.checked) {
      const custom = sanitizePreview((els.optFolderName && els.optFolderName.value) || '');
      els.pathPreview.textContent = (custom || scan.authorId || 'author ID') + '/';
      return;
    }
    if (!scan || scan.kind !== 'post') { els.pathPreview.textContent = 'Author/YYYY-MM-DD-Title/'; return; }
    const p = scan.payload;
    const author = sanitizePreview(p.author) || 'unknown-author';
    const title = sanitizePreview((p.title || '').replace(EMOJI, '')) || `post-${p.postId}`;
    const sub = p.date ? `${p.date}-${title}` : title;
    els.pathPreview.textContent = [author, sub].filter(Boolean).join('/') + '/';
  }

  const EMOJI = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu;

  function showError(msg) {
    els.pageKind.textContent = 'Unavailable';
    els.errorBox.textContent = msg;
    show(els.errorBox, true);
  }

  function tag(text, cls) {
    const s = document.createElement('span');
    s.className = 'tag' + (cls ? ' ' + cls : '');
    s.textContent = text;
    return s;
  }

  /* ---------------- render scan result ---------------- */

  function renderSelectionState() {
    const s = (scan && scan.selection) || {};
    if (els.selStatus) {
      els.selStatus.textContent = s.on
        ? `Selection mode is on: ${s.count || 0} posts selected. Click the button to go back to the page.`
        : '';
    }
    if (els.btnPageSelect) {
      els.btnPageSelect.textContent = s.on ? 'Back to the page' : 'Select posts to download on this page';
    }
  }

  function inDateRangeLocal(date, from, to) {
    if (!from && !to) return true;
    if (!date) return false;
    if (from && date < from) return false;
    if (to && date > to) return false;
    return true;
  }

  function pageCardsInRange() {
    if (!scan || scan.kind !== 'cards' || !Array.isArray(scan.cards)) return [];
    const from = (els.cFrom && els.cFrom.value) || '';
    const to = (els.cTo && els.cTo.value) || '';
    return scan.cards.filter((c) => inDateRangeLocal(c.date || '', from, to));
  }

  function updatePageDownloadButton() {
    if (!els.btnCrawlPage) return;
    const n = pageCardsInRange().length;
    els.btnCrawlPage.textContent = `Download ${n} post${n === 1 ? '' : 's'} on this page`;
    els.btnCrawlPage.disabled = scanBusy || n === 0;
  }

  function previewSummaryText(preview) {
    const t = (preview && preview.totals) || {};
    const base = (t) => {
      const base = `${t.posts || 0} posts, ${t.files || 0} files (images ${t.images || 0}, videos ${t.videos || 0}, attachments ${t.attachments || 0}, text ${t.txt || 0})`;
      const extra = [];
      if (t.skipped) extra.push(`${t.skipped} skipped`);
      if (t.failed) extra.push(`${t.failed} failed`);
      return base + (extra.length ? ', ' + extra.join(', ') : '');
    };
    return base(t);
  }

  function kindLabel(kind) {
    if (kind === 'image') return "image";
    if (kind === 'video') return "video";
    if (kind === 'txt') return "text";
    return "file";
  }

  function clearScanPreview() {
    scanPreview = null;
    if (els.scanList) els.scanList.replaceChildren();
    show(els.scanBox, false);
  }

  function renderScanPreview(preview) {
    scanPreview = preview;
    show(els.scanBox, true);
    if (els.scanSummary) els.scanSummary.textContent = previewSummaryText(preview);
    if (els.scanList) {
      const nodes = [];
      (preview.posts || []).forEach((post, i) => {
        const block = document.createElement('div');
        block.className = 'scan-post';
        const title = document.createElement('div');
        title.className = 'scan-post-title';
        title.textContent = `${i + 1}. ${post.title || post.url}` + (post.date ? ` (${post.date})` : '');
        const meta = document.createElement('div');
        meta.className = 'scan-post-meta';
        meta.textContent = `${post.total || 0} ${"files"} · ${post.url || ''}`;
        const files = document.createElement('div');
        files.className = 'scan-files';
        (post.files || []).forEach((f) => {
          const row = document.createElement('div');
          row.className = 'scan-file';
          row.textContent = `[${kindLabel(f.kind)}] ${f.filename || ''}`;
          if (f.url && f.kind !== 'txt') {
            const u = document.createElement('span');
            u.className = 'scan-url';
            u.textContent = ' — ' + f.url;
            row.appendChild(u);
          }
          files.appendChild(row);
        });
        block.append(title, meta, files);
        nodes.push(block);
      });
      if (!nodes.length) {
        const empty = document.createElement('div');
        empty.className = 'scan-empty';
        empty.textContent = "No downloadable files were found.";
        nodes.push(empty);
      }
      els.scanList.replaceChildren(...nodes);
    }
    const totalPosts = (preview.totals && preview.totals.posts) || 0;
    if (els.btnScanConfirm) els.btnScanConfirm.disabled = totalPosts === 0;
    if (els.btnScanExport) els.btnScanExport.disabled = false;
    if (els.scanHint) els.scanHint.textContent = "Check the file count and contents first; downloading starts only after you confirm.";
  }

  async function startScan(scope) {
    if (!tabId || scanBusy) return;
    const o = getOptions();
    if (!hasDownloadType(o)) {
      updateDownloadTypesUI();
      show(els.crawlProgress, true);
      if (els.crawlProgress) els.crawlProgress.textContent = "Select at least one download type (images, videos or attachments).";
      return;
    }
    scanBusy = true;
    updatePageDownloadButton();
    els.btnCrawlAll.disabled = true;
    if (els.btnPageSelect) els.btnPageSelect.disabled = true;
    clearScanPreview();
    startCrawlUi("Scanning files to download…");
    try {
      const res = await chrome.tabs.sendMessage(tabId, {
        type: 'pawchiveScanPlan',
        scope,
        maxOffset: (scan && scan.maxOffset) || 0,
        delay: o.delay,
        dateFrom: o.dateFrom,
        dateTo: o.dateTo,
        skipDone: o.skipDone,
        options: o
      });
      crawlActive = false;
      show(els.btnCrawlCancel, false);
      els.btnCrawlCancel.disabled = false;
      if (!res || !res.ok) {
        els.crawlProgress.textContent = (res && res.message) || "Scan failed";
        return;
      }
      renderScanPreview(res);
    } catch (e) {
      crawlActive = false;
      show(els.btnCrawlCancel, false);
      els.btnCrawlCancel.disabled = false;
      els.crawlProgress.textContent = "Scan failed" + ': ' + ((e && e.message) || e);
    } finally {
      scanBusy = false;
      els.btnCrawlAll.disabled = false;
      if (els.btnPageSelect) els.btnPageSelect.disabled = false;
      updatePageDownloadButton();
    }
  }

  function renderScan() {
    show(els.optBox, true);
    if (scan.kind === 'post') {
      const p = scan.payload;
      els.pageKind.textContent = 'Post page';
      els.pAuthor.textContent = p.author || '(unknown)';
      els.pTitle.textContent = p.title || '(untitled)';
      els.pDate.textContent = p.date || '(unknown)';
      els.pCounts.replaceChildren(
        tag(`Images ${p.images.length}`),
        tag(`Videos ${p.videos.length}`),
        tag(`Cloud links ${(p.links.drive || []).length}`),
        tag(`Video links ${(p.links.video || []).length}`),
        tag(`Attachments ${(p.links.attach || []).length + (p.attach || []).length}`)
      );
      show(els.postBox, true);
      show(els.actionBox, true);
    } else if (scan.kind === 'cards') {
      els.pageKind.textContent = 'List page (author / search results)';
      els.cUrl.textContent = scan.authorId || scan.url;
      els.cCount.textContent = `${scan.cards.length} posts on this page` + (scan.maxOffset > 0 ? `, paginated to o=${scan.maxOffset}` : '');
      updateSameFolderUI();   // author ID changed: refresh the "Empty = "  placeholder
      updateNamingUI();       // and the {authorId} shown in the naming preview
      renderSelectionState();
      show(els.cardsBox, true);
      show(els.cardsActions, true);
      updatePageDownloadButton();   // download buttons sit below the date filter
    } else {
      els.pageKind.textContent = 'Unsupported page';
      showError('This page is neither a post page nor a post list. Open a Pawchive post or author page and try again.');
    }
    updatePathPreview();
  }

  /* ---------------- download state polling ---------------- */

  let lastItemsJson = '';

  function renderDlState(st) {
    const failedCount = Math.max(Number(st.failedCount) || 0, ((st.failedJobs || []).length));
    if ((st.items || []).length === 0 && !st.running && !st.paused && failedCount === 0) { show(els.dlBox, false); return; }
    show(els.dlBox, true);
    const act = st.active || [];
    if (act.length) {
      if (els.dlActive) els.dlActive.textContent = 'Downloading: ' + act.map((a) => {
        const pct = a.total > 0 ? ` (${Math.min(100, Math.round((a.received / a.total) * 100))}%)` : '';
        return a.filename.split('/').pop() + pct;
      }).join(', ');
      if (els.dlActive) show(els.dlActive, true);
    } else {
      if (els.dlActive) show(els.dlActive, false);
    }
    if (els.btnPauseDl) els.btnPauseDl.disabled = !!st.paused;
    if (els.dlFailed) {
      show(els.dlFailed, failedCount > 0);
      if (failedCount > 0 && els.dlFailedText) {
        const last = (st.failedJobs || [])[(st.failedJobs || []).length - 1];
        els.dlFailedText.textContent = `${failedCount} failed task(s)` + (last && last.error ? `\nLast error: ${last.error}` : '') +
          '\nClick "Retry failed" to re-queue them.';
      }
      if (els.btnRetryFailed) els.btnRetryFailed.disabled = failedCount === 0;
    }
    if (st.paused) {
      show(els.dlPaused, true);
      if (els.dlPausedText) els.dlPausedText.textContent = `Paused: ${st.pauseReason || 'manual pause'}.` +
        `\nIn-flight downloads were cancelled. ${st.queued} tasks are saved. Click "Resume" to continue.`;
    } else {
      show(els.dlPaused, false);
    }
    els.dlSummary.textContent = `Queued ${st.queued} · Sent ${st.sent} · Done ${st.completed}` +
      (st.failed || st.interrupted ? ` · Failed ${st.failed + st.interrupted}` : '') +
      (st.retried ? ` · Retried ${st.retried}` : '') +
      (st.namingConflict ? ' · ⚠ Filenames overridden by another extension (disable it in Edge, or remove and re-add this extension)' : '');
    const agg = new Map();
    st.items.forEach((it, idx) => agg.set(it.filename, { status: it.status, idx }));
    const uniq = [...agg.entries()].slice(-40).reverse();
    const json = JSON.stringify(uniq.map(([f, i]) => [f, i.status]));
    if (json === lastItemsJson) return;
    lastItemsJson = json;
    els.dlItems.replaceChildren(...uniq.map(([filename, info]) => {
      const div = document.createElement('div');
      div.className = 'item';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = filename;
      const st2 = document.createElement('span');
      st2.className = 'st-' + info.status;
      const map = { sending: 'sending', downloading: 'downloading', done: '✓', failed: '✗', interrupted: 'interrupted', retry: '↻ retry' };
      st2.textContent = map[info.status] || info.status;
      div.append(name, st2);
      return div;
    }));
  }

  setInterval(async () => {
    try {
      const st = await chrome.runtime.sendMessage({ type: 'pawchiveGetState' });
      if (st) renderDlState(st);
    } catch (e) { /* ignore */ }
  }, 500);

  /* ---------------- events ---------------- */

  els.optRename.addEventListener('change', saveOptions);
  if (els.cDelay) els.cDelay.addEventListener('change', saveOptions);
  if (els.cFrom) els.cFrom.addEventListener('change', () => { updatePageDownloadButton(); saveOptions(); });
  if (els.cTo) els.cTo.addEventListener('change', () => { updatePageDownloadButton(); saveOptions(); });
  if (els.optSkipDone) els.optSkipDone.addEventListener('change', saveOptions);
  [els.optDownloadImages, els.optDownloadVideos, els.optDownloadAttachments].forEach((el) => {
    if (!el) return;
    el.addEventListener('change', () => { updateDownloadTypesUI(); saveOptions(); });
  });
  // Two directory rules are mutually exclusive: turning one on turns the other off
  if (els.optSameFolder) els.optSameFolder.addEventListener('change', () => {
    if (els.optSameFolder.checked && els.optNaming && els.optNaming.checked) {
      els.optNaming.checked = false;
      updateNamingUI();
    }
    updateSameFolderUI();
    saveOptions();
  });
  if (els.optFolderName) els.optFolderName.addEventListener('change', saveOptions);
  buildChips(els.chipsFolder, FOLDER_TOKENS, els.tplFolder);
  buildChips(els.chipsFile, FILE_TOKENS, els.tplFile);
  if (els.optNaming) els.optNaming.addEventListener('change', () => {
    if (els.optNaming.checked && els.optSameFolder && els.optSameFolder.checked) els.optSameFolder.checked = false;
    updateNamingUI();
    updateSameFolderUI();
    saveOptions();
  });
  [els.tplFolder, els.tplFile].forEach((el) => {
    if (!el) return;
    el.addEventListener('input', () => { updatePreviewLine(); updatePathPreview(); });
    el.addEventListener('change', saveOptions);
  });

  const openMonitorWin = async () => {
    try { await chrome.runtime.sendMessage({ type: 'pawchiveOpenMonitor' }); } catch (e) { /* ignore */ }
    window.close();
  };
  els.btnMonitor.addEventListener('click', openMonitorWin);
  els.btnMonitor2.addEventListener('click', openMonitorWin);

  // Crawl progress box: show it (and the stop button) as soon as a batch starts
  function startCrawlUi(text) {
    crawlActive = true;
    show(els.crawlProgress, true);
    show(els.btnCrawlCancel, true);
    els.btnCrawlCancel.disabled = false;
    if (els.crawlProgress) els.crawlProgress.textContent = text || '';
  }

  els.btnDownload.addEventListener('click', async () => {
    if (!scan || scan.kind !== 'post') return;
    const o = getOptions();
    if (!hasDownloadType(o)) {
      updateDownloadTypesUI();
      show(els.postResult, true);
      els.postResult.textContent = 'Select at least one download type (images, videos or attachments).';
      return;
    }
    els.btnDownload.disabled = true;
    try {
      // Single-post download honors the download-type switches; sameFolder is an author-page batch switch.
      const opts = Object.assign({}, o, { sameFolder: false, skipDone: false });
      const res = await chrome.runtime.sendMessage({
        type: 'pawchiveEnqueue',
        payload: scan.payload,
        options: opts
      });
      show(els.postResult, true);
      if (res && res.ok) {
        const parts = [];
        if (res.images) parts.push(`${res.images} images`);
        if (res.videos) parts.push(`${res.videos} videos`);
        if (res.files) parts.push(`${res.files} attachments`);
        els.postResult.textContent = `Queued: ${parts.length ? parts.join(', ') : 'no files'}` + `\r\nFolder: ${res.folder}/`;
      } else {
        els.postResult.textContent = 'Failed to queue: ' + ((res && res.error) || 'unknown error');
      }
    } catch (e) {
      show(els.postResult, true);
      els.postResult.textContent = 'Error: ' + e.message;
    } finally {
      els.btnDownload.disabled = false;
    }
  });

  // List pages: selection is handed over to the page itself (in-page checkboxes + floating bar)
  els.btnPageSelect.addEventListener('click', async () => {
    if (!tabId) return;
    els.btnPageSelect.disabled = true;
    try {
      const res = await chrome.tabs.sendMessage(tabId, { type: 'pawchiveSelectMode', on: true });
      if (res && res.mode) {
        window.close();
        return;
      }
      if (els.selStatus) els.selStatus.textContent = 'Could not enable in-page selection. Reload the page and try again.';
    } catch (e) {
      if (els.selStatus) els.selStatus.textContent = 'Could not enable in-page selection: ' + e.message;
    } finally {
      els.btnPageSelect.disabled = false;
    }
  });
  // List page: scan the target posts/files first, show the preview, then download after confirmation.
  els.btnCrawlAll.addEventListener('click', () => startScan('all'));
  if (els.btnCrawlPage) els.btnCrawlPage.addEventListener('click', () => startScan('page'));
  if (els.btnScanConfirm) els.btnScanConfirm.addEventListener('click', async () => {
    if (!scanPreview || !tabId || scanBusy) return;
    els.btnScanConfirm.disabled = true;
    const scanId = scanPreview.scanId;
    startCrawlUi("Starting download…");
    try {
      const res = await chrome.tabs.sendMessage(tabId, { type: 'pawchiveConfirmScan', scanId });
      if (!res || !res.started) {
        crawlActive = false;
        show(els.btnCrawlCancel, false);
        els.crawlProgress.textContent = (res && res.message) || "Failed to start";
        els.btnScanConfirm.disabled = false;
        return;
      }
      clearScanPreview();
      crawlActive = true;
      show(els.btnCrawlCancel, true);
      els.btnCrawlCancel.disabled = false;
      els.crawlProgress.textContent = "Scope confirmed, starting download…";
    } catch (e) {
      crawlActive = false;
      show(els.btnCrawlCancel, false);
      els.crawlProgress.textContent = "Failed to start" + ': ' + ((e && e.message) || e);
      els.btnScanConfirm.disabled = false;
    }
  });
  if (els.btnScanExport) els.btnScanExport.addEventListener('click', async () => {
    if (!scanPreview) return;
    els.btnScanExport.disabled = true;
    if (els.scanHint) els.scanHint.textContent = "Download list exported" + '…';
    try {
      const res = await chrome.runtime.sendMessage({ type: 'pawchiveExportManifest', preview: scanPreview });
      if (els.scanHint) {
        els.scanHint.textContent = res && res.ok
          ? "Download list exported: " + res.filename
          : "Export failed: " + ((res && res.error) || '');
      }
    } catch (e) {
      if (els.scanHint) els.scanHint.textContent = "Export failed: " + ((e && e.message) || e);
    } finally {
      els.btnScanExport.disabled = false;
    }
  });
  if (els.btnScanCancel) els.btnScanCancel.addEventListener('click', async () => {
    const scanId = scanPreview ? scanPreview.scanId : '';
    if (scanId && tabId) {
      try { await chrome.tabs.sendMessage(tabId, { type: 'pawchiveDiscardScan', scanId }); } catch (e) { /* ignore */ }
    }
    clearScanPreview();
    crawlActive = false;
    show(els.btnCrawlCancel, false);
    show(els.crawlProgress, false);
  });

  els.btnCrawlCancel.addEventListener('click', async () => {
    try { await chrome.tabs.sendMessage(tabId, { type: 'pawchiveCrawlCancel' }); } catch (e) { /* ignore */ }
    els.btnCrawlCancel.disabled = true;
  });

  if (els.btnRetryFailed) els.btnRetryFailed.addEventListener('click', async () => {
    els.btnRetryFailed.disabled = true;
    lastItemsJson = '';
    try {
      await chrome.runtime.sendMessage({ type: 'pawchiveRetryFailed' });
      const st = await chrome.runtime.sendMessage({ type: 'pawchiveGetState' });
      if (st) renderDlState(st);
    } catch (e) {
      els.btnRetryFailed.disabled = false;
    }
  });

  els.btnResume.addEventListener('click', async () => {
    els.btnResume.disabled = true;
    try { await chrome.runtime.sendMessage({ type: 'pawchiveResumeQueue' }); } catch (e) { /* ignore */ }
    els.btnResume.disabled = false;
    show(els.dlPaused, false);
  });


  els.btnPauseDl.addEventListener('click', async () => {
    els.btnPauseDl.disabled = true;
    try { await chrome.runtime.sendMessage({ type: 'pawchivePauseQueue' }); } catch (e) { /* ignore */ }
    els.btnPauseDl.disabled = false;
  });

  els.btnStopDl.addEventListener('click', async () => {
    els.btnStopDl.disabled = true;
    // Stop the page-side crawl first, then let the background clear the queue and cancel in-flight downloads
    try { await chrome.tabs.sendMessage(tabId, { type: 'pawchiveCrawlCancel' }); } catch (e) { /* ignore */ }
    try { await chrome.runtime.sendMessage({ type: 'pawchiveStopQueue' }); } catch (e) { /* ignore */ }
    show(els.dlPaused, false);
    els.btnStopDl.disabled = false;
  });

  /* ---------------- crawl progress ---------------- */

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'pawchiveCrawlProgress') {
      if (!crawlActive) { crawlActive = true; show(els.crawlProgress, true); show(els.btnCrawlCancel, true); }
      const line = formatCrawlLine(msg);
      if (line) {
        els.crawlProgress.textContent = (els.crawlProgress.textContent + '\r\n' + line)
          .split('\r\n').slice(-60).join('\r\n');
        els.crawlProgress.scrollTop = els.crawlProgress.scrollHeight;
      }
      if (msg.phase === 'done') {
        crawlActive = false;
        els.btnCrawlCancel.disabled = false;
        show(els.btnCrawlCancel, false);
        if (tabId) {
          chrome.tabs.sendMessage(tabId, { type: 'pawchiveScan' }).then((s) => {
            if (s && s.kind === 'cards') { scan = s; renderSelectionState(); updatePageDownloadButton(); }
          }).catch(() => {});
        }
      }
    }
    if (msg.type === 'pawchivePost') receivedPosts++;
  });

  function formatCrawlLine(msg) {
    switch (msg.phase) {
      case 'list': return `[list] page ${msg.page}/${msg.pages}: ${msg.url}`;
      case 'listExtend': return `[list] extending beyond paginator: page ${msg.page}`;
      case 'listError': return `[list] fetch failed: ${msg.url} (${msg.message})`;
      case 'earlyStop': return `[early stop] page ${msg.page} and later are older than the start date; stopped paging`;
      case 'post': return `[post] ${msg.index}/${msg.total}: ${msg.url}`;
      case 'skip': return msg.already ? `[skip] already downloaded: ${msg.url}` : `[skip] ${msg.date || 'no date'} outside date range: ${msg.url}`;
      case 'postError': return `[post] failed: ${msg.url} (${msg.message})`;
      case 'postQueued': return `[post] ${msg.index}/${msg.total}: queued ${msg.jobs} files`;
      case 'postWait': return `[download] post ${msg.index}/${msg.total}: ${msg.pending} left (done ${msg.done}${msg.failed ? `, failed ${msg.failed}` : ''})`;
      case 'scan': return `[scan] post ${msg.index}/${msg.total}: ${msg.url}`;
      case 'scanPost': return `[scan] post ${msg.index}/${msg.total}: ${msg.jobs} files`;
      case 'scanned': return `[scan done] ${msg.posts} posts, ${msg.files} files`;
      case 'listed': return `[list] loaded ${msg.count} posts`;
      case 'done': {
        const parts = [`[done] ${msg.posts} posts succeeded`];
        if (msg.skipped) parts.push(`skipped ${msg.skipped}`);
        if (msg.failed) parts.push(`failed ${msg.failed}`);
        if (msg.cancelled) parts.push('(stopped manually)');
        return parts.join(', ');
      }
      default: return '';
    }
  }

  /* ---------------- start ---------------- */

  if (els.verText) els.verText.textContent = 'v' + chrome.runtime.getManifest().version;

  // Ask the tab for a page scan. If the content script is missing (for example after
  // installing, updating, or reloading the extension while the tab stayed open),
  // inject it once on demand and retry instead of reporting a false site error.
  async function requestPageScan(id) {
    try {
      return await chrome.tabs.sendMessage(id, { type: 'pawchiveScan' });
    } catch (firstError) {
      if (!chrome.scripting || !chrome.scripting.executeScript) {
        throw Object.assign(new Error('content script unavailable'), { code: 'not-ready' });
      }
      try {
        await chrome.scripting.executeScript({
          target: { tabId: id },
          files: ['lang.js', 'content/content.js']
        });
        if (chrome.scripting.insertCSS) {
          try {
            await chrome.scripting.insertCSS({
              target: { tabId: id },
              files: ['content/selection.css']
            });
          } catch (e) { /* styling is optional for scanning */ }
        }
      } catch (injectError) {
        // Host permission is missing: the active tab is not a pawchive page.
        throw Object.assign(new Error('not a pawchive page'), { code: 'not-site', cause: injectError });
      }
      try {
        return await chrome.tabs.sendMessage(id, { type: 'pawchiveScan' });
      } catch (secondError) {
        throw Object.assign(new Error('content script did not respond'), { code: 'not-ready', cause: secondError });
      }
    }
  }

  (async () => {
    try {
      await loadOptions();
    } catch (e) { /* fall back to defaults */ }

    let activeTab = null;
    try {
      [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch (e) {
      showError('No active tab found');
      return;
    }
    if (!activeTab || !activeTab.id) return showError('No active tab found');
    tabId = activeTab.id;

    try {
      scan = await requestPageScan(tabId);
    } catch (e) {
      if (e && e.code === 'not-ready') {
        showError('This page has not loaded the extension script yet (the extension was updated or the page was not refreshed). Refresh the page (F5), then open the extension again. If it still fails, reload the extension on the extensions page.');
      } else {
        showError('This extension only works on pawchive.pw. Open a Pawchive post or author page first, then click the extension icon.');
      }
      return;
    }
    if (!scan) {
      showError('The page scan returned no result. Refresh the page and try again.');
      return;
    }
    try {
      renderScan();
    } catch (e) {
      showError('Could not parse this page: ' + ((e && e.message) || e) + '. Refresh the page and try again.');
    }
  })();
})();
