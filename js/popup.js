import { shortTime, getFromName, plural } from './utils.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const SERVICE_NAMES = {
  mailru: 'Mail.ru',
  yandex: 'Яндекс Почта',
  google: 'Gmail'
};

const SERVICE_BADGES = {
  mailru: 'Mail.ru',
  yandex: 'Яндекс',
  google: 'Gmail'
};

let isRefreshing = false;
let dndActive = false;
let lastCheckedTs = null;

function createSvg(attrs, children) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries(attrs)) {
    svg.setAttribute(k, String(v));
  }
  for (const [tag, childAttrs] of children) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(childAttrs)) {
      el.setAttribute(k, String(v));
    }
    svg.appendChild(el);
  }
  return svg;
}

function getAccountKey(user) {
  return user.key || `${user.service || 'mailru'}:${user.email}`;
}

document.addEventListener('DOMContentLoaded', () => {
  initPopup();
});

async function initPopup() {
  const content = document.getElementById('content');
  if (!content) return;

  const { dnd = false } = await chrome.storage.local.get('dnd');
  dndActive = !!dnd;
  syncDndButton();

  document.querySelector('.dnd')?.addEventListener('click', (e) => {
    e.preventDefault();
    dndActive = !dndActive;
    syncDndButton();
    updateHeaderSubtext();
    chrome.storage.local.set({ dnd: dndActive });
  });

  document.querySelector('.settings')?.addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
    window.close();
  });

  const updateBtn = document.querySelector('.update');
  if (updateBtn) {
    updateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (isRefreshing) return;
      isRefreshing = true;
      const started = Date.now();
      updateBtn.classList.add('is-loading');

      chrome.runtime.sendMessage({ type: 'REFRESH_NOW' }, (state) => {
        const elapsed = Date.now() - started;
        const finishSpin = () => {
          updateBtn.classList.remove('is-loading');
          isRefreshing = false;
        };
        if (elapsed < 350) setTimeout(finishSpin, 350 - elapsed);
        else finishSpin();

        if (chrome.runtime.lastError) return;
        render(state);
      });
    });
  }

  initKeyboard();
  render();
}

function syncDndButton() {
  const btn = document.querySelector('.dnd');
  if (!btn) return;
  btn.classList.toggle('is-active', dndActive);
  btn.setAttribute('aria-pressed', String(dndActive));
  btn.title = dndActive
    ? 'Не беспокоить: вкл (звук и уведомления отключены)'
    : 'Не беспокоить: выкл';
}

function formatCheckedTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function sortUsers(users, settings) {
  const list = Object.values(users || {}).filter((u) => u && u.status);
  const mode = settings.sort_mode || 'manual';
  if (mode === 'unread') {
    list.sort((a, b) => (b.count || 0) - (a.count || 0) || a.email.localeCompare(b.email, 'ru'));
  } else if (mode === 'alpha') {
    list.sort((a, b) => a.email.localeCompare(b.email, 'ru'));
  } else {
    const order = Array.isArray(settings.account_order) ? settings.account_order : [];
    const idx = (user) => {
      const keyIdx = order.indexOf(getAccountKey(user));
      if (keyIdx >= 0) return keyIdx;
      const emailIdx = order.indexOf(user.email);
      return emailIdx < 0 ? Number.MAX_SAFE_INTEGER : emailIdx;
    };
    list.sort((a, b) => idx(a) - idx(b));
  }
  return list;
}

async function render(preloaded = null) {
  const content = document.getElementById('content');
  if (!content) return;
  if (!preloaded) {
    const loading = document.createElement('div');
    loading.className = 'loading-state';
    loading.textContent = 'Загрузка писем…';
    content.replaceChildren(loading);
  }
  const settings = await chrome.storage.local.get({
    messages_count: 5,
    sort_mode: 'manual',
    account_order: []
  });

  const draw = async (response) => {
    lastCheckedTs = response && response.lastChecked ? response.lastChecked : lastCheckedTs;
    await updateHeaderSubtext();
    content.replaceChildren();

    const sorted = sortUsers(response && response.users, settings);
    if (!response || !response.status || sorted.length === 0) {
      showNotAuth(content);
      return;
    }

    sorted.forEach((user) => renderUserBlock(content, user, settings));

    const failed = Array.isArray(response.failedServices) ? response.failedServices : [];
    if (failed.length > 0) {
      renderFailedServices(content, failed);
    }
  };

  if (preloaded) {
    draw(preloaded);
  } else {
    chrome.runtime.sendMessage({ type: 'GET_USERS' }, (response) => {
      if (chrome.runtime.lastError) {
        updateHeaderSubtext();
        showNotAuth(content);
        return;
      }
      draw(response);
    });
  }
}

async function updateHeaderSubtext() {
  const settings = await chrome.storage.local.get({
    services: { mailru: true, yandex: true, google: false }
  });

  const subtextEl = document.getElementById('active-services-list');
  if (!subtextEl) return;

  const timePart = formatCheckedTime(lastCheckedTs);
  subtextEl.classList.toggle('is-dnd', dndActive);

  if (dndActive) {
    subtextEl.textContent = timePart ? `Не беспокоить · ${timePart}` : 'Не беспокоить';
    return;
  }

  const activeNames = [];
  if (settings.services?.mailru !== false) activeNames.push('Mail.ru');
  if (settings.services?.yandex !== false) activeNames.push('Яндекс');
  if (settings.services?.google) activeNames.push('Gmail');

  const servicesStr = activeNames.length > 0 ? activeNames.join(', ') : 'нет активных сервисов';
  subtextEl.textContent = timePart ? `${servicesStr} · ${timePart}` : servicesStr;
}

function renderFailedServices(container, failedServices) {
  const bar = document.createElement('div');
  bar.className = 'service-warnings';

  const label = document.createElement('span');
  label.className = 'service-warnings-label';
  label.appendChild(
    createSvg({ viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
      ['path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
      ['line', { x1: 12, y1: 9, x2: 12, y2: 13 }],
      ['line', { x1: 12, y1: 17, x2: 12.01, y2: 17 }]
    ])
  );
  const labelText = document.createElement('span');
  labelText.textContent = 'Нет ответа:';
  label.appendChild(labelText);
  bar.appendChild(label);

  for (const service of failedServices) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'service-warning-chip';
    chip.title = `Открыть ${SERVICE_NAMES[service] || service}`;
    chip.textContent = SERVICE_NAMES[service] || service;
    chip.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'GO_TO_LOGIN', service });
      window.close();
    });
    bar.appendChild(chip);
  }

  container.appendChild(bar);
}

function renderUserBlock(container, user, settings) {
  const limit = Number(settings.messages_count) || 5;
  const service = user.service || 'mailru';

  const userBox = document.createElement('div');
  userBox.className = 'account-wrapper';

  const accountHeader = document.createElement('div');
  accountHeader.className = 'account-header-bar';

  const accountInfo = document.createElement('div');
  accountInfo.className = 'account-info';

  const composeBtn = document.createElement('button');
  composeBtn.type = 'button';
  composeBtn.className = 'btn-compose';
  composeBtn.title = 'Написать письмо';
  composeBtn.appendChild(
    createSvg(
      { class: 'svg-icon', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2 },
      [
        ['path', { d: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' }],
        ['path', { d: 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z' }]
      ]
    )
  );
  composeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (service === 'yandex') {
      const uidParam = user.uid ? `?uid=${encodeURIComponent(user.uid)}` : '';
      chrome.tabs.create({ url: `https://mail.yandex.ru/${uidParam}#compose` });
    } else if (service === 'google') {
      const idx = Number.isInteger(Number(user.accountIndex)) ? Number(user.accountIndex) : 0;
      chrome.tabs.create({ url: `https://mail.google.com/mail/u/${idx}/#inbox?compose=new` });
    } else {
      chrome.tabs.create({ url: `https://e.mail.ru/compose/?Login=${encodeURIComponent(user.email)}` });
    }
    window.close();
  });

  const accountName = document.createElement('span');
  accountName.className = 'account-name';
  accountName.textContent = user.email;
  accountName.addEventListener('click', () => {
    chrome.runtime.sendMessage({
      type: 'OPEN_INBOX',
      service,
      email: user.email,
      uid: user.uid,
      accountIndex: user.accountIndex
    });
    window.close();
  });

  const serviceBadge = document.createElement('span');
  serviceBadge.className = `service-badge ${service}`;
  serviceBadge.textContent = SERVICE_BADGES[service] || 'Mail.ru';

  accountInfo.append(composeBtn, accountName, serviceBadge);

  const countEl = document.createElement('span');
  countEl.className = 'all-mess-count';
  if (user.count > 0) {
    countEl.textContent = `${user.count} ${plural(user.count, 'письмо', 'письма', 'писем')}`;
  }

  accountHeader.append(accountInfo, countEl);
  userBox.appendChild(accountHeader);

  const messagesContainer = document.createElement('div');
  messagesContainer.className = 'messages';

  const messages = user.messages || [];
  if (messages.length > 0) {
    messages.slice(0, limit).forEach((msg) => {
      const msgDiv = document.createElement('div');
      msgDiv.className = 'mes';

      const dotSvg = createSvg({ class: `status-dot-svg ${service}`, viewBox: '0 0 24 24' }, [
        ['circle', { cx: 12, cy: 12, r: 10 }]
      ]);

      const msgBody = document.createElement('div');
      msgBody.className = 'msg-body';

      const msgHeader = document.createElement('div');
      msgHeader.className = 'msg-header';

      const fromEl = document.createElement('span');
      fromEl.className = 'msg-from-name';
      fromEl.textContent = getFromName(msg);

      const metaEl = document.createElement('div');
      metaEl.className = 'msg-meta';

      if (msg.flags?.attach) {
        metaEl.appendChild(
          createSvg(
            { class: 'icon-attach-svg', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2 },
            [['path', { d: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48' }]]
          )
        );
      }

      const dateEl = document.createElement('span');
      dateEl.className = 'msg-date';
      dateEl.textContent = shortTime(msg.date);
      metaEl.appendChild(dateEl);

      msgHeader.append(fromEl, metaEl);

      const subjectEl = document.createElement('div');
      subjectEl.className = 'msg-subject';
      subjectEl.textContent = msg.subject || 'Без темы';

      msgBody.append(msgHeader, subjectEl);
      msgDiv.append(dotSvg, msgBody);

      msgDiv.addEventListener('click', () => {
        chrome.runtime.sendMessage({
          type: 'OPEN_MESSAGE',
          service,
          id: msg.id,
          uid: service === 'google' ? String(user.accountIndex ?? 0) : (user.uid || ''),
          email: user.email,
          url: msg.url
        });
        window.close();
      });

      messagesContainer.appendChild(msgDiv);
    });
  } else {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'go-email-empty';
    emptyDiv.textContent = user.count > 0 ? `Непрочитанных писем: ${user.count}` : 'Нет непрочитанных писем';
    emptyDiv.addEventListener('click', () => {
      chrome.runtime.sendMessage({
        type: 'OPEN_INBOX',
        service,
        email: user.email,
        uid: user.uid,
        accountIndex: user.accountIndex
      });
      window.close();
    });
    messagesContainer.appendChild(emptyDiv);
  }

  userBox.appendChild(messagesContainer);
  container.appendChild(userBox);
}

async function showNotAuth(container) {
  const { services = { mailru: true, yandex: true, google: false } } =
    await chrome.storage.local.get('services');
  const names = [];
  if (services.mailru !== false) names.push('Mail.ru');
  if (services.yandex !== false) names.push('Яндекс Почте');
  if (services.google) names.push('Gmail');

  const label = names.length
    ? `Необходимо авторизоваться в ${names.join(', ')}`
    : 'Включите хотя бы один почтовый сервис в настройках';

  const box = document.createElement('div');
  box.id = 'not_auth';
  const span = document.createElement('span');
  span.textContent = label;
  box.appendChild(span);
  box.addEventListener('click', () => {
    if (names.length) {
      chrome.runtime.sendMessage({ type: 'GO_TO_LOGIN' });
    } else {
      chrome.runtime.openOptionsPage();
    }
    window.close();
  });
  container.replaceChildren(box);
}

function initKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { window.close(); return; }
    if ((e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      document.querySelector('.update')?.click();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveFocus(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (e.key === 'Enter') {
      const focused = document.querySelector('.kb-focus');
      if (focused) { e.preventDefault(); focused.click(); }
    }
  });
  document.getElementById('content')?.addEventListener('mouseover', (e) => {
    if (e.target.closest('.mes, .go-email-empty')) {
      document.querySelectorAll('.kb-focus').forEach((el) => el.classList.remove('kb-focus'));
    }
  });
}

function moveFocus(dir) {
  const items = [...document.querySelectorAll('#content .mes, #content .go-email-empty')];
  if (!items.length) return;
  let i = items.findIndex((el) => el.classList.contains('kb-focus'));
  if (i !== -1) items[i].classList.remove('kb-focus');
  else i = dir === 1 ? -1 : 0;
  i = (i + dir + items.length) % items.length;
  items[i].classList.add('kb-focus');
  items[i].scrollIntoView({ block: 'nearest' });
}