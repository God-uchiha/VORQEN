// One-off: takes study material off the shelf, judged by Gutenberg's own catalog.
const fs = require('fs'), zlib = require('zlib');
const { isReading, csvRows } = require(process.cwd() + '/admin/src/main/assets/admin/reading.js');
const famous = new Set(/const FAMOUS = new Set\('([\d ]+)'/.exec(fs.readFileSync('admin/src/main/assets/admin/fromweb.js', 'utf8'))[1].split(' '));
const list = s => String(s || '').split(';').map(x => x.trim()).filter(Boolean);
const rows = csvRows(zlib.gunzipSync(fs.readFileSync('pg.csv.gz')).toString('utf8'));
const at = Object.fromEntries(rows.shift().map((n, i) => [n.replace(/^\ufeff/, ''), i]));
const byId = new Map(rows.map(r => [r[at['Text#']], r]));
const shelf = JSON.parse(fs.readFileSync('shelf.json', 'utf8'));
const gone = [];
shelf.books = shelf.books.filter(b => {
  const id = /^gut-(\d+)$/.exec(b.sha256)?.[1], r = id && byId.get(id);
  if (!r || famous.has(id)) return true;
  const ok = isReading({ title: r[at.Title], subjects: [...list(r[at.Subjects]), ...list(r[at.Bookshelves]).map(x => x.replace(/^Category: /, ''))], locc: r[at.LoCC] });
  if (!ok) gone.push(`${b.title.slice(0, 80)}  [${r[at.LoCC]}]`);
  return ok;
});
fs.writeFileSync('shelf.json', JSON.stringify(shelf, null, +process.env.INDENT || 0));
fs.writeFileSync('removed.txt', `${gone.length} removed, ${shelf.books.length} kept\n` + gone.join('\n') + '\n');
