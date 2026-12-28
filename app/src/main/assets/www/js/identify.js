'use strict';
// Reads title, author and artwork from the book file itself, so shelves look right offline.
async function shrink(blob) {
  const img = await createImageBitmap(blob), width = Math.min(320, img.width);
  const canvas = h('canvas', { width, height: Math.round(img.height * width / img.width) });
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}
const identifying = new Set();
async function identify(id) {
  const book = await Store.get('books', id);
  if (!book?.ext || book.identified || book.ext === 'txt' || identifying.has(id)) return;
  identifying.add(id);
  try {
    const url = book.ext === 'pdf' ? `/pdf/${encodeURIComponent(id)}/0?w=320` : '/files/' + encodeURIComponent(id);
    const res = await fetch(url);
    if (!res.ok) return;
    const patch = { identified: true };
    if (book.ext === 'pdf') patch.cover = await shrink(await res.blob());
    else {
      const doc = await Epub.load(await res.arrayBuffer());
      const art = await doc.cover();
      if (art) patch.cover = await shrink(art).catch(() => book.cover);
      if (book.access === 'local') {
        if (doc.title) patch.title = doc.title.trim();
        if (doc.author) patch.authors = [doc.author.trim()];
      }
    }
    await Store.put('books', { ...await Store.get('books', id), ...patch });
  } catch { /* the reader reports damaged files when opened */ } finally { identifying.delete(id); }
}
