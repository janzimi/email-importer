const CONFIG = {
  subjectSelectors: [
    'input[name="subject"]',
    'textarea[name="subject"]',
    '[data-testid="subject-input"]',
    '.ComposeSubject-TextField input',
    '[class*="Subject"] input',
    '[class*="subject"] input',
    'input[placeholder*="Тема"]',
    'input[placeholder*="Subject"]',
    '[contenteditable="true"][aria-label*="Тема"]',
    '[contenteditable="true"][data-placeholder*="Тема"]'
  ],
  composeSelectors: [
    '.ComposePopup',
    '[class*="ComposePopup"]',
    '.compose-popup',
    '.composeReact',
    '.mail-Compose',
    '[class*="mail-Compose"]',
    '[class*="Compose-"]',
    '[class*="ComposeLayout"]',
    '[data-testid*="compose" i]',
    '.Popup2',
    '[role="dialog"]'
  ],
  attachmentSelectors: [
    '.compose-attachments',
    '[class*="compose-attachments"]',
    '.mail-Attachments',
    '[class*="Attachments"]',
    '[class*="attachments"]',
    '.attachments-list',
    '[data-testid="attachments"]',
    '.qa-Attachments'
  ]
};

const BLOCKED_EXTS = new Set([
  'ru', 'com', 'net', 'org', 'io', 'su', 'by', 'kz', 'ua', 'eu', 'uk', 'de', 'fr',
  'gov', 'edu', 'info', 'biz', 'me', 'tv', 'cc', 'pro', 'site', 'online', 'store',
  'app', 'dev', 'ai', 'co', 'xyz', 'top', 'club', 'tech'
]);

const FILENAME_RE = /^(?=.*[\da-zа-яё])[\wа-яё\-_.() №+]{1,120}\.([a-z0-9]{2,6})$/i;
const FILENAME_EXTRACT_RE = /([\wа-яё\-_.()№+]+\.([a-z0-9]{2,6}))(?![\wа-яё.])/i;
const DEBOUNCE_MS = 250;

const subjectMap = new Map();

let dead = false;
let observer = null;
let debounceTimer = null;
let autoSubjectEnabled = true;

function isContextAlive() {
  try {
    return !!chrome.runtime?.id;
  } catch (e) {
    return false;
  }
}

function stopObserver() {
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function teardown() {
  if (dead) return;
  dead = true;
  stopObserver();
  subjectMap.clear();
}

function scheduleScan() {
  if (dead || !autoSubjectEnabled) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    scan();
  }, DEBOUNCE_MS);
}

function startObserver() {
  if (dead || !autoSubjectEnabled || observer) return;
  const target = document.body || document.documentElement;
  if (!target) return;

  observer = new MutationObserver(() => {
    scheduleScan();
  });
  observer.observe(target, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['title', 'data-filename', 'data-name', 'data-original-name']
  });
}

function isVisible(el) {
  if (!el) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

function isContentEditable(el) {
  return el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && el.isContentEditable;
}

function isValidFileName(name) {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed || /@|https?:\/\/|^www\./i.test(trimmed)) return false;
  const match = trimmed.match(FILENAME_RE);
  if (!match) return false;
  return !BLOCKED_EXTS.has(match[1].toLowerCase());
}

function cleanFileName(name) {
  return name
    .replace(/\s*\(?\s*[\d.,]+\s*(KB|MB|GB|КБ|МБ|ГБ)\s*\)?\s*/gi, '')
    .replace(/\s*\d+\s*%/g, '')
    .replace(/\b\d+\s*из\s*\d+\b/gi, '')
    .trim();
}

function addCandidate(val, names) {
  if (typeof val !== 'string' || !val.trim()) return;
  if (/@|https?:\/\/|…|\.\.\./i.test(val)) return;

  const clean = cleanFileName(val.trim());
  if (isValidFileName(clean)) {
    names.add(clean);
    return;
  }

  const m = clean.match(FILENAME_EXTRACT_RE);
  if (m && isValidFileName(m[1])) names.add(m[1]);
}

function findSubjectFields() {
  const found = new Set();
  for (const sel of CONFIG.subjectSelectors) {
    try {
      document.querySelectorAll(sel).forEach((el) => {
        if (isVisible(el)) found.add(el);
      });
    } catch (e) {}
  }
  return [...found];
}

function findComposeRoot(subjectEl) {
  return (
    subjectEl.closest(CONFIG.composeSelectors.join(', ')) ||
    subjectEl.closest('form') ||
    subjectEl.closest('[class*="compose" i]') ||
    null
  );
}

function getAttachmentNames(root) {
  const names = new Set();
  const containers = new Set();

  for (const sel of CONFIG.attachmentSelectors) {
    try {
      root.querySelectorAll(sel).forEach((el) => containers.add(el));
    } catch (e) {}
  }

  const attrs = ['title', 'data-filename', 'data-name', 'data-original-name', 'aria-label'];
  for (const container of containers) {
    for (const attr of attrs) addCandidate(container.getAttribute?.(attr), names);
    container.querySelectorAll('*').forEach((el) => {
      for (const attr of attrs) addCandidate(el.getAttribute?.(attr), names);
    });
  }

  if (names.size === 0) {
    root
      .querySelectorAll('[data-filename], [data-original-name], [class*="attach" i] [title]')
      .forEach((el) => {
        for (const attr of ['data-filename', 'data-original-name', 'title']) {
          addCandidate(el.getAttribute?.(attr), names);
        }
      });
  }

  if (names.size === 0) {
    for (const container of containers) {
      container.querySelectorAll('*').forEach((el) => {
        if (el.children.length === 0) addCandidate(el.textContent, names);
      });
    }
  }

  return [...names].slice(0, 5);
}

function setReactInputValue(input, newValue) {
  const prevValue = input.value;
  if (prevValue === newValue) return false;

  const proto = input instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

  if (nativeSetter) {
    nativeSetter.call(input, newValue);
  } else {
    input.value = newValue;
    if (input._valueTracker) input._valueTracker.setValue(prevValue);
  }

  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function setContentEditableValue(el, newValue) {
  if (el.textContent.trim() === newValue) return false;
  el.textContent = newValue;
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  return true;
}

function updateSubject(subjectEl, state) {
  const root = findComposeRoot(subjectEl);
  if (!root) return;

  const attachments = getAttachmentNames(root);
  const key = attachments.join('|');

  if (key === state.lastAttachmentsKey) return;
  state.lastAttachmentsKey = key;

  if (!attachments.length) return;

  const newSubject = attachments.join(', ');
  const current = isContentEditable(subjectEl) ? subjectEl.textContent : subjectEl.value;
  const isEmpty = !current.trim();
  const matchesLastAuto = current.trim() === state.lastAutoSubject;

  if (!state.userEdited || isEmpty || matchesLastAuto) {
    const changed = isContentEditable(subjectEl)
      ? setContentEditableValue(subjectEl, newSubject)
      : setReactInputValue(subjectEl, newSubject);

    if (changed) {
      state.lastAutoSubject = newSubject;
      state.userEdited = false;
    }
  }
}

function scan() {
  if (dead) return;
  if (!isContextAlive()) { teardown(); return; }
  if (!autoSubjectEnabled) return;

  const fields = findSubjectFields();

  for (const el of fields) {
    let state = subjectMap.get(el);
    if (!state) {
      state = { lastAttachmentsKey: '', lastAutoSubject: '', userEdited: false };
      el.addEventListener('input', (e) => {
        if (e.isTrusted) state.userEdited = true;
      });
      subjectMap.set(el, state);
    }
    updateSubject(el, state);
  }

  for (const el of subjectMap.keys()) {
    if (!document.contains(el)) subjectMap.delete(el);
  }
}

try {
  chrome.storage.local.get({ auto_subject_yandex: true }, (res) => {
    autoSubjectEnabled = res.auto_subject_yandex !== false;
    if (autoSubjectEnabled) {
      scan();
      startObserver();
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.auto_subject_yandex) return;
    autoSubjectEnabled = changes.auto_subject_yandex.newValue !== false;
    if (autoSubjectEnabled) {
      scan();
      startObserver();
    } else {
      stopObserver();
    }
  });
} catch (e) {
  teardown();
}