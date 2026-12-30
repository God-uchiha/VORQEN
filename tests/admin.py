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
let token = false, shelf = null, assets = []; window.__log = [];
const send = (id, s, d) => setTimeout(() => onApi(id, s, d === undefined ? '' : JSON.stringify(d)), 5);
window.Admin = {
  signedIn: () => token, signIn: () => { token = true; return 'ok' }, signOut: () => { token = false }, discard() {}, pickImage() { setTimeout(() => onImage('data:image/jpeg;base64,AA=='), 5) },
  pick() { setTimeout(() => onPicked([{ id: '%s', name: 'night.epub', ext: 'epub', size: 900 }]), 5) },
  api(id, method, path, body) {
    __log.push(method + ' ' + path); const b = body && JSON.parse(body);
    if (path === '') return send(id, 200, { permissions: { push: true } });
    if (path.startsWith('/contents/shelf.json')) {
      if (method === 'GET') return shelf ? send(id, 200, { sha: 's', content: shelf }) : send(id, 404, { message: 'Not Found' });
      shelf = b.content; window.__shelf = JSON.parse(atob(shelf)); return send(id, 200, {});
    }
    if (path === '/releases/tags/shelf') return send(id, 200, { id: 7 });
    if (path.includes('/assets?')) return send(id, 200, assets);
    if (method === 'DELETE') { assets = []; return send(id, 204); }
    send(id, 500);
  },
  upload(id, file, rel, name) { onProgress(id, 100); assets = [{ id: 1, name, size: 900, state: 'uploaded' }]; send(id, 201, assets[0]) }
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
    if not u.startswith(ORIGIN): return r.abort()
    path = u[len(ORIGIN) + 1:]
    if path.startswith("files/"): return r.fulfill(body=epub())
    f = ROOT / ("admin/src/main/assets" if path.startswith("admin/") else "app/src/main/assets") / path
    r.fulfill(body=f.read_bytes(), content_type=mimetypes.guess_type(path)[0]) if f.is_file() else r.fulfill(status=404)
failed = []
def check(n, ok):
    print(("PASS " if ok else "FAIL ") + n); failed.extend([] if ok else [n])
with sync_playwright() as p:
    page = p.chromium.launch().new_page(viewport={"width": 390, "height": 800}); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*", route); page.add_init_script(BRIDGE); page.goto(ORIGIN + "/admin/index.html")
    page.fill("input[type=password]", "k"); page.click("button:has-text('Sign in')"); page.wait_for_selector("text=+ Add books")
    page.click("text=+ Add books"); page.wait_for_selector(".card input")
    check("details are filled from the book", page.evaluate("[...document.querySelectorAll('.card input')].slice(0,5).map(i => i.value)") == ["Night Poems", "Mara Vale", "Poetry", "en", "2020"])
    page.click(".card button:has-text('Publish')"); page.wait_for_selector("text=Choose why you may share this book")
    check("publishing without a right to share is refused", page.evaluate("!window.__shelf"))
    page.select_option(".card select", "own")
    page.click("text=+ Photo of the back cover"); page.wait_for_selector("text=back cover photo added")
    page.screenshot(path="/tmp/admin.png")
    page.click(".card button:has-text('Publish')"); page.wait_for_selector("text=Nothing waiting")
    check("book is published to the shelf", page.evaluate("__shelf.books[0].title") == "Night Poems")
    check("the back photo is published", page.evaluate("__shelf.books[0].back.startsWith('data:image/') && !__shelf.books[0].spine"))
    page.click("button:has-text('Published')"); page.click("text=Unpublish"); page.click("text=Tap again to remove"); page.wait_for_selector("text=No books yet")
    check("unpublish removes the listing and the file", page.evaluate("__shelf.books.length === 0 && __log.includes('DELETE /releases/assets/1')"))
    page.evaluate("onPicked([{ id: '%s', name: 'The_Quiet-Art Jon Reed (site).pdf', ext: 'pdf', size: 900 }])" % ("c" * 64)); page.wait_for_selector("text=Details filled")
    got = page.evaluate("[...document.querySelectorAll('.card input, .card textarea, .card select')].map(i => i.value)")
    check("a PDF is filled from the catalog " + str(got), got[:7] == ["The Quiet Art", "Jon Reed", "Self development", "en", "1998", "9780000000019", "North Press"] and "About quiet." in got and "http" not in " ".join(got))
    check("rights are never guessed", page.evaluate("document.querySelector('.card select').value") == "")
    pd = page.evaluate("Autofill.rights({ rights: 'Public domain in the USA.', sources: ['http://www.gutenberg.org/1342'] })")
    check("Gutenberg files state their rights", pd.get("rights") == "public-domain" and "#1342" in pd.get("note", ""))
    names = page.evaluate("['TheArt_of-War (site) free.pdf', 'pg132-images-3.epub'].map(Autofill.fromName)")
    check("file names are cleaned " + str(names), names[0] == "The Art of War")
    page.evaluate("onPicked([{ id: '%s', name: 'qa-scan.pdf', ext: 'pdf', size: 900 }])" % ("d" * 64)); page.wait_for_selector("text=Which book is it?")
    page.click("button:has-text('The Quiet Art · Jon Reed')"); page.wait_for_timeout(1000)
    check("tapping a suggestion fills the boxes", page.evaluate("[...document.querySelectorAll('.card')].pop().querySelector('input').value") == "The Quiet Art" and not page.is_visible("text=Which book is it?"))
    check("no page errors " + "; ".join(errors), not errors)
sys.exit(1 if failed else 0)
