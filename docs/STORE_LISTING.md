# Edge Add-ons store listing — Pawchive Downloader

Package to upload: `pawchive-downloader-1.8.0.zip` (manifest at ZIP root).

## Listing (English)

**Name:** Pawchive Downloader

**Short description (≤132 chars):**
Archive Pawchive posts as original images/videos with numbered folders, link collection, and reliable names on Edge.

**Category:** Productivity

**Detailed description:**

```
Pawchive Downloader helps you archive posts from pawchive.pw as a clean, numbered local collection.

• Original files: uses the post's file links (skips lazy-loaded thumbnails).
• Automatic folders: Author/YYYY-MM-DD-Post title/ with emoji and invalid characters removed.
• Custom naming rules: optionally define the folder structure and the filename with placeholders (author ID, author, date, year/month/day, title, post ID, index, original name, extension); only naming is configurable — download location and absolute paths are not, and the popup shows a live example.
• Numbered media: 1–9, 01–99 or 001–999 depending on the total count; videos included.
• links.txt: collects cloud-drive links (Dropbox, Google Drive, Mega, Terabox, OneDrive, PikPak, synology.me, …) and video links; Downloads-section files are downloaded too, with archive passwords written into links.txt.
• Videos: downloaded directly.
• In-page post picker: click "Select posts on the page" - the popup closes, every post card gets a checkbox, and a floating bar does this page / all pages / clear / start / stop.
• One post at a time: each post is downloaded completely before the next post is fetched, so downloads start immediately.
• Author pages: crawl the current page or all pages, with an optional publish-date range; optionally images only, collecting all of that author's images in a single folder whose name you can set (author ID by default).
• Queue controls: pause, resume, stop, live progress and diagnostics in a separate monitor window. Pause cancels in-flight downloads and keeps the queue paused even after the browser restarts.
• Edge-safe names: the extension re-registers as the filename provider; if another download extension overrides names, the UI tells you how to fix it.
• Language: Simplified Chinese UI for zh-CN/zh-Hans; English for all other locales, including zh-TW.

The extension works only on pawchive.pw. It does not collect or transmit personal data. All options, queue state and history stay in your browser profile.

Not affiliated with Pawchive or any platform whose content is archived. Please respect copyright and only download content you are allowed to access.
```

**Search terms:** pawchive, downloader, archive, image downloader, fanbox, patreon, bulk download, gallery

## Listing (Simplified Chinese, optional)

**名称：** Pawchive 下载器

**简短描述：** 按「作者/年-月-日-标题」归档下载 Pawchive 帖子原图与视频，自动编号、收集网盘链接，Edge 下稳定保留文件名。

**详细描述：**

```
Pawchive 下载器用于把 pawchive.pw 的帖子归档为本地编号文件。

• 原图原视频：读取帖子文件链接，跳过懒加载缩略图。
• 自动目录：作者/年-月-日-帖子标题/，自动清理 emoji 和非法字符。
• 自定义命名规则：可选择性地自定义目录结构和文件名（作者 ID、作者名、日期、年月日、标题、帖子 ID、序号、原文件名、扩展名等占位符）；只开放命名，下载位置与绝对路径不可设置，弹窗内实时显示示例。
• 统一编号：按总数使用 1–9、01–99 或 001–999，视频一起编号。
• links.txt：收集 Dropbox / Google Drive / Mega / Terabox / OneDrive / PikPak / synology.me 等网盘链接和视频链接；帖子 Downloads 区的附件也会直接下载，压缩包密码写入 links.txt。
• 视频直接下载。
• 网页内勾选：在作者页点「勾选当前页面需要下载的帖子」，弹窗关闭，帖子卡片出现勾选框，右下角工具条支持全选本页/全部分页、清空、开始、停止。
• 批量下载：作者页可一键下载该作者的全部帖子，也可只下载图片；勾选「图片全部存到同一个文件夹」后，该作者的图片统一落到一个目录，目录名可自定义（留空则用作者 ID）。
• 队列控制：暂停、继续、结束，独立监控小窗显示实时进度与诊断；暂停会中断在途下载，浏览器重启后仍保持暂停。
• Edge 文件名：自动注册命名监听；若被其他下载扩展抢占，界面会提示处理方式。
• 语言：简体中文（zh-CN/zh-Hans）显示中文，繁体中文及其他语言显示英文。

仅支持 pawchive.pw；不收集、不上传个人数据，选项与队列状态只保存在浏览器本地。

与 Pawchive 及被归档平台无关联，请遵守版权规定，只下载你有权访问的内容。
```

## Permission justifications (Partner Center)

- **downloads** — Required to save images, videos and links.txt into the user's download folder.
- **storage** — Required to persist options, the pending download queue and completed-file records locally, so downloads can resume and duplicates are skipped.
- **offscreen** — Required to create Blob URLs for the fetch-save fallback when a direct download is rejected by the data server.
- **declarativeNetRequest** — Required to set the User-Agent/Referer and strip client-hint headers on requests to pawchive.pw data servers, which otherwise return 403/429 to download tools.
- **Host permission `https://pawchive.pw/*` and `https://*.pawchive.pw/*`** — Required to read post/author pages and download media from Pawchive. No other sites are accessed.

## Privacy policy

Host `PRIVACY.md` at a public URL (GitHub Pages, a personal site, or a gist) and paste that
URL into the Partner Center privacy policy field. The extension collects no personal data;
all state is local.

## Screenshots

Edge requires at least one screenshot (1280×800 or 640×480, PNG/JPG). Suggested shots:

1. Popup on a post page (author/title/date, image/video/link counts, Download this post).
2. Author page with the in-page checkbox selection bar (ID, date range, start/stop).
3. Monitor window during a download (progress bars, pause/resume, diagnostics).

Do not include real personal information, private messages, or unrelated browser tabs in
screenshots.

## Submission checklist

- [ ] Build ZIP: `pawchive-downloader-1.8.0.zip` (run `python build_store_zip.py` in the repository).
- [ ] Test the ZIP by loading it unpacked in Edge and running one post download.
- [ ] Confirm the version is `1.8.0` and the package has no `test/`, logs, or local paths.
- [ ] Host the privacy policy and have the URL ready.
- [ ] Create/verify the Edge Partner Center developer account (may require verification).
- [ ] Upload the ZIP, fill name/short description/detailed description/category/search terms.
- [ ] Provide permission justifications (above).
- [ ] Upload screenshots and the 128×128 store icon (`icons/icon128.png`).
- [ ] Submit for certification.

## Important policy note

Pawchive archives adult content. Microsoft Edge Add-ons policies restrict sexually explicit
content and extensions whose primary purpose is accessing it. The extension itself only
downloads files the user can already view, but review may still reject or age-gate the
listing. If the public listing is rejected, consider:

- publishing as **unlisted** (link-only) if available for your account, or
- distributing the signed ZIP privately / via enterprise sideloading.

Do not misrepresent the extension's purpose in the listing; that can lead to removal.

