import { getFromName } from './utils.js';

export class View {
  showNumber(totalUnread, isAuthenticated, dnd = false) {
    const dndSuffix = dnd ? ' (Не беспокоить)' : '';
    if (!isAuthenticated || totalUnread === -1) {
      chrome.action.setBadgeText({ text: '?' });
      chrome.action.setBadgeBackgroundColor({ color: '#6E6E73' });
      if (chrome.action.setBadgeTextColor) {
        chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
      }
      chrome.action.setTitle({ title: `UniboxJ — сервис недоступен${dndSuffix}` });
      return;
    }

    const text = totalUnread > 999 ? '999+' : String(totalUnread);
    if (totalUnread > 0) {
      chrome.action.setBadgeText({ text });
      chrome.action.setBadgeBackgroundColor({ color: dnd ? '#5A5A5E' : '#D70015' });
      if (chrome.action.setBadgeTextColor) {
        chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
      }
      chrome.action.setTitle({ title: `UniboxJ — непрочитанных: ${totalUnread}${dndSuffix}` });
    } else {
      chrome.action.setBadgeText({ text: '' });
      chrome.action.setTitle({ title: `UniboxJ — всё прочитано${dndSuffix}` });
    }
  }

  showNotification(mess, email, service = 'mailru', uid = '') {
    if (!mess) return;
    const name = getFromName(mess);
    const subject = mess.subject || 'Без темы';
    const snippet = mess.snippet || '';

    const notifId =
      `msg:${service}:${encodeURIComponent(mess.id)}:` +
      `${encodeURIComponent(uid || '')}:${encodeURIComponent(email || '')}`;

    chrome.notifications.create(
      notifId,
      {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('img/128.png'),
        title: name,
        message: subject,
        contextMessage: snippet,
        priority: 2,
        buttons: [{ title: 'Прочитать' }, { title: 'Закрыть' }]
      },
      () => {
        if (chrome.runtime.lastError) {
          console.error('[UniboxJ] Не удалось создать уведомление:', chrome.runtime.lastError.message);
        }
      }
    );
  }
}