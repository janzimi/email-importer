import { fetchWithTimeout, decodeEntities } from '../utils.js';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export class YandexService {
  constructor() {
    this.service = 'yandex';
    this.status = false;
    this.users = {};
    this.mailUrl = 'https://mail.yandex.ru/';
    this.liteUnreadUrl = 'https://mail.yandex.ru/lite/unread';
    this.liteInboxUrl = 'https://mail.yandex.ru/lite/inbox';
    this.cachedAccount = null;
  }

  async updateAllUsers() {
    try {
      let data = await this.fetchFromLite(this.liteUnreadUrl);

      if (!data || !data.status) {
        data = await this.fetchFromLite(this.liteInboxUrl);
      }

      if (!data || !data.status) {
        data = await this.fetchFromMain();
      }

      if (!data || !data.status) {
        this.status = false;
        this.users = {};
        return { status: false, totalUnread: -1, users: {} };
      }

      this.status = true;
      const email = await this.resolveEmail(data.email, data.uid);
      this.users = {
        [email]: {
          email,
          uid: data.uid || '',
          service: 'yandex',
          status: true,
          count: data.count,
          messages: data.messages
        }
      };
      return { status: true, totalUnread: data.count, users: this.users };
    } catch (e) {
      console.error('[YandexService] Ошибка получения писем Яндекс:', e);
      this.status = false;
      this.users = {};
      return { status: false, totalUnread: -1, users: {} };
    }
  }

  isAuthRedirect(url) {
    return /passport\.yandex|\/auth(?:[/?]|$)/i.test(url || '');
  }

  isValidEmail(email) {
    return typeof email === 'string' && EMAIL_RE.test(email);
  }

  cacheMatchesUid(cached, currentUid) {
    if (!cached || !this.isValidEmail(cached.email)) return false;
    if (currentUid && cached.uid && cached.uid !== currentUid) return false;
    return true;
  }

  saveCachedAccount(email, uid) {
    this.cachedAccount = { email, uid: uid || '' };
    chrome.storage.local.set({ yandex_cached_account: this.cachedAccount }).catch(() => {});
  }

  async resolveEmail(parsedEmail, currentUid = '') {
    if (this.isValidEmail(parsedEmail)) {
      this.saveCachedAccount(parsedEmail, currentUid);
      return parsedEmail;
    }

    if (this.cacheMatchesUid(this.cachedAccount, currentUid)) {
      return this.cachedAccount.email;
    }

    const stored = await chrome.storage.local.get('yandex_cached_account');
    if (this.cacheMatchesUid(stored.yandex_cached_account, currentUid)) {
      this.cachedAccount = stored.yandex_cached_account;
      return this.cachedAccount.email;
    }

    const inboxData = await this.fetchFromLite(this.liteInboxUrl);
    if (inboxData && this.isValidEmail(inboxData.email)) {
      this.saveCachedAccount(inboxData.email, inboxData.uid || currentUid);
      return inboxData.email;
    }

    const mainData = await this.fetchFromMain();
    if (mainData && this.isValidEmail(mainData.email)) {
      this.saveCachedAccount(mainData.email, mainData.uid || currentUid);
      return mainData.email;
    }

    return 'Яндекс Почта';
  }

  async fetchFromLite(url) {
    try {
      const response = await fetchWithTimeout(url, {
        method: 'GET',
        credentials: 'include',
        redirect: 'follow'
      });

      if (!response.ok || this.isAuthRedirect(response.url)) {
        return null;
      }

      const html = await response.text();
      return this.parseLiteHtml(html);
    } catch (e) {
      return null;
    }
  }

  parseLiteHtml(html) {
    let email = '';

    const emailMatch =
      html.match(/([a-zA-Z0-9._%+-]+@(yandex|ya)\.[a-zA-Z]{2,})/i) ||
      html.match(/class="[^"]*user[^"]*"[^>]*>([^<]+@[^<]+)</i);
    if (emailMatch) {
      email = emailMatch[1].trim();
    }
    if (!email) {
      const ownerMatch =
        html.match(/Адрес\s+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\s+указан/i) ||
        html.match(/почта\s+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\s+указана/i);
      if (ownerMatch) email = ownerMatch[1].trim();
    }

    let uid = '';
    const uidMatch =
      html.match(/name="uid"\s+value="(\d+)"/i) ||
      html.match(/uid=(\d+)/i) ||
      html.match(/"uid"\s*:\s*"?(\d+)"?/i) ||
      html.match(/"user_uid"\s*:\s*"?(\d+)"?/i);
    if (uidMatch) {
      uid = uidMatch[1];
    }

    const hasMailUi = /b-folders|b-messages|\/lite\/(?:inbox|compose|unread)|b-toolbar/i.test(html);
    const looksLikeCaptcha = /smartcaptcha|checkboxcaptcha|captcha-page/i.test(html) && !hasMailUi;
    if (looksLikeCaptcha || (!hasMailUi && !uid && !email)) {
      return null;
    }

    const unreadMessages = [];
    const seenIds = new Set();

    const chunks = html.split(/(?=<div[^>]*class="[^"]*\bb-messages__message(?:\s|_unread|_selected|"))/gi);

    if (chunks && chunks.length > 1) {
      for (let i = 1; i < chunks.length; i++) {
        const chunk = chunks[i];

        const isSentMessage =
          /title="Отправлено/i.test(chunk) ||
          /aria-label="\s*Отправлено/i.test(chunk) ||
          chunk.includes('/lite/sent') ||
          chunk.includes('/sent/') ||
          chunk.includes('folder=sent');
        if (isSentMessage) continue;

        const idMatch =
          chunk.match(/value="(\d+)"/i) ||
          chunk.match(/\/lite\/message\/(\d+)/i) ||
          chunk.match(/name="ids"[^>]*value="(\d+)"/i);
        const msgId = idMatch ? idMatch[1] : null;
        if (!msgId || seenIds.has(msgId)) continue;

        const isUnread =
          chunk.includes('b-messages__message_unread') ||
          chunk.includes('b-mail-icon_new') ||
          chunk.includes('b-messages__date_unread');
        if (!isUnread) continue;

        let fromName = '';
        const ariaFrom = chunk.match(/aria-label="Отправитель:\s*([^"]+)"/i);
        if (ariaFrom) {
          fromName = this.cleanHtml(ariaFrom[1]);
        } else {
          const fromTextMatch =
            chunk.match(/class="b-messages__from__text"[^>]*>([\s\S]*?)<\/span>/i) ||
            chunk.match(/class="b-messages__from"[^>]*>([\s\S]*?)<\/a>/i);
          if (fromTextMatch) {
            fromName = this.cleanHtml(fromTextMatch[1]);
          }
        }

        let subject = '';
        const subjectMatch = chunk.match(/class="b-messages__subject"[^>]*>([\s\S]*?)<\/span>/i);
        if (subjectMatch) {
          subject = this.cleanHtml(subjectMatch[1]);
        } else {
          const ariaSubject = chunk.match(/class="b-messages__message__link"[^>]*aria-label="([^"]+)"/i);
          if (ariaSubject) {
            const parts = ariaSubject[1].split(/\.\s+/);
            subject = this.cleanHtml(parts[0]);
          }
        }

        let snippet = '';
        const snippetMatch = chunk.match(/class="b-messages__firstline"[^>]*>([\s\S]*?)<\/span>/i);
        if (snippetMatch) {
          snippet = this.cleanHtml(snippetMatch[1]);
        }

        let dateTimestamp = Math.floor(Date.now() / 1000);
        const dateTitleMatch = chunk.match(/class="b-messages__date"[^>]*title="([^"]+)"/i);
        const dateTextMatch = chunk.match(/class="b-messages__date"[^>]*>([\s\S]*?)<\/span>/i);
        const dateTitle = dateTitleMatch ? dateTitleMatch[1] : '';
        const dateText = dateTextMatch ? this.cleanHtml(dateTextMatch[1]) : '';
        if (dateTitle || dateText) {
          dateTimestamp = this.parseDate(dateTitle, dateText);
        }

        if (!fromName) fromName = 'Неизвестный отправитель';
        if (!subject) subject = 'Без темы';

        seenIds.add(msgId);
        unreadMessages.push({
          id: msgId,
          subject,
          snippet,
          date: dateTimestamp,
          correspondents: {
            from: [{ name: fromName, email: '' }]
          }
        });
      }
    }

    const count = this.parseTotalUnread(html, unreadMessages.length);

    return { status: true, email, uid, count, messages: unreadMessages };
  }

  parseTotalUnread(html, fallback) {
    const sanitized = html.replace(
      /<span[^>]*class="[^"]*b-messages__(?:subject|firstline|from__text)[^"]*"[^>]*>[\s\S]*?<\/span>/gi,
      ''
    );

    const patterns = [
      /\d+\s*[–—-]\s*\d+\s*(?:<[^>]+>\s*)*из\s+([\d\u00a0\s]+)\s*</i,
      /class="[^"]*(?:messages__count|pager__count|b-counter)[^"]*"[^>]*>\s*(\d+)/i,
      /title="[^"]*?[Нн]епрочитан[^"]*?(\d+)/i,
      /data-count="(\d+)"/i
    ];
    for (const re of patterns) {
      const m = sanitized.match(re);
      if (!m) continue;
      const n = parseInt(m[1].replace(/[\s\u00a0]/g, ''), 10);
      if (!isNaN(n) && n >= fallback) return n;
    }
    return fallback;
  }

  parseDate(titleStr, textStr) {
    try {
      const now = new Date();
      let day = now.getDate();
      let month = now.getMonth();
      let year = now.getFullYear();
      let hours = 12;
      let minutes = 0;

      const strToParse = (titleStr || textStr)
        .toLowerCase()
        .replace(/получено/g, '')
        .replace(/отправлено/g, '')
        .trim();

      const timeMatch = strToParse.match(/(\d{1,2}):(\d{2})/);
      if (timeMatch) {
        hours = parseInt(timeMatch[1], 10);
        minutes = parseInt(timeMatch[2], 10);
      }

      const monthMap = {
        'янв': 0, 'января': 0,
        'фев': 1, 'февраля': 1,
        'мар': 2, 'марта': 2,
        'апр': 3, 'апреля': 3,
        'май': 4, 'мая': 4,
        'июн': 5, 'июня': 5,
        'июл': 6, 'июля': 6,
        'авг': 7, 'августа': 7,
        'сен': 8, 'сентября': 8,
        'окт': 9, 'октября': 9,
        'ноя': 10, 'ноября': 10,
        'дек': 11, 'декабря': 11
      };

      if (strToParse.includes('сегодня')) {
      } else if (strToParse.includes('вчера')) {
        const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        day = yesterday.getDate();
        month = yesterday.getMonth();
        year = yesterday.getFullYear();
      } else {
        const dayMatch = strToParse.match(/(\d{1,2})\s+([а-яa-z]+)/i);
        if (dayMatch) {
          day = parseInt(dayMatch[1], 10);
          const monthName = dayMatch[2].toLowerCase();
          for (const key in monthMap) {
            if (monthName.startsWith(key)) {
              month = monthMap[key];
              break;
            }
          }
        }
        const yearMatch = strToParse.match(/\b(20\d{2})\b/);
        if (yearMatch) {
          year = parseInt(yearMatch[1], 10);
        } else if (month > now.getMonth() || (month === now.getMonth() && day > now.getDate())) {
          year = now.getFullYear() - 1;
        }
      }

      const parsedDate = new Date(year, month, day, hours, minutes, 0);
      return Math.floor(parsedDate.getTime() / 1000);
    } catch (e) {
      return Math.floor(Date.now() / 1000);
    }
  }

  async fetchFromMain() {
    try {
      const response = await fetchWithTimeout(this.mailUrl, {
        method: 'GET',
        credentials: 'include',
        redirect: 'follow'
      });

      if (!response.ok || this.isAuthRedirect(response.url)) return null;

      const htmlText = await response.text();
      return this.parseMainPage(htmlText);
    } catch (e) {
      return null;
    }
  }

  parseMainPage(html) {
    let email = '';
    let uid = '';
    let count = 0;
    const messages = [];

    const uidMatch = html.match(/"uid"\s*:\s*"?(\d+)"?/i) || html.match(/"user_uid"\s*:\s*"?(\d+)"?/i);
    if (uidMatch) uid = uidMatch[1];

    const scriptMatches = html.match(/<script[^>]*>([\s\S]*?)<\/script>/gi);
    if (scriptMatches) {
      for (const script of scriptMatches) {
        if (script.includes('react-state') || script.includes('__INITIAL_STATE__') || script.includes('folders')) {
          try {
            const jsonStart = script.indexOf('{');
            const jsonEnd = script.lastIndexOf('}');
            if (jsonStart !== -1 && jsonEnd !== -1) {
              const jsonStr = script.substring(jsonStart, jsonEnd + 1);
              const data = JSON.parse(jsonStr);

              if (data.user?.email) email = data.user.email;
              if (data.default_email) email = data.default_email;

              if (data.messages && Array.isArray(data.messages)) {
                data.messages.forEach((msg) => {
                  const id = msg.mid || msg.id;
                  if (!id) return;
                  if ((msg.unread || msg.is_unread) && msg.folder !== 'sent' && msg.fid !== '2') {
                    const ts = msg.date
                      ? (msg.date > 1e12 ? Math.floor(msg.date / 1000) : msg.date)
                      : Math.floor(Date.now() / 1000);
                    messages.push({
                      id: String(id),
                      subject: decodeEntities(msg.subject || '') || 'Без темы',
                      snippet: decodeEntities(msg.firstline || msg.snippet || ''),
                      date: ts,
                      correspondents: {
                        from: [{
                          name: decodeEntities(msg.from?.name || msg.from?.email || '') || 'Неизвестный',
                          email: msg.from?.email || ''
                        }]
                      }
                    });
                  }
                });
              }
              count = messages.length;
            }
          } catch (e) {}
        }
      }
    }

    if (!email) {
      const emailMatch = html.match(/([a-zA-Z0-9._%+-]+@(yandex|ya)\.[a-zA-Z]{2,})/i);
      if (emailMatch) email = emailMatch[1];
    }

    const looksAuthorized = uid !== '' || email !== '';

    return { status: looksAuthorized, email, uid, count, messages };
  }

  cleanHtml(str) {
    if (!str) return '';
    return decodeEntities(
      str
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
  }
}