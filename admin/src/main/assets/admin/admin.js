'use strict';
const view = $('#view');
const DOWNLOADS = 'https://github.com/God-uchiha/VORQEN/releases/download/';
const COVERS = 'https://raw.githubusercontent.com/God-uchiha/VORQEN/main/covers/';
let SLOTS = 1000; // GitHub's limit of files in one release
const RIGHTS = [['', 'Choose why you may share it'], ['public-domain', 'Public domain'], ['cc', 'Creative Commons'], ['open-access', 'Open access'], ['own', 'I wrote it'], ['permission', 'Written permission or licence']];
const CATEGORIES = { 'War & Strategy': /military|strateg|art of war|warfare/i, Fiction: /fiction|novel|stories/i, Mystery: /myster|detective|crime/i, 'Science fiction': /science fiction/i, Fantasy: /fantasy|fairy/i, Romance: /romance|love stor/i, History: /histor/i, Philosophy: /philosoph/i, Poetry: /poetry|poems/i, Biography: /biograph|memoir/i, Science: /^science|physics|biology|mathematic/i, Children: /juvenile|children/i, Business: /business|econom|management/i, 'Self development': /self-help|success|conduct of life/i };

// ---- GitHub, through the native bridge (the page never sees the token) ----
const waiting = new Map();
let nextId = 0;
window.onApi = (id, status, text) => { waiting.get(id)?.done(status, text); waiting.delete(id); };
window.onProgress = (id, pct) => waiting.get(id)?.progress?.(pct);
function call(start, progress) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { progress, done: (status, text) => {
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { /* plain error text */ }
      if (status >= 200 && status < 300) return resolve(data);
      const err = new Error(status === 401 ? 'The key was rejected. Sign in again.' : status === 403 ? 'The key has no permission to write (or GitHub is limiting requests).' : status === 0 ? text || 'No connection' : data?.message || 'GitHub error ' + status);
      err.status = status; reject(err);
    } });
    start(id);
  });
}
const api = (method, path, body) => call(id => Admin.api(id, method, path, body ? JSON.stringify(body) : ''));

const toB64 = s => { const u = new TextEncoder().encode(s); let b = ''; for (let i = 0; i < u.length; i += 32768) b += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(b); };
const fromB64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

async function readShelf() {
  try {
    const f = await api('GET', '/contents/shelf.json?ref=main');
    // Files over 1 MB come without content and are read as a blob.
    const content = f.content || (await api('GET', '/git/blobs/' + f.sha)).content;
    return { sha: f.sha, books: JSON.parse(fromB64(content)).books || [] };
  } catch (e) { if (e.status === 404) return { books: [] }; throw e; }
}
// Pictures live in their own files, so the book list stays small however big the shelf gets.
const stored = new Set();
// All new pictures go up in one commit: one commit per picture made publishing crawl.
async function together(list, many, work) {
  const jobs = [...list];
  let failed;
  await Promise.all(Array.from({ length: many }, async () => {
    while (!failed && jobs.length) await work(jobs.shift()).catch(e => { failed ||= e; });
  }));
  if (failed) throw failed;
}
async function addPictures(pictures) {
  if (!pictures.size) return;
  const tree = [];
  await together(pictures, 4, async ([name, data]) => {
    const { sha } = await api('POST', '/git/blobs', { content: data, encoding: 'base64' });
    tree.push({ path: 'covers/' + name, mode: '100644', type: 'blob', sha });
  });
  for (let i = 0; ; i++) {
    const head = (await api('GET', '/git/ref/heads/main')).object.sha;
    const base = (await api('GET', '/git/commits/' + head)).tree.sha;
    const made = await api('POST', '/git/trees', { base_tree: base, tree });
    const commit = await api('POST', '/git/commits', { message: `Shelf: ${tree.length} pictures`, tree: made.sha, parents: [head] });
    try { await api('PATCH', '/git/refs/heads/main', { sha: commit.sha }); break; }
    catch (e) { if (i >= 2 || (e.status !== 409 && e.status !== 422)) throw e; } // someone else wrote in between
  }
  pictures.forEach((data, name) => stored.add(name));
}
async function externalise(books) {
  const out = [], pictures = new Map();
  for (const b of books) {
    const next = { ...b };
    for (const key of ['cover', 'back', 'spine']) {
      const data = /^data:image\/jpeg;base64,(.+)$/.exec(next[key] || '')?.[1];
      if (!data) continue;
      const print = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data)))].slice(0, 6).map(x => x.toString(16).padStart(2, '0')).join('');
      // The name carries the picture's fingerprint, so a changed picture gets a new address.
      const name = `${b.sha256}-${key}-${print}.jpg`;
      if (!stored.has(name)) pictures.set(name, data);
      next[key] = COVERS + name;
    }
    out.push(next);
  }
  await addPictures(pictures);
  return out;
}
async function deletePictures(books) {
  for (const url of books.flatMap(b => [b.cover, b.back, b.spine])) {
    if (!url?.startsWith(COVERS)) continue;
    const name = url.slice(COVERS.length);
    try {
      const file = await api('GET', `/contents/covers/${name}?ref=main`);
      await api('DELETE', '/contents/covers/' + name, { message: 'Shelf: remove picture', branch: 'main', sha: file.sha });
      stored.delete(name);
    } catch (e) { if (e.status !== 404) throw e; }
  }
}
// Read, change, write; retry if someone else wrote in between.
async function changeShelf(message, change) {
  for (let i = 0; ; i++) {
    const { sha, books } = await readShelf();
    const next = await externalise(change(books));
    try {
      await api('PUT', '/contents/shelf.json', { message, branch: 'main', sha, content: toB64(JSON.stringify({ version: 1, books: next })) });
      return next;
    } catch (e) { if (i >= 2 || (e.status !== 409 && e.status !== 422)) throw e; }
  }
}
// Files are spread over releases named shelf, shelf-2, shelf-3 … A new one starts when the last is full.
const number = tag => +(/^shelf(?:-(\d+))?$/.exec(tag)?.[1] || (tag === 'shelf' ? 1 : 0));
// GitHub lists a release's files 100 at a time.
async function allAssets(rel) {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const part = await api('GET', `/releases/${rel}/assets?per_page=100&page=${page}`);
    all.push(...part);
    if (part.length < 100) break;
  }
  return all;
}
async function shelves() {
  const list = [];
  for (let page = 1; page <= 10; page++) {
    const part = await api('GET', `/releases?per_page=100&page=${page}`);
    list.push(...part.filter(r => number(r.tag_name)));
    if (part.length < 100) break;
  }
  list.sort((a, b) => number(a.tag_name) - number(b.tag_name));
  const files = new Map();
  for (const r of list) {
    const assets = await allAssets(r.id);
    r.count = assets.length;
    assets.forEach(a => files.set(a.name, { ...a, rel: r }));
  }
  return { list, files };
}
// The release with room for one book in all three formats.
async function room(store) {
  const last = store.list.at(-1);
  if (last && last.count + (last.coming || 0) + 3 <= SLOTS) return last;
  const n = last ? number(last.tag_name) + 1 : 1, tag = n === 1 ? 'shelf' : 'shelf-' + n;
  const made = await api('POST', '/releases', { tag_name: tag, name: n === 1 ? 'VORQEN Shelf' : `VORQEN Shelf ${n}`, body: 'Book files published with VORQEN Admin.' });
  const rel = { id: made.id, tag_name: tag, count: 0 };
  store.list.push(rel);
  return rel;
}

// ---- drafts, kept on the phone so closing the app loses nothing ----
let drafts = [], shelf = [], tab = 'books', custom = [], busy = null, stopping = false, query = '', only = '', shown = 30;
const open = new Set(), chosen = new Set();
const db = new Promise((resolve, reject) => {
  const r = indexedDB.open('vorqen-admin', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kept');
  r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
});
const kept = async (mode, run) => {
  const t = (await db).transaction('kept', mode);
  return new Promise((resolve, reject) => { const r = run(t.objectStore('kept')); t.oncomplete = () => resolve(r.result); t.onerror = () => reject(t.error); });
};
let saving = 0;
const writeDrafts = () => kept('readwrite', o => { o.put(custom, 'categories'); return o.put(drafts, 'drafts'); }).catch(() => {});
const save = () => { clearTimeout(saving); saving = setTimeout(writeDrafts, 300); };
async function restore() {
  const list = await kept('readonly', o => o.get('drafts')).catch(() => null);
  custom = await kept('readonly', o => o.get('categories')).catch(() => null) || [];
  drafts = (list || []).filter(d => d.link || !Admin.has || Admin.has(d.id));
}
const split = text => String(text || '').split(',').map(x => x.trim()).filter(Boolean);
const known = () => [...new Set([...Object.keys(CATEGORIES), ...custom, ...shelf.flatMap(b => b.categories)])];
// The two categories the book's subjects point to most, strongest first. The first one is its shelf in VORQEN.
const guessCategory = (subjects, title = '') => {
  const all = subjects.map(s => s.replace(/non.?fiction/ig, ''));
  const score = known().map(k => {
    const re = CATEGORIES[k], has = s => re ? re.test(s) : s.toLowerCase().includes(k.toLowerCase());
    return [k, all.filter(has).length + (has(title) ? 3 : 0)];
  }).filter(x => x[1]);
  score.sort((a, b) => (a[0] === 'Fiction') - (b[0] === 'Fiction') || b[1] - a[1]);
  return score.slice(0, 2).map(x => x[0]).join(', ');
};
// Drawn through a picture element, which also reads SVG covers.
const drawable = blob => createImageBitmap(blob).catch(() => new Promise((resolve, reject) => {
  const img = new Image(), url = URL.createObjectURL(blob);
  img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not a picture')); };
  img.src = url;
}));
async function shrink(blob) {
  const img = await drawable(blob), from = img.width || 420, tall = img.height || 630, // A drawing with no stated size reports a tiny one, but stays sharp at any size.
    w = /svg/.test(blob.type) ? 840 : Math.min(840, from);
  const c = h('canvas', { width: w, height: Math.round(tall * w / from) });
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);
}
async function lookUp(d, chosen) {
  try { d.info = await Autofill.fill(d, guessCategory, chosen) ? (d.guessedEdition ? 'Details filled. ISBN and publisher are from one edition, so check they match yours.' : 'Details filled. Check them before you publish.') : d.options?.length ? 'Which book is it? Tap one below.' : 'Not found online. Type the book name in Title, then tap Fill details.'; }
  catch { d.info = 'Could not look it up. Check your internet, then tap Fill details.'; }
}
// A picture that will not load leaves a plain space, not a broken-image sign.
document.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
// A book that brought no picture gets Project Gutenberg's cover for the same book and writer,
// or else one drawn here from its title.
let gutTitles;
async function spareCover(title, author) {
  const words = plainWords(author).split(' ').filter(w => w.length > 2);
  if (words.length) try {
    if (!gutTitles) {
      const all = await loadCatalog();
      gutTitles = new Map();
      for (const r of all) { const k = titleKey(r.title); if (!gutTitles.has(k)) gutTitles.set(k, []); gutTitles.get(k).push(r); }
    }
    const r = gutTitles.get(titleKey(title))?.find(x => { const who = plainWords(x.authors); return words.some(w => who.includes(w)); });
    const url = r && fromRow(r).cover;
    // Not every book there has a picture that loads.
    if (url && await new Promise(done => { const i = new Image(); i.onload = () => done(true); i.onerror = () => done(false); i.src = url; setTimeout(done, 8000, false); })) return url;
  } catch { /* no book list: draw one */ }
  return drawCover(title, author);
}
function drawCover(title, author) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = 280; c.height = 420;
  const hue = [...String(title)].reduce((n, x) => (n * 31 + x.codePointAt(0)) % 360, 7);
  const shade = g.createLinearGradient(0, 0, 280, 420);
  shade.addColorStop(0, `hsl(${hue} 38% 30%)`); shade.addColorStop(1, `hsl(${(hue + 40) % 360} 42% 13%)`);
  g.fillStyle = shade; g.fillRect(0, 0, 280, 420);
  g.strokeStyle = '#d9b56a'; g.lineWidth = 2; g.strokeRect(16, 16, 248, 388);
  g.textAlign = 'center';
  const lines = (text, size, y, most, colour) => {
    g.font = `${size}px serif`; g.fillStyle = colour;
    const out = [''];
    for (const word of String(text).split(/\s+/)) {
      const last = out[out.length - 1], next = last ? last + ' ' + word : word;
      if (last && g.measureText(next).width > 220) out.push(word); else out[out.length - 1] = next;
    }
    out.slice(0, most).forEach((line, i) => g.fillText(line, 140, y + i * size * 1.25, 224));
  };
  lines(title, 30, 100, 6, '#f6edd9');
  lines(author || '', 17, 350, 2, '#d9b56a');
  return c.toDataURL('image/jpeg', 0.85);
}
// Books that were already waiting when this version arrived.
async function coverWaiting() {
  for (const d of drafts.filter(x => !x.cover)) d.cover = await spareCover(d.title, d.author);
  save(); render();
}
// Some sites put the same bare title page on every book. Those get a published copy's picture instead.
const artDone = new Set(JSON.parse(localStorage.getItem('vq-art') || '[]'));
const bareArt = b => /better gutenberg/i.test(b.publisher || '') && !artDone.has(b.sha256 || b.id);
async function realCover(title, author) {
  try { const art = await Autofill.art(title, author); if (art) return art; } catch { /* offline or busy: use the next best */ }
  return spareCover(title, author);
}
// Three at a time, so a big import does not take all day.
async function eachCover(list, use) {
  const jobs = [...list];
  let done = 0;
  await Promise.all([0, 1, 2].map(async () => {
    for (let b; !stopping && (b = jobs.shift());) {
      await use(b);
      note(`Getting covers: ${++done} of ${list.length}`, Math.round(done * 100 / list.length));
    }
  }));
}
const artRemember = ids => { ids.forEach(id => artDone.add(id)); try { localStorage.setItem('vq-art', JSON.stringify([...artDone])); } catch { /* asked again next time */ } };
async function waitingArt() {
  const poor = drafts.filter(bareArt);
  if (!poor.length || busy) return;
  begin('Getting covers…');
  await eachCover(poor, async d => { d.cover = await realCover(d.title, d.author); artRemember([d.id]); save(); });
  end();
}
async function publishedArt() {
  const poor = shelf.filter(bareArt);
  begin('Getting covers…');
  const made = new Map(), taken = [];
  try {
    await eachCover(poor, async b => { made.set(b.id, await realCover(b.title, b.authors.join(' '))); taken.push(b); });
    const stored = await externalise(taken.map(b => ({ sha256: b.sha256, cover: made.get(b.id) })));
    taken.forEach((b, i) => made.set(b.id, stored[i].cover));
    await changeMany(`Shelf: ${made.size} new covers`, list => list.map(x => made.has(x.id) ? { ...x, cover: made.get(x.id) } : x), 'Covers changed');
    artRemember(taken.map(b => b.sha256));
  } catch (e) { toast(e.message); }
  end();
  tab = 'books'; render();
}
async function addMissingCovers() {
  const bare = shelf.filter(b => !b.cover);
  begin('Making covers…');
  const made = new Map();
  try {
    for (const [i, b] of bare.entries()) {
      if (stopping) break;
      note(`Cover ${i + 1} of ${bare.length}: ${b.title}`, Math.round(i * 100 / bare.length));
      made.set(b.id, (await externalise([{ sha256: b.sha256, cover: await spareCover(b.title, b.authors.join(' ')) }]))[0].cover);
    }
    const n = made.size;
    await changeMany(`Shelf: add ${n} covers`, list => list.map(x => !x.cover && made.has(x.id) ? { ...x, cover: made.get(x.id) } : x), 'Covers added');
  } catch (e) { toast(e.message); }
  end();
  tab = 'books'; render();
}
async function findCover(d) {
  try {
    const bytes = await (await fetch('/files/' + d.id)).arrayBuffer();
    if (d.ext === 'epub') { const art = await (await Epub.load(bytes)).cover(); if (art) d.cover = await shrink(art); }
    else if (d.ext === 'pdf' && d.size < 80e6) { const art = await Convert.covers(new Uint8Array(bytes)); d.cover = art.cover || art.first || ''; }
  } catch { /* published without a picture */ }
}
async function describe(file, info) {
  const d = { ...file, title: Autofill.fromName(file.name), fromName: true, author: '', category: '', language: '', year: '', isbn: '', publisher: '', description: '', cover: '', rights: '', note: '' };
  if (file.ext === 'epub' && file.size < 150e6) try {
    const book = await Epub.load(await (await fetch('/files/' + file.id)).arrayBuffer());
    const m = book.meta || {};
    Object.assign(d, Autofill.rights(m), { fromName: !book.title?.trim(), title: book.title?.trim() || d.title, author: book.author?.trim() || '', language: m.language || '', year: (/\d{4}/.exec(m.date || '') || [''])[0], isbn: m.isbn || '', publisher: m.publisher || '', description: (m.description || '').replace(/<[^>]*>/g, '').slice(0, 1500), category: guessCategory(m.subjects || [], book.title || '') });
    const art = await book.cover();
    if (art) d.cover = await shrink(art).catch(() => '');
  } catch (e) { d.error = e.message; }
  if (info) {
    // A library already told us what this is, which beats guessing.
    Object.assign(d, { fromName: false, title: info.title, author: info.authors.join(', '), language: lang2(info.language) || d.language, year: info.year || d.year,
      description: info.description || d.description, category: guessCategory(info.subjects, info.title) || d.category, rights: info.rights || d.rights, note: info.note || d.note,
      info: info.rights ? '' : 'From the Internet Archive. Check the book really is this old, then choose why you may share it.' });
  } else if (!file.bulk) await lookUp(d); // looking each one up online is what made big imports crawl
  if (file.ext === 'pdf' && file.size < 80e6) try {
    const art = await Convert.covers(new Uint8Array(await (await fetch('/files/' + file.id)).arrayBuffer()));
    // The pages of this very file beat a picture found online.
    if (art.cover) d.cover = art.cover;
    // A plain first page is still better than no picture.
    else if (!d.cover && art.first) d.cover = art.first;
    if (art.back) d.back = art.back;
  } catch { /* a PDF that will not open keeps whatever was found online */ }
  return d;
}
window.onPickError = msg => toast(msg);
const note = (text, part) => {
  if (!busy) return;
  busy.text = text; if (part !== undefined) busy.part = part;
  const t = $('#busy-text'), b = $('#busy-bar');
  if (t) t.textContent = busy.text;
  if (b) b.value = busy.part;
};
function begin(text) { busy = { text, part: 0 }; stopping = false; Admin.awake?.(true); tab = 'add'; render(); }
let holding = false; // a long run keeps going between its groups
function end() { busy = null; if (!holding) Admin.awake?.(false); writeDrafts(); render(); }
window.onCopying = (n, of) => { if (!busy) begin(''); note(`Copying file ${n} of ${of}…`, 0); };

// The same book under a slightly different file or title is still the same book.
const plainWords = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const titleKey = t => {
  const volume = /\b(vol|volume|part|book|tome)\b\W*([0-9ivxl]+)\b/i.test(t);
  return plainWords(volume ? t : String(t).split(/[:;(\[]| - /)[0]).replace(/^(the|a|an) /, '');
};
const LANG2 = { eng: 'en', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', por: 'pt', chi: 'zh', zho: 'zh', jpn: 'ja', hin: 'hi', english: 'en', french: 'fr', german: 'de' };
const lang2 = l => { const k = String(l || '').toLowerCase(); return LANG2[k] || k.slice(0, 2); };
// One writer, spelled differently by different libraries.
const SPELLINGS = { sunzi: 'sun tzu', 'sun zi': 'sun tzu', dostoyevsky: 'dostoevsky', chekov: 'chekhov', tolstoi: 'tolstoy' };
const nameWords = authors => Object.entries(SPELLINGS).reduce((n, [from, to]) => n.replace(new RegExp('\\b' + from + '\\b', 'g'), to), plainWords((authors || []).join(' ')));
// "Sun Tzu on the Art of War" is The Art of War.
const workKey = (book, names) => {
  const on = /^(.{2,40}?) on (the .+)$/i.exec(String(book.title));
  return titleKey(on && plainWords(on[1]).split(' ').some(w => w.length > 2 && names.includes(w)) ? on[2] : book.title);
};
function sameBook(a, b) {
  const x = nameWords(a.authors), y = nameWords(b.authors), names = (x + ' ' + y).split(' ');
  if (!workKey(a, names) || workKey(a, names) !== workKey(b, names)) return false;
  if (a.language && b.language && lang2(a.language) !== lang2(b.language)) return false;
  const one = x, two = y.split(' ');
  return !one || !two[0] || one.split(' ').some(w => w.length > 2 && two.includes(w));
}
const asBook = d => ({ title: d.title, authors: d.authors || split(d.author), language: d.language });
const inApp = b => shelf.find(s => sameBook(s, asBook(b)));
const twin = d => shelf.find(s => s.sha256 !== d.id && sameBook(s, asBook(d)));
const queue = [];
let reading = false;
window.onPicked = async files => {
  if (files.length > 10) files.forEach(f => f.bulk = true);
  queue.push(...files);
  if (reading) return;
  reading = true;
  const added = [];
  tab = 'add'; // new files show up where they land
  begin('Reading the books…');
  let done = 0;
  while (queue.length && !stopping) {
    const f = queue.shift();
    note(`Reading ${++done} of ${done + queue.length}: ${f.name}`, Math.round(done * 100 / (done + queue.length)));
    const there = shelf.find(b => b.sha256 === f.id);
    if (there && !(there.ext === 'pdf' && !there.files)) { toast(f.name + ' is already published'); Admin.discard(f.id); continue; }
    if (drafts.some(d => d.id === f.id)) continue;
    if (there) {
      // Published before EPUB and TXT existed: publishing it again adds them.
      drafts.push({ ...f, ...there, id: f.id, author: there.authors.join(', '), category: there.categories.join(', '), info: 'Already on your shelf as PDF only. Tap Publish to add EPUB and TXT.' });
      save();
      continue;
    }
    const d = await describe(f);
    if (!d.cover) d.cover = await spareCover(d.title, d.author);
    if (twin(d)) d.info = 'This book is already in the app, so it will not be published again.';
    drafts.push(d);
    added.push(d);
    save();
  }
  queue.splice(0).forEach(f => Admin.discard(f.id));
  reading = false;
  if (drafts.length === 1) open.add(drafts[0].id);
  end();
  await waitingArt();
  await gotBooks(added);
};

const ready = d => d.title.trim() && d.rights;
// Sends one file. An earlier complete copy is kept; anything else with that name is replaced.
async function send(store, home, name, fileId, size, progress, keep = true) {
  const old = store.files.get(name);
  if (old && keep && old.size === size && old.state === 'uploaded') return { name, url: DOWNLOADS + old.rel.tag_name + '/' + name };
  if (old) { await api('DELETE', '/releases/assets/' + old.id); old.rel.count--; store.files.delete(name); }
  const put = () => call(id => Admin.upload(id, fileId, String(home.id), name), progress);
  try { await put(); }
  catch (e) {
    if (e.status !== 422) throw e;
    // An interrupted attempt left a file behind that was not listed yet.
    const left = (await allAssets(home.id)).find(a => a.name === name);
    if (!left) throw e;
    if (!keep || left.size !== size || left.state !== 'uploaded') { await api('DELETE', '/releases/assets/' + left.id); await put(); }
  }
  home.count++;
  return { name, url: DOWNLOADS + home.tag_name + '/' + name };
}
// A PDF also goes up as EPUB and TXT, so readers can choose.
const hex = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
const base64 = blob => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
async function editions(d, store, home, progress) {
  if (d.ext !== 'pdf' || d.size > 80e6) return [];
  let made;
  try { made = await Convert.make(d, new Uint8Array(await (await fetch('/files/' + d.id)).arrayBuffer()), p => progress(p * 100)); }
  catch { d.warning = 'could not be read'; return []; }
  if (!made.length) d.warning = 'holds scanned pictures, not text';
  const out = [];
  for (const { ext, blob } of made) {
    const sha = await hex(blob);
    if (!Admin.put(sha, await base64(blob))) throw new Error('This phone is out of space');
    const { url } = await send(store, home, `${d.id}.${ext}`, sha, blob.size, progress, false);
    Admin.discard(sha);
    out.push({ ext, size: blob.size, url, sha256: sha });
  }
  return out;
}
const entryFor = (d, url, extra) => ({ id: 'vq-' + d.id.slice(0, 24), sha256: d.id, ext: d.ext, size: d.size, url, files: extra.length ? extra : undefined, title: d.title.trim(), authors: split(d.author),
  categories: split(d.category), language: d.language, year: +d.year || undefined, isbn: d.isbn, publisher: d.publisher, description: d.description, cover: d.cover, back: d.back || undefined, spine: d.spine || undefined, rights: d.rights, note: d.note, added: d.added || Date.now() });

// Upload one by one; list them ten at a time, so a stop or a dropped connection keeps what is already done.
async function publish(list) {
  const taking = [];
  list.forEach(d => {
    d.error = !d.title.trim() ? 'Add a title' : !d.rights ? 'Choose why you may share this book' : '';
    d.twin = false;
    if (d.error) return;
    if (!d.anyway && (twin(d) || taking.some(x => sameBook(asBook(x), asBook(d))))) { d.twin = true; d.error = 'Already in the app, so it was not published.'; return; }
    taking.push(d);
  });
  const todo = taking;
  if (!todo.length) { if (list.some(d => d.twin)) toast('Already in the app'); return render(); }
  begin('Connecting…');
  let published = 0, batch = [];
  const warnings = [];
  const commitNow = async () => {
    const taken = batch.splice(0);
    if (!taken.length) return;
    const ids = new Set(taken.map(x => x.entry.sha256));
    try {
      shelf = await changeShelf(taken.length === 1 ? 'Shelf: add ' + taken[0].entry.title : `Shelf: add ${taken.length} books`, l => [...taken.map(x => x.entry), ...l.filter(b => !ids.has(b.sha256))]);
    } catch (e) { batch.unshift(...taken); throw e; }
    taken.forEach(x => { Admin.discard(x.d.id); chosen.delete(x.d.id); });
    sharpRemember(taken.map(x => x.d.id));
    const gone = new Set(taken.map(x => x.d)); drafts = drafts.filter(d => !gone.has(d));
    published += taken.length;
    await writeDrafts();
  };
  // Listing never runs twice at once, however many books are going up.
  let listing = Promise.resolve();
  const commit = () => listing = listing.catch(() => {}).then(commitNow);
  try {
    let store = null, finding = Promise.resolve(), done = 0;
    const place = () => finding = finding.then(async () => { store ||= await shelves(); const home = await room(store); home.coming = (home.coming || 0) + 1; return home; });
    const one = async d => {
      if (stopping) return;
      const text = () => `Publishing ${done} of ${todo.length} done`;
      note(text(), Math.round(done * 100 / todo.length));
      try {
        if (d.link) { batch.push({ d, entry: entryFor(d, d.url, []) }); done++; return; }
        if (!d.cover) await findCover(d);
        if (!d.cover) d.cover = await spareCover(d.title, d.author);
        const home = await place();
        let url, extra;
        try {
          ({ url } = await send(store, home, `${d.id}.${d.ext}`, d.id, d.size, () => {}));
          extra = await editions(d, store, home, p => note(`Converting ${d.title}`, Math.round(p)));
        } finally { home.coming--; }
        if (d.warning) warnings.push(`${d.title}: PDF only, it ${d.warning}.`);
        batch.push({ d, entry: entryFor(d, url, extra) });
        done++;
        note(text(), Math.round(done * 100 / todo.length));
      }
      catch (e) {
        d.error = e.message;
        if ([0, 401, 403].includes(e.status)) throw e; // the rest would fail the same way
      }
      if (batch.filter(x => !x.d.link).length >= 10) await commit();
    };
    // PDFs are converted on the phone, so those go one by one.
    await together(todo, todo.some(d => d.ext === 'pdf') ? 1 : 4, one);
    await commit();
  } catch (e) {
    await commit().catch(() => {});
    toast(e.message);
  }
  if (published) toast(warnings[0] || (published === 1 ? 'Published' : `${published} books published`));
  end();
}

// Covers published before were small; Standard Ebooks ones can be made again from their source.
const sharp = new Set(JSON.parse(localStorage.getItem('vq-sharp2') || '[]'));
function sharpRemember(ids) { ids.forEach(id => sharp.add(id)); try { localStorage.setItem('vq-sharp2', JSON.stringify([...sharp])); } catch { /* asked again next time */ } }
const blurred = () => shelf.filter(b => b.publisher === 'Standard Ebooks' && b.cover?.includes('/covers/') && !sharp.has(b.sha256));
async function sharpen() {
  const poor = blurred();
  begin('Getting sharp covers…');
  const made = new Map(), taken = [];
  try {
    const list = await loadSe();
    await eachCover(poor, async b => {
      const source = list.find(x => titleKey(x.title) === titleKey(b.title) && sameBook(asBook(x), { title: b.title, authors: b.authors, language: x.language }));
      if (!source) return;
      try {
        const r = await fetch(`https://raw.githubusercontent.com/standardebooks/${source.se}/HEAD/src/epub/images/cover.svg`, { signal: AbortSignal.timeout(45000) });
        if (!r.ok) return;
        made.set(b.id, await shrink(new Blob([await r.arrayBuffer()], { type: 'image/svg+xml' })));
        taken.push(b);
      } catch { /* this one stays as it is */ }
    });
    const stored_ = await externalise(taken.map(b => ({ sha256: b.sha256, cover: made.get(b.id) })));
    taken.forEach((b, i) => made.set(b.id, stored_[i].cover));
    if (made.size) await changeMany(`Shelf: ${made.size} sharper covers`, l => l.map(x => made.has(x.id) ? { ...x, cover: made.get(x.id), year: undefined } : x), `${made.size} covers sharpened`);
    else toast('No covers could be fetched. Try again later.');
    sharpRemember(taken.map(b => b.sha256));
  } catch (e) { toast(e.message); }
  end();
  tab = 'books'; render();
}

async function changeMany(message, change, done) {
  try { shelf = await changeShelf(message, change); chosen.clear(); toast(done); } catch (e) { toast(e.message); }
  render();
}
async function remove(books) {
  const ids = new Set(books.map(b => b.id));
  try {
    shelf = await changeShelf(`Shelf: remove ${books.length === 1 ? books[0].title : books.length + ' books'}`, l => l.filter(x => !ids.has(x.id)));
    const { files } = await shelves();
    for (const b of books) {
      for (const [name, asset] of files) if (name.startsWith(b.sha256 + '.')) await api('DELETE', '/releases/assets/' + asset.id);
    }
    await deletePictures(books);
    chosen.clear(); toast('Removed from the shelf');
  } catch (e) { toast(e.message); }
  render();
}

// ---- screens ----
const field = (obj, key, label, tag = 'input', extra = {}) => h('label', {}, label, h(tag, { value: obj[key] ?? '', oninput: e => { obj[key] = e.target.value; save(); }, ...extra }));
const head = (b, extra) => h('div', { class: 'head' }, b.cover ? h('img', { src: thumb(b.cover), alt: '', loading: 'lazy' }) : h('span', { class: 'blank' }), h('div', {}, h('b', {}, b.title), h('small', { class: 'muted' }, extra)));
function categories(b) {
  const input = field(b, 'category', 'Categories (the first one is its shelf)'), box = h('div', { class: 'chips' });
  const draw = () => fill(box, known().map(k => h('button', { class: split(b.category).includes(k) ? 'primary' : '', onclick: () => {
    const list = split(b.category);
    b.category = (list.includes(k) ? list.filter(x => x !== k) : [...list, k]).join(', ');
    input.querySelector('input').value = b.category; save(); draw();
  } }, k)));
  draw();
  return [input, box];
}
const form = b => [field(b, 'title', 'Title'), field(b, 'author', 'Author'), categories(b), field(b, 'language', 'Language code, such as en or hi'), field(b, 'year', 'Year', 'input', { inputMode: 'numeric' }), field(b, 'isbn', 'ISBN'), field(b, 'publisher', 'Publisher'), field(b, 'description', 'Description', 'textarea')];
const rightsFields = (b, changed) => [h('label', {}, 'Right to share', h('select', { onchange: e => { b.rights = e.target.value; save(); changed?.(); } }, RIGHTS.map(([v, l]) => h('option', { value: v, selected: b.rights === v }, l))))];

// Photos of the real covers and spine. Without the back and spine VORQEN designs both from the front.
let photoWaiting = null;
window.onImage = data => { const done = photoWaiting; photoWaiting = null; done?.(data); };
// Every slot shows what readers will get: a real picture, or the design VORQEN makes from the front.
const photos = b => {
  const slots = h('div', { class: 'slots' });
  const draw = () => fill(slots, [['cover', 'Front'], ['back', 'Back'], ['spine', 'Spine']].map(([key, label]) => {
    const auto = !b[key] && key !== 'cover' && b.cover;
    const picture = b[key] ? h('img', { src: b[key], alt: '' }) : auto ? h('img', { src: b.cover, alt: '', class: 'auto' }) : h('span', {}, 'No picture');
    return h('div', { class: 'slot ' + key }, h('div', { class: 'art' }, picture), h('small', {}, label), h('small', { class: 'muted' }, b[key] ? 'Real' : auto ? 'Automatic' : 'Empty'),
      h('button', { 'aria-label': (b[key] ? 'Remove the ' : 'Add a photo of the ') + label.toLowerCase(), onclick: () => {
        if (b[key]) { b[key] = ''; save(); return draw(); }
        photoWaiting = data => { b[key] = data; save(); draw(); };
        Admin.pickImage();
      } }, b[key] ? 'Remove' : 'Add photo'));
  }));
  draw();
  return slots;
};
const tick = (id, redraw) => h('input', { type: 'checkbox', class: 'tick', 'aria-label': 'Select', checked: chosen.has(id), onchange: e => { e.target.checked ? chosen.add(id) : chosen.delete(id); redraw(); } });
const armed = (label, again, run, cls = '') => {
  let sure = false;
  return h('button', { class: cls, onclick: e => { if (!sure) { sure = true; e.target.textContent = again; return; } run(); } }, label);
};
const toggle = id => { open.has(id) ? open.delete(id) : open.add(id); render(); };

function draftCard(d) {
  const picks = (d.options || []).map(o => h('button', { class: 'wide', onclick: async ev => { ev.target.disabled = true; await lookUp(d, o); save(); render(); } },
    [o.title, o.author_name?.[0], o.first_publish_year].filter(Boolean).join(' · ')));
  const more = open.has(d.id);
  return h('div', { class: 'card draft' }, h('div', { class: 'top' }, tick(d.id, render), head(d, [d.author, d.category, d.ext.toUpperCase(), d.link ? 'Gutenberg link' : fmtBytes(d.size)].filter(Boolean).join(' · '))),
    d.error || d.info ? h('p', { class: d.error ? 'bad' : 'muted' }, d.error || d.info) : null,
    picks.length ? picks : null,
    d.twin ? h('button', { class: 'wide', onclick: () => { d.anyway = true; publish([d]); } }, 'It is a different edition: publish anyway') : null,
    rightsFields(d, render),
    more ? [form(d), photos(d), h('button', { class: 'wide', onclick: async ev => { ev.target.disabled = true; ev.target.textContent = 'Looking up…'; d.fromName = false; await lookUp(d); save(); render(); } }, 'Fill details')] : null,
    h('div', { class: 'row' }, h('button', { onclick: () => toggle(d.id) }, more ? 'Hide details' : 'Details'),
      h('button', { disabled: !!busy, onclick: () => { Admin.discard(d.id); drafts = drafts.filter(x => x !== d); chosen.delete(d.id); save(); render(); } }, 'Reject'),
      h('button', { class: 'primary', disabled: !!busy, onclick: () => publish([d]) }, 'Publish')));
}

function bookCard(b) {
  const card = h('div', { class: 'card' }, h('div', { class: 'top' }, tick(b.id, render), head(b, [b.authors.join(', '), b.categories.join(', '), b.ext.toUpperCase()].filter(Boolean).join(' · '))));
  const edit = () => {
    const e = { ...b, author: b.authors.join(', '), category: b.categories.join(', ') };
    fill(card, head(b, 'Editing'), form(e), photos(e), rightsFields(e), h('div', { class: 'row' }, h('button', { onclick: render }, 'Cancel'), h('button', { class: 'primary', onclick: () => {
      if (!e.title.trim() || !e.rights) return toast('Title and right to share are needed');
      const { author, category, ...rest } = e;
      const next = { ...rest, year: +e.year || undefined, authors: split(author), categories: split(category) };
      changeMany('Shelf: edit ' + next.title, l => l.map(x => x.id === b.id ? next : x), 'Saved');
    } }, 'Save')));
  };
  card.append(h('div', { class: 'row' }, h('button', { onclick: edit }, 'Edit'), armed('Unpublish', 'Tap again to remove', () => remove([b]))));
  return card;
}

// Move every selected book to one category in a single step.
function moveBar(list, apply) {
  const picked = list.filter(x => chosen.has(x.id));
  if (!list.length) return null;
  const select = h('select', { 'aria-label': 'Move selected to category', onchange: e => e.target.value && apply(picked, e.target.value) }, h('option', { value: '' }, 'Move to category…'), known().map(k => h('option', { value: k }, k)));
  return h('div', { class: 'card bulk' }, h('div', { class: 'row' },
    h('button', { onclick: () => { const all = picked.length === list.length; list.forEach(x => all ? chosen.delete(x.id) : chosen.add(x.id)); render(); } }, picked.length === list.length ? 'Clear selection' : `Select all ${list.length}`)),
    picked.length ? [h('p', { class: 'muted' }, `${picked.length} selected`), select] : null);
}
const more = list => list.length > shown ? h('button', { class: 'wide', onclick: () => { shown += 30; render(); } }, `Show more (${list.length - shown} left)`) : null;

function waiting_() {
  if (!drafts.length) return h('p', { class: 'muted' }, 'Nothing waiting.');
  const good = drafts.filter(ready), picked = drafts.filter(d => chosen.has(d.id));
  return [
    h('button', { class: 'primary wide', disabled: !!busy || !good.length, onclick: () => publish(good) }, `Publish all ready (${good.length})`),
    good.length < drafts.length ? h('p', { class: 'muted' }, `${drafts.length - good.length} still need a right to share. Books whose files prove it are marked already.`) : null,
    moveBar(drafts, (list, k) => { list.forEach(d => { d.category = [k, ...split(d.category).filter(x => x !== k)].join(', '); }); chosen.clear(); save(); render(); }),
    picked.length && !busy ? armed(`Reject ${picked.length} selected`, 'Tap again to reject', () => { picked.forEach(d => Admin.discard(d.id)); drafts = drafts.filter(d => !chosen.has(d.id)); chosen.clear(); save(); render(); }, 'wide') : null,
    drafts.slice(0, shown).map(draftCard), more(drafts)];
}

function published() {
  if (!shelf.length) return h('p', { class: 'muted' }, 'No books yet.');
  const results = h('div');
  const draw = () => {
    const q = query.trim().toLowerCase();
    const list = shelf.filter(b => (!only || b.categories.includes(only)) && (!q || `${b.title} ${b.authors.join(' ')} ${b.isbn || ''}`.toLowerCase().includes(q)));
    const picked = list.filter(b => chosen.has(b.id));
    fill(results,
      moveBar(list, (books, k) => { const ids = new Set(books.map(b => b.id)); changeMany(`Shelf: move ${ids.size} books to ${k}`, l => l.map(x => ids.has(x.id) ? { ...x, categories: [k, ...x.categories.filter(c => c !== k)] } : x), 'Moved'); }),
      picked.length ? armed(`Unpublish ${picked.length} selected`, 'Tap again to remove', () => remove(picked), 'wide') : null,
      list.length ? list.slice(0, shown).map(bookCard) : h('p', { class: 'muted' }, 'No book matches.'), more(list));
  };
  draw();
  const bare = shelf.filter(b => !b.cover).length;
  const poor = shelf.filter(bareArt).length;
  return [poor ? h('button', { class: 'primary wide', disabled: !!busy, onclick: publishedArt }, `Get real covers (${poor})`) : null,
    blurred().length ? h('button', { class: 'primary wide', disabled: !!busy, onclick: sharpen }, `Sharpen covers (${blurred().length})`) : null,
    bare ? h('button', { class: 'primary wide', disabled: !!busy, onclick: addMissingCovers }, `Add ${bare} missing cover${bare === 1 ? '' : 's'}`) : null,
    h('input', { type: 'search', placeholder: 'Search title, author or ISBN', value: query, oninput: e => { query = e.target.value; draw(); } }),
    h('select', { 'aria-label': 'Show one category', onchange: e => { only = e.target.value; draw(); } }, h('option', { value: '' }, 'All categories'), known().filter(k => shelf.some(b => b.categories.includes(k))).map(k => h('option', { value: k, selected: only === k }, k))),
    results];
}

function categoryScreen() {
  const name = h('input', { placeholder: 'New category name', maxLength: 40 });
  const clean = v => v.replace(/,/g, ' ').trim();
  const rename = (from, to) => {
    custom = custom.filter(x => x !== from); if (to && !custom.includes(to)) custom.push(to); save();
    changeMany(to ? `Shelf: rename ${from} to ${to}` : 'Shelf: remove category ' + from, l => l.map(b => b.categories.includes(from) ? { ...b, categories: [...new Set(b.categories.map(c => c === from ? to : c).filter(Boolean))] } : b), to ? 'Renamed' : 'Removed');
  };
  return [h('p', { class: 'muted' }, 'A category appears as a spine in VORQEN when a book has it first.'),
    name, h('button', { class: 'wide', onclick: () => { const v = clean(name.value); if (!v || known().includes(v)) return toast('Type a new name'); custom.push(v); save(); render(); } }, 'Add category'),
    known().map(k => {
      const n = shelf.filter(b => b.categories.includes(k)).length, mine = !CATEGORIES[k];
      const card = h('div', { class: 'card' }, h('b', {}, k), h('small', { class: 'muted' }, ` ${n} book${n === 1 ? '' : 's'}`));
      if (n || mine) card.append(h('div', { class: 'row' }, h('button', { onclick: () => {
        const box = h('input', { value: k, maxLength: 40 });
        fill(card, box, h('div', { class: 'row' }, h('button', { onclick: render }, 'Cancel'), h('button', { class: 'primary', onclick: () => { const v = clean(box.value); if (v && v !== k) rename(k, v); else render(); } }, 'Save name')));
      } }, 'Rename'), armed('Remove', 'Tap again', () => rename(k, ''))));
      return card;
    })];
}

function signIn() {
  const input = h('input', { type: 'password', placeholder: 'Paste your GitHub key', autocomplete: 'off' });
  fill(view, h('h1', {}, 'VORQEN Admin'), h('p', {}, 'Sign in with a GitHub key that only you have.'),
    h('p', { class: 'muted' }, 'On github.com: Settings → Developer settings → Fine-grained tokens. Choose only the VORQEN repository, and set Contents to Read and write.'),
    input, h('button', { class: 'primary wide', onclick: async () => {
      if (!input.value.trim()) return;
      const r = Admin.signIn(input.value);
      if (r !== 'ok') return toast(r);
      try {
        const repo = await api('GET', '');
        if (!repo.permissions?.push) throw new Error('That key cannot write to this repository');
        await refresh();
      } catch (e) { Admin.signOut(); toast(e.message); }
    } }, 'Sign in'));
}
function render() {
  const y = window.scrollY;
  const count = new Set(shelf.flatMap(b => b.categories)).size;
  const go = t => () => { tab = t; shown = 30; chosen.clear(); render(); };
  fill(view, h('h1', {}, 'VORQEN Admin'),
    h('div', { class: 'stats' }, [[shelf.length, 'published'], [drafts.length, 'waiting'], [count, 'categories']].map(([n, l]) => h('div', {}, h('b', {}, String(n)), h('small', {}, l)))),
    busy ? h('div', { class: 'card busy' }, h('p', { id: 'busy-text' }, busy.text), h('progress', { id: 'busy-bar', max: 100, value: busy.part }), h('button', { class: 'wide', onclick: e => { stopping = true; e.target.textContent = 'Stopping after this book…'; } }, 'Stop'))
      : h('div', {}, h('button', { class: 'primary wide', onclick: () => Admin.pick() }, '+ Add books (pick as many as you like)'),
        h('button', { class: 'primary wide', onclick: () => Admin.pickZip() }, '+ Add ZIP file (up to 5 GB)')),
    h('p', { class: 'muted' }, 'The shelf is public: anyone can download it. Publish only public domain, openly licensed, your own, or permitted books.'),
    h('div', { class: 'row tabs' }, [['add', 'Waiting'], ['web', 'From link'], ['books', 'Published'], ['cats', 'Categories']].map(([t, l]) => h('button', { class: tab === t ? 'primary' : '', onclick: go(t) }, l))),
    tab === 'add' ? waiting_() : tab === 'web' ? webScreen() : tab === 'books' ? published() : categoryScreen(),
    h('button', { class: 'wide', onclick: () => { Admin.signOut(); shelf = []; signIn(); } }, 'Sign out'));
  window.scrollTo(0, y);
}
async function refresh() {
  fill(view, h('p', {}, 'Loading your shelf…'));
  try {
    shelf = (await readShelf()).books;
    await restore();
    if (drafts.length) tab = 'add';
    render();
    // Only once the shelf and Waiting are loaded, so nothing downloaded gets overwritten.
    window.collect = () => Admin.collect();
    collect();
    if (drafts.some(d => !d.cover)) await coverWaiting();
    await waitingArt();
  }
  catch (e) { fill(view, h('p', {}, e.message), h('button', { class: 'wide', onclick: refresh }, 'Retry'), h('button', { class: 'wide', onclick: () => { Admin.signOut(); signIn(); } }, 'Sign out')); }
}
if (Admin.signedIn()) refresh(); else signIn();
