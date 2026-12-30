'use strict';
const view = $('#view');
const RELEASE_BASE = 'https://github.com/God-uchiha/VORQEN/releases/download/shelf/';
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
// Read, change, write; retry if someone else wrote in between.
async function changeShelf(message, change) {
  for (let i = 0; ; i++) {
    const { sha, books } = await readShelf();
    const next = change(books);
    try {
      await api('PUT', '/contents/shelf.json', { message, branch: 'main', sha, content: toB64(JSON.stringify({ version: 1, books: next }, null, 1)) });
      return next;
    } catch (e) { if (i >= 2 || (e.status !== 409 && e.status !== 422)) throw e; }
  }
}
async function release() {
  try { return await api('GET', '/releases/tags/shelf'); }
  catch (e) {
    if (e.status !== 404) throw e;
    return api('POST', '/releases', { tag_name: 'shelf', name: 'VORQEN Shelf', body: 'Book files published with VORQEN Admin.' });
  }
}

// ---- drafts ----
let drafts = [], shelf = [], tab = 'books';
// The two categories the book's subjects point to most, strongest first. The first one is its shelf in VORQEN.
const guessCategory = (subjects, title = '') => {
  const all = subjects.map(s => s.replace(/non.?fiction/ig, ''));
  const score = Object.entries(CATEGORIES).map(([k, re]) => [k, all.filter(s => re.test(s)).length + (re.test(title) ? 3 : 0)]).filter(x => x[1]);
  score.sort((a, b) => (a[0] === 'Fiction') - (b[0] === 'Fiction') || b[1] - a[1]);
  return score.slice(0, 2).map(x => x[0]).join(', ');
};
async function shrink(blob) {
  const img = await createImageBitmap(blob), w = Math.min(420, img.width);
  const c = h('canvas', { width: w, height: Math.round(img.height * w / img.width) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.86);
}
async function lookUp(d, chosen) {
  try { d.info = await Autofill.fill(d, guessCategory, chosen) ? (d.guessedEdition ? 'Details filled. ISBN and publisher are from one edition, so check they match yours.' : 'Details filled. Check them before you publish.') : d.options?.length ? 'Which book is it? Tap one below.' : 'Not found online. Type the book name in Title, then tap Fill details.'; }
  catch { d.info = 'Could not look it up. Check your internet, then tap Fill details.'; }
}
async function describe(file) {
  const d = { ...file, title: Autofill.fromName(file.name), fromName: true, author: '', category: '', language: '', year: '', isbn: '', publisher: '', description: '', cover: '', rights: '', note: '' };
  if (file.ext === 'epub') try {
    const book = await Epub.load(await (await fetch('/files/' + file.id)).arrayBuffer());
    const m = book.meta || {};
    Object.assign(d, Autofill.rights(m), { fromName: !book.title?.trim(), title: book.title?.trim() || d.title, author: book.author?.trim() || '', language: m.language || '', year: (/\d{4}/.exec(m.date || '') || [''])[0], isbn: m.isbn || '', publisher: m.publisher || '', description: (m.description || '').replace(/<[^>]*>/g, '').slice(0, 1500), category: guessCategory(m.subjects || [], book.title || '') });
    const art = await book.cover();
    if (art) d.cover = await shrink(art).catch(() => '');
  } catch (e) { d.error = e.message; }
  await lookUp(d);
  return d;
}
window.onPickError = msg => toast(msg);
window.onPicked = async files => {
  toast('Reading the book and looking up details…');
  for (const f of files) {
    if (shelf.some(b => b.sha256 === f.id)) { toast(f.name + ' is already published'); Admin.discard(f.id); continue; }
    if (!drafts.some(d => d.id === f.id)) drafts.push(await describe(f));
  }
  tab = 'add'; render();
};

async function publish(d, progress) {
  if (!d.title.trim()) throw new Error('Add a title');
  if (!d.rights) throw new Error('Choose why you may share this book');
  const rel = await release(), name = `${d.id}.${d.ext}`;
  try { await call(id => Admin.upload(id, d.id, String(rel.id), name), progress); }
  catch (e) {
    if (e.status !== 422) throw e;
    // An earlier attempt left a file behind: keep it only if it is complete.
    const old = (await api('GET', `/releases/${rel.id}/assets?per_page=100`)).find(a => a.name === name);
    if (!old) throw e;
    if (old.size !== d.size || old.state !== 'uploaded') { await api('DELETE', '/releases/assets/' + old.id); await call(id => Admin.upload(id, d.id, String(rel.id), name), progress); }
  }
  const entry = { id: 'vq-' + d.id.slice(0, 24), sha256: d.id, ext: d.ext, size: d.size, url: RELEASE_BASE + name, title: d.title.trim(), authors: d.author ? d.author.split(',').map(s => s.trim()) : [],
    categories: d.category.split(',').map(s => s.trim()).filter(Boolean), language: d.language, year: +d.year || undefined, isbn: d.isbn, publisher: d.publisher, description: d.description, cover: d.cover, back: d.back || undefined, spine: d.spine || undefined, rights: d.rights, note: d.note, added: Date.now() };
  shelf = await changeShelf('Shelf: add ' + entry.title, list => [entry, ...list.filter(b => b.sha256 !== d.id)]);
  Admin.discard(d.id);
  drafts = drafts.filter(x => x !== d);
}

// ---- screens ----
const field = (obj, key, label, tag = 'input', extra = {}) => h('label', {}, label, h(tag, { value: obj[key] ?? '', oninput: e => { obj[key] = e.target.value; }, ...extra }));
const head = (b, extra) => h('div', { class: 'head' }, b.cover ? h('img', { src: b.cover, alt: '' }) : h('span', { class: 'blank' }), h('div', {}, h('b', {}, b.title), h('small', { class: 'muted' }, extra)));
const form = b => [field(b, 'title', 'Title'), field(b, 'author', 'Author'), field(b, 'category', 'Categories (separate with commas)'), field(b, 'language', 'Language code, such as en or hi'), field(b, 'year', 'Year', 'input', { inputMode: 'numeric' }), field(b, 'isbn', 'ISBN'), field(b, 'publisher', 'Publisher'), field(b, 'description', 'Description', 'textarea')];
const rightsFields = b => [h('label', {}, 'Right to share', h('select', { onchange: e => { b.rights = e.target.value; } }, RIGHTS.map(([v, l]) => h('option', { value: v, selected: b.rights === v }, l))))];

// Photos of the real back cover and spine. Without them VORQEN designs both from the front.
let photoWaiting = null;
window.onImage = data => { const done = photoWaiting; photoWaiting = null; done?.(data); };
const photos = b => [['back', 'back cover'], ['spine', 'spine']].map(([key, label]) => {
  const button = h('button', { class: 'wide', onclick: () => {
    if (b[key]) { b[key] = ''; button.textContent = `+ Photo of the ${label}`; return; }
    photoWaiting = data => { b[key] = data; button.textContent = `✓ ${label} photo added · tap to remove`; };
    Admin.pickImage();
  } }, b[key] ? `✓ ${label} photo added · tap to remove` : `+ Photo of the ${label}`);
  return button;
});
function draftCard(d) {
  const status = h('p', { class: 'muted' }, d.error || d.info || ''), bar = h('progress', { max: 100, value: 0, hidden: true });
  const go = h('button', { class: 'primary', onclick: async () => {
    go.disabled = true; bar.hidden = false; status.textContent = 'Publishing…';
    try { await publish(d, p => { bar.value = p; }); toast('Published'); render(); }
    catch (e) { status.textContent = e.message; go.disabled = false; bar.hidden = true; }
  } }, 'Publish');
  const picks = (d.options || []).map(o => h('button', { class: 'wide', onclick: async ev => { ev.target.disabled = true; status.textContent = 'Filling…'; await lookUp(d, o); render(); } },
    [o.title, o.author_name?.[0], o.first_publish_year].filter(Boolean).join(' · ')));
  return h('div', { class: 'card' }, head(d, `${d.ext.toUpperCase()} · ${fmtBytes(d.size)}`), picks.length ? [h('p', {}, d.info), picks] : null, form(d), photos(d), rightsFields(d), bar, status,
    h('button', { class: 'wide', onclick: async ev => { ev.target.disabled = true; status.textContent = 'Looking up…'; d.fromName = false; await lookUp(d); render(); } }, 'Fill details'),
    h('div', { class: 'row' }, h('button', { onclick: () => { Admin.discard(d.id); drafts = drafts.filter(x => x !== d); render(); } }, 'Reject'), go));
}
function bookCard(b) {
  const card = h('div', { class: 'card' }, head(b, [b.authors.join(', '), b.categories.join(', '), b.ext.toUpperCase()].filter(Boolean).join(' · ')));
  const edit = () => {
    const e = { ...b, author: b.authors.join(', '), category: b.categories.join(', ') };
    fill(card, head(b, 'Editing'), form(e), photos(e), rightsFields(e), h('div', { class: 'row' }, h('button', { onclick: render }, 'Cancel'), h('button', { class: 'primary', onclick: async () => {
      if (!e.title.trim() || !e.rights) return toast('Title and right to share are needed');
      const { author, category, ...rest } = e;
      const next = { ...rest, year: +e.year || undefined, authors: author.split(',').map(s => s.trim()).filter(Boolean), categories: category.split(',').map(s => s.trim()).filter(Boolean) };
      try { shelf = await changeShelf('Shelf: edit ' + next.title, l => l.map(x => x.id === b.id ? next : x)); toast('Saved'); render(); } catch (err) { toast(err.message); }
    } }, 'Save')));
  };
  let armed = false;
  card.append(h('div', { class: 'row' }, h('button', { onclick: edit }, 'Edit'), h('button', { onclick: async ev => {
    if (!armed) { armed = true; ev.target.textContent = 'Tap again to remove'; return; }
    try {
      shelf = await changeShelf('Shelf: remove ' + b.title, l => l.filter(x => x.id !== b.id));
      const rel = await release(), asset = (await api('GET', `/releases/${rel.id}/assets?per_page=100`)).find(a => a.name === `${b.sha256}.${b.ext}`);
      if (asset) await api('DELETE', '/releases/assets/' + asset.id);
      toast('Removed from the shelf'); render();
    } catch (e) { toast(e.message); }
  } }, 'Unpublish')));
  return card;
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
  const count = new Set(shelf.flatMap(b => b.categories)).size;
  fill(view, h('h1', {}, 'VORQEN Admin'),
    h('div', { class: 'stats' }, [[shelf.length, 'published'], [drafts.length, 'waiting'], [count, 'categories']].map(([n, l]) => h('div', {}, h('b', {}, String(n)), h('small', {}, l)))),
    h('button', { class: 'primary wide', onclick: () => Admin.pick() }, '+ Add books'),
    h('p', { class: 'muted' }, 'The shelf is public: anyone can download it. Publish only public domain, openly licensed, your own, or permitted books.'),
    h('div', { class: 'row' }, h('button', { class: tab === 'add' ? 'primary' : '', onclick: () => { tab = 'add'; render(); } }, 'Waiting'), h('button', { class: tab === 'books' ? 'primary' : '', onclick: () => { tab = 'books'; render(); } }, 'Published')),
    tab === 'add' ? (drafts.length ? drafts.map(draftCard) : h('p', { class: 'muted' }, 'Nothing waiting.')) : (shelf.length ? shelf.map(bookCard) : h('p', { class: 'muted' }, 'No books yet.')),
    h('button', { class: 'wide', onclick: () => { Admin.signOut(); shelf = []; signIn(); } }, 'Sign out'));
}
async function refresh() {
  fill(view, h('p', {}, 'Loading your shelf…'));
  try { shelf = (await readShelf()).books; render(); }
  catch (e) { fill(view, h('p', {}, e.message), h('button', { class: 'wide', onclick: refresh }, 'Retry'), h('button', { class: 'wide', onclick: () => { Admin.signOut(); signIn(); } }, 'Sign out')); }
}
if (Admin.signedIn()) refresh(); else signIn();
