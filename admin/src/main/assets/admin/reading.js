'use strict';
// Only books people read for their own sake: stories, poems, plays, life stories, adventures and
// thoughtful classics. No textbooks, study material, magazines, reports or reference works.
const STUDY = new RegExp([
  'text-?books?', 'study and teaching', 'study guides?', 'examinations?\\b', 'exercises', 'lesson plans?', 'curricul', 'pedagog', '\\beducation\\b', 'teaching\\b',
  '\\bgrammar', '\\breaders \\(', '-- readers\\b', '\\bprimers?\\b', 'lessons (in|on)\\b', 'vocabular', 'phrase ?book', 'arithmetic', 'algebra', 'geometry', 'calculus', 'trigonometry',
  'elements of', 'principles of', 'introduction to', 'introductory', 'outlines? of', 'treatise', '\\bmanual\\b', 'hand-?book', 'guide ?books?', 'laboratory', 'specifications?',
  'proceedings', 'transactions of', 'bulletin', '\\breports?\\b', '\\bjournal of\\b', 'magazine', 'periodical', 'newsletter', 'newspaper', 'gazette', 'quarterly', 'charivari', 'notes and queries',
  'dictionar', 'encyclop', 'catalog', 'bibliograph', '\\bindex\\b', 'statistics', 'history and criticism', 'sermons', 'commentar', 'vol(ume|\\.)? *[\\divxl]+,? *no\\.? *\\d',
].join('|'), 'i');
const STORY = /fiction|\bstor(y|ies)\b|\btales?\b|poetry|\bpoems?\b|\bverses?\b|drama\b|\bplays\b|fairy|folklore|mythology|legends|biograph|memoirs|diaries|adventure|voyages|description and travel|conduct of life|success\b|wit and humor|essays|philosophy|\bnovels?\b|romance|mystery|fantasy|children|comic|cartoon|humou?r/i;
// Library of Congress classes for literature.
const LITERATURE = /\b(PA|PG|PH|PJ|PK|PL|PM|PQ|PR|PS|PT|PZ)\b/;
// Encyclopedias, social science, law, politics, education, science, medicine, farming, technology, bibliography.
// Life stories are reading books whatever shelf the library puts them on.
const LIFE = /autobiograph|memoirs|diaries|personal narratives|biography/i;
const ACADEMIC = /\b(A[A-Z]?|H[A-Z]?|J[A-Z]?|K[A-Z]*|L[A-Z]?|Q[A-Z]?|R[A-Z]?|S[A-Z]?|T[A-Z]?|Z[A-Z]?)\b/;

function isReading({ title = '', subjects = [], locc = '' }) {
  // "Teaching -- Fiction" is a story about teaching, not a lesson.
  if ([title, ...subjects].some(s => !/fiction/i.test(s) && STUDY.test(s))) return false;
  if (LITERATURE.test(locc) || subjects.some(s => LIFE.test(s))) return true;
  if (ACADEMIC.test(locc)) return false;
  return subjects.some(s => STORY.test(s));
}

// A spreadsheet reader for the catalog file: quoted cells may hold commas, quotes and line breaks.
function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const re = /"|,|\r?\n|[^",\r\n]+|\r/g;
  for (let m; (m = re.exec(text));) {
    const t = m[0];
    if (quoted) {
      if (t !== '"') cell += t;
      else if (text[re.lastIndex] === '"') { cell += '"'; re.lastIndex++; }
      else quoted = false;
    } else if (t === '"') quoted = true;
    else if (t === ',') { row.push(cell); cell = ''; }
    else if (t.endsWith('\n')) { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += t;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
if (typeof module !== 'undefined') module.exports = { isReading, csvRows };
