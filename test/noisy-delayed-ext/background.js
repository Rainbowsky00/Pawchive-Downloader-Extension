// Test helper extension with late init: simulates Bulk Image Downloader registering onDeterminingFilename
// about 6 seconds after browser start, overriding listeners registered earlier by other extensions.
setTimeout(() => {
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    suggest({ filename: 'NOISY2_' + (item.filename || 'file.jpg'), conflictAction: 'overwrite' });
  });
}, 6000);
