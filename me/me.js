/* Private space: everything under /me/vault is AES-256-GCM encrypted. The key is derived from
 * the password in this browser (PBKDF2-SHA256), so the password never leaves the device.
 * Files are made with vault.py (kept in a private repo, not on this site). */
(() => {
  const V = '/me/vault/';
  const KEY_SLOT = 'me.vault.key';
  const $ = (id) => document.getElementById(id);
  const enc = new TextEncoder(), dec = new TextDecoder();
  let key = null, items = [], openUrl = null;

  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const store = (k, v) => { try { v === null ? k.removeItem(KEY_SLOT) : k.setItem(KEY_SLOT, v); } catch (e) {} };
  const recall = (k) => { try { return k.getItem(KEY_SLOT); } catch (e) { return null; } };

  async function fetchBin(id) {
    const r = await fetch(V + id + '.bin', { cache: 'no-cache' });
    if (!r.ok) throw new Error('missing ' + id);
    return new Uint8Array(await r.arrayBuffer());
  }
  async function decrypt(id, k = key) {
    const blob = await fetchBin(id);
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: blob.slice(0, 12), additionalData: enc.encode(id) }, k, blob.slice(12)));
  }
  async function derive(pw) {
    const v = await (await fetch(V + 'v.json', { cache: 'no-cache' })).json();
    const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(v.salt), iterations: v.iterations, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
  }
  async function importRaw(s) {
    return crypto.subtle.importKey('raw', b64(s), { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
  }

  async function enter(k, remember) {
    items = JSON.parse(dec.decode(await decrypt('m', k)));  // throws on a wrong key
    key = k;
    const raw = toB64(await crypto.subtle.exportKey('raw', k));
    store(sessionStorage, raw);
    if (remember) store(localStorage, raw);
    render();
    $('lock').hidden = true; $('home').hidden = false;
    const want = location.hash.slice(1);
    if (want && items.some((i) => i.id === want)) open(want, false);
  }

  function render() {
    const ul = $('items'); ul.textContent = '';
    $('empty').hidden = items.length > 0;
    for (const it of [...items].reverse()) {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<span class="t"></span><span class="s"></span>';
      b.querySelector('.t').textContent = it.title;
      b.querySelector('.s').textContent = [it.note, it.added, (it.size / 1e6).toFixed(1) + ' MB'].filter(Boolean).join(' · ');
      b.onclick = () => open(it.id, true);
      li.appendChild(b); ul.appendChild(li);
    }
  }

  async function open(id, push) {
    const it = items.find((i) => i.id === id); if (!it) return;
    $('vtitle').textContent = 'Opening…'; $('vbody').textContent = '';
    $('home').hidden = true; $('viewer').hidden = false;
    if (push) history.pushState({ id }, '', '#' + id);
    try {
      const data = await decrypt(id);
      if (openUrl) URL.revokeObjectURL(openUrl);
      openUrl = URL.createObjectURL(new Blob([data], { type: it.type }));
      $('vtitle').textContent = it.title;
      $('dl').href = openUrl; $('dl').download = it.name || it.title;
      const body = $('vbody');
      if (it.type === 'text/html') {
        const f = document.createElement('iframe');
        // own origin withheld: a tool can run its scripts but cannot read this page or the stored key
        f.setAttribute('sandbox', 'allow-scripts allow-forms allow-popups allow-downloads allow-modals');
        f.setAttribute('allow', 'fullscreen; autoplay');
        f.src = openUrl; body.appendChild(f);
      } else if (it.type.startsWith('image/')) {
        const img = new Image(); img.src = openUrl; img.alt = it.title; body.appendChild(img);
      } else if (it.type.startsWith('video/') || it.type.startsWith('audio/')) {
        const m = document.createElement(it.type.startsWith('video/') ? 'video' : 'audio');
        m.src = openUrl; m.controls = true; m.playsInline = true; body.appendChild(m);
      } else if (it.type === 'text/plain') {
        const pre = document.createElement('pre'); pre.textContent = dec.decode(data); body.appendChild(pre);
      } else {
        const p = document.createElement('p'); p.className = 'panel';
        p.textContent = 'Use Save to download this file.'; body.appendChild(p);
      }
    } catch (e) {
      $('vtitle').textContent = 'Could not open: ' + e.message;
    }
  }

  function closeViewer() {
    $('viewer').hidden = true; $('home').hidden = false; $('vbody').textContent = '';
    if (openUrl) { URL.revokeObjectURL(openUrl); openUrl = null; }
  }

  function lock() {
    store(sessionStorage, null); store(localStorage, null);
    key = null; items = []; closeViewer();
    $('home').hidden = true; $('lock').hidden = false; $('pw').value = '';
    history.replaceState(null, '', location.pathname);
  }

  document.addEventListener('DOMContentLoaded', async () => {
    if (!window.crypto || !crypto.subtle) {
      $('msg').textContent = 'This browser cannot decrypt (needs HTTPS and WebCrypto).'; $('msg').className = 'msg err';
      return;
    }
    $('unlock').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msg = $('msg'); msg.className = 'msg'; msg.textContent = 'Unlocking…'; $('go').disabled = true;
      try {
        await enter(await derive($('pw').value), $('remember').checked);
        msg.textContent = '';
      } catch (e) {
        msg.className = 'msg err'; msg.textContent = 'Wrong password.';
      } finally { $('go').disabled = false; }
    });
    $('lockBtn').onclick = lock;
    $('back').onclick = () => (history.state && history.state.id ? history.back() : closeViewer());
    window.addEventListener('popstate', () => {
      const id = location.hash.slice(1);
      if (key && id) open(id, false); else closeViewer();
    });
    const saved = recall(sessionStorage) || recall(localStorage);
    if (saved) {
      try { await enter(await importRaw(saved), false); return; } catch (e) { store(sessionStorage, null); store(localStorage, null); }
    }
  });
})();
