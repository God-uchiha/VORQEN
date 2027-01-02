'use strict';
// Catalog providers and the rules that decide when a direct download is offered.
const Catalog = (() => {
  const GUT = 'https://gutendex.com/books';
  const OL = 'https://openlibrary.org';
  const IA = 'https://archive.org';
  const GB = 'https://www.googleapis.com/books/v1/volumes';
  const LANGS = { en: 'eng', fr: 'fre', de: 'ger', es: 'spa', it: 'ita', pt: 'por', nl: 'dut', ru: 'rus', zh: 'chi', ja: 'jpn', hi: 'hin', ta: 'tam', bn: 'ben', ar: 'ara', la: 'lat' };
  const tidy = t => String(t || '').replace(/\s*:?\s*\$b\s*/g, ': ').trim();
  const https = u => u ? u.replace(/^http:/, 'https:') : u;
  const flip = name => { const p = name.split(', '); return p.length > 1 ? p.slice(1).join(' ') + ' ' + p[0] : name; };

  function fromGutendex(b) {
    const f = b.formats || {};
    const find = prefix => Object.entries(f).find(([k, u]) => k.startsWith(prefix) && !u.endsWith('.zip'))?.[1];
    const epub = find('application/epub+zip'), txt = find('text/plain');
    return {
      id: 'gut-' + b.id, source: 'gutenberg', title: tidy(b.title), authors: (b.authors || []).map(a => flip(a.name)),
      cover: https(find('image/jpeg')), language: (b.languages || [])[0], subjects: (b.subjects || []).slice(0, 8),
      description: (b.summaries || [])[0] || '', popularity: b.download_count,
      // Only copyright === false is public domain (in the USA). null or true: no download.
      file: b.copyright === false && (epub || txt) ? { url: https(epub || txt), ext: epub ? 'epub' : 'txt' } : null,
      files: b.copyright === false ? [[epub, 'epub'], [txt, 'txt']].filter(x => x[0]).map(x => ({ url: https(x[0]), ext: x[1] })) : [],
      access: b.copyright === false ? 'public-domain' : 'restricted'
    };
  }
  function fromOpenLibrary(d) {
    const key = String(d.key).replace('/works/', '');
    const cover = d.cover_i || d.cover_id;
    return {
      id: 'ol-' + key, source: 'openlibrary', work: key, title: d.title,
      authors: d.author_name || (d.authors || []).map(a => a.name).filter(Boolean),
      authorKey: (d.author_key || [])[0],
      cover: cover ? `https://covers.openlibrary.org/b/id/${cover}-M.jpg` : null,
      year: d.first_publish_year, language: (d.language || []).includes('eng') ? 'eng' : (d.language || []).length === 1 ? d.language[0] : undefined, subjects: (d.subject || []).slice(0, 8),
      rating: d.ratings_average, ratings: d.ratings_count, ia: d.ia || [],
      file: null,
      access: d.ebook_access === 'public' ? 'check' : d.ebook_access === 'borrowable' ? 'borrow' : 'catalog'
    };
  }
  function fromGoogle(v) {
    const i = v.volumeInfo || {}, s = v.saleInfo || {};
    return {
      id: 'gb-' + v.id, source: 'google', title: i.title || 'Untitled', authors: i.authors || [],
      cover: https(i.imageLinks?.thumbnail), year: parseInt(i.publishedDate) || undefined, language: i.language,
      subjects: i.categories || [], description: (i.description || '').replace(/<[^>]*>/g, ''),
      rating: i.averageRating, ratings: i.ratingsCount, file: null,
      // Google offers no download we may use inside the app; copies are searched for elsewhere.
      access: s.saleability === 'FOR_SALE' ? 'buy' : 'catalog'
    };
  }

  // Decides whether an Internet Archive item may be downloaded.
  function archiveFile(meta, openLibraryPublic) {
    const m = meta.metadata || {};
    const cols = [].concat(m.collection || []);
    if (meta.is_dark || String(m['access-restricted-item']) === 'true') return null;
    if (cols.some(c => ['inlibrary', 'printdisabled', 'lendinglibrary'].includes(c))) return null;
    const licensed = /creativecommons\.org\/(licenses|publicdomain)\//.test(m.licenseurl || '');
    const pd = m['possible-copyright-status'] === 'NOT_IN_COPYRIGHT';
    if (!licensed && !pd && !openLibraryPublic) return null;
    const files = (meta.files || []).filter(f => String(f.private) !== 'true' && !/encrypted|lcp/i.test(f.name + f.format));
    const f = files.find(f => /\.epub$/i.test(f.name)) || files.find(f => /\.pdf$/i.test(f.name));
    if (!f) return null;
    return {
      url: `${IA}/download/${encodeURIComponent(m.identifier)}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
      ext: f.name.split('.').pop().toLowerCase(), size: +f.size || 0, md5: f.md5 || '', license: m.licenseurl || 'Public domain'
    };
  }

  async function gutendex({ q, topic, lang, page = 1, sort, ids }, wait) {
    const p = new URLSearchParams({ page });
    if (q) p.set('search', q);
    if (topic) p.set('topic', topic);
    if (lang) p.set('languages', lang);
    if (sort) p.set('sort', sort);
    if (ids) p.set('ids', ids);
    const d = await getJSON(`${GUT}/?${p}`, wait);
    return { books: d.results.map(fromGutendex), more: !!d.next };
  }
  async function openLibrary({ q, title, author, subject, lang, from, to, page = 1, sort, free, isbn }, wait) {
    const parts = [];
    if (isbn) parts.push('isbn:' + isbn);
    if (q) parts.push(q);
    const quote = s => `"${s.replace(/["\\]/g, ' ')}"`;
    if (title) parts.push('title:' + quote(title));
    if (author) parts.push('author:' + quote(author));
    if (subject) parts.push('subject:' + quote(subject));
    if (lang && LANGS[lang]) parts.push('language:' + LANGS[lang]);
    if (from || to) parts.push(`first_publish_year:[${from || '*'} TO ${to || '*'}]`);
    if (free) parts.push('ebook_access:public');
    const p = new URLSearchParams({ q: parts.join(' ') || 'subject:fiction', page, limit: 20,
      fields: 'key,title,author_name,author_key,cover_i,first_publish_year,language,subject,ebook_access,ia,ratings_average,ratings_count' });
    if (sort) p.set('sort', sort);
    const d = await getJSON(`${OL}/search.json?${p}`, wait);
    return { books: d.docs.map(fromOpenLibrary), more: page * 20 < d.numFound };
  }
  async function google({ q, title, author, subject, lang, page = 1, isbn }, wait) {
    const terms = [isbn && 'isbn:' + isbn, q, title && 'intitle:' + title, author && 'inauthor:' + author, subject && 'subject:' + subject].filter(Boolean).join(' ');
    const p = new URLSearchParams({ q: terms || 'subject:fiction', startIndex: (page - 1) * 20, maxResults: 20 });
    if (lang) p.set('langRestrict', lang);
    const key = await Store.setting('googleKey', '');
    if (key) p.set('key', key);
    const d = await getJSON(`${GB}?${p}`, wait);
    return { books: (d.items || []).map(fromGoogle), more: page * 20 < d.totalItems };
  }
  async function openAccess(page = 1) {
    const p = new URLSearchParams({ q: 'mediatype:texts AND licenseurl:*creativecommons* AND format:EPUB AND NOT access-restricted-item:true', rows: 16, page, output: 'json', 'sort[]': 'downloads desc' });
    ['identifier', 'title', 'creator', 'licenseurl'].forEach(f => p.append('fl[]', f));
    const d = await getJSON(`${IA}/advancedsearch.php?${p}`);
    return d.response.docs.map(x => ({
      id: 'ia-' + x.identifier, source: 'archive', ia: [x.identifier], title: String([].concat(x.title)[0] || x.identifier),
      authors: [].concat(x.creator || []), cover: `${IA}/services/img/${encodeURIComponent(x.identifier)}`,
      subjects: [], file: null, access: 'check'
    }));
  }

  const isbnOf = q => { const s = String(q || '').replace(/[\s-]/g, ''); return /^(97[89]\d{10}|\d{9}[\dXx])$/.test(s) ? s : ''; };

  async function editions(work) {
    const d = await getJSON(`${OL}/works/${work}/editions.json?limit=12`);
    return (d.entries || []).map(x => ({
      title: x.title, publisher: (x.publishers || [])[0], date: x.publish_date, pages: x.number_of_pages,
      language: x.languages?.[0]?.key.split('/').pop(), isbn: (x.isbn_13 || x.isbn_10 || [])[0], format: x.physical_format
    }));
  }

  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const mainTitle = t => norm(String(t).split(/[:;(]| - /)[0]);
  const surname = a => norm(a).split(' ').pop() || '';
  function sameBook(a, b) {
    return mainTitle(a.title) === mainTitle(b.title) && (!a.authors?.[0] || b.authors.some(x => norm(x).split(' ').includes(surname(a.authors[0]))));
  }

  // Look through every downloadable source for a lawful copy of this book.
  async function findCopies(book) {
    const title = String(book.title).split(/[:;(]/)[0].trim(), who = book.authors?.[0] || '';
    const jobs = [
      gutendex({ q: `${title} ${surname(who)}`.trim() }).then(r => r.books.filter(x => x.file)),
      openLibrary({ title, author: who, free: true }).then(r => Promise.all(r.books.filter(x => sameBook(book, x)).slice(0, 3).map(details)))
    ];
    const done = await Promise.allSettled(jobs);
    const copies = done.flatMap(r => r.status === 'fulfilled' ? r.value : []).filter(x => x.file && x.id !== book.id && sameBook(book, x));
    return { copies: copies.slice(0, 6), failed: done.some(r => r.status === 'rejected') };
  }

  // Every book seen is indexed on the phone, so search still works offline.
  let indexing = Promise.resolve();
  function remember(books) {
    indexing = indexing.then(async () => {
      const old = (await Store.get('cache', 'local-index'))?.data || [];
      const map = new Map([...old, ...books].map(b => [b.id, b]));
      await Store.put('cache', { id: 'local-index', at: Date.now(), data: [...map.values()].slice(-2000) });
    }).catch(() => {});
    return indexing;
  }
  async function local(f) {
    const all = (await Store.get('cache', 'local-index'))?.data || [];
    const has = (hay, needle) => !needle || norm(hay).includes(norm(needle));
    return all.filter(b => has(`${b.title} ${b.authors.join(' ')} ${(b.subjects || []).join(' ')}`, f.q) && has(b.title, f.title)
      && has(b.authors.join(' '), f.author) && has((b.subjects || []).join(' '), f.subject) && (!f.free || b.file)).slice(0, 40);
  }
  async function sync() {
    const last = await Store.setting('syncedAt', 0);
    if (Date.now() - last < 864e5) return;
    const done = await Promise.allSettled([gutendex({}), gutendex({ page: 2 }), gutendex({ sort: 'descending' })]);
    const books = done.flatMap(r => r.status === 'fulfilled' ? r.value.books : []);
    if (books.length) { await remember(books); await Store.set('syncedAt', Date.now()); }
  }

  // Books the owner publishes with VORQEN Admin. Only files from that release are accepted.
  const SHELF = 'https://raw.githubusercontent.com/God-uchiha/VORQEN/main/shelf.json';
  // Book files sit in the releases shelf, shelf-2 …; pictures in the covers folder.
  const SHELF_FILES = /^https:\/\/github\.com\/God-uchiha\/VORQEN\/releases\/download\/shelf(-\d+)?\/[a-f0-9]{64}\.(epub|pdf|txt)$/;
  // A listed Project Gutenberg book is fetched from Gutenberg itself.
  const LINKED = /^https:\/\/(www\.gutenberg\.org\/(ebooks|cache\/epub)\/[\w./-]+|assets\.openstax\.org\/[\w./%()-]+|library\.oapen\.org\/bitstream\/[\w./%()+,;=@&'!$~-]+)$/i;
  // Standard Ebooks books are linked to their public source; the app builds the book and shows the cover itself.
  const SOURCE = /^https:\/\/codeload\.github\.com\/standardebooks\/[a-z0-9-]+(_[a-z0-9-]+)+\/zip\/HEAD$/;
  const SOURCE_ART = /^https:\/\/raw\.githubusercontent\.com\/standardebooks\/([a-z0-9_-]+)\/HEAD\/src\/epub\/images\/cover\.svg$/;
  const picture = v => SOURCE_ART.test(v) ? '/secover/' + SOURCE_ART.exec(v)[1] : LINKED.test(v) && /\.(jpg|png|svg)$/i.test(v) ? v : /^data:image\/|^https:\/\/raw\.githubusercontent\.com\/God-uchiha\/VORQEN\/main\/covers\/[a-f0-9]{64}-(cover|back|spine)-[a-f0-9]+\.jpg$|^https:\/\/covers\.openlibrary\.org\/b\/id\/\d+-M\.jpg$/.test(v) ? v : null;
  // GitHub's API shows a new book at once; the plain file address lags by some minutes but has no hourly limit.
  const SHELF_NOW = 'https://api.github.com/repos/God-uchiha/VORQEN/contents/shelf.json?ref=main';
  async function shelfData() {
    const cached = await Store.get('cache', SHELF_NOW);
    if (cached && Date.now() - cached.at < 3e4) return cached.data;
    const c = new AbortController(), timer = setTimeout(() => c.abort(), 15000);
    try {
      const r = await fetch(SHELF_NOW, { signal: c.signal, cache: 'no-cache', headers: { Accept: 'application/vnd.github.raw+json' } });
      if (r.ok) {
        const data = await r.json();
        await Store.put('cache', { id: SHELF_NOW, at: Date.now(), data });
        return data;
      }
    } catch { /* offline or limited: use the plain file or the last copy */ } finally { clearTimeout(timer); }
    try { return await getJSON(SHELF, { ttl: 6e4 }); }
    catch (e) { if (cached) return cached.data; throw e; }
  }
  async function shelf() {
    let data;
    try { data = await shelfData(); }
    catch (e) { if (/404/.test(e.message)) return []; throw e; }
    return (data.books || []).filter(b => b.title && (SHELF_FILES.test(b.url) || LINKED.test(b.url) || SOURCE.test(b.url)) && ['epub', 'pdf', 'txt'].includes(b.ext)).map(b => ({
      id: String(b.id), source: 'shelf', title: String(b.title), authors: b.authors || [], cover: picture(b.cover),
      language: b.language, year: b.year, added: b.added, isbn: b.isbn, publisher: b.publisher, back: picture(b.back), spine: picture(b.spine), subjects: b.categories || [], description: plain(b.description), access: 'shelf',
      file: { url: b.url, ext: b.ext, size: b.size, md5: /^[a-f0-9]{64}$/.test(b.sha256) ? b.sha256 : '', license: b.rights },
      files: [{ url: b.url, ext: b.ext, size: b.size, md5: /^[a-f0-9]{64}$/.test(b.sha256) ? b.sha256 : '', license: b.rights }, ...(b.files || []).filter(f => SHELF_FILES.test(f.url) && ['epub', 'pdf', 'txt'].includes(f.ext) && f.ext !== b.ext)
        .map(f => ({ url: f.url, ext: f.ext, size: f.size, md5: f.sha256, license: b.rights }))]
    }));
  }
  async function shelfSearch(f) {
    const has = (hay, needle) => !needle || String(hay).toLowerCase().includes(String(needle).toLowerCase());
    return (await shelf()).filter(b => has(`${b.title} ${b.authors.join(' ')} ${b.subjects.join(' ')}`, f.q) && has(b.title, f.title) && has(b.authors.join(' '), f.author)
      && has(b.subjects.join(' '), f.subject) && (!f.lang || b.language?.startsWith(f.lang)) && (!f.from || b.year >= +f.from) && (!f.to || b.year <= +f.to));
  }

  // Search every source; one failing source never hides the others.
  async function search(f, onBooks) {
    const isbn = isbnOf(f.isbn || f.q);
    if (isbn) f = { ...f, q: '', isbn };
    const jobs = [];
    // One quick try each: a slow library must not hold the screen.
    const wait = { tries: 1, timeout: 15000 };
    const yearFilter = f.from || f.to;
    const use = s => !f.source || f.source === s;
    if (!f.source && !isbn) jobs.push(['VORQEN Shelf', shelfSearch(f).then(books => ({ books }))]);
    // Gutendex has no publication year, title-only or author-only filters.
    if (use('gutenberg') && !yearFilter && !isbn) jobs.push(['Project Gutenberg', gutendex({ q: [f.q, f.title, f.author].filter(Boolean).join(' '), topic: f.subject, lang: f.lang, page: f.page }, wait)
      .then(r => ({ ...r, books: r.books.filter(b => (!f.title || b.title.toLowerCase().includes(f.title.toLowerCase())) && (!f.author || b.authors.join(' ').toLowerCase().includes(f.author.toLowerCase()))) }))]);
    if (use('openlibrary')) jobs.push(['Open Library', openLibrary(f, wait)]);
    if (use('google') && !yearFilter && !f.free) jobs.push(['Google Books', google(f, wait)]);
    const keyOf = b => (b.title + '|' + (b.authors[0] || '')).toLowerCase().replace(/[^\p{L}\p{N}|]/gu, '');
    const wanted = b => !f.free || b.file || b.access === 'check';
    // Hand over results as they arrive, starting with books already seen on this phone.
    if (onBooks) {
      const shown = new Set();
      const give = list => { const fresh = list.filter(b => wanted(b) && !shown.has(keyOf(b)) && shown.add(keyOf(b))); if (fresh.length) onBooks(fresh); };
      if ((f.page || 1) === 1 && (f.q || f.title || f.author || f.subject) && !f.source && !f.lang && !yearFilter && !isbn) jobs.unshift(['This phone', local(f).then(list => ({ books: list.slice(0, 12) }))]);
      jobs.forEach(j => j[1].then(r => give(r.books), () => {}));
    }
    const done = await Promise.allSettled(jobs.map(j => j[1]));
    const lists = [], errors = [];
    let more = false;
    done.forEach((r, i) => {
      if (r.status === 'fulfilled') { lists.push(r.value.books); more = more || r.value.more; }
      else errors.push(`${jobs[i][0]}: ${r.reason.message}`);
    });
    const seen = new Set(), books = [];
    for (let i = 0; lists.some(l => i < l.length); i++) for (const l of lists) {
      const b = l[i];
      if (!b || (f.free && !(b.file || b.access === 'check'))) continue;
      const k = keyOf(b);
      if (!seen.has(k)) { seen.add(k); books.push(b); }
    }
    if (books.length) remember(books);
    else if (errors.length && !f.isbn) {
      const saved = await local(f);
      if (saved.length) return { books: saved, errors: ['No connection: showing books saved on this phone'], more: false };
    }
    return { books, errors, more };
  }

  // Fill in description, ratings, author bio and, for Archive items, download rights.
  async function details(book) {
    const b = { ...book };
    const jobs = [];
    if (b.work) {
      jobs.push(getJSON(`${OL}/works/${b.work}.json`).then(w => { b.description = b.description || w.description?.value || w.description || ''; }));
      jobs.push(getJSON(`${OL}/works/${b.work}/ratings.json`).then(r => { b.rating = r.summary?.average; b.ratings = r.summary?.count; }));
    }
    if (b.authorKey) jobs.push(getJSON(`${OL}/authors/${b.authorKey}.json`).then(a => { b.authorBio = a.bio?.value || a.bio || ''; }));
    await Promise.allSettled(jobs);
    b.description = plain(b.description); b.authorBio = plain(b.authorBio);
    if (b.access === 'check') {
      b.file = null;
      let failed = false;
      for (const id of b.ia.slice(0, 4)) {
        try {
          const meta = await getJSON(`${IA}/metadata/${encodeURIComponent(id)}`, { ttl: 6e5 });
          b.file = archiveFile(meta, b.source === 'openlibrary');
          if (b.file) break;
        } catch { failed = true; }
      }
      b.access = b.file ? 'open' : failed ? 'check' : 'catalog';
    }
    return b;
  }

  const trending = async () => (await getJSON(`${OL}/trending/daily.json?limit=16`)).works.map(fromOpenLibrary);

  const LABEL = {
    'public-domain': 'Free · public domain (US)', open: 'Free · open access', check: 'Availability unverified',
    shelf: 'Free · VORQEN Shelf', borrow: 'Lending only', buy: 'Paid edition', restricted: 'In copyright', catalog: 'No free copy', local: 'Imported'
  };
  const licenceName = v => {
    const m = /creativecommons\.org\/(?:licenses|publicdomain)\/([a-z-]+)\/?([\d.]*)/.exec(v || '');
    return !m ? plain(v) || 'Public domain' : m[1] === 'zero' ? 'CC0' : m[1] === 'mark' ? 'Public domain' : `CC ${m[1].toUpperCase()} ${m[2]}`.trim();
  };
  return { shelf, findCopies, sameBook, remember, local, sync, licenceName, editions, isbnOf, search, details, gutendex, openLibrary, openAccess, trending, archiveFile, fromGutendex, fromOpenLibrary, fromGoogle, LABEL, LANGS };
})();
