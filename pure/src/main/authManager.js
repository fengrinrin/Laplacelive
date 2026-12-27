'use strict';

const { probeAccount } = require('./authProbe');
const PLATFORM = 'bilibili';

// Only Bilibili signs in here. A cookie change triggers a server check;
// it is never proof of login, and its value never goes to the renderer.
function cookiePlatform({domain, name}) {
  if (name === 'SESSDATA' && /(^|\.)bilibili\.com$/i.test(domain || '')) return PLATFORM;
}

function createAuthManager({session, createWindow, notify, probe = probeAccount}) {
  let state = 'unknown';
  let login = null;
  let ticket = 0;
  let timer;
  let busy = false;
  let checked = false;
  let disposed = false;
  let pendingLogin = false;
  let retries = 0;
  let changedWhileChecking = false;

  function publish(completed = false) {
    if (disposed) return;
    const snapshot = {platform: PLATFORM, state, busy, open: !!login, completed};
    login?.update(snapshot);
    notify(snapshot);
  }

  function schedule(ms) {
    clearTimeout(timer);
    // Invalidate stale results immediately, including during the debounce.
    ticket++;
    timer = setTimeout(check, ms);
  }

  async function check() {
    if (disposed) return;
    clearTimeout(timer);
    const current = ++ticket;
    busy = true;
    publish();
    let result;
    try { result = await probe(session, PLATFORM); } catch {}
    if (current !== ticket || disposed) return;
    busy = false;
    checked = true;
    state = ['signed-in','signed-out'].includes(result) ? result : 'unknown';
    const completed = pendingLogin && state === 'signed-in';
    if (completed) {
      pendingLogin = false;
      const child = login;
      login = null;
      child?.finish();
      session.cookies.flushStore().catch(() => {});
    } else if (login && retries > 0) {
      // Session writes can lag behind the redirect. Retry twice at most.
      schedule(retries-- === 2 ? 1500 : 4000);
    } else if (!login) {
      // A manual close gets one final check, never automatic success.
      pendingLogin = false;
    }
    publish(completed);
  }

  function onCookie(_event, cookie, cause, removed) {
    if (disposed || !cookiePlatform(cookie) || (!login && !checked)) return;
    if (cause === 'overwrite' && removed) return;
    if (!removed && busy) {
      if (login && !retries && !changedWhileChecking) {
        changedWhileChecking = true;
        retries = 1;
      }
      return;
    }
    if (!login && !pendingLogin && state === 'signed-in' && !removed) return;
    if (login && !removed) retries = 2;
    schedule(360);
  }
  session.cookies.on('changed', onCookie);

  function open(platform) {
    if (platform !== PLATFORM || disposed) return false;
    if (login) { login.focus(); return true; }
    if (state === 'signed-in' && !busy) { publish(); return false; }
    const child = createWindow(PLATFORM, {
      check: () => { if (login === child) check(); },
      arrived: () => {
        if (login !== child || disposed) return;
        retries = 2;
        schedule(220);
      },
      closed: () => {
        if (disposed || login !== child) return;
        login = null;
        retries = 0;
        schedule(120);
        busy = true;
        publish();
      }
    });
    login = child;
    pendingLogin = true;
    changedWhileChecking = false;
    retries = 0;
    publish();
    if (!checked && !busy) check();
    return true;
  }

  function dispose() {
    disposed = true;
    session.cookies.removeListener('changed', onCookie);
    clearTimeout(timer);
    login?.finish();
    login = null;
  }
  return { open, dispose, refresh: async () => { await check(); return true; } };
}
module.exports = {createAuthManager, cookiePlatform};
