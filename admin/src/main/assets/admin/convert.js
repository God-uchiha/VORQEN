'use strict';
// Makes EPUB and TXT editions from the text inside a PDF. Scanned pages hold pictures, not text, so they are skipped.
const Convert = (() => {
  const enc = new TextEncoder();

  async function pdfLib() {
    // Run pdf.js on this page: Android does not reliably serve bundled files to background workers.
    globalThis.pdfjsWorker ||= await import('./pdfjs/pdf.worker.min.mjs');
    return import('./pdfjs/pdf.min.mjs');
  }

  async function openPdf(bytes) {
    const lib = await pdfLib();
    return lib.getDocument({ data: bytes, cMapUrl: 'pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: 'pdfjs/standard_fonts/', isEvalSupported: false, disableFontFace: true, useWorkerFetch: false });
  }

  // A cover is a page that is mostly picture or colour, not black text on white paper.
  async function snapshot(doc, number, width, any) {
    const page = await doc.getPage(number), words = (await page.getTextContent()).items.map(i => i.str).join('').length;
    const base = page.getViewport({ scale: 1 }), view = page.getViewport({ scale: width / base.width });
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(view.width), height: Math.round(view.height) });
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: view }).promise;
    const small = Object.assign(document.createElement('canvas'), { width: 40, height: 60 }), x = small.getContext('2d', { willReadFrequently: true });
    x.drawImage(canvas, 0, 0, 40, 60);
    const px = x.getImageData(0, 0, 40, 60).data;
    let paper = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] > 225 && px[i + 1] > 225 && px[i + 2] > 225) paper++;
    return any || paper / 2400 < .45 && words < 900 ? canvas.toDataURL('image/jpeg', 0.85) : '';
  }

  // The front and back covers, when the PDF itself contains them.
  async function covers(bytes) {
    const task = await openPdf(bytes), doc = await task.promise;
    try {
      const cover = await snapshot(doc, 1, 420);
      return { cover, first: cover || await snapshot(doc, 1, 420, true), back: doc.numPages > 3 ? await snapshot(doc, doc.numPages, 420) : '' };
    } finally { await task.destroy(); }
  }

  async function pages(bytes, progress) {
    const task = await openPdf(bytes);
    const doc = await task.promise, out = [];
    try {
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n), lines = [];
        let text = '', y = null;
        for (const item of (await page.getTextContent()).items) {
          if (y === null && item.str.trim()) y = item.transform[5];
          text += item.str;
          if (item.hasEOL) { if (text.trim()) lines.push({ text: text.replace(/\s+/g, ' ').trim(), y: y ?? 0 }); text = ''; y = null; }
        }
        if (text.trim()) lines.push({ text: text.replace(/\s+/g, ' ').trim(), y: y ?? 0 });
        out.push(lines);
        page.cleanup();
        progress?.(n / doc.numPages);
      }
    } finally { await task.destroy(); }
    return out;
  }

  // A short line such as "Chapter 3" or "LAW 5" stands on its own.
  const heading = /^(chapter|part|book|law)\s+([\divxlc]+|one|two|three|four|five|six|seven|eight|nine|ten)\b.{0,70}$/i;

  // Page numbers and running headers would otherwise land in the middle of sentences.
  function paragraphs(all) {
    const edge = l => l.text.replace(/\d+/g, '').trim();
    const seen = new Map();
    all.forEach(p => new Set([p[0], p.at(-1)].filter(Boolean).map(edge)).forEach(k => k && seen.set(k, (seen.get(k) || 0) + 1)));
    const running = new Set([...seen].filter(([, n]) => all.length > 4 && n > all.length * .3).map(([k]) => k));
    return all.map(page => {
      const lines = page.filter((l, i) => !((i === 0 || i === page.length - 1) && (running.has(edge(l)) || /^[\divxlc .–—-]{1,8}$/i.test(l.text))));
      const gaps = lines.slice(1).map((l, i) => Math.abs(lines[i].y - l.y)).sort((a, b) => a - b), usual = gaps[gaps.length >> 1] || 14;
      const long = Math.max(0, ...lines.map(l => l.text.length));
      const paras = [];
      let now = '';
      lines.forEach((l, i) => {
        const before = lines[i - 1];
        const fresh = before && (heading.test(l.text) || heading.test(before.text) || Math.abs(before.y - l.y) > usual * 1.45 || (/[.!?:"”’]$/.test(before.text) && before.text.length < long * .8));
        if (fresh) { paras.push(now); now = ''; }
        now = !now ? l.text : /\p{L}-$/u.test(now) && /^\p{Ll}/u.test(l.text) ? now.slice(0, -1) + l.text : now + ' ' + l.text;
      });
      if (now) paras.push(now);
      return paras;
    });
  }

  function chapters(byPage) {
    const all = byPage.flat(), marks = all.filter(p => heading.test(p)).length;
    const out = [];
    if (marks >= 2) {
      let now = { title: 'Beginning', paras: [] };
      all.forEach(p => {
        if (heading.test(p)) { if (now.paras.length) out.push(now); now = { title: p, paras: [] }; }
        else now.paras.push(p);
      });
      out.push(now);
    } else for (let i = 0; i < byPage.length; i += 10) {
      const paras = byPage.slice(i, i + 10).flat();
      if (paras.length) out.push({ title: `Pages ${i + 1}–${Math.min(i + 10, byPage.length)}`, paras });
    }
    return out;
  }

  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = d => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  // A plain (stored) ZIP, which is all an EPUB needs.
  function zip(files) {
    const parts = [], central = [];
    let offset = 0;
    for (const [name, body] of files) {
      const n = enc.encode(name), data = typeof body === 'string' ? enc.encode(body) : body, sum = crc(data);
      const head = (size, sig, extra) => { const b = new Uint8Array(size), v = new DataView(b.buffer); v.setUint32(0, sig, true); extra(v); return b; };
      const common = (v, at) => { v.setUint16(at, 20, true); v.setUint16(at + 2, 0x800, true); v.setUint16(at + 8, 33, true); v.setUint32(at + 10, sum, true); v.setUint32(at + 14, data.length, true); v.setUint32(at + 18, data.length, true); v.setUint16(at + 22, n.length, true); };
      parts.push(head(30, 0x04034b50, v => common(v, 4)), n, data);
      central.push(head(46, 0x02014b50, v => { v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, offset, true); }), n);
      offset += 30 + n.length + data.length;
    }
    const size = central.reduce((a, b) => a + b.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end]);
  }

  const xml = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const page = (title, body) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${xml(title)}</title></head><body>${body}</body></html>`;

  function epub(book, list) {
    const art = /^data:image\/jpeg;base64,(.+)$/.exec(book.cover || '');
    const files = [['mimetype', 'application/epub+zip'],
      ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
      ['OPS/book.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:sha256:${book.id}</dc:identifier><dc:title>${xml(book.title)}</dc:title><dc:creator>${xml(book.author || 'Unknown')}</dc:creator><dc:language>${xml(book.language || 'en')}</dc:language><meta property="dcterms:modified">2000-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${art ? '<item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>' : ''}${list.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${list.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`],
      ['OPS/nav.xhtml', page('Contents', `<nav epub:type="toc"><ol>${list.map((c, i) => `<li><a href="c${i}.xhtml">${xml(c.title)}</a></li>`).join('')}</ol></nav>`)],
      ...list.map((c, i) => [`OPS/c${i}.xhtml`, page(c.title, `<h2>${xml(c.title)}</h2>${c.paras.map(p => `<p>${xml(p)}</p>`).join('')}`)])];
    if (art) files.push(['OPS/cover.jpg', Uint8Array.from(atob(art[1]), c => c.charCodeAt(0))]);
    return zip(files);
  }

  // Returns [] when the PDF has too little real text to make a readable book.
  async function make(book, bytes, progress) {
    const raw = await pages(bytes, progress);
    const byPage = paragraphs(raw), letters = byPage.flat().join('').length;
    if (letters < Math.max(200, raw.length * 80)) return [];
    const list = chapters(byPage);
    const txt = [book.title, book.author, '', ...byPage.flat().flatMap(p => [p, ''])].join('\n');
    return [{ ext: 'epub', blob: epub(book, list) }, { ext: 'txt', blob: new Blob([txt]) }];
  }
  return { make, covers };
})();
