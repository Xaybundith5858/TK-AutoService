"""Print manuals built by manuals.mjs: Edge (Playwright) -> PDF, two-pass TOC page numbers,
cover merge, bookmarks, metadata, then verify every PDF (pages, images, Lao/Thai text extracts).
Usage: python tools/docs/pdf_build.py tools/docs/.build/manuals/jobs.json
Needs: pip install playwright pymupdf  (uses the Edge already installed on Windows)."""
import json
import re
import sys
from pathlib import Path

import fitz  # pymupdf
from playwright.sync_api import sync_playwright

HEAD = """<div style="width:100%;font-size:7.5pt;color:#667085;padding:0 16mm;display:flex;justify-content:space-between;
font-family:'Phetsarath OT','Leelawadee UI','Segoe UI',sans-serif;"><span>{title}</span><span>{version}</span></div>"""
FOOT = """<div style="width:100%;font-size:8pt;color:#667085;padding:0 16mm;display:flex;justify-content:space-between;
font-family:'Segoe UI',sans-serif;"><span>TK Offroad · TK Auto Service</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>"""


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def body_pdf(page, html_path, job):
    page.goto(Path(html_path).as_uri(), wait_until="load")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(300)
    return page.pdf(format="A4", print_background=True, display_header_footer=True,
                    header_template=HEAD.format(title=esc(job["header"]), version=esc(job["version"])),
                    footer_template=FOOT, margin={"top": "20mm", "bottom": "18mm", "left": "16mm", "right": "16mm"})


def find_pages(pdf_bytes, ids):
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    found = {}
    for i, pg in enumerate(doc):
        text = pg.get_text()
        for m in re.finditer(r"TKMARK_(.+?)_END", text):
            found.setdefault(m.group(1), i + 1)
    missing = [x for x in ids if x not in found]
    if missing:
        raise SystemExit(f"markers not found: {missing}")
    return found, doc.page_count


def build(job, page):
    html = Path(job["body"]).read_text(encoding="utf-8")
    pass1 = body_pdf(page, job["body"], job)
    pages, _ = find_pages(pass1, job["ids"])
    # Pass 2: fill TOC numbers ("000" placeholder has the same width, so layout does not move); check they still match.
    filled = re.sub(r'data-p="(.+?)">000<', lambda m: f'data-p="{m.group(1)}">{pages[m.group(1)]}<', html)
    p2 = Path(job["body"]).with_suffix(".final.html")
    p2.write_text(filled, encoding="utf-8")
    pages2, _ = find_pages(body_pdf(page, p2, job), job["ids"])
    if pages2 != pages:
        raise SystemExit(f"TOC page numbers moved in pass 2: {[(k, pages[k], pages2[k]) for k in pages if pages[k] != pages2.get(k)]}")
    # Pass 3: drop the invisible markers (absolute-positioned, so no layout change).
    p2.write_text(re.sub(r'<span class="mk">TKMARK_.+?_END</span>', "", filled), encoding="utf-8")
    pass2 = body_pdf(page, p2, job)
    page.goto(Path(job["cover"]).as_uri(), wait_until="load")
    page.evaluate("document.fonts.ready")
    cover = page.pdf(format="A4", print_background=True, margin={"top": "0", "bottom": "0", "left": "0", "right": "0"})

    out = fitz.open()
    out.insert_pdf(fitz.open(stream=cover, filetype="pdf"), from_page=0, to_page=0)
    out.insert_pdf(fitz.open(stream=pass2, filetype="pdf"))
    out.set_toc([[lvl, title, pages2[i] + 1] for lvl, title, i in job["outline"]])  # +1: cover page
    out.set_metadata({"title": job["title"], "author": "TK Auto Service", "subject": job["version"],
                      "creator": "tools/docs/manuals.mjs", "producer": "Edge + PyMuPDF"})
    Path(job["out"]).parent.mkdir(parents=True, exist_ok=True)
    out.save(job["out"], garbage=4, deflate=True)
    return out.page_count


LAO = re.compile("[຀-໿]")
THAI = re.compile("[฀-๿]")


def verify(job):
    doc = fitz.open(job["out"])
    text = "".join(p.get_text() for p in doc)
    imgs = sum(len(p.get_images()) for p in doc)
    fonts = sorted({f[3] for p in doc for f in p.get_fonts()})
    script = LAO if job["lc"] == "lo" else THAI if job["lc"] == "th" else None
    problems = []
    if "�" in text:
        problems.append("replacement chars")
    if script and len(script.findall(text)) < 200:
        problems.append(f"too little {job['lc']} text")
    if "TKMARK" in text:
        problems.append("leftover markers")
    if job["lc"] == "lo" and not any("Phetsarath" in f for f in fonts):
        problems.append("Phetsarath not embedded")
    return doc.page_count, imgs, fonts, problems


def main():
    jobs = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    report = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge")
        page = browser.new_page()
        for job in jobs:
            build(job, page)
            n, imgs, fonts, problems = verify(job)
            report.append({"file": job["out"], "pages": n, "images": imgs, "fonts": fonts, "problems": problems})
            print(f"{'OK ' if not problems else 'BAD'} {Path(job['out']).parent.name}/{Path(job['out']).name}: {n} pages, {imgs} images {problems or ''}")
        browser.close()
    Path(sys.argv[1]).with_name("verify.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    if any(r["problems"] for r in report):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
