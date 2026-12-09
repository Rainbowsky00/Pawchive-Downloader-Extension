/** Pawchive Downloader - popup 逻辑 */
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
    btnCrawlCancel: $('btnCrawlCancel'), crawlProgress: $('crawlProgress'),
    optRename: $('optRename'), pathPreview: $('pathPreview'),
    optNaming: $('optNaming'), namingBox: $('namingBox'), tplFolder: $('tplFolder'), tplFile: $('tplFile'),
    chipsFolder: $('chipsFolder'), chipsFile: $('chipsFile'), tplPreview: $('tplPreview'),
    optImagesOnly: $('optImagesOnly'), optSameFolder: $('optSameFolder'),
    sameFolderField: $('sameFolderField'), folderNameRow: $('folderNameRow'),
    optFolderName: $('optFolderName'),
    btnDownload: $('btnDownload'), postResult: $('postResult'),
    dlBox: $('dlBox'), dlSummary: $('dlSummary'), dlItems: $('dlItems'),
    dlPaused: $('dlPaused'), dlPausedText: $('dlPausedText'), btnResume: $('btnResume'),
    btnMonitor: $('btnMonitor'), btnMonitor2: $('btnMonitor2'), btnPauseDl: $('btnPauseDl'), btnStopDl: $('btnStopDl'),
    dlActive: $('dlActive'), verText: $('verText')
  };

  function show(el, on) { el.classList.toggle('hidden', !on); }

  // DOM 完整性自检：浏览器对未打包扩展的 HTML 有缓存，扩展更新后 HTML 可能仍是旧版。
  // 检测到不一致时给出明确的修复指引，而不是静默失效。
  const REQUIRED_IDS = ['pageKind', 'errorBox', 'optRename', 'optNaming', 'tplFolder', 'tplFile',
    'cFrom', 'cTo', 'btnPageSelect', 'btnCrawlAll', 'optImagesOnly', 'optSameFolder', 'optFolderName',
    'cardsActions', 'btnDownload', 'dlBox', 'btnResume', 'verText'];
  const missingEls = REQUIRED_IDS.filter((id) => !document.getElementById(id));
  if (missingEls.length) {
    document.title = '⚠ Pawchive 插件需要彻底重启浏览器';
    els.pageKind.textContent = '⚠ 插件页面版本不完整';
    els.errorBox.textContent = '检测到旧版页面缓存（缺少元素: ' + missingEls.join(', ') + '）。';
    els.errorBox.textContent += '修复方法：完全退出 Edge/Chrome（关闭所有窗口；若开启了"后台运行"请先结束后台进程），重新打开浏览器，再在扩展管理页点击「重新加载」。';
    show(els.errorBox, true);
    return;   // 不再初始化，避免半新半旧引发更多错误
  }

  let scan = null;      // 内容脚本扫描结果
  let tabId = null;
  let crawlActive = false;
  let receivedPosts = 0;

  // imagesOnly / sameFolder 只作用于「作者页批量下载」与「页内勾选下载」，
  // 单帖下载不受这两个开关影响（见 btnDownload 的处理）。
  const DEFAULT_OPTIONS = {
    rename: true, delay: 800, scope: 'all', limit: 0,
    dateFrom: '', dateTo: '', imagesOnly: false, sameFolder: false, folderName: '',
    naming: false, folderTemplate: '', fileTemplate: ''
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
      imagesOnly: !!(els.optImagesOnly && els.optImagesOnly.checked),
      sameFolder: !!(els.optSameFolder && els.optSameFolder.checked),
      folderName: ((els.optFolderName && els.optFolderName.value) || '').trim(),
      // 关闭时一律传空，后台即按默认规则命名
      naming,
      folderTemplate: naming ? ((els.tplFolder && els.tplFolder.value) || '').trim() : '',
      fileTemplate: naming ? ((els.tplFile && els.tplFile.value) || '').trim() : ''
    };
  }

  function saveOptions() {
    chrome.storage.local.set({ options: getOptions() });
    updatePathPreview();
  }

  async function loadOptions() {
    const { options } = await chrome.storage.local.get('options');
    const o = Object.assign({}, DEFAULT_OPTIONS, options || {});
    els.optRename.checked = !!o.rename;
    if (els.cDelay) els.cDelay.value = o.delay;
    if (els.cFrom) els.cFrom.value = o.dateFrom || '';
    if (els.cTo) els.cTo.value = o.dateTo || '';
    if (els.optImagesOnly) els.optImagesOnly.checked = !!o.imagesOnly;
    if (els.optSameFolder) els.optSameFolder.checked = !!o.sameFolder;
    if (els.optFolderName) els.optFolderName.value = o.folderName || '';
    if (els.optNaming) els.optNaming.checked = !!o.naming;
    // 老版本可能同时存了命名规则和「同一文件夹」：以「同一文件夹」为准（用户点它就是要只有一层目录）
    if (els.optNaming && els.optSameFolder && els.optSameFolder.checked) els.optNaming.checked = false;
    if (els.tplFolder) els.tplFolder.value = o.folderTemplate || '';
    if (els.tplFile) els.tplFile.value = o.fileTemplate || '';
    updateNamingUI();
    updateSameFolderUI();
    updatePathPreview();
  }

  /* ---------------- 命名规则（文件夹 / 文件名模板） ---------------- */

  // 只开放这两类占位符：文件夹结构与文件名，其余（下载目录、绝对路径）一概不开放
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

  // 预览用的上下文：帖子页取真实字段，列表页给示例值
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
    // 空占位符留下的重复分隔符收敛掉，避免出现 "-标题" 这种残渣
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

  // 「全部存到同一个文件夹」是一个独立开关：勾了它就只留一层「作者（或自定义名）/」目录，
  // 不再按帖子建「日期-标题」子目录，也不再需要先勾「只下载图片」。
  // 但它和「自定义命名规则」是两套目录规则，同时开启会互相打架，这里做成互斥。
  function updateSameFolderUI() {
    const sameOn = !!(els.optSameFolder && els.optSameFolder.checked);
    const namingOn = !!(els.optNaming && els.optNaming.checked);
    if (els.sameFolderField) show(els.sameFolderField, true);   // 始终可见
    if (els.folderNameRow) show(els.folderNameRow, sameOn && !namingOn);
    if (els.optFolderName) {
      const def = (scan && scan.authorId) || '作者 ID';
      els.optFolderName.placeholder = `留空 = ${def}`;   // 默认值就是作者 ID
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
    // 列表页勾了「全部存到同一个文件夹」：目录只有一层作者文件夹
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

  /* ---------------- 渲染扫描结果 ---------------- */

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
      updateSameFolderUI();   // 作者 ID 变了：刷新「留空 = 」占位提示
      updateNamingUI();       // 命名预览里的 {authorId} 也要跟着变
      renderSelectionState();
      show(els.cardsBox, true);
      show(els.cardsActions, true);   // 下载按钮在「筛选日期」下方
    } else {
      els.pageKind.textContent = '不支持的页面';
      showError('当前页面既不是帖子详情页，也没有帖子列表。请打开 Pawchive 的帖子或作者页面后重试。');
    }
    updatePathPreview();
  }

  /* ---------------- 下载状态轮询 ---------------- */

  let lastItemsJson = '';

  function renderDlState(st) {
    if (st.items.length === 0 && !st.running && !st.paused) { show(els.dlBox, false); return; }
    show(els.dlBox, true);
    // 在途任务（正在下载）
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
    // 暂停提示（站点限流时自动触发）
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
      (st.throttled ? ` · 限速降档 ${st.throttled}` : '') +
      (st.namingConflict ? ' · ⚠ 文件名被其他扩展改写（Edge 下停用其他下载扩展，或移除并重载本插件）' : '');
    // 按文件聚合（同一文件只显示最新状态，避免刷屏重复）
    const agg = new Map();
    st.items.forEach((it, idx) => agg.set(it.filename, { status: it.status, idx }));
    const uniq = [...agg.entries()].slice(-40).reverse();
    const json = JSON.stringify(uniq.map(([f, i]) => [f, i.status]));
    if (json === lastItemsJson) return;   // 内容没变就不重建 DOM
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

  /* ---------------- 事件 ---------------- */

  els.optRename.addEventListener('change', saveOptions);
  if (els.cDelay) els.cDelay.addEventListener('change', saveOptions);
  if (els.cFrom) els.cFrom.addEventListener('change', saveOptions);
  if (els.cTo) els.cTo.addEventListener('change', saveOptions);
  if (els.optImagesOnly) els.optImagesOnly.addEventListener('change', () => { updateSameFolderUI(); saveOptions(); });
  // 两套目录规则互斥：勾了「同一文件夹」就关掉命名规则，反之亦然，避免同时生效互相覆盖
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

  // 抓取进度区：点「批量下载」后先亮出进度和停止按钮
  function startCrawlUi(text) {
    crawlActive = true;
    show(els.crawlProgress, true);
    show(els.btnCrawlCancel, true);
    els.btnCrawlCancel.disabled = false;
    if (els.crawlProgress) els.crawlProgress.textContent = text || '';
  }

  els.btnDownload.addEventListener('click', async () => {
    if (!scan || scan.kind !== 'post') return;
    els.btnDownload.disabled = true;
    try {
      // 单帖下载：始终下整帖，「只下载图片 / 同一文件夹」是作者页批量下载用的开关
      const opts = Object.assign({}, getOptions(), { imagesOnly: false, sameFolder: false });
      const res = await chrome.runtime.sendMessage({
        type: 'pawchiveEnqueue',
        payload: scan.payload,
        options: opts
      });
      show(els.postResult, true);
      if (res && res.ok) {
        els.postResult.textContent = `已加入下载队列：图片 ${res.images} 个、视频 ${res.videos} 个` +
          (res.files ? `、附件 ${res.files} 个` : '') + `\r\n目录：${res.folder}/`;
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

  // 列表页：把勾选交给网页本身（页内勾选框 + 右下角工具条），弹窗随即关闭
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

  // 列表页：批量下载该作者的全部帖子（分页由内容脚本自己走完）
  els.btnCrawlAll.addEventListener('click', async () => {
    if (!tabId) return;
    const o = getOptions();
    els.btnCrawlAll.disabled = true;
    startCrawlUi('正在抓取该作者的全部帖子…');
    try {
      const res = await chrome.tabs.sendMessage(tabId, {
        type: 'pawchiveCrawl',
        scope: 'all',
        maxOffset: (scan && scan.maxOffset) || 0,
        delay: o.delay,
        dateFrom: o.dateFrom,
        dateTo: o.dateTo,
        options: o
      });
      if (!res || !res.started) {
        crawlActive = false;
        els.crawlProgress.textContent = (res && res.message) || '启动失败';
        show(els.btnCrawlCancel, false);
      }
    } catch (e) {
      crawlActive = false;
      els.crawlProgress.textContent = '启动失败：' + e.message;
      show(els.btnCrawlCancel, false);
    } finally {
      els.btnCrawlAll.disabled = false;
    }
  });

  els.btnCrawlCancel.addEventListener('click', async () => {
    try { await chrome.tabs.sendMessage(tabId, { type: 'pawchiveCrawlCancel' }); } catch (e) { /* ignore */ }
    els.btnCrawlCancel.disabled = true;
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
    // 先让页面里的爬取立刻停手，再让后台清空队列并中断在途下载
    try { await chrome.tabs.sendMessage(tabId, { type: 'pawchiveCrawlCancel' }); } catch (e) { /* ignore */ }
    try { await chrome.runtime.sendMessage({ type: 'pawchiveStopQueue' }); } catch (e) { /* ignore */ }
    show(els.dlPaused, false);
    els.btnStopDl.disabled = false;
  });

  /* ---------------- 爬取进度消息 ---------------- */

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
            if (s && s.kind === 'cards') { scan = s; renderSelectionState(); }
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
      case 'skip': return `[跳过] ${msg.date || '无日期'} 不在时间范围：${msg.url}`;
      case 'postError': return `[帖子] 失败：${msg.url} (${msg.message})`;
      case 'postQueued': return `[帖子] ${msg.index}/${msg.total}：已入队 ${msg.jobs} 个文件`;
      case 'postWait': return `[下载] 第 ${msg.index}/${msg.total} 帖：剩余 ${msg.pending} 个（完成 ${msg.done}${msg.failed ? `，失败 ${msg.failed}` : ''}）`;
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

  /* ---------------- 启动 ---------------- */

  if (els.verText) els.verText.textContent = 'v' + chrome.runtime.getManifest().version;

  (async () => {
    try {
      await loadOptions();
    } catch (e) { /* 选项读取失败使用默认值 */ }
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) return showError('找不到当前标签页');
      tabId = tab.id;
      scan = await chrome.tabs.sendMessage(tabId, { type: 'pawchiveScan' });
      renderScan();
    } catch (e) {
      showError('本插件只支持 pawchive.pw 站点。请先打开 Pawchive 的帖子页面或作者页面，再点击插件图标。');
    }
  })();
})();
