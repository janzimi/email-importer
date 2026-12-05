const IDLE_CLOSE_MS = 3000;

let currentAudio = null;
let idleTimer = null;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target !== 'offscreen' || message.action !== 'PLAY_SOUND') {
    return false;
  }

  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }

  if (currentAudio) {
    currentAudio.onended = null;
    currentAudio.onerror = null;
    currentAudio.pause();
  }

  const audio = new Audio(chrome.runtime.getURL(message.file));
  audio.volume = Math.min(1, Math.max(0, Number(message.volume ?? 0.8)));
  currentAudio = audio;

  const scheduleClose = () => {
    if (currentAudio !== audio) return;
    idleTimer = setTimeout(() => {
      if (currentAudio === audio) window.close();
    }, IDLE_CLOSE_MS);
  };

  audio.onended = scheduleClose;
  audio.onerror = scheduleClose;

  audio.play()
    .then(() => sendResponse({ status: 'playing' }))
    .catch((err) => {
      console.error('[Offscreen] Ошибка воспроизведения:', err);
      sendResponse({ status: 'error', error: String(err) });
      scheduleClose();
    });

  return true;
});