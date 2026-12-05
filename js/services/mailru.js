import { fetchWithTimeout, decodeEntities, formatError } from '../utils.js';

const API_BASE = 'https://mailru-checker-api.e.mail.ru/api/v1';
const AUTH_ERRORS = [400, 401, 403];
const EXCLUDED_FOLDERS = new Set(['950', '500000', '500001', '500002']);

function normalizeMessage(m) {
  const fromList = Array.isArray(m.correspondents?.from)
    ? m.correspondents.from.map((c) => ({
        ...c,
        name: decodeEntities(c?.name || ''),
        email: c?.email || ''
      }))
    : [];

  return {
    id: m.id,
    folder: m.folder,
    subject: decodeEntities(m.subject || ''),
    snippet: decodeEntities(m.snippet || ''),
    date: m.date,
    flags: m.flags ? { attach: !!m.flags.attach } : undefined,
    correspondents: { from: fromList }
  };
}

export class MailRuService {
  constructor() {
    this.service = 'mailru';
    this.status = false;
    this.accounts = {};
    this.users = {};
    this.portalUrl = 'https://portal.mail.ru/NaviData?mac=1';
  }

  async cleanupStaleTokens(activeEmails) {
    try {
      const activeSet = new Set(activeEmails);
      const all = await chrome.storage.local.get(null);
      const staleKeys = Object.keys(all).filter(
        (key) => key.startsWith('token_') && !activeSet.has(key.slice(6))
      );
      if (staleKeys.length > 0) {
        await chrome.storage.local.remove(staleKeys);
      }
    } catch (e) {}
  }

  async fetchAccounts() {
    try {
      const response = await fetchWithTimeout(this.portalUrl, {
        method: 'GET',
        credentials: 'include'
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();

      if (data.status === 'ok' && Array.isArray(data.data?.list)) {
        const activeEmails = data.data.list;
        await this.cleanupStaleTokens(activeEmails);

        if (activeEmails.length === 0) {
          this.status = false;
          this.accounts = {};
          this.users = {};
          return false;
        }

        this.status = true;
        for (const email in this.accounts) {
          if (!activeEmails.includes(email)) delete this.accounts[email];
        }
        for (const email of activeEmails) {
          if (!this.accounts[email]) this.accounts[email] = new UserAccount(email);
        }
      } else {
        this.status = false;
        this.accounts = {};
        this.users = {};
      }
    } catch (e) {
      console.warn('[MailRuService] Ошибка получения аккаунтов:', formatError(e));
      if (Object.keys(this.accounts).length === 0) this.status = false;
    }
    return this.status;
  }

  async updateAllUsers() {
    await this.fetchAccounts();
    if (!this.status) {
      this.users = {};
      return { status: false, totalUnread: -1, users: {} };
    }

    const accountList = Object.values(this.accounts);
    await Promise.allSettled(
      accountList.map(async (account) => {
        try {
          await account.refresh();
        } catch (e) {
          console.warn(`[MailRuService] Ошибка обновления аккаунта ${account.email}:`, formatError(e));
          account.status = false;
        }
      })
    );

    let totalUnread = 0;
    let hasSuccess = false;
    this.users = {};

    for (const account of accountList) {
      this.users[account.email] = {
        email: account.email,
        service: 'mailru',
        status: account.status,
        count: account.count,
        messages: account.messages
      };
      if (account.status) {
        hasSuccess = true;
        totalUnread += account.count || 0;
      }
    }

    if (!hasSuccess && accountList.length > 0) {
      return { status: false, totalUnread: -1, users: this.users };
    }

    return { status: this.status, totalUnread, users: this.users };
  }
}

export class UserAccount {
  constructor(email) {
    this.email = email;
    this.service = 'mailru';
    this.status = false;
    this.token = null;
    this.folders = [];
    this.messages = [];
    this.count = 0;
  }

  async refresh() {
    const key = `token_${this.email}`;
    const stored = await chrome.storage.local.get(key);
    this.token = stored[key] || null;

    if (!this.token) {
      await this.getToken();
    }

    if (!this.token) {
      this.status = false;
      return;
    }

    const folders = await this.getFolders();

    if (!folders.ok && folders.authError) {
      await this.dropToken();
      await this.getToken();
      if (this.token) await this.getFolders();
    }
  }

  async dropToken() {
    this.token = null;
    await chrome.storage.local.remove(`token_${this.email}`);
  }

  async getToken() {
    const email = encodeURIComponent(this.email);
    const url = `${API_BASE}/tokens?email=${email}&x-email=${email}`;
    try {
      const res = await fetchWithTimeout(url, { method: 'GET', credentials: 'include' });
      if (!res.ok) {
        this.status = false;
        return;
      }
      const data = await res.json();
      if (data.status === 200 && data.body?.token) {
        this.token = data.body.token;
        this.status = true;
        await chrome.storage.local.set({ [`token_${this.email}`]: this.token });
      } else if (data.status === 403 && data.body === 'nosdc') {
        await this.getTokenSdc(url);
      } else {
        this.status = false;
      }
    } catch (e) {
      console.warn('[MailRuService] Ошибка получения токена:', formatError(e));
      this.status = false;
    }
  }

  async getTokenSdc(targetUrl) {
    const urlSdc = `https://auth.mail.ru/sdc?from=${encodeURIComponent(targetUrl)}`;
    try {
      const res = await fetchWithTimeout(urlSdc, { method: 'GET', credentials: 'include' });
      if (!res.ok) {
        this.status = false;
        return;
      }
      const data = await res.json();
      if (data.status === 200 && data.body?.token) {
        this.token = data.body.token;
        this.status = true;
        await chrome.storage.local.set({ [`token_${this.email}`]: this.token });
      } else {
        this.status = false;
      }
    } catch (e) {
      console.warn('[MailRuService] Ошибка получения токена (sdc):', formatError(e));
      this.status = false;
    }
  }

  async getFolders() {
    const email = encodeURIComponent(this.email);
    const token = encodeURIComponent(this.token);
    const url = `${API_BASE}/folders?email=${email}&x-email=${email}&token=${token}&limit=100&last_modified=0`;
    try {
      const res = await fetchWithTimeout(url, { method: 'GET', credentials: 'include' });
      if (!res.ok) {
        this.status = false;
        return { ok: false, authError: AUTH_ERRORS.includes(res.status) };
      }
      const data = await res.json();
      if (data.status === 200) {
        this.folders = data.body || [];
        this.status = true;
        await this.calculateUnread();
        return { ok: true, authError: false };
      }
      this.status = false;
      return { ok: false, authError: AUTH_ERRORS.includes(data.status) };
    } catch (e) {
      console.warn('[MailRuService] Ошибка получения папок:', formatError(e));
      this.status = false;
      return { ok: false, authError: false };
    }
  }

  async calculateUnread() {
    let unread = 0;
    for (const folder of this.folders) {
      if (!EXCLUDED_FOLDERS.has(String(folder.id))) {
        unread += folder.messages_unread || 0;
      }
    }
    this.count = unread;

    if (unread > 0) {
      await this.fetchUnreadMessages();
    } else {
      this.messages = [];
    }
  }

  async fetchUnreadMessages() {
    const email = encodeURIComponent(this.email);
    const token = encodeURIComponent(this.token);
    const url = `${API_BASE}/messages/status/unread?email=${email}&x-email=${email}&token=${token}&limit=50&last_modified=0`;
    try {
      const res = await fetchWithTimeout(url, { method: 'GET', credentials: 'include' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.status === 200) {
        this.messages = (data.body || [])
          .filter((m) => m.folder === undefined || !EXCLUDED_FOLDERS.has(String(m.folder)))
          .map(normalizeMessage);
      }
    } catch (e) {
      console.warn('[MailRuService] Ошибка загрузки писем:', formatError(e));
    }
  }
}