'use strict';
const App = (() => {
  const view = $('#view');
  let tab = 'home', gen = 0, poll = null, lastQuery = { q: '' };
  const GENRES = ['Fiction', 'Mystery', 'Science fiction', 'Fantasy', 'Romance', 'Adventure', 'History', 'Philosophy', 'Poetry', 'Biography', 'Science', 'Children', 'Drama', 'Horror'];
  // Project Gutenberg IDs chosen by hand.
  const PICKS = '1342,84,2701,1661,11,98,174,345,1232,2554,64317,5200';

  const author = b => b.authors?.join(', ') || 'Unknown author';
  function cover(b) {
    const fallback = h('div', { class: 'fallback' }, h('b', {}, b.title), h('i', {}, author(b)));
    fallback.style.setProperty('--hue', [...b.title].reduce((a, c) => a + c.charCodeAt(0), 0) % 360);
    return h('div', { class: 'cover' }, fallback, b.cover && h('img', { src: b.cover, alt: '', loading: 'lazy', onerror: e => e.target.remove() }));
  }
  const card = b => h('button', { class: 'card', onclick: () => detail(b) }, cover(b), (b.file || b.access === 'public-domain') && h('span', { class: 'free' }, 'Free'), h('span', { class: 't' }, b.title), h('span', { class: 'a' }, author(b)),
    b.progress > 0 && h('progress', { value: b.progress, max: 1 }));
  const grid = books => h('div', { class: 'grid' }, books.map(card));
  const empty = (title, text, action) => h('div', { class: 'empty' }, h('div', { class: 'mark' }, '❦'), h('h3', {}, title), h('p', {}, text), action);

  // A shelf loads on its own, so one slow catalog does not block the page.
  function shelf(title, load, note) {
    const row = h('div', { class: 'row-scroll' }, [1, 2, 3, 4].map(() => h('div', { class: 'card skeleton' }, h('div', { class: 'cover' }))));
    const el = h('section', {}, h('h2', {}, title), note && h('p', { class: 'muted' }, note), row);
    const run = () => load().then(books => {
      if (!books.length) return el.remove();
      row.replaceChildren(...books.map(card)); Motion.scan(el);
    }).catch(e => row.replaceChildren(h('div', { class: 'error' }, e.message, h('button', { onclick: run }, 'Retry'))));
    run();
    return el;
  }

  // Large featured book that drifts and fades as you scroll.
  function spotlight(load) {
    const el = h('div', { class: 'spotlight', hidden: true });
    load().then(list => {
      const b = list[new Date().getDate() % list.length];
      if (!b) return;
      el.append(h('div', { class: 'glow', style: b.cover ? `background-image:url("${encodeURI(b.cover)}")` : '' }),
        h('button', { class: 'feature', onclick: () => detail(b) }, cover(b), h('div', {}, h('small', {}, 'Tonight\'s feature'), h('h2', {}, b.title), h('span', {}, author(b)))));
      el.hidden = false; Motion.scan(el.parentNode);
    }).catch(() => el.remove());
    return el;
  }

  async function home() {
    const name = await Store.setting('name', '');
    const books = await Store.all('books');
    const reading = books.filter(b => b.ext && b.readAt && !b.finished).sort((a, b) => b.readAt - a.readAt);
    const count = {};
    books.forEach(b => (b.subjects || []).forEach(s => { const k = s.split(' -- ')[0]; count[k] = (count[k] || 0) + 1; }));
    const taste = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const known = new Set(books.map(b => b.id));
    const hour = new Date().getHours();
    let trend;
    const trending = () => trend || (trend = Catalog.trending());
    fill(view, 
      h('header', { class: 'masthead' }, h('small', {}, 'Folio'), h('h1', {}, `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}${name ? ', ' + name : ''}`)),
      spotlight(async () => (await Catalog.gutendex({ ids: PICKS })).books),
      reading.length ? h('section', {}, h('h2', {}, 'Continue reading'), reading.slice(0, 3).map(b => h('button', { class: 'continue', onclick: () => Reader.open(b.id) }, cover(b),
        h('div', {}, h('b', {}, b.title), h('span', {}, author(b)), h('progress', { value: b.progress || 0, max: 1 }), h('small', {}, Math.round((b.progress || 0) * 100) + '% read'))))) : null,
      shelf('Trending worldwide', () => trending(), 'Today on Open Library'),
      shelf('Popular books', async () => (await Catalog.gutendex({})).books, 'Most downloaded on Project Gutenberg'),
      shelf("Editor's picks", async () => (await Catalog.gutendex({ ids: PICKS })).books),
      shelf('Recommended for you', async () => (await Catalog.gutendex({ topic: taste || 'fiction' })).books.filter(b => !known.has(b.id)), taste ? 'Because you saved books about ' + taste : 'Save a few books and this shelf adapts to them'),
      h('section', {}, h('h2', {}, 'Browse by genre'), h('div', { class: 'chips' }, GENRES.map(g => h('button', { onclick: () => explore({ subject: g.toLowerCase() }) }, g)))),
      shelf('Recently added', async () => (await Catalog.gutendex({ sort: 'descending' })).books, 'Newest on Project Gutenberg'),
      shelf('Discover new authors', async () => {
        const mine = new Set(books.flatMap(b => b.authors || []));
        const seen = new Set();
        return (await trending()).filter(b => b.authors[0] && !mine.has(b.authors[0]) && !seen.has(b.authors[0]) && seen.add(b.authors[0])).reverse();
      }),
      shelf('Free and open access', () => Catalog.openAccess(), 'Creative Commons and public domain, checked before download'));
  }

  async function explore(preset) {
    if (preset) { lastQuery = preset; if (tab !== 'explore') return go('explore'); }
    const mine = gen;
    const f = lastQuery;
    const results = h('div'), status = h('div', { 'aria-live': 'polite' });
    const select = (name, options) => h('select', { name, 'aria-label': name }, options.map(([v, l]) => h('option', { value: v, selected: String(f[name] || '') === v }, l)));
    const input = (name, placeholder, type = 'text') => h('input', { name, placeholder, type, value: f[name] || '' });
    const form = h('form', { class: 'search', onsubmit: e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); lastQuery = d; go('explore'); } },
      input('q', 'Search every catalog', 'search'),
      h('details', { open: !!(f.title || f.author || f.lang || f.from || f.to || f.source || f.free) }, h('summary', {}, 'Filters'),
        input('title', 'Title'), input('author', 'Author'), input('subject', 'Genre or subject'),
        select('lang', [['', 'Any language'], ['en', 'English'], ['fr', 'French'], ['de', 'German'], ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['ru', 'Russian'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['hi', 'Hindi'], ['ta', 'Tamil'], ['bn', 'Bengali'], ['ar', 'Arabic'], ['la', 'Latin']]),
        h('div', { class: 'two' }, input('from', 'Published from', 'number'), input('to', 'Published to', 'number')),
        select('source', [['', 'All catalogs'], ['gutenberg', 'Project Gutenberg'], ['openlibrary', 'Open Library'], ['google', 'Google Books']]),
        select('free', [['', 'Any availability'], ['1', 'Free to download']])),
      h('button', { class: 'primary' }, 'Search'));
    fill(view, h('header', { class: 'masthead' }, h('h1', {}, 'Explore')), form,
      h('div', { class: 'chips' }, GENRES.map(g => h('button', { class: f.subject === g.toLowerCase() ? 'on' : '', onclick: () => { lastQuery = { subject: g.toLowerCase() }; go('explore'); } }, g))), status, results);
    if (!Object.values(f).some(Boolean)) return results.append(empty('A world of books', 'Search by title, author or subject, or pick a genre.'));
    let page = 1;
    const all = h('div', { class: 'grid' }), more = h('button', { class: 'wide', hidden: true, onclick: () => { page++; run(); } }, 'Load more');
    results.append(all, more);
    const seen = new Set();
    async function run() {
      status.replaceChildren(h('p', { class: 'muted' }, 'Searching…')); more.disabled = true;
      const r = await Catalog.search({ ...f, page });
      if (mine !== gen) return;
      status.replaceChildren(...r.errors.map(e => h('div', { class: 'error' }, e, h('button', { onclick: run }, 'Retry'))));
      all.append(...r.books.filter(b => !seen.has(b.id) && seen.add(b.id)).map(card));
      Motion.scan(view);
      more.hidden = !r.more; more.disabled = false;
      if (!seen.size && !r.errors.length) status.replaceChildren(empty('No matches', 'Try fewer filters or a different spelling.'));
    }
    run();
  }

  // ---- book page ----
  const closeSheet = () => { $('#sheet').hidden = true; $('#sheet').replaceChildren(); };
  const downloads = () => native() ? JSON.parse(native().downloads()) : [];

  async function detail(seed) {
    const sheet = $('#sheet'); sheet.hidden = false; sheet.dataset.id = seed.id; sheet.scrollTop = 0;
    let book = await Store.get('books', seed.id) || seed;
    const paint = async loading => {
      const saved = await Store.get('books', book.id);
      const dl = downloads().find(d => d.key === book.id);
      const actions = h('div', { class: 'actions' });
      if (dl?.status === 'done' || (saved?.ext && !native())) actions.append(h('button', { class: 'primary', onclick: () => { closeSheet(); Reader.open(book.id); } }, saved?.progress ? 'Continue reading' : 'Read now'));
      else if (dl && dl.status !== 'failed') {
        const pct = dl.total > 0 ? Math.round(dl.bytes / dl.total * 100) : null;
        actions.append(h('div', { class: 'progress-box' }, h('b', {}, dl.status === 'paused' ? dl.reason : pct == null ? 'Downloading…' : `Downloading… ${pct}%`), h('progress', pct == null ? {} : { value: pct, max: 100 })));
        clearTimeout(sheet._poll);
        sheet._poll = setTimeout(() => { if (!sheet.hidden && sheet.dataset.id === book.id) paint(); }, 800);
      }
      else if (book.file) actions.append(h('button', { class: 'primary', onclick: () => download(book).then(() => paint()) }, `Download ${book.file.ext.toUpperCase()}${book.file.size ? ' · ' + fmtBytes(book.file.size) : ''}`));
      else if (loading) actions.append(h('button', { class: 'primary', disabled: true }, 'Checking availability…'));
      if (book.access === 'borrow') actions.append(h('button', { onclick: () => openUrl(book.page) }, 'Borrow on Open Library'));
      if (book.buy) actions.append(h('button', { onclick: () => openUrl(book.buy) }, 'Buy'));
      if (book.preview) actions.append(h('button', { onclick: () => openUrl(book.preview) }, 'Preview chapters'));
      if (book.page) actions.append(h('button', { onclick: () => openUrl(book.page) }, 'View source page'));
      actions.append(
        h('button', { onclick: async () => { const s = await Store.upsertBook(book); await Store.put('books', { ...s, later: !s.later }); paint(); } }, saved?.later ? '★ Saved' : '☆ Save for later'),
        h('button', { onclick: async () => { const s = await Store.upsertBook(book); await Store.put('books', { ...s, finished: !s.finished }); paint(); } }, saved?.finished ? '✓ Completed' : 'Mark completed'),
        h('button', { onclick: async () => {
          const existing = [...new Set((await Store.all('books')).flatMap(b => b.collections || []))].sort();
          const name = await ask('Add to a collection', { input: 'New or existing name', ok: 'Save', choices: existing, text: 'Choosing a collection this book is already in removes it.' });
          if (!name) return;
          const s = await Store.upsertBook(book);
          const cols = s.collections.includes(name) ? s.collections.filter(c => c !== name) : [...s.collections, name];
          await Store.put('books', { ...s, collections: cols }); toast(cols.includes(name) ? 'Added to ' + name : 'Removed from ' + name); paint();
        } }, 'Collections…'));
      const why = { restricted: 'This edition is in copyright or its status is unknown, so no download is offered.', catalog: 'No legally downloadable copy was found. You can look for it at a library or bookseller.', borrow: 'This book is lent, not given away. Borrowing happens on Open Library.', 'free-external': 'Google lists this as public domain. Get it from the Google Books page, then import the file in My Library.' }[book.access];
      fill(sheet, h('button', { class: 'close', onclick: closeSheet, 'aria-label': 'Back' }, '←'),
        h('div', { class: 'backdrop', style: book.cover ? `background-image:url("${encodeURI(book.cover)}")` : '' }), h('div', { class: 'hero' }, cover(book)), h('h1', {}, book.title), h('p', { class: 'by' }, author(book)),
        h('p', { class: 'meta' }, [book.year, book.language?.toUpperCase(), book.rating && `★ ${book.rating.toFixed(1)} (${book.ratings || 0})`].filter(Boolean).join(' · ')),
        h('span', { class: 'badge' }, book.ext && !book.source ? 'Imported' : Catalog.LABEL[book.access] || 'Catalog only'),
        why && h('p', { class: 'muted' }, why), book.file?.license && h('p', { class: 'muted' }, 'Licence: ' + book.file.license), actions,
        saved?.collections?.length ? h('p', { class: 'muted' }, 'In: ' + saved.collections.join(', ')) : null,
        book.description && h('section', {}, h('h2', {}, 'About this book'), h('p', {}, book.description)),
        book.authorBio && h('section', {}, h('h2', {}, 'About the author'), h('p', {}, book.authorBio)),
        book.subjects?.length ? h('div', { class: 'chips wrap' }, book.subjects.map(s => h('button', { onclick: () => { closeSheet(); explore({ subject: s.split(' -- ')[0] }); } }, s))) : null,
        book.authors?.[0] && !loading ? (sheet._related ||= shelf('More by ' + book.authors[0], async () => (await Catalog.search({ author: book.authors[0] })).books.filter(x => x.id !== book.id).slice(0, 12))) : null);
    };
    sheet._related = null;
    sheet._paint = () => paint();
    await paint(true);
    book = await Catalog.details(book);
    if (sheet.hidden || sheet.dataset.id !== seed.id) return;
    await paint(false);
  }

  async function download(book) {
    if (!native()) return toast('Downloads need the Android app');
    // Rights are decided by the catalog; never trust a stale saved link without one.
    if (!book.file) return toast('No authorised download for this book');
    const result = native().download(book.id, book.file.url, book.title, book.file.ext);
    if (result === 'duplicate') return toast('Already downloaded or downloading');
    if (result !== 'ok') return toast(result);
    const saved = await Store.upsertBook(book);
    await Store.put('books', { ...saved, ...book, collections: saved.collections, ext: book.file.ext });
    toast('Download started');
  }

  // ---- library ----
  let libFilter = 'downloaded';
  async function library() {
    const books = (await Store.all('books')).sort((a, b) => (b.readAt || b.addedAt) - (a.readAt || a.addedAt));
    const done = new Set(downloads().filter(d => d.status === 'done').map(d => d.key));
    const has = b => native() ? done.has(b.id) : !!b.ext;
    const collections = [...new Set(books.flatMap(b => b.collections || []))].sort();
    const filters = [['downloaded', 'Downloaded', has], ['reading', 'Reading', b => b.readAt && !b.finished], ['later', 'Saved', b => b.later], ['done', 'Completed', b => b.finished], ...collections.map(c => ['c:' + c, c, b => b.collections?.includes(c)])];
    const current = filters.find(f => f[0] === libFilter) || filters[0];
    const list = books.filter(current[2]);
    fill(view, h('header', { class: 'masthead' }, h('h1', {}, 'My Library')),
      h('div', { class: 'chips' }, filters.map(f => h('button', { class: f === current ? 'on' : '', onclick: () => { libFilter = f[0]; go('library'); } }, f[1]))),
      h('button', { class: 'wide', onclick: () => native() ? native().pickImport() : toast('Import needs the Android app') }, '+ Import EPUB, PDF or TXT'),
      list.length ? grid(list) : empty('This shelf is empty', 'Books you download, save or finish appear here.', h('button', { class: 'primary', onclick: () => go('explore') }, 'Find a book')));
  }

  // ---- downloads ----
  async function downloadsView() {
    const mine = gen;
    const books = new Map((await Store.all('books')).map(b => [b.id, b]));
    const list = downloads();
    if (mine !== gen) return;
    const info = native() ? JSON.parse(native().storage()) : { used: 0, free: 0 };
    fill(view, h('header', { class: 'masthead' }, h('h1', {}, 'Downloads'), h('p', { class: 'muted' }, `${fmtBytes(info.used)} used by books · ${fmtBytes(info.free)} free`)),
      list.length ? list.map(d => {
        const b = books.get(d.key) || { id: d.key, title: d.title, authors: [] };
        return h('div', { class: 'dl' }, h('div', {}, h('b', {}, b.title),
          h('small', {}, d.status === 'done' ? 'On this device · ' + fmtBytes(d.bytes) : d.status === 'failed' ? d.reason : d.status === 'paused' ? d.reason : `${fmtBytes(d.bytes)}${d.total > 0 ? ' of ' + fmtBytes(d.total) : ''}`),
          d.status !== 'done' && d.status !== 'failed' && h('progress', d.total > 0 ? { value: d.bytes, max: d.total } : {})),
          d.status === 'done' && h('button', { onclick: () => Reader.open(d.key) }, 'Read'),
          d.status === 'failed' && h('button', { onclick: async () => { native().remove(d.key); await download(await Catalog.details(b)); go('downloads'); } }, 'Retry'),
          h('button', { onclick: async () => {
            if (d.status === 'done' && !await ask('Remove download?', { text: 'Your notes and reading progress are kept.', ok: 'Remove' })) return;
            native().remove(d.key); go('downloads');
          } }, d.status === 'done' || d.status === 'failed' ? 'Remove' : 'Cancel'));
      }) : empty('Nothing downloaded yet', 'Free books you download are kept here for offline reading.'));
    clearTimeout(poll);
    if (list.some(d => d.status === 'running' || d.status === 'pending' || d.status === 'paused')) poll = setTimeout(() => { if (tab === 'downloads') downloadsView(); }, 1000);
  }

  // ---- profile ----
  async function profile() {
    const [name, goal, key, ui] = await Promise.all([Store.setting('name', ''), Store.setting('goal', 20), Store.setting('googleKey', ''), Store.setting('ui', {})]);
    const stats = Object.fromEntries((await Store.all('stats')).map(s => [s.id, s.seconds]));
    const books = await Store.all('books');
    const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return [d, Math.round((stats[dayKey(d)] || 0) / 60)]; });
    let streak = 0;
    for (const d = new Date(); ; d.setDate(d.getDate() - 1)) {
      if (stats[dayKey(d)] >= 60) streak++;
      else if (dayKey(d) !== dayKey()) break;
    }
    const today = days[6][1], max = Math.max(goal, ...days.map(d => d[1]));
    const stat = (n, l) => h('div', {}, h('b', {}, String(n)), h('small', {}, l));
    const field = (label, control) => h('label', {}, label, control);
    const uiSet = async (k, v) => { await Store.set('ui', { ...ui, [k]: v }); await applyUi(); go('profile'); };
    fill(view, h('header', { class: 'masthead' }, h('h1', {}, 'Profile')),
      h('section', {}, h('h2', {}, 'Reading'), h('div', { class: 'stats' }, stat(today, 'minutes today'), stat(streak, 'day streak'), stat(books.filter(b => b.finished).length, 'finished'), stat(Math.round(Object.values(stats).reduce((a, b) => a + b, 0) / 3600 * 10) / 10, 'hours total')),
        h('p', {}, today >= goal ? `Daily goal of ${goal} minutes reached.` : `${goal - today} minutes to today's goal of ${goal}.`), h('progress', { value: today, max: goal }),
        h('div', { class: 'week', 'aria-label': 'Minutes read in the last seven days' }, days.map(([d, m]) => h('div', {}, h('small', {}, String(m)), h('i', { style: `height:${Math.round(m / max * 70) + 2}px` }), h('small', {}, d.toLocaleDateString(undefined, { weekday: 'narrow' })))))),
      h('section', {}, h('h2', {}, 'Settings'),
        field('Your name', h('input', { value: name, onchange: e => Store.set('name', e.target.value.trim()) })),
        field('Daily goal (minutes)', h('input', { type: 'number', min: 1, max: 600, value: goal, onchange: async e => { await Store.set('goal', Math.max(1, +e.target.value || 20)); go('profile'); } })),
        field('App theme', h('select', { onchange: e => uiSet('theme', e.target.value) }, [['', 'Follow system'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('option', { value: v, selected: (ui.theme || '') === v }, l)))),
        field('Interface text size', h('select', { onchange: e => uiSet('scale', +e.target.value) }, [[1, 'Standard'], [1.15, 'Large'], [1.3, 'Largest']].map(([v, l]) => h('option', { value: v, selected: (ui.scale || 1) === v }, l)))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!ui.contrast, onchange: e => uiSet('contrast', e.target.checked) }), 'High contrast'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!ui.still, onchange: e => uiSet('still', e.target.checked) }), 'Reduce motion'),
        field('Google Books API key (optional)', h('input', { value: key, placeholder: 'Raises Google search limits', onchange: e => Store.set('googleKey', e.target.value.trim()) }))),
      h('section', {}, h('h2', {}, 'Backup'), h('p', { class: 'muted' }, 'Saves your library, progress, notes and statistics to a file. Book files are not included.'),
        h('button', { class: 'wide', onclick: async () => { const json = await Store.backup(); native() ? native().saveBackup(json) : toast('Backup needs the Android app'); } }, 'Back up'),
        h('button', { class: 'wide', onclick: () => native() ? native().openBackup() : toast('Restore needs the Android app') }, 'Restore'),
        h('button', { class: 'wide', onclick: async () => { await Store.clear('cache'); toast('Catalog cache cleared'); } }, 'Clear catalog cache')));
  }

  async function applyUi() {
    const ui = await Store.setting('ui', {});
    const dark = ui.theme ? ui.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.style.fontSize = 16 * (ui.scale || 1) + 'px';
    root.classList.toggle('contrast', !!ui.contrast);
    root.classList.toggle('still', !!ui.still);
    native()?.setDark(dark);
  }

  const TABS = [['home', 'Home', '⌂', home], ['explore', 'Explore', '⌕', explore], ['library', 'My Library', '▥', library], ['downloads', 'Downloads', '↓', downloadsView], ['profile', 'Profile', '☺', profile]];
  async function go(name, keepScroll) {
    const y = scrollY;
    tab = name; gen++; clearTimeout(poll); closeSheet();
    $('#tabs').replaceChildren(...TABS.map(([id, label, icon]) => h('button', { class: id === tab ? 'on' : '', 'aria-current': id === tab ? 'page' : null, onclick: () => go(id) }, h('i', {}, icon), h('span', {}, label))));
    await TABS.find(t => t[0] === name)[3]();
    Motion.scan(view);
    scrollTo(0, keepScroll ? y : 0);
  }

  // ---- callbacks from Android ----
  window.appBack = () => {
    if (dismissDialog) { dismissDialog(); return true; }
    if (Reader.back()) return true;
    if (!$('#sheet').hidden) { closeSheet(); return true; }
    if (tab !== 'home') { go('home'); return true; }
    return false;
  };
  window.appRefresh = () => { if (tab !== 'explore') go(tab, true); };
  window.onDownloadsChanged = () => {
    if (!$('#sheet').hidden) $('#sheet')._paint?.();
    else if (tab === 'downloads' || tab === 'library') go(tab, true);
  };
  window.onSpeechDone = () => Reader.spoken();
  window.onImported = async (key, name, ext) => {
    await Store.upsertBook({ id: key, title: name.replace(/\.(epub|pdf|txt)$/i, ''), authors: [], access: 'local' }, { ext });
    libFilter = 'downloaded'; toast('Imported'); go('library');
  };
  window.onBackupText = async text => {
    try { toast(`Restored ${await Store.restore(text)} books`); await applyUi(); go('profile'); } catch (e) { toast(e.message); }
  };
  window.onNativeError = msg => toast(msg);

  applyUi().then(() => go('home'));
  return { go, detail };
})();
