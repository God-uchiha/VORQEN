'use strict';
const Reader = (() => {
  const DEFAULTS = { theme: 'light', font: 'serif', size: 19, line: 1.6, margin: 24, paged: false, original: true };
  let S = null; // open session

  // ---- text offsets: positions survive font and layout changes ----
  const textNodes = root => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), out = []; let n; while ((n = w.nextNode())) out.push(n); return out; };
  function offsetOf(root, node, off) {
    const r = document.createRange(); r.setStart(root, 0); r.setEnd(node, off); return r.toString().length;
  }
  function rangeAt(root, start, end = start) {
    const r = document.createRange(); let pos = 0, started = false;
    const nodes = textNodes(root);
    if (!nodes.length) return null;
    for (const n of nodes) {
      const len = n.nodeValue.length;
      if (!started && start < pos + len) { r.setStart(n, start - pos); started = true; if (end === start) { r.setEnd(n, start - pos + 1); return r; } }
      if (started && end <= pos + len) { r.setEnd(n, end - pos); return r; }
      pos += len;
    }
    const last = nodes[nodes.length - 1];
    if (!started) r.setStart(last, 0);
    r.setEnd(last, last.nodeValue.length);
    return r;
  }
  function firstVisibleOffset() {
    const box = S.scroller.getBoundingClientRect();
    let pos = 0;
    for (const n of textNodes(S.content)) {
      const r = document.createRange(); r.selectNodeContents(n);
      const rects = [...r.getClientRects()];
      if (rects.some(q => S.cfg.paged ? q.right > box.left + 1 && q.left < box.right : q.bottom > box.top + 4)) {
        // Narrow to the first visible character inside this node.
        let lo = 0, hi = n.nodeValue.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1, c = document.createRange();
          c.setStart(n, mid); c.setEnd(n, mid + 1);
          const q = c.getBoundingClientRect();
          if (S.cfg.paged ? q.left >= box.left - 1 : q.bottom > box.top + 4) hi = mid; else lo = mid + 1;
        }
        return pos + lo;
      }
      pos += n.nodeValue.length;
    }
    return 0;
  }
  const pageWidth = () => S.scroller.clientWidth;
  const pageCount = () => Math.max(1, Math.round(S.scroller.scrollWidth / pageWidth()));
  function scrollToOffset(off) {
    const sc = S.scroller;
    if (!off) { sc.scrollTop = 0; sc.scrollLeft = 0; return; }
    const r = rangeAt(S.content, off); if (!r) return;
    const q = r.getBoundingClientRect(), box = sc.getBoundingClientRect();
    if (S.cfg.paged) sc.scrollLeft = Math.floor((q.left - box.left + sc.scrollLeft) / pageWidth()) * pageWidth();
    else sc.scrollTop += q.top - box.top - 8;
  }

  // ---- progress ----
  function fraction() {
    if (S.pdf) return (S.ch + 1) / S.count;
    const len = S.content.textContent.length || 1;
    const sc = S.scroller;
    const atEnd = S.cfg.paged ? sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 4 : sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4;
    return (S.ch + (atEnd ? 1 : Math.min(1, S.off / len))) / S.count;
  }
  async function save() {
    if (!S || !S.ready) return;
    if (!S.pdf) S.off = firstVisibleOffset();
    const progress = fraction();
    S.book = { ...S.book, position: { ch: S.ch, off: S.off }, progress, readAt: Date.now(), finished: S.book.finished || progress > 0.995 };
    S.foot.textContent = S.pdf ? `Page ${S.ch + 1} of ${S.count}` : `${S.ch + 1} of ${S.count} · ${Math.round(progress * 100)}%`;
    await Store.upsertBook(S.book, { position: S.book.position, progress, readAt: S.book.readAt, finished: S.book.finished });
  }
  const saveSoon = () => { clearTimeout(S.saveTimer); S.saveTimer = setTimeout(save, 300); S.active = Date.now(); };

  async function show(ch, off = 0, anchor) {
    if (ch < 0 || ch >= S.count) return;
    S.ready = false; S.ch = ch; S.off = off; hideSelection();
    const root = await S.doc.chapter(ch);
    S.content.replaceChildren(...root.childNodes);
    S.bookCss = root.bookCss || ''; applyBookStyle();
    (await notesFor()).filter(n => n.kind === 'highlight' && n.ch === ch).forEach(mark);
    const a = anchor && S.content.querySelector(`[data-anchor="${CSS.escape(anchor)}"]`);
    if (a) { S.off = off = offsetOf(S.content, a, 0); }
    await new Promise(requestAnimationFrame);
    scrollToOffset(off);
    S.ready = true; await save();
  }
  function turn(dir) {
    if (S.pdf) return;
    const sc = S.scroller;
    S.active = Date.now();
    if (!S.cfg.paged) return show(S.ch + dir);
    const page = Math.round(sc.scrollLeft / pageWidth()) + dir;
    if (page < 0) { if (S.ch > 0) return show(S.ch - 1).then(() => { sc.scrollLeft = (pageCount() - 1) * pageWidth(); save(); }); return; }
    if (page >= pageCount()) return show(S.ch + 1);
    sc.scrollLeft = page * pageWidth(); saveSoon();
  }

  // ---- highlights and notes ----
  const notesFor = async () => (await Store.all('notes')).filter(n => n.book === S.book.id);
  function mark(n) {
    const r = rangeAt(S.content, n.start, n.end); if (!r) return;
    const nodes = textNodes(S.content).filter(t => r.intersectsNode(t));
    for (const t of nodes) {
      const a = t === r.startContainer ? r.startOffset : 0, b = t === r.endContainer ? r.endOffset : t.nodeValue.length;
      if (b <= a) continue;
      const part = document.createRange(); part.setStart(t, a); part.setEnd(t, b);
      part.surroundContents(h('mark', { class: n.note ? 'noted' : '', title: n.note || '' }));
    }
  }
  function selection() {
    const s = getSelection();
    if (!S || S.pdf || !s.rangeCount || s.isCollapsed) return null;
    const r = s.getRangeAt(0);
    if (!S.content.contains(r.commonAncestorContainer)) return null;
    return { start: offsetOf(S.content, r.startContainer, r.startOffset), end: offsetOf(S.content, r.endContainer, r.endOffset), text: r.toString() };
  }
  const hideSelection = () => S && S.selbar && (S.selbar.hidden = true);
  async function addNote(sel, withText) {
    const note = withText ? await ask('Add a note', { input: 'Your thoughts', ok: 'Save' }) : '';
    if (withText && !note) return;
    const rec = { id: crypto.randomUUID(), book: S.book.id, kind: 'highlight', ch: S.ch, ...sel, note, at: Date.now() };
    await Store.put('notes', rec); mark(rec); getSelection().removeAllRanges(); hideSelection(); toast(withText ? 'Note saved' : 'Highlighted');
  }
  function copy(text) {
    if (native()) native().copy(text); else navigator.clipboard?.writeText(text);
    toast('Copied');
  }
  async function define(word) {
    word = word.trim().split(/\s+/)[0].replace(/[^\p{L}'-]/gu, '');
    if (!word) return;
    panel('Dictionary', h('p', {}, 'Looking up “' + word + '”…'));
    try {
      const d = await getJSON(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`, { ttl: 864e5 * 30 });
      panel(d[0].word, d[0].phonetic && h('p', { class: 'muted' }, d[0].phonetic),
        d[0].meanings.map(m => [h('h4', {}, m.partOfSpeech), h('ol', {}, m.definitions.slice(0, 3).map(x => h('li', {}, x.definition)))]));
    } catch { panel('Dictionary', h('p', {}, 'No definition found. Lookups need a connection and cover English words.')); }
  }

  // ---- panels ----
  function panel(title, ...body) {
    S.panel.replaceChildren(h('div', { class: 'panel-head' }, h('h3', {}, title), h('button', { onclick: closePanel, 'aria-label': 'Close' }, '✕')), h('div', { class: 'panel-body' }, ...body));
    S.panel.hidden = false;
  }
  const closePanel = () => { S.panel.hidden = true; };
  const jump = (ch, off, anchor) => { closePanel(); return S.pdf ? pdfGo(ch) : show(ch, off, anchor); };

  function contents() {
    if (S.pdf) return panel('Go to page', h('input', { type: 'number', min: 1, max: S.count, value: S.ch + 1, onchange: e => jump(Math.min(S.count, Math.max(1, +e.target.value || 1)) - 1) }));
    panel('Contents', S.doc.toc.map(t => h('button', { class: 'row' + (t.ch === S.ch ? ' on' : ''), style: `padding-left:${12 + t.depth * 16}px`, onclick: () => jump(t.ch, 0, t.anchor) }, t.label)));
  }
  async function marks() {
    const list = (await notesFor()).sort((a, b) => a.ch - b.ch || a.start - b.start);
    panel('Bookmarks and notes', list.length ? list.map(n => h('div', { class: 'note' },
      h('button', { class: 'row', onclick: () => jump(n.ch, n.start) }, h('small', {}, (n.kind === 'bookmark' ? 'Bookmark' : 'Highlight') + (S.pdf ? ' · page ' + (n.ch + 1) : ' · section ' + (n.ch + 1))), h('span', {}, n.text), n.note && h('em', {}, n.note)),
      h('button', { 'aria-label': 'Delete', onclick: async () => { await Store.del('notes', n.id); if (!S.pdf) await show(S.ch, S.off); marks(); } }, '✕'))) : h('p', { class: 'muted' }, 'Nothing saved yet. Tap the ribbon to bookmark a page, or select text to highlight it.'));
  }
  async function bookmark() {
    if (!S.pdf) S.off = firstVisibleOffset();
    const id = `bm-${S.book.id}-${S.ch}-${S.off}`;
    if (await Store.get('notes', id)) { await Store.del('notes', id); return toast('Bookmark removed'); }
    const text = S.pdf ? 'Page ' + (S.ch + 1) : S.content.textContent.slice(S.off, S.off + 100).trim() || 'Illustration';
    await Store.put('notes', { id, book: S.book.id, kind: 'bookmark', ch: S.ch, start: S.off, text, at: Date.now() });
    toast('Bookmarked');
  }
  function find() {
    const out = h('div');
    let token = 0;
    const run = async q => {
      const mine = ++token; out.replaceChildren();
      if (q.length < 2) return;
      let hits = 0;
      for (let i = 0; i < S.count && hits < 100; i++) {
        const text = (await S.doc.chapter(i, false)).textContent, low = text.toLowerCase();
        if (mine !== token) return;
        for (let at = low.indexOf(q.toLowerCase()); at >= 0 && hits < 100; at = low.indexOf(q.toLowerCase(), at + q.length), hits++)
          out.append(h('button', { class: 'row', onclick: () => jump(i, at) }, h('small', {}, 'Section ' + (i + 1)), h('span', {}, '…' + text.slice(Math.max(0, at - 40), at + q.length + 40) + '…')));
      }
      if (!hits) out.append(h('p', { class: 'muted' }, 'No matches.'));
    };
    panel('Search this book', h('input', { type: 'search', placeholder: 'Word or phrase', onchange: e => run(e.target.value.trim()) }), out);
  }
  // Kept outside the article so it never shifts saved text positions.
  function applyBookStyle() { S.styleEl.textContent = S.cfg.original ? S.bookCss : ''; }
  function applyStyle() {
    const c = S.cfg;
    S.root.dataset.theme = c.theme;
    S.root.classList.toggle('paged', c.paged && !S.pdf);
    const fonts = { serif: 'Georgia, "Noto Serif", serif', sans: 'system-ui, sans-serif', mono: 'monospace' };
    S.root.style.setProperty('--r-font', fonts[c.font]);
    S.root.style.setProperty('--r-size', c.size + 'px');
    S.root.style.setProperty('--r-line', c.line);
    S.root.style.setProperty('--r-margin', c.margin + 'px');
    S.root.style.setProperty('--r-width', S.scroller.clientWidth + 'px');
    native()?.setDark(c.theme === 'dark');
  }
  function settings() {
    const change = async (k, v) => {
      if (!S.pdf) S.off = firstVisibleOffset();
      S.cfg[k] = v; await Store.set('readerCfg', S.cfg); applyStyle(); applyBookStyle();
      if (!S.pdf) scrollToOffset(S.off);
      settings();
    };
    const pick = (k, options) => h('div', { class: 'seg' }, options.map(([v, l]) => h('button', { class: S.cfg[k] === v ? 'on' : '', onclick: () => change(k, v) }, l)));
    const range = (k, label, min, max, step) => h('label', {}, `${label}: ${S.cfg[k]}`, h('input', { type: 'range', min, max, step, value: S.cfg[k], onchange: e => change(k, +e.target.value) }));
    panel('Reading settings', pick('theme', [['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark']]),
      !S.pdf && [pick('original', [[true, 'Original book'], [false, 'My style']]), pick('font', [['serif', 'Serif'], ['sans', 'Sans'], ['mono', 'Mono']]), pick('paged', [[false, 'Scroll'], [true, 'Pages']]),
        range('size', 'Font size', 14, 34, 1), range('line', 'Line spacing', 1.2, 2.4, 0.1), range('margin', 'Margins', 8, 56, 4)],
      S.pdf && h('p', { class: 'muted' }, 'PDF pages keep their printed layout. Pinch to zoom.'));
  }

  // ---- text to speech ----
  function speak(text) {
    if (native()) return native().speak(text);
    if (!window.speechSynthesis) return toast('Text to speech is not available');
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.slice(0, 30000)); u.onend = () => Reader.spoken(); speechSynthesis.speak(u);
  }
  function stopSpeech() {
    if (!S) return;
    S.speaking = false; S.root.classList.remove('speaking');
    if (native()) native().stopSpeak(); else window.speechSynthesis?.cancel();
  }
  function listen() {
    if (S.speaking) return stopSpeech();
    S.speaking = true; S.root.classList.add('speaking');
    speak(S.content.textContent.slice(firstVisibleOffset()) || ' ');
  }
  async function spoken() {
    if (!S?.speaking) return;
    if (S.ch + 1 >= S.count) return stopSpeech();
    await show(S.ch + 1); speak(S.content.textContent || ' ');
  }

  // ---- PDF (pages rendered by Android's PdfRenderer) ----
  function pdfGo(i) {
    const el = S.content.children[i];
    if (el) { el.scrollIntoView(); S.ch = i; save(); }
  }
  async function openPdf() {
    const n = native() ? native().pdfPages(S.book.id) : 0;
    if (n <= 0) throw new Error(native() ? 'This PDF is damaged or password protected' : 'PDF rendering needs the Android app');
    S.pdf = true; S.count = n;
    const width = Math.min(2000, Math.round(innerWidth * devicePixelRatio * 1.3));
    // Only pages near the screen hold a bitmap, which keeps memory flat.
    const io = new IntersectionObserver(es => es.forEach(e => {
      const img = e.target.firstChild;
      if (e.isIntersecting) img.src = img.dataset.src; else img.removeAttribute('src');
    }), { root: S.scroller, rootMargin: '150% 0px' });
    for (let i = 0; i < n; i++) {
      const box = h('div', { class: 'pdfpage' }, h('img', { alt: 'Page ' + (i + 1), 'data-src': `/pdf/${encodeURIComponent(S.book.id)}/${i}?w=${width}`, onload: e => { e.target.parentNode.style.minHeight = '0'; } }));
      S.content.append(box); io.observe(box);
    }
    S.io = io;
    S.ch = Math.min(n - 1, S.book.position?.ch || 0);
    await new Promise(requestAnimationFrame);
    S.content.children[S.ch].scrollIntoView();
    S.ready = true; await save();
  }

  // ---- open and close ----
  async function open(id) {
    const book = await Store.get('books', id);
    if (!book?.ext) return toast('Download this book first');
    if (native() && book.file?.url && !JSON.parse(native().downloads()).some(d => d.key === id && d.status === 'done')) {
      if (!navigator.onLine) return toast('You are offline. Download this book to read it without internet.');
      toast('Opening the book…');
      const r = await fetch(`/online/${encodeURIComponent(id)}?ext=${book.file.ext}&u=${encodeURIComponent(book.file.url)}`).catch(() => null);
      if (!r?.ok) return toast('Could not open it online. Check your connection, or download it.');
    }
    const root = $('#reader');
    const content = h('article', { id: 'content' }), scroller = h('div', { id: 'scroller' }, content);
    const icon = (label, text, fn) => h('button', { 'aria-label': label, title: label, onclick: fn }, text);
    const selbar = h('div', { id: 'selbar', hidden: true });
    const panelEl = h('div', { id: 'panel', hidden: true }), foot = h('footer'), styleEl = h('style');
    S = { book, root, content, scroller, styleEl, bookCss: '', selbar, panel: panelEl, foot, cfg: { ...DEFAULTS, ...await Store.setting('readerCfg', {}) }, ch: 0, off: 0, active: Date.now() };
    root.replaceChildren(
      styleEl,
      h('header', {}, icon('Close book', '←', close), h('span', {}, book.title), icon('Contents', '☰', contents), icon('Search in book', '⌕', () => S.pdf ? toast('Search is not available for PDF') : find()), icon('Text settings', 'Aa', settings)),
      scroller,
      h('div', { class: 'bar' }, icon('Previous', '‹', () => S.pdf ? pdfGo(S.ch - 1) : turn(-1)), icon('Bookmark', '🔖', bookmark), icon('Bookmarks and notes', '✎', marks),
        icon('Read aloud', '▶', () => S.pdf ? toast('Read aloud is not available for PDF') : listen()), icon('Full screen', '⛶', () => fullscreen(true)), icon('Next', '›', () => S.pdf ? pdfGo(S.ch + 1) : turn(1))),
      foot, selbar, panelEl);
    root.hidden = false; applyStyle();

    scroller.addEventListener('scroll', () => {
      if (!S?.ready) return;
      if (S.pdf) { const top = scroller.getBoundingClientRect().top + 60; const i = [...content.children].findIndex(c => c.getBoundingClientRect().bottom > top); if (i >= 0) S.ch = i; }
      saveSoon();
    });
    let down;
    content.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
    content.addEventListener('pointerup', e => {
      if (!down || S.pdf || selection()) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      const link = e.target.closest('a[data-href]');
      if (link && Math.abs(dx) < 10) {
        const [path, anchor] = link.dataset.href.split('#'); const i = S.doc.index(path);
        if (i >= 0) show(i, 0, anchor);
        return;
      }
      if (S.cfg.paged && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) return turn(dx < 0 ? 1 : -1);
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - down.t < 400) {
        if (root.classList.contains('full')) return fullscreen(false);
        if (S.cfg.paged) { const x = e.clientX / innerWidth; if (x < 0.25) turn(-1); else if (x > 0.75) turn(1); }
      }
    });
    S.timer = setInterval(async () => {
      if (!await Store.setting('track', true) || document.hidden || (!S.speaking && Date.now() - S.active > 180000)) return;
      const k = dayKey(), r = await Store.get('stats', k);
      await Store.put('stats', { id: k, seconds: (r?.seconds || 0) + 15 });
    }, 15000);

    try {
      if (book.ext === 'pdf') await openPdf();
      else {
        const res = await fetch('/files/' + encodeURIComponent(id));
        if (!res.ok) throw new Error('The downloaded file is missing. Download it again.');
        const buf = await res.arrayBuffer();
        S.doc = book.ext === 'epub' ? await Epub.load(buf) : Epub.loadText(buf);
        S.count = S.doc.count;
        if (!S.count) throw new Error('This book has no readable content');
        await show(Math.min(book.position?.ch || 0, S.count - 1), book.position?.off || 0);
      }
    } catch (e) { close(); toast(e.message); }
  }
  function fullscreen(on) { S.root.classList.toggle('full', on); native()?.immersive(on); if (on) toast('Tap the page to leave full screen'); }
  async function close() {
    if (!S) return;
    clearTimeout(S.saveTimer); await save(); stopSpeech();
    clearInterval(S.timer); S.io?.disconnect(); S.doc?.close();
    native()?.immersive(false);
    S.root.hidden = true; S.root.className = ''; S.root.replaceChildren(); S = null;
    window.appRefresh?.();
  }
  function back() {
    if (!S) return false;
    if (!S.panel.hidden) closePanel();
    else if (S.root.classList.contains('full')) fullscreen(false);
    else close();
    return true;
  }
  document.addEventListener('selectionchange', () => {
    if (!S?.selbar) return;
    const sel = selection();
    if (!sel || !sel.text.trim()) return hideSelection();
    const b = (l, fn) => h('button', { onpointerdown: e => e.preventDefault(), onclick: fn }, l);
    S.selbar.replaceChildren(b('Highlight', () => addNote(sel, false)), b('Note', () => addNote(sel, true)), b('Copy', () => copy(sel.text)), b('Define', () => define(sel.text)));
    S.selbar.hidden = false;
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  return { open, close, back, spoken };
})();
