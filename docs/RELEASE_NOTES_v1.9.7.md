# Release v1.9.7

## Highlights

### Retry failed now lights up whenever failures exist

- The failed-job list is persisted in `chrome.storage.local` (`pawchiveFailedJobs`) and restored when the service worker restarts, so failures no longer disappear before the popup is opened.
- When a download job fails, the monitor window opens automatically (or gets focused if already open) with the **Retry failed** button highlighted and ready to re-queue every failed job.
- The popup failure panel and monitor window compute the failed count from the persisted failed list, and the Retry failed button in the monitor window now uses the primary highlight style.
- Clicking **Retry failed** immediately re-queues all failed jobs and starts downloading; the failure list is cleared from storage when retry starts and repopulated if retries fail again.
- If retries still fail, the same panel and button appear again automatically.

## Install

1. Download `pawchive-downloader-1.9.7.zip` and extract it.
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

## Verification

```
node test_background.js                 # 94 passed, 0 failed
node test/popup_ids_check.js
node test/popup_selection_probe.mjs     # failure panel, highlighted Retry failed button, retry request
node test/same_folder_probe.mjs
node test/local_sequential_probe.mjs
node test/incremental_probe.mjs
```