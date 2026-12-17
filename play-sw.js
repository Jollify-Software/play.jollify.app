// The player page's service worker (PRODUCTION-PLAN G1): serves the .jollify being played
// at play/item/…, from the cache the page fills (src/play/play.ts). A real URL keeps
// relative links between items and into shared/ working, and takes Jetty's query
// strings (?print-pdf, ?console&window=1); the query string is ignored when matching.
// Layout (src/play/playPackage.ts): item/pkg/… is the whole archive, item/site/<id>/…
// each site's root. item/package.json is what the page lists, with each site's rules.
// Scope: item/ only; the page itself is never intercepted.
const CACHE = 'jollify-play';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    // Registered with scope item/ (src/play/play.ts): that folder's path, e.g. /play/item/.
    const scope = new URL(self.registration.scope).pathname;
    if (url.origin !== self.location.origin || !url.pathname.startsWith(scope)) return;
    event.respondWith(serve(url, scope, event.request.headers.get('Range')));
});

async function serve(url, scope, range) {
    const cache = await caches.open(CACHE);
    const pathname = canonical(url.pathname);
    const path = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
    let found = await cache.match(url.origin + path);
    // `about` when `about/index.html` exists: redirected to `about/`, as a static host does,
    // so the page's relative links (`../styles.css`) resolve from the folder.
    if (!found && !path.endsWith('/index.html') && await cache.match(url.origin + pathname + '/index.html')) {
        return Response.redirect(url.origin + url.pathname + '/' + url.search, 301);
    }
    if (!found) {
        // A site's own rules (PACKAGE.md `site`): clean URLs (`about` → `about.html`), then its not-found page.
        const site = /^site\/([a-z0-9-]+)\//.exec(pathname.slice(scope.length));
        const rules = site ? (await packageInfo(cache, url.origin + scope))?.sites?.[site[1]] : undefined;
        if (rules?.cleanUrls && !/\.[a-z0-9]+$/i.test(path)) found = await cache.match(url.origin + path + '.html');
        if (!found && rules?.notFound) {
            const page = await cache.match(url.origin + scope + 'site/' + site[1] + '/' + rules.notFound.split('/').map(encodeURIComponent).join('/'));
            if (page) return new Response(page.body, { status: 404, headers: page.headers });
        }
    }
    if (!found) {
        return new Response('This file is not in the package being played. Open the package again on the Jollify player page.', {
            status: 404,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
    }
    return range ? ranged(found, range) : found;
}

async function packageInfo(cache, base) {
    try {
        return await (await cache.match(base + 'package.json'))?.json();
    } catch {
        return undefined;
    }
}

// One spelling of a path, whichever way the page wrote it: each part decoded, then encoded as the
// page encodes it when it fills the cache (`encodeURIComponent` per part). A part that won't decode is kept as it is.
function canonical(pathname) {
    return pathname.split('/').map(part => {
        try { return encodeURIComponent(decodeURIComponent(part)); } catch { return part; }
    }).join('/');
}

// A `Range` request (video and audio seeking, PACKAGE.md "Serving" 4): `bytes=a-b`, `bytes=a-` or the last n bytes, `bytes=-n`.
async function ranged(response, range) {
    const bytes = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!bytes || (!bytes[1] && !bytes[2])) return response;
    const blob = await response.blob();
    const type = response.headers.get('Content-Type') ?? 'application/octet-stream';
    const start = bytes[1] ? Number(bytes[1]) : Math.max(0, blob.size - Number(bytes[2]));
    const end = bytes[1] && bytes[2] ? Math.min(Number(bytes[2]), blob.size - 1) : blob.size - 1;
    if (start > end || start >= blob.size) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${blob.size}` } });
    }
    return new Response(blob.slice(start, end + 1), {
        status: 206,
        headers: {
            'Content-Type': type,
            'Content-Range': `bytes ${start}-${end}/${blob.size}`,
            'Content-Length': String(end - start + 1),
            'Accept-Ranges': 'bytes',
        },
    });
}
