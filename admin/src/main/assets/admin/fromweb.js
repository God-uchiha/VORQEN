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
  if (host === 'archive.org') {
    if (parts[0] === 'details' && parts[1]) return { site: 'ia', item: parts[1] };
    const q = words(u.searchParams.get('query'));
    return { site: 'ia', query: q };
  }
  return { site: 'web', url: u.href.replace(/^http:/, 'https:') };
}

async function webJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error('The library answered with error ' + r.status);
  return r.json();
}
const flipName = n => { const p = String(n).split(', '); return p.length > 1 ? p.slice(1).join(' ') + ' ' + p[0] : String(n); };

const list_ = s => String(s || '').split(';').map(x => x.trim()).filter(Boolean);
// "Austen, Jane, 1775-1817; Smith, A. [Illustrator]" keeps the writers only.
const writers = s => list_(s).filter(x => !x.includes('[')).map(x => flipName(x.replace(/,\s*(active|approximately|circa)\b.*$/i, '').replace(/,\s*\d+\??\s*(B\.?C\.?E?\.?)?\s*-.*$/i, '').replace(/,\s*\d{0,4}\??\s*(BCE)?\s*-\s*\d{0,4}\??\s*(BCE)?$/, '').replace(/\s*\([^)]*\)/, '')));

const catalogs = {};
async function loadCatalog() {
  if (catalogs.gut) return catalogs.gut;
  await call(id => Admin.catalog(id, 'gutenberg'), p => { const e = $('#web-load'); if (e) e.textContent = `Getting the book list: ${p}%`; });
  const rows = csvRows(await (await fetch('/catalog/gutenberg.csv')).text());
  const at = Object.fromEntries(rows.shift().map((name, i) => [name.replace(/^\ufeff/, ''), i]));
  const books = rows.filter(r => r[at.Type] === 'Text');
  if (!books.length) throw new Error('The book list could not be read.');
  // Study material, magazines and reference works never enter the list.
  return catalogs.gut = books.map(r => ({ id: r[at['Text#']], title: r[at.Title], language: r[at.Language], authors: r[at.Authors], subjects: r[at.Subjects], shelves: r[at.Bookshelves], locc: r[at.LoCC] }))
    .filter(r => FAMOUS.has(r.id) || isReading({ title: r.title, subjects: [...list_(r.subjects), ...list_(r.shelves).map(x => x.replace(/^Category: /, ''))], locc: r.locc }));
}
function fromRow(r) {
  const subjects = [...list_(r.shelves).map(x => x.replace(/^Category: /, '')), ...list_(r.subjects)];
  return { key: 'gut-' + r.id, title: r.title.replace(/\s+/g, ' ').trim(), authors: writers(r.authors), language: r.language.split(';')[0].trim(),
    cover: `https://www.gutenberg.org/cache/epub/${r.id}/pg${r.id}.cover.medium.jpg`, subjects, description: '',
    url: `https://www.gutenberg.org/ebooks/${r.id}.epub3.images`, ext: 'epub', rights: 'open-access', note: 'Project Gutenberg #' + r.id };
}
const unseenFirst = list => [...list.filter(x => !seen.has(x.key)), ...list.filter(x => seen.has(x.key))];
// Mixed afresh, never-shown books ahead, famous ones leading.
function smartOrder(rows) {
  const fresh = [], old = [];
  for (const r of rows) (seen.has('gut-' + r.id) ? old : fresh).push(r);
  const mix = list => [...shuffle(list.filter(r => FAMOUS.has(r.id))), ...shuffle(list.filter(r => !FAMOUS.has(r.id)))];
  return [...mix(fresh), ...mix(old)];
}
const shuffle = list => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };
function matching(link) {
  const catalog = catalogs.gut;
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
    const b = web_.site === 'gut' ? fromRow(web_.list[i]) : web_.list[i];
    // Another edition of a book already on this page is a repeat too.
    if (!added(b) && !out.some(x => sameBook(x, b))) out.push(b);
  }
  return { out, end: i };
}
const fromIA = d => ({ key: 'ia-' + d.identifier, ia: d.identifier, title: String([].concat(d.title || d.identifier)[0]), authors: [].concat(d.creator || []).map(flipName),
  language: String([].concat(d.language || '')[0]), year: String(d.date || '').slice(0, 4), cover: 'https://archive.org/services/img/' + encodeURIComponent(d.identifier), subjects: [].concat(d.subject || []) });

async function iaPage(link, page) {
  const old = `NOT subject:(textbook OR periodicals OR magazine OR catalogs OR dictionaries) AND mediatype:texts AND date:[1000-01-01 TO ${PD_UNTIL}-12-31] AND (format:EPUB OR format:"Text PDF") AND NOT access-restricted-item:true`;
  const search = async what => {
    const p = new URLSearchParams({ q: `${old} AND ${what}`, rows: 100, page, output: 'json', 'sort[]': 'downloads desc' });
    ['identifier', 'title', 'creator', 'date', 'language', 'subject'].forEach(f => p.append('fl[]', f));
    const d = await webJSON('https://archive.org/advancedsearch.php?' + p);
    return { list: d.response.docs.map(fromIA)
      // The Archive has no literature classes, so only study words are filtered out.
      .filter(b => isReading({ title: b.title, subjects: [...b.subjects.flatMap(x => String(x).split(';')), 'fiction'] })), more: page * 100 < d.response.numFound, found: d.response.numFound };
  };
  if (!link.item) {
    const terms = link.query || link.words || '';
    const langs = { en: 'eng OR English', hi: 'hin OR Hindi', fr: 'fre OR French', de: 'ger OR German', es: 'spa OR Spanish' }[web_.lang];
    return search([terms ? `(${terms.replace(/[^\p{L}\p{N} ]+/gu, ' ')})` : 'mediatype:texts', langs ? `language:(${langs})` : ''].filter(Boolean).join(' AND '));
  }
  const id = link.item.replace(/[^\w.-]/g, '');
  // A details page is one book or a whole collection.
  const one = await search('identifier:' + id);
  return one.found ? one : search('collection:' + id);
}

// Standard Ebooks' books as it publishes them on GitHub, newest first. The list is kept for a day.
function seRepo(r) {
  const m = /edition of (.+), by (.+?)(?:\.\s+(?:Translated|Illustrated)\b.*)?$/i.exec(r.description || '');
  if (!/^[a-z0-9-]+(_[a-z0-9-]+)+$/.test(r.name) || !m) return null;
  return { key: 'se-' + r.name, se: r.name, title: m[1].trim(), authors: [m[2].trim()], language: 'en', ext: 'epub', cover: '', subjects: [], description: '',
    url: 'https://github.com/standardebooks/' + r.name, rights: 'public-domain', note: 'Standard Ebooks source on GitHub' };
}
let seList = null;
async function loadSe() {
  if (seList) return seList;
  try {
    const kept = JSON.parse(localStorage.getItem('vq-se'));
    if (Date.now() - kept.at < 86400000) return seList = kept.list;
  } catch { /* not kept yet */ }
  const list = [];
  for (let page = 1; page <= 40; page++) {
    const e = $('#web-load');
    if (e) e.textContent = `Getting the Standard Ebooks list: ${list.length} books…`;
    const r = await fetch(`https://api.github.com/orgs/standardebooks/repos?per_page=100&sort=created&direction=desc&page=${page}`, { signal: AbortSignal.timeout(45000) });
    if (r.status === 403 || r.status === 429) throw new Error('GitHub asks for a rest. Wait an hour.');
    if (!r.ok) throw new Error('GitHub answered with error ' + r.status);
    const repos = await r.json();
    list.push(...repos.map(seRepo).filter(Boolean));
    if (repos.length < 100) break;
  }
  try { localStorage.setItem('vq-se', JSON.stringify({ at: Date.now(), list })); } catch { /* read again next time */ }
  return seList = list;
}

async function findBooks(more) {
  let link = readLink(web_.text);
  // With this library chosen, typed words search it.
  if (web_.source === 'se' && link && !link.id && !link.item && link.site !== 'web') link = { site: 'se', words: link.words || '' };
  if (!link || web_.loading) return;
  if (!more) { web_.list = []; web_.picked.clear(); web_.next = null; web_.start = 0; web_.site = link.site || ''; }
  web_.note = link.error || '';
  if (link.error) return render();
  web_.loading = true; render();
  try {
    if (link.site === 'se') {
      const words = plainWords(link.words).split(' ').filter(Boolean);
      web_.list = (await loadSe()).filter(b => { const all = plainWords(b.title + ' ' + b.authors[0]); return words.every(w => all.includes(w)); });
    } else if (link.site === 'gut') {
      await loadCatalog();
      web_.list = matching(link);
    } else if (link.site === 'web') {
      const found = await crawlSite(link.url, web_.size, text => { const e = $('#web-load'); if (e) e.textContent = text; });
      web_.list = unseenFirst(found.books);
      if (found.wait) web_.note = `This website asked me to slow down (error 429), so I stopped. ${web_.list.filter(b => !inApp(b)).length ? 'Showing what was found so far.' : 'Nothing new was found yet.'} Try again in about ${found.wait} min.`;
      else if (found.closed) web_.note = 'This website asks apps not to read these pages, so nothing was read. Signing in does not change that.';
      else if (!found.books.length) web_.note = found.locked
        ? `This website has ${found.locked} book files, but it does not say they are free to share, so they were left out. If you have permission, download them and use Add books.`
        : `No free book files found on this website (${found.read} pages read). Some sites hide their files behind a login or buttons.`;
    } else {
      let from = more ? web_.next : 1;
      // Look a few pages further while everything found has been shown before.
      for (let tries = 0; from && tries < 4 + Math.ceil(web_.size / 50); tries++) {
        const d = await iaPage(link, from);
        const have = new Set(web_.list.map(x => x.key));
        const got = d.list.filter(x => !have.has(x.key));
        web_.list.push(...(more ? got : unseenFirst(got))); web_.next = from = d.more ? from + 1 : null;
        if (got.filter(x => !seen.has(x.key)).length >= web_.size) break;
      }
      if (!more) web_.list = unseenFirst(web_.list);
    }
    if (!web_.list.length && !web_.note) web_.note = link.site === 'ia' ? `No free books from ${PD_UNTIL} or earlier found there.` : 'No story book matches. Study books and magazines are left out. Try other words or another language.';
  } catch (e) { web_.note = (e.name === 'TimeoutError' ? 'The library took too long to answer.' : e.message || 'No connection') + ' Try again.'; }
  web_.loading = false; render();
}
async function shuffleBooks() {
  if (web_.site !== 'gut') {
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
  categories: split(guessCategory(b.subjects, b.title)), language: lang2(b.language), description: b.description.slice(0, 300), publisher: b.publisher, cover: b.cover, rights: b.rights, note: b.note, added: Date.now() });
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

// Websites are asked slowly, and a refusal is waited out for as long as the site says.
const PACE = { gap: 10000, slowest: 30000, second: 1000, refusals: 6 };
async function pause(ms, text) {
  const until = Date.now() + ms;
  while (!stopping && Date.now() < until) {
    const s = Math.ceil((until - Date.now()) / 1000);
    note(`${text} ${s >= 60 ? Math.ceil(s / 60) + ' min' : s + ' s'}. You can use other apps.`);
    await new Promise(r => setTimeout(r, Math.min(PACE.second, until - Date.now())));
  }
}

// When a site asks for a person, the owner fetches the book: its page opens in the built-in browser, the owner
// passes the check and taps download, and the app publishes it and moves to the next. Nothing is tapped for them.
let getting = [];
const seBook_ = b => /^https:\/\/standardebooks\.org\/ebooks\/.+\/downloads\//.test(b.url || '');
function getNext() { if (getting.length) Admin.getBook(getting[0].url.replace(/\/downloads\/[^/]+$/, '')); }
async function gotBooks(added) {
  const b = getting[0], d = b && added.find(x => titleKey(x.title) === titleKey(b.title));
  if (!d) return;
  getting.shift();
  web_.picked.delete(b.key);
  if (d.rights) await publish([d]);
  tab = 'web';
  web_.note = getting.length ? `${getting.length} more to get.` : '';
  render();
  if (!document.hidden) getNext();
}

// Books from GitHub need no pacing: four are fetched at once and each ten is published together.
async function takeSource(books, now) {
  holding = true;
  begin('Downloading…');
  let next = 0, waiting = 0, refused = '';
  const failed = [];
  while (next < books.length && !stopping && !refused) {
    const group = books.slice(next, next + 10), ready = [], left = [];
    next += group.length;
    let done = next - group.length;
    note(`Downloading ${done} of ${books.length} done`, Math.round(done * 100 / books.length));
    await together(group, 4, async b => {
      if (stopping || refused) return left.push(b);
      try {
        const got = await call(id => Admin.source(id, b.se));
        if (drafts.some(d => d.id === got.id) || shelf.some(s => s.sha256 === got.id)) Admin.discard(got.id);
        else {
          const d = await describe({ ...got, name: b.title + '.epub', bulk: true }, b);
          d.year = ''; // the file carries the day this edition was made, not the book's year
          drafts.push(d); save();
          if (now) ready.push(d); else waiting++;
        }
      } catch (e) {
        if (/error (429|403)/.test(e.message)) { refused = 'GitHub asks for a rest. Try again in an hour'; left.push(b); }
        else failed.push(`${b.title}: ${e.message}`);
      }
      note(`Downloading ${++done} of ${books.length} done`, Math.round(done * 100 / books.length));
    });
    left.forEach(b => web_.picked.set(b.key, b));
    if (ready.length) { await publish(ready); if (next < books.length && !stopping) begin('Downloading…'); }
  }
  books.slice(next).forEach(b => web_.picked.set(b.key, b));
  holding = false;
  end();
  if (failed.length) toast(failed[0] + (failed.length > 1 ? ` (and ${failed.length - 1} more)` : ''));
  else if (waiting) { tab = 'add'; toast(`${waiting} added to Waiting`); }
  if (web_.picked.size) web_.note = `${web_.picked.size} still ticked. ${refused || 'You stopped the download'}.`;
  render();
}

// Publishing by link uploads nothing: only each book's small details file is read, then the list is saved once.
const SE_RAW = 'https://raw.githubusercontent.com/standardebooks/';
async function seLink(b) {
  const out = { ...b, url: `https://codeload.github.com/standardebooks/${b.se}/zip/HEAD`, cover: `${SE_RAW}${b.se}/HEAD/src/epub/images/cover.svg`, publisher: 'Standard Ebooks' };
  try {
    const r = await fetch(`${SE_RAW}${b.se}/HEAD/src/epub/content.opf`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return out;
    const opf = new DOMParser().parseFromString(await r.text(), 'application/xml'), all = name => [...opf.getElementsByTagNameNS('*', name)].map(x => x.textContent.trim());
    out.subjects = [...all('subject'), ...[...opf.getElementsByTagNameNS('*', 'meta')].filter(x => x.getAttribute('property') === 'se:subject').map(x => x.textContent)];
    out.description = all('description')[0] || '';
    out.language = all('language')[0] || 'en';
  } catch { /* listed without a category or description */ }
  return out;
}
async function linkSource(books) {
  begin('Getting book details…');
  const made = [], left = [];
  await together(books, 8, async b => {
    if (stopping) return left.push(b);
    made.push(await seLink(b));
    note(`Getting book details: ${made.length} of ${books.length}`, Math.round(made.length * 100 / books.length));
  });
  left.forEach(b => web_.picked.set(b.key, b));
  try {
    if (made.length) {
      note(`Publishing ${made.length} books…`, 100);
      // Kept in the order they were listed.
      const n = await publishLinks(books.map(b => made.find(x => x.key === b.key)).filter(Boolean));
      toast(n === 1 ? 'Published' : `${n} books published`);
    }
  } catch (e) { made.forEach(b => web_.picked.set(b.key, books.find(x => x.key === b.key))); toast(e.message); }
  end();
  tab = 'web';
  render();
}

// Publishes the ticked books. Archive books are files, so they are downloaded first.
async function takeBooks(now) {
  const ticked = [...web_.picked.values()].filter(b => !inApp(b));
  if (!ticked.length || busy) return;
  web_.picked.clear();
  if (ticked.every(b => b.se)) return now ? linkSource(ticked) : takeSource(ticked, false);
  // Archive and website books are files, so they are copied; Gutenberg books are linked.
  const linked = ticked.filter(b => !b.ia && !b.web && !b.se), books = ticked.filter(b => b.ia || b.web || b.se);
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
  holding = true;
  begin('Downloading…');
  let gap = PACE.gap;
  const ready = [], failed = [];
  let waiting = 0, refusals = 0, pages = 0, last = 0, i = 0, blocked = '';
  // What has arrived goes into the app while the rest is still coming.
  const flush = async () => {
    const batch = ready.splice(0);
    if (!batch.length) return;
    await publish(batch);
    if (!stopping) begin('Downloading…');
  };
  while (i < books.length && !stopping) {
    const b = books[i], text = `Downloading ${i + 1} of ${books.length}: ${b.title}`;
    try {
      const file = b.ia ? await iaFile(b) : { ...b };
      const url = new URL(b.se ? 'https://codeload.github.com' : file.url);
      // Standard Ebooks serves the file itself only with this mark on its download link.
      if (url.host === 'standardebooks.org' && /\.epub$/i.test(url.pathname)) url.searchParams.set('source', 'download');
      // A site that asked for a rest is not asked again until the rest is over.
      const left = restUntil(url.host) - Date.now();
      if (left > 0) { await flush(); await pause(left, `The website asked for a rest. ${books.length - i} to go, starting again in`); continue; }
      // Counted from the last start, so time already spent downloading is not waited twice.
      await pause(last + (b.web ? gap : Math.min(gap, 2000)) - Date.now(), `Next: ${b.title}, in`);
      if (stopping) break;
      last = Date.now();
      note(text, Math.round(i * 100 / books.length));
      const got = await call(id => b.se ? Admin.source(id, b.se) : Admin.fetch(id, url.href, file.ext), p => note(text, Math.round((i + p / 100) * 100 / books.length)));
      refusals = pages = 0;
      if (drafts.some(d => d.id === got.id) || shelf.some(s => s.sha256 === got.id)) Admin.discard(got.id);
      else {
        const d = await describe({ ...got, name: b.title + '.' + got.ext }, b);
        drafts.push(d); save();
        if (now && d.rights) ready.push(d); else waiting++;
      }
    } catch (e) {
      if (/error 429/.test(e.message)) {
        if (++refusals >= PACE.refusals) break;
        gap = Math.min(PACE.slowest, gap * 2); // go slower after being told to
        // The same book is tried again once the site's rest is over, longer each time.
        const seconds = Math.min(3600, +(/wait (\d+)/.exec(e.message)?.[1] || 600) * refusals);
        try { rest(new URL(b.ia ? 'https://archive.org' : b.se ? 'https://codeload.github.com' : b.url).host, seconds); } catch { /* no address to remember */ }
        continue;
      }
      // Two pages in a row instead of books: asking for more would only annoy the site.
      if (seBook_(b) && /Human Verification/i.test(e.message)) { blocked = 'check'; break; }
      if (/web page instead/.test(e.message) && ++pages >= 2) { blocked = e.message; break; }
      failed.push(`${b.title}: ${e.message}`);
    }
    i++;
    if (ready.length >= 5) await flush();
  }
  // Nothing is lost: whatever was not taken stays ticked.
  const remaining = books.slice(i), stopped = stopping;
  remaining.forEach(x => web_.picked.set(x.key, x));
  if (ready.length) await publish(ready.splice(0));
  holding = false;
  end();
  if (failed.length) toast(failed[0] + (failed.length > 1 ? ` (and ${failed.length - 1} more)` : ''));
  else if (waiting) toast('Added to Waiting. Check them and choose why you may share them.');
  if (remaining.length) {
    web_.note = `${remaining.length} ${remaining.length === 1 ? 'book is' : 'books are'} still ticked. ${stopped ? 'You stopped the download.' : blocked ? blocked + '.' : 'The website kept refusing downloads (error 429). Try again later.'}`;
    tab = 'web';
    if (blocked === 'check') {
      getting = remaining.filter(seBook_);
      web_.note = 'The website wants to check you are a person. Pass the check and tap download for each book; the app publishes it and opens the next.';
    }
    render();
    if (blocked === 'check' && !document.hidden) getNext();
  }
}

// One tap: pick story books not yet in the app and publish them, with nothing to search or tick.
const AUTO_KINDS = [['', 'A mix of everything'], ['adventure', 'Adventure'], ['detective', 'Detective and mystery'], ['love stories', 'Romance'], ['science fiction', 'Science fiction'], ['horror', 'Horror'], ['humor', 'Comedy'], ['children', 'For children'], ['biography', 'Life stories']];
const auto_ = { count: 50, kind: '' };
async function autoAdd() {
  if (busy) return;
  begin('Getting the book list…');
  try {
    await loadCatalog();
    Object.assign(web_, { site: 'gut', list: matching({ words: auto_.kind }), start: 0, note: '' });
    web_.picked.clear();
    const size = web_.size;
    web_.size = auto_.count;
    const books = page().out;
    web_.size = size;
    if (!books.length) web_.note = 'No new books of this kind are left. Pick another kind or language.';
    else if (!stopping) {
      note(`Adding ${books.length} books…`, 50);
      const n = await publishLinks(books);
      remember(books.map(b => b.key));
      toast(n === 1 ? '1 book added to the app' : `${n} books added to the app`);
    }
  } catch (e) { web_.note = (e.message || 'No connection') + ' Try again.'; }
  tab = 'web';
  end();
}
function autoCard() {
  const pick = (label, key, options) => h('label', {}, label, h('select', { 'aria-label': label, onchange: e => { auto_[key] = key === 'count' ? +e.target.value : e.target.value; } }, options.map(([v, l]) => h('option', { value: v, selected: String(auto_[key]) === String(v) }, l))));
  return h('div', { class: 'card' }, h('b', {}, '⚡ Auto add books'), h('p', { class: 'muted' }, 'Picks Project Gutenberg books you do not have yet and puts them in the app.'),
    h('div', { class: 'two' }, pick('How many', 'count', [10, 50, 100, 200, 500].map(n => [n, n + ' books'])), pick('Kind', 'kind', AUTO_KINDS)),
    h('button', { class: 'primary wide', disabled: !!busy, onclick: autoAdd }, 'Add to app now'));
}

const thumb = c => c?.startsWith(SE_RAW) ? '/secover/' + c.slice(SE_RAW.length).split('/')[0] : c?.startsWith('https://standardebooks.org/images/covers/') ? '/pic?u=' + encodeURIComponent(c) : c;

// A Standard Ebooks cover in the list, fetched only once its card is near the screen.
const seArt = new Map();
const seSeen = new IntersectionObserver(all => all.filter(x => x.isIntersecting).forEach(async ({ target }) => {
  seSeen.unobserve(target);
  const repo = target.dataset.se;
  try {
    if (!seArt.has(repo)) {
      const r = await fetch(`https://raw.githubusercontent.com/standardebooks/${repo}/HEAD/src/epub/images/cover.svg`, { signal: AbortSignal.timeout(45000) });
      if (!r.ok) return;
      // Sent as plain text, so it is told it is a picture.
      seArt.set(repo, URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'image/svg+xml' })));
    }
    target.replaceWith(h('img', { src: seArt.get(repo), alt: '' }));
  } catch { /* the card keeps its blank space */ }
}), { rootMargin: '300px' });
function sePicture(card, b) {
  const blank = card.querySelector('.blank');
  if (b.se && blank) { blank.dataset.se = b.se; seSeen.observe(blank); }
  return card;
}

function webScreen() {
  const box = h('input', { type: 'search', placeholder: 'Paste any website, or type a book or topic', value: web_.text, oninput: e => { web_.text = e.target.value; } });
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
  const se = h('button', { class: 'primary wide', disabled: web_.loading || !!busy, onclick: () => { web_.source = 'se'; web_.text = ''; web_.size = Math.max(web_.size, 50); findBooks(); } }, '📚 Standard Ebooks with covers');
  return [se, autoCard(), h('button', { class: 'wide', onclick: () => Admin.browser() }, '🌐 Open browser (sign in and download)'),
    h('form', { onsubmit: e => { e.preventDefault(); findBooks(); } }, box,
      choose('Library', web_.source, [['se', 'Standard Ebooks (from GitHub, with covers)'], ['gut', 'Project Gutenberg (classics)'], ['ia', 'Internet Archive (old books)']], v => { web_.source = v; web_.text = ''; findBooks(); }),
      h('div', { class: 'two' }, choose('Show at a time', web_.size, [10, 20, 50, 100, 200, 400, 800, 1000].map(n => [n, n + ' books']), v => { web_.size = +v; if (web_.site === 'web') findBooks(); else if (web_.site === 'ia' && web_.next) findBooks(true); else render(); }),
        choose('Language', web_.lang, [['en', 'English'], ['hi', 'Hindi'], ['fr', 'French'], ['de', 'German'], ['es', 'Spanish'], ['', 'Any']], v => { web_.lang = v; if (web_.list.length) findBooks(); })),
      h('button', { class: 'primary wide', disabled: web_.loading }, web_.loading ? 'Looking…' : 'Find books')),
    web_.loading ? h('p', { class: 'muted', id: 'web-load' }, web_.site === 'gut' && !catalogs.gut ? 'Getting the book list (first time only takes longest)…' : 'Looking…') : null,
    !web_.list.length ? h('p', { class: 'muted' }, 'Pick a library and tap Find books. Only reading books are listed, and books you have added never come back.') : null,
    web_.note ? h('p', { class: 'bad' }, web_.note) : null,
    getting.length ? h('button', { class: 'primary wide', onclick: getNext }, `Get next: ${getting[0].title}`) : null,
    web_.list.length && !web_.loading ? [h('div', { class: 'two' },
      h('button', { disabled: !out.length, onclick: () => { out.forEach(b => all ? web_.picked.delete(b.key) : web_.picked.set(b.key, b)); render(); } }, all ? 'Untick these' : `Tick these ${out.length}`),
      h('button', { onclick: shuffleBooks }, '🔀 Shuffle')), publish_, wait_] : null,
    out.map(b => sePicture(h('label', { class: 'card found' },
      h('input', { type: 'checkbox', class: 'tick', checked: web_.picked.has(b.key), onchange: e => { e.target.checked ? web_.picked.set(b.key, b) : web_.picked.delete(b.key); count(); } }),
      head({ ...b, cover: thumb(b.cover) }, [b.authors.join(', '), b.year, b.language.toUpperCase()].filter(Boolean).join(' · ')),
      seBook_(b) ? h('button', { onclick: e => { e.preventDefault(); getting = [b]; getNext(); } }, 'Get') : null), b))];
}
