# Custom download modules

> Applies to **v1.9.9** (Pawchive Downloader, Chrome / Edge extension).
> This page walks through every popup switch that changes what ends up on disk: what each one
> does, when it takes effect, how the switches interact, and what happens when nothing is
> ticked or filled in.

## Contents

- [Default result](#default-result)
- [Module 1: Download types](#module-1-download-types)
- [Module 2: Put all images in one folder](#module-2-put-all-images-in-one-folder)
- [Module 3: Rename files](#module-3-rename-files)
- [Module 4: Custom naming rules](#module-4-custom-naming-rules)
- [Module 5: Per-post delay](#module-5-per-post-delay)
- [Module 6: Date filter](#module-6-date-filter)
- [Combinations and priority](#combinations-and-priority)
- [Limits and FAQ](#limits-and-faq)

---

## Default result

With nothing ticked and nothing filled in, one post lands like this
(`browser download folder` = whatever download location your browser is set to):

```
Browser download folder/
└─ Author name/                     ← top folder = the author name shown on the site
   └─ 2026-11-09-Post title/         ← publish date + title (emoji and invalid characters removed)
      ├─ 1.jpeg / 01.jpeg / 001.jpeg ← images and videos numbered in page order
      ├─ 6.mp4                       ← videos share the same numbering
      ├─ 261129 kalina.zip           ← attachments always keep the site's original filename
      └─ links.txt                   ← cloud-drive / video / attachment links
```

Padding width follows the total number of images **plus** videos in that post:

| Total | Names |
|---|---|
| ≤ 9 | `1` … `9` |
| 10 – 99 | `01` … `99` |
| 100 – 999 | `001` … `999` |
| ≥ 1000 | `0001` … |

**Attachments are never numbered.** zip / rar / 7z / psd / clip, and mp4 files that are posted
as attachments, keep the original filename. A post with 127 images plus one archive gives
`001`–`127` for the images and the untouched archive name next to them.

---

## Module 1: Download types

**Where:** common options — **Download: Images / Videos / Attachments**, all three ticked by
default.

**What it does:** each checkbox independently keeps or drops one file category:

| Switch | Includes | Drops when unticked |
|---|---|---|
| **Images** | images from the Files area and inline body images | all images (numbering only counts the remaining images/videos) |
| **Videos** | Files-section videos and inline video links | all video files |
| **Attachments** | Downloads-section files, external attachments, and `links.txt` | all attachments and `links.txt` (cloud-drive / video / attachment links) |

**When it applies:** every download flow — **Download all posts of this author**,
**Download N posts on this page**, the in-page picker, and **Download this post** on a post
page. The selection is sent unchanged to the pre-download scan, so the confirmation panel, the
exported JSON manifest and the actual queue all contain the same file categories.

If every switch is unticked, scanning and single-post downloading are blocked and the popup
shows a hint asking you to select at least one download type.

**Legacy compatibility:** options saved by older versions only had **Images only**. On first
load that old state is converted to Images on, Videos off, Attachments off; new saves always
store the three independent switches.

**Note:** **Put all images in one folder** is an independent switch and works with any
combination of the three download types.

---

## Module 2: Put all images in one folder

**Where:** the list-page action block, second row — the same block that sits right below the
**Date filter** in the common options. The **Folder name** field appears under it once the
switch is ticked.

**What it does:** stops creating one folder per post and puts the files of **every post** from
that author into a single directory. No `YYYY-MM-DD-Title` level is created at all.

- folder name = whatever you type in **Folder name**; leave it empty to use the author ID
  (for example `patreon-kalina`)
- invalid filename characters (`/ \ : * ? " < > |`) become spaces, so the name can never
  accidentally create an extra directory level
- because different posts share one folder, filenames get a `date-postId-` prefix so they
  cannot overwrite each other
- `links.txt` (when **Attachments** is ticked) gets the same prefix, so several posts in one
  folder do not overwrite each other's link list
- videos join the same single level and stay in the shared numbering when **Videos** is ticked

```
Browser download folder/
└─ Kalina favorites/               ← empty field → author ID, e.g. patreon-kalina
   ├─ 2026-11-09-174845157-01.jpeg ← date-postId-index
   ├─ 2026-11-09-174845157-02.jpeg
   └─ 2026-11-10-174850000-01.jpeg
```

**Relationship with Custom naming rules (v1.8.1):** the two are mutually exclusive in the UI —
turning one on turns the other off and greys it out. If both end up enabled from old saved
settings, the single-folder rule wins and no per-post subfolder is created.

---

## Module 3: Rename files

**Where:** common options — **Rename files (1, 01, 001 padded by total count; attachments keep
their names)**, on by default.

**What it does:** decides whether images and videos use a number or their original filename.

| State | Image / video names | Detail |
|---|---|---|
| Ticked (default) | `1.jpeg`, `01.jpeg`, `001.jpeg` | numbered in page order; original names are not visible in the folder |
| Unticked | `IMG_4566.jpeg` | prefers the original name from the download URL's `?f=` parameter, falls back to the last URL segment |

Either way, **attachments keep their original names** and are not counted in the numbering.

**Relationship with Custom naming rules:** as soon as the filename template has any content, the
template wins and this checkbox is no longer used.

---

## Module 4: Custom naming rules

**Where:** common options — **Custom naming rules (folder / filename)**, off by default.

Turning it on reveals two input fields, two rows of clickable placeholders, and a live example
line. This is the **only** place where the folder structure and the filenames can be changed,
and it is the main subject of this page.

### 4.1 Only two things are exposed

- **how the folders are built** (multiple levels allowed, separated by `/`)
- **how the filenames are built**

The download root, drive letters and absolute paths are **not** exposed: after expansion every
segment is cleaned of invalid characters and `.` / `..` segments are dropped, so files can only
ever land inside the browser download folder. Redirecting output to something like `D:\archive\`
is not possible by design — change the browser download folder instead.

### 4.2 Folder placeholders

| Placeholder | Expands to | Example |
|---|---|---|
| `{authorId}` | author ID (the ID shown at the top of the popup) | `patreon-kalina` |
| `{author}` | author display name | `Kalina` |
| `{date}` | publish date, `YYYY-MM-DD` | `2026-11-09` |
| `{year}` | year | `2026` |
| `{month}` | month, zero-padded | `11` |
| `{day}` | day, zero-padded | `09` |
| `{title}` | post title (emoji and invalid characters removed) | `Poolside set` |
| `{postId}` | post ID | `174845157` |

### 4.3 Filename placeholders

| Placeholder | Expands to | Example |
|---|---|---|
| `{index}` | sequence number, padded by the post's image + video total | `1` / `01` / `001` |
| `{name}` | original filename without extension | `IMG_4566` |
| `{ext}` | extension | `jpeg` |
| `{date}` `{year}` `{month}` `{day}` | as above | |
| `{title}` `{postId}` | as above | |
| `{author}` `{authorId}` | as above | |

### 4.4 Examples

```
Folder:   {authorId}/{year}-{month}/{title}
Filename: {date}_{index}
```

```
patreon-kalina/2026-11/Poolside set/2026-11-09_1.jpeg
patreon-kalina/2026-11/Poolside set/2026-11-09_2.jpeg
```

Other common setups:

| Goal | Folder template | Filename template |
|---|---|---|
| Author plus year-month folders, keep numbering | `{authorId}/{year}-{month}` | `{index}` |
| Folder carries the post ID (easy to trace back) | `{author}/{date}-{title} [{postId}]` | `{index}` |
| Filenames carry date and title | `{authorId}/{date}` | `{date}_{title}_{index}` |
| Original filenames only | `{authorId}/{title}` | `{name}` |
| Archive by year-month only, no per-post folder | `{year}/{month}` | `{date}_{postId}_{index}` |

### 4.5 Built-in safety nets

1. **Filename template without `{index}`** — an index is appended automatically. Otherwise
   dozens of images in one post would expand to the same name and the OS would end up adding
   `(1)`, `(2)`. With `{title}` you get `Poolside set-1.jpeg`, `Poolside set-2.jpeg`.
2. **No `{ext}`** — the extension is appended; if `{ext}` is present it is not added twice.
3. **Folder template with no per-post placeholder** (`{title}` / `{date}` / `{postId}` /
   `{name}`) — different posts would collapse into one directory, so ` [postId]` is appended:
   `{authorId}` gives `patreon-kalina`, then `patreon-kalina [174845157]`.
4. **Shared folder and a filename template that is also missing a per-post placeholder** — a
   `date-postId-` prefix is added to the filename.
5. **Empty after expansion** (for example a template made only of `{date}` on a post without a
   date) — falls back to the default rules, so an empty folder name is never produced.
6. **Attachments ignore templates** — zip / rar / psd files always keep the site's original name.

### 4.6 When it is off

Untick the switch, or tick it with both fields empty: behaviour is exactly the default one. A
template that stays in the fields is not used for anything while the switch is off (the option
is stored locally, but never read).

---

## Module 5: Per-post delay

**Where:** author page / list page — **Per-post delay ___ ms**, default 800.

**What it does:** during a batch, fetch one post, wait this long, then fetch the next one. The
delay applies to **site page requests**, not to file downloads (file downloads have their own
concurrency and rate limiting).

- raise it when the site rate-limits hard (1500–2000 noticeably reduces 429s)
- 0 is only reasonable for very short runs
- single-post downloads are not affected

---

## Module 6: Date filter

**Where:** common options — **Date filter ___ ~ ___** (filters on the post's **publish date**,
both ends inclusive).

**What it does:** during batch crawling, only posts inside the range are handled; everything
outside is skipped — not fetched, not queued.

- fill one side only; the empty side means "no limit"
- applies to **Download all posts of this author** and to select-across-all-pages runs
- **posts you ticked by hand are not filtered** (you clicked them, you want them)
- while paging, if every post from some page onwards is older than the start date, paging stops
  early instead of continuing to the end

---

## Combinations and priority

When several switches can affect the same thing, this order decides:

| What you set | Final result |
|---|---|
| Naming rules on + folder template filled | folder = expanded template (**Put all images in one folder** is off and greyed out) |
| Naming rules on + filename template filled | filename = expanded template (**Rename files** is unused) |
| Naming rules on + template left empty | that part uses the default rules |
| Naming rules off | templates never apply; everything is default |
| One folder on (naming rules off) | folder = custom name / author ID, single level; filename = `date-postId-index`; `links.txt` gets the same prefix |
| One folder + naming rules both saved from an older version | one folder wins: no per-post subfolder is created |
| Rename files off (naming rules off) | images and videos keep their original names |
| Single post **Download this post** | honors the Images / Videos / Attachments switches; one folder and naming rules do not apply |

A full combination: on an author page tick **Images** and **Videos** (leave **Attachments**
unticked), turn naming rules on with folder `{authorId}/{year}-{month}` and filename `{index}`,
and set the date filter to `2026-11-01 ~ 2026-11-30`:

```
Browser download folder/
└─ patreon-kalina/
   ├─ 2026-11 [174845157]/          ← no per-post placeholder in the template, so [postId] is added
   │  ├─ 1.jpeg
   │  └─ 2.jpeg
   └─ 2026-11 [174850000]/          ← posts outside November are skipped during crawling
      ├─ 1.jpeg
      └─ 2.jpeg
```

If you prefer clean folder names, change the template to `{authorId}/{year}-{month}/{title}` and
you get `patreon-kalina/2026-11/Poolside set/` with no `[postId]` suffix.

---

## Limits and FAQ

**Q: Can files be saved to `D:\` or another drive?**
No. The extension only decides how things are named inside the browser download folder; the
location itself comes from the browser's download settings.

**Q: Do naming rules affect attachments?**
No. Attachments always keep the site's original filename; templates do not touch them.

**Q: I changed the template — will already downloaded files be renamed?**
No. A template is evaluated once, when a file is queued; finished files are never moved or
renamed. To re-download under the new rules, clear the download history in the popup or the
monitor window and crawl again.

**Q: "Put all images in one folder" is greyed out — why?**
Because **Custom naming rules** is on. The folder structure can only be decided by one rule set,
so the two switches are mutually exclusive: turning naming rules on turns the single-folder
switch off and greys it out, and ticking the single-folder switch turns naming rules off. If you
want the single folder, untick naming rules and tick it again. The switch is always visible and
independent of the **Images / Videos / Attachments** download-type switches.

**Q: What happens to spaces, emoji and other special characters in my templates?**
Emoji are stripped from titles and folder names, Windows-invalid characters become spaces, and
regular spaces are kept (so `Poolside set` stays `Poolside set`).

**Q: If the filename template is `{index}.{ext}`, do I get `1.jpeg.jpeg`?**
No. When `{ext}` is present the extension is not appended again.

**Q: A post has 500 images — how many digits does `{index}` use?**
Padding follows that post's total, so 500 images give `001`–`500`.

---

## Related documents

- [README](../README.md) — feature overview, installation, Edge compatibility
- [docs/RELEASE_NOTES_v1.9.9.md](RELEASE_NOTES_v1.9.9.md) — what changed in 1.9.9
- [PRIVACY.md](../PRIVACY.md) — permissions and data handling
