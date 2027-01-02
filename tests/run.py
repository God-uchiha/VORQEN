"""Browser tests of the in-app interface. Catalog APIs and the Android bridge are mocked."""
import base64, io, json, pathlib, zipfile, mimetypes
from playwright.sync_api import sync_playwright

WWW = pathlib.Path(__file__).resolve().parent.parent / "app/src/main/assets/www"
SHOTS = pathlib.Path("/tmp/shots"); SHOTS.mkdir(exist_ok=True)
ORIGIN = "https://appassets.androidplatform.net"

def epub():
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/b.opf"/></rootfiles></container>')
        z.writestr("OPS/s.css", "body{margin:0} h1{text-align:center;position:fixed} p.first{text-indent:40px;background:url(https://evil.example/x)}")
        z.writestr("OPS/cover.png", base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="))
        z.writestr("OPS/b.opf", '<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>The Sea Book</dc:title><dc:creator>Mara Vale</dc:creator></metadata><manifest><item id="cv" href="cover.png" properties="cover-image" media-type="image/png"/><item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="c"/></spine></package>')
        z.writestr("OPS/nav.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="a.xhtml">The Harbour</a></li><li><a href="c.xhtml">The Lighthouse</a></li></ol></nav></body></html>')
        for name, title, word in (("a", "The Harbour", "tide"), ("c", "The Lighthouse", "lantern")):
            body = "".join(f"<p>Paragraph {i}. The {word} moved slowly across the water while the town slept and the gulls waited for morning.</p>" for i in range(60))
            z.writestr(f"OPS/{name}.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="s.css"/></head><body><h1>{title}</h1><p class="first">Opening.</p><script>window.pwned=1</script><img src="x.png" onerror="window.pwned=2"/>{body}</body></html>')
    return b.getvalue()

def gut(i, title, author, copyright=False):
    return {"id": i, "title": title, "authors": [{"name": author}], "copyright": copyright, "languages": ["en"], "subjects": ["Adventure stories"],
            "formats": {"application/epub+zip": f"https://www.gutenberg.org/ebooks/{i}.epub"}, "download_count": 5}
BOOKS = [gut(1342, "Pride and Prejudice", "Austen, Jane"), gut(84, "Frankenstein", "Shelley, Mary"), gut(2701, "Moby Dick", "Melville, Herman"), gut(5200, "Metamorphosis", "Kafka, Franz", True)]

BRIDGE = """
window.__dl = JSON.parse(localStorage.dl || '[]');
const save = () => localStorage.dl = JSON.stringify(__dl);
window.Android = {
  download(key,url,title,ext,md5){ if(__dl.some(d=>d.key===key)) return 'duplicate'; __dl.push({key,title,ext,status:'running',bytes:1024,total:4096,speed:2000,reason:'',added:1}); save(); return 'ok'; },
  pause(k){ __dl.find(d=>d.key===k).status='paused'; save() }, resume(k){ Object.assign(__dl.find(d=>d.key===k),{status:'done',bytes:4096}); save() },
  history(){ return '[]' }, clearHistory(){}, setWifiOnly(){},
  downloads(){ return JSON.stringify(__dl) }, remove(k){ __dl=__dl.filter(d=>d.key!==k); save() },
  storage(){ return '{"used":4096,"free":5000000000}' }, speak(t){ window.__said=t }, stopSpeak(){}, copy(){}, immersive(){}, setDark(){}
};
"""

def route(r):
    u = r.request.url
    if u.startswith(ORIGIN):
        path = u[len(ORIGIN) + 1:].split("?")[0]
        if path.startswith("files/"): return r.fulfill(body=epub(), content_type="application/octet-stream")
        f = WWW / path
        return r.fulfill(body=f.read_bytes(), content_type=mimetypes.guess_type(path)[0]) if f.is_file() else r.fulfill(status=404)
    def js(d): r.fulfill(body=json.dumps(d), content_type="application/json", headers={"Access-Control-Allow-Origin": "*"})
    if "shelf.json" in u: return js({"books": [{"id": "vq-1", "title": "Owner Book", "authors": ["Me"], "ext": "epub", "size": 9, "sha256": "a"*64, "url": "https://github.com/God-uchiha/VORQEN/releases/download/shelf/" + "a"*64 + ".epub", "categories": ["Poetry"], "rights": "own"}, {"id": "vq-2", "title": "Foreign File", "ext": "epub", "url": "https://evil.example/x.epub"}]})
    if "gutendex.com" in u: return js({"results": BOOKS, "next": None})
    if "openlibrary.org/search.json" in u: return js({"numFound": 1, "docs": [{"key": "/works/OL1W", "title": "A Borrowed Book", "author_name": ["A. Writer"], "ebook_access": "borrowable"}]})
    if "trending" in u: return js({"works": [{"key": "/works/OL2W", "title": "A Trending Title", "author_name": ["New Author"]}]})
    if "googleapis" in u: return r.fulfill(status=429, headers={"Access-Control-Allow-Origin": "*"})
    if "advancedsearch" in u: return js({"response": {"docs": []}})
    r.abort()

JUNK = r"/(^|\s)(null|false|undefined)(\s|$)|\[object/.test(document.body.innerText)"
failed = []
def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond: failed.append(name)

with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={"width": 390, "height": 800}, has_touch=True)
    ctx.route("**/*", route); ctx.add_init_script(BRIDGE)
    page = ctx.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(ORIGIN + "/index.html")
    page.wait_for_selector("text=Moby Dick"); page.wait_for_timeout(500)
    page.wait_for_selector(".feature"); page.wait_for_timeout(900); page.screenshot(path=SHOTS / "home.png")
    page.evaluate("scrollTo(0, 420)"); page.wait_for_timeout(900); page.screenshot(path=SHOTS / "home2.png")
    check("scrolling drives the spotlight", float(page.evaluate("getComputedStyle(document.querySelector('.spotlight')).getPropertyValue('--p')")) > .9); page.evaluate("scrollTo(0, 0)")
    check("no stray text on home", not page.evaluate(JUNK))

    rules = page.evaluate("""() => {
      const item = (m, files=[{name:'a.epub'}]) => Catalog.archiveFile({metadata:{identifier:'x',...m},files}, false);
      return { cc: !!item({licenseurl:'http://creativecommons.org/licenses/by/4.0/'}), none: item({}),
        lending: item({licenseurl:'http://creativecommons.org/licenses/by/4.0/', collection:['inlibrary']}),
        restricted: item({'access-restricted-item':'true','possible-copyright-status':'NOT_IN_COPYRIGHT'}),
        priv: item({'possible-copyright-status':'NOT_IN_COPYRIGHT'},[{name:'a.pdf',private:'true'}]),
        copyrighted: Catalog.fromGutendex({id:1,title:'t',copyright:true,formats:{'application/epub+zip':'https://x'}}).file,
        unknown: Catalog.fromGutendex({id:1,title:'t',copyright:null,formats:{'application/epub+zip':'https://x'}}).file }
    }""")
    check("open licence allows download", rules["cc"])
    check("no licence, lending, restricted, private, copyrighted and unknown are refused", all(rules[k] is None for k in ["none", "lending", "restricted", "priv", "copyrighted", "unknown"]))

    page.click("#tabs >> text=Explore"); page.fill("input[name=q]", "sea"); page.click("form .primary")
    page.wait_for_selector("text=A Borrowed Book")
    check("search merges catalogs", page.is_visible("text=Frankenstein"))
    check("one failing catalog is reported, others still show", page.is_visible("text=Google Books: Catalog is rate limiting"))
    page.click(".grid >> text=Metamorphosis"); page.wait_for_selector("text=VORQEN cannot download it")
    check("copyrighted book has no download button", page.locator("#sheet button:has-text('Download')").count() == 0)
    page.click("#sheet >> text=Collections"); page.fill("#dialog input", "Night reads"); page.click("#dialog .primary"); page.wait_for_selector("text=In: Night reads")
    check("collection uses the in-app dialog", not page.locator("#dialog").count())
    page.click("#sheet .close")
    page.click(".grid >> text=Frankenstein"); page.click("#sheet button:has-text('Download EPUB')")
    page.click("#sheet button:has-text('Pause')"); page.wait_for_selector("#sheet >> text=Resume")
    check("download pauses", page.evaluate("__dl[0].status") == "paused")
    page.click("#sheet button:has-text('Resume')"); page.wait_for_selector("#sheet >> text=Read now"); page.screenshot(path=SHOTS / "detail.png")
    check("book page does not shift sideways", page.evaluate("(() => { const s = document.querySelector('#sheet'); return s.scrollWidth <= s.clientWidth && s.scrollLeft === 0 })()"))
    check("duplicate download refused", page.evaluate("Android.download('gut-84','u','t','epub')") == "duplicate")

    check("no stray null or object text on book page", not page.evaluate(JUNK))
    page.click("#sheet >> text=Read now"); page.wait_for_selector("#content >> text=Paragraph 0.")
    check("EPUB renders", page.is_visible("#content h1:has-text('The Harbour')"))
    st = page.evaluate("(() => [getComputedStyle(document.querySelector('#content h1')).textAlign, getComputedStyle(document.querySelector('#content p.bk-first')).textIndent, getComputedStyle(document.querySelector('#content h1')).position, document.querySelector('#reader style').textContent.includes('evil')])()")
    check(f"original book styling kept, unsafe parts dropped {st}", st == ["center", "40px", "static", False])
    check("book scripts are stripped", page.evaluate("window.pwned === undefined"))
    page.screenshot(path=SHOTS / "reader.png")
    page.click("[aria-label=Contents]"); page.click("#panel >> text=The Lighthouse"); page.wait_for_selector("#content h1:has-text('The Lighthouse')")
    check("table of contents navigates", True)
    page.evaluate("document.querySelector('#scroller').scrollTop = 1500"); page.wait_for_timeout(800)
    top = "(() => { const t = document.querySelector('#scroller').getBoundingClientRect().top; return [...document.querySelectorAll('#content p')].find(p => p.getBoundingClientRect().bottom > t + 4).textContent.split('.')[0] })()"
    before = page.evaluate(top)
    page.click("[aria-label=Bookmark]")
    page.evaluate("""() => { const t = document.querySelectorAll('#content p')[20].firstChild, r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 30); getSelection().removeAllRanges(); getSelection().addRange(r) }""")
    page.click("#selbar >> text=Highlight")
    page.wait_for_selector("#content mark")
    check("highlight applied", page.locator("#content mark").count() >= 1)
    page.click("[aria-label='Close book']"); page.reload(); page.wait_for_selector(".continue")
    page.click(".continue"); page.wait_for_selector("#content h1:has-text('The Lighthouse')"); page.wait_for_timeout(500)
    after = page.evaluate(top)
    check(f"position restored after restart ({before} -> {after})", before == after)
    check("highlight persists", page.locator("#content mark").count() >= 1)
    page.click("[aria-label='Bookmarks and notes']")
    page.wait_for_selector("#panel .note")
    check("bookmark persists", page.is_visible("#panel >> text=Bookmark ·"))
    page.click("#panel [aria-label=Close]")
    page.click("[aria-label='Search in book']"); page.fill("#panel input", "tide"); page.press("#panel input", "Enter")
    page.wait_for_selector("#panel .row"); check("in-book search finds matches", page.locator("#panel .row").count() > 10)
    page.click("#panel [aria-label=Close]")
    page.click("[aria-label='Read aloud']"); check("read aloud sends text", len(page.evaluate("window.__said || ''")) > 100); page.click("[aria-label='Read aloud']")
    page.click("[aria-label='Text settings']"); page.click("#panel >> text=Sepia"); page.click("#panel >> text=Pages")
    page.screenshot(path=SHOTS / "settings.png"); page.click("#panel [aria-label=Close]")
    a = page.evaluate("document.querySelector('#scroller').scrollLeft"); page.click("[aria-label=Next]"); page.wait_for_timeout(500)
    b = page.evaluate("document.querySelector('#scroller').scrollLeft")
    check(f"paged mode turns exactly one screen ({a} -> {b})", b - a == 390)
    page.screenshot(path=SHOTS / "paged.png")
    page.click("[aria-label='Close book']")

    page.click("#tabs >> text=Downloads"); page.wait_for_selector("text=On this device")
    check("no stray text on downloads", not page.evaluate(JUNK))
    page.click("button:has-text('Remove')"); page.click("#dialog >> button:has-text('Remove')"); page.wait_for_selector("text=Nothing downloaded yet")
    check("removing a copy keeps library metadata", page.evaluate("Store.get('books','gut-84').then(b => !!b && b.progress > 0)"))
    restored = page.evaluate("Store.backup().then(async j => { await Store.clear('books'); await Store.restore(j); return (await Store.get('books','gut-84')).position.ch })")
    check("backup and restore", restored == 1)
    page.click("#tabs >> text=Profile"); page.wait_for_selector("text=day streak"); page.select_option("select >> nth=0", "dark"); page.wait_for_timeout(500)
    page.screenshot(path=SHOTS / "profile.png")
    for w, h in ((320, 640), (800, 1200)):
        page.set_viewport_size({"width": w, "height": h}); page.click("#tabs >> text=Home"); page.wait_for_timeout(600)
        check(f"no sideways overflow at {w}px", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    txt = page.evaluate("""async () => { const t = Epub.loadText(new TextEncoder().encode(['Intro '.repeat(60), 'CHAPTER I', 'It began. '.repeat(40), 'CHAPTER II', 'It ended.'].join('\\n\\n'))); return [t.count, t.toc.map(x => x.label), (await t.chapter(1)).textContent.includes('It began')] }""")
    check("TXT splits into chapters", txt[0] == 3 and txt[1][1:] == ["CHAPTER I", "CHAPTER II"] and txt[2])
    page.set_viewport_size({"width": 390, "height": 800})
    for theme in ("paper", "light", "dark", "midnight"):
        page.click("#tabs >> text=Profile"); page.select_option("select >> nth=0", theme); page.wait_for_timeout(300)
        check("theme " + theme, page.evaluate("document.documentElement.dataset.theme") == theme)
    page.click("#tabs >> text=My Library"); page.click("text=+ New shelf"); page.fill("#dialog input", "Sea stories"); page.click("#dialog .primary")
    page.wait_for_selector("text=Delete this shelf"); check("custom shelf created", True)
    page.click(".chips >> text=All books"); page.fill("input[type=search]", "franken"); page.wait_for_timeout(300)
    check("library search", page.locator(".grid .card").count() == 1)
    check("ISBN recognised", page.evaluate("[Catalog.isbnOf('978-0-14-143951-8'), Catalog.isbnOf('dune')]") == ["9780141439518", ""])
    page.click("#tabs >> text=Home"); page.wait_for_selector(".ranked"); page.wait_for_selector(".plate"); page.wait_for_timeout(1200)
    page.evaluate("document.documentElement.classList.add('still')"); page.screenshot(path=SHOTS / "full.png", full_page=True)
    check("no stray text on new home", not page.evaluate(JUNK))
    page.evaluate("__dl.push({key:'local-1',title:'file.epub',ext:'epub',status:'done',bytes:9,total:9,added:2}); onImported('local-1', 'file.epub', 'epub')"); page.wait_for_selector(".grid >> text=The Sea Book")
    meta = page.evaluate("Store.get('books','local-1').then(b => [b.authors[0], b.cover.slice(0, 15)])")
    check("import is identified with offline cover", meta == ["Mara Vale", "data:image/jpeg"])
    page.evaluate("App.detail({id:'ol-X', source:'openlibrary', title:'Moby Dick: or, The Whale', authors:['Herman Melville'], access:'borrow', ia:[], subjects:[]})")
    page.wait_for_selector("#sheet button.ranked")
    check("free edition found for a lending-only book", page.locator("#sheet button:text-matches('Borrow|Buy|preview|source', 'i')").count() == 0)
    page.click("#sheet button.ranked"); page.wait_for_selector("#sheet button:has-text('Download EPUB')")
    check("edition can be downloaded in the app", True)
    check("provider links are stripped", page.evaluate("plain('A tale ([source](http://x.org/a)). See https://y.org/b')") == "A tale. See" or page.evaluate("!/http|www/.test(plain('A tale ([source](http://x.org/a)). See https://y.org/b'))"))
    page.wait_for_timeout(500)
    check("offline search uses the phone index", page.evaluate("Catalog.local({q:'moby'}).then(r => r.length > 0)"))
    src = "".join(f.read_text() for f in WWW.parent.parent.rglob("*") if f.suffix in (".js", ".java", ".xml", ".html"))
    check("nothing can leave the app", not any(x in src for x in ("ACTION_VIEW", "window.open", "openUrl", "PreviewActivity")))
    got = page.evaluate("""(async () => { await Store.put('cache', { id: 'https://api.github.com/repos/God-uchiha/VORQEN/contents/shelf.json?ref=main', at: Date.now(), data: { books: [{ id: 'vq-se-a_b', sha256: 'se-a_b', ext: 'epub', url: 'https://codeload.github.com/standardebooks/a_b/zip/HEAD', title: 'Sourced', cover: 'https://raw.githubusercontent.com/standardebooks/a_b/HEAD/src/epub/images/cover.svg', rights: 'public-domain' }, { id: 'y', ext: 'epub', url: 'https://codeload.github.com/evil/a_b/zip/HEAD', title: 'Bad' }] } }); const l = await Catalog.shelf(); await Store.del?.('cache', 'https://api.github.com/repos/God-uchiha/VORQEN/contents/shelf.json?ref=main'); return JSON.stringify(l.map(b => [b.title, b.cover])) })()""")
    check("Standard Ebooks links are listed with their covers " + got, got == '[["Sourced","/secover/a_b"]]')
    check("shelf lists only files from our release", page.evaluate("Catalog.shelf().then(b => b.map(x => x.title).join())") == "Owner Book")
    page.evaluate("App.go('home')"); page.wait_for_selector(".spines button")
    check("shelf books sit under their category", page.evaluate("[...document.querySelectorAll('.spines span')].map(s => s.textContent).join() === 'All,Poetry' && document.querySelector('.library h3').textContent === 'All books'"))
    page.click(".spines button[aria-label^='Poetry']"); page.locator(".library").scroll_into_view_if_needed(); page.wait_for_timeout(900); page.screenshot(path="/tmp/library.png")
    check("tapping a spine opens the category", page.is_visible(".library .grid .card"))
    check("shelf books are searchable", page.evaluate("Catalog.search({q:'owner'}).then(r => r.books.some(b => b.source === 'shelf'))"))
    page.evaluate("Catalog.shelf().then(b => App.detail(b[0]))"); page.wait_for_selector(".book3d"); page.wait_for_timeout(600)
    pose = "document.querySelector('.solid').style.transform"
    a = page.evaluate(pose); page.wait_for_timeout(500); still = page.evaluate(pose) == a
    box = page.locator(".book3d").bounding_box(); y = box["y"] + 120
    page.mouse.move(box["x"] + 30, y); page.mouse.down(); page.mouse.move(box["x"] + 150, y, steps=8); page.mouse.up(); page.screenshot(path="/tmp/turn.png")
    check("the book turns only when dragged", still and page.evaluate(pose) != a)
    page.evaluate("Catalog.shelf().then(b => App.detail({ ...b[0], id: 'vq-chips', subjects: ['History', 'Poetry'] }))"); page.wait_for_selector("#sheet .chips.wrap button")
    chips = page.evaluate("(() => { const s = getComputedStyle(document.querySelector('#sheet .chips.wrap')); return [s.position, s.filter, s.transform] })()")
    check("category buttons are not blurred " + str(chips), chips[0] != "absolute" and chips[1:] == ["none", "none"])
    page.evaluate("Catalog.shelf().then(b => App.detail({ ...b[0], id: 'vq-fmt' }))"); page.wait_for_selector("#sheet h1")
    page.evaluate("window.__m = 1; App.detail({ id: 'vq-three', source: 'x', title: 'Three', authors: ['A'], subjects: [] })")
    page.wait_for_timeout(300)
    page.evaluate("""(async () => { const [b] = await Catalog.shelf(); const f = ext => ({ ext, size: 9, url: b.file.url.replace(/epub$/, ext), md5: 'a'.repeat(64) });
      __dl.length = 0; Catalog.shelf = async () => [{ ...b, id: 'vq-3', file: f('pdf'), files: [f('pdf'), f('epub'), f('txt')] }]; App.detail({ ...b, id: 'vq-3' }) })()""")
    page.wait_for_selector(".formats button"); page.click("#sheet button:has-text('Download PDF')"); page.click(".formats button:has-text('Download EPUB')")
    page.wait_for_timeout(400)
    check("each format downloads on its own", page.evaluate("__dl.map(d => d.key + ':' + d.ext).join()") == "vq-3:pdf,vq-3.epub:epub" and page.is_visible(".formats button:has-text('Download TXT')"))
    page.reload(); page.wait_for_timeout(2500)
    got = page.evaluate("""(async () => { await Store.put('cache', { id: 'https://api.github.com/repos/God-uchiha/VORQEN/contents/shelf.json?ref=main', at: Date.now(), data: { books: [{ id: 'vq-gut-2', sha256: 'gut-2', ext: 'epub', url: 'https://www.gutenberg.org/ebooks/2.epub3.images', title: 'Linked', cover: 'https://www.gutenberg.org/cache/epub/2/pg2.cover.medium.jpg', rights: 'public-domain' }, { id: 'x', sha256: 'x', ext: 'epub', url: 'https://evil.example/a.epub', title: 'Bad' }] } }); const l = await Catalog.shelf(); return JSON.stringify([l.map(b => b.title), l[0].file.md5, l[0].files[0].md5, !!l[0].cover]) })()""")
    check("a linked Gutenberg book is listed and needs no checksum " + got, got == '[["Linked"],"","",true]')
    page.evaluate("""(async () => { __dl.length = 0; const b = { id: 'vq-on', source: 'shelf', title: 'Online', authors: [], subjects: [], file: { ext: 'txt', url: 'https://github.com/God-uchiha/VORQEN/releases/download/shelf/x.txt' }, access: 'shelf' };
      await Store.put('books', { ...b, collections: [], ext: 'txt' }); Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true }); await Reader.open('vq-on') })()""")
    check("offline, a book that is not downloaded asks to be downloaded", page.locator("#toast").inner_text().startswith("You are offline") and not page.is_visible("#reader"))
    asked = []
    page.route("**/online/**", lambda r: (asked.append(r.request.url), r.fulfill(body="ok")))
    page.route("**/files/vq-on", lambda r: r.fulfill(body="Once upon a time there was a book."))
    page.evaluate("(async () => { Object.defineProperty(navigator, 'onLine', { get: () => true, configurable: true }); await Reader.open('vq-on') })()")
    page.wait_for_timeout(800)
    check("online, it opens without being added to downloads", len(asked) == 1 and page.is_visible("#reader") and page.evaluate("__dl.length") == 0)
    check("no page errors: " + "; ".join(errors), not errors)
    browser.close()
print("FAILURES:", failed)
