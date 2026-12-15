// Step 3a — cut the books into reading chunks for the Claude proofreading pass:
// proofread/chunks/<slug>-NN.txt, ~WORDS words each, whole chapters only.
// The automatic fixes are pre-applied so the agents don't re-report them, but
// paragraph numbers stay those of the original file ([n]).
// --book=<slug> cuts one book; --chapters=2759,2883-3000 cuts only those chapters
// (for a book that grew), numbering the new chunks after the ones already there.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { WORK } from './lib.mjs'
import { loadFindings } from './apply.mjs'

const WORDS = +(process.argv.find((a) => a.startsWith('--words='))?.slice(8) ?? 28000)
const only = process.argv.find((a) => a.startsWith('--book='))?.slice(7)
const wanted = process.argv
  .find((a) => a.startsWith('--chapters='))
  ?.slice(11)
  .split(',')
  .map((r) => r.split('-').map(Number))
const inWanted = (title) => {
  const n = +title.match(/^Chapter\W*(\d+)/i)?.[1]
  return wanted.some(([a, b = a]) => n >= a && n <= b)
}
const existing = await readdir(path.join(WORK, 'chunks')).catch(() => [])

const auto = (await loadFindings()).filter((f) => f.source === 'auto')
const dir = path.join(WORK, 'books')
await mkdir(path.join(WORK, 'chunks'), { recursive: true })
const manifest = []
for (const file of (await readdir(dir)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
  const book = JSON.parse(await readFile(path.join(dir, file), 'utf8'))
  if (only && book.slug !== only) continue
  const hints = JSON.parse(await readFile(path.join(WORK, 'hints', file), 'utf8').catch(() => '[]'))
  const mine = auto.filter((f) => f.book === book.slug)
  let part = []
  let words = 0
  let n = wanted
    ? Math.max(0, ...existing.map((f) => f.match(new RegExp(`^${book.slug}-(\\d+)\\.txt$`))?.[1] ?? 0).map(Number))
    : 0
  const flush = async () => {
    if (!part.length) return
    const name = `${book.slug}-${String(++n).padStart(2, '0')}`
    await writeFile(path.join(WORK, 'chunks', `${name}.txt`), part.join('\n'))
    manifest.push({ chunk: name, book: book.slug, words })
    part = []
    words = 0
  }
  for (const c of book.chapters) {
    if (!c.isChapter || (wanted && !inWanted(c.title))) continue
    const fixes = mine.filter((f) => f.href === c.href)
    const title = fixes.find((f) => f.op === 'title')?.replacement ?? c.title
    const lines = [`\n### ${c.href} | ${title}`]
    c.paras.forEach((p, i) => {
      const del = fixes.find((f) => f.op === 'delete-paras' && i >= f.para && i <= f.paraEnd)
      if (del) return lines.push(`[${i}] ⟨already removed: ${del.note}⟩`)
      const join = fixes.find((f) => f.alsoDelete === i)
      if (join) return lines.push(`[${i}] ⟨already joined into ¶${join.para}⟩`)
      let t = p
      for (const f of fixes.filter((f) => f.para === i && f.op === 'replace')) t = t.replace(f.original, f.replacement)
      lines.push(`[${i}] ${t.replace(/\s*\n\s*/g, ' ')}`)
      words += t.split(/\s+/).length
    })
    for (const h of hints.filter((h) => h.href === c.href))
      lines.push(`(hint: ¶${h.paras[0]} and ¶${h.paras[1]} share the words "${h.text}" — check whether that is a doubled/misplaced passage or deliberate)`)
    part.push(lines.join('\n'))
    if (words >= WORDS) await flush()
  }
  await flush()
}
// Keep the manifest entries of chunks this run didn't cut.
const before = JSON.parse(await readFile(path.join(WORK, 'chunks', 'manifest.json'), 'utf8').catch(() => '[]'))
const cut = new Set(manifest.map((m) => m.chunk))
const all = [...before.filter((m) => !cut.has(m.chunk)), ...manifest]
await writeFile(path.join(WORK, 'chunks', 'manifest.json'), JSON.stringify(all, null, 1))
console.log(`${manifest.length} chunks`, Object.entries(Object.groupBy(manifest, (m) => m.book)).map(([b, v]) => `${b.slice(13)}:${v.length}`).join(' '))
