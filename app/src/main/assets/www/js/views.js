'use strict';
const App = (() => {
  const view = $('#view');
  let tab = 'home', gen = 0, poll = null, lastQuery = { q: '' };
  const GENRES = ['Fiction', 'Mystery', 'Science fiction', 'Fantasy', 'Romance', 'Adventure', 'History', 'Philosophy', 'Poetry', 'Biography', 'Science', 'Children', 'Drama', 'Horror'];
  // Project Gutenberg IDs chosen by hand.
  const PICKS = '1342,84,2701,1661,11,98,174,345,1232,2554,64317,5200';

  // Catalogs write names like "孙武 (Sun Tzu)"; show the readable one.
  const readable = n => String(n).replace(/^[^A-Za-z\u00C0-\u024F]+\(([^)]*[A-Za-z][^)]*)\)$/, '$1');
  const author = b => b.authors?.map(readable).join(', ') || 'Unknown author';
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

  // The owner's books: one spine per category, standing on a shelf.
  let libraryPick = 'All', reloadLibrary = null;
  function ownerShelf() {
    const body = h('div'), el = h('section', { class: 'library', hidden: true }, h('h2', {}, 'The VORQEN Library'), h('p', { class: 'muted' }, 'Chosen and published by VORQEN'), body);
    let books = [], seen = '', shown = 30;
    let groups = new Map();
    const picked = () => libraryPick === 'All' ? books : groups.get(libraryPick);
    function draw() {
      // Rebuilding the shelf must not slide it back to the first spine.
      const at = body.querySelector('.spines')?.scrollLeft || 0;
      groups = new Map();
      books.forEach(b => { const k = b.subjects[0] || 'More books'; groups.set(k, [...groups.get(k) || [], b]); });
      if (!groups.has(libraryPick)) libraryPick = 'All';
      const spines = [['All', books.length], ...[...groups].map(([k, l]) => [k, l.length])];
      fill(body,
        h('div', { class: 'spines' }, spines.map(([k, n], i) => h('button', { class: k === libraryPick ? 'on' : '', 'aria-label': `${k}, ${n} books`, style: `--hue:${(i * 53 + 12) % 360};--tall:${132 + (i * 29) % 34}px`, onclick: () => { libraryPick = k; shown = 30; draw(); } }, h('span', {}, k), h('small', {}, String(n))))),
        h('h3', {}, libraryPick === 'All' ? 'All books' : libraryPick),
        grid(picked().slice(0, shown)),
        picked().length > shown ? h('button', { class: 'wide', onclick: () => { shown += 30; draw(); } }, 'Show more') : []);
      body.querySelector('.spines').scrollLeft = at;
      Motion.scan(el.parentNode);
    }
    const run = () => Catalog.shelf().then(list => {
      const next = list.map(b => b.id + b.title + b.subjects).join();
      el.hidden = !list.length;
      if (next !== seen) { seen = next; books = list; draw(); }
    }).catch(e => { if (!books.length) { el.hidden = false; fill(body, h('div', { class: 'error' }, e.message, h('button', { onclick: run }, 'Retry'))); } });
    reloadLibrary = () => el.isConnected && run();
    run();
    return el;
  }
  // New books appear when the owner comes back to the app.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && tab === 'home') reloadLibrary?.(); });

  // Large featured book that drifts and fades as you scroll.
  function spotlight(load) {
    const el = h('div', { class: 'spotlight', hidden: true });
    load().then(list => {
      const b = list.fresh ? list[0] : list[new Date().getDate() % list.length];
      if (!b) return;
      el.append(h('div', { class: 'glow', style: b.cover ? `background-image:url("${encodeURI(b.cover)}")` : '' }),
        h('button', { class: 'feature', onclick: () => detail(b) }, cover(b), h('div', {}, h('small', {}, list.fresh ? 'Just added to VORQEN' : 'Tonight\'s feature'), h('h2', {}, b.title), h('span', {}, author(b)))));
      el.hidden = false; Motion.scan(el.parentNode);
    }).catch(() => el.remove());
    return el;
  }

  function section(title, note, box, load, item) {
    const el = h('section', {}, h('h2', {}, title), h('p', { class: 'muted' }, note), box);
    const run = () => load().then(list => { if (!list.length) return el.remove(); fill(box, list.map(item)); Motion.scan(el); })
      .catch(e => fill(box, h('div', { class: 'error' }, e.message, h('button', { onclick: run }, 'Retry'))));
    run();
    return el;
  }
  const ranked = (b, i) => h('button', { class: 'ranked', onclick: () => detail(b) }, h('em', {}, String(i + 1).padStart(2, '0')), cover(b), h('div', {}, h('b', {}, b.title), h('span', {}, author(b))));
  const plate = (b, i) => h('button', { class: 'plate' + (i ? '' : ' lead'), onclick: () => detail(b) }, cover(b), h('b', {}, b.title), h('span', {}, author(b)));
  // Line drawings for the genre covers, on a 48 x 48 grid.
  const ART = {
    Fiction: 'M6 10c7-3 13-2 18 2 5-4 11-5 18-2v28c-7-3-13-2-18 2-5-4-11-5-18-2zM24 12v28',
    Mystery: 'M21 7a14 14 0 1 0 0 28 14 14 0 1 0 0-28M31 31l11 11M17 17a5 5 0 1 1 6 6l-1 3M22 30v.5',
    'Science fiction': 'M24 12a12 12 0 1 0 0 24 12 12 0 1 0 0-24M10 31c-5 4-6 7-3 8 5 2 17-3 27-10s15-14 11-16c-2-1-5 0-8 2M39 6v4M37 8h4M8 12h.5',
    Fantasy: 'M10 42V20l5-4 5 4v6h8v-6l5-4 5 4v22zM21 42v-7a3 3 0 0 1 6 0v7M15 16V6l7 3-7 3M33 16V8',
    Romance: 'M24 40C12 32 6 25 6 17a9 9 0 0 1 18-3 9 9 0 0 1 18 3c0 8-6 15-18 23zM34 16c-1-2-3-3-5-2',
    Adventure: 'M24 5a19 19 0 1 0 0 38 19 19 0 1 0 0-38M31 17l-4 10-10 4 4-10zM24 8v3M24 37v3M8 24h3M37 24h3',
    History: 'M8 15L24 6l16 9zM11 19v17M19 19v17M29 19v17M37 19v17M7 40h34M9 36h30',
    Philosophy: 'M14 6h20M14 42h20M16 6c0 10 16 12 16 18S16 32 16 42M32 6c0 10-16 12-16 18s16 8 16 18'
  };
  const drawing = d => {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 48 48'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', d); svg.append(path);
    return svg;
  };
  const INKS = ['#7a2e2a', '#1f2d4d', '#14505a', '#4b2a62', '#8c3b54', '#2f5233', '#8a5a1c', '#33333d'];
  // Genres stand as cloth-bound volumes with a gilt emblem.
  const genreShelf = (names, open) => h('div', { class: 'volumes' }, names.map((g, i) => h('button', { style: `--ink-c:${INKS[i % INKS.length]}`, onclick: () => open(g.toLowerCase()) },
    h('span', { class: 'emblem' }, drawing(ART[g])), h('b', {}, g), h('small', {}, 'No. ' + String(i + 1).padStart(2, '0')))));
  // Languages are postage stamps that greet you.
  const stamps = open => h('div', { class: 'stamps' }, [['Français', 'fr', 'Bonjour', '#2b4a8b'], ['Deutsch', 'de', 'Hallo', '#6d5a12'], ['Español', 'es', 'Hola', '#a3321f'], ['Italiano', 'it', 'Ciao', '#1f6b43'],
    ['Português', 'pt', 'Olá', '#0f6170'], ['中文', 'zh', '你好', '#9b1f2e'], ['日本語', 'ja', 'こんにちは', '#4a3a86'], ['हिन्दी', 'hi', 'नमस्ते', '#a4541a']].map(([name, code, hello, colour]) =>
    h('button', { style: `--ink-c:${colour}`, lang: code, onclick: () => open(code) }, h('span', { class: 'paper' }, h('em', {}, hello), h('b', {}, name), h('i', {}, code.toUpperCase())))));

  async function home() {
    const name = await Store.setting('name', '');
    const books = await Store.all('books');
    const reading = books.filter(b => b.ext && b.readAt && !b.finished).sort((a, b) => b.readAt - a.readAt);
    const count = {};
    books.forEach(b => (b.subjects || []).forEach(s => { const k = s.split(' -- ')[0]; count[k] = (count[k] || 0) + 1; }));
    const taste = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const known = new Set(books.map(b => b.id));
    const hour = new Date().getHours();
    const lang = await Store.setting('bookLang', '');
    const gut = p => Catalog.gutendex({ lang, ...p }).then(r => r.books);
    const favourite = books.filter(b => b.inLibrary || b.later || b.readAt).flatMap(b => b.authors || [])[0];
    let trend;
    const trending = () => trend || (trend = Catalog.trending());
    fill(view, 
      h('header', { class: 'masthead' }, h('small', {}, 'VORQEN'), h('h1', {}, `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}${name ? ', ' + name : ''}`)),
      spotlight(async () => {
        const mine = await Catalog.shelf().catch(() => []);
        if (mine.length) return Object.assign(mine, { fresh: true });
        return (await Catalog.gutendex({ ids: PICKS })).books;
      }),
      reading.length ? h('section', {}, h('h2', {}, 'Continue reading'), reading.slice(0, 3).map(b => h('button', { class: 'continue', onclick: () => Reader.open(b.id) }, cover(b),
        h('div', {}, h('b', {}, b.title), h('span', {}, author(b)), h('progress', { value: b.progress || 0, max: 1 }), h('small', {}, Math.round((b.progress || 0) * 100) + '% read'))))) : null,
      ownerShelf(),
      shelf('Trending worldwide', () => trending(), 'Today on Open Library'),
      shelf('Popular books', () => gut({}), 'Most downloaded on Project Gutenberg'),
      section("Editor's picks", 'A short list chosen by hand', h('div', { class: 'ranks' }), async () => (await gut({ ids: PICKS, lang: '' })).slice(0, 5), ranked),
      section('Hidden gems', 'Public domain books that fewer readers reach', h('div', { class: 'plates' }), async () => (await gut({ page: 20 })).slice(0, 5), plate),
      shelf('Underrated books', async () => (await Catalog.openLibrary({ subject: 'classics', sort: 'rating', lang })).books.filter(b => b.ratings >= 2 && b.ratings <= 60), 'Well rated by a small number of Open Library readers'),
      favourite ? shelf('Books you might like', async () => (await Catalog.search({ author: favourite })).books.filter(b => !known.has(b.id)), 'More from ' + favourite) : null,
      shelf('Recommended for you', async () => (await gut({ topic: taste || 'fiction' })).filter(b => !known.has(b.id)), taste ? 'Because you saved books about ' + taste : 'Save a few books and this shelf adapts to them'),
      h('section', {}, h('h2', {}, 'Genre collections'), genreShelf(GENRES.slice(0, 8), g => explore({ subject: g }))),
      h('section', {}, h('h2', {}, 'International collections'), stamps(l => explore({ lang: l }))),
      shelf('Recently added', () => gut({ sort: 'descending' }), 'Newest on Project Gutenberg'),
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
    const preferred = await Store.setting('bookLang', '');
    const f = 'lang' in lastQuery || !preferred || !Object.keys(lastQuery).length ? lastQuery : { ...lastQuery, lang: preferred };
    const results = h('div'), status = h('div', { 'aria-live': 'polite' });
    const select = (name, options) => h('select', { name, 'aria-label': name }, options.map(([v, l]) => h('option', { value: v, selected: String(f[name] || '') === v }, l)));
    const input = (name, placeholder, type = 'text') => h('input', { name, placeholder, type, value: f[name] || '' });
    const form = h('form', { class: 'search', onsubmit: e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); lastQuery = d; go('explore'); } },
      input('q', 'Search every catalog', 'search'),
      h('details', { open: !!(f.title || f.author || f.lang || f.from || f.to || f.source || f.free) }, h('summary', {}, 'Filters'),
        input('title', 'Title'), input('author', 'Author'), input('subject', 'Genre or subject'), input('isbn', 'ISBN'),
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
      const add = books => {
        if (mine !== gen) return;
        const fresh = books.filter(b => !seen.has(b.id) && seen.add(b.id));
        if (!fresh.length) return;
        all.append(...fresh.map(card)); Motion.scan(view);
        status.replaceChildren(h('p', { class: 'muted' }, 'Still searching more libraries…'));
      };
      const r = await Catalog.search({ ...f, page }, add);
      if (mine !== gen) return;
      status.replaceChildren(...r.errors.map(e => h('div', { class: 'error' }, e, h('button', { onclick: run }, 'Retry'))));
      if (!seen.size) add(r.books); // the offline copy, when every library failed
      status.replaceChildren(...r.errors.map(e => h('div', { class: 'error' }, e, h('button', { onclick: run }, 'Retry'))));
      more.hidden = !r.more; more.disabled = false;
      if (!seen.size && !r.errors.length) status.replaceChildren(empty('No matches', 'Try fewer filters or a different spelling.'));
    }
    run();
  }

  const dlText = d => d.status === 'running' ? `${d.total > 0 ? Math.round(d.bytes / d.total * 100) + '% · ' : ''}${fmtBytes(d.bytes)}${d.speed ? ' · ' + fmtBytes(d.speed) + '/s' : ''}`
    : d.status === 'queued' ? 'In the queue' : d.status === 'done' ? 'On this device · ' + fmtBytes(d.bytes) : d.reason || d.status;
  const bar = d => h('progress', d.total > 0 ? { value: d.bytes, max: d.total } : {});
  const transferButtons = (d, after) => [
    ['running', 'queued', 'waiting'].includes(d.status) && h('button', { onclick: () => { native().pause(d.key); after(); } }, 'Pause'),
    ['paused', 'waiting', 'failed'].includes(d.status) && h('button', { onclick: () => { native().resume(d.key); after(); } }, d.status === 'failed' ? 'Retry' : 'Resume'),
    d.status !== 'done' && h('button', { onclick: () => { native().remove(d.key); after(); } }, 'Cancel')];
  function editionList(work) {
    const el = h('section', {}, h('h2', {}, 'Editions'), h('p', { class: 'muted' }, 'Loading editions…'));
    Catalog.editions(work).then(list => {
      if (!list.length) return el.remove();
      el.lastChild.replaceWith(h('div', {}, list.map(x => h('div', { class: 'edition' }, h('b', {}, x.title),
        h('small', {}, [x.publisher, x.date, x.language?.toUpperCase(), x.format, x.pages && x.pages + ' pages', x.isbn && 'ISBN ' + x.isbn].filter(Boolean).join(' · '))))));
    }).catch(() => el.remove());
    return el;
  }

  // The user's chosen book has no download: offer lawful copies found elsewhere.
  function copyFinder(book) {
    const el = h('section', {}, h('h2', {}, 'Free editions'), h('p', { class: 'muted' }, 'Searching the open libraries…'));
    const run = () => Catalog.findCopies(book).then(({ copies, failed }) => {
      fill(el, h('h2', {}, 'Free editions'),
        copies.map(x => h('button', { class: 'ranked', onclick: () => detail(x) }, cover(x), h('div', {}, h('b', {}, x.title), h('span', {}, [x.file.ext.toUpperCase(), x.language?.toUpperCase(), x.source === 'gutenberg' ? 'Project Gutenberg' : 'Open Library'].filter(Boolean).join(' · '))))),
        !copies.length && h('p', { class: 'muted' }, failed ? 'Some libraries could not be reached.' : 'None found. If you own a DRM-free EPUB or PDF, you can import it.'),
        !copies.length && failed && h('button', { onclick: run }, 'Retry'),
        !copies.length && native() && h('button', { onclick: () => native().pickImport() }, 'Import my copy'));
    });
    run();
    return el;
  }

  // ---- book page ----
  const closeSheet = () => { $('#sheet').hidden = true; $('#sheet').replaceChildren(); };
  const downloads = () => native() ? JSON.parse(native().downloads()) : [];

  // The printed barcode for an ISBN (EAN-13), so the back cover carries the book's own number.
  function barcode(isbn) {
    const n = String(isbn || '').replace(/[^0-9]/g, '');
    if (n.length !== 13 || [...n].reduce((a, c, i) => a + c * (i % 2 ? 3 : 1), 0) % 10) return null;
    const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    const R = L.map(x => [...x].map(b => 1 - b).join('')), G = R.map(x => [...x].reverse().join(''));
    const mix = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'][n[0]];
    const bits = '101' + [...n.slice(1, 7)].map((d, i) => (mix[i] === 'L' ? L : G)[d]).join('') + '01010' + [...n.slice(7)].map(d => R[d]).join('') + '101';
    const c = h('canvas', { width: bits.length, height: 34 }), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, 34); x.fillStyle = '#000';
    [...bits].forEach((b, i) => b === '1' && x.fillRect(i, 0, 1, 34));
    return h('div', { class: 'barcode' }, c, h('small', {}, n));
  }

  // A solid book the reader turns by hand. Real photos are used when the publisher added them;
  // otherwise the spine and back are made from the front artwork, like a wraparound jacket.
  function book3d(b) {
    let turn = -28, tilt = 6, from = null, speed = 0, gliding = 0;
    const art = b.cover ? b.cover.replace(/(covers\.openlibrary\.org\/b\/id\/\d+)-M\.jpg/, '$1-L.jpg') : '';
    const wrap = () => art && h('i', { class: 'jacket', style: `background-image:url("${encodeURI(art)}")` });
    const photo = src => h('img', { src, alt: '' });
    const front = cover({ ...b, cover: art });
    front.classList.add('face', 'front');
    front.append(h('i', { class: 'gloss' }), h('i', { class: 'shade' }));
    const blurb = plain(b.description).replace(/\s+/g, ' ').slice(0, 300);
    const back = h('div', { class: 'face back' }, b.back ? photo(b.back) : [wrap(), h('div', { class: 'print' }, h('b', {}, b.title), h('em', {}, author(b)), blurb && h('p', {}, blurb), h('div', { class: 'foot' }, h('small', {}, b.publisher || ''), barcode(b.isbn)))], h('i', { class: 'shade' }));
    const spine = h('div', { class: 'face spine' }, b.spine ? photo(b.spine) : [wrap(), h('span', {}, b.title), h('small', {}, (b.authors?.[0] || '').split(' ').pop())], h('i', { class: 'shade' }));
    const leaves = name => h('div', { class: 'face ' + name }, h('i', { class: 'shade' }));
    const faces = [[front, 0], [back, 180], [spine, -90], [leaves('edge'), 90]];
    const solid = h('div', { class: 'solid' }, faces.map(f => f[0]), leaves('top'), leaves('bottom'));
    const floor = h('i', { class: 'floor' });
    function pose() {
      solid.style.transform = `rotateX(${-tilt}deg) rotateY(${turn}deg)`;
      // Light comes from the front left: faces turning away from it fall into shadow.
      faces.forEach(([face, facing]) => face.style.setProperty('--dark', (.55 * (1 - Math.max(0, Math.cos((turn + facing + 20) * Math.PI / 180)))).toFixed(2)));
      front.style.setProperty('--glare', ((((turn % 360) + 540) % 360 - 180) * 1.6).toFixed(0) + '%');
      const r = turn * Math.PI / 180;
      floor.style.transform = `scaleX(${((Math.abs(Math.cos(r)) * 190 + Math.abs(Math.sin(r)) * 38) / 190).toFixed(2)})`;
    }
    // A flick carries on briefly and settles, as a real object would. It never starts on its own.
    function glide() {
      speed *= .92;
      if (Math.abs(speed) < .25 || document.documentElement.classList.contains('still')) return;
      turn += speed; pose(); gliding = requestAnimationFrame(glide);
    }
    const stop = () => { if (!from) return; from = null; if (performance.now() - from_at < 80) glide(); };
    let from_at = 0;
    const el = h('div', { class: 'book3d', tabIndex: 0, role: 'img', 'aria-label': `${b.title}. Drag to turn the book.`,
      onpointerdown: e => { cancelAnimationFrame(gliding); speed = 0; from = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); },
      onpointermove: e => {
        if (!from) return;
        speed = Math.max(-18, Math.min(18, (e.clientX - from[0]) * .8));
        turn += speed;
        tilt = Math.max(-22, Math.min(22, tilt + (e.clientY - from[1]) * .35));
        from = [e.clientX, e.clientY]; from_at = performance.now(); pose();
      },
      onpointerup: stop, onpointercancel: () => { from = null; },
      onkeydown: e => { const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (step) { turn += step; pose(); } } }, floor, solid);
    el.style.setProperty('--hue', [...b.title].reduce((a, c) => a + c.charCodeAt(0), 0) % 360);
    pose();
    return el;
  }
  // Repainting the page must not undo the angle the reader chose.
  function turnable(sheet, b) {
    const key = [b.id, b.title, b.cover, b.back?.length, b.spine?.length, b.description?.length, b.isbn].join();
    if (sheet._bookKey !== key) { sheet._bookKey = key; sheet._book = book3d(b); }
    return sheet._book;
  }

  // The other editions of an owner's book. Each is downloaded and read on its own.
  function formats(book, again, sheet) {
    const main = downloads().find(d => d.key === book.id)?.ext || book.file.ext;
    return h('div', { class: 'formats' }, book.files.filter(f => f.ext !== main).map(f => {
      const id = `${book.id}.${f.ext}`, dl = downloads().find(d => d.key === id), name = f.ext.toUpperCase();
      const get = () => download({ ...book, id, file: f, files: undefined, title: book.title, variantOf: book.id }).then(again);
      if (dl?.status === 'done') return h('button', { onclick: () => { closeSheet(); Reader.open(id); } }, `Read ${name}`);
      if (dl && dl.status !== 'failed') {
        clearTimeout(sheet._more);
        if (dl.status !== 'paused') sheet._more = setTimeout(() => { if (!sheet.hidden && sheet.dataset.id === book.id) again(); }, 800);
        return h('div', { class: 'progress-box' }, h('b', {}, `${name} · ${dlText(dl)}`), bar(dl), h('div', { class: 'two' }, transferButtons(dl, again)));
      }
      return h('button', { onclick: get }, `Download ${name}${f.size ? ' · ' + fmtBytes(f.size) : ''}`);
    }));
  }

  async function detail(seed) {
    const sheet = $('#sheet'); sheet.hidden = false; sheet.dataset.id = seed.id; sheet.scrollTop = 0;
    let book = await Store.get('books', seed.id) || seed;
    // A saved copy of an owner's book may be older than the shelf: newer formats must still show.
    if (book.source === 'shelf') {
      const now = (await Catalog.shelf().catch(() => [])).find(x => x.id === book.id);
      if (now) book = { ...book, file: now.file, files: now.files };
    }
    const paint = async loading => {
      const saved = await Store.get('books', book.id);
      const dl = downloads().find(d => d.key === book.id);
      const actions = h('div', { class: 'actions' });
      if (dl?.status === 'done' || (saved?.ext && !native())) actions.append(h('button', { class: 'primary', onclick: () => { closeSheet(); Reader.open(book.id); } }, saved?.progress ? 'Continue reading' : (saved?.ext === 'pdf' ? 'View PDF' : 'Read now')));
      else if (dl && dl.status !== 'failed') {
        actions.append(h('div', { class: 'progress-box' }, h('b', {}, dlText(dl)), bar(dl), h('div', { class: 'two' }, transferButtons(dl, () => paint()))));
        clearTimeout(sheet._poll);
        if (dl.status !== 'paused') sheet._poll = setTimeout(() => { if (!sheet.hidden && sheet.dataset.id === book.id) paint(); }, 800);
      }
      else if (book.file) actions.append(h('button', { class: native() ? '' : 'primary', onclick: () => download(book).then(() => paint()) }, `Download ${book.file.ext.toUpperCase()}${book.file.size ? ' · ' + fmtBytes(book.file.size) : ''}`));
      // With a connection a book can be read straight away; downloading is for offline.
      if (native() && book.file && dl?.status !== 'done') actions.prepend(h('button', { class: 'primary', onclick: async () => {
        const s = await Store.upsertBook(book);
        await Store.put('books', { ...book, ...s, file: book.file, ext: book.file.ext });
        closeSheet(); Reader.open(book.id);
      } }, saved?.progress ? 'Continue reading online' : 'Read online'));
      if (book.source === 'shelf' && book.files?.length > 1) actions.append(formats(book, () => paint(), sheet));
      else if (book.files?.length > 1 && !dl) actions.append(...book.files.filter(f => f.ext !== book.file.ext).map(f => h('button', { onclick: () => download({ ...book, file: f }).then(() => paint()) }, `Download as ${f.ext.toUpperCase()}`)));
      if (!book.file && loading) actions.append(h('button', { class: 'primary', disabled: true }, 'Checking availability…'));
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
      actions.append(h('button', { onclick: async () => { const x = await Store.upsertBook(book); await Store.put('books', { ...x, inLibrary: !x.inLibrary }); paint(); } }, saved?.inLibrary ? '✓ In library' : '+ Add to library'));
      const why = !book.file && !dl && !saved?.ext && !loading && { restricted: 'This edition is in copyright or its status is unknown, so VORQEN cannot download it.', borrow: 'This edition is only lent by libraries, so VORQEN cannot download it.', buy: 'This is a paid edition, so VORQEN cannot download it.', catalog: 'VORQEN found no free, lawful copy of this edition.' }[book.access];
      const finder = !loading && !book.file && !dl && !saved?.ext ? (sheet._finder ||= copyFinder(book)) : null;
      fill(sheet, h('button', { class: 'close', onclick: closeSheet, 'aria-label': 'Back' }, '←'),
        h('div', { class: 'backdrop', style: book.cover ? `background-image:url("${encodeURI(book.cover)}")` : '' }), h('div', { class: 'hero' }, turnable(sheet, { ...book, back: seed.back || book.back, spine: seed.spine || book.spine })), h('p', { class: 'turn-hint' }, 'Drag the book to turn it'), h('h1', {}, book.title), h('p', { class: 'by' }, author(book)),
        h('p', { class: 'meta' }, [book.year, book.language?.toUpperCase(), book.rating && `★ ${book.rating.toFixed(1)} (${book.ratings || 0})`].filter(Boolean).join(' · ')),
        h('span', { class: 'badge' }, book.ext && !book.source ? 'Imported' : Catalog.LABEL[book.access] || 'No free copy'),
        why && h('p', { class: 'muted' }, why), book.file?.license && h('p', { class: 'muted' }, 'Licence: ' + ({ 'public-domain': 'Public domain', cc: 'Creative Commons', 'open-access': 'Open access', own: 'Shared by the author', permission: 'Shared with permission' }[book.file.license] || Catalog.licenceName(book.file.license))), actions, finder,
        saved?.collections?.length ? h('p', { class: 'muted' }, 'In: ' + saved.collections.join(', ')) : null,
        h('dl', { class: 'facts' }, [['Genre', (book.subjects || []).slice(0, 3).join(', ')], ['First published', book.year], ['Language', book.language?.toUpperCase()], ['Formats', (book.files?.length ? book.files : book.file ? [book.file] : []).map(f => f.ext.toUpperCase()).join(', ')]].filter(x => x[1]).map(([k, val]) => h('div', {}, h('dt', {}, k), h('dd', {}, String(val))))),
        book.description && h('section', {}, h('h2', {}, 'About this book'), h('p', {}, book.description)),
        book.authorBio && h('section', {}, h('h2', {}, 'About the author'), h('p', {}, book.authorBio)),
        book.subjects?.length ? h('div', { class: 'chips wrap' }, book.subjects.map(s => h('button', { onclick: () => { closeSheet(); explore({ subject: s.split(' -- ')[0] }); } }, s))) : null,
        book.work && !loading ? (sheet._editions ||= editionList(book.work)) : null,
        book.authors?.[0] && !loading ? (sheet._related ||= shelf('More by ' + readable(book.authors[0]), async () => {
          const lang = { eng: 'en' }[book.language] || book.language?.slice(0, 2), title = book.title.toLowerCase();
          const found = (await Catalog.search({ author: book.authors[0], lang })).books;
          return found.filter(x => x.id !== book.id && x.title.toLowerCase() !== title && (!x.language || !lang || x.language.startsWith(lang))).slice(0, 12);
        })) : null);
    };
    sheet._related = null; sheet._editions = null; sheet._finder = null;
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
    const result = native().download(book.id, book.file.url, book.title, book.file.ext, book.file.md5 || '');
    if (result === 'duplicate') return toast('Already downloaded or downloading');
    if (result !== 'ok') return toast(result);
    const saved = await Store.upsertBook(book);
    await Store.put('books', { ...saved, ...book, collections: saved.collections, ext: book.file.ext });
    toast('Download started');
    // Keep the pictures on the phone too, so a downloaded book has its cover offline.
    if (book.source === 'shelf') keepPictures(saved.id);
  }
  async function keepPictures(id) {
    for (const key of ['cover', 'back', 'spine']) {
      const url = (await Store.get('books', id))?.[key];
      if (!url?.startsWith('https://raw.githubusercontent.com/')) continue;
      try {
        const blob = await (await fetch(url)).blob();
        const data = await new Promise(done => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob); });
        const now = await Store.get('books', id);
        await Store.put('books', { ...now, [key]: data });
      } catch { /* the address still works when online */ }
    }
  }

  // ---- library ----
  let libFilter = 'all', libSort = 'recent', libFind = '';
  async function library() {
    const mine = gen;
    for (const d of downloads()) if (d.status === 'done') await identify(d.key);
    const marked = new Set((await Store.all('notes')).filter(n => n.kind === 'bookmark').map(n => n.book));
    const books = (await Store.all('books')).filter(b => !b.variantOf).filter(b => b.inLibrary || b.ext || b.later || b.finished || b.readAt || b.collections?.length || marked.has(b.id));
    const shelves = await Store.setting('shelves', []);
    if (mine !== gen) return;
    const done = new Set(downloads().filter(d => d.status === 'done').map(d => d.key));
    const has = b => native() ? done.has(b.id) : !!b.ext;
    const custom = [...new Set([...shelves, ...books.flatMap(b => b.collections || [])])].sort();
    const filters = [['all', 'All books', () => true], ['downloaded', 'Downloaded', has], ['reading', 'Currently reading', b => b.readAt && !b.finished], ['done', 'Finished', b => b.finished], ['later', 'Saved for later', b => b.later], ['marked', 'Bookmarked', b => marked.has(b.id)], ...custom.map(x => ['c:' + x, x, b => b.collections?.includes(x)])];
    const current = filters.find(f => f[0] === libFilter) || filters[0];
    const sorts = { recent: (a, b) => (b.readAt || b.addedAt) - (a.readAt || a.addedAt), title: (a, b) => a.title.localeCompare(b.title), author: (a, b) => author(a).localeCompare(author(b)), progress: (a, b) => (b.progress || 0) - (a.progress || 0) };
    const list = h('div');
    const draw = () => {
      const found = books.filter(current[2]).filter(b => (b.title + ' ' + author(b)).toLowerCase().includes(libFind.toLowerCase())).sort(sorts[libSort]);
      fill(list, found.length ? grid(found) : empty('This shelf is empty', 'Books you add, download or finish appear here.', h('button', { class: 'primary', onclick: () => go('explore') }, 'Find a book')));
      Motion.scan(view);
    };
    const newShelf = async () => {
      const name = await ask('New shelf', { input: 'Shelf name', ok: 'Create' });
      if (!name) return;
      await Store.set('shelves', [...new Set([...shelves, name])]); libFilter = 'c:' + name; go('library');
    };
    const dropShelf = async () => {
      if (!await ask('Delete this shelf?', { text: 'The books stay in your library.', ok: 'Delete' })) return;
      const name = current[1];
      await Store.set('shelves', shelves.filter(x => x !== name));
      for (const b of books.filter(current[2])) await Store.put('books', { ...b, collections: b.collections.filter(x => x !== name) });
      libFilter = 'all'; go('library');
    };
    fill(view, h('header', { class: 'masthead' }, h('h1', {}, 'My Library')),
      h('div', { class: 'chips' }, filters.map(f => h('button', { class: f === current ? 'on' : '', onclick: () => { libFilter = f[0]; go('library'); } }, f[1])), h('button', { onclick: newShelf }, '+ New shelf')),
      h('div', { class: 'two' }, h('input', { type: 'search', placeholder: 'Search', value: libFind, oninput: e => { libFind = e.target.value; draw(); } }),
        h('select', { 'aria-label': 'Sort', onchange: e => { libSort = e.target.value; draw(); } }, [['recent', 'Recent'], ['title', 'Title'], ['author', 'Author'], ['progress', 'Progress']].map(([val, l]) => h('option', { value: val, selected: val === libSort }, l)))),
      h('button', { class: 'wide', onclick: () => native() ? native().pickImport() : toast('Import needs the Android app') }, '+ Import EPUB, PDF or TXT'),
      current[0].startsWith('c:') ? h('button', { class: 'wide', onclick: dropShelf }, 'Delete this shelf') : null,
      list);
    draw();
  }

  // ---- downloads ----
  async function downloadsView() {
    const mine = gen;
    const books = new Map((await Store.all('books')).map(b => [b.id, b]));
    const list = downloads().sort((a, b) => b.added - a.added);
    if (mine !== gen) return;
    const info = native() ? JSON.parse(native().storage()) : { used: 0, free: 0 };
    const history = native() ? JSON.parse(native().history()) : [];
    const again = () => downloadsView();
    const row = d => h('div', { class: 'dl' }, h('div', {}, h('b', {}, books.get(d.key)?.title || d.title), h('small', {}, dlText(d)), d.status !== 'done' && d.status !== 'failed' && bar(d),
      h('div', { class: 'dl-actions' }, d.status === 'done' && h('button', { onclick: () => Reader.open(d.key) }, 'Read'), transferButtons(d, again),
        d.status === 'done' && h('button', { onclick: async () => { if (await ask('Remove download?', { text: 'Your notes and reading progress are kept.', ok: 'Remove' })) { native().remove(d.key); again(); } } }, 'Remove'))));
    const groups = [['Active', ['running', 'queued', 'waiting']], ['Paused', ['paused']], ['Failed', ['failed']], ['Completed', ['done']]]
      .map(([title, states]) => [title, list.filter(d => states.includes(d.status))]).filter(g => g[1].length);
    const y = scrollY;
    fill(view, h('header', { class: 'masthead' }, h('h1', {}, 'Downloads'), h('p', { class: 'muted' }, `${fmtBytes(info.used)} used by books · ${fmtBytes(info.free)} free`)),
      groups.length ? groups.map(([title, items]) => h('section', {}, h('h2', {}, title), items.map(row))) : empty('Nothing downloaded yet', 'Free books you download are kept here for offline reading.'),
      history.length ? h('section', {}, h('h2', {}, 'History'), history.slice(0, 20).map(x => h('p', { class: 'muted' }, `${x.title} · ${x.event === 'done' ? 'downloaded' : x.event} · ${new Date(x.at).toLocaleDateString()}`)),
        h('button', { onclick: () => { native().clearHistory(); again(); } }, 'Clear history')) : null);
    scrollTo(0, y);
    clearTimeout(poll);
    if (list.some(d => ['running', 'queued', 'waiting'].includes(d.status))) poll = setTimeout(() => { if (tab === 'downloads') downloadsView(); }, 1000);
  }

  // ---- profile ----
  async function profile() {
    const [name, goal, key, ui] = await Promise.all([Store.setting('name', ''), Store.setting('goal', 20), Store.setting('googleKey', ''), Store.setting('ui', {})]);
    const [bookLang, wifiOnly, track] = await Promise.all([Store.setting('bookLang', ''), Store.setting('wifiOnly', false), Store.setting('track', true)]);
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
        field('App theme', h('select', { onchange: e => uiSet('theme', e.target.value) }, [['', 'Follow system'], ['paper', 'Warm Paper'], ['light', 'Pure Light'], ['dark', 'Premium Dark'], ['midnight', 'Midnight']].map(([v, l]) => h('option', { value: v, selected: (ui.theme || '') === v }, l)))),
        h('div', { class: 'accents', role: 'group', 'aria-label': 'Accent colour' }, Object.entries(ACCENTS).map(([name, c]) => h('button', { 'aria-label': name, title: name, class: (ui.accent || 'oxblood') === name ? 'on' : '', style: `background:${c[0]}`, onclick: () => uiSet('accent', name) }))),
        field('Interface text size', h('select', { onchange: e => uiSet('scale', +e.target.value) }, [[1, 'Standard'], [1.15, 'Large'], [1.3, 'Largest']].map(([v, l]) => h('option', { value: v, selected: (ui.scale || 1) === v }, l)))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!ui.contrast, onchange: e => uiSet('contrast', e.target.checked) }), 'High contrast'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!ui.still, onchange: e => uiSet('still', e.target.checked) }), 'Reduce motion'),
        field('Google Books API key (optional)', h('input', { value: key, placeholder: 'Raises Google search limits', onchange: e => Store.set('googleKey', e.target.value.trim()) }))),
      h('section', {}, h('h2', {}, 'Language and downloads'),
        field('Preferred book language', h('select', { onchange: e => Store.set('bookLang', e.target.value) }, [['', 'Any'], ['en', 'English'], ['fr', 'French'], ['de', 'German'], ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['hi', 'Hindi']].map(([val, l]) => h('option', { value: val, selected: bookLang === val }, l)))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: wifiOnly, onchange: e => { Store.set('wifiOnly', e.target.checked); native()?.setWifiOnly(e.target.checked); } }), 'Download on Wi-Fi only')),
      h('section', {}, h('h2', {}, 'Reading history'), books.filter(b => b.readAt).sort((a, b) => b.readAt - a.readAt).slice(0, 8).map(b => h('p', { class: 'muted' }, `${b.title} · ${Math.round((b.progress || 0) * 100)}% · ${new Date(b.readAt).toLocaleDateString()}`)),
        books.some(b => b.readAt) ? null : h('p', { class: 'muted' }, 'Books you open will be listed here.')),
      h('section', {}, h('h2', {}, 'Privacy and storage'), h('p', { class: 'muted' }, 'Your library stays on this phone. Searches go to the book catalogs.'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: track, onchange: e => Store.set('track', e.target.checked) }), 'Record reading time'),
        h('button', { class: 'wide', onclick: async () => { if (await ask('Clear reading time?', { text: 'Books, notes and progress are kept.', ok: 'Clear' })) { await Store.clear('stats'); go('profile'); } } }, 'Clear reading statistics'),
        h('button', { class: 'wide', onclick: async () => { if (await ask('Delete all downloads?', { text: 'Imported books are deleted too. Notes and progress are kept.', ok: 'Delete' })) { downloads().forEach(d => native().remove(d.key)); toast('Downloads deleted'); } } }, 'Delete all downloads')),
      h('section', {}, h('h2', {}, 'Backup'), h('p', { class: 'muted' }, 'Saves your library, progress, notes and statistics to a file. Book files are not included.'),
        h('button', { class: 'wide', onclick: async () => { const json = await Store.backup(); native() ? native().saveBackup(json) : toast('Backup needs the Android app'); } }, 'Back up'),
        h('button', { class: 'wide', onclick: () => native() ? native().openBackup() : toast('Restore needs the Android app') }, 'Restore'),
        h('button', { class: 'wide', onclick: async () => { await Store.clear('cache'); toast('Catalog cache cleared'); } }, 'Clear catalog cache')));
  }

  // accent: [on light themes, on dark themes]
  const ACCENTS = { oxblood: ['#8a2f27', '#e08a72'], forest: ['#2f6249', '#7fc4a0'], indigo: ['#3a4a8c', '#9fb0f0'], plum: ['#6d3560', '#d79ac6'], amber: ['#8a5a14', '#e0b260'] };
  async function applyUi() {
    const ui = await Store.setting('ui', {});
    const theme = ui.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'paper');
    const dark = theme === 'dark' || theme === 'midnight';
    const root = document.documentElement;
    root.dataset.theme = theme;
    const accent = ACCENTS[ui.accent] || ACCENTS.oxblood;
    root.style.setProperty('--accent', accent[dark ? 1 : 0]);
    root.style.setProperty('--on-accent', dark ? '#14100f' : '#fff8f0');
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
  window.onDownloadsChanged = async () => {
    for (const d of downloads()) if (d.status === 'done') await identify(d.key);
    if (!$('#sheet').hidden) $('#sheet')._paint?.();
    else if (tab === 'downloads' || tab === 'library') go(tab, true);
  };
  window.onSpeechDone = () => Reader.spoken();
  window.onImported = async (key, name, ext) => {
    await Store.upsertBook({ id: key, title: name.replace(/\.(epub|pdf|txt)$/i, ''), authors: [], access: 'local' }, { ext });
    await identify(key);
    libFilter = 'downloaded'; libFind = ''; toast('Imported'); go('library');
  };
  window.onBackupText = async text => {
    try { toast(`Restored ${await Store.restore(text)} books`); await applyUi(); go('profile'); } catch (e) { toast(e.message); }
  };
  window.onNativeError = msg => toast(msg);

  applyUi().then(() => go('home')).then(() => Catalog.sync()).catch(() => {});
  return { go, detail };
})();
