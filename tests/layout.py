"""A book with hostile publisher styling must still fit the screen."""
import io, mimetypes, pathlib, zipfile, sys
from playwright.sync_api import sync_playwright
WWW = pathlib.Path(__file__).resolve().parent.parent / "app/src/main/assets/www"
ORIGIN = "https://appassets.androidplatform.net"
CSS = """body{margin:0;padding:0;width:900px;display:flex;align-items:center} div{width:700px} .note{display:flex;align-items:center}
.dl{display:flex} p{margin-left:-3em;margin-right:-3em;white-space:nowrap} p.ind{text-indent:2em;text-align:center}
h2{float:left;width:45%} table{width:1200px} #head{display:flex} .wide{width:2000px;padding:0 200px}"""
def epub():
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("META-INF/container.xml", '<container><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>')
        z.writestr("b.opf", '<package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>')
        z.writestr("s.css", CSS)
        text = "It is a truth universally acknowledged that a single man in possession of a good fortune must be in want of a wife. " * 3
        z.writestr("a.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="s.css"/></head><body><div id="head" class="note"><h2>The Project eBook of Pride</h2><div class="dl">{text}</div><div class="wide">{text}</div></div><table><tr><td>{text}</td><td>{text}</td></tr></table><p class="ind">{text}</p><p style="width:1500px;position:absolute;left:-200px">{text}</p></body></html>')
    return b.getvalue()
def route(r):
    u = r.request.url
    if not u.startswith(ORIGIN): return r.abort()
    path = u[len(ORIGIN) + 1:].split("?")[0]
    if path.startswith("files/"): return r.fulfill(body=epub())
    f = WWW / path
    r.fulfill(body=f.read_bytes(), content_type=mimetypes.guess_type(path)[0]) if f.is_file() else r.fulfill(status=404)
bad = []
with sync_playwright() as p:
    page = p.chromium.launch().new_page(viewport={"width": 390, "height": 800})
    page.route("**/*", route); page.goto(ORIGIN + "/index.html"); page.wait_for_selector("#tabs button")
    page.evaluate("Store.put('books',{id:'t',title:'T',authors:[],ext:'epub',collections:[]}).then(()=>Reader.open('t'))")
    page.wait_for_selector("#content p"); page.wait_for_timeout(400)
    r = page.evaluate("""() => { const s = document.querySelector('#scroller'), c = document.querySelector('#content');
      const over = [...c.querySelectorAll('*')].filter(e => { const q = e.getBoundingClientRect(); return q.width && (q.left < 0 || q.right > s.clientWidth + 1) }).length;
      return { over, scroll: s.scrollWidth - s.clientWidth, pad: parseFloat(getComputedStyle(c).paddingLeft), indent: getComputedStyle(c.querySelector('p')).textIndent } }""")
    page.screenshot(path="/tmp/layout.png")
    for name, ok in [("nothing sticks out of the screen", r["over"] == 0 and r["scroll"] <= 0), ("reader margins survive", r["pad"] >= 20), ("publisher typography kept", r["indent"] != "0px")]:
        print(("PASS " if ok else "FAIL ") + name, "" if ok else r); bad += [] if ok else [name]
sys.exit(1 if bad else 0)
