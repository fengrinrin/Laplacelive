'use strict';

const BILI_NAV = 'https://api.bilibili.com/x/web-interface/nav';
const TIMEOUT_MS = 8000;

function biliStatus(text) {
  const { code, data } = JSON.parse(text);
  if (code === 0 && data?.isLogin === true) return 'signed-in';
  if (code === 0 && data?.isLogin === false) return 'signed-out';
  if (code === -101 && data?.isLogin !== true) return 'signed-out';
  return 'unknown';
}

async function readStatus(response) {
  if (!response.ok || !response.body) return 'unknown';
  let remaining = 128 * 1024;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return biliStatus(text + decoder.decode());
      remaining -= value.byteLength;
      if (remaining < 0) return 'unknown';
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

async function probeAccount(ses, platform) {
  if (platform !== 'bilibili') return 'unknown';
  const controller = new AbortController();
  let timer;
  try {
    const request = ses.fetch(BILI_NAV, {
      signal: controller.signal,
      credentials: 'include',
      redirect: 'error',
      cache: 'no-store',
      headers: { Accept: 'application/json', Referer: 'https://live.bilibili.com/' }
    });
    return await Promise.race([
      request.then(readStatus),
      new Promise(resolve => { timer = setTimeout(() => resolve('unknown'), TIMEOUT_MS); })
    ]);
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

module.exports = { probeAccount };
