# Release v1.8.1

Tag: `v1.8.1` · Release title: **Pawchive Downloader v1.8.1**

Attach these two files to the release:
- `pawchive-downloader-1.8.1.zip` — unpacked extension (recommended install)
- `pawchive-downloader-1.8.1.crx` — signed CRX3 package (same key as v1.6.0 / v1.7.0 / v1.8.0)

## Release body (copy below into the GitHub Release page)

```markdown
# Pawchive Downloader v1.8.1

A small release that fixes three rough edges: button placement, the version number, and
**Put all images in one folder**.

## New in v1.8.1

### Download buttons moved below the date filter
On author / search pages the two batch buttons used to sit above the date filter, so after
picking a date range you had to scroll back up to find them. The order is now:

page info → rename / naming rules → **Date filter** → images only / one folder / delay →
**Select posts to download on this page** → **Download all posts of this author**

### "Put all images in one folder" now really is one folder
Ticking it used to still create a `YYYY-MM-DD-Post title/` folder for every post. Now the
output has exactly one level — the author ID (or the name you type in **Folder name**) — with
the files directly inside it. Filenames keep the `date-postId-` prefix, so same-named images
from different posts never overwrite each other, and `links.txt` gets the same prefix.

### The switch no longer depends on "Images only"
Previously it only appeared after **Images only** was ticked, and unticking **Images only**
silently unticked it — easy to think it was on when it was not. Now it is an independent
switch: tick it alone and it works. With **Images only** off, videos land in the same single
folder and stay in the shared numbering.

It is mutually exclusive with **Custom naming rules**: turning one on turns the other off
(and greys it out), so two directory rules can never fight over the same files.

## Install
- Recommended: download `pawchive-downloader-1.8.1.zip`, unzip, then
  `chrome://extensions` / `edge://extensions` → Developer mode → **Load unpacked**
- Or drag `pawchive-downloader-1.8.1.crx` into the extensions page (same signing key as
  1.6.0 / 1.7.0 / 1.8.0, so the extension ID is unchanged)

Upgrading from 1.8.0: replace the folder and press **Reload**. If the popup reports an outdated
extension page, fully quit the browser and reopen it (the old HTML is cached).

## Verification
- 67 offline unit checks (two new groups: one folder without *images only*, one folder wins over
  a folder template)
- 37 popup UI checks (button order, switch independence, mutual exclusion, save-path preview)
- Local end-to-end batch: all 6 files land in a single `Author/` level, no per-post subfolders
```

---

## Checklist

- [x] `manifest.json` version → `1.8.1`
- [x] Buttons moved into the list-page action block below **Date filter** (zh + en popups)
- [x] `sameFolder` decoupled from `imagesOnly` in `background.js` and both popups
- [x] `sameFolder` wins over the folder template for old saved settings
- [x] `links.txt` prefixed in one-folder mode
- [x] Unit tests / popup probe / local batch probe updated and green
- [x] `pawchive-downloader-1.8.1.zip` + `.crx` built into the distribution folder
