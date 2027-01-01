/** Pawchive Downloader - popup logic */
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

  // DOM integrity self-check: browsers cache unpacked-extension HTML, so after an update the HTML can still be the old version.
  // When a mismatch is detected, give clear recovery guidance instead of failing silently.
  const REQUIRED_IDS = ['pageKind', 'errorBox', 'optRename', 'optNaming', 'tplFolder', 'tplFile',
    'cFrom', 'cTo', 'btnPageSelect', 'btnCrawlAll', 'btnCrawlPage', 'scanBox', 'btnScanConfirm', 'btnScanExport', 'btnScanCancel', 'optSkipDone', 'optDownloadImages', 'optDownloadVideos', 'optDownloadAttachments', 'typeHint', 'optSameFolder', 'optFolderName',
    'cardsActions', 'btnDownload', 'dlBox', 'btnResume', 'verText'];
  const missingEls = REQUIRED_IDS.filter((id) => !document.getElementById(id));
  if (missingEls.length) {
    document.title = '⚠ Pawchive 插件需要彻底重启浏览器';
    els.pageKind.textContent = '⚠ 插件页面版本不完整';
    els.errorBox.textContent = '检测到旧版页面缓存（缺少元素: ' + missingEls.join(', ') + '）。';
    els.errorBox.textContent += '修复方法：完全退出 Edge/Chrome（关闭所有窗口；若开启了"后台运行"请先结束后台进程），重新打开浏览器，再在扩展管理页点击「重新加载」。';
    show(els.errorBox, true);
    return;   // stop initializing; a half-old/half-new state would cause more errors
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
      // Always send an empty value when disabled; the background then uses the default naming rules.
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
    // Older versions could save both custom naming and one-folder mode: one-folder mode wins (the user wants a single directory level).
    if (els.optNaming && els.optSameFolder && els.optSameFolder.checked) els.optNaming.checked = false;
    if (els.tplFolder) els.tplFolder.value = o.folderTemplate || '';
    if (els.tplFile) els.tplFile.value = o.fileTemplate || '';
    updateNamingUI();
    updateSameFolderUI();
    updateDownloadTypesUI();
    updatePathPreview();
  }

  /* ---------------- Naming rules (folder / filename templates) ---------------- */

  // Only these two placeholder groups are offered: folder structure and filename; download dir / absolute paths are never exposed.
  const FOLDER_TOKENS = [
    ['{authorId}', '作者 ID（如 patreon-kalina）'],
    ['{author}', '作者显示名'],
    ['{date}', '发布日期 2026-11-09'],
    ['{year}', '年 2026'],
    ['{month}', '月 11'],
    ['{day}', '日 09'],
    ['{title}', '帖子标题'],
    ['{postId}', '帖子 ID']
  ];
  const FILE_TOKENS = [
    ['{index}', '序号（1 / 01 / 001 自动补零）'],
    ['{name}', '原始文件名（不含扩展名）'],
    ['{ext}', '扩展名（默认自动附加）'],
    ['{date}', '发布日期'],
    ['{year}', '年'],
    ['{month}', '月'],
    ['{day}', '日'],
    ['{title}', '帖子标题'],
    ['{postId}', '帖子 ID'],
    ['{authorId}', '作者 ID']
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

  // Preview context: real fields on post pages, sample values on list pages
  function previewCtx() {
    const p = (scan && scan.kind === 'post' && scan.payload) || {};
    const date = /^\d{4}-\d{2}-\d{2}/.test(p.date || '') ? p.date.slice(0, 10) : '2026-01-01';
    return {
      authorId: (scan && scan.authorId) || p.author || 'author-id',
      author: p.author || (scan && scan.authorId) || '作者名',
      date,
      year: date.slice(0, 4), month: date.slice(5, 7), day: date.slice(8, 10),
      title: p.title || '帖子标题',
      postId: String(p.postId || '123456'),
      index: '01', name: 'raw-name', ext: 'jpeg'
    };
  }

  function expandTpl(tpl, ctx) {
    const out = String(tpl || '').replace(/\{(\w+)\}/g, (all, k) => (ctx[k] !== undefined ? String(ctx[k]) : all));
    // Collapse duplicate separators left by empty placeholders so leftovers like "-Title" do not appear
    return out.replace(/[-\s]*\/(?:[-\s]*\/)+/g, '/').replace(/-{2,}/g, '-')
      .split('/').map((s) => s.replace(/^[-\s]+|[-\s]+$/g, '')).filter(Boolean).join('/');
  }

  function updatePreviewLine() {
    if (!els.tplPreview) return;
    const on = !!(els.optNaming && els.optNaming.checked);
    if (!on) { els.tplPreview.textContent = ''; return; }
    const ctx = previewCtx();
    let folderTpl = ((els.tplFolder && els.tplFolder.value) || '').trim();
    let fileTpl = ((els.tplFile && els.tplFile.value) || '').trim();
    const folder = expandTpl(folderTpl || '{author}/{date}-{title}', ctx);
    if (!/\{index\}/.test(fileTpl)) fileTpl = fileTpl ? fileTpl + '-{index}' : '{index}';
    let name = expandTpl(fileTpl, ctx);
    if (!/\{ext\}/.test(fileTpl)) name += '.' + ctx.ext;
    els.tplPreview.textContent = `示例：${folder}/${name}`;
  }

  // "Put all images in one folder" is a standalone switch: when checked it keeps only one "author (or custom name)/" directory,
  // without per-post "date-title" subfolders and without requiring "images only".
  // It conflicts with custom naming rules because both control directory layout, so the two are mutually exclusive.
  function updateSameFolderUI() {
    const sameOn = !!(els.optSameFolder && els.optSameFolder.checked);
    const namingOn = !!(els.optNaming && els.optNaming.checked);
    if (els.sameFolderField) show(els.sameFolderField, true);   // always visible
    if (els.folderNameRow) show(els.folderNameRow, sameOn && !namingOn);
    if (els.optFolderName) {
      const def = (scan && scan.authorId) || '作者 ID';
      els.optFolderName.placeholder = `留空 = ${def}`;   // default is the author ID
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
    // One-folder mode enabled on a list page: only one author folder level
    if (!namingOn && scan && scan.kind === 'cards' && els.optSameFolder && els.optSameFolder.checked) {
      const custom = sanitizePreview((els.optFolderName && els.optFolderName.value) || '');
      els.pathPreview.textContent = (custom || scan.authorId || '作者 ID') + '/';
      return;
    }
    if (!scan || scan.kind !== 'post') { els.pathPreview.textContent = '作者/年-月-日-标题/'; return; }
    const p = scan.payload;
    const author = sanitizePreview(p.author) || 'unknown-author';
    const title = sanitizePreview((p.title || '').replace(EMOJI, '')) || `post-${p.postId}`;
    const sub = p.date ? `${p.date}-${title}` : title;
    els.pathPreview.textContent = [author, sub].filter(Boolean).join('/') + '/';
  }

  const EMOJI = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu;

  function showError(msg) {
    els.pageKind.textContent = '无法使用';
    els.errorBox.textContent = msg;
    show(els.errorBox, true);
  }

  function tag(text, cls) {
    const s = document.createElement('span');
    s.className = 'tag' + (cls ? ' ' + cls : '');
    s.textContent = text;
    return s;
  }

  /* ---------------- Render scan results ---------------- */

  function renderSelectionState() {
    const s = (scan && scan.selection) || {};
    if (els.selStatus) {
      els.selStatus.textContent = s.on
        ? `网页勾选模式已开启：已选 ${s.count || 0} 帖。点右侧按钮回到网页继续勾选。`
        : '';
    }
    if (els.btnPageSelect) {
      els.btnPageSelect.textContent = s.on ? '回到网页继续勾选' : '勾选当前页面需要下载的帖子';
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
    els.btnCrawlPage.textContent = `下载当前页面${n}帖内容`;
    els.btnCrawlPage.disabled = scanBusy || n === 0;
  }

  function previewSummaryText(preview) {
    const t = (preview && preview.totals) || {};
    const base = (t) => {
      const base = `共 ${t.posts || 0} 个帖子，${t.files || 0} 个文件（图片 ${t.images || 0}、视频 ${t.videos || 0}、附件 ${t.attachments || 0}、清单 ${t.txt || 0}）`;
      const extra = [];
      if (t.skipped) extra.push(`跳过 ${t.skipped} 帖`);
      if (t.failed) extra.push(`失败 ${t.failed} 帖`);
      return base + (extra.length ? '，' + extra.join('，') : '');
    };
    return base(t);
  }

  function kindLabel(kind) {
    if (kind === 'image') return "图片";
    if (kind === 'video') return "视频";
    if (kind === 'txt') return "清单";
    return "附件";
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
        meta.textContent = `${post.total || 0} ${"个文件"} · ${post.url || ''}`;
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
        empty.textContent = "没有可下载的文件。";
        nodes.push(empty);
      }
      els.scanList.replaceChildren(...nodes);
    }
    const totalPosts = (preview.totals && preview.totals.posts) || 0;
    if (els.btnScanConfirm) els.btnScanConfirm.disabled = totalPosts === 0;
    if (els.btnScanExport) els.btnScanExport.disabled = false;
    if (els.scanHint) els.scanHint.textContent = "请确认文件数量和对应内容，确认后才会开始下载。";
  }

  async function startScan(scope) {
    if (!tabId || scanBusy) return;
    const o = getOptions();
    if (!hasDownloadType(o)) {
      updateDownloadTypesUI();
      show(els.crawlProgress, true);
      if (els.crawlProgress) els.crawlProgress.textContent = "请至少勾选一种下载内容（图片、视频或附件）。";
      return;
    }
    scanBusy = true;
    updatePageDownloadButton();
    els.btnCrawlAll.disabled = true;
    if (els.btnPageSelect) els.btnPageSelect.disabled = true;
    clearScanPreview();
    startCrawlUi("正在扫描要下载的文件…");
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
        els.crawlProgress.textContent = (res && res.message) || "扫描失败";
        return;
      }
      renderScanPreview(res);
    } catch (e) {
      crawlActive = false;
      show(els.btnCrawlCancel, false);
      els.btnCrawlCancel.disabled = false;
      els.crawlProgress.textContent = "扫描失败" + ': ' + ((e && e.message) || e);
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
      els.pageKind.textContent = '帖子详情页';
      els.pAuthor.textContent = p.author || '(未知)';
      els.pTitle.textContent = p.title || '(无标题)';
      els.pDate.textContent = p.date || '(未知)';
      els.pCounts.replaceChildren(
        tag(`原图 ${p.images.length}`),
        tag(`视频 ${p.videos.length}`),
        tag(`云盘链接 ${(p.links.drive || []).length}`),
        tag(`视频链接 ${(p.links.video || []).length}`),
        tag(`附件 ${(p.links.attach || []).length + (p.attach || []).length}`)
      );
      show(els.postBox, true);
      show(els.actionBox, true);
    } else if (scan.kind === 'cards') {
      els.pageKind.textContent = '列表页（作者 / 搜索结果）';
      els.cUrl.textContent = scan.authorId || scan.url;
      els.cCount.textContent = `本页 ${scan.cards.length} 个帖子` + (scan.maxOffset > 0 ? `，分页到 o=${scan.maxOffset}` : '');
      updateSameFolderUI();   // author ID changed: refresh the "empty = ..." placeholder hint
      updateNamingUI();       // the {authorId} value in the naming preview must update as well
      renderSelectionState();
      show(els.cardsBox, true);
      show(els.cardsActions, true);
      updatePageDownloadButton();   // download buttons sit below the date filter
    } else {
      els.pageKind.textContent = '不支持的页面';
      showError('当前页面既不是帖子详情页，也没有帖子列表。请打开 Pawchive 的帖子或作者页面后重试。');
    }
    updatePathPreview();
  }

  /* ---------------- Download status polling ---------------- */

  let lastItemsJson = '';

  function renderDlState(st) {
    const failedCount = Math.max(Number(st.failedCount) || 0, ((st.failedJobs || []).length));
    if ((st.items || []).length === 0 && !st.running && !st.paused && failedCount === 0) { show(els.dlBox, false); return; }
    show(els.dlBox, true);
    // Active tasks (downloading)
    const act = st.active || [];
    if (act.length) {
      if (els.dlActive) els.dlActive.textContent = '正在下载：' + act.map((a) => {
        const pct = a.total > 0 ? ` (${Math.min(100, Math.round((a.received / a.total) * 100))}%)` : '';
        return a.filename.split('/').pop() + pct;
      }).join('、');
      if (els.dlActive) show(els.dlActive, true);
    } else {
      if (els.dlActive) show(els.dlActive, false);
    }
    if (els.btnPauseDl) els.btnPauseDl.disabled = !!st.paused;
    if (els.dlFailed) {
      show(els.dlFailed, failedCount > 0);
      if (failedCount > 0 && els.dlFailedText) {
        const last = (st.failedJobs || [])[(st.failedJobs || []).length - 1];
        els.dlFailedText.textContent = `${failedCount} 个任务失败` + (last && last.error ? `\n最近错误：${last.error}` : '') +
          '\n点击“重试失败项”重新加入队列。';
      }
      if (els.btnRetryFailed) els.btnRetryFailed.disabled = failedCount === 0;
    }
    // Paused notice (manual pause: queue waits for Resume)
    if (st.paused) {
      show(els.dlPaused, true);
      if (els.dlPausedText) els.dlPausedText.textContent = `已暂停：${st.pauseReason || '手动暂停'}。` +
        `\n在途下载已中断，剩余 ${st.queued} 个任务已保存，点「继续下载」才会继续。`;
    } else {
      show(els.dlPaused, false);
    }
    els.dlSummary.textContent = `队列 ${st.queued} · 已发送 ${st.sent} · 完成 ${st.completed}` +
      (st.failed || st.interrupted ? ` · 失败 ${st.failed + st.interrupted}` : '') +
      (st.retried ? ` · 重试 ${st.retried}` : '') +
      (st.namingConflict ? ' · ⚠ 文件名被其他扩展改写（Edge 下停用其他下载扩展，或移除并重载本插件）' : '');
    // Aggregate by file (show only the latest status per file to avoid noisy duplicates)
    const agg = new Map();
    st.items.forEach((it, idx) => agg.set(it.filename, { status: it.status, idx }));
    const uniq = [...agg.entries()].slice(-40).reverse();
    const json = JSON.stringify(uniq.map(([f, i]) => [f, i.status]));
    if (json === lastItemsJson) return;   // skip DOM rebuild when content is unchanged
    lastItemsJson = json;
    els.dlItems.replaceChildren(...uniq.map(([filename, info]) => {
      const div = document.createElement('div');
      div.className = 'item';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = filename;
      const st2 = document.createElement('span');
      st2.className = 'st-' + info.status;
      const map = { sending: '发送中', downloading: '下载中', done: '✓', failed: '✗', interrupted: '中断', retry: '↻ 重试' };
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

  /* ---------------- Events ---------------- */

  els.optRename.addEventListener('change', saveOptions);
  if (els.cDelay) els.cDelay.addEventListener('change', saveOptions);
  if (els.cFrom) els.cFrom.addEventListener('change', () => { updatePageDownloadButton(); saveOptions(); });
  if (els.cTo) els.cTo.addEventListener('change', () => { updatePageDownloadButton(); saveOptions(); });
  if (els.optSkipDone) els.optSkipDone.addEventListener('change', saveOptions);
  [els.optDownloadImages, els.optDownloadVideos, els.optDownloadAttachments].forEach((el) => {
    if (!el) return;
    el.addEventListener('change', () => { updateDownloadTypesUI(); saveOptions(); });
  });
  // The two directory rules are mutually exclusive: enabling one-folder mode disables custom naming and vice versa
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

  // Crawl progress area: reveal progress and stop button as soon as batch download starts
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
      els.postResult.textContent = '请至少勾选一种下载内容（图片、视频或附件）。';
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
        if (res.images) parts.push(`图片 ${res.images} 个`);
        if (res.videos) parts.push(`视频 ${res.videos} 个`);
        if (res.files) parts.push(`附件 ${res.files} 个`);
        els.postResult.textContent = `已加入下载队列：${parts.length ? parts.join('、') : '没有文件'}` + `\r\n目录：${res.folder}/`;
      } else {
        els.postResult.textContent = '加入队列失败：' + ((res && res.error) || '未知错误');
      }
    } catch (e) {
      show(els.postResult, true);
      els.postResult.textContent = '出错：' + e.message;
    } finally {
      els.btnDownload.disabled = false;
    }
  });

  // List page: hand selection to the page itself (in-page checkboxes + bottom-right toolbar), then close the popup
  els.btnPageSelect.addEventListener('click', async () => {
    if (!tabId) return;
    els.btnPageSelect.disabled = true;
    try {
      const res = await chrome.tabs.sendMessage(tabId, { type: 'pawchiveSelectMode', on: true });
      if (res && res.mode) {
        window.close();
        return;
      }
      if (els.selStatus) els.selStatus.textContent = '无法在网页上开启勾选，请刷新页面后重试。';
    } catch (e) {
      if (els.selStatus) els.selStatus.textContent = '无法在网页上开启勾选：' + e.message;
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
    startCrawlUi("正在确认下载范围并启动下载…");
    try {
      const res = await chrome.tabs.sendMessage(tabId, { type: 'pawchiveConfirmScan', scanId });
      if (!res || !res.started) {
        crawlActive = false;
        show(els.btnCrawlCancel, false);
        els.crawlProgress.textContent = (res && res.message) || "启动失败";
        els.btnScanConfirm.disabled = false;
        return;
      }
      clearScanPreview();
      crawlActive = true;
      show(els.btnCrawlCancel, true);
      els.btnCrawlCancel.disabled = false;
      els.crawlProgress.textContent = "已确认下载范围，开始下载…";
    } catch (e) {
      crawlActive = false;
      show(els.btnCrawlCancel, false);
      els.crawlProgress.textContent = "启动失败" + ': ' + ((e && e.message) || e);
      els.btnScanConfirm.disabled = false;
    }
  });
  if (els.btnScanExport) els.btnScanExport.addEventListener('click', async () => {
    if (!scanPreview) return;
    els.btnScanExport.disabled = true;
    if (els.scanHint) els.scanHint.textContent = "下载清单已导出" + '…';
    try {
      const res = await chrome.runtime.sendMessage({ type: 'pawchiveExportManifest', preview: scanPreview });
      if (els.scanHint) {
        els.scanHint.textContent = res && res.ok
          ? "下载清单已导出：" + res.filename
          : "导出失败：" + ((res && res.error) || '');
      }
    } catch (e) {
      if (els.scanHint) els.scanHint.textContent = "导出失败：" + ((e && e.message) || e);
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
    // Ask the page crawl to stop immediately, then let the background clear the queue and interrupt active downloads
    try { await chrome.tabs.sendMessage(tabId, { type: 'pawchiveCrawlCancel' }); } catch (e) { /* ignore */ }
    try { await chrome.runtime.sendMessage({ type: 'pawchiveStopQueue' }); } catch (e) { /* ignore */ }
    show(els.dlPaused, false);
    els.btnStopDl.disabled = false;
  });

  /* ---------------- Crawl progress messages ---------------- */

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
      case 'list': return `[列表] 第 ${msg.page}/${msg.pages} 页：${msg.url}`;
      case 'listExtend': return `[列表] 分页器之外继续追加第 ${msg.page} 页`;
      case 'listError': return `[列表] 抓取失败：${msg.url} (${msg.message})`;
      case 'earlyStop': return `[提前停止] 第 ${msg.page} 页起全部早于起始日期，停止翻页`;
      case 'post': return `[帖子] ${msg.index}/${msg.total}：${msg.url}`;
      case 'skip': return msg.already ? `[跳过] 已下载：${msg.url}` : `[跳过] ${msg.date || '无日期'} 不在时间范围：${msg.url}`;
      case 'postError': return `[帖子] 失败：${msg.url} (${msg.message})`;
      case 'postQueued': return `[帖子] ${msg.index}/${msg.total}：已入队 ${msg.jobs} 个文件`;
      case 'postWait': return `[下载] 第 ${msg.index}/${msg.total} 帖：剩余 ${msg.pending} 个（完成 ${msg.done}${msg.failed ? `，失败 ${msg.failed}` : ''}）`;
      case 'scan': return `[扫描] 第 ${msg.index}/${msg.total} 帖：${msg.url}`;
      case 'scanPost': return `[扫描] 第 ${msg.index}/${msg.total} 帖：${msg.jobs} 个文件`;
      case 'scanned': return `[扫描完成] ${msg.posts} 帖，${msg.files} 个文件`;
      case 'listed': return `[列表] 已加载 ${msg.count} 个帖子`;
      case 'done': {
        const parts = [`[完成] 成功 ${msg.posts} 帖`];
        if (msg.skipped) parts.push(`跳过 ${msg.skipped}`);
        if (msg.failed) parts.push(`失败 ${msg.failed}`);
        if (msg.cancelled) parts.push('（已手动停止）');
        return parts.join('，');
      }
      default: return '';
    }
  }

  /* ---------------- Startup ---------------- */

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
    } catch (e) { /* use defaults if option loading fails */ }

    let activeTab = null;
    try {
      [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch (e) {
      showError('找不到当前标签页');
      return;
    }
    if (!activeTab || !activeTab.id) return showError('找不到当前标签页');
    tabId = activeTab.id;

    try {
      scan = await requestPageScan(tabId);
    } catch (e) {
      if (e && e.code === 'not-ready') {
        showError('当前页面还没有加载插件脚本（扩展刚更新或页面未刷新）。请刷新页面（F5）后再打开插件；若仍然失败，请在扩展管理页重新加载本插件。');
      } else {
        showError('本插件只支持 pawchive.pw 站点。请先打开 Pawchive 的帖子页面或作者页面，再点击插件图标。');
      }
      return;
    }
    if (!scan) {
      showError('页面扫描没有返回结果。请刷新页面后重试。');
      return;
    }
    try {
      renderScan();
    } catch (e) {
      showError('页面解析失败：' + ((e && e.message) || e) + '。请刷新页面后重试。');
    }
  })();
})();
