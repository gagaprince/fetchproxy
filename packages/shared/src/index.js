export const PROTO_VERSION = 1;

export const PATHS = {
  relay: '/capture/v1/relay',
  proxy: '/proxy',
  version: '/capture/version',
  health: '/capture/health',
  register: '/api/devices/register',
  heartbeat: '/api/devices/heartbeat',
};

// 把真实目标 URL 转成平台通配转发路径：/proxy/<host><path>?<query>
// 不依赖全局 URL（小程序老运行时不一定有），入参必须是绝对 http(s) 地址
export function buildRelayPath(targetUrl) {
  const matched = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\/([^/]+)([^?#]*)(\?[^#]*)?/.exec(String(targetUrl));
  if (!matched) return `${PATHS.proxy}/${encodeURIComponent(String(targetUrl))}`;
  const host = matched[1];
  const pathname = matched[2] || '/';
  const search = matched[3] || '';
  const safeTail = (pathname + search).replace(/[\u0080-\uFFFF ]+/g, (chunk) => encodeURIComponent(chunk));
  return `${PATHS.proxy}/${host}${safeTail}`;
}

export const HEADERS = {
  version: 'x-fp-version',
  deviceId: 'x-fp-device-id',
  deviceToken: 'x-fp-device-token',
  requestId: 'x-fp-request-id',
  envelope: 'x-fp-envelope',
  errorCode: 'x-fp-error-code',
  durationMs: 'x-fp-duration-ms',
  mocked: 'x-fp-mocked',
};

export const ERROR_CODES = {
  ENVELOPE_INVALID: 'ENVELOPE_INVALID',
  REGISTER_CODE_INVALID: 'REGISTER_CODE_INVALID',
  DEVICE_TOKEN_INVALID: 'DEVICE_TOKEN_INVALID',
  DEVICE_PENDING: 'DEVICE_PENDING',
  DEVICE_DISABLED: 'DEVICE_DISABLED',
  DEVICE_NOT_FOUND: 'DEVICE_NOT_FOUND',
  TARGET_BLOCKED: 'TARGET_BLOCKED',
  VERSION_UNSUPPORTED: 'VERSION_UNSUPPORTED',
  RATE_LIMITED: 'RATE_LIMITED',
  TARGET_UNREACHABLE: 'TARGET_UNREACHABLE',
  TARGET_TIMEOUT: 'TARGET_TIMEOUT',
  CAP_INTERNAL: 'CAP_INTERNAL',
};

export const ERROR_HTTP_STATUS = {
  ENVELOPE_INVALID: 400,
  REGISTER_CODE_INVALID: 400,
  DEVICE_TOKEN_INVALID: 401,
  DEVICE_PENDING: 403,
  DEVICE_DISABLED: 403,
  TARGET_BLOCKED: 403,
  DEVICE_NOT_FOUND: 404,
  VERSION_UNSUPPORTED: 426,
  RATE_LIMITED: 429,
  TARGET_UNREACHABLE: 502,
  TARGET_TIMEOUT: 504,
  CAP_INTERNAL: 500,
};

export function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function base64UrlEncode(input) {
  const json = typeof input === 'string' ? input : JSON.stringify(input);
  const bytes = utf8ToBytes(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i];
    const b2 = bytes[i + 1];
    const b3 = bytes[i + 2];
    binary += BASE64_ALPHABET[b1 >> 2];
    binary += BASE64_ALPHABET[((b1 & 0x03) << 4) | (b2 === undefined ? 0 : b2 >> 4)];
    binary += b2 === undefined ? '=' : BASE64_ALPHABET[((b2 & 0x0f) << 2) | (b3 === undefined ? 0 : b3 >> 6)];
    binary += b3 === undefined ? '=' : BASE64_ALPHABET[b3 & 0x3f];
  }
  return binary.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(input) {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = [];
  for (let i = 0; i < base64.length; i += 4) {
    const c1 = BASE64_LOOKUP[base64.charCodeAt(i)];
    const c2 = BASE64_LOOKUP[base64.charCodeAt(i + 1)];
    const c3Char = base64.charAt(i + 2);
    const c4Char = base64.charAt(i + 3);
    const c3 = c3Char === '=' || c3Char === '' ? -1 : BASE64_LOOKUP[base64.charCodeAt(i + 2)];
    const c4 = c4Char === '=' || c4Char === '' ? -1 : BASE64_LOOKUP[base64.charCodeAt(i + 3)];
    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 !== -1) bytes.push(((c2 & 0x0f) << 4) | (c3 >> 2));
    if (c4 !== -1) bytes.push(((c3 & 0x03) << 6) | c4);
  }
  return bytesToUtf8(bytes);
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = (() => {
  const table = new Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) table[BASE64_ALPHABET.charCodeAt(i)] = i;
  return table;
})();

function utf8ToBytes(value) {
  const bytes = [];
  for (let i = 0; i < value.length; i += 1) {
    let code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const low = value.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

function bytesToUtf8(bytes) {
  let output = '';
  let i = 0;
  while (i < bytes.length) {
    const first = bytes[i];
    if (first < 0x80) {
      output += String.fromCharCode(first);
      i += 1;
    } else if (first < 0xe0) {
      output += String.fromCharCode(((first & 0x1f) << 6) | (bytes[i + 1] & 0x3f));
      i += 2;
    } else if (first < 0xf0) {
      output += String.fromCharCode(
        ((first & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f),
      );
      i += 3;
    } else {
      const code =
        ((first & 0x07) << 18)
        | ((bytes[i + 1] & 0x3f) << 12)
        | ((bytes[i + 2] & 0x3f) << 6)
        | (bytes[i + 3] & 0x3f);
      const adjusted = code - 0x10000;
      output += String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
      i += 4;
    }
  }
  return output;
}

export function encodeEnvelope(envelope) {
  return base64UrlEncode({ v: PROTO_VERSION, ...envelope });
}

export function decodeEnvelope(input) {
  const parsed = JSON.parse(base64UrlDecode(input));
  if (!parsed || typeof parsed !== 'object' || !parsed.url || !parsed.method) {
    throw new Error('invalid envelope');
  }
  return parsed;
}

export function randomId(prefix) {
  return `${prefix}_${uuid().replace(/-/g, '').slice(0, 12)}`;
}

export function lowerHeaderMap(headers) {
  const out = {};
  if (!headers) return out;
  for (const [key, value] of Object.entries(headers)) {
    const keyLower = key.toLowerCase();
    if (value === undefined || value === null) continue;
    // 小程序业务代码可能传入数字型头（如 userId: 21236），Node 转发与 JSON 存储都要求字符串
    out[keyLower] = Array.isArray(value)
      ? value.map((item) => String(item))
      : String(value);
  }
  return out;
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-authenticate',
  'proxy-authorization',
  'content-length',
  'host',
]);

export function isHopByHop(headerName) {
  return HOP_BY_HOP.has(headerName.toLowerCase());
}

export function globMatch(pattern, value) {
  const regexSource = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '::DOUBLESTAR_SLASH::')
    .replace(/\*\*/g, '::DOUBLESTAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLESTAR_SLASH::/g, '(.*/)?')
    .replace(/::DOUBLESTAR::/g, '.*');
  return new RegExp(`^${regexSource}$`).test(value);
}

export function matchUrl(pattern, url) {
  if (!pattern) return true;
  if (pattern.includes('*')) return globMatch(pattern, url);
  return url.includes(pattern);
}

export function detectBodyType(contentType = '', hasBody) {
  if (!hasBody) return 'none';
  const ct = contentType.toLowerCase();
  if (ct.includes('application/json')) return 'json';
  if (ct.includes('multipart/form-data')) return 'multipart';
  if (ct.includes('application/x-www-form-urlencoded')) return 'form';
  if (ct.includes('text/') || ct.includes('xml') || ct.includes('javascript')) return 'text';
  return 'binary';
}
