# Release v1.9.0

## Highlights

### 1. Incremental downloads — skip posts that are already downloaded

- Every fully downloaded post is now recorded per author (post URL, post id, date and whether the run was images-only). Records are stored locally under `pawchiveDonePosts` and capped so they cannot grow forever.
- The popup has a new switch **Skip posts already downloaded (incremental)**. It is on by default for batches — both **Download all posts of this author** and the in-page post picker.
- When a post is skipped, the page-side crawler does not even fetch the post page; the progress log shows `[skip] already downloaded: <url>`.
- An images-only run does not hide a later full download of the same post: a post recorded as images-only is skipped only by another images-only run. A full download counts as done for both.
- **Download this post** on a single post page always downloads, so you can force a refresh when needed. Turning the switch off restores the previous re-download behavior (finished files are still deduplicated).

### 2. Failed item management with one-click retry

- Failed jobs are kept with their target filename and error reason; the download state now exposes `failedJobs`, `failedCount` and `downloadedPosts`.
- The popup shows a **Retry failed** box with the failed task count, the last error and a button that re-queues every failed job in one click.
- The monitor window lists every failed file with its reason and has its own **Retry failed** button. A successful retry removes the job from the failed list.
- `pawchiveRetryFailed` is a new background message; retries clear the stop latch first so they work even right after a Stop.

### 3. Single English codebase (bilingual duplication removed)

- The duplicated `popup.zh/en.js` and `mini.zh/en.js` pair (about 67 KB of near-identical code) is gone. There is now one `popup/popup.js`, one `mini/mini.js`, one `popup/popup.html`, one `mini/mini.html` and a single English `_locales/en` bundle.
- `lang.js`, `redirect.js` and the Chinese locale bundle were removed; `background.js`, `content.js` and `offscreen.js` no longer use the `T(zh, en)` / `PawLang.pick()` indirection.
- All comments, docs, tests and build scripts are English-only. The UI is English for every locale.
- Obsolete ad-hoc probes that targeted the removed Chinese UI or were superseded by the local fixture probes were deleted from `test/`; the unit, popup, picker and end-to-end probes listed in the README remain.

### 4. Fixes and cleanup

- `build_store_zip.py` accepts an optional distribution directory argument instead of hard-coding local paths; it no longer lists the removed `lang.js` / `redirect.js`.
- The background unit test mock now respects the `zeroBytes` flag in `downloads.search`, and the suite grew from 67 to 77 checks covering incremental records and failed-item retry.

## Install

1. Download `pawchive-downloader-1.9.0.zip` and extract it.
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

## Verification

```
node test_background.js                 # 77 passed, 0 failed
node test/popup_ids_check.js
node test/popup_selection_probe.mjs
node test/same_folder_probe.mjs
node test/local_sequential_probe.mjs
node test/local_images_probe.mjs
node test/incremental_probe.mjs        # first run downloads 3 posts, second run skips all 3
```