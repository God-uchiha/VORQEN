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
  catalog(id, name) { onProgress(id, 50); setTimeout(() => onApi(id, 200, ''), 20) },
  pick() { setTimeout(() => onPicked([{ id: '%s', name: 'night.epub', ext: 'epub', size: 900 }]), 5) },
  api(id, method, path, body) {
    __log.push(method + ' ' + path); const b = body && JSON.parse(body);
    if (path === '') return send(id, 200, { permissions: { push: true } });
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
    if path == "catalog/oapen.csv": return r.fulfill(body='url,title,authors,language,year,subjects,license,cover\n"https://library.oapen.org/bitstream/20.500.12657/7/1/water fire.pdf","Water and Fire","Vale, Mara","English","2021","Climate","https://creativecommons.org/licenses/by/4.0/","https://library.oapen.org/bitstream/20.500.12657/7/2/water fire.pdf.jpg"\n', content_type="text/csv")
    if path == "catalog/openstax.csv": return r.fulfill(json={"books": [{"title": "College Physics", "low_resolution_pdf_url": "https://assets.openstax.org/x/physics.pdf", "cover_url": "https://assets.openstax.org/x/physics.svg", "book_subjects": [{"subject_name": "Science"}]}]})
    if path == "catalog/gutenberg.csv": return r.fulfill(body=CSV, content_type="text/csv")
    if path.startswith("files/" + "e" * 64): return r.fulfill(body=PDF)
    if path.startswith("files/"): return r.fulfill(body=epub())
    f = ROOT / ("admin/src/main/assets" if path.startswith("admin/") else "app/src/main/assets") / path
    r.fulfill(body=f.read_bytes(), content_type=mimetypes.guess_type(path)[0]) if f.is_file() else r.fulfill(status=404)
PDF = b""
CSV = "Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves\r\n" + "".join(f'{i},Text,2000-01-01,{t},en,"Vale, Mara, 1900-1950; Ink, Ann [Illustrator]","Poetry; Verse",PR,Category: Poetry\r\n' for i, t in [(1, "Night Poems"), (2, '"Morning ""Songs"",\r\nand more"'), (132, "The Art of War")] + [(500 + n, f"Verse book {n}") for n in range(30)]) + "9,Sound,2000-01-01,A recording,en,X,Poetry,PR,\r\n"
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
    check("the back photo is published", page.evaluate("__shelf.books[0].back.includes('/main/covers/') && !__shelf.books[0].spine && Object.keys(__pics).length === 1"))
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
    page.evaluate("""onPicked([...Array(120)].map((_, i) => ({ id: i.toString(16).padStart(64, '0'), name: 'Zzz volume ' + i + '.txt', ext: 'txt', size: 900 })))""")
    page.wait_for_selector("text=Publish all ready (0)", timeout=120000)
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
    page.fill("input[type=search]", "https://evil.example/books"); page.click("text=Find books")
    check("other websites are refused", page.is_visible("text=I can only take books from"))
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
    page.select_option("select[aria-label='Library']", "oa"); page.wait_for_selector(".found")
    page.click(".found"); page.click("text=Publish to app (1)"); page.wait_for_function("1") ; page.wait_for_timeout(1500)
    check("a recent open access book is published by its link", page.evaluate("__shelf.books[0].title === 'Water and Fire' && __shelf.books[0].url.endsWith('water%20fire.pdf') && __shelf.books[0].ext === 'pdf' && __shelf.books[0].rights === 'cc'"))
    page.evaluate("changeShelf('old', list => list.map(b => ({ ...b, cover: '' }))).then(n => { shelf = n })"); page.wait_for_timeout(500); page.evaluate("render()")
    page.click("text=Add missing covers (1 books)"); page.wait_for_timeout(1500)
    check("covers are added to books already published", page.evaluate("__shelf.books[0].cover.endsWith('water%20fire.pdf.jpg')"))
    page.evaluate("changeShelf('reset', () => []).then(n => { shelf = n })"); page.evaluate("shelf = []; drafts = []; window.__shelf = null; tab = 'web'; web_.text = ''; web_.size = 10; render()")
    page.select_option("select[aria-label='Library']", "stax"); page.wait_for_selector(".found")
    page.click(".found"); page.click("text=Publish to app (1)"); page.wait_for_timeout(1500)
    check("an OpenStax textbook is published by its link", page.evaluate("__shelf.books[0].title === 'College Physics' && __shelf.books[0].ext === 'pdf' && __shelf.books[0].url.startsWith('https://assets.openstax.org/')"))
    page.select_option("select[aria-label='Library']", "gut"); page.wait_for_selector(".found")
    page.evaluate("seen.clear(); web_.text = ''; findBooks()"); page.wait_for_selector(".found")
    one = page.locator(".found b").all_inner_texts(); page.click("text=Shuffle"); two = page.locator(".found b").all_inner_texts()
    check("shuffle brings books not shown before", len(one) == 10 and len(two) == 10 and not set(one) & set(two))
    check("other spellings and editions count as the same book", page.evaluate("sameBook({ title: 'The Art of War', authors: ['Sun Tzu'] }, { title: 'The Art of War', authors: ['Sunzi'] }) && sameBook({ title: 'Sun Tzu on the Art of War', authors: ['Sunzi'] }, { title: 'The Art of War', authors: ['Sun Tzu'] }) && !sameBook({ title: 'The Art of War', authors: ['Machiavelli'] }, { title: 'The Art of War', authors: ['Sun Tzu'] }) && writers('Sunzi, active 6th century B.C.; Giles, Lionel [Translator]').join() === 'Sunzi'"))
    check("no page errors " + "; ".join(errors), not errors)
sys.exit(1 if failed else 0)
