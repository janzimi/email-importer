export const DEFAULT_FETCH_TIMEOUT_MS = 20000;

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  laquo: '«',
  raquo: '»',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™'
};

export function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS) {
  const signal = options.signal ?? AbortSignal.timeout(timeoutMs);
  return fetch(url, { ...options, signal });
}

export function formatError(err) {
  if (err && typeof err === 'object' && ('name' in err || 'message' in err)) {
    const name = err.name || 'Error';
    const msg = err.message ? `: ${err.message}` : '';
    return `${name}${msg}`;
  }
  return String(err);
}

export function shortTime(timestamp) {
  if (!timestamp) return '';
  const currentDate = new Date();
  const date = new Date(timestamp * 1000);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');

  if (
    currentDate.getDate() === date.getDate() &&
    currentDate.getMonth() === date.getMonth() &&
    currentDate.getFullYear() === date.getFullYear()
  ) {
    return `${hours}:${minutes}`;
  }
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}.${month}.${date.getFullYear()}`;
}

export function getFromName(mess) {
  if (!mess || !mess.correspondents || !mess.correspondents.from || !mess.correspondents.from[0]) {
    return 'Неизвестный отправитель';
  }
  const from = mess.correspondents.from[0];
  return from.name || from.email || 'Без имени';
}

export function decodeEntities(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (match, dec, hex, named) => {
    if (dec) {
      const code = parseInt(dec, 10);
      return code >= 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : match;
    }
    if (hex) {
      const code = parseInt(hex, 16);
      return code >= 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : match;
    }
    const replacement = NAMED_ENTITIES[named.toLowerCase()];
    return replacement !== undefined ? replacement : match;
  });
}

export function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}