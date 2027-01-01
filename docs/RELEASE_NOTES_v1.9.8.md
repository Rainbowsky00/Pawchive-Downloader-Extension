# Release v1.9.8

## Highlights

### Choose exactly what gets downloaded

- Replaced the single **Images only** switch with three independent checkboxes: **Images**, **Videos** and **Attachments** (all ticked by default).
- The switches live in the common options section, so they work in every download mode: **Download all posts of this author**, **Download N posts on this page**, the in-page post picker, and **Download this post** on a single post page.
- **Attachments** also controls whether `links.txt` (cloud-drive, video and attachment links) is created.
- The pre-download scan, confirmation panel, exported JSON manifest and queued jobs all use the same three switches, so previews and downloads always match.
- When every switch is unticked, the popup shows a hint and blocks scanning / single-post downloading until at least one type is selected.
- Saved options from older versions are migrated automatically: `imagesOnly: true` becomes Images on, Videos off, Attachments off.

### Incremental records remember downloaded types

- Per-post completion records now store which of images / videos / attachments were downloaded, instead of only a full vs. images-only flag.
- A post downloaded with only images can still be fetched later when videos or attachments are enabled; a full download continues to skip posts for every selection.

### Bilingual UI

- English and Simplified Chinese popup language packs include the new download-type labels, tooltips and validation hints.
- Source comments, repository docs, tests and release notes stay English-only.

## Install

1. Download `pawchive-downloader-1.9.8.zip` and extract it.
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

## Verification

```
node test_background.js                 # 108 passed, 0 failed
node test/popup_ids_check.js
node test/popup_selection_probe.mjs     # download-type switches, validation, one-folder independence
node test/same_folder_probe.mjs
node test/local_sequential_probe.mjs
node test/incremental_probe.mjs
```
