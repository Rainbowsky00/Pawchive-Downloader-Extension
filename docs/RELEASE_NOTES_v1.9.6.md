# Release v1.9.6

## Highlights

### Removed plugin-side download cooldown

- Removed the built-in 3-second dispatch interval. Jobs now start immediately, up to two at a time.
- Removed the rate-limit cooldown steps (60s / 180s / 300s), the adaptive throttle interval and the `throttled` / `cooldownUntil` state fields.
- Transient download errors retry immediately without exponential backoff waits.
- Removed the automatic pause after consecutive failures; the queue only pauses when you click Pause.
- Popup summary and monitor window no longer show "Throttled" or "Rate-limit cooldown" states; the monitor shows "Downloading…" while work is active.
- The configurable per-post crawl delay in the popup remains available and can be set to 0 ms.

## Install

1. Download `pawchive-downloader-1.9.6.zip` and extract it.
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

## Verification

```
node test_background.js                 # 92 passed, 0 failed
node test/popup_ids_check.js
node test/popup_selection_probe.mjs
node test/same_folder_probe.mjs
node test/local_sequential_probe.mjs
node test/incremental_probe.mjs
```