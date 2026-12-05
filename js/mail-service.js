import { MailRuService } from './services/mailru.js';
import { YandexService } from './services/yandex.js';
import { GoogleService } from './services/google.js';

const DEFAULT_SERVICES = { mailru: true, yandex: true, google: false };

export class MailService {
  constructor() {
    this.mailruService = new MailRuService();
    this.yandexService = new YandexService();
    this.googleService = new GoogleService();
    this.users = {};
  }

  async updateAllUsers() {
    const settings = await chrome.storage.local.get({ services: DEFAULT_SERVICES });
    const activeServices = settings.services || DEFAULT_SERVICES;

    const tasks = [];
    if (activeServices.mailru !== false) {
      tasks.push({ name: 'mailru', service: this.mailruService });
    }
    if (activeServices.yandex !== false) {
      tasks.push({ name: 'yandex', service: this.yandexService });
    }
    if (activeServices.google) {
      tasks.push({ name: 'google', service: this.googleService });
    }

    const results = await Promise.all(
      tasks.map(async ({ name, service }) => {
        try {
          const res = await service.updateAllUsers();
          return { name, res };
        } catch (err) {
          console.error(`[MailService] Сбой сервиса ${name}:`, err);
          return { name, res: { status: false, totalUnread: -1, users: {} } };
        }
      })
    );

    this.users = {};
    let totalUnread = 0;
    let anyServiceActive = false;
    const failedServices = [];

    for (const { name, res } of results) {
      if (res && res.status) {
        anyServiceActive = true;
        totalUnread += Math.max(0, res.totalUnread || 0);
        for (const user of Object.values(res.users || {})) {
          if (!user || !user.email) continue;
          const key = `${name}:${user.email}`;
          this.users[key] = { ...user, service: name, key };
        }
      } else {
        failedServices.push(name);
      }
    }

    return {
      status: anyServiceActive,
      totalUnread: anyServiceActive ? totalUnread : -1,
      users: this.users,
      failedServices
    };
  }
}