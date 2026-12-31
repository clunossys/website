/* Shattered Source (clunossys.hu/s-source): keeps the game's page, its two music files and its fonts in the browser, so that the game starts
   without the network. It answers only for the game's own page; the rest of the site never passes through it.
   The kept page is given at once and checked against the site in the background; when the site has a newer one, it is kept for the next
   opening and the open page is told. The music is treated the same way. Fonts, which never change under one address, are kept as they come. */
const C = 's-source-1', PAGE = new URL('s-source', self.location).href, PATHS = ['/s-source', '/s-source.html'], MUSIC = ['/zene-1.mp3', '/zene-2.mp3'];
const mark = r => r ? (r.headers.get('etag') || r.headers.get('last-modified') || r.headers.get('content-length') || '') : '';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => c.match(PAGE).then(hit => hit || c.add(PAGE))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('s-source-') && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// the kept copy now, the site's copy for next time
async function kept(e, key, tell) {
  const c = await caches.open(C), hit = await c.match(key, { ignoreVary: true });
  const fresh = fetch(key, { cache: 'no-cache' }).then(async n => {
    if (!n || !n.ok || n.redirected) return null;
    const changed = hit && mark(hit) !== mark(n);
    if (!hit || changed) await c.put(key, n.clone());
    if (changed && tell) for (const w of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) w.postMessage({ t: 's-source-new' });
    return n;
  }).catch(() => null);
  if (hit) { e.waitUntil(fresh); return hit; }
  return (await fresh) || fetch(e.request);
}

// a stylesheet or a font file from another host: the kept one, or fetched once and kept
async function take(c, u, type) {
  const x = new URL(u); if (x.protocol !== 'https:' || x.origin === self.location.origin) return null;
  const hit = await c.match(x.href, { ignoreVary: true }); if (hit) return hit;
  const n = await fetch(x.href, { mode: 'cors', credentials: 'omit' });
  if (!n.ok || !type.test(n.headers.get('content-type') || '')) return null;
  await c.put(x.href, n.clone()); return n;
}
const CSS = /^text\/css/, FONT = /^(font\/|application\/(font|x-font|octet-stream))/;
// is this letter in a face's range? ("U+0100-02BA, U+02BD" and the like)
const covers = (range, cp) => range.split(',').some(p => {
  const m = /U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(p); if (!m) return false;
  const lo = parseInt(m[1].replace(/\?/g, '0'), 16), hi = m[2] ? parseInt(m[2], 16) : parseInt(m[1].replace(/\?/g, 'F'), 16); return cp >= lo && cp <= hi;
});
// the page names its stylesheet; it is kept, and so are the font files in it that hold plain letters or the Hungarian long vowels,
// which are the ones this game writes with. They come from the browser's own store as a rule: the page has just loaded them.
async function sheet(c, u) {
  try {
    const r = await take(c, u, CSS); if (!r) return;
    const css = await r.text(), files = [];
    for (const face of css.split('@font-face').slice(1)) {
      const range = /unicode-range:([^;}]+)/i.exec(face), file = /url\(([^)]+)\)/i.exec(face);
      if (file && (!range || covers(range[1], 0x61) || covers(range[1], 0x151))) files.push(new URL(file[1].replace(/["']/g, ''), u).href);
    }
    await Promise.all(files.slice(0, 24).map(f => take(c, f, FONT).catch(() => null)));
  } catch { }
}
self.addEventListener('message', e => {
  const d = e.data; if (!d || d.t !== 's-source-keep' || !Array.isArray(d.u)) return;
  e.waitUntil(caches.open(C).then(c => Promise.all(d.u.slice(0, 3).map(u => sheet(c, u)))));
});
async function font(req) {
  const c = await caches.open(C);
  try { return (await take(c, req.url, req.destination === 'style' ? CSS : FONT)) || fetch(req); } catch { return fetch(req); }
}
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url), own = u.origin === self.location.origin;
  if (own && r.mode === 'navigate' && PATHS.includes(u.pathname)) e.respondWith(kept(e, PAGE, true));
  else if (own && MUSIC.includes(u.pathname)) e.respondWith(kept(e, u.origin + u.pathname, false));
  else if (!own && (r.destination === 'style' || r.destination === 'font')) e.respondWith(font(r));
});
