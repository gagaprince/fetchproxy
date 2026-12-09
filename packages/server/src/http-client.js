import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { lowerHeaderMap } from '@fetch-tools/fetchproxy-shared';

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

function singleAttempt(urlString, options) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlString);
    } catch (error) {
      reject(error);
      return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      reject(new Error(`unsupported protocol: ${url.protocol}`));
      return;
    }
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(
      {
        method: options.method,
        hostname: url.hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        headers: options.headers,
      },
      (res) => {
        const encoding = (res.headers['content-encoding'] || '').toLowerCase();
        let bodyStream = res;
        if (encoding === 'gzip') bodyStream = res.pipe(zlib.createGunzip());
        else if (encoding === 'deflate') bodyStream = res.pipe(zlib.createInflate());
        else if (encoding === 'br') bodyStream = res.pipe(zlib.createBrotliDecompress());
        const chunks = [];
        bodyStream.on('data', (chunk) => chunks.push(chunk));
        bodyStream.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: lowerHeaderMap(res.headers),
            body: Buffer.concat(chunks),
            location: res.headers.location,
          });
        });
        bodyStream.on('error', reject);
      },
    );
    req.setTimeout(options.timeoutMs, () => {
      const error = new Error(`target timeout after ${options.timeoutMs}ms`);
      error.name = 'FetchToolsTimeout';
      req.destroy(error);
    });
    req.on('error', reject);
    if (options.body && options.body.length) req.write(options.body);
    req.end();
  });
}

// 与全局 fetch 行为对齐的最小子集：方法/头/缓冲体、自动跟随跳转、超时，Node >=14 可用
export async function httpRequest(urlString, options = {}) {
  const settings = {
    method: (options.method || 'GET').toUpperCase(),
    headers: options.headers || {},
    body: options.body,
    timeoutMs: options.timeoutMs ?? 30000,
  };
  let currentUrl = urlString;
  let redirectsLeft = options.maxRedirects ?? 5;
  for (;;) {
    const response = await singleAttempt(currentUrl, settings);
    if (!REDIRECT_STATUS.has(response.status) || !response.location || redirectsLeft === 0) {
      return response;
    }
    redirectsLeft -= 1;
    currentUrl = new URL(response.location, currentUrl).href;
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && settings.method !== 'HEAD')) {
      settings.method = 'GET';
      settings.body = undefined;
    }
  }
}
