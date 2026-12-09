import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

export const DEFAULT_CONFIG = {
  port: 8200,
  host: '0.0.0.0',
  dataDir: '.fetch-tools',
  session: {
    maxSessions: 5000,
    maxBodySize: 1024 * 1024,
  },
  registration: {
    manualRegister: true,
  },
  defaults: {
    targetAllowlist: [],
    targetBlocklist: [],
    rateLimitPerMinute: 600,
    timeoutMs: 30000,
  },
  maskRules: {
    fields: ['password', 'passwd', 'token', 'authorization', 'secret', 'idCard', 'bankCard'],
    regexes: [],
  },
};

export async function loadConfig(configPath) {
  const base = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  if (!configPath) return base;
  const absolute = path.resolve(configPath);
  if (!fs.existsSync(absolute)) {
    throw new Error(`config file not found: ${absolute}`);
  }
  const mod = absolute.endsWith('.json')
    ? JSON.parse(fs.readFileSync(absolute, 'utf8'))
    : (await import(`file://${absolute}`)).default;
  const userConfig = mod?.default ?? mod;
  return deepMerge(base, userConfig);
}

function deepMerge(base, override) {
  if (!override || typeof override !== 'object') return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = deepMerge(base[key] ?? {}, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function localIpAddresses() {
  const result = [];
  const interfaces = os.networkInterfaces();
  for (const addresses of Object.values(interfaces)) {
    for (const item of addresses ?? []) {
      if (item.family === 'IPv4' && !item.internal) result.push(item.address);
    }
  }
  return result;
}
