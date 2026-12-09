# Release v1.8.1

Tag: `v1.8.1` · Release title: **Pawchive Downloader v1.8.1**

Attach these two files to the release:
- `pawchive-downloader-1.8.1.zip` — unpacked extension (recommended install)
- `pawchive-downloader-1.8.1.crx` — signed CRX3 package (same key as v1.6.0 / v1.7.0 / v1.8.0)

---

## 中文 Release 文案（直接粘到 GitHub Release 正文）

```markdown
## Pawchive Downloader 1.8.1

小版本，修三个用起来别扭的地方：按钮位置、版本号、以及「图片全部存到同一个文件夹」。

### 1. 下载按钮挪到「筛选日期」下面

以前列表页的按钮在页面信息下面，日期筛选反而在更下面——筛完日期要往上翻才能找到下载按钮。

现在顺序是：页面信息 → 重命名 / 命名规则 → **筛选日期** → 只下载图片 / 同一文件夹 / 每帖间隔 →
**勾选当前页面需要下载的帖子** → **下载该作者的全部帖子**。筛完日期，直接在下面点下载。

### 2. 「图片全部存到同一个文件夹」真正只存一层

以前勾了它，下载还是会按「年-月-日-标题」给每个帖子单独建文件夹。

现在勾上后只有一层目录：作者 ID（或你填的文件夹名），里面直接放文件，不再有帖子子文件夹。
文件名仍带 `日期-帖子ID-` 前缀，所以不同帖子的同名图片不会互相覆盖；`links.txt` 也带同样的前缀。

### 3. 这个开关不再依赖「只下载图片」

以前「图片全部存到同一个文件夹」只在勾了「只下载图片」时才出现，取消「只下载图片」还会把它悄悄关掉——
很多人以为自己勾了，其实已经被取消。

现在它是一个独立开关，随时可见、单独勾选就生效：勾「只下载图片」只下图片，不勾就图片 + 视频一起进这一个文件夹
（视频继续和图片统一编号）。

和「自定义命名规则」互斥：勾「同一文件夹」会自动关掉命名规则，勾命名规则会自动关掉它并置灰，
避免两套目录规则同时生效互相覆盖。

### 安装

- 推荐：下载 `pawchive-downloader-1.8.1.zip`，解压后在 `chrome://extensions` / `edge://extensions`
  打开开发者模式 →「加载解压缩的扩展」，选解压出来的目录
- 或下载 `pawchive-downloader-1.8.1.crx` 拖进扩展管理页（与 v1.6.0 / v1.7.0 / v1.8.0 同一签名密钥，扩展 ID 不变）

从 1.8.0 升级：替换目录后在扩展页点「重新加载」；如果弹窗提示「插件页面版本不完整」，
完全退出浏览器再打开即可（旧 HTML 被缓存）。

📖 每个下载开关的详细说明：[docs/custom-download-guide.md](docs/custom-download-guide.md)

### 校验

- 单元测试 67 项（新增「同一文件夹不依赖只下载图片」「同一文件夹优先于文件夹模板」两组）
- 弹窗 UI 探针 37 项（新增按钮位置、开关独立性、互斥关系、保存路径预览）
- 本地站点端到端：同一文件夹批量下载后，6 个文件全部落在 `作者/` 一层，无帖子子目录
```

---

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
- [x] `pawchive-downloader-1.8.1.zip` + `.crx` built into `打包/`
