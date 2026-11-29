// -------------------------------------------------------------------------
// The sample PDF the Settings screen previews the PDF settings on: a couple
// of book pages, typeset here (Times, justified, a running head and page
// numbers, wide white margins) and written out as a real PDF, so the preview
// is drawn by the reader's own renderer (src/pdf.js) exactly as a book would
// be. Built in code rather than shipped as a file: nothing to fetch or
// precache, so it works offline from the first launch. Pure — unit-tested in
// test/pdf-view.test.js.
// -------------------------------------------------------------------------

// Times-Roman's advance widths (1/1000 em) for ASCII 32–126, from its AFM —
// the metrics PDF.js lays the non-embedded standard face out with.
// prettier-ignore
const TIMES = [
  250, 333, 408, 500, 500, 833, 778, 333, 333, 333, 500, 564, 250, 333, 250, 278,
  500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
  921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
  556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
  333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
  500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
];
const ascii = (s) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[—–]/g, "-")
    .replace(/[^\x20-\x7e]/g, "");
export const textWidth = (s, size) =>
  ([...ascii(s)].reduce((w, ch) => w + (TIMES[ch.charCodeAt(0) - 32] ?? 500), 0) * size) / 1000;
const pdfString = (s) => `(${ascii(s).replace(/[\\()]/g, (c) => "\\" + c)})`;

// A 6 × 9 in book page, in points, with a generous printed margin all round.
const PAGE = { w: 432, h: 648 };
const MARGIN = { side: 72, top: 84, bottom: 84 };
const BODY = { size: 10.5, leading: 14.6, indent: 16 };

// Greedy line breaking; each line knows whether it ends its paragraph (left
// ragged) or is set justified.
export function breakLines(paragraphs, width, size) {
  const lines = [];
  paragraphs.forEach((p, pi) => {
    const words = ascii(p).split(/\s+/).filter(Boolean);
    const indent = pi === 0 ? 0 : BODY.indent;
    let line = [];
    let lead = indent;
    for (const word of words) {
      const next = [...line, word].join(" ");
      if (line.length && lead + textWidth(next, size) > width) {
        lines.push({ text: line.join(" "), indent: lead, last: false });
        line = [word];
        lead = 0;
      } else line.push(word);
    }
    if (line.length) lines.push({ text: line.join(" "), indent: lead, last: true });
  });
  return lines;
}

/**
 * The sample as PDF bytes: `chapter` (a heading opening the first page) and
 * `paragraphs`, run on over as many pages as they take; `head` is the running
 * head on the pages after the first.
 */
export function makeSamplePdf({ title = "Sample", head = "", chapter = "", paragraphs = [] } = {}) {
  const textW = PAGE.w - 2 * MARGIN.side;
  const lines = breakLines(paragraphs, textW, BODY.size);
  const pages = [];
  let y = 0;
  let ops = null;
  const centred = (s, size, yy, font = "/F1") =>
    `BT ${font} ${size} Tf ${((PAGE.w - textWidth(s, size)) / 2).toFixed(2)} ${yy} Td ${pdfString(s)} Tj ET`;
  const newPage = () => {
    const n = pages.length + 1;
    ops = [centred(String(n), 9, 48)];
    if (n > 1 && head) ops.push(centred(head, 8, PAGE.h - 54));
    pages.push(ops);
    y = PAGE.h - MARGIN.top - BODY.size;
    if (n === 1 && chapter) {
      y -= 40;
      ops.push(centred(chapter, 17, y));
      y -= 46;
    }
  };
  newPage();
  for (const l of lines) {
    if (y < MARGIN.bottom) newPage();
    const spaces = (l.text.match(/ /g) || []).length;
    const slack = textW - l.indent - textWidth(l.text, BODY.size);
    const tw = !l.last && spaces ? slack / spaces : 0;
    ops.push(
      `BT /F1 ${BODY.size} Tf ${tw.toFixed(3)} Tw ${MARGIN.side + l.indent} ${y.toFixed(2)} Td ${pdfString(l.text)} Tj ET`
    );
    y -= BODY.leading;
  }

  // Objects: catalog, pages, font, then a content stream and a page each.
  const objs = [];
  const add = (s) => objs.push(s) && objs.length;
  const catalog = add(null);
  const pagesObj = add(null);
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>");
  const kids = pages.map((o) => {
    const stream = o.join("\n");
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    return add(
      `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`
    );
  });
  objs[pagesObj - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  const info = add(`<< /Title ${pdfString(title)} >>`);

  let out = "%PDF-1.4\n";
  const offsets = objs.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out); // all ASCII: one byte a character
}
