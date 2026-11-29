# Release v1.8.0

Tag: `v1.8.0` · Release title: **Pawchive Downloader v1.8.0**

Attach these two files to the release:
- `pawchive-downloader-1.8.0.zip` — unpacked extension (recommended install)
- `pawchive-downloader-1.8.0.crx` — signed CRX3 package (same key as v1.6.0 / v1.7.0)

---

## 中文 Release 文案（直接粘到 GitHub Release 正文）

```markdown
## Pawchive Downloader 1.8.0

这次主要解决两件事：**暂停要真的停住**，以及**下载的文件夹和文件名可以自己定**。

### 1. 暂停真正停住

以前点「暂停」还会漏下文件，现在已经彻底堵住：

- 在途下载立刻中断，暂停后不会再落地任何新文件
- 正在退避重试的任务直接放回队首，不再偷偷发请求
- 暂停状态会存进浏览器本地（连同队列一起），Service Worker 被回收、浏览器关掉重开都还是暂停，
  只有点「继续下载」才恢复
- 暂停期间新入队的帖子只排队、不下载

### 2. 命名规则自定义

新增「自定义命名规则（文件夹 / 文件名）」开关，勾上后可以用占位符拼模板：

- 文件夹可用：`{authorId}` `{author}` `{date}` `{year}` `{month}` `{day}` `{title}` `{postId}`
- 文件名可用：`{index}` `{name}` `{ext}`，以及同样的日期 / 标题 / 作者占位符
- 例：文件夹 `{authorId}/{year}年{month}月/{title}`，文件名 `{date}_{index}`
  → `patreon-kalina/2026年11月/Poolside set/2026-11-09_1.jpeg`
- 占位符可以在弹窗里直接点选，下面实时显示示例，不用先下几个文件试错

**只开放命名**：下载根目录、盘符、绝对路径都不给改，`..` 之类会被清理，文件永远只落在浏览器下载目录下。
模板漏了 `{index}` 会自动补序号，漏了 `{ext}` 会自动补扩展名，文件夹模板没写按帖区分的占位符会自动加 ` [帖子ID]`，
附件（zip / rar / psd 等）始终保留站点原名。

不勾选、模板留空 → 行为和以前完全一样（`作者名/年-月-日-标题/1.jpeg`）。

### 3. 其他调整

- 帖子页删掉「保存位置（本帖文件存到这里）/ 浏览器下载目录 / 绝对路径」三行展示
- 作者页「图片全部存到同一个文件夹」下可填自定义文件夹名，留空仍用作者 ID
- 同一作者批量下载时可「只下载图片」，跳过视频、附件与 links.txt

### 安装

- 推荐：下载 `pawchive-downloader-1.8.0.zip`，解压后在 `chrome://extensions` / `edge://extensions`
  打开开发者模式 →「加载解压缩的扩展」，选解压出来的目录
- 或下载 `pawchive-downloader-1.8.0.crx` 拖进扩展管理页（与 v1.6.0 / v1.7.0 同一签名密钥，扩展 ID 不变）

📖 每个下载开关的详细说明：[docs/custom-download-guide.md](docs/custom-download-guide.md)

### 校验

- 单元测试 65 项、弹窗 UI 探针 28 项、本地站点端到端 16 项全部通过
```

---

## Release body (copy below into the GitHub Release page)

```markdown
# Pawchive Downloader v1.8.0

## New in v1.8.0

### Custom naming rules (folder / filename)
A new **Custom naming rules** switch in the popup opens two template fields — one for the folder
structure, one for the filename — built from clickable placeholders:

- folder: `{authorId}` `{author}` `{date}` `{year}` `{month}` `{day}` `{title}` `{postId}`
- filename: `{index}` `{name}` `{ext}` plus the same date/title/author tokens

```
Folder:   {authorId}/{year}年{month}月/{title}
Filename: {date}_{index}
→  patreon-kalina/2026年11月/Poolside set/2026-11-09_1.jpeg
```

Only naming is configurable: the download root, drive letters and absolute paths are not exposed,
and `..` / separators are stripped per segment, so files can never be written outside the browser
download folder. Safety nets are automatic — a filename template without `{index}` gets `-index`
appended, `{ext}` is appended when omitted, and a folder template with no per-post token gets a
` [postId]` suffix so two posts never share one folder. Attachments keep their original names.
Leave the switch off (or the fields empty) and everything behaves exactly as before. The popup
shows a live example rendered from the current post's real fields.

### Save-location readout removed
The post page no longer prints “Save location (this post's files go here)”, “Browser download
folder” and the absolute path — files simply go to the browser download folder.

### Download every post of an author, images only if you want
The author page gained two batch actions:

- **Download all posts of this author** — walks every pagination page and downloads post by post.
- **Images only** — skips videos, attachments and `links.txt`.
- **Put all images in one folder** — with *images only* ticked, every image of that author lands in
  a single folder, with `date-postId-index` filenames (`2026-11-09-174845157-01.jpeg`) so different
  posts never overwrite each other.
- **Custom folder name** — the folder defaults to the author ID (`patreon-kalina/`); a **Folder name**
  field appears next to the switch, so you can call it `Kalina favorites/` instead. Leave it empty and
  nothing changes. Invalid filename characters (`/ \ : * ? " < > |`) become spaces.

These two switches apply to author-page batches and in-page selection only; **Download this post**
still downloads the whole post.

### Pause actually pauses
Pausing used to leak: tasks waiting in retry backoff still fired afterwards, and if the service worker
was recycled while paused, the restored queue resumed on its own. Now:

- every in-flight download is cancelled the moment you pause, and nothing is written afterwards;
- tasks in retry backoff go straight back to the head of the queue without issuing a request;
- finished callbacks are rejected too, so a download that completes right around the pause is stopped;
- the paused flag is persisted next to the queue, so a recycled service worker or a browser restart
  still comes up **paused** — only **Resume** starts it again.

### Cleaner popup
- Removed the list-page explanatory paragraphs, the save-location readout and the **Root folder** field.
- The version number moved to the bottom-right corner of the popup.
- **Select posts on the page** is now **Select posts to download on this page**.
- The date range left the list section and became its own entry (next to *Rename files*) as
  **Date filter**.

### Attachments keep their original filename
Numbered renaming (`1 / 01 / 001`) now applies to images and videos only. Attachments from
the **Downloads** section (`261129 kalina.zip`, `.rar`, `.psd`, `.7z`, attachment-style `.mp4`, …)
are saved under exactly the name the site provides, whatever the rename switch says.
Numbering still counts images/videos only, so a post with 127 images plus one archive gives
`001…127` images next to the untouched `….zip`.

### Stop really stops everything
Clicking **Stop** (in-page bar, popup or monitor window) now:

- clears the queue immediately and drops every pending task;
- aborts in-flight direct downloads **and** the fetch-save fallback, so no file is written
  after the click;
- cancels the page-side crawl, and discards the post that happened to be mid-fetch;
- rejects late enqueue requests from the stopped crawl session at the background level, so
  the queue cannot quietly refill itself a few seconds later.

Starting again is explicit: press **Start** and a new crawl session begins.

## Features

- **Original files only** — real file links, lazy-loaded thumbnails skipped
- **Automatic folders** — `Author/YYYY-MM-DD-Post title/`, emoji and invalid characters stripped
- **Custom naming** — optional folder and filename templates with `{authorId} {author} {date} {year} {month} {day} {title} {postId} {index} {name} {ext}`, live preview, safe defaults
- **Numbered media** — images/videos as `1–9`, `01–99`, `001–999`; attachments keep their names
- **links.txt** — cloud-drive and video links, attachments with passwords
- **Whole-author batch** — all posts at once, optionally images only, optionally one folder with a custom name
- **In-page post picker** — tick posts on the page, bulk-select this page or all pages
- **Sequential downloads** — one post at a time, progress in the popup and the floating bar
- **Monitor window** — live per-file progress, pause/resume/stop, diagnostics
- **Edge-safe filenames** — re-registers as the filename provider, warns when overridden
- **Bilingual UI** — Simplified Chinese (`zh-CN`/`zh-Hans`), English for everything else
```
