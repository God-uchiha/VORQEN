'use strict';
// Books from a pasted link. Only the two open libraries whose rights can be checked:
// Project Gutenberg (marked not in copyright) and old, freely readable books on the Internet Archive.
const PD_UNTIL = new Date().getFullYear() - 96; // published this long ago: public domain in the US
const address = u => u ? encodeURI(decodeURI(u)) : '';
// What has already been shown, so a shuffle brings books not met before.
let seen = new Set();
try { seen = new Set(JSON.parse(localStorage.getItem('vq-seen') || '[]')); } catch { /* starts empty */ }
let seenTimer = 0;
function remember(keys) {
  keys.forEach(k => seen.add(k));
  clearTimeout(seenTimer);
  seenTimer = setTimeout(() => { try { localStorage.setItem('vq-seen', JSON.stringify([...seen].slice(-20000))); } catch { /* full */ } }, 300);
}
const web_ = { text: '', site: '', list: [], next: null, note: '', loading: false, picked: new Map(), size: 20, start: 0, lang: 'en', source: 'gut' };
// Well known books are offered before the rest of the catalog.
const FAMOUS = new Set('132 1342 84 2701 1661 11 98 174 345 1232 2554 64317 5200 1400 768 1260 2600 28054 996 1184 135 2680 1998 4363 1497 205 76 74 120 43 35 36 164 46 1727 6130 514 45 113 236 4507 844 1952 219'.split(' '));

// What the pasted text points at.
function readLink(text) {
  const t = text.trim();
  if (!t) return { site: web_.source, words: '' };
  if (!/^(https?:\/\/|www\.)|^[\w-]+(\.[\w-]+)+(\/|$)/i.test(t)) return { site: web_.source, words: t };
  let u;
  try { u = new URL(/^https?:/i.test(t) ? t : 'https://' + t); } catch { return { error: 'That link is not complete.' }; }
  const host = u.hostname.replace(/^(www|m)\./, ''), parts = u.pathname.split('/').filter(Boolean);
  const words = s => String(s || '').replace(/[^\p{L}\p{N} ]+/gu, ' ').trim();
  if (host === 'gutenberg.org') {
    const id = /^\d+$/.test(parts[1]) && ['ebooks', 'files'].includes(parts[0]) ? parts[1] : /\/epub\/(\d+)\//.exec(u.pathname)?.[1];
    if (id) return { site: 'gut', id };
    // Any other Gutenberg page opens the whole library.
    return { site: 'gut', words: words(u.searchParams.get('query')) };
  }
  if (host === 'openstax.org') return { site: 'stax', words: '' };
  if (/(^|\.)(oapen|doabooks)\.org$/.test(host)) return { site: 'oa', words: words(u.searchParams.get('query')) };
  if (host === 'archive.org') {
    if (parts[0] === 'details' && parts[1]) return { site: 'ia', item: parts[1] };
    const q = words(u.searchParams.get('query'));
    return { site: 'ia', query: q };
  }
  return { error: 'I can only take books from gutenberg.org, oapen.org, openstax.org and archive.org, where it can be checked that they are free to share. For other books, use Add books with a file you may publish.' };
}

async function webJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error('The library answered with error ' + r.status);
  return r.json();
}
const flipName = n => { const p = String(n).split(', '); return p.length > 1 ? p.slice(1).join(' ') + ' ' + p[0] : String(n); };

// A spreadsheet reader for the catalog file: quoted cells may hold commas, quotes and line breaks.
function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const re = /"|,|\r?\n|[^",\r\n]+|\r/g;
  for (let m; (m = re.exec(text));) {
    const t = m[0];
    if (quoted) {
      if (t !== '"') cell += t;
      else if (text[re.lastIndex] === '"') { cell += '"'; re.lastIndex++; }
      else quoted = false;
    } else if (t === '"') quoted = true;
    else if (t === ',') { row.push(cell); cell = ''; }
    else if (t.endsWith('\n')) { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += t;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const list_ = s => String(s || '').split(';').map(x => x.trim()).filter(Boolean);
// "Austen, Jane, 1775-1817; Smith, A. [Illustrator]" keeps the writers only.
const writers = s => list_(s).filter(x => !x.includes('[')).map(x => flipName(x.replace(/,\s*(active|approximately|circa)\b.*$/i, '').replace(/,\s*\d+\??\s*(B\.?C\.?E?\.?)?\s*-.*$/i, '').replace(/,\s*\d{0,4}\??\s*(BCE)?\s*-\s*\d{0,4}\??\s*(BCE)?$/, '').replace(/\s*\([^)]*\)/, '')));

const catalogs = {};
async function loadCatalog(site) {
  if (catalogs[site]) return catalogs[site];
  if (site === 'stax') {
    await call(id => Admin.catalog(id, 'openstax'));
    const data = JSON.parse(await (await fetch('/catalog/openstax.csv')).text());
    const books = [].concat(data.books || []).map(b => ({ stax: true, title: b.title || '', language: /[ąćęłńśźż]/i.test(b.title) ? 'pl' : 'en', authors: 'OpenStax',
      url: b.low_resolution_pdf_url || b.high_resolution_pdf_url || '', cover: b.cover_url || '', shelves: '',
      subjects: [].concat(b.book_subjects || b.subjects || []).map(s => s.subject_name || s).join(';') })).filter(b => b.title && b.url);
    if (!books.length) throw new Error('OpenStax’s list could not be read.');
    return catalogs.stax = books;
  }
  const name = site === 'oa' ? 'oapen' : 'gutenberg';
  await call(id => Admin.catalog(id, name), p => { const e = $('#web-load'); if (e) e.textContent = `Getting the book list: ${p}${site === 'oa' ? ' MB' : '%'}`; });
  const rows = csvRows(await (await fetch(`/catalog/${name}.csv`)).text());
  const at = Object.fromEntries(rows.shift().map((name, i) => [name.replace(/^\ufeff/, ''), i]));
  if (site === 'oa') return catalogs.oa = rows.map(r => ({ url: r[at.url], title: r[at.title], language: r[at.language], authors: r[at.authors], subjects: r[at.subjects], year: r[at.year], cover: r[at.cover] || '', shelves: '' }));
  const books = rows.filter(r => r[at.Type] === 'Text');
  if (!books.length) throw new Error('The book list could not be read.');
  return catalogs.gut = books.map(r => ({ id: r[at['Text#']], title: r[at.Title], language: r[at.Language], authors: r[at.Authors], subjects: r[at.Subjects], shelves: r[at.Bookshelves] }));
}
function fromRow(r) {
  if (r.stax) return { key: 'os-' + plainWords(r.title).replace(/ /g, '-'), title: r.title, authors: ['OpenStax'], language: r.language, cover: address(r.cover), subjects: [...list_(r.subjects), 'Textbook'],
    description: '', url: address(r.url), ext: 'pdf', rights: 'cc', note: 'OpenStax' };
  if (r.url) {
    // Open access books from university publishers, any year.
    const tail = r.url.split('/bitstream/')[1] || r.url;
    return { key: 'oa-' + tail.replace(/[^\w]+/g, '-').slice(0, 80), title: r.title.replace(/\s+/g, ' ').trim(), authors: String(r.authors).split('||').map(flipName).filter(Boolean), language: r.language,
      year: String(r.year || '').slice(0, 4), cover: address(r.cover), subjects: String(r.subjects).split('||').filter(Boolean), description: '',
      url: address(r.url), ext: 'pdf', rights: 'cc', note: 'OAPEN Library' };
  }
  const subjects = [...list_(r.shelves).map(x => x.replace(/^Category: /, '')), ...list_(r.subjects)];
  return { key: 'gut-' + r.id, title: r.title.replace(/\s+/g, ' ').trim(), authors: writers(r.authors), language: r.language.split(';')[0].trim(),
    cover: `https://www.gutenberg.org/cache/epub/${r.id}/pg${r.id}.cover.medium.jpg`, subjects, description: '',
    url: `https://www.gutenberg.org/ebooks/${r.id}.epub3.images`, ext: 'epub', rights: 'open-access', note: 'Project Gutenberg #' + r.id };
}
const unseenFirst = list => [...list.filter(x => !seen.has(x.key)), ...list.filter(x => seen.has(x.key))];
const rowKey = r => fromRow(r).key;
// Mixed afresh, never-shown books ahead, famous ones leading.
function smartOrder(rows) {
  const fresh = [], old = [];
  for (const r of rows) (seen.has(r.url ? rowKey(r) : 'gut-' + r.id) ? old : fresh).push(r);
  const mix = list => [...shuffle(list.filter(r => FAMOUS.has(r.id))), ...shuffle(list.filter(r => !FAMOUS.has(r.id)))];
  return [...mix(fresh), ...mix(old)];
}
const shuffle = list => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };
function matching(link) {
  const catalog = catalogs[link.site];
  if (link.id) return catalog.filter(r => r.id === link.id);
  const inLanguage = catalog.filter(r => !web_.lang || r.language.split(';').some(l => lang2(l.trim()) === web_.lang));
  const words = plainWords(link.words).split(' ').filter(Boolean);
  // No words: a fresh mix every time, famous books first.
  if (!words.length) return smartOrder(inLanguage);
  const found = inLanguage.filter(r => { const all = `${r.title} ${r.authors} ${r.subjects} ${r.shelves}`.toLowerCase(); return words.every(w => all.includes(w)); });
  const phrase = words.join(' '), rank = r => (plainWords(r.title).includes(phrase) ? 0 : 2) + (FAMOUS.has(r.id) ? 0 : 1);
  return found.map(r => [rank(r), r]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}
// Books already in the app or waiting are left out, so the same link offers new ones next time.
function page() {
  const taken = new Map();
  [...shelf, ...drafts].forEach(x => { const k = titleKey(x.title); taken.set(k, [...taken.get(k) || [], x]); });
  const added = b => (taken.get(titleKey(b.title)) || []).some(x => x.sha256 === b.key || x.id === b.key || sameBook(asBook(x), b));
  const out = [];
  let i = web_.start;
  for (; i < web_.list.length && out.length < web_.size; i++) {
    const b = web_.site !== 'ia' ? fromRow(web_.list[i]) : web_.list[i];
    // Another edition of a book already on this page is a repeat too.
    if (!added(b) && !out.some(x => sameBook(x, b))) out.push(b);
  }
  return { out, end: i };
}
const fromIA = d => ({ key: 'ia-' + d.identifier, ia: d.identifier, title: String([].concat(d.title || d.identifier)[0]), authors: [].concat(d.creator || []).map(flipName),
  language: String([].concat(d.language || '')[0]), year: String(d.date || '').slice(0, 4), cover: 'https://archive.org/services/img/' + encodeURIComponent(d.identifier), subjects: [].concat(d.subject || []) });

async function iaPage(link, page) {
  const old = `mediatype:texts AND date:[1000-01-01 TO ${PD_UNTIL}-12-31] AND (format:EPUB OR format:"Text PDF") AND NOT access-restricted-item:true`;
  const search = async what => {
    const p = new URLSearchParams({ q: `${old} AND ${what}`, rows: 30, page, output: 'json', 'sort[]': 'downloads desc' });
    ['identifier', 'title', 'creator', 'date', 'language', 'subject'].forEach(f => p.append('fl[]', f));
    const d = await webJSON('https://archive.org/advancedsearch.php?' + p);
    return { list: d.response.docs.map(fromIA), more: page * 30 < d.response.numFound };
  };
  if (!link.item) {
    const terms = link.query || link.words || '';
    const langs = { en: 'eng OR English', hi: 'hin OR Hindi', fr: 'fre OR French', de: 'ger OR German', es: 'spa OR Spanish' }[web_.lang];
    return search([terms ? `(${terms.replace(/[^\p{L}\p{N} ]+/gu, ' ')})` : 'mediatype:texts', langs ? `language:(${langs})` : ''].filter(Boolean).join(' AND '));
  }
  const id = link.item.replace(/[^\w.-]/g, '');
  // A details page is one book or a whole collection.
  const one = await search('identifier:' + id);
  return one.list.length ? one : search('collection:' + id);
}

// Books published before covers were read get theirs now.
const bare = () => shelf.filter(s => !s.cover && String(s.sha256).startsWith('oa-'));
async function addCovers() {
  if (busy) return;
  startLinks('Getting covers…');
  try {
    await loadCatalog('oa');
    const covers = new Map(catalogs.oa.filter(r => r.cover).map(r => [address(r.url), address(r.cover)]));
    let n = 0;
    await changeShelf('Shelf: add covers', list => { n = 0; return list.map(b => !b.cover && covers.has(b.url) ? (n++, { ...b, cover: covers.get(b.url) }) : b); }).then(next => { shelf = next; });
    toast(n ? `Covers added to ${n} books` : 'The library has no covers for these');
  } catch (e) { toast(e.message); }
  end();
}

async function findBooks(more) {
  const link = readLink(web_.text);
  if (!link || web_.loading) return;
  if (!more) { web_.list = []; web_.picked.clear(); web_.next = null; web_.start = 0; web_.site = link.site || ''; }
  web_.note = link.error || '';
  if (link.error) return render();
  web_.loading = true; render();
  try {
    if (link.site !== 'ia') {
      await loadCatalog(link.site);
      web_.list = matching(link);
    } else {
      let from = more ? web_.next : 1;
      // Look a few pages further while everything found has been shown before.
      for (let tries = 0; from && tries < 4; tries++) {
        const d = await iaPage(link, from);
        const have = new Set(web_.list.map(x => x.key));
        const got = d.list.filter(x => !have.has(x.key));
        web_.list.push(...(more ? got : unseenFirst(got))); web_.next = from = d.more ? from + 1 : null;
        if (got.filter(x => !seen.has(x.key)).length >= web_.size) break;
      }
      if (!more) web_.list = unseenFirst(web_.list);
    }
    if (!web_.list.length) web_.note = link.site === 'ia' ? `No free books from ${PD_UNTIL} or earlier found there.` : 'No book matches. Try other words or another language.';
  } catch (e) { web_.note = (e.name === 'TimeoutError' ? 'The library took too long to answer.' : e.message || 'No connection') + ' Try again.'; }
  web_.loading = false; render();
}
async function shuffleBooks() {
  if (web_.site === 'ia') {
    const { end } = page();
    if (end >= web_.list.length && web_.next) await findBooks(true);
    web_.start = end >= web_.list.length ? 0 : end;
  } else {
    web_.list = smartOrder(web_.list); web_.start = 0;
  }
  render();
}

// The Archive lists an item's files separately.
async function iaFile(book) {
  const meta = await webJSON('https://archive.org/metadata/' + encodeURIComponent(book.ia));
  const m = meta.metadata || {}, cols = [].concat(m.collection || []);
  if (meta.is_dark || String(m['access-restricted-item']) === 'true' || cols.some(c => ['inlibrary', 'printdisabled', 'lendinglibrary'].includes(c))) throw new Error('This one can only be borrowed');
  const files = (meta.files || []).filter(f => String(f.private) !== 'true' && !/encrypted|lcp/i.test(f.name + f.format) && +f.size < 200e6);
  const f = files.find(f => f.format === 'Text PDF') || files.find(f => /\.epub$/i.test(f.name)) || files.find(f => /\.pdf$/i.test(f.name));
  if (!f) throw new Error('No EPUB or PDF small enough');
  return { url: `https://archive.org/download/${encodeURIComponent(book.ia)}/${f.name.split('/').map(encodeURIComponent).join('/')}`, ext: f.name.split('.').pop().toLowerCase() };
}

// Gutenberg books are listed by their address: nothing is downloaded or uploaded here, so they publish in seconds.
const linkEntry = b => ({ id: 'vq-' + b.key, sha256: b.key, ext: b.ext, url: b.url, title: b.title, authors: b.authors,
  categories: split(guessCategory(b.subjects, b.title)), language: lang2(b.language), description: b.description.slice(0, 300), cover: b.cover, rights: b.rights, note: b.note, added: Date.now() });
async function publishLinks(books) {
  let added = 0;
  await changeShelf(`Shelf: add ${books.length} books by link`, list => {
    // Looked up by title, so a thousand books are compared quickly.
    const have = new Map();
    const keep = x => { const k = titleKey(x.title); have.set(k, [...have.get(k) || [], x]); };
    list.forEach(keep);
    const fresh = books.filter(b => {
      const x = asBook(b);
      if ((have.get(titleKey(b.title)) || []).some(s => s.sha256 === b.key || sameBook(s, x))) return false;
      keep({ ...x, sha256: b.key });
      return true;
    }).map(linkEntry);
    added = fresh.length;
    return [...fresh, ...list];
  }).then(next => { shelf = next; });
  return added;
}
const startLinks = text => { begin(text); tab = 'web'; render(); };
// A linked book waits like any other, with everything editable.
const waitingLink = b => ({ id: b.key, link: true, url: b.url, ext: b.ext, size: 0, name: b.title, title: b.title, author: b.authors.join(', '), category: guessCategory(b.subjects, b.title),
  language: lang2(b.language), year: '', isbn: '', publisher: '', description: '', cover: b.cover, rights: b.rights, note: b.note });

// Publishes the ticked books. Archive books are files, so they are downloaded first.
async function takeBooks(now) {
  const ticked = [...web_.picked.values()].filter(b => !inApp(b));
  if (!ticked.length || busy) return;
  web_.picked.clear();
  const linked = ticked.filter(b => !b.ia), books = ticked.filter(b => b.ia);
  if (linked.length && !now) {
    drafts.push(...linked.map(waitingLink)); save();
    if (!books.length) { tab = 'add'; toast(`${linked.length} added to Waiting`); return render(); }
  } else if (linked.length) {
    startLinks('Publishing…');
    try { const n = await publishLinks(linked); toast(n === 1 ? 'Published' : `${n} books published`); }
    catch (e) { toast(e.message); }
    end();
  }
  if (!books.length) return;
  begin('Downloading…');
  const added = [], failed = [];
  for (const [i, b] of books.entries()) {
    if (stopping) break;
    const text = `Downloading ${i + 1} of ${books.length}: ${b.title}`;
    note(text, Math.round(i * 100 / books.length));
    try {
      // Libraries block apps that hurry, so there is a pause between books.
      if (i) await new Promise(r => setTimeout(r, 2000));
      const file = b.ia ? await iaFile(b) : b;
      const got = await call(id => Admin.fetch(id, file.url, file.ext), p => note(text, Math.round((i + p / 100) * 100 / books.length)));
      if (drafts.some(d => d.id === got.id) || shelf.some(s => s.sha256 === got.id)) { Admin.discard(got.id); continue; }
      const d = await describe({ ...got, name: b.title + '.' + got.ext }, b);
      drafts.push(d); added.push(d); save();
    } catch (e) { failed.push(`${b.title}: ${e.message}`); }
  }
  end();
  if (failed.length) toast(failed[0] + (failed.length > 1 ? ` (and ${failed.length - 1} more)` : ''));
  const sure = now ? added.filter(d => d.rights) : [];
  if (sure.length && !stopping) await publish(sure);
  else if (added.length) toast('Added to Waiting. Check them and choose why you may share them.');
}

function webScreen() {
  const box = h('input', { type: 'search', placeholder: 'Paste a link, or type a book or topic', value: web_.text, oninput: e => { web_.text = e.target.value; } });
  const { out } = page();
  remember(out.map(b => b.key));
  const publish_ = h('button', { class: 'primary wide', onclick: () => takeBooks(true) }), wait_ = h('button', { class: 'wide', onclick: () => takeBooks(false) });
  const count = () => {
    const n = web_.picked.size;
    publish_.textContent = `Publish to app (${n})`; wait_.textContent = `Put in Waiting (${n})`;
    publish_.disabled = wait_.disabled = !n || !!busy;
  };
  count();
  const all = out.length && out.every(b => web_.picked.has(b.key));
  const choose = (label, value, options, change) => h('label', {}, label, h('select', { 'aria-label': label, onchange: e => change(e.target.value) }, options.map(([v, l]) => h('option', { value: v, selected: String(value) === String(v) }, l))));
  return [bare().length ? h('button', { class: 'primary wide', disabled: !!busy, onclick: addCovers }, `Add missing covers (${bare().length} books)`) : null,
    h('form', { onsubmit: e => { e.preventDefault(); findBooks(); } }, box,
      choose('Library', web_.source, [['gut', 'Project Gutenberg (classics)'], ['oa', 'OAPEN (newer academic)'], ['stax', 'OpenStax (textbooks)'], ['ia', 'Internet Archive (old books)']], v => { web_.source = v; web_.text = ''; findBooks(); }),
      h('div', { class: 'two' }, choose('Show at a time', web_.size, [[10, '10 books'], [20, '20 books'], [50, '50 books'], [100, '100 books']], v => { web_.size = +v; render(); }),
        choose('Language', web_.lang, [['en', 'English'], ['hi', 'Hindi'], ['fr', 'French'], ['de', 'German'], ['es', 'Spanish'], ['', 'Any']], v => { web_.lang = v; if (web_.list.length) findBooks(); })),
      h('button', { class: 'primary wide', disabled: web_.loading }, web_.loading ? 'Looking…' : 'Find books')),
    web_.loading ? h('p', { class: 'muted', id: 'web-load' }, web_.site !== 'ia' && !catalogs[web_.site] ? 'Getting the book list (first time only takes longest)…' : 'Looking…') : null,
    !web_.list.length ? h('p', { class: 'muted' }, 'Pick a library and tap Find books. Books you have added never come back.') : null,
    web_.note ? h('p', { class: 'bad' }, web_.note) : null,
    web_.list.length && !web_.loading ? [h('div', { class: 'two' },
      h('button', { disabled: !out.length, onclick: () => { out.forEach(b => all ? web_.picked.delete(b.key) : web_.picked.set(b.key, b)); render(); } }, all ? 'Untick these' : `Tick these ${out.length}`),
      h('button', { onclick: shuffleBooks }, '🔀 Shuffle')), publish_, wait_] : null,
    out.map(b => h('label', { class: 'card found' },
      h('input', { type: 'checkbox', class: 'tick', checked: web_.picked.has(b.key), onchange: e => { e.target.checked ? web_.picked.set(b.key, b) : web_.picked.delete(b.key); count(); } }),
      head(b, [b.authors.join(', '), b.year, b.language.toUpperCase()].filter(Boolean).join(' · '))))];
}
