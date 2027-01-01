'use strict';
// Minimal ZIP + EPUB loader with an allow-list sanitizer. No third-party code.
const Epub = (() => {
  async function unzip(buf) {
    const v = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
    let e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('This file is damaged or not an EPUB');
    const count = v.getUint16(e + 10, true), files = new Map();
    let p = v.getUint32(e + 16, true);
    for (let i = 0; i < count; i++) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), n = v.getUint16(p + 28, true),
        x = v.getUint16(p + 30, true), c = v.getUint16(p + 32, true), local = v.getUint32(p + 42, true);
      files.set(dec.decode(u8.subarray(p + 46, p + 46 + n)), { method, size, local });
      p += 46 + n + x + c;
    }
    return {
      has: name => files.has(name),
      async bytes(name) {
        const f = files.get(name);
        if (!f) throw new Error('Missing file in book: ' + name);
        const start = f.local + 30 + v.getUint16(f.local + 26, true) + v.getUint16(f.local + 28, true);
        const data = u8.subarray(start, start + f.size);
        if (f.method === 0) return data;
        if (f.method !== 8) throw new Error('Unsupported compression');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      },
      async text(name) { return new TextDecoder().decode(await this.bytes(name)); }
    };
  }
  const resolve = (base, href) => decodeURIComponent(new URL(href, 'http://x/' + base.split('/').map(encodeURIComponent).join('/')).pathname.slice(1));
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const tags = (d, name) => [...d.getElementsByTagNameNS('*', name)];

  const OK = new Set('p div span h1 h2 h3 h4 h5 h6 em i strong b u s sub sup small big blockquote pre code br hr ul ol li dl dt dd table thead tbody tr td th caption figure figcaption img a section article aside header footer nav cite q abbr'.split(' '));
  const DROP = new Set('script style head title iframe object embed form input button textarea select link meta video audio'.split(' '));

  // Only typography survives. Anything that sizes or positions boxes would break a phone screen.
  const TYPE = /^(font-(family|style|weight|variant.*|size)|text-(align.*|indent|transform|decoration.*)|letter-spacing|vertical-align|list-style.*|margin-(top|bottom))$/;
  function safeStyle(style) {
    for (const p of [...style]) {
      const v = style.getPropertyValue(p);
      const fixed = /\d(px|pt|pc|cm|mm|in|vw|vh)\b/i.test(v); // would ignore the reader's font size
      const hanging = p === 'text-indent' && v.trim().startsWith('-');
      if (!TYPE.test(p) || /url\(|expression/i.test(v) || hanging || (fixed && p === 'font-size') || (p.startsWith('margin') && v.trim().startsWith('-'))) style.removeProperty(p);
    }
    return style.cssText;
  }
  // Book classes and ids get their own namespace so they can never pick up the app's styles.
  const namespace = sel => sel.replace(/\.(-?[A-Za-z_][\w-]*)/g, '.bk-$1').replace(/#(-?[A-Za-z_][\w-]*)/g, '#b-$1');
  function scopeRules(rules) {
    let out = '';
    for (const r of rules) {
      if (r instanceof CSSStyleRule) {
        const sel = r.selectorText.split(/,(?![^(]*\))/).map(s => {
          s = s.trim().replace(/^(html|body|:root)\b[^\s>+~]*(\s+body\b[^\s>+~]*)?/i, '');
          return '#content' + (s && !/^[\s>+~]/.test(s) ? ' ' : '') + namespace(s);
        }).join(',');
        out += `${sel}{${safeStyle(r.style)}}`;
      } else if (r instanceof CSSMediaRule) out += `@media ${r.conditionText}{${scopeRules(r.cssRules)}}`;
    }
    return out;
  }
  async function bookCss(doc, chapterPath, zip, urls) {
    let out = '';
    const sources = [];
    for (const el of [...tags(doc, 'link'), ...tags(doc, 'style')]) {
      if (el.localName === 'style') sources.push([el.textContent, chapterPath]);
      else if (/stylesheet/i.test(el.getAttribute('rel') || '')) {
        const path = resolve(chapterPath, el.getAttribute('href') || '');
        if (zip.has(path)) sources.push([await zip.text(path), path]);
      }
    }
    for (const [text, base] of sources) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      out += scopeRules(sheet.cssRules);
      // Embedded fonts are loaded from the book itself.
      for (const face of text.match(/@font-face\s*{[^}]*}/g) || []) {
        const family = /font-family\s*:\s*["']?([\w -]+)/.exec(face)?.[1], src = /url\(["']?([^"')]+)/.exec(face)?.[1];
        const path = src && !/^[a-z]+:/i.test(src) && resolve(base, src);
        if (!family || !path || !zip.has(path)) continue;
        const url = URL.createObjectURL(new Blob([await zip.bytes(path)])); urls.push(url);
        const weight = /font-weight\s*:\s*(\w+)/.exec(face)?.[1] || 'normal', slant = /font-style\s*:\s*(\w+)/.exec(face)?.[1] || 'normal';
        out += `@font-face{font-family:"${family.trim()}";font-weight:${weight};font-style:${slant};src:url(${url})}`;
      }
    }
    return out;
  }

  function clean(node, chapterPath, images) {
    if (node.nodeType === 3) return document.createTextNode(node.nodeValue);
    if (node.nodeType !== 1) return null;
    let tag = node.localName.toLowerCase();
    if (DROP.has(tag)) return null;
    if (tag === 'image') tag = 'img'; // SVG cover pages
    const el = document.createElement(OK.has(tag) ? tag : 'span');
    if (node.id) { el.dataset.anchor = node.id; el.id = 'b-' + node.id; }
    if (node.getAttribute('class')) el.className = node.getAttribute('class').trim().split(/\s+/).map(c => 'bk-' + c).join(' ');
    if (node.getAttribute('style')) { const probe = document.createElement('i').style; probe.cssText = node.getAttribute('style'); el.style.cssText = safeStyle(probe); }
    if (tag === 'img') {
      const src = node.getAttribute('src') || node.getAttribute('href') || node.getAttribute('xlink:href');
      if (src && !/^[a-z]+:/i.test(src)) images.push([el, resolve(chapterPath, src)]);
      el.alt = node.getAttribute('alt') || '';
    }
    if (tag === 'a') {
      const href = node.getAttribute('href');
      if (href && !/^[a-z]+:/i.test(href)) el.dataset.href = resolve(chapterPath, href) + (href.includes('#') ? '#' + href.split('#')[1] : '');
    }
    for (const k of node.childNodes) { const c = clean(k, chapterPath, images); if (c) el.append(c); }
    return el;
  }

  async function load(buf) {
    const zip = await unzip(buf);
    if (zip.has('META-INF/encryption.xml')) {
      const enc = await zip.text('META-INF/encryption.xml');
      // Font obfuscation is harmless; anything else is DRM and is not bypassed.
      if (/EncryptionMethod/.test(enc) && !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc/.test(enc)) throw new Error('This book is DRM protected and cannot be opened here');
    }
    const opfPath = tags(xml(await zip.text('META-INF/container.xml')), 'rootfile')[0]?.getAttribute('full-path');
    if (!opfPath) throw new Error('Invalid EPUB');
    const opf = xml(await zip.text(opfPath));
    const items = new Map(tags(opf, 'item').map(i => [i.getAttribute('id'), { path: resolve(opfPath, i.getAttribute('href')), type: i.getAttribute('media-type'), props: i.getAttribute('properties') || '' }]));
    const spine = tags(opf, 'itemref').map(r => items.get(r.getAttribute('idref'))).filter(i => i && zip.has(i.path));
    const toc = [];
    const nav = [...items.values()].find(i => i.props.split(' ').includes('nav'));
    const ncx = [...items.values()].find(i => i.type === 'application/x-dtbncx+xml');
    const addToc = (label, base, href, depth) => {
      const path = resolve(base, href), ch = spine.findIndex(s => s.path === path);
      if (ch >= 0) toc.push({ label: label.trim().replace(/\s+/g, ' '), ch, anchor: href.split('#')[1], depth });
    };
    if (nav) {
      const d = new DOMParser().parseFromString(await zip.text(nav.path), 'text/html');
      const root = d.querySelector('nav[*|type="toc"], nav[epub\\:type="toc"]') || d.querySelector('nav');
      root?.querySelectorAll('a[href]').forEach(a => {
        let depth = -1;
        for (let n = a; n && n !== root; n = n.parentElement) if (n.localName === 'ol') depth++;
        addToc(a.textContent, nav.path, a.getAttribute('href'), Math.max(0, depth));
      });
    }
    if (!toc.length && ncx) {
      tags(xml(await zip.text(ncx.path)), 'navPoint').forEach(n => {
        let depth = 0;
        for (let p = n.parentElement; p && p.localName === 'navPoint'; p = p.parentElement) depth++;
        const src = tags(n, 'content')[0]?.getAttribute('src');
        if (src) addToc(tags(n, 'text')[0]?.textContent || 'Section', ncx.path, src, depth);
      });
    }
    const urls = [];
    const coverId = tags(opf, 'meta').find(x => x.getAttribute('name') === 'cover')?.getAttribute('content');
    const coverItem = [...items.values()].find(i => i.props.split(' ').includes('cover-image')) || items.get(coverId);
    return {
      // Books name their cover in different ways, so each is tried in turn.
      async cover() {
        const pictures = [...items.values()].filter(i => /^image\//.test(i.type) && zip.has(i.path));
        let pick = pictures.find(i => i === coverItem) || (coverId && pictures.find(i => i.path.endsWith('/' + coverId) || i.path === coverId)) || pictures.find(i => /cover/i.test(i.path));
        if (!pick && spine.length) {
          // The picture on the very first page.
          const first = await zip.text(spine[0].path).catch(() => ''), src = /<(?:img|image)\b[^>]*?(?:src|href)=["']([^"']+)["']/i.exec(first)?.[1];
          if (src) pick = pictures.find(i => i.path === resolve(spine[0].path, src));
        }
        return pick ? new Blob([await zip.bytes(pick.path)], { type: pick.type }) : null;
      },
      meta: {
        rights: tags(opf, 'rights').map(x => x.textContent).join(' '), sources: [...tags(opf, 'identifier'), ...tags(opf, 'source')].map(x => x.textContent),
        language: tags(opf, 'language')[0]?.textContent, publisher: tags(opf, 'publisher')[0]?.textContent, date: tags(opf, 'date')[0]?.textContent,
        description: tags(opf, 'description')[0]?.textContent, subjects: tags(opf, 'subject').map(x => x.textContent),
        isbn: tags(opf, 'identifier').map(x => x.textContent.replace(/^urn:isbn:|-/gi, '')).find(x => /^(97[89]\d{10}|\d{9}[\dXx])$/.test(x))
      },
      title: tags(opf, 'title')[0]?.textContent, author: tags(opf, 'creator')[0]?.textContent,
      count: spine.length, toc: toc.length ? toc : spine.map((_, i) => ({ label: 'Section ' + (i + 1), ch: i, depth: 0 })),
      index: path => spine.findIndex(s => s.path === path),
      async chapter(i, withImages = true) {
        const src = await zip.text(spine[i].path);
        let d = new DOMParser().parseFromString(src, 'application/xhtml+xml');
        if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(src, 'text/html');
        const root = document.createElement('div'), images = [];
        const css = withImages ? await bookCss(d, spine[i].path, zip, urls) : '';
        const body = tags(d, 'body')[0] || d.documentElement;
        for (const k of body.childNodes) { const c = clean(k, spine[i].path, images); if (c) root.append(c); }
        if (withImages) for (const [el, path] of images) {
          if (!zip.has(path)) continue;
          const type = /\.svg$/i.test(path) ? 'image/svg+xml' : /\.png$/i.test(path) ? 'image/png' : 'image/jpeg';
          const u = URL.createObjectURL(new Blob([await zip.bytes(path)], { type }));
          urls.push(u); el.src = u;
        }
        root.bookCss = css;
        return root;
      },
      close() { urls.forEach(URL.revokeObjectURL); }
    };
  }

  // Plain text, split on chapter headings or into manageable parts.
  function loadText(buf) {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch { text = new TextDecoder('windows-1252').decode(buf); }
    const paras = text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    const parts = [];
    let cur = { label: 'Beginning', paras: [], size: 0 };
    for (const p of paras) {
      const heading = p.length < 80 && /^(chapter|part|book|act|letter)\s+([ivxlc]+|\d+|one|two|three|the)\b/i.test(p);
      if ((heading && cur.size > 200) || cur.size > 16000) {
        parts.push(cur);
        cur = { label: heading ? p.replace(/\s+/g, ' ') : 'Part ' + (parts.length + 1), paras: [], size: 0 };
      } else if (heading) cur.label = p.replace(/\s+/g, ' ');
      cur.paras.push(p); cur.size += p.length;
    }
    if (cur.paras.length) parts.push(cur);
    return {
      count: parts.length, toc: parts.map((c, ch) => ({ label: c.label, ch, depth: 0 })), index: () => -1,
      async chapter(i) { return h('div', {}, parts[i].paras.map(p => h('p', {}, p.replace(/\n/g, ' ')))); },
      close() {}
    };
  }
  return { load, loadText };
})();
