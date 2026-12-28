"""Browser tests of the in-app interface. Catalog APIs and the Android bridge are mocked."""
import io, json, pathlib, zipfile, mimetypes
from playwright.sync_api import sync_playwright

WWW = pathlib.Path(__file__).resolve().parent.parent / "app/src/main/assets/www"
SHOTS = pathlib.Path("/tmp/shots"); SHOTS.mkdir(exist_ok=True)
ORIGIN = "https://appassets.androidplatform.net"

def epub():
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/b.opf"/></rootfiles></container>')
        z.writestr("OPS/b.opf", '<package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="c"/></spine></package>')
        z.writestr("OPS/nav.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="a.xhtml">The Harbour</a></li><li><a href="c.xhtml">The Lighthouse</a></li></ol></nav></body></html>')
        for name, title, word in (("a", "The Harbour", "tide"), ("c", "The Lighthouse", "lantern")):
            body = "".join(f"<p>Paragraph {i}. The {word} moved slowly across the water while the town slept and the gulls waited for morning.</p>" for i in range(60))
            z.writestr(f"OPS/{name}.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>{title}</h1><script>window.pwned=1</script><img src="x.png" onerror="window.pwned=2"/>{body}</body></html>')
    return b.getvalue()

def gut(i, title, author, copyright=False):
    return {"id": i, "title": title, "authors": [{"name": author}], "copyright": copyright, "languages": ["en"], "subjects": ["Adventure stories"],
            "formats": {"application/epub+zip": f"https://www.gutenberg.org/ebooks/{i}.epub"}, "download_count": 5}
BOOKS = [gut(1342, "Pride and Prejudice", "Austen, Jane"), gut(84, "Frankenstein", "Shelley, Mary"), gut(2701, "Moby Dick", "Melville, Herman"), gut(5200, "Metamorphosis", "Kafka, Franz", True)]

BRIDGE = """
window.__dl = JSON.parse(localStorage.dl || '[]');
const save = () => localStorage.dl = JSON.stringify(__dl);
window.Android = {
  download(key,url,title,ext){ if(__dl.some(d=>d.key===key)) return 'duplicate'; __dl.push({key,title,ext,status:'done',bytes:4096,total:4096,reason:''}); save(); return 'ok'; },
  downloads(){ return JSON.stringify(__dl) }, remove(k){ __dl=__dl.filter(d=>d.key!==k); save() },
  storage(){ return '{"used":4096,"free":5000000000}' }, speak(t){ window.__said=t }, stopSpeak(){}, copy(){}, openUrl(){}, immersive(){}, setDark(){}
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
    page.screenshot(path=SHOTS / "home.png")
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
    page.click(".grid >> text=Metamorphosis"); page.wait_for_selector("text=no download is offered")
    check("copyrighted book has no download button", page.locator("#sheet button:has-text('Download')").count() == 0)
    page.click("#sheet .close")
    page.click(".grid >> text=Frankenstein"); page.click("#sheet button:has-text('Download EPUB')")
    page.wait_for_selector("#sheet >> text=Read now"); page.screenshot(path=SHOTS / "detail.png")
    check("duplicate download refused", page.evaluate("Android.download('gut-84','u','t','epub')") == "duplicate")

    check("no stray null or object text on book page", not page.evaluate(JUNK))
    page.click("#sheet >> text=Read now"); page.wait_for_selector("#content >> text=Paragraph 0.")
    check("EPUB renders", page.is_visible("#content h1:has-text('The Harbour')"))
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
    page.on("dialog", lambda d: d.accept()); page.click("button:has-text('Remove')"); page.wait_for_selector("text=Nothing downloaded yet")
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
    check("no page errors: " + "; ".join(errors), not errors)
    browser.close()
print("FAILURES:", failed)
