const SVG_NS = 'http://www.w3.org/2000/svg';

const DEFAULTS = {
  interval: 1,
  dnd: false,
  system_notifications: true,
  sound_enabled: true,
  sound_notif: '1.ogg',
  volume: 0.8,
  messages_count: 5,
  auto_subject_yandex: true,
  theme: 'system',
  services: { mailru: true, yandex: true, google: false },
  sort_mode: 'manual',
  account_order: []
};

const THEME_CAPTIONS = { system: 'Как в системе', light: 'Светлая', dark: 'Тёмная' };

const $ = (id) => document.getElementById(id);
let toastTimer = null;

document.addEventListener('DOMContentLoaded', async () => {
  const settings = await chrome.storage.local.get(Object.keys(DEFAULTS));
  init(settings);
});

function savePatch(patch) {
  chrome.storage.local.set(patch, () => flashSaved());
}

function flashSaved() {
  const toast = $('autosave-toast');
  if (!toast) return;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 1300);
}

function init(settings) {
  const services = settings.services || DEFAULTS.services;

  const theme = settings.theme || 'system';
  applyTheme(theme);
  $('theme-caption').textContent = THEME_CAPTIONS[theme] || '';
  initSegmented($('theme-segmented'), theme, (value) => {
    applyTheme(value);
    $('theme-caption').textContent = THEME_CAPTIONS[value] || '';
    savePatch({ theme: value });
  });

  $('service-mailru').checked = services.mailru !== false;
  $('service-yandex').checked = services.yandex !== false;
  $('service-google').checked = !!services.google;

  const onServicesChange = () => {
    savePatch({
      services: {
        mailru: $('service-mailru').checked,
        yandex: $('service-yandex').checked,
        google: $('service-google').checked
      }
    });
  };
  $('service-mailru').addEventListener('change', onServicesChange);
  $('service-yandex').addEventListener('change', onServicesChange);
  $('service-google').addEventListener('change', onServicesChange);

  const intervalInput = $('interval');
  intervalInput.value = clampInterval(settings.interval);
  const commitInterval = (raw) => {
    const val = clampInterval(raw);
    intervalInput.value = val;
    savePatch({ interval: val });
  };
  $('interval-minus').addEventListener('click', () => {
    commitInterval((Number(intervalInput.value) || 1) - 1);
  });
  $('interval-plus').addEventListener('click', () => {
    commitInterval((Number(intervalInput.value) || 1) + 1);
  });
  intervalInput.addEventListener('change', () => commitInterval(intervalInput.value));

  initSegmented(
    $('messages-segmented'),
    String(settings.messages_count || DEFAULTS.messages_count),
    (value) => savePatch({ messages_count: Number(value) })
  );

  initSegmented($('sort-segmented'), settings.sort_mode || DEFAULTS.sort_mode, (value) => {
    savePatch({ sort_mode: value });
    syncOrderListVisibility(value);
  });
  initOrderDnD();
  syncOrderListVisibility($('sort-segmented').getValue());

  $('dnd-toggle').checked = !!settings.dnd;
  $('dnd-toggle').addEventListener('change', (e) => savePatch({ dnd: e.target.checked }));

  $('notif-toggle').checked = settings.system_notifications !== false;
  $('notif-toggle').addEventListener('change', (e) => savePatch({ system_notifications: e.target.checked }));

  $('sound-toggle').checked = settings.sound_enabled !== false;
  $('sound-toggle').addEventListener('change', (e) => savePatch({ sound_enabled: e.target.checked }));

  $('sound_notif').value = settings.sound_notif || DEFAULTS.sound_notif;
  $('sound_notif').addEventListener('change', (e) => savePatch({ sound_notif: e.target.value }));

  const volume = $('volume');
  volume.value = settings.volume ?? DEFAULTS.volume;
  syncVolume(volume);
  let volumeTimer = null;
  volume.addEventListener('input', () => {
    syncVolume(volume);
    clearTimeout(volumeTimer);
    volumeTimer = setTimeout(() => savePatch({ volume: Number(volume.value) }), 180);
  });
  volume.addEventListener('change', () => {
    clearTimeout(volumeTimer);
    savePatch({ volume: Number(volume.value) });
  });

  $('auto-subject-toggle').checked = settings.auto_subject_yandex !== false;
  $('auto-subject-toggle').addEventListener('change', (e) => {
    savePatch({ auto_subject_yandex: e.target.checked });
  });

  $('btn-test-sound').addEventListener('click', () => {
    const btn = $('btn-test-sound');
    btn.classList.add('playing');
    clearTimeout(btn._t);
    btn._t = setTimeout(() => btn.classList.remove('playing'), 2500);
    chrome.runtime.sendMessage({
      action: 'TEST_SOUND',
      file: $('sound_notif').value,
      volume: Number(volume.value)
    });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.dnd) {
      $('dnd-toggle').checked = !!changes.dnd.newValue;
    }
    if (area === 'session' && changes.mailState && $('sort-segmented').getValue() === 'manual') {
      if (isDragging) {
        pendingOrderRebuild = true;
      } else {
        buildOrderList();
      }
    }
  });
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
}

function clampInterval(v) {
  return Math.max(1, Math.min(60, Math.round(Number(v) || 1)));
}

function initSegmented(container, value, onChange) {
  const buttons = [...container.querySelectorAll('button')];
  const thumb = container.querySelector('.segmented-thumb');
  let index = Math.max(0, buttons.findIndex((b) => b.dataset.value === value));

  buttons.forEach((btn, i) =>
    btn.addEventListener('click', () => {
      const changed = i !== index;
      apply(i);
      if (changed && onChange) onChange(buttons[i].dataset.value);
    })
  );
  apply(index);

  function apply(i) {
    index = i;
    thumb.style.transform = `translateX(${i * 100}%)`;
    buttons.forEach((b, j) => b.setAttribute('aria-checked', String(j === i)));
  }

  container.getValue = () => buttons[index].dataset.value;
}

function syncVolume(input) {
  const v = Number(input.value);
  input.style.setProperty('--fill-pos', `${v * 100}%`);
  $('volume-value').textContent = `${Math.round(v * 100)}%`;
}

let accountOrder = [];
let isDragging = false;
let pendingOrderRebuild = false;
let orderBuildSeq = 0;

function getAccountKey(user) {
  return user.key || `${user.service || 'mailru'}:${user.email}`;
}

function createOrderNote(text) {
  const li = document.createElement('li');
  li.className = 'order-note';
  li.textContent = text;
  return li;
}

function createDragHandleSvg() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'currentColor');

  for (const cy of [3, 8, 13]) {
    for (const cx of [5.5, 10.5]) {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', String(cx));
      circle.setAttribute('cy', String(cy));
      circle.setAttribute('r', '1.4');
      svg.appendChild(circle);
    }
  }
  return svg;
}

function syncOrderListVisibility(mode) {
  if (mode !== 'manual') {
    $('order-list-row').hidden = true;
    return;
  }
  $('order-list-row').hidden = false;
  buildOrderList();
}

async function buildOrderList() {
  const seq = ++orderBuildSeq;
  const list = $('order-list');
  if (list.children.length === 0) {
    list.replaceChildren(createOrderNote('Загружаем аккаунты…'));
  }

  const { account_order } = await chrome.storage.local.get('account_order');
  accountOrder = Array.isArray(account_order) ? account_order : [];

  let users = {};
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_USERS' });
    users = (res && res.users) || {};
  } catch (e) {}

  if (seq !== orderBuildSeq || isDragging) return;

  const userList = Object.values(users).filter((u) => u && u.status && u.email);
  const idx = (user) => {
    const keyIdx = accountOrder.indexOf(getAccountKey(user));
    if (keyIdx >= 0) return keyIdx;
    const emailIdx = accountOrder.indexOf(user.email);
    return emailIdx < 0 ? Number.MAX_SAFE_INTEGER : emailIdx;
  };
  userList.sort((a, b) => idx(a) - idx(b));

  accountOrder = userList.map(getAccountKey);
  renderOrderList(userList);
}

function renderOrderList(userList) {
  const list = $('order-list');
  if (!userList.length) {
    list.replaceChildren(createOrderNote('Аккаунты пока не найдены — откройте попап и вернитесь'));
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const user of userList) {
    const service = user.service || 'mailru';
    const key = getAccountKey(user);

    const li = document.createElement('li');
    li.className = 'order-item';
    li.draggable = true;
    li.dataset.key = key;

    const handle = document.createElement('span');
    handle.className = 'drag-handle';
    handle.setAttribute('aria-hidden', 'true');
    handle.appendChild(createDragHandleSvg());

    const dot = document.createElement('span');
    dot.className = `order-dot ${service}`;

    const emailEl = document.createElement('span');
    emailEl.className = 'order-email';
    emailEl.textContent = user.email;

    const numEl = document.createElement('span');
    numEl.className = 'order-num';

    li.append(handle, dot, emailEl, numEl);
    fragment.appendChild(li);
  }

  list.replaceChildren(fragment);
  renumberOrder();
}

function renumberOrder() {
  document.querySelectorAll('#order-list .order-item').forEach((el, i) => {
    el.querySelector('.order-num').textContent = String(i + 1);
  });
}

function persistOrder() {
  accountOrder = [...document.querySelectorAll('#order-list .order-item')].map((el) => el.dataset.key);
  savePatch({ account_order: accountOrder });
  renumberOrder();
}

function initOrderDnD() {
  const list = $('order-list');
  let dragEl = null;

  list.addEventListener('dragstart', (e) => {
    dragEl = e.target.closest('.order-item');
    if (!dragEl) return;
    isDragging = true;
    dragEl.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', dragEl.dataset.key); } catch (err) {}
  });

  list.addEventListener('dragover', (e) => {
    if (!dragEl) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const target = e.target.closest('.order-item');
    if (!target || target === dragEl) return;
    const rect = target.getBoundingClientRect();
    list.insertBefore(dragEl, e.clientY < rect.top + rect.height / 2 ? target : target.nextSibling);
  });

  list.addEventListener('dragend', () => {
    if (dragEl) dragEl.classList.remove('dragging');
    dragEl = null;
    isDragging = false;
    persistOrder();
    if (pendingOrderRebuild) {
      pendingOrderRebuild = false;
      buildOrderList();
    }
  });
}