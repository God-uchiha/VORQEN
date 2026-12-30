'use strict';
// DOM builder. All remote strings go through text nodes, never innerHTML.
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
// replaceChildren would print null, false and arrays as text.
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(9).filter(x => x != null && x !== false && x !== ''));
const $ = s => document.querySelector(s);
const native = () => window.Android || null;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2800);
}
function fmtBytes(n) {
  if (!n || n < 0) return '0 MB';
  return n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : (n / 1e6).toFixed(1) + ' MB';
}
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Provider text often carries links. The app shows words, never addresses.
const plain = s => String(s || '')
  .replace(/\[([^\]]*)\]\((?:https?:)?[^)]*\)/g, '$1').replace(/\[([^\]]*)\]\[\d+\]/g, '$1')
  .replace(/^\s*\[\d+\]:.*$/gm, '').replace(/<[^>]*>/g, '').replace(/https?:\/\/\S+|www\.\S+/g, '')
  .replace(/\(\s*\)/g, '').replace(/\n{3,}/g, '\n\n').trim();

// Network with timeout, one retry and a small offline cache.
async function getJSON(url, { ttl = 36e5, tries = 2, timeout = 20000 } = {}) {
  const cached = await Store.get('cache', url);
  if (cached && Date.now() - cached.at < ttl) return cached.data;
  let err;
  for (let i = 0; i < tries; i++) {
    const c = new AbortController(), timer = setTimeout(() => c.abort(), timeout);
    try {
      const r = await fetch(url, { signal: c.signal });
      if (!r.ok) { err = new Error(r.status === 429 ? 'Catalog is rate limiting requests' : 'Catalog error ' + r.status); if (r.status < 500) break; continue; }
      const data = await r.json();
      await Store.put('cache', { id: url, at: Date.now(), data });
      return data;
    } catch (e) {
      err = new Error(e.name === 'AbortError' ? 'Catalog timed out' : 'No connection to catalog');
    } finally { clearTimeout(timer); }
  }
  if (cached) return cached.data; // stale beats nothing when offline
  throw err;
}

// In-app dialog. Resolves to the typed text (or true), or null when dismissed.
let dismissDialog = null;
function ask(title, { text, input, value = '', ok = 'OK', choices = [] } = {}) {
  dismissDialog?.();
  return new Promise(resolve => {
    const field = input && h('input', { value, placeholder: input, maxLength: 500, 'aria-label': input });
    const done = result => { dismissDialog = null; wrap.remove(); resolve(result); };
    const wrap = h('div', { id: 'dialog', onclick: ev => { if (ev.target === wrap) done(null); } },
      h('form', { role: 'dialog', 'aria-label': title, onsubmit: ev => { ev.preventDefault(); done(field ? field.value.trim() : true); } },
        h('h3', {}, title), text && h('p', { class: 'muted' }, text), field,
        choices.length ? h('div', { class: 'chips wrap' }, choices.map(x => h('button', { type: 'button', onclick: () => done(x) }, x))) : null,
        h('div', { class: 'dialog-actions' }, h('button', { type: 'button', onclick: () => done(null) }, 'Cancel'), h('button', { class: 'primary' }, ok))));
    document.body.append(wrap);
    dismissDialog = () => done(null);
    field?.focus();
  });
}
