"""VORQEN Admin in a browser, against a pretend GitHub behind a pretend bridge."""
import base64, io, mimetypes, pathlib, sys, zipfile
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
ORIGIN = "https://appassets.androidplatform.net"
SHA = "b" * 64
def epub():
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("META-INF/container.xml", '<container><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>')
        z.writestr("b.opf", '<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Night Poems</dc:title><dc:creator>Mara Vale</dc:creator><dc:language>en</dc:language><dc:subject>Poetry</dc:subject><dc:date>2020-01-01</dc:date></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>')
        z.writestr("a.xhtml", "<html xmlns='http://www.w3.org/1999/xhtml'><body><p>x</p></body></html>")
    return b.getvalue()
BRIDGE = """
(() => {
let token = false, shelf = null, releases = [], nextAsset = 1; window.__log = []; window.__pics = {};
const every = () => releases.flatMap(r => r.assets); window.__releases = releases;
const send = (id, s, d) => setTimeout(() => onApi(id, s, d === undefined ? '' : JSON.stringify(d)), 5);
window.Admin = {
  signedIn: () => token, signIn: () => { token = true; return 'ok' }, signOut: () => { token = false }, discard() {}, put(id, data) { (window.__put ||= {})[id] = data; return true }, pickImage() { setTimeout(() => onImage('data:image/jpeg;base64,AA=='), 5) },
  fetch(id, url, ext) { (window.__fetched ||= []).push(url); setTimeout(() => onApi(id, 200, JSON.stringify({ id: 'f'.repeat(63) + __fetched.length, name: 'book', ext, size: 900 })), 5) },
  page(id, url) { const p = (window.__pages || {})[url]; window.__asked = (window.__asked || []).concat(url); setTimeout(() => onApi(id, p && p !== 429 ? 200 : 0, p && p !== 429 ? JSON.stringify({ url, text: p }) : 'The website answered with error ' + (p || 404)), 5) },
  browser() { window.__browsed = true }, collect() { window.__collected = true },
  catalog(id, name) { onProgress(id, 50); setTimeout(() => onApi(id, 200, ''), 20) },
  pick() { setTimeout(() => onPicked([{ id: '%s', name: 'night.epub', ext: 'epub', size: 900 }]), 5) },
  api(id, method, path, body) {
    __log.push(method + ' ' + path); const b = body && JSON.parse(body);
    if (path === '') return send(id, 200, { permissions: { push: true } });
    if (path === '/git/blobs') { window.__blobs = window.__blobs || []; return send(id, 201, { sha: String(__blobs.push(b.content) - 1) }); }
    if (path === '/git/ref/heads/main') return send(id, 200, { object: { sha: 'head' } });
    if (path === '/git/commits/head') return send(id, 200, { tree: { sha: 'base' } });
    if (path === '/git/trees') { window.__tree = b.tree; return send(id, 201, { sha: 'tree' }); }
    if (path === '/git/commits') return send(id, 201, { sha: 'new' });
    if (path === '/git/refs/heads/main') { __tree.forEach(t => __pics[t.path.split('/').pop()] = __blobs[+t.sha]); return send(id, 200, {}); }
    if (path.startsWith('/contents/shelf.json')) {
      if (method === 'GET') return shelf ? send(id, 200, { sha: 's', content: shelf }) : send(id, 404, { message: 'Not Found' });
      shelf = b.content; window.__shelf = JSON.parse(atob(shelf)); return send(id, 200, {});
    }
    if (path.startsWith('/releases?')) return send(id, 200, releases.map(r => ({ id: r.id, tag_name: r.tag_name })));
    if (path === '/releases') { const r = { id: 7 + releases.length, tag_name: b.tag_name, assets: [] }; releases.push(r); return send(id, 201, r); }
    if (path.includes('/assets?')) { const r = releases.find(x => path.startsWith(`/releases/${x.id}/`)); const page = +/[&]page=(\d+)/.exec(path)[1]; return send(id, 200, r.assets.slice((page - 1) * 100, page * 100)); }
    if (path.startsWith('/contents/covers/')) {
      const name = path.split('/').pop().split('?')[0];
      if (method === 'PUT') { if (__pics[name]) return send(id, 422, { message: 'sha' }); __pics[name] = b.content; return send(id, 201, {}); }
      if (!__pics[name]) return send(id, 404, {});
      if (method === 'DELETE') delete __pics[name];
      return send(id, 200, { sha: 'p' });
    }
    if (method === 'DELETE') { releases.forEach(r => { r.assets.splice(0, r.assets.length, ...r.assets.filter(a => !path.endsWith('/' + a.id))) }); return send(id, 204); }
    send(id, 500);
  },
  upload(id, file, rel, name) { onProgress(id, 100); const r = releases.find(x => String(x.id) === rel); if (every().some(a => a.name === name)) return send(id, 422, { message: 'exists' }); const a = { id: nextAsset++, name, size: 900, state: 'uploaded' }; r.assets.push(a); send(id, 201, a) }
};
})();
""" % SHA
def route(r):
    u = r.request.url
    cors = {"Access-Control-Allow-Origin": "*"}
    if u.startswith("https://openlibrary.org/search.json"):
        return r.fulfill(headers=cors, json={"docs": [{"key": "/works/OL2W", "title": "Unrelated", "author_name": ["X"]}, {"key": "/works/OL1W", "title": "The Quiet Art", "author_name": ["Jon Reed"], "first_publish_year": 1998, "language": ["ger", "eng"], "subject": ["Success"]}]})
    if u.startswith("https://openlibrary.org/works/OL1W/editions.json"):
        return r.fulfill(headers=cors, json={"entries": [{"isbn_13": ["9780000000002"], "publishers": ["Anderer"], "languages": [{"key": "/languages/ger"}]}, {"isbn_13": ["9780000000019"], "publishers": ["North Press"], "publish_date": "1998", "languages": [{"key": "/languages/eng"}]}]})
    if u == "https://openlibrary.org/works/OL1W.json": return r.fulfill(headers=cors, json={"description": {"value": "About quiet. https://x.example"}})
    if u.startswith("https://gutendex.com/books/"):
        book = lambda i, t: {"id": i, "title": t, "authors": [{"name": "Vale, Mara"}], "languages": ["en"], "copyright": False, "subjects": ["Poetry"], "bookshelves": [], "formats": {"application/epub+zip": f"https://www.gutenberg.org/ebooks/{i}.epub3.images"}}
        return r.fulfill(headers=cors, json={"next": None, "results": [book(1, "Night Poems"), book(2, "Morning Songs"), {**book(3, "Locked"), "copyright": True}]})
    if not u.startswith(ORIGIN): return r.abort()
    path = u[len(ORIGIN) + 1:]
    if path == "catalog/gutenberg.csv": return r.fulfill(body=CSV, content_type="text/csv")
    if path.startswith("files/" + "e" * 64): return r.fulfill(body=PDF)
    if path.startswith("files/"): return r.fulfill(body=epub())
    f = ROOT / ("admin/src/main/assets" if path.startswith("admin/") else "app/src/main/assets") / path
    r.fulfill(body=f.read_bytes(), content_type=mimetypes.guess_type(path)[0]) if f.is_file() else r.fulfill(status=404)
PDF = b""
CSV = "Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves\r\n" + "".join(f'{i},Text,2000-01-01,{t},en,"Vale, Mara, 1900-1950; Ink, Ann [Illustrator]","Poetry; Verse",PR,Category: Poetry\r\n' for i, t in [(1, "Night Poems"), (2, '"Morning ""Songs"",\r\nand more"'), (132, "The Art of War")] + [(500 + n, f"Verse book {n}") for n in range(30)]) + "".join(f'{i},Text,2000-01-01,{t},en,"Vale, Mara",{subj},{locc},{shelf}\r\n' for i, t, subj, locc, shelf in [(901, "College Physics", "Physics -- Textbooks", "QC", "Category: Science - Physics"), (902, "Verse Grammar", "English language -- Grammar", "PE", "Category: Language"), (903, "The Weekly Verse Magazine", "Periodicals", "AP", "Category: Journals"), (904, "Verse Water Analysis", "Water -- Analysis", "TD", "Category: Engineering"), (905, "Teacher Tales", "Teaching -- Fiction", "PS", "Category: Novels")]) + "9,Sound,2000-01-01,A recording,en,X,Poetry,PR,\r\n"
failed = []
def check(n, ok):
    print(("PASS " if ok else "FAIL ") + n); failed.extend([] if ok else [n])
with sync_playwright() as p:
    page = p.chromium.launch().new_page(viewport={"width": 390, "height": 800}); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    maker = p.chromium.launch().new_page()
    maker.set_content("".join(f"<h2>Chapter {c}</h2>" + "<p>The general who wins makes many calculations before the battle is fought, and the general who loses makes few.</p>" * 14 + "<div style='page-break-after:always'></div>" for c in (1, 2, 3)))
    globals()["PDF"] = maker.pdf()
    page.route("**/*", route); page.add_init_script(BRIDGE); page.goto(ORIGIN + "/admin/index.html")
    page.fill("input[type=password]", "k"); page.click("button:has-text('Sign in')"); page.wait_for_selector("text=+ Add books")
    page.click("text=+ Add books"); page.wait_for_selector(".card .primary")
    page.wait_for_selector("text=Publish all ready")
    page.wait_for_selector(".card label:has-text('Title')")
    check("details are filled from the book", page.evaluate("[...document.querySelectorAll('.card input:not([type=checkbox])')].slice(0,5).map(i => i.value)") == ["Night Poems", "Mara Vale", "Poetry", "en", "2020"])
    page.click(".card button:has-text('Publish')"); page.wait_for_selector("text=Choose why you may share this book")
    check("publishing without a right to share is refused", page.evaluate("!window.__shelf"))
    page.select_option(".card select", "own")
    page.click("button[aria-label='Add a photo of the back']"); page.wait_for_selector("button[aria-label='Remove the back']")
    page.screenshot(path="/tmp/admin.png")
    page.click(".card button:has-text('Publish')"); page.wait_for_selector("text=Nothing waiting")
    check("book is published to the shelf", page.evaluate("__shelf.books[0].title") == "Night Poems")
    check("the back photo is published", page.evaluate("__shelf.books[0].back.includes('/main/covers/') && !__shelf.books[0].spine && __shelf.books[0].cover.includes('/covers/') && Object.keys(__pics).length === 2"))
    page.click("button:has-text('Published')"); page.click(".card button:has-text('Unpublish')"); page.click("text=Tap again to remove"); page.wait_for_selector("text=No books yet")
    check("unpublish removes the listing and the file", page.evaluate("__shelf.books.length === 0 && __log.includes('DELETE /releases/assets/1') && Object.keys(__pics).length === 0"))
    page.evaluate("onPicked([{ id: '%s', name: 'The_Quiet-Art Jon Reed (site).pdf', ext: 'pdf', size: 900 }])" % ("c" * 64)); page.wait_for_selector("text=Details filled"); page.wait_for_timeout(300)
    if not page.locator(".card label:has-text('Title')").count(): page.click("text=Details >> nth=-1")
    got = page.evaluate("[...document.querySelectorAll('.card.draft input:not([type=checkbox]), .card.draft textarea, .card.draft select')].map(i => i.value)")
    check("a PDF is filled from the catalog " + str(got), all(v in got for v in ["The Quiet Art", "Jon Reed", "Self development", "en", "1998", "9780000000019", "North Press"]) and "About quiet." in got and "http" not in " ".join(got))
    check("rights are never guessed", page.evaluate("document.querySelector('.card.draft select').value") == "")
    pd = page.evaluate("Autofill.rights({ rights: 'Public domain in the USA.', sources: ['http://www.gutenberg.org/1342'] })")
    check("Gutenberg files state their rights", pd.get("rights") == "public-domain" and "#1342" in pd.get("note", ""))
    names = page.evaluate("['TheArt_of-War (site) free.pdf', 'pg132-images-3.epub'].map(Autofill.fromName)")
    check("file names are cleaned " + str(names), names[0] == "The Art of War" and page.evaluate("Autofill.fromName('Harry Potter 2.epub')") == "Harry Potter 2")
    page.evaluate("onPicked([{ id: '%s', name: 'qa-scan.pdf', ext: 'pdf', size: 900 }])" % ("d" * 64)); page.wait_for_selector("text=Which book is it?")
    page.click("button:has-text('The Quiet Art · Jon Reed')"); page.wait_for_timeout(1000)
    check("tapping a suggestion fills the boxes", page.evaluate("[...document.querySelectorAll('.card.draft')].pop().querySelector('.head b').textContent") == "The Quiet Art" and not page.is_visible("text=Which book is it?"))
    # a hundred books at once
    page.click("button:has-text('Reject')"); 
    while page.locator(".card.draft").count(): page.click(".card.draft button:has-text('Reject') >> nth=0")
    check("books and ZIP each have their own button", page.locator("button:has-text('Add books (pick as many as you like)')").count() == 1 and page.locator("button:has-text('Add ZIP file')").count() == 1)
    page.evaluate("onPicked([{ id: '%s', name: 'Lone Tale.txt', ext: 'txt', size: 900 }])" % ("5a" * 32)); page.wait_for_timeout(2500)
    check("one added book with no picture gets a cover at once", page.evaluate("!!drafts.find(d => d.id === '5a'.repeat(32))?.cover"))
    page.evaluate("drafts = drafts.filter(d => d.id !== '5a'.repeat(32)); render()")
    lookups = []
    page.on("request", lambda r: lookups.append(r.url) if "openlibrary.org/search" in r.url else None)
    page.evaluate("""onPicked([...Array(120)].map((_, i) => ({ id: i.toString(16).padStart(64, '0'), name: 'Zzz volume ' + i + '.txt', ext: 'txt', size: 900 })))""")
    page.wait_for_selector("text=Publish all ready (0)", timeout=120000)
    check("a big import does not look every book up online", not lookups)
    check("120 books wait, shown 30 at a time", page.locator(".card.draft").count() == 30 and page.is_visible("text=Show more (90 left)"))
    page.wait_for_timeout(600); page.evaluate("drafts = []")
    page.evaluate("refresh()"); page.wait_for_selector("text=Publish all ready (0)")
    check("waiting books survive a restart", page.locator(".card.draft").count() == 30)
    page.evaluate("drafts.forEach((d, i) => { if (i < 25) d.rights = 'own' }); render()")
    page.evaluate("window.__shelf = null; __log.length = 0")
    page.click("text=Publish all ready (25)"); page.wait_for_selector("text=25 books published", timeout=60000)
    check("bulk publish lists only the ready books, in batches", page.evaluate("__shelf.books.length === 25 && __log.filter(x => x.startsWith('PUT')).length === 3 && drafts.length === 95"))
    page.click("button:has-text('Published')"); page.click("text=Select all 25"); page.select_option(".bulk select", "History"); page.wait_for_timeout(500)
    check("selected books move category together", page.evaluate("__shelf.books.every(b => b.categories[0] === 'History')"))
    page.click("button:has-text('Categories')"); page.fill("input[placeholder='New category name']", "Exam Books"); page.click("text=Add category")
    check("own categories can be added", page.is_visible("text=Exam Books"))
    page.click(".card:has(b:text-is('History')) button:has-text('Rename')"); page.fill(".card input", "Old Times"); page.click("text=Save name"); page.wait_for_timeout(500)
    check("renaming a category updates every book", page.evaluate("__shelf.books.every(b => b.categories[0] === 'Old Times')"))
    page.screenshot(path="/tmp/cats.png"); page.click("button:has-text('Waiting')"); page.screenshot(path="/tmp/bulk.png")
    page.evaluate("drafts = []; shelf = []; window.__shelf = null; tab = 'add'; render()")
    page.evaluate("onPicked([{ id: '%s', name: 'Art of War.pdf', ext: 'pdf', size: 900 }])" % ("e" * 64)); page.wait_for_selector(".card.draft select")
    page.select_option(".card.draft select", "own"); page.click(".card.draft button:has-text('Publish')"); page.wait_for_function if False else page.wait_for_selector("text=Nothing waiting")
    made = page.evaluate("__shelf.books[0].files.map(f => f.ext).join()")
    check("a PDF also goes up as EPUB and TXT " + made, made == "epub,txt")
    data = page.evaluate("__put[__shelf.books[0].files[0].sha256]"); raw = base64.b64decode(data)
    z = zipfile.ZipFile(io.BytesIO(raw)); check("the EPUB is a sound archive with chapters", z.testzip() is None and "OPS/c2.xhtml" in z.namelist() and "Chapter 2" in z.read("OPS/nav.xhtml").decode())
    text = base64.b64decode(page.evaluate("__put[__shelf.books[0].files[1].sha256]")).decode()
    check("the TXT holds the words", "makes many calculations before the battle" in " ".join(text.split()))
    pathlib.Path("/tmp/made.epub").write_bytes(raw)
    opened = page.evaluate("Epub.load(Uint8Array.from(atob(__put[__shelf.books[0].files[0].sha256]), c => c.charCodeAt(0)).buffer).then(b => b.title)")
    check("VORQEN's reader opens the EPUB", opened == "Art of War")
    page.evaluate("delete shelf[0].files; onPicked([{ id: '%s', name: 'Art of War.pdf', ext: 'pdf', size: 900 }])" % ("e" * 64)); page.wait_for_selector("text=Already on your shelf as PDF only")
    page.click(".card.draft button:has-text('Publish')"); page.wait_for_selector("text=Nothing waiting")
    check("an older PDF can gain the other formats", page.evaluate("__shelf.books.filter(b => b.sha256 === __shelf.books[0].sha256).length === 1 && __shelf.books[0].files.length === 2"))
    maker.set_content("<style>@page{margin:0}body{margin:0}div{height:100vh;break-after:page}</style><div style='background:#123a7a'></div>" + "<div>Words of the book.</div>" * 3 + "<div style='background:#7a1220'></div>")
    globals()["PDF"] = maker.pdf(print_background=True)
    page.evaluate("drafts = []; shelf = []; tab = 'add'; render()")
    page.evaluate("onPicked([{ id: '%s', name: 'Covered.pdf', ext: 'pdf', size: 900 }])" % ("e" * 64)); page.wait_for_selector(".slot.back img")
    got = page.evaluate("[drafts[0].cover, drafts[0].back, drafts[0].spine || ''].map(v => v.slice(0, 15))")
    check("front and back come from the PDF's own pages " + str(got), got[0] == got[1] == "data:image/jpeg" and got[2] == "" and page.evaluate("drafts[0].cover !== drafts[0].back"))
    page.locator(".slots").screenshot(path="/tmp/slots.png")
    page.evaluate("SLOTS = 6; drafts = []; shelf = []; tab = 'add'; render()")
    before = page.evaluate("__releases.length")
    page.evaluate("""(async () => { await onPicked([1, 2, 3, 4, 5].map(i => ({ id: String(i).repeat(64), name: 'Room ' + i + '.txt', ext: 'txt', size: 900 }))); drafts.forEach(d => d.rights = 'own'); await publish([...drafts]) })()""")
    page.wait_for_function if False else page.wait_for_selector("text=Nothing waiting")
    info = page.evaluate("[__releases.map(r => r.tag_name + ':' + r.assets.length).join(), __shelf.books.map(b => b.url.split('/').at(-2)).join()]")
    check("a full release starts the next one " + str(info), page.evaluate("__releases.length") > before and "shelf-2" in info[1])
    page.evaluate("SLOTS = 1000; drafts = []; tab = 'web'; shelf = [{ id: 'vq-1', sha256: 'a'.repeat(64), title: 'The Night Poems: a collection', authors: ['Mara Vale'], language: 'eng', categories: ['Poetry'], ext: 'epub' }]; window.__shelf = null; render()")
    page.fill("input[type=search]", "https://www.gutenberg.org/"); page.click("text=Find books"); page.wait_for_selector(".found")
    titles = page.locator(".found b").all_inner_texts()
    check("a link shows 20 books not yet in the app " + str(titles[:2]), len(titles) == 20 and "Night Poems" not in titles and "The Art of War" in titles[:2])
    page.screenshot(path="/tmp/web.png")
    page.select_option("select[aria-label='Show at a time']", "10")
    check("the number shown can be chosen", page.locator(".found").count() == 10)
    page.click("text=Shuffle")
    check("other books can be asked for", "The Art of War" not in page.locator(".found b").all_inner_texts())
    page.fill("input[type=search]", "art of war"); page.click("text=Find books"); page.wait_for_selector(".found")
    page.evaluate("changeShelf('reset', () => [])"); page.wait_for_timeout(400)
    page.click(".found"); page.click("text=Publish to app (1)"); page.wait_for_function if False else page.wait_for_timeout(1500)
    check("a ticked book is published by its link", page.evaluate("!window.__fetched && __shelf.books[0].title === 'The Art of War' && __shelf.books[0].url === 'https://www.gutenberg.org/ebooks/132.epub3.images' && __shelf.books[0].authors.join() === 'Mara Vale'"))
    check("it is not offered again", page.locator(".found").count() == 0)
    page.fill("input[type=search]", "morning"); page.click("text=Find books"); page.wait_for_selector(".found")
    page.click(".found"); page.click("text=Put in Waiting (1)"); page.wait_for_selector(".card.draft")
    page.evaluate("writeDrafts()"); page.wait_for_timeout(300); page.evaluate("drafts = []; restore().then(render)"); page.wait_for_selector(".card.draft")
    check("a linked book waits and survives a restart", page.locator(".card.draft b").first.inner_text().startswith('Morning "Songs"'))
    before = page.evaluate("__log.filter(x => x.includes('/releases')).length")
    page.click("text=Publish all ready (1)"); page.wait_for_selector("text=Nothing waiting")
    check("publishing it uploads nothing", page.evaluate("__shelf.books[0].url.startsWith('https://www.gutenberg.org/') && __log.filter(x => x.includes('/releases')).length") == before)
    page.evaluate("drafts = []; tab = 'add'; onPicked([{ id: '%s', name: 'night.txt', ext: 'txt', size: 900 }])" % ("9" * 64)); page.wait_for_selector(".card.draft")
    page.evaluate("Object.assign(drafts[0], { title: 'Night Poems', author: 'Mara Vale', language: 'en', rights: 'own' }); shelf = [{ id: 'vq-1', sha256: 'a'.repeat(64), title: 'Night Poems', authors: ['Mara Vale'], categories: [], ext: 'epub' }]; window.__shelf = null; publish([...drafts])")
    page.wait_for_selector("text=Already in the app, so it was not published")
    check("a book already in the app is not published again", page.evaluate("!window.__shelf"))
    page.evaluate("changeShelf('reset', () => [])"); page.evaluate("shelf = []; drafts = []; window.__shelf = null; tab = 'web'; web_.text = ''; render()")
    page.evaluate("shelf = []; drafts = []; window.__shelf = null; tab = 'web'; web_.size = 10; render()")
    listed = page.evaluate("loadCatalog().then(l => l.map(r => r.id))")
    check("textbooks, grammar, magazines and technical books are left out", not set(listed) & {"901", "902", "903", "904"} and "905" in listed and "132" in listed)
    check("the three libraries are offered", page.locator("select[aria-label='Library'] option").count() == 3)
    page.select_option("select[aria-label='Library']", "gut"); page.wait_for_selector(".found")
    page.evaluate("seen.clear(); web_.text = ''; findBooks()"); page.wait_for_selector(".found")
    one = page.locator(".found b").all_inner_texts(); page.click("text=Shuffle"); two = page.locator(".found b").all_inner_texts()
    check("shuffle brings books not shown before", len(one) == 10 and len(two) == 10 and not set(one) & set(two))
    check("other spellings and editions count as the same book", page.evaluate("sameBook({ title: 'The Art of War', authors: ['Sun Tzu'] }, { title: 'The Art of War', authors: ['Sunzi'] }) && sameBook({ title: 'Sun Tzu on the Art of War', authors: ['Sunzi'] }, { title: 'The Art of War', authors: ['Sun Tzu'] }) && !sameBook({ title: 'The Art of War', authors: ['Machiavelli'] }, { title: 'The Art of War', authors: ['Sun Tzu'] }) && writers('Sunzi, active 6th century B.C.; Giles, Lionel [Translator]').join() === 'Sunzi'"))
    page.evaluate("""window.__pages = {
      'https://books.example/': '<html lang="en"><a href="/book/moon">The Moon Book</a><a href="/private/x">x</a><a href="/shop">shop</a></html>',
      'https://books.example/robots.txt': 'User-agent: *\\nDisallow: /private',
      'https://books.example/private/x': '<a rel="license" href="https://creativecommons.org/licenses/by/4.0/">c</a><a href="/hidden.epub">Hidden novel</a>',
      'https://books.example/book/moon': '<h1>The Moon Garden</h1><a rel="license" href="https://creativecommons.org/licenses/by/4.0/">CC</a><a href="/f/moon.pdf">PDF</a><a href="/f/moon.epub">EPUB</a>',
      'https://books.example/shop': '<h1>Paid</h1><a href="/f/bestseller.epub">Bestseller</a>',
      'https://opds.example/all': '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/"><entry><title>River Comic</title><author><name>A B</name></author><rights>Public domain</rights><link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" href="/r.epub"/></entry><entry><title>Closed Novel</title><link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/c.epub"/></entry></feed>'
    }; shelf = []; drafts = []; window.__shelf = null; window.__fetched = []; tab = 'web'; web_.size = 1000; render()""")
    page.fill("input[type=search]", "books.example/"); page.click("text=Find books"); page.wait_for_selector(".found", timeout=20000)
    got = page.locator(".found b").all_inner_texts()
    check("any website is read for books marked free " + str(got), got == ["The Moon Garden"])
    check("robots rules are obeyed", "Hidden novel" not in got)
    page.fill("input[type=search]", "https://opds.example/all"); page.click("text=Find books"); page.wait_for_timeout(2000)
    check("a book catalog is read; unmarked books are left out", page.locator(".found b").all_inner_texts() == ["River Comic"])
    page.click(".found"); page.click("text=Publish to app (1)"); page.wait_for_timeout(5000)
    check("a website book is copied and published", page.evaluate("__fetched[0] === 'https://opds.example/r.epub' && __shelf.books[0].url.includes('github')"))
    page.evaluate("tab = 'web'; render()")
    check("up to 1000 books can be shown", page.locator("select[aria-label='Show at a time'] option").count() == 8)
    page.evaluate("""const lic = '<a rel="license" href="https://creativecommons.org/publicdomain/zero/1.0/">c</a>';
      __pages['https://slow.example/'] = '<a href="/book/a">a</a><a href="/book/b">b</a><a href="/book/c">c</a>';
      __pages['https://slow.example/book/a'] = '<h1>Lantern Tale</h1>' + lic + '<a href="/f/a.epub">EPUB</a><a href="/f/a.kepub.epub">Kobo</a><a href="/f/a_advanced.epub">Advanced</a>';
      __pages['https://slow.example/book/b'] = 429;
      __pages['https://slow.example/book/c'] = '<h1>Never Asked</h1>' + lic + '<a href="/f/c.epub">EPUB</a>';
      __asked = []; tab = 'web'; web_.size = 20; render()""")
    page.fill("input[type=search]", "https://slow.example/"); page.click("text=Find books"); page.wait_for_selector(".found", timeout=20000)
    check("on error 429 it stops and shows what it has", page.locator(".found b").all_inner_texts() == ["Lantern Tale"] and page.locator("text=asked me to slow down").count() == 1 and not page.evaluate("__asked.includes('https://slow.example/book/c')"))
    asked = page.evaluate("__asked.length"); page.click("text=Find books"); page.wait_for_timeout(500)
    check("a resting site is not asked again", page.evaluate("__asked.length") == asked and page.locator(".found").count() == 1)
    page.evaluate("""localStorage.removeItem('vq-rest-refuse.example'); const f = Admin.fetch; window.__f = f; let n = 0;
      Admin.fetch = (id, url, ext) => n++ ? f.call(Admin, id, url, ext) : setTimeout(() => onApi(id, 0, 'The website answered with error 429 wait 1'), 5);
      PACE.gap = 0; __fetched = ['', '', '', '', '', '', ''];
      web_.list = [{ key: 'web-z', web: true, url: 'https://standardebooks.org/x/downloads/z.epub', ext: 'epub', rights: 'public-domain', title: 'Refused Tale', authors: [], subjects: [], language: '', year: '', cover: '', description: '', note: '' }];
      web_.site = 'web'; web_.note = ''; web_.picked.clear(); web_.picked.set('web-z', web_.list[0]); tab = 'web'; render(); takeBooks(true)""")
    page.wait_for_timeout(5000)
    check("a refused book is retried after the wait and published", page.evaluate("__fetched.at(-1) === 'https://standardebooks.org/x/downloads/z.epub?source=download' && __shelf.books.some(b => b.title === 'Refused Tale') && !web_.picked.size"))
    page.evaluate("""localStorage.removeItem('vq-rest-refuse.example'); PACE.refusals = 1;
      Admin.fetch = id => setTimeout(() => onApi(id, 0, 'The website answered with error 429 wait 1'), 5);
      web_.list = [{ ...web_.list[0], key: 'web-y', title: 'Other Story', url: 'https://refuse.example/y.epub' }];
      web_.picked.set('web-y', web_.list[0]); tab = 'web'; render(); takeBooks(true)""")
    page.wait_for_timeout(2000)
    check("if the site keeps refusing, books stay ticked", page.evaluate("tab === 'web' && web_.picked.has('web-y') && web_.note.includes('still ticked')"))
    page.evaluate("Admin.fetch = __f; render()")
    page.evaluate("web_.lang = 'en'; auto_.count = 10; tab = 'web'; render()")
    before = page.evaluate("__shelf.books.length")
    page.click("text=Add to app now"); page.wait_for_timeout(3000)
    added = page.evaluate("__shelf.books.length") - before
    check("auto add publishes new books with one tap " + str(added), added > 0 and added <= 10)
    page.click("text=Add to app now"); page.wait_for_timeout(2000)
    ids = page.evaluate("__shelf.books.map(b => b.sha256)")
    check("auto add never repeats a book", len(ids) == len(set(ids)))
    page.evaluate("""localStorage.removeItem('vq-rest-standardebooks.org'); const li = n => '<li><a href="/ebooks/ann-writer/tale-' + n + '"><img src="/images/covers/x' + n + '.jpg"></a><p><a href="/ebooks/ann-writer/tale-' + n + '">Tale Number ' + n + '</a></p><p><a href="/ebooks/ann-writer">Ann Writer</a></p></li>';
      __pages['https://standardebooks.org/ebooks?page=1&per-page=48'] = '<ol>' + li(1) + li(2) + '</ol>';
      __pages['https://standardebooks.org/ebooks?page=2&per-page=48'] = '<ol></ol>';
      __asked = []; tab = 'web'; web_.size = 20; web_.text = 'https://standardebooks.org/ebooks'; render()""")
    page.click("text=Find books"); page.wait_for_selector(".found", timeout=20000); page.wait_for_timeout(500)
    got = page.evaluate("JSON.stringify([web_.list.map(b => [b.title, b.authors[0], b.url]), __asked.filter(u => !u.endsWith('robots.txt')).length])")
    check("its covers are fetched through the app", page.locator(".found img").first.get_attribute("src").startswith("/pic?u=https%3A%2F%2Fstandardebooks.org%2Fimages"))
    check("Standard Ebooks is read from its list pages only " + got, '"Tale Number 1","Ann Writer","https://standardebooks.org/ebooks/ann-writer/tale-1/downloads/ann-writer_tale-1.epub"' in got and got.endswith(',2]'))
    page.evaluate("""localStorage.removeItem('vq-rest-standardebooks.org'); PACE.gap = 0; PACE.refusals = 6;
      Admin.fetch = id => setTimeout(() => onApi(id, 0, 'The website sent a web page instead of the book: Please wait'), 5);
      const z = n => ({ key: 'web-p' + n, web: true, url: 'https://standardebooks.org/ebooks/a/p' + n + '/downloads/a_p' + n + '.epub', ext: 'epub', rights: 'public-domain', title: 'Page ' + n, authors: [], subjects: [], language: '', year: '', cover: '', description: '', note: '' });
      web_.list = [z(1), z(2), z(3)]; web_.picked.clear(); web_.list.forEach(b => web_.picked.set(b.key, b)); tab = 'web'; render(); takeBooks(true)""")
    page.wait_for_timeout(2000)
    check("web pages instead of books stop the run and say why", page.evaluate("web_.picked.size === 2 && web_.note.includes('Please wait')"))
    page.evaluate("""PACE.gap = 0; window.__got = []; Admin.getBook = u => __got.push(u);
      Admin.fetch = id => setTimeout(() => onApi(id, 0, 'The website sent a web page instead of the book: Human Verification'), 5);
      const y = n => ({ key: 'web-h' + n, web: true, url: 'https://standardebooks.org/ebooks/a/h' + n + '/downloads/a_h' + n + '.epub', ext: 'epub', rights: 'public-domain', title: 'Check ' + n, authors: [], subjects: [], language: '', year: '', cover: '', description: '', note: '' });
      web_.list = [y(1), y(2)]; web_.picked.clear(); web_.list.forEach(b => web_.picked.set(b.key, b)); tab = 'web'; render(); takeBooks(true)""")
    page.wait_for_timeout(1500)
    check("a human check opens the book page for the owner", page.evaluate("__got.join() === 'https://standardebooks.org/ebooks/a/h1' && web_.picked.size === 2"))
    page.evaluate("gotBooks([{ title: 'Check 1', rights: '' }])"); page.wait_for_timeout(500)
    check("after the owner's download the next page opens", page.evaluate("__got.at(-1) === 'https://standardebooks.org/ebooks/a/h2' && web_.picked.size === 1"))
    page.evaluate("changeMany('t', l => [...l, { id: 'vq-bare', sha256: 'b'.repeat(64), title: 'No Picture Here', authors: ['Nobody Known'], categories: ['Fiction'], language: 'en', ext: 'epub', url: 'https://x.example/a.epub' }], 'ok')")
    page.wait_for_timeout(800); page.evaluate("tab = 'books'; render()")
    page.click("button:has-text('missing cover')"); page.wait_for_timeout(2500)
    check("books without a picture can be given one", page.evaluate("__shelf.books.find(b => b.id === 'vq-bare').cover.includes('/covers/')"))
    page.evaluate("tab = 'web'; render()")
    page.evaluate("""window.__art = Autofill.art; Autofill.art = async () => 'data:image/jpeg;base64,/9j/4AAQ';
      changeMany('t', l => [...l, { id: 'vq-plain', sha256: 'c'.repeat(64), title: 'Plain One', authors: ['Some Writer'], publisher: 'Better Gutenberg', cover: 'https://x.example/white.jpg', categories: ['Fiction'], language: 'en', ext: 'epub', url: 'https://x.example/p.epub' }], 'ok')""")
    page.wait_for_timeout(800); page.evaluate("tab = 'books'; render()")
    page.click("button:has-text('Get real covers (1)')"); page.wait_for_timeout(2500)
    check("a plain site cover is replaced", page.evaluate("__shelf.books.find(b => b.id === 'vq-plain').cover.includes('/covers/') && !document.body.innerText.includes('Get real covers')"))
    page.evaluate("onPicked([{ id: '%s', name: 'Waiting Plain.txt', ext: 'txt', size: 900 }])" % ("7b" * 32)); page.wait_for_timeout(2000)
    page.evaluate("const d = drafts.find(d => d.id === '7b'.repeat(32)); d.publisher = 'Better Gutenberg'; d.cover = 'x'; waitingArt()"); page.wait_for_timeout(1500)
    check("waiting books get a real cover too", page.evaluate("drafts.find(d => d.id === '7b'.repeat(32)).cover.startsWith('data:image/jpeg;base64,/9j/')"))
    page.evaluate("Autofill.art = __art; drafts = drafts.filter(d => d.id !== '7b'.repeat(32)); tab = 'web'; render()")
    # Standard Ebooks from its public source: a made-up book, laid out like theirs.
    page.route("https://api.github.com/**", lambda r: r.fulfill(headers={"Access-Control-Allow-Origin": "*"}, json=[
        {"name": "e-nesbit_the-test-book", "description": "Epub source for the Standard Ebooks edition of The Test Book, by E. Nesbit"},
        {"name": "jane-doe_other-tale_john-roe", "description": "Epub source for the Standard Ebooks edition of Other Tale, by Jane Doe. Translated by John Roe"},
        {"name": "tools", "description": "The Standard Ebooks toolset"}]))
    page.route("https://raw.githubusercontent.com/standardebooks/**", lambda r: r.fulfill(headers={"Access-Control-Allow-Origin": "*"}, content_type="text/plain", body='<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:subject>Detective and mystery stories</dc:subject><dc:description>A made up tale.</dc:description><dc:language>en-GB</dc:language></metadata></package>' if r.request.url.endswith('content.opf') else '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1400 2100"><rect width="1400" height="2100" fill="red"/></svg>'))
    page.evaluate("""localStorage.removeItem('vq-se'); PACE.gap = 0; holding = false; busy = null; getting = [];
      window.__sources = []; Admin.source = (id, repo) => { __sources.push(repo); setTimeout(() => onApi(id, 200, JSON.stringify({ id: String(__sources.length).repeat(64), name: 'The book', ext: 'epub', size: 900 })), 5) };
      tab = 'web'; web_.note = ''; render()""")
    page.click("text=Standard Ebooks with covers"); page.wait_for_selector(".found", timeout=20000)
    got = page.evaluate("JSON.stringify(web_.list.map(b => [b.title, b.authors[0]]))")
    check("the Standard Ebooks list has books only " + got, got == '[["The Test Book","E. Nesbit"],["Other Tale","Jane Doe"]]')
    page.wait_for_timeout(1500)
    page.locator(".found").last.scroll_into_view_if_needed(); page.wait_for_timeout(1500)
    check("the list shows each book's cover", page.locator(".found img").count() == 2 and page.evaluate("[...document.querySelectorAll('.found img')].every(i => i.naturalWidth > 0)"))
    page.evaluate("window.__looked = []; const f = Autofill.fill; Autofill.fill = (...a) => { __looked.push(1); return f(...a) }; window.__fill = f; 0")
    page.evaluate("window.__had = __releases.flatMap(r => r.assets).length; web_.list.forEach(b => web_.picked.set(b.key, b)); takeBooks(true)"); page.wait_for_timeout(5000)
    got = page.evaluate("JSON.stringify([__sources.length, __releases.flatMap(r => r.assets).length === window.__had, __shelf.books.filter(b => /Test Book|Other Tale/.test(b.title)).map(b => [b.title, b.url.split('/')[4], b.language, b.categories.length > 0, b.publisher]), web_.picked.size])")
    check("ticked books are published as links, with nothing downloaded or uploaded " + got, got == '[0,true,[["The Test Book","e-nesbit_the-test-book","en",true,"Standard Ebooks"],["Other Tale","jane-doe_other-tale_john-roe","en",true,"Standard Ebooks"]],0]')
    page.evaluate("changeShelf('t', l => []).then(n => { shelf = n })"); page.wait_for_timeout(800)
    page.evaluate("tab = 'web'; web_.list.forEach(b => web_.picked.set(b.key, b)); takeBooks(false)"); page.wait_for_timeout(3000)
    check("they can still be put in Waiting as files", page.evaluate("__sources.length === 2 && drafts.filter(d => d.title === 'The Test Book').length === 1"))
    page.evaluate("publish(drafts.filter(d => /Test Book|Other Tale/.test(d.title)))"); page.wait_for_timeout(2500)
    check("no online lookup slows them down", page.evaluate("Autofill.fill = __fill; __looked.length === 0"))
    page.evaluate("sharp.clear(); changeShelf('t', l => l.map(b => /Test Book/.test(b.title) ? { ...b, publisher: 'Standard Ebooks', cover: 'https://raw.githubusercontent.com/God-uchiha/VORQEN/main/covers/' + 'a'.repeat(64) + '-cover-abc.jpg' } : b)).then(n => { shelf = n; tab = 'books'; render() })"); page.wait_for_timeout(800)
    page.click("button:has-text('Sharpen covers (1)')"); page.wait_for_timeout(2000)
    size = page.evaluate("""(async () => { const i = new Image(); i.src = 'data:image/jpeg;base64,' + __pics[__shelf.books.find(b => /Test Book/.test(b.title)).cover.split('/').pop()]; await i.decode(); return i.naturalWidth + 'x' + i.naturalHeight })()""")
    check("a cover with no stated size is saved large " + size, size == "840x1260")
    check("old covers can be made sharp", page.evaluate("__shelf.books.find(b => /Test Book/.test(b.title)).cover.includes('/covers/') && !document.body.innerText.includes('Sharpen covers')"))
    page.evaluate("tab = 'web'; web_.source = 'gut'; web_.text = ''; render()")
    page.click("text=Open browser")
    check("the built-in browser opens and downloads are collected", page.evaluate("!!__browsed && !!window.__collected"))
    check("no page errors " + "; ".join(errors), not errors)
sys.exit(1 if failed else 0)
