export const PROTO_VERSION = 1;

export const PATHS = {
  relay: '/capture/v1/relay',
  version: '/capture/version',
  health: '/capture/health',
  register: '/api/devices/register',
  heartbeat: '/api/devices/heartbeat',
};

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
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(input) {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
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
    out[keyLower] = value;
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
