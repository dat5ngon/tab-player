// Google Drive backup through Safe Place (hidden same-origin iframe + postMessage). window.TabSync
// Files go to SafePlace/tab-player/ as real tab files, with library.json as the index.
(function () {
  'use strict';

  const APP = 'tab-player';
  const INDEX = 'library.json';
  const SAFE_PLACE_URL = new URL('../safe-place/', location.href).href;
  let frame = null;
  let framePromise = null;
  let seq = 0;

  function loadFrame() {
    if (framePromise) return framePromise;
    framePromise = new Promise((resolve, reject) => {
      frame = document.createElement('iframe');
      frame.src = SAFE_PLACE_URL;
      frame.title = 'Safe Place';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
      const t = setTimeout(() => reject(new Error('Safe Place did not load.')), 20000);
      frame.onload = () => { clearTimeout(t); resolve(frame); };
      document.body.appendChild(frame);
    });
    framePromise.catch(() => { framePromise = null; if (frame) frame.remove(); frame = null; });
    return framePromise;
  }

  async function request(action, params, transfer, timeoutMs) {
    await loadFrame();
    return new Promise((resolve, reject) => {
      const id = 'tp-' + Date.now().toString(36) + '-' + (++seq);
      const timer = setTimeout(() => { window.removeEventListener('message', onMsg); reject(new Error('Safe Place is not responding.')); }, timeoutMs || 30000);
      function onMsg(e) {
        if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
        const m = e.data;
        if (!m || m.type !== 'safeplace-response' || m.id !== id) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        if (m.ok) resolve(m);
        else reject(new Error(m.error || 'Safe Place error'));
      }
      window.addEventListener('message', onMsg);
      frame.contentWindow.postMessage(Object.assign({ type: 'safeplace-request', id, action }, params || {}), location.origin, transfer || []);
    });
  }

  function isAuthError(e) {
    return /not authenticated/i.test(e && e.message ? e.message : '');
  }

  // Safe Place restores its sign-in when it starts; retry briefly in case the first ping is early.
  async function ensureSignedIn() {
    let last;
    for (let i = 0; i < 3; i++) {
      try { await request('ping', {}, null, 10000); return; } catch (e) {
        last = e;
        if (!isAuthError(e)) throw e;
        await new Promise((r) => setTimeout(r, 700));
      }
    }
    const err = new Error('Not signed in to Safe Place.');
    err.auth = true;
    err.cause = last;
    throw err;
  }

  async function loadIndex() {
    const r = await request('load', { app: APP, filename: INDEX });
    const files = r.data && Array.isArray(r.data.files) ? r.data.files : [];
    return files.filter((f) => f && typeof f.id === 'string' && typeof f.file === 'string');
  }

  function splitExt(name) {
    const m = name.match(/^(.*?)(\.[^.]*)?$/);
    return [m[1] || 'tab', m[2] || ''];
  }

  // A Drive file name for a local entry: its own name unless another entry already uses it
  function driveName(entry, takenBy) {
    const owner = takenBy.get(entry.name);
    if (!owner || owner === entry.id) return entry.name;
    const [base, ext] = splitExt(entry.name);
    return base + ' (' + entry.id.slice(-6) + ')' + ext;
  }

  // onProgress(done, total)
  async function backup(onProgress) {
    await ensureSignedIn();
    const remote = await loadIndex();
    const remoteFiles = new Map((await request('listFiles', { app: APP })).files.map((f) => [f.name, f]));
    const local = await window.TabLibrary.list();
    const byId = new Map(remote.map((r) => [r.id, r]));
    const takenBy = new Map(remote.map((r) => [r.file, r.id]));
    const todo = [];
    for (const l of local) {
      const r = byId.get(l.id);
      const changed = !r || (r.updatedAt || 0) < (l.updatedAt || l.addedAt || 0) || !remoteFiles.has(r.file);
      if (!changed) continue;
      const file = r ? r.file : driveName(l, takenBy);
      takenBy.set(file, l.id);
      todo.push({ l, file });
    }
    let done = 0;
    if (onProgress) onProgress(0, todo.length);
    for (const { l, file } of todo) {
      const rec = await window.TabLibrary.get(l.id);
      if (!rec) continue;
      const bytes = rec.bytes.slice(0);
      await request('saveFile', { app: APP, filename: file, bytes, mimeType: 'application/octet-stream' }, [bytes], 120000);
      byId.set(l.id, {
        id: l.id, name: l.name, file, size: l.size, edited: !!l.edited, source: l.source || '',
        title: l.title || '', artist: l.artist || '', addedAt: l.addedAt, updatedAt: l.updatedAt || l.addedAt,
      });
      if (onProgress) onProgress(++done, todo.length);
    }
    // entries removed from this browser stay in the backup
    await request('save', { app: APP, filename: INDEX, data: { version: 1, savedAt: new Date().toISOString(), files: [...byId.values()] } });
    return { uploaded: done, total: byId.size, upToDate: local.length - done };
  }

  async function restore(onProgress) {
    await ensureSignedIn();
    const remote = await loadIndex();
    if (!remote.length) return { added: 0, updated: 0, missing: 0, total: 0, empty: true };
    const local = await window.TabLibrary.list();
    const todo = [];
    for (const r of remote) {
      const same = local.find((l) => l.id === r.id);
      if (same) {
        if ((r.updatedAt || 0) > (same.updatedAt || same.addedAt || 0)) todo.push({ r, kind: 'updated' });
        continue;
      }
      // the same original file opened separately on this device
      const twin = local.find((l) => !l.edited && !r.edited && l.name === r.name && l.size === r.size);
      if (!twin) todo.push({ r, kind: 'added' });
    }
    const result = { added: 0, updated: 0, missing: 0, total: remote.length };
    let done = 0;
    if (onProgress) onProgress(0, todo.length);
    for (const { r, kind } of todo) {
      const res = await request('loadFile', { app: APP, filename: r.file }, null, 120000);
      if (!res.bytes) { result.missing++; continue; }
      await window.TabLibrary.put({
        id: r.id, name: r.name, bytes: res.bytes, edited: !!r.edited, source: r.source || undefined,
        title: r.title, artist: r.artist, addedAt: r.addedAt, updatedAt: r.updatedAt,
      });
      result[kind]++;
      if (onProgress) onProgress(++done, todo.length);
    }
    return result;
  }

  window.TabSync = { backup, restore, SAFE_PLACE_URL };
})();
