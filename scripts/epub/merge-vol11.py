"""Build a merged Shadow Slave vol 11 epub (one-off, 2026-12-13).

The old vol 11 (ch 2721-2882) is the base: every existing chapter file keeps its
name and text, so reading progress and proofreading decisions still line up.
From the fresh 9kafe download (ch 2721-3000) it takes only:
  - ch 2883-3000 (page-162 .. page-279), the chapters the old file lacked;
  - the 17 paragraphs old ch 2759 (page-38) lost before its last line.
The fresh file's ch 2721-2820 are paraphrased (synonym swaps), so they are
not used.

usage: python3 -I scripts/epub/merge-vol11.py OLD.epub NEW.epub OUT.epub
"""
import re, sys, zipfile

old_path, new_path, out_path = sys.argv[1:4]
old, new = zipfile.ZipFile(old_path), zipfile.ZipFile(new_path)
rd = lambda z, n: z.read(n).decode("utf-8")

old_pages = {int(m) for n in old.namelist() for m in re.findall(r"^OEBPS/page-(\d+)\.html$", n)}
new_pages = {int(m) for n in new.namelist() for m in re.findall(r"^OEBPS/page-(\d+)\.html$", n)}
last = max(old_pages)
added = sorted(p for p in new_pages if p > last)
assert old_pages == set(range(last + 1)), "old pages not contiguous"
assert added == list(range(last + 1, max(new_pages) + 1)), "new pages not contiguous"

def block(text, pattern):
    """Every match of `pattern` (one entry per page) keyed by page number."""
    return {int(m.group(1)): m.group(0) for m in re.finditer(pattern, text, re.S)}

# --- toc.ncx: append the new navPoints before Notes, renumber playOrder ---
ncx_new = block(rd(new, "toc.ncx"), r'[ \t]*<navPoint id="page-(\d+)".*?</navPoint>\n')
ncx = rd(old, "toc.ncx")
anchor = re.search(r'[ \t]*<navPoint id="page-%d".*?</navPoint>\n' % last, ncx, re.S)
ncx = ncx[: anchor.end()] + "".join(ncx_new[p] for p in added) + ncx[anchor.end():]
order = iter(range(1, 10_000))
ncx = re.sub(r'playOrder="\d+"', lambda _: f'playOrder="{next(order)}"', ncx)

# --- book.opf: manifest items + spine itemrefs after the old last page ---
opf_new = rd(new, "book.opf")
items = block(opf_new, r'[ \t]*<item id="page-(\d+)" [^>]*/>\n')
refs = block(opf_new, r'[ \t]*<itemref idref="page-(\d+)" [^>]*/>\n')
opf = rd(old, "book.opf")
for table in (items, refs):
    tag = "item id" if table is items else "itemref idref"
    m = re.search(r'[ \t]*<%s="page-%d" [^>]*/>\n' % (tag, last), opf)
    opf = opf[: m.end()] + "".join(table[p] for p in added) + opf[m.end():]

# --- table-of-contents.html: list entries after the old last page ---
toc_new = block(rd(new, "OEBPS/table-of-contents.html"), r'[ \t]*<li class="chaptertype-1">\s*<a href="page-(\d+)\.html">.*?</li>\n\s*\n')
toc = rd(old, "OEBPS/table-of-contents.html")
m = re.search(r'[ \t]*<li class="chaptertype-1">\s*<a href="page-%d\.html">.*?</li>\n\s*\n' % last, toc, re.S)
toc = toc[: m.end()] + "".join(toc_new[p] for p in added) + toc[m.end():]

# --- page-38 (ch 2759): restore the paragraphs before its last line ---
p38_old, p38_new = rd(old, "OEBPS/page-38.html"), rd(new, "OEBPS/page-38.html")
start = "<p>Asterion's grin widened a little.</p>"
end_line = "<p>&#34;I can sense some of your true desires" if "&#34;I can sense" in p38_old else '<p>"I can sense some of your true desires'
i, j = p38_new.index(start), p38_new.index("As the incandescent abyss hiding in her eyes")
missing = p38_new[i : p38_new.index("</p>", j) + 4]
assert missing.count("<p>") == 17, missing.count("<p>")
assert p38_old.count(end_line) == 1 and start not in p38_old
p38 = p38_old.replace(end_line, missing.replace("\n", "") + end_line)

replaced = {"toc.ncx": ncx, "book.opf": opf, "OEBPS/table-of-contents.html": toc, "OEBPS/page-38.html": p38}
with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as out:
    out.writestr(zipfile.ZipInfo("mimetype"), rd(old, "mimetype"), compress_type=zipfile.ZIP_STORED)
    for info in old.infolist():
        if info.filename == "mimetype":
            continue
        out.writestr(info.filename, replaced.get(info.filename, None) or old.read(info.filename))
    for p in added:
        out.writestr(f"OEBPS/page-{p}.html", new.read(f"OEBPS/page-{p}.html"))
print(f"kept pages 0-{last}, added {len(added)} pages ({added[0]}-{added[-1]}), patched page-38 (+17 paragraphs)")
