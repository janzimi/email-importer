try {
  chrome.storage.local.get({ theme: 'system' }, ({ theme }) => {
    document.documentElement.dataset.theme = theme || 'system';
  });
} catch (e) {}