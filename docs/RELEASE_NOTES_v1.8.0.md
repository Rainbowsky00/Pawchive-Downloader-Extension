# Release v1.8.0

Tag: `v1.8.0` · Release title: **Pawchive Downloader v1.8.0**

Attach these two files to the release:
- `pawchive-downloader-1.8.0.zip` — unpacked extension (recommended install)
- `pawchive-downloader-1.8.0.crx` — signed CRX3 package (same key as v1.6.0 / v1.7.0)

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
Folder:   {authorId}/{year}-{month}/{title}
Filename: {date}_{index}
→  patreon-kalina/2026-11/Poolside set/2026-11-09_1.jpeg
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
