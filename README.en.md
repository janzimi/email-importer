[Русский](README.md) | English

# UniboxJ

Unofficial Chromium/Opera browser extension that aggregates unread email counters and message previews for **Mail.ru**, **Yandex Mail**, and **Gmail** into a single toolbar badge.

> **Note:** The extension UI is currently in Russian.

## Screenshots

| Popup (Light Theme) | Popup (Dark Theme) |
| :---: | :---: |
| ![Popup light theme](docs/screenshots/popup-light.png) | ![Popup dark theme](docs/screenshots/popup-dark.png) |

![Options page](docs/screenshots/options.png)

## Features

- **Unified toolbar badge** showing total unread count across enabled providers.
- **Popup preview** of recent unread messages per account with quick compose, inbox links, and keyboard navigation (`↑`/`↓`, `Enter`, `R`, `Esc`).
- **Supported providers:**
  - **Mail.ru** — all signed-in accounts;
  - **Yandex Mail** — active browser account;
  - **Gmail** — up to 5 signed-in accounts (opt-in in settings).
- **Account ordering:** manual drag-and-drop, by unread count, or alphabetical.
- **Alerts & Do Not Disturb:** system notifications (click to open message), 3 built-in sound alerts with volume control, and a quick DND toggle.
- **Yandex Mail auto-subject:** automatically fills the subject line from attached filenames in the compose window.
- **Smart polling:** configurable interval (1–60 min), automatic pause while the system is locked, and instant refresh on unlock.
- **Themes:** light, dark, and system (auto).

## Installation

### Load unpacked (Developer mode)
1. Clone this repository or extract `uniboxj-2.0.0.zip` from Releases.
2. Open `chrome://extensions` (or `opera://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the folder containing `manifest.json`.

### Build `.zip` package (Windows)
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build_zip.ps1
```
The clean archive is created at `dist/uniboxj-2.0.0.zip`.

## Privacy

UniboxJ uses your existing logged-in browser sessions (cookies) — **no passwords, no OAuth, and no external servers**. All settings and temporary state stay strictly on your device.

See the [Privacy Policy](https://janzimi.github.io/uniboxj/privacy.html) for details.

> UniboxJ is an independent open-source project and is not affiliated with VK (Mail.ru), Yandex, or Google.

## License

[MIT](LICENSE)