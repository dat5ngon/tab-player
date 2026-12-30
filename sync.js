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

  // updatedAt of each entry when this browser last matched the backup, to tell which side changed
  const SYNC_KEY = 'tabPlayerSynced';
  function readSynced() {
    try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch (e) { return {}; }
  }
  const writeSynced = (map) => localStorage.setItem(SYNC_KEY, JSON.stringify(map));
  const stamp = (e) => e.updatedAt || e.addedAt || 0;

  // both sides changed since the last sync
  function conflicts(local, remote, base) {
    return base !== undefined && stamp(local) !== base && (remote.updatedAt || 0) !== base && stamp(local) !== (remote.updatedAt || 0);
  }

  // Adds the backup's version as its own library entry; null when its file is gone from Drive
  async function keepCopy(r) {
    const res = await request('loadFile', { app: APP, filename: r.file }, null, 120000);
    if (!res.bytes) return null;
    const [base, ext] = splitExt(r.name);
    return window.TabLibrary.put({
      name: base + ' (other device)' + ext, bytes: res.bytes, edited: true, title: r.title, artist: r.artist,
    });
  }

  // onProgress(done, total)
  async function backup(onProgress) {
    await ensureSignedIn();
    const remote = await loadIndex();
    const remoteFiles = new Map((await request('listFiles', { app: APP })).files.map((f) => [f.name, f]));
    const local = await window.TabLibrary.list();
    const byId = new Map(remote.map((r) => [r.id, r]));
    const takenBy = new Map(remote.map((r) => [r.file, r.id]));
    const synced = readSynced();
    const todo = [];
    let conflicted = 0;
    for (const l of local) {
      const r = byId.get(l.id);
      if (r && remoteFiles.has(r.file) && conflicts(l, r, synced[l.id])) {
        const copy = await keepCopy(r);
        if (copy) {
          const name = driveName(copy, takenBy);
          takenBy.set(name, copy.id);
          todo.push({ l: copy, file: name }, { l, file: r.file });
          conflicted++;
          continue;
        }
      }
      if (r && stamp(l) === (r.updatedAt || 0)) synced[l.id] = stamp(l);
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
      synced[l.id] = stamp(l);
      if (onProgress) onProgress(++done, todo.length);
    }
    // entries removed from this browser stay in the backup
    await request('save', { app: APP, filename: INDEX, data: { version: 1, savedAt: new Date().toISOString(), files: [...byId.values()] } });
    writeSynced(synced); // only once the index is saved
    return { uploaded: done, total: byId.size, conflicted };
  }

  async function restore(onProgress) {
    await ensureSignedIn();
    const remote = await loadIndex();
    if (!remote.length) return { added: 0, updated: 0, conflicted: 0, missing: 0, total: 0, empty: true };
    const local = await window.TabLibrary.list();
    const synced = readSynced();
    const todo = [];
    for (const r of remote) {
      const same = local.find((l) => l.id === r.id);
      if (same) {
        if (conflicts(same, r, synced[r.id])) todo.push({ r, kind: 'conflicted' });
        else if ((r.updatedAt || 0) > stamp(same)) todo.push({ r, kind: 'updated' });
        else if ((r.updatedAt || 0) === stamp(same)) synced[r.id] = stamp(same);
        continue;
      }
      // the same original file opened separately on this device
      const twin = local.find((l) => !l.edited && !r.edited && l.name === r.name && l.size === r.size);
      if (!twin) todo.push({ r, kind: 'added' });
    }
    const result = { added: 0, updated: 0, conflicted: 0, missing: 0, total: remote.length };
    let done = 0;
    if (onProgress) onProgress(0, todo.length);
    for (const { r, kind } of todo) {
      if (kind === 'conflicted') {
        // this browser's version stays, dated now so the next backup uploads it over the one copied here
        if (await keepCopy(r)) {
          await window.TabLibrary.put(Object.assign(await window.TabLibrary.get(r.id), { updatedAt: Date.now() }));
          synced[r.id] = r.updatedAt || 0;
          result.conflicted++;
        } else result.missing++;
        if (onProgress) onProgress(++done, todo.length);
        continue;
      }
      const res = await request('loadFile', { app: APP, filename: r.file }, null, 120000);
      if (!res.bytes) { result.missing++; continue; }
      await window.TabLibrary.put({
        id: r.id, name: r.name, bytes: res.bytes, edited: !!r.edited, source: r.source || undefined,
        title: r.title, artist: r.artist, addedAt: r.addedAt, updatedAt: r.updatedAt,
      });
      synced[r.id] = r.updatedAt || 0;
      result[kind]++;
      if (onProgress) onProgress(++done, todo.length);
    }
    writeSynced(synced);
    return result;
  }

  window.TabSync = { backup, restore, SAFE_PLACE_URL };
})();
