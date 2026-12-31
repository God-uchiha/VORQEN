'use strict';
// Books from a pasted link. Only the two open libraries whose rights can be checked:
// Project Gutenberg (marked not in copyright) and old, freely readable books on the Internet Archive.
const PD_UNTIL = new Date().getFullYear() - 96; // published this long ago: public domain in the US
const web_ = { text: '', list: [], next: null, note: '', loading: false, picked: new Set() };

// What the pasted text points at.
function readLink(text) {
  const t = text.trim();
  if (!t) return null;
  if (!/^(https?:\/\/|www\.)|^[\w-]+(\.[\w-]+)+(\/|$)/i.test(t)) return { site: 'gut', query: 'search=' + encodeURIComponent(t) };
  let u;
  try { u = new URL(/^https?:/i.test(t) ? t : 'https://' + t); } catch { return { error: 'That link is not complete.' }; }
  const host = u.hostname.replace(/^(www|m)\./, ''), parts = u.pathname.split('/').filter(Boolean);
  const words = s => String(s || '').replace(/[^\p{L}\p{N} ]+/gu, ' ').trim();
  if (host === 'gutenberg.org') {
    const id = /^\d+$/.test(parts[1]) && ['ebooks', 'files'].includes(parts[0]) ? parts[1] : /\/epub\/(\d+)\//.exec(u.pathname)?.[1];
    if (id) return { site: 'gut', query: 'ids=' + id };
    const q = words(u.searchParams.get('query'));
    if (q) return { site: 'gut', query: 'search=' + encodeURIComponent(q) };
    if (!parts.length || u.pathname.includes('/search') || parts[1] === 'scores') return { site: 'gut', query: 'sort=popular' };
    return { error: 'From Project Gutenberg, paste a book page or a search page, or just type a topic such as poetry.' };
  }
  if (host === 'archive.org') {
    if (parts[0] === 'details' && parts[1]) return { site: 'ia', item: parts[1] };
    const q = words(u.searchParams.get('query'));
    return q ? { site: 'ia', query: q } : { error: 'From the Internet Archive, paste a book, collection or search page.' };
  }
  return { error: 'I can only take books from gutenberg.org and archive.org, where it can be checked that they are free to share. For other books, use Add books with a file you may publish.' };
}

async function webJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error('The library answered with error ' + r.status);
  return r.json();
}
const flipName = n => { const p = String(n).split(', '); return p.length > 1 ? p.slice(1).join(' ') + ' ' + p[0] : String(n); };

function fromGut(b) {
  const f = b.formats || {};
  const find = k => Object.entries(f).find(([type, url]) => type.startsWith(k) && !url.endsWith('.zip'))?.[1]?.replace(/^http:/, 'https:');
  const url = find('application/epub+zip');
  if (b.copyright !== false || !url) return null;
  const subjects = [...(b.bookshelves || []), ...(b.subjects || [])];
  return { key: 'gut-' + b.id, title: b.title.replace(/\s*:?\s*\$b\s*/g, ': ').trim(), authors: (b.authors || []).map(a => flipName(a.name)), language: (b.languages || [])[0] || '',
    cover: find('image/jpeg') || '', subjects, id: b.id, description: (b.summaries || [])[0] || '', url, ext: 'epub', rights: 'public-domain', note: 'Project Gutenberg #' + b.id };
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
  if (link.query) return search(`(${link.query})`);
  const id = link.item.replace(/[^\w.-]/g, '');
  // A details page is one book or a whole collection.
  const one = await search('identifier:' + id);
  return one.list.length ? one : search('collection:' + id);
}

async function findBooks(more) {
  const link = readLink(web_.text);
  if (!link || web_.loading) return;
  if (!more) { web_.list = []; web_.picked.clear(); web_.next = null; }
  web_.note = link.error || '';
  if (link.error) return render();
  web_.loading = true; render();
  try {
    let found = [];
    if (link.site === 'gut') {
      const d = await webJSON(more ? web_.next : 'https://gutendex.com/books/?copyright=false&' + link.query);
      found = d.results.map(fromGut).filter(Boolean); web_.next = d.next?.replace(/^http:/, 'https:') || null;
    } else {
      const page = more ? web_.next : 1;
      const d = await iaPage(link, page);
      found = d.list; web_.next = d.more ? page + 1 : null;
    }
    const have = new Set(web_.list.map(x => x.key));
    web_.list.push(...found.filter(x => !have.has(x.key)));
    if (!web_.list.length) web_.note = link.site === 'ia' ? `No free books from ${PD_UNTIL} or earlier found there.` : 'No free books found there.';
  } catch (e) { web_.note = (e.name === 'TimeoutError' ? 'The library took too long to answer.' : e.message || 'No connection') + ' Try again.'; }
  web_.loading = false; render();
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

// Gutenberg books are listed by their address: nothing is downloaded or uploaded here, so hundreds take seconds.
const LIMIT = 1000; // per tap, so the book list stays quick to load on readers' phones
const linkEntry = b => ({ id: 'vq-' + b.key, sha256: b.key, ext: 'epub', url: b.url, title: b.title, authors: b.authors,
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

// Walks every page of the search and lists all of it.
async function importAll() {
  if (busy || web_.loading) return;
  startLinks('Collecting books…');
  const found = [...web_.list];
  let next = web_.next;
  while (next && found.length < LIMIT && !stopping) {
    note(`Collected ${found.length} books…`, Math.round(found.length * 100 / LIMIT));
    try {
      const d = await webJSON(next);
      found.push(...d.results.map(fromGut).filter(Boolean));
      next = d.next?.replace(/^http:/, 'https:') || null;
    } catch { toast('The library stopped answering. Adding what was collected.'); break; }
  }
  note(`Publishing ${Math.min(found.length, LIMIT)} books…`, 100);
  try {
    const n = await publishLinks(found.slice(0, LIMIT));
    web_.list = found; web_.next = next; web_.picked.clear();
    toast(n ? `${n} books published` : 'All of these are already in the app');
  } catch (e) { toast(e.message); }
  end();
}

// Publishes the ticked books. Archive books are files, so they are downloaded first.
async function takeBooks() {
  const ticked = web_.list.filter(b => web_.picked.has(b.key) && !inApp(b));
  if (!ticked.length || busy) return;
  web_.picked.clear();
  const linked = ticked.filter(b => !b.ia), books = ticked.filter(b => b.ia);
  if (linked.length) {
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
  const sure = added.filter(d => d.rights);
  if (sure.length && !stopping) await publish(sure);
  else if (added.length) toast('Added to Waiting. Check them and choose why you may share them.');
}

function webScreen() {
  const box = h('input', { type: 'search', placeholder: 'Paste a link, or type a book or topic', value: web_.text, oninput: e => { web_.text = e.target.value; } });
  const free = web_.list.filter(b => !inApp(b));
  const button = h('button', { class: 'primary', disabled: !web_.picked.size || !!busy, onclick: takeBooks }, `Publish selected (${web_.picked.size})`);
  const count = () => { button.textContent = `Publish selected (${web_.picked.size})`; button.disabled = !web_.picked.size || !!busy; };
  return [h('form', { onsubmit: e => { e.preventDefault(); findBooks(); } }, box, h('button', { class: 'primary wide', disabled: web_.loading }, web_.loading ? 'Looking… this can take a little while' : 'Find books')),
    h('p', { class: 'muted' }, `Works with gutenberg.org and archive.org. From the Archive, only books printed in ${PD_UNTIL} or earlier are shown.`),
    web_.note ? h('p', { class: 'bad' }, web_.note) : null,
    free.length ? h('div', { class: 'row' }, h('button', { onclick: () => { const all = web_.picked.size === free.length; web_.picked = new Set(all ? [] : free.map(b => b.key)); render(); } }, web_.picked.size === free.length ? 'Clear' : `Select all ${free.length}`), button) : null,
    web_.list.length && !web_.list[0].ia ? h('button', { class: 'primary wide', disabled: !!busy, onclick: importAll }, web_.next ? `Import all (up to ${LIMIT})` : `Import all ${web_.list.length}`) : null,
    web_.list.map(b => {
      const there = inApp(b);
      return h('label', { class: 'card found' + (there ? ' there' : '') },
        h('input', { type: 'checkbox', class: 'tick', disabled: there, checked: web_.picked.has(b.key), onchange: e => { e.target.checked ? web_.picked.add(b.key) : web_.picked.delete(b.key); count(); } }),
        head(b, [there ? '✓ Already in the app' : '', b.authors.join(', '), b.year, b.language.toUpperCase()].filter(Boolean).join(' · ')));
    }),
    web_.next && !web_.loading ? h('button', { class: 'wide', onclick: () => findBooks(true) }, 'Load more') : null];
}
