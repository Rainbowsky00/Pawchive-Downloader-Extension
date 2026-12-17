// Test helper extension: simulates a download-manager extension that registers onDeterminingFilename.
// Only for verification: when another extension registers that listener, Chromium ignores downloads.download filename.
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  suggest({ filename: 'NOISY_' + (item.filename || 'file.jpg'), conflictAction: 'overwrite' });
});
