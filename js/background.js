import { MailService } from './mail-service.js';
import { View } from './View.js';

const mailService = new MailService();
const view = new View();

const ALARM_NAME = 'checkMail';
const MIN_INTERVAL = 1;
const MAX_INTERVAL = 60;
const MAX_KNOWN_PER_ACCOUNT = 500;
const NOTIF_MAX_AGE_SEC = 2 * 3600;
const SOUND_MAX_ATTEMPTS = 3;

async function setupDeclarativeNetRequest() {
  const MAILRU_RULE_ID = 1;
  const YANDEX_RULE_ID = 2;
  const extDomain = chrome.runtime.id;

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [MAILRU_RULE_ID, YANDEX_RULE_ID],
      addRules: [
        {
          id: MAILRU_RULE_ID,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Referer', operation: 'set', value: 'https://e.mail.ru/' },
              { header: 'Origin', operation: 'set', value: 'https://e.mail.ru' }
            ]
          },
          condition: {
            initiatorDomains: [extDomain],
            requestDomains: [
              'portal.mail.ru',
              'auth.mail.ru',
              'e.mail.ru',
              'mailru-checker-api.e.mail.ru'
            ],
            resourceTypes: ['xmlhttprequest', 'other']
          }
        },
        {
          id: YANDEX_RULE_ID,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Referer', operation: 'set', value: 'https://mail.yandex.ru/' },
              { header: 'Origin', operation: 'set', value: 'https://mail.yandex.ru' }
            ]
          },
          condition: {
            initiatorDomains: [extDomain],
            requestDomains: [
              'mail.yandex.ru',
              'mail.yandex.com'
            ],
            resourceTypes: ['xmlhttprequest', 'other']
          }
        }
      ]
    });
  } catch (err) {
    console.error('[UniboxJ] Ошибка настройки declarativeNetRequest:', err);
  }
}

chrome.runtime.onInstalled.addListener(() => setup());
chrome.runtime.onStartup.addListener(() => setup());

async function setup() {
  await setupDeclarativeNetRequest();
  await applyAlarm();
  await checkMail();
}

async function applyAlarm() {
  const { interval } = await chrome.storage.local.get({ interval: MIN_INTERVAL });
  const minutes = Math.max(MIN_INTERVAL, Math.min(MAX_INTERVAL, Number(interval) || MIN_INTERVAL));
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, { periodInMinutes: minutes });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.interval) applyAlarm();
  if (changes.services) checkMail();
  if (changes.dnd) {
    chrome.storage.session.get('mailState').then(({ mailState }) => {
      if (mailState) {
        view.showNumber(mailState.totalUnread, mailState.status, !!changes.dnd.newValue);
      }
    });
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) checkMail();
});

function isSystemLocked() {
  return new Promise((resolve) => {
    try {
      chrome.idle.queryState(60, (state) => resolve(state === 'locked'));
    } catch (e) {
      resolve(false);
    }
  });
}

chrome.idle.onStateChanged.addListener((state) => {
  if (state === 'active') checkMail();
});

let checkPromise = null;
function checkMail() {
  if (!checkPromise) {
    checkPromise = doCheckMail().finally(() => { checkPromise = null; });
  }
  return checkPromise;
}

async function doCheckMail() {
  if (await isSystemLocked()) {
    const { mailState } = await chrome.storage.session.get('mailState');
    return mailState ?? { status: false, totalUnread: -1, users: {}, failedServices: [], lastChecked: null };
  }

  const { dnd = false } = await chrome.storage.local.get('dnd');

  let result;
  try {
    result = await mailService.updateAllUsers();
  } catch (err) {
    console.error('[UniboxJ] Ошибка проверки почты:', err);
    view.showNumber(-1, false, dnd);
    const { mailState } = await chrome.storage.session.get('mailState');
    return mailState ?? { status: false, totalUnread: -1, users: {}, failedServices: [], lastChecked: null };
  }

  view.showNumber(result.totalUnread, result.status, dnd);

  if (result.status) {
    const fresh = await collectNewMessages(mailService.users);
    if (fresh.length > 0 && !dnd) {
      await playSound();
      await showNotifications(fresh);
    }
  }

  const state = {
    status: result.status,
    totalUnread: result.totalUnread,
    users: mailService.users,
    failedServices: result.failedServices || [],
    lastChecked: Date.now()
  };

  await chrome.storage.session.set({ mailState: state });
  return state;
}

async function collectNewMessages(users) {
  const { knownMessageIds = {} } = await chrome.storage.local.get('knownMessageIds');
  const newKnown = { ...knownMessageIds };
  const fresh = [];
  const now = Math.floor(Date.now() / 1000);

  for (const user of Object.values(users)) {
    if (!user || !user.status || !user.email) continue;

    const service = user.service || 'mailru';
    const email = user.email;
    const key = user.key || `${service}:${email}`;
    const messages = user.messages || [];
    const hasBaseline = Object.prototype.hasOwnProperty.call(knownMessageIds, key);

    if (!hasBaseline && user.count > 0 && messages.length === 0) continue;

    const ids = messages.map((m) => String(m.id));
    const prev = hasBaseline ? knownMessageIds[key] : [];
    const prevSet = new Set(prev);

    if (hasBaseline) {
      for (const msg of messages) {
        const id = String(msg.id);
        const age = now - (msg.date || 0);
        if (!prevSet.has(id) && age < NOTIF_MAX_AGE_SEC) {
          fresh.push({
            msg,
            email,
            service,
            uid: service === 'google' ? String(user.accountIndex ?? 0) : (user.uid || '')
          });
        }
      }
    }

    const currentSet = new Set(ids);
    const merged = [...prev.filter((id) => !currentSet.has(id)), ...ids];
    newKnown[key] = merged.slice(-MAX_KNOWN_PER_ACCOUNT);
  }

  await chrome.storage.local.set({ knownMessageIds: newKnown });
  fresh.sort((a, b) => (b.msg.date || 0) - (a.msg.date || 0));
  return fresh;
}

async function showNotifications(fresh) {
  const { system_notifications } = await chrome.storage.local.get({ system_notifications: true });
  if (system_notifications === false) return;

  fresh.slice(0, 3).forEach(({ msg, email, service, uid }) => {
    view.showNotification(msg, email, service, uid);
  });
}

let offscreenCreating = null;

async function playSound(customFile = null, customVolume = null) {
  const settings = await chrome.storage.local.get({
    sound_notif: '1.ogg',
    sound_enabled: true,
    volume: 0.8
  });

  if (!customFile && (!settings.sound_enabled || settings.sound_notif === '0')) {
    return;
  }

  let fileName = customFile || settings.sound_notif || '1.ogg';
  if (!fileName.startsWith('sound/')) {
    fileName = `sound/${fileName}`;
  }

  const targetVolume = customVolume !== null ? customVolume : Number(settings.volume ?? 0.8);

  for (let attempt = 1; attempt <= SOUND_MAX_ATTEMPTS; attempt++) {
    try {
      await createOffscreenDocument();
      const res = await chrome.runtime.sendMessage({
        target: 'offscreen',
        action: 'PLAY_SOUND',
        file: fileName,
        volume: targetVolume
      });
      if (res && res.status === 'playing') return;
    } catch (err) {
      if (attempt === SOUND_MAX_ATTEMPTS) {
        console.warn('[UniboxJ] Не удалось воспроизвести звук:', err);
        await closeOffscreenDocument().catch(() => {});
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

async function createOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [offscreenUrl]
  });

  if (contexts.length > 0) return;

  if (!offscreenCreating) {
    offscreenCreating = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Звуковое оповещение о новых письмах'
    }).catch((err) => {
      if (!String(err).includes('Only a single offscreen document')) throw err;
    }).finally(() => {
      offscreenCreating = null;
    });
  }
  await offscreenCreating;
}

async function closeOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [offscreenUrl]
  });

  if (contexts.length > 0) {
    await chrome.offscreen.closeDocument();
  }
}

const LOGIN_URLS = {
  mailru: 'https://e.mail.ru/login',
  yandex: 'https://mail.yandex.ru/',
  google: 'https://mail.google.com/'
};

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || request.target === 'offscreen') return false;

  if (request.action === 'TEST_SOUND') {
    playSound(request.file, request.volume).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (request.type === 'GET_USERS') {
    chrome.storage.session.get('mailState').then((res) => {
      if (res.mailState) {
        sendResponse(res.mailState);
      } else {
        checkMail().then((state) => sendResponse(state));
      }
    });
    return true;
  }

  if (request.type === 'REFRESH_NOW') {
    checkMail().then((state) => sendResponse(state));
    return true;
  }

  if (request.type === 'GO_TO_LOGIN') {
    if (request.service && LOGIN_URLS[request.service]) {
      chrome.tabs.create({ url: LOGIN_URLS[request.service] });
      return false;
    }
    chrome.storage.local
      .get({ services: { mailru: true, yandex: true, google: false } })
      .then(({ services }) => {
        if (services.mailru !== false) chrome.tabs.create({ url: LOGIN_URLS.mailru });
        if (services.yandex !== false) chrome.tabs.create({ url: LOGIN_URLS.yandex });
        if (services.google) chrome.tabs.create({ url: LOGIN_URLS.google });
      });
    return false;
  }

  if (request.type === 'OPEN_INBOX') {
    if (request.service === 'yandex') {
      const uidParam = request.uid ? `?uid=${encodeURIComponent(request.uid)}` : '';
      chrome.tabs.create({ url: `https://mail.yandex.ru/${uidParam}` });
    } else if (request.service === 'google') {
      const idx = Number.isInteger(Number(request.accountIndex)) ? Number(request.accountIndex) : 0;
      chrome.tabs.create({ url: `https://mail.google.com/mail/u/${idx}/#inbox` });
    } else {
      const email = request.email ? `?Login=${encodeURIComponent(request.email)}` : '';
      chrome.tabs.create({ url: `https://e.mail.ru/inbox/${email}` });
    }
    return false;
  }

  if (request.type === 'OPEN_MESSAGE') {
    if (
      request.service === 'google' &&
      typeof request.url === 'string' &&
      request.url.startsWith('https://mail.google.com/')
    ) {
      chrome.tabs.create({ url: request.url });
    } else {
      openMessageTab(request.service, request.id, request.uid, request.email);
    }
    return false;
  }

  return false;
});

function openMessageTab(service, id, uid, email = '') {
  if (service === 'yandex') {
    const uidParam = uid ? `?uid=${encodeURIComponent(uid)}` : '';
    chrome.tabs.create({ url: `https://mail.yandex.ru/${uidParam}#/message/${id}` });
  } else if (service === 'google') {
    const idx = Number.isInteger(Number(uid)) ? Number(uid) : 0;
    chrome.tabs.create({ url: `https://mail.google.com/mail/u/${idx}/#inbox/${id}` });
  } else {
    const loginParam = email ? `?Login=${encodeURIComponent(email)}` : '';
    chrome.tabs.create({ url: `https://e.mail.ru/message/${id}${loginParam}` });
  }
}

function parseNotifId(notifId) {
  if (!notifId.startsWith('msg:')) return null;
  const parts = notifId.split(':');
  if (parts.length < 4) return null;
  try {
    return {
      service: parts[1],
      id: decodeURIComponent(parts[2]),
      uid: decodeURIComponent(parts[3]),
      email: parts[4] ? decodeURIComponent(parts[4]) : ''
    };
  } catch (e) {
    return null;
  }
}

chrome.notifications.onClicked.addListener((notifId) => {
  const msg = parseNotifId(notifId);
  if (msg) openMessageTab(msg.service, msg.id, msg.uid, msg.email);
  chrome.notifications.clear(notifId);
});

chrome.notifications.onButtonClicked.addListener((notifId, buttonIndex) => {
  if (buttonIndex === 0) {
    const msg = parseNotifId(notifId);
    if (msg) openMessageTab(msg.service, msg.id, msg.uid, msg.email);
  }
  chrome.notifications.clear(notifId);
});