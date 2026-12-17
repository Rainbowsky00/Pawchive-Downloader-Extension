# Release v1.9.5

## Highlights

### 1. Current-page batch button

- A grey **Download N posts on this page** button now sits right below **Download all posts of this author**.
- The number is taken from the author page currently open and follows the publish-date filter: change the date range and the label updates immediately.
- Clicking it scans and downloads only the posts listed on the current page, without walking pagination.

### 2. Scan and confirm before every batch download

- Batch downloads no longer start immediately. When you click **Download all posts of this author**, **Download N posts on this page**, or start from the in-page post picker, the extension first scans the target posts.
- The scan resolves the planned files without downloading anything. A preview panel shows the post count, totals by file type, skipped/failed counts, and every post with its planned file paths and URLs.
- Choose **Confirm and start** to begin downloading the exact scanned list, **Export download list** to save a manifest instead, or **Cancel** to stop without downloading.
- The confirm button is disabled when nothing is left to download (for example, all posts were skipped by incremental mode).
- Background work is split into a non-mutating planner (`pawchivePlanPost`) plus the existing enqueue path, so the scan creates no queue jobs and no folders.

### 3. Exportable download manifest

- **Export download list** saves `pawchive-download-list-<authorId>-<YYYYMMDD-HHmmss>.json`.
- The manifest records generator and version, export time, scan id, scope, author, active options, summary totals, and each post's title, date, folder, and planned files (kind, filename, URL).
- Large manifests are saved through the offscreen Blob path with the data-URL fallback preserved.

### 4. Naming and UI polish

- One-folder mode keeps relying on the same planner as real downloads, so the preview shows exactly the filenames that will land in the author folder.
- Popup and in-page preview panels use the existing bilingual language packs and English-only source comments.
- Background checks grew from 77 to 93, covering the dry-run planner, one-folder planned filenames and manifest output.

## Install

1. Download `pawchive-downloader-1.9.5.zip` and extract it.
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

## Verification

```
node test_background.js                 # 93 passed, 0 failed
node test/popup_ids_check.js
node test/popup_selection_probe.mjs     # current-page button, scan preview, export, confirm
node test/same_folder_probe.mjs
node test/local_sequential_probe.mjs
node test/local_images_probe.mjs
node test/incremental_probe.mjs         # scan preview + manifest export, then incremental skip
```