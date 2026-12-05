import { fetchWithTimeout, decodeEntities } from '../utils.js';

export class GoogleService {
  constructor() {
    this.service = 'google';
    this.status = false;
    this.users = {};
    this.maxAccounts = 5;
  }

  async updateAllUsers() {
    try {
      this.users = {};
      let totalUnread = 0;
      let anyAccount = false;

      for (let i = 0; i < this.maxAccounts; i++) {
        const data = await this.fetchAccount(i);
        if (!data) break;
        if (this.users[data.email]) break;
        anyAccount = true;
        totalUnread += data.count;
        this.users[data.email] = {
          email: data.email,
          service: 'google',
          status: true,
          count: data.count,
          messages: data.messages,
          accountIndex: i
        };
      }

      this.status = anyAccount;
      if (!anyAccount) return { status: false, totalUnread: -1, users: {} };
      return { status: true, totalUnread, users: this.users };
    } catch (e) {
      console.error('[GoogleService] Ошибка получения писем Gmail:', e);
      this.status = false;
      this.users = {};
      return { status: false, totalUnread: -1, users: {} };
    }
  }

  async fetchAccount(index) {
    try {
      const url = `https://mail.google.com/mail/u/${index}/feed/atom`;
      const response = await fetchWithTimeout(url, {
        method: 'GET',
        credentials: 'include',
        redirect: 'follow'
      });
      if (!response.ok || this.isAuthRedirect(response.url)) return null;
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('xml')) return null;
      const xml = await response.text();
      return this.parseAtom(xml, index);
    } catch (e) {
      return null;
    }
  }

  isAuthRedirect(url) {
    return /accounts\.google\.com|ServiceLogin|signin\/v2/i.test(url || '');
  }

  parseAtom(xml, index) {
    let email = '';
    const feedTitleMatch = xml.match(/<title[^>]*>([^<]*)<\/title>/i);
    if (feedTitleMatch) {
      const emailInTitle = feedTitleMatch[1].match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      if (emailInTitle) email = emailInTitle[0];
    }
    if (!email) {
      const headerPart = xml.split('<entry>')[0];
      const anyEmail = headerPart.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      if (anyEmail) email = anyEmail[0];
    }
    if (!email) email = `Google ${index + 1}`;

    let count = 0;
    const fullcountMatch = xml.match(/<fullcount>(\d+)<\/fullcount>/i);
    if (fullcountMatch) count = parseInt(fullcountMatch[1], 10) || 0;

    const messages = [];
    const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
    let entryMatch;
    while ((entryMatch = entryRegex.exec(xml)) !== null) {
      const entry = entryMatch[1];
      const title = this.extractTag(entry, 'title');
      const summary = this.extractTag(entry, 'summary');
      const issued = this.extractTag(entry, 'issued');

      const authorMatch = entry.match(/<author>([\s\S]*?)<\/author>/i);
      const authorBlock = authorMatch ? authorMatch[1] : '';
      const authorName = decodeEntities(this.extractTag(authorBlock, 'name'));
      const authorEmail = decodeEntities(this.extractTag(authorBlock, 'email'));

      const linkMatch = entry.match(/<link[^>]*href="([^"]+)"/i);
      const link = linkMatch ? decodeEntities(linkMatch[1]) : '';

      const parsedTs = issued ? Math.floor(new Date(issued).getTime() / 1000) : NaN;
      const date = Number.isFinite(parsedTs) ? parsedTs : Math.floor(Date.now() / 1000);

      const idMatch =
        link.match(/[?&]message_id=([A-Za-z0-9_-]+)/) ||
        link.match(/#.*?\/([A-Za-z0-9_-]+)\/?$/);
      const atomId = this.extractTag(entry, 'id');
      const id = idMatch ? idMatch[1] : (atomId ? atomId.split(':').pop() : link);

      messages.push({
        id,
        url: link,
        subject: decodeEntities(title) || 'Без темы',
        snippet: decodeEntities(summary),
        date,
        correspondents: {
          from: [{
            name: authorName || authorEmail || 'Неизвестный',
            email: authorEmail
          }]
        }
      });
    }

    return { email, count, messages };
  }

  extractTag(str, tag) {
    const m = str.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
    return m ? m[1] : '';
  }
}