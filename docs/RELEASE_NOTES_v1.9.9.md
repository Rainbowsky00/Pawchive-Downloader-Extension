# Release v1.9.9

## Highlights

### Fixed false "only works on pawchive.pw" error

- The popup no longer reports that the site is unsupported when the active tab is a Pawchive page whose content script is not running.
- When the content script is missing (for example after installing, updating, or reloading the extension while a Pawchive tab stayed open), the popup injects `lang.js`, `content/content.js` and the selection stylesheet on demand, then retries the page scan.
- If the tab really cannot be scripted (a non-Pawchive page or blocked host access), the popup still shows the site-only message. If injection succeeds but the scan still fails, it shows a refresh/reload hint instead of a misleading site error.
- The popup now separates tab lookup, scan transport and page rendering errors, so a parsing error is never disguised as a site compatibility error.

### Automatic content-script refresh after extension updates

- On install or update, the background service worker re-injects the content script into already-open Pawchive tabs (HTTPS and HTTP, including subdomains), so those tabs work immediately without a manual page refresh.
- The content script guards against duplicate injection and catches message-handler exceptions and async rejections, preventing leaked runtime errors.
- Background message handlers now catch synchronous exceptions and promise rejections, so failures return an error response instead of producing uncaught errors on the extensions page.

### Permissions and packaging

- Added the `scripting` permission for on-demand and post-update content-script injection.
- Content-script matches and host permissions now cover both `https://` and `http://` Pawchive pages and subdomains.
- Source comments, repository docs, tests and release notes remain English-only; the bilingual popup language packs are unchanged.

## Install

1. Download `pawchive-downloader-1.9.9.zip` and extract it.
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**.
3. Remove the old unpacked copy if it is still loaded, then click **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Reload any already-open Pawchive tab once if it still runs an older copy.

## Verification

```
node test_background.js                 # 113 passed, 0 failed
node test/popup_ids_check.js
node test/popup_selection_probe.mjs
node test/popup_recovery_probe.mjs      # on-demand script injection and fallback error path
node test/same_folder_probe.mjs
node test/local_images_probe.mjs
node test/incremental_probe.mjs
```
