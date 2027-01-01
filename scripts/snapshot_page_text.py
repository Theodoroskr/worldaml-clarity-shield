"""
Captures the visible main text of every public page (except blog posts, which
are rendered from src/data/blogPosts.ts at build time) into
src/data/prerenderedPageText.json. plugins/seo-prerender.ts puts that text in
each page's initial HTML so search engines can read it without running code.

Re-run after changing page copy (dev server must be running on :8080):
  bun -e '...print sitemap paths...' > /tmp/paths.txt
  python3 scripts/snapshot_page_text.py /tmp/paths.txt [route ...]
Passing routes after the paths file refreshes only those routes.
"""
import asyncio, json, sys
from pathlib import Path
from playwright.async_api import async_playwright, expect

BASE = "http://localhost:8080"
OUT = Path(__file__).resolve().parent.parent / "src/data/prerenderedPageText.json"
MAX_CHARS = 60000

EXTRACT = r"""
() => {
  const ALLOWED = new Set(["H1","H2","H3","H4","P","UL","OL","LI","A","TABLE","THEAD","TBODY","TR","TH","TD","STRONG","EM","B","BLOCKQUOTE","DL","DT","DD"]);
  const SKIP = new Set(["SCRIPT","STYLE","SVG","IMG","PICTURE","VIDEO","CANVAS","BUTTON","FORM","INPUT","SELECT","TEXTAREA","LABEL","IFRAME","NOSCRIPT","HEADER","FOOTER","NAV","DIALOG","ASIDE"]);
  const esc = (s) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  const isHidden = (el) => {
    if (el.getAttribute("aria-hidden") === "true" || el.hidden) return true;
    const cs = getComputedStyle(el);
    return cs.display === "none" || cs.visibility === "hidden";
  };
  function conv(node) {
    if (node.nodeType === 3) return esc(node.textContent.replace(/\s+/g, " "));
    if (node.nodeType !== 1) return "";
    const el = node;
    // SVG elements keep lowercase tag names (e.g. <style> inside an inline <svg>).
    if (SKIP.has(el.tagName.toUpperCase()) || el instanceof SVGElement || isHidden(el)) return "";
    if (el.getAttribute("role") === "dialog" || el.getAttribute("role") === "navigation") return "";
    // An accordion panel left open by the expand step: its saved copy is used instead.
    if (el.getAttribute("role") === "region" && !el.hasAttribute("data-snap-clone") &&
        el.parentElement && el.parentElement.querySelector(":scope > [data-snap-clone]")) return "";
    const inner = Array.from(el.childNodes).map(conv).join("").replace(/\s+/g, " ");
    if (!inner.trim()) return "";
    if (ALLOWED.has(el.tagName)) {
      const t = el.tagName === "B" ? "strong" : el.tagName.toLowerCase();
      if (t === "a") {
        const href = el.getAttribute("href") || "";
        if (href.startsWith("/") && !href.startsWith("//")) return `<a href="${esc(href).replace(/"/g,"&quot;")}">${inner.trim()}</a>`;
        if (/^https:\/\//.test(href)) return `<a href="${esc(href).replace(/"/g,"&quot;")}" rel="noopener">${inner.trim()}</a>`;
        return inner;
      }
      return `<${t}>${inner.trim()}</${t}>`;
    }
    const cs = getComputedStyle(el);
    const block = !cs.display.startsWith("inline");
    if (!block) return inner;
    const hasDirectText = Array.from(el.childNodes).some((c) => c.nodeType === 3 && c.textContent.trim());
    const hasBlockChild = /<(h[1-4]|p|ul|ol|table|blockquote|div|dl)[ >]/.test(inner);
    if (hasDirectText || !hasBlockChild) return hasBlockChild ? `<div>${inner.trim()}</div>` : `<p>${inner.trim()}</p>`;
    return inner;
  }
  const mains = Array.from(document.querySelectorAll("main"));
  const root = mains.length ? mains[mains.length - 1] : document.getElementById("root");
  let html = conv(root).trim();
  // Unwrap <p> that only wrap another block, and collapse empty tags.
  html = html.replace(/<p>(<(?:h[1-4]|ul|ol|table|blockquote|div|dl)[ >][\s\S]*?)<\/p>/g, "$1");
  return { html, h1: (document.querySelector("main h1, h1")?.textContent || "").trim(), url: location.pathname };
}
"""

async def grab(context, route, results, sem):
    async with sem:
        page = await context.new_page()
        try:
            await page.goto(BASE + route, wait_until="domcontentloaded", timeout=45000)
            await expect(page.get_by_role("heading", level=1).filter(visible=True)).to_be_visible()
            if route.rstrip("/") == "/academy":
                await expect(page.get_by_role("heading", name="Training paths for your role", exact=True)).to_be_visible()
            # Accordion answers (FAQs) only exist while open: open each one and
            # keep a copy so closed answers still make it into the snapshot.
            triggers = await page.query_selector_all('main h3[data-orientation] > button[aria-expanded="false"]')
            for t in triggers:
                try:
                    await t.click(timeout=2000)
                    region_id = await t.get_attribute("aria-controls")
                    if region_id:
                        await expect(page.locator(f'[id="{region_id}"]')).to_be_visible()
                    await page.evaluate("""(btn) => {
                      const id = btn.getAttribute('aria-controls');
                      const region = id && document.getElementById(id);
                      if (!region) return;
                      const clone = region.cloneNode(true);
                      clone.setAttribute('data-snap-clone', '');
                      clone.removeAttribute('id');
                      region.parentElement.appendChild(clone);
                    }""", t)
                except Exception:
                    pass
            data = await page.evaluate(EXTRACT)
            if data["url"].rstrip("/") != route.rstrip("/") and route != "/":
                print(f"REDIRECTED {route} -> {data['url']}")
            html = data["html"][:MAX_CHARS]
            results[route] = html
            print(f"{route}: {len(html)} chars, h1={data['h1'][:60]!r}")
        except Exception as e:
            print(f"FAIL {route}: {e}")
        finally:
            await page.close()

async def main():
    paths = [l.strip() for l in open(sys.argv[1]) if l.strip() and not l.startswith("/blog/")]
    only = sys.argv[2:]
    if only:
        paths = [p for p in paths if p in only]
    existing = json.loads(OUT.read_text()) if OUT.exists() else {}
    results = {}
    sem = asyncio.Semaphore(4)
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1280, "height": 1800})
        await context.add_cookies([{"name": "cookie_consent", "value": "declined", "url": BASE}])
        await asyncio.gather(*(grab(context, r, results, sem) for r in paths))
        await browser.close()
    merged = {**existing, **results}
    OUT.write_text(json.dumps(dict(sorted(merged.items())), indent=0, ensure_ascii=False) + "\n")
    print(f"wrote {len(results)} routes ({len(merged)} total) to {OUT}")

asyncio.run(main())
