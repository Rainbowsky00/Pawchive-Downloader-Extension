# Pawchive Downloader

A browser extension (Chrome / Edge, Manifest V3) that archives posts from
[pawchive.pw](https://pawchive.pw) as a clean, numbered local collection:
original images and videos, automatic folders, cloud-drive link collection, and
reliable filenames even when other download extensions are installed.

## Documentation

| Document | What it covers |
|---|---|
| [Custom download modules](docs/custom-download-guide.md) | Every download switch explained — download types (images / videos / attachments), one folder for all files, rename files, custom naming rules, per-post delay, date filter — plus priority rules, combination examples and FAQ |
| [Release notes v1.9.9](docs/RELEASE_NOTES_v1.9.9.md) | Full 1.9.9 change list — reliable content-script recovery after extension updates and error containment in popup, content script and background |
| [Release notes v1.9.8](docs/RELEASE_NOTES_v1.9.8.md) | Full 1.9.8 change list — independent download-type checkboxes for images, videos and attachments |
| [Release notes v1.9.7](docs/RELEASE_NOTES_v1.9.7.md) | Full 1.9.7 change list — persistent failed-item list, automatic retry prompt and working Retry failed button |
| [Release notes v1.9.6](docs/RELEASE_NOTES_v1.9.6.md) | Full 1.9.6 change list — removed plugin-side download cooldown, throttle and auto-pause |
| [Release notes v1.9.5](docs/RELEASE_NOTES_v1.9.5.md) | Full 1.9.5 change list — scan-and-confirm batches, current-page batch button, exportable download manifest |
| [Release notes v1.9.0](docs/RELEASE_NOTES_v1.9.0.md) | Full 1.9.0 change list — incremental downloads, failed-item retry, clean bilingual language packs |
| [Release notes v1.8.1](docs/RELEASE_NOTES_v1.8.1.md) | Full 1.8.1 change list |
| [Release notes v1.8.0](docs/RELEASE_NOTES_v1.8.0.md) | Full 1.8.0 change list |
| [PRIVACY.md](PRIVACY.md) | Permission usage and data handling |

## Features

- **Original files only** — reads the post's file links and skips lazy-loaded thumbnails.
- **Automatic folders** — `Author/YYYY-MM-DD-Post title/`, with emoji and
  Windows-invalid characters removed from titles.
- **Custom naming rules (optional)** — one switch opens a folder template and a filename
  template, both built from clickable placeholders (`{authorId} {author} {date} {year}
  {month} {day} {title} {postId}` for folders; `{index} {name} {ext}` plus the date/title
  tokens for filenames), e.g. `{authorId}/{year}-{month}/{title}` + `{date}_{index}`
  → `patreon-kalina/2026-11/Poolside set/2026-11-09_1.jpeg`.
  Only naming is configurable — the download root, drive letters and absolute paths are not
  exposed, and `..` is stripped per segment. A filename template without `{index}` gets an
  index appended; `{ext}` is appended when omitted; a folder template with no per-post token
  gets a ` [postId]` suffix. Attachments always keep their original names. Leave the switch
  off and nothing changes.
  → Full walkthrough with every placeholder and example: [docs/custom-download-guide.md](docs/custom-download-guide.md)
- **Numbered media** — `1–9`, `01–99` or `001–999` depending on the total count;
  videos are numbered together with images in page order. Attachments (zip/rar/psd/…)
  always keep their original filename and are not counted in the numbering.
- **links.txt** — collects cloud-drive links (Dropbox, Google Drive, Mega, Terabox,
  OneDrive, PikPak, synology.me, …) and video links found in the post body. Files from
  the post's **Downloads** section are downloaded too, and archive passwords are written
  into links.txt.
- **In-page post picker** — on author pages, click **Select posts to download on this page**:
  the popup closes, every post card gets a checkbox, and a floating bar (bottom-right) does
  this page / all pages / clear / start / stop. Tick exactly the posts you want while seeing
  their covers, titles and dates in place.
- **Whole-author batch** — **Download all posts of this author** walks every pagination page.
  Right below it, a grey **Download N posts on this page** button downloads only the posts
  currently listed on the page (its count follows the publish-date filter). In the common
  options, tick or untick **Images**, **Videos** and **Attachments** independently to choose
  exactly what gets downloaded (attachments also control `links.txt`); the switches apply to
  every download mode, including **Download this post** and the in-page picker. Tick
  **Put all images in one folder** (independent switch) to collect a whole author in a single
  directory with `date-postId-index` filenames, so posts never overwrite each other. The folder
  is named after the author ID (`patreon-kalina/`) unless you type your own name in the
  **Folder name** field. Both download-type switches and one-folder mode apply to author-page
  batches and the in-page picker; one-folder mode is not used by **Download this post**.
  Both batch buttons sit right below the publish-date filter, so you can filter by date and start
  the download in one place.
- **Scan before download, or export the list** — no batch starts immediately. The extension first
  scans the selected scope and shows the post count, file totals by type, and every planned file
  path. From the preview you can **Confirm and start**, **Export download list** (a JSON manifest
  with posts, files and URLs, saved as `pawchive-download-list-<authorId>-<timestamp>.json`), or
  cancel without downloading anything.
- **One post at a time** — each post is fetched, downloaded and finished before the next
  post is started, so downloads begin immediately instead of waiting for every link to
  be collected first.
- **Author pages** — select this page or all pages (`?o=` pagination) from the floating
  bar, with per-post delay; the publish-date filter lives in the popup's common options.
- **Queue controls** — pause / resume / stop, live per-file progress, retries, and a separate
  monitor window with diagnostics. **No artificial cooldown**: jobs are dispatched immediately
  (two at a time) and transient errors retry right away without rate-limit pauses or automatic
  pausing. **Pause really pauses**:
  in-flight downloads are cancelled, paused tasks issue no further requests, and the
  paused flag is stored with the queue, so a recycled service worker or a browser restart stays
  paused until you press Resume. **Stop means stop**:
  the queue is cleared, in-flight downloads and fallback fetches are aborted, the page-side
  crawl is cancelled, and posts still being fetched at that moment are never enqueued
  (late enqueue requests from the stopped crawl are rejected — nothing restarts by itself).
- **Edge-safe filenames** — the extension registers as the filename provider; if
  another download extension overrides names, the UI tells you how to fix it.
- **Incremental downloads** — tick **Skip posts already downloaded (incremental)** (on by
  default) to skip posts whose previously downloaded types cover the current selection. Records are
  stored per author with a capped history and remember which of images / videos / attachments
  were downloaded, so an images-only run never hides a later download that also wants videos or
  attachments. Turn the switch off to force a re-download.
- **Failed items & retry** — failed tasks keep their filename and error reason, and the
  failed-job list is persisted across service-worker restarts. On the first failure the monitor
  window opens (or is focused) with **Retry failed** highlighted, and the popup shows the failure
  panel with a one-click **Retry failed** button that immediately re-queues every failed job.
- **Bilingual UI** — Simplified Chinese (`zh-CN` / `zh-Hans`) for Chinese browsers and English for
  every other locale. Source comments, repository docs and scripts stay English-only.

## Install

1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder (the one containing `manifest.json`).
4. Open a Pawchive post or author page and click the extension icon.

Prebuilt packages are attached to every release:
`pawchive-downloader-<version>.zip` (unpacked, recommended) and
`pawchive-downloader-<version>.crx` (signed CRX3).

## Save rules

```
Browser download folder/
└─ Author/
   └─ YYYY-MM-DD-Post title/
      ├─ 1.jpeg / 01.jpeg / 001.jpeg
      ├─ 6.mp4 / 02.mp4
      ├─ 261129 kalina.zip      (attachments keep their original name)
      └─ links.txt
```

Padding width is based on the total number of images and videos (attachments are excluded
from the numbering and always keep the filename the site provides):

| Total | Names |
|---|---|
| ≤ 9 | `1` … `9` |
| 10 – 99 | `01` … `99` |
| 100 – 999 | `001` … `999` |

With **Put all images in one folder** on an author page, the layout becomes a single folder —
named after the author ID by default, or after whatever you type in the **Folder name** field.
No per-post `YYYY-MM-DD-Title` level is created at all:

```
Browser download folder/
└─ patreon-kalina/        (or "Kalina favorites/")
   ├─ 2026-11-09-174845157-01.jpeg
   ├─ 2026-11-09-174845157-02.jpeg
   ├─ 2026-11-09-174845157-3.mp4     (videos enabled: videos join the same level)
   └─ 2026-11-09-174845157-links.txt (same-post prefix keeps links.txt apart)
```

With **Custom naming rules** on, both templates take over; the two rules are mutually
exclusive in the UI (turning one on turns the other off).

## Permissions

| Permission | Why |
|---|---|
| `downloads` | Save images, videos and `links.txt` to the download folder. |
| `storage` | Remember options, the download queue and deduplication records locally. |
| `offscreen` | Create Blob URLs for the fetch-save fallback. |
| `declarativeNetRequest` | Set the request headers required by Pawchive data servers (avoids 403/429 on downloads). |
| `scripting` | Re-inject the content script into already-open Pawchive tabs after an install or update, and recover the popup scan when a tab was opened before the extension loaded. |
| Host access to `pawchive.pw` | Read post pages and download media from Pawchive. |

No data leaves the browser. See [PRIVACY.md](PRIVACY.md).

## Note for Edge users

Chromium lets the **last-installed extension** control download filenames when several
extensions register `chrome.downloads.onDeterminingFilename`. If the popup shows
“Filenames overridden by another extension”:

1. Disable the conflicting download manager extension, **or**
2. Remove this extension and load it again so it is the last-installed one.

## Disclaimer

This project is not affiliated with Pawchive, Patreon, Pixiv Fanbox or any other
platform. Pawchive hosts adult content; use this tool only for content you are
allowed to access and archive, and respect the rights of the original creators.

## Development

```bash
# Offline unit tests (filename/queue/plan/manifest logic, 113 checks)
node test_background.js

# Browser probes (load the unpacked extension via CDP, Edge/Chrome)
node test/sw_download_probe.mjs edge          # download pipeline + naming
PW_NOISY=1 node test/sw_download_probe.mjs edge   # with a conflicting extension
node test/scan_id_probe.mjs <author-url>      # author-ID detection
node test/local_sequential_probe.mjs          # post picker + per-post pipeline (local fixture)
node test/popup_selection_probe.mjs           # popup list-page actions, folder-name field, naming rules
node test/popup_recovery_probe.mjs            # missing content script recovery and real site-error fallback
node test/same_folder_probe.mjs               # "one folder" batch: single author-level directory
node test/local_images_probe.mjs              # legacy images-only option: custom folder, naming templates, pause / SW restart
node test/popup_ids_check.js                  # popup HTML ids vs JS references
node test/local_sequential_probe.mjs          # picker download + per-post pipeline
node test/incremental_probe.mjs               # incremental skip: second run skips downloaded posts

# Build a store package (excludes test/ and docs/, single manifest.json)
python build_store_zip.py [dist-dir]
```

## License

[MIT](LICENSE)

