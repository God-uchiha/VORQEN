'use strict';
// Fills a draft's empty boxes from Open Library. What the file itself says always wins.
const Autofill = (() => {
  const OL = 'https://openlibrary.org';
  const LANG = { eng: 'en', hin: 'hi', ben: 'bn', tam: 'ta', tel: 'te', mar: 'mr', urd: 'ur', spa: 'es', fre: 'fr', ger: 'de', ita: 'it', por: 'pt', rus: 'ru', chi: 'zh', jpn: 'ja', ara: 'ar' };
  const norm = s => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().replace(/^(the|a|an) /, '');
  const main = s => norm(String(s || '').split(/[:(]/)[0]);
  const surname = a => norm(a).split(' ').pop();
  // "The_48-Laws of Power (z-lib.org).pdf" -> "The 48 Laws of Power"
  const fromName = name => name.replace(/\.(epub|pdf|txt)$/i, '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[_.]+|-/g, ' ').replace(/\s+/g, ' ').trim();

  async function get(url) {
    const c = new AbortController(), timer = setTimeout(() => c.abort(), 15000);
    try {
      const r = await fetch(url, { signal: c.signal });
      if (!r.ok) throw new Error('lookup ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  // Only accept a result that is clearly the same book: a wrong book is worse than an empty box.
  function matches(r, title, author) {
    const want = norm(title), got = main(r.title), names = (r.author_name || []).map(surname);
    if (!got) return false;
    if (author) return (main(title) === got || norm(r.title) === want) && names.includes(surname(author));
    if (main(title) === got || norm(r.title) === want) return true;
    return want.startsWith(got + ' ') && names.some(n => n && want.slice(got.length).split(' ').includes(n));
  }
  async function find(title, author, isbn) {
    const fields = 'key,title,author_name,first_publish_year,language,subject,cover_i';
    const ask = async p => (await get(`${OL}/search.json?${new URLSearchParams({ ...p, fields, limit: 10 })}`)).docs || [];
    if (isbn) { const [hit] = await ask({ isbn }); if (hit) return hit; }
    return (await ask({ q: `${title} ${author}`.trim() })).find(r => matches(r, title, author));
  }
  async function cover(id) {
    const url = `https://covers.openlibrary.org/b/id/${id}-M.jpg`;
    try { const r = await fetch(url); if (r.ok) return await shrink(await r.blob()); } catch { /* keep the address instead */ }
    return url;
  }

  // ISBN and publisher belong to one printing, so take both from the same edition.
  async function edition(d, key) {
    if (d.isbn && d.publisher) return;
    const all = (await get(`${OL}${key}/editions.json?limit=50`).catch(() => null))?.entries || [];
    const isbn = e => e.isbn_13?.[0] || e.isbn_10?.[0] || '';
    const lang = e => LANG[e.languages?.[0]?.key?.split('/').pop()];
    const score = e => (lang(e) === (d.language || 'en') ? 4 : 0) + (d.year && String(e.publish_date).includes(d.year) ? 2 : 0) + (isbn(e) && e.publishers?.length ? 1 : 0);
    const best = d.isbn ? all.find(e => [...e.isbn_13 || [], ...e.isbn_10 || []].includes(d.isbn))
      : all.filter(e => isbn(e) && (lang(e) || 'en') === (d.language || 'en')).sort((x, y) => score(y) - score(x))[0];
    if (!best) return;
    if (!d.isbn) { d.isbn = isbn(best); d.guessedEdition = true; }
    if (!d.publisher) d.publisher = best.publishers?.[0] || '';
  }

  async function fill(d, categorise) {
    const hit = await find(d.title, d.author, d.isbn);
    if (!hit) return false;
    const put = (k, v) => { if (!d[k] && v) d[k] = String(v); };
    // A file name often carries the author too; use the catalog's clean title then.
    if (d.fromName) { d.title = hit.title; d.fromName = false; }
    put('author', (hit.author_name || []).slice(0, 3).join(', '));
    put('year', hit.first_publish_year);
    put('category', categorise(hit.subject || []));
    put('language', (hit.language || []).includes('eng') ? 'en' : LANG[hit.language?.[0]]);
    const work = /^\/works\/OL\d+W$/.test(hit.key) && await get(`${OL}${hit.key}.json`).catch(() => null);
    put('description', plain(work?.description?.value || work?.description || '').split(/\n-{3,}/)[0].trim().slice(0, 1500));
    if (work) await edition(d, hit.key);
    if (!d.cover && hit.cover_i) d.cover = await cover(hit.cover_i);
    return true;
  }

  // Rights are filled in only when the file itself proves them.
  function rights(meta) {
    const text = meta.rights || '', ids = (meta.sources || []).join(' ');
    const cc = /creativecommons\.org\/(licenses|publicdomain)\/[\w\-./]+/i.exec(text);
    if (cc) return { rights: cc[1] === 'licenses' ? 'cc' : 'public-domain', note: 'Licence stated in the file: ' + cc[0] };
    const pg = /gutenberg\.org\/(?:ebooks\/)?(\d+)/i.exec(ids);
    if (pg && /public domain/i.test(text)) return { rights: 'public-domain', note: `Project Gutenberg ebook #${pg[1]} (public domain in the US)` };
    if (/standardebooks\.org\/ebooks\//i.test(ids)) return { rights: 'public-domain', note: 'Standard Ebooks edition (public domain in the US)' };
    return {};
  }
  return { fill, rights, fromName };
})();
