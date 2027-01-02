'use strict';
// Fills a draft's empty boxes from Open Library. What the file itself says always wins.
const Autofill = (() => {
  const OL = 'https://openlibrary.org';
  const LANG = { eng: 'en', hin: 'hi', ben: 'bn', tam: 'ta', tel: 'te', mar: 'mr', urd: 'ur', spa: 'es', fre: 'fr', ger: 'de', ita: 'it', por: 'pt', rus: 'ru', chi: 'zh', jpn: 'ja', ara: 'ar' };
  const norm = s => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().replace(/^(the|a|an) /, '');
  const main = s => norm(String(s || '').split(/[:(]/)[0]);
  const surname = a => norm(a).split(' ').pop();
  // Words that download sites add to file names.
  const NOISE = /\b(pdf|epub|ebook|ebooks|e book|free|download|full|z lib|zlib|zlibrary|libgen|gutenberg|images|noimages|complete|copy|final|book|by|pg\d+)\b/gi;
  // "TheArt_of-War (site) free.pdf" -> "The Art of War"
  const fromName = name => {
    const plainName = name.replace(/\.(epub|pdf|txt)$/i, '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.+]+|-/g, ' ');
    return (plainName.replace(/\b(no)?images \d\b/gi, ' ').replace(NOISE, ' ').replace(/\s+/g, ' ').trim()) || plainName.trim();
  };

  async function get(url, again = 2) {
    try { return await once(url); }
    catch (e) {
      if (!again) throw e;
      await new Promise(r => setTimeout(r, e.message.includes('429') ? 4000 : 800));
      return get(url, again - 1);
    }
  }
  async function once(url) {
    const c = new AbortController(), timer = setTimeout(() => c.abort(), 15000);
    try {
      const r = await fetch(url, { signal: c.signal });
      if (!r.ok) throw new Error('lookup ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  // Only accept a result on its own when it is clearly the same book; otherwise the owner picks.
  function matches(r, title, author) {
    const got = main(r.title), names = (r.author_name || []).map(surname);
    if (!got) return false;
    if (author) return (main(title) === got || norm(r.title) === norm(title)) && names.includes(surname(author));
    if (main(title) === got || norm(r.title) === norm(title)) return true;
    // "Sun Tzu Art of War": every title word is there, and what is left over is the author.
    const words = norm(title).split(' '), inTitle = got.split(' '), writers = (r.author_name || []).flatMap(n => norm(n).split(' '));
    const left = words.filter(w => !inTitle.includes(w));
    return inTitle.every(w => words.includes(w)) && left.length > 0 && left.every(w => writers.includes(w));
  }
  async function find(title, author, isbn) {
    const fields = 'key,title,author_name,first_publish_year,language,subject,cover_i';
    const ask = async p => (await get(`${OL}/search.json?${new URLSearchParams({ ...p, fields, limit: 8 })}`)).docs || [];
    if (isbn) { const [hit] = await ask({ isbn }); if (hit) return { hit, options: [] }; }
    let words = `${title} ${author}`.trim().split(/\s+/), docs = await ask({ q: words.join(' ') });
    // Junk at the end of a name can hide every result, so try again with fewer words.
    for (let i = 0; !docs.length && i < 2 && words.length > 2; i++) docs = await ask({ q: (words = words.slice(0, -1)).join(' ') });
    const hit = docs.find(r => matches(r, title, author));
    return { hit, options: hit ? [] : docs.slice(0, 5) };
  }
  async function cover(id) {
    const url = `https://covers.openlibrary.org/b/id/${id}-M.jpg`;
    try { const r = await fetch(url.replace('-M.', '-L.')); if (r.ok) return await shrink(await r.blob()); } catch { /* keep the address instead */ }
    return url;
  }

  /** The picture of a published copy of this book, or nothing. */
  async function art(title, author) {
    const { hit } = await find(title, author);
    return hit?.cover_i ? cover(hit.cover_i) : '';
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

  async function fill(d, categorise, chosen) {
    const { hit, options } = chosen ? { hit: chosen, options: [] } : await find(d.title, d.author, d.isbn);
    d.options = options;
    if (!hit) return false;
    if (chosen) { d.title = chosen.title; d.author = ''; d.fromName = false; }
    const put = (k, v) => { if (!d[k] && v) d[k] = String(v); };
    // A file name often carries the author too; use the catalog's clean title then.
    if (d.fromName) { d.title = hit.title; d.fromName = false; }
    put('author', (hit.author_name || []).slice(0, 3).join(', '));
    put('year', hit.first_publish_year);
    put('category', categorise(hit.subject || [], hit.title));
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
  return { fill, rights, fromName, art };
})();
