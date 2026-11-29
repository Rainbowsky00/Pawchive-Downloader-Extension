# Release v1.7.0

Tag: `v1.7.0` · Release title: **Pawchive Downloader v1.7.0**

Attach these two files to the release:
- `pawchive-downloader-1.7.0.zip` — unpacked extension (recommended install)
- `pawchive-downloader-1.7.0.crx` — signed CRX3 package (same key as v1.6.0)

---

## Release body (copy below into the GitHub Release page)

```markdown
# Pawchive Downloader v1.7.0

## New in v1.7.0

### Pick posts on the page, not in the popup
On an author or search page the popup now has a single button: **Select posts on the page**.
Clicking it closes the popup and turns on selection mode inside the page itself:

- every post card gets a checkbox in its top-left corner — tick the posts you actually want,
  with the cover, title and date right in front of you;
- a floating bar in the bottom-right corner does **This page** / **All pages** / **Clear** /
  **Start (N)** / **Stop**, and shows progress while the queue runs;
- the selection is remembered per author, so htmx pagination and full page reloads keep it;
- the publish-date range in the popup still applies to the bulk buttons
  (manual ticks are never filtered).

### Attachments are read correctly now
The post page has a **Downloads** list (`a.post__attachment-link`) next to the **Files**
thumbnails. Only the thumbnails were parsed before, so archives — and the single mp4 of a
video post — were silently dropped.

- the Downloads list is now the authoritative source, merged with Files and de-duplicated by
  filename;
- filenames come from the `download` attribute, then `?f=` (the real name in `/data/` links),
  then the URL path, so extensions are no longer guessed wrong;
- `/data/` permanent links win over `/f/`, `/d/` signed links, so a resumed queue does not
  fail on expired URLs;
- attachments are downloaded (numbered together with images/videos, extension kept) and
  archive passwords are written into `links.txt`.

## Features

- **Original files only** — real file links, lazy-loaded thumbnails skipped
- **Automatic folders** — `Author/YYYY-MM-DD-Post title/`, emoji and invalid characters stripped
- **Numbered media** — `1–9`, `01–99`, `001–999` depending on the total count
- **links.txt** — cloud-drive and video links, attachments with passwords
- **In-page post picker** — tick posts on the page, bulk-select this page or all pages
- **Sequential downloads** — one post at a time, progress in the popup and the floating bar
- **Monitor window** — live per-file progress, pause/resume/stop, diagnostics
- **Edge-safe filenames** — re-registers as the filename provider, warns when overridden
- **Bilingual UI** — Simplified Chinese (`zh-CN`/`zh-Hans`), English for everything else
```
