const T = (zh, en) => (globalThis.PawLang ? PawLang.pick(zh, en) : en);
// Offscreen document: turn bytes into a Blob URL and hand it to the background to start the download.
// Do not register onDeterminingFilename here; naming is handled only by the listener in background.js.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'pwSaveBlob') return;
  (async () => {
    let url = '';
    try {
      const bytes = Uint8Array.from(atob(msg.b64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: msg.mime || 'application/octet-stream' });
      url = URL.createObjectURL(blob);
      // The background downloads this blob URL with downloads.download and sets the target path via onDeterminingFilename
      const res = await chrome.runtime.sendMessage({
        type: 'pwDownloadBlobUrl', url, filename: msg.filename
      });
      sendResponse(res || { ok: false, error: T('后台无响应', 'background did not respond') });
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message || e) });
    } finally {
      if (url) setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 1000);
    }
  })();
  return true;   // async sendResponse
});
