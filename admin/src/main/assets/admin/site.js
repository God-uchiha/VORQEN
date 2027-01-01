'use strict';
// Reads any website for books. A book is taken only when the site itself marks it free to share
// (a Creative Commons or public domain licence), either in its catalog (OPDS) or on the page.
const FREE = /creativecommons\.org\/(licenses|publicdomain)\//i;
const PAGES = 150; // the most pages read from one site in one go

const licenceOf = href => /publicdomain/i.test(href) ? 'public-domain' : 'cc';
const absolute = (href, base) => { try { const u = new URL(href, base); u.hash = ''; return /^https?:$/.test(u.protocol) ? u.href.replace(/^http:/, 'https:') : ''; } catch { return ''; } };
const kind = (href, type = '') => /epub/i.test(type) || /\.epub(\?|$)/i.test(href) ? 'epub' : /application\/pdf/i.test(type) || /\.pdf(\?|$)/i.test(href) ? 'pdf' : '';
const webBook = (site, b) => ({ key: 'web-' + b.url, web: true, authors: [], subjects: [], language: '', year: '', cover: '', description: '', note: 'From ' + site, ...b });

// An OPDS catalog: the list format many book sites publish.
function readCatalog(doc, base, site) {
  const all = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  const text = (node, name) => all(node, name)[0]?.textContent.trim() || '';
  const marked = node => {
    const link = all(node, 'link').find(l => FREE.test(l.getAttribute('href') || ''))?.getAttribute('href');
    if (link) return licenceOf(link);
    const said = [...all(node, 'rights'), ...all(node, 'license')].map(x => x.textContent).join(' ');
    return FREE.test(said) ? licenceOf(said) : /public domain|\bCC0\b/i.test(said) ? 'public-domain' : /\bCC[ -]BY/i.test(said) ? 'cc' : '';
  };
  const feed = doc.documentElement, whole = marked({ getElementsByTagNameNS: (ns, name) => [...feed.children].filter(c => c.localName === name) });
  const out = { books: [], links: [], locked: 0 };
  for (const e of all(doc, 'entry')) {
    const links = all(e, 'link').map(l => ({ href: absolute(l.getAttribute('href'), base), type: l.getAttribute('type') || '', rel: l.getAttribute('rel') || '' })).filter(l => l.href);
    // Only open downloads: nothing that must be bought, borrowed or signed up for.
    const files = links.filter(l => /acquisition(\/open-access)?$/.test(l.rel) && kind(l.href, l.type));
    const file = files.find(l => kind(l.href, l.type) === 'epub') || files[0];
    if (!file) { out.links.push(...links.filter(l => /atom\+xml/.test(l.type)).map(l => l.href)); continue; }
    const rights = marked(e) || whole;
    if (!rights) { out.locked++; continue; }
    out.books.push(webBook(site, { url: file.href, ext: kind(file.href, file.type), rights, title: text(e, 'title'),
      authors: all(e, 'author').map(a => text(a, 'name')).filter(Boolean), language: text(e, 'language'), year: (text(e, 'issued') || '').slice(0, 4),
      subjects: all(e, 'category').map(c => c.getAttribute('label') || c.getAttribute('term') || ''),
      description: (text(e, 'summary') || text(e, 'content')).replace(/<[^>]*>/g, ''), cover: links.find(l => /image/.test(l.rel))?.href || '' }));
  }
  const next = [...feed.children].find(c => c.localName === 'link' && c.getAttribute('rel') === 'next');
  if (next) out.links.unshift(absolute(next.getAttribute('href'), base));
  return out;
}

// An ordinary web page: its book files, and the pages it leads to.
function readHTML(doc, base, site) {
  const out = { books: [], links: [], locked: 0 };
  const anchors = [...doc.querySelectorAll('a[href]')].map(a => ({ a, href: absolute(a.getAttribute('href'), base) })).filter(x => x.href);
  const licence = [...doc.querySelectorAll('[rel~=license][href], a[href*="creativecommons.org/"]')].map(x => x.getAttribute('href')).find(h => FREE.test(h));
  const meta = name => doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.content?.trim() || '';
  const heading = doc.querySelector('h1')?.textContent.trim() || meta('og:title') || doc.title.trim();
  const files = anchors.filter(x => kind(x.href, x.a.type));
  // The same book in two formats is one book.
  const names = new Map();
  for (const f of files) {
    const stem = decodeURIComponent(f.href.split('?')[0].split('/').pop()).replace(/\.(epub|pdf)$/i, '').replace(/(\.kepub|_advanced)$/i, '');
    if (!names.has(stem) || kind(f.href, f.a.type) === 'epub') names.set(stem, f);
  }
  if (!licence) out.locked += names.size;
  else for (const [stem, f] of names) {
    const label = f.a.textContent.trim();
    const title = names.size === 1 && heading ? heading : label.length > 3 && !/^(download|read|epub|pdf)\b/i.test(label) ? label : stem.replace(/[-_+]+/g, ' ').trim();
    out.books.push(webBook(site, { url: f.href, ext: kind(f.href, f.a.type), rights: licenceOf(licence), title: title.slice(0, 200),
      authors: [meta('author') || meta('book:author')].filter(x => x && !/^https?:/.test(x)), language: doc.documentElement.lang || '',
      cover: names.size === 1 ? absolute(meta('og:image'), base) : '' }));
  }
  const catalog = doc.querySelector('link[type*="opds"]')?.getAttribute('href');
  const host = new URL(base).host;
  const inside = anchors.map(x => x.href).filter(h => new URL(h).host === host && !kind(h) && !/\.(jpe?g|png|gif|svg|zip|mp3|mp4|css|js)(\?|$)|log-?in|sign-?(in|up)|register|cart|checkout|account/i.test(h));
  // Pages that sound like books are read first.
  inside.sort((a, b) => /book|ebook|novel|stor|comic|read|title|librar|download/i.test(b) - /book|ebook|novel|stor|comic|read|title|librar|download/i.test(a));
  out.links = [...(catalog ? [absolute(catalog, base)] : []), ...inside];
  return out;
}

// The paths a site asks programs to stay out of.
const banned = robots => {
  const out = [];
  let ours = false;
  for (const line of String(robots).split('\n')) {
    const [, key, value = ''] = /^\s*([\w-]+)\s*:\s*([^#\r]*)/.exec(line) || [];
    if (/^user-agent$/i.test(key)) ours = value.trim() === '*';
    else if (ours && /^disallow$/i.test(key) && value.trim()) out.push(value.trim().split('*')[0]);
  }
  return out;
};

// What has been read of each website, so a later search carries on instead of asking for the same pages again.
const visited = new Map();
const busySite = e => /error (429|503)/.exec(e.message);
const restUntil = host => { try { return +localStorage.getItem('vq-rest-' + host) || 0; } catch { return 0; } };
const rest = (host, seconds) => { try { localStorage.setItem('vq-rest-' + host, Date.now() + seconds * 1000); } catch { /* only forgotten after a restart */ } };

// Standard Ebooks lists 48 books on a page, and every download address follows from the book's own address,
// so its book pages never need to be opened. All its books are dedicated to the public domain (CC0).
const SE = 'https://standardebooks.org';
const unslug = s => s.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
const seBook = (path, title, authors, cover) => {
  const parts = path.split('/').slice(2);
  return webBook('standardebooks.org', { url: `${SE}${path}/downloads/${parts.join('_')}.epub`, ext: 'epub', rights: 'public-domain',
    title: title || unslug(parts[1]), authors: authors.length ? authors : [unslug(parts[0])], language: 'en', cover });
};
const sePath = href => { const u = new URL(href); return u.host === 'standardebooks.org' && /^\/ebooks\/[^/.]+(\/[^/.]+)+$/.test(u.pathname) && !/\/(downloads|text)(\/|$)/.test(u.pathname) ? u.pathname : ''; };
function readStandard(doc, base) {
  const found = new Map();
  const words = a => a.textContent.replace(/\s+/g, ' ').trim();
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = absolute(a.getAttribute('href'), base), path = href && sePath(href);
    if (!path) continue;
    const item = a.closest('li') || a.parentElement;
    const b = found.get(path) || { title: '', authors: [], cover: '' };
    b.title ||= words(a);
    const author = path.split('/').slice(0, 3).join('/');
    b.authors = [...item.querySelectorAll('a[href]')].filter(x => new URL(absolute(x.getAttribute('href'), base) || SE).pathname === author).map(words).filter(Boolean).slice(0, 1);
    b.cover ||= absolute(item.querySelector('img[src]')?.getAttribute('src') || '', base);
    if (!/\/images\//.test(b.cover)) b.cover = '';
    found.set(path, b);
  }
  return [...found].map(([path, b]) => seBook(path, b.title, b.authors, b.cover));
}
async function crawlStandard(first, want, tell) {
  const get = url => call(id => Admin.page(id, url)), host = 'standardebooks.org';
  const address = new URL(first);
  address.host = host;
  // A link to one book needs no reading at all.
  if (/^\/ebooks\/[^/]+(\/[^/]+)+$/.test(address.pathname)) return { books: [seBook(address.pathname.replace(/\/$/, ''), '', [], '')], locked: 0, read: 1, closed: false, wait: 0 };
  if (address.pathname === '/') address.pathname = '/ebooks';
  if (!visited.has(first)) visited.set(first, { page: 1, books: new Map(), end: false });
  const kept = visited.get(first), { books } = kept;
  const fresh = () => [...books.values()].filter(b => !inApp(b)).length;
  const result = () => ({ books: [...books.values()], locked: 0, read: kept.page - 1, closed: false, wait: Math.max(0, Math.ceil((restUntil(host) - Date.now()) / 60000)) });
  if (!kept.no && restUntil(host) <= Date.now()) try { kept.no = banned((await get(SE + '/robots.txt')).text); }
  catch { kept.no = []; }
  if ((kept.no || []).some(p => address.pathname.startsWith(p))) return { ...result(), closed: true };
  for (let read = 0; !kept.end && read < PAGES && fresh() < want && restUntil(host) <= Date.now(); read++) {
    address.searchParams.set('page', kept.page);
    address.searchParams.set('per-page', '48');
    if (read) await new Promise(r => setTimeout(r, 3000));
    let page;
    try { page = await get(address.href); } catch (e) {
      if (busySite(e)) { rest(host, +(/wait (\d+)/.exec(e.message)?.[1] || 600)); break; }
      if (/error 404/.test(e.message) && kept.page > 1) { kept.end = true; break; }
      if (!books.size) { visited.delete(first); throw e; }
      break;
    }
    const before = books.size;
    for (const b of readStandard(new DOMParser().parseFromString(page.text, 'text/html'), page.url || address.href)) books.set(b.url, b);
    if (books.size === before) kept.end = true;
    else kept.page++;
    tell?.(`Reading the book list: ${books.size} books seen, ${fresh()} new`);
  }
  return result();
}

async function crawlSite(start, want, tell) {
  const get = url => call(id => Admin.page(id, url));
  const first = absolute(start, start), site = new URL(first).host.replace(/^www\./, ''), host = new URL(first).host;
  if (site === 'standardebooks.org') return crawlStandard(first, want, tell);
  if (!visited.has(first)) visited.set(first, { queue: [first], done: new Set(), books: new Map(), locked: 0, read: 0, no: null });
  const kept = visited.get(first), { queue, done, books } = kept;
  // Only books that are not in the app yet count towards the number asked for.
  const fresh = () => [...books.values()].filter(b => !inApp(b)).length;
  const root = new URL(first).pathname.replace(/\/?$/, '/');
  const depth = u => { const p = new URL(u).pathname; return p.startsWith(root) ? Math.min(3, p.slice(root.length).split('/').filter(Boolean).length) : 0; };
  const result = () => ({ books: [...books.values()], locked: kept.locked, read: kept.read, closed: !kept.read && (kept.no || []).some(p => new URL(first).pathname.startsWith(p)), wait: Math.max(0, Math.ceil((restUntil(host) - Date.now()) / 60000)) });
  // A site that asked for a rest gets one; what was already found is shown.
  if (restUntil(host) > Date.now()) return result();
  const slow = e => rest(host, +(/wait (\d+)/.exec(e.message)?.[1] || 600));
  if (!kept.no) try { kept.no = banned((await get(new URL('/robots.txt', first).href)).text); }
  catch (e) { if (busySite(e)) { slow(e); return result(); } kept.no = []; }
  let read = 0;
  while (queue.length && read < PAGES && fresh() < want) {
    const url = queue.shift();
    const at = new URL(url);
    if (done.has(url) || kept.no.some(p => (at.pathname + at.search).startsWith(p))) continue;
    // Sites are read gently, one page at a time.
    if (kept.read) await new Promise(r => setTimeout(r, 1000));
    let page;
    try { page = await get(url); } catch (e) {
      if (busySite(e)) { queue.unshift(url); slow(e); break; }
      if (!kept.read) { visited.delete(first); throw e; }
      done.add(url); continue;
    }
    done.add(url); read++; kept.read++;
    const xml = /^\s*(<\?xml[^>]*>\s*)?(<\?[^>]*>\s*)*<feed[\s>]/.test(page.text);
    const doc = new DOMParser().parseFromString(page.text, xml ? 'application/xml' : 'text/html');
    const found = (xml ? readCatalog : readHTML)(doc, page.url || url, site);
    kept.locked += found.locked;
    // Study material stays out here too.
    for (const b of found.books) if (b.title && isReading({ title: b.title, subjects: [...b.subjects, 'fiction'] })) books.set(b.url, b);
    const links = found.links.filter(l => l && !done.has(l) && (xml || new URL(l).host === host));
    // A site's own book catalog is the quickest way through it.
    if (!xml && /opds/i.test(page.text) && links[0]) queue.unshift(links.shift());
    xml ? queue.unshift(...links) : queue.push(...links);
    // Pages deeper under the address given are usually the books themselves, so they go first.
    if (!xml && !/opds/i.test(page.text)) queue.sort((a, b) => depth(b) - depth(a));
    tell?.(`Reading the website: ${read} pages, ${fresh()} new books found`);
  }
  return result();
}
