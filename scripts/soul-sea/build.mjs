// Step 2 — resolve timeline.json against the book text → soul-sea/resolved.json.
//
// Guarantees the "only the book's words" rule: every string the inventory shows
// (a name, a label, a stat value) must be found verbatim in the paragraph its
// event points at, and rune sheets are whole paragraphs of the book. Anything
// that doesn't check out is reported and fails the build.
//
// Also replays the timeline against every rune list Sunny reads in the book
// (Memories / Echoes / Shadows / Attributes) and reports where they disagree —
// those lists are the checkpoints that catch a missed gain or loss.
//
// The timeline is timeline.json (chapters 1–204, plus the shared settings) and the
// parts in parts/*.json, each { range: [from, to], seed, entries, events, … }.
// `--part parts/X.json` checks one part on its own: its events only, replayed from
// its `seed` (what Sunny holds when the part starts), its own checkpoints, and no
// output written. Without it, everything is merged and each seed is compared with
// what the earlier parts actually lead to.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { APP_DATA, TIMELINE, WORK, fieldsOf, isMessage, listOf, textKey } from './lib.mjs'
import { textSig } from '../../src/lib/proof-key.js'
import { readSheet, descText } from '../../src/lib/rune-sheet.js'

const tl = JSON.parse(await readFile(TIMELINE, 'utf8'))
// Sunny's Shadow Fragments: read from the runes (below), and from the story where it gives a number.
tl.entries.fragments ??= { kind: 'stat', label: 'Shadow Fragments' }
const text = JSON.parse(await readFile(path.join(WORK, 'text.json'), 'utf8'))
const runes = JSON.parse(await readFile(path.join(WORK, 'runes.json'), 'utf8'))

const PARTS = path.join(import.meta.dirname, 'parts')
const only = process.argv.includes('--part') ? path.resolve(process.argv[process.argv.indexOf('--part') + 1]) : null
const parts = []
for (const f of (await readdir(PARTS).catch(() => [])).filter((f) => f.endsWith('.json')).sort()) {
  const file = path.join(PARTS, f)
  try {
    parts.push({ file, ...JSON.parse(await readFile(file, 'utf8')) })
  } catch (err) {
    if (file === only) throw err
    console.warn(`(skipping ${f}: ${err.message})`)
  }
}
const part = only && parts.find((p) => p.file === only)
if (only && !part) throw new Error(`no part ${only}`)
for (const p of parts) {
  for (const [id, e] of Object.entries(p.entries ?? {})) {
    if (tl.entries[id] && tl.entries[id].kind !== e.kind) console.warn(`entry "${id}" is a ${tl.entries[id].kind} and a ${e.kind}`)
    tl.entries[id] ??= e
  }
  for (const s of p.seed ?? []) tl.entries[s.id] ??= { kind: s.kind }
  tl.notSunny = [...(tl.notSunny ?? []), ...(p.notSunny ?? [])]
  tl.checkpointNotes = { ...tl.checkpointNotes, ...p.checkpointNotes }
}
const RANGE = part ? part.range : [1, Math.max(tl.reviewedThrough, ...parts.map((p) => p.range[1]))]
tl.reviewedThrough = RANGE[1]
tl.events = part ? part.events : [...tl.events, ...parts.flatMap((p) => p.events)]

const errors = []
const pos = (at) => at.split(':').map(Number)
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1]
const para = ([c, p]) => text[c]?.[p]
const norm = (s) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ')
const has = (hay, needle) => norm(hay).includes(norm(needle))

// A paragraph that belongs on a rune sheet (as opposed to Sunny's commentary between
// runes): a known field, a Spell message, or any "Label: value" line ("Death Charge:
// [0/1000].", "[Unbending] Enchantment Description: …").
// A bare "Label:" (its text in the paragraphs below) only for a description.
// "Attribute Description:" (or "Attribute Description...") with the text below it.
const OPEN_DESC = /^\s*(\[[^\]]+\]\s*)?[A-Z][\w' ]{0,40}Description(:|\.\.\.|…)\s*$/
const isRuneLine = (t) =>
  !!fieldsOf(t) ||
  isMessage(t) ||
  /^\s*(…\s*|\.\.\.\s*)?(\[[^\]]+\]\s*)?[A-Z][\w' ]{0,40}:\s*[[\-—"“«0-9?]/.test(t) ||
  OPEN_DESC.test(t) ||
  /Description:\s*\[/.test(t) // a garbled sheet ("[Fragment of the Shadow Realm].??: ????: ??Description: […]")
// Brackets a line leaves open: a description that carries on over the next paragraphs.
const openBrackets = (t) => (t.match(/\[/g) || []).length - (t.match(/\]/g) || []).length
const cutShort = (t) => /(…|\.\.\.)\]?\.?\s*$/.test(t)
const bare = (t) => /^\s*\[[^:]*\]\.?\s*$/.test(t)
// A line that only names what the next description is about: "Attribute: Soul Companion.",
// "Enchantment: [Simple Trick].", "[Soul Arrow]."
const NAME_LINE = /^\s*(?:(?:Memory |Aspect |Shadow )?(?:Enchantment|Attribute|Ability)\s*:\s*\[?([^\]:]{1,60}?)\]?|\[([^\]:]{1,60})\])\.?\s*$/
// …but a bracketed sentence is a description: "[Shadows recognize you as their ruler.]"
const SENTENCE = /^\s*\[[^\]]*\S\s+\S+\s+[^\]]*[.!?]\]\.?\s*$/
const nameLine = (t) => (NAME_LINE.test(t) && !SENTENCE.test(t) ? t.match(NAME_LINE) : null)
/** What a description line describes, from the line itself or the name line before it in the book. */
function subjectOf(chap, p) {
  const t = chap[p]
  let m = t.match(/^\s*(?:…|\.\.\.)?\s*\[([^\]]+)\]\s+[\w ]*?Descriptions?\s*:/)
  if (m) return m[1].trim()
  m = t.match(/^\s*((?:[A-Z][\w']*\s){1,4})(?:Attribute|Enchantment|Ability)s? Descriptions?\s*:/)
  if (m && !/^(Memory|Echo|Shadow|Aspect|Flaw|Aspect Ability)$/.test(m[1].trim())) return m[1].trim()
  m = t.match(/(?:Enchantment|Attribute|Ability)\s*:\s*\[([^\]]+)\]\.?\s*(?:Attribute|Enchantment|Ability) Descriptions?\s*:/)
  if (m) return m[1].trim()
  if (!/^\s*(?:…\s*)?(?:Attribute|Enchantments?|Ability) Descriptions?\s*:/.test(t)) return null
  for (let q = p - 1; q >= Math.max(0, p - 8); q--) {
    const u = chap[q].trim()
    if (/Descriptions?\s*:/.test(u)) return null
    const n = nameLine(u)
    // ("[You have acquired a new Attribute.]" is a Spell message, not a name.)
    if (n && !/^(You|Your)\b|[.!?]$/.test((n[1] ?? n[2]).trim())) return (n[1] ?? n[2]).trim()
    const one = u.match(/^(?:Memory |Shadow |Echo )?(?:Enchantments|Attributes|Abilities)\s*:\s*\[([^\]]+)\]\.?\s*$/)
    if (one) return one[1].trim()
    // Narration naming exactly one thing: "The [Soul Beast] wasn't there before..."
    const named = [...u.matchAll(/\[([^\]:]{1,60})\]/g)]
    if (named.length === 1 && !/:/.test(u) && !/^(You|Your)\b|[.!?]$/.test(named[0][1].trim())) return named[0][1].trim()
  }
  return null
}

const ref = ([c, p]) => ({ ch: c, p, fp: textKey(text[c][p]) })

// ---- resolve + validate events -------------------------------------------------
const events = []
for (const e of tl.events) {
  const at = pos(e.at)
  const t = para(at)
  const id = e.gain ?? e.lose ?? e.runes ?? e.history ?? e.told ?? e.spell ?? e.become ?? e.name ?? e.set ?? e.source ?? e.fact
  if (e.fact && !['Rank', 'Class', 'Tier', 'Type', 'Shadow Dance Mastery Level'].includes(e.label) && !/^\w+ Relic$/.test(e.label)) errors.push(`${e.at}: a fact is a Rank, Class, Tier, Type, Mastery Level or Relic`)
  if (t == null) { errors.push(`${e.at}: no such paragraph`); continue }
  if (!tl.entries[id]) errors.push(`${e.at}: unknown entry "${id}"`)
  if (e.to && !tl.entries[e.to] && !/^\d+:\d+$/.test(e.to)) errors.push(`${e.at}: unknown entry "${e.to}"`)
  // A True Name or Master lost in prose ("—" is what the runes print later): `words` say so instead.
  if (e.words && !(e.set && e.value === '—')) errors.push(`${e.at}: "words" go with a stat set to "—"`)
  for (const k of (e.words ? ['words'] : e.fact ? ['value'] : ['label', 'value']).concat(e.gain || e.become ? ['name'] : []))
    if (typeof e[k] === 'string' && !has(t, e[k])) errors.push(`${e.at}: "${e[k]}" is not in the paragraph`)
  const out = { ...e, at, ref: ref(at) }
  if (e.runes || e.history || e.told || e.spell) {
    const end = e.to ? pos(e.to) : at
    if (end[0] !== at[0] || end[1] < at[1]) errors.push(`${e.at}: bad range to ${e.to}`)
    const ps = []
    const chap = text[at[0]]
    // A description left open ("[Weaver was known…" or "Memory Description:") carries
    // on over the following paragraphs until its bracket closes — if it closes before
    // the next rune line; otherwise it's taken as it stands (the book dropped a bracket).
    const closing = (from, depth) => {
      for (let q = from; q <= Math.min(end[1], from + 30); q++) {
        if (isRuneLine(chap[q]) && !/^\s*\[/.test(chap[q])) return -1
        depth += openBrackets(chap[q])
        if (depth <= 0) return q
      }
      return -1
    }
    let prevCut = false
    for (let p = at[1]; p <= end[1]; p++) {
      const t = chap[p]
      if (e.history || e.told || e.spell) { ps.push(ref([at[0], p])); continue }
      // The corrected line the book prints right after a cut-off one replaces it.
      // ("Class: Demon..." then "[...Marble Saint is evolving]" is a Spell message, not a correction.)
      if (prevCut && bare(t) && /^\s*\[(…|\.\.\.)/.test(t)) { prevCut = false; continue }
      if (prevCut && bare(t)) { ps.push({ ...ref([at[0], p]), cont: true }); prevCut = false; continue }
      if (!isRuneLine(t)) continue
      // `about` names a description's subject by hand when only the narration says it.
      const subject = e.about?.[`${at[0]}:${p}`] ?? subjectOf(chap, p)
      if (e.about?.[`${at[0]}:${p}`] && !e.paras?.length && !chap.slice(Math.max(0, p - 8), p + 1).some((u) => u.includes(subject)))
        errors.push(`${at[0]}:${p}: "${subject}" isn't named near that description`)
      ps.push(subject ? { ...ref([at[0], p]), s: subject } : ref([at[0], p]))
      prevCut = cutShort(t)
      const depth = OPEN_DESC.test(t) ? 0 : openBrackets(t)
      if (depth > 0 || OPEN_DESC.test(t)) {
        const q = OPEN_DESC.test(t) ? (/^\s*["“«[]/.test(chap[p + 1] ?? '') ? closing(p + 1, 0) : -1) : closing(p + 1, depth)
        if (q > 0) {
          for (let c = p + 1; c <= q; c++) ps.push({ ...ref([at[0], c]), cont: true })
          p = q
          prevCut = false
        }
      }
    }
    if (!ps.length) errors.push(`${e.at}: no rune lines in range`)
    out.paras = ps
    // A told passage may name what the item holds: "[Sonorous], [Silenced], and [Sepulcher Song]".
    for (const n of Object.values(e.names ?? {}).flat())
      if (!ps.some((r) => has(text[r.ch][r.p], n))) errors.push(`${e.at}: "${n}" is not in the passage`)
    // …or explain one listed name ("for": "Mantle"): shown under it, in the item's sheet
    // and in the sheets of what the item evolves into.
    if (e.for && !ps.some((r) => norm(text[r.ch][r.p]).toLowerCase().includes(norm(e.for).toLowerCase())))
      errors.push(`${e.at}: "${e.for}" is not in the passage`)
    // …a name the story gives in prose only, under its list ("list": "Attributes": Slayer's [Pure Soul]).
    if (e.list && (!e.for || !['Attributes', 'Abilities', 'Enchantments'].includes(e.list)))
      errors.push(`${e.at}: "list" goes with "for", and is Attributes, Abilities or Enchantments`)
  }
  events.push(out)
}

// ---- full rune sheets ------------------------------------------------------------
// Each sheet builds on the earlier ones: a line the book repeats is replaced by
// its newest version, a line it leaves out this time is kept, and a line it cuts
// short ("Memory Description: [A worm of doubt…]") keeps the earlier full one. So
// the latest sheet is always the fullest the book has shown — still only whole
// paragraphs of the book.
{
  const label = (t) => t.match(/^\s*([^:]{1,60}):/)?.[1]?.trim().replace(/^(…|\.\.\.)\s*/, '')
  // Every "Label:" in a paragraph (some paragraphs run several rune lines together).
  const labelsOf = (t) => [...t.matchAll(/(?:^|(?<=[.\]\-—]))\s*(?:…|\.\.\.)?\s*((?:\[[^\]]+\]\s+)?[A-Z][\w' ]{1,40}):\s/g)].map((m) => m[1].toLowerCase().replace(/^\[|\]$/g, ''))
  const value = (t) => norm(t.slice(t.indexOf(':') + 1)).replace(/^[\s[]+|[\s.\]]+$/g, '')
  // A paragraph's "Label: value" lines.
  const segments = (t) => {
    const ms = [...t.matchAll(/(?:^|(?<=[.\]\-—?]))\s*(?:…|\.\.\.)?\s*((?:\[[^\]]+\]\s+)?[A-Z][\w' ]{1,40}):\s/g)]
    if (!ms.length) return [{ key: (label(t) ?? t).toLowerCase(), val: t }]
    return ms.map((m, i) => ({ key: m[1].toLowerCase().replace(/^\[|\]$/g, ''), val: t.slice(m.index + m[0].length, ms[i + 1]?.index ?? t.length) }))
  }
  const bareVal = (v) => norm(v).replace(/^[\s["]+|[\s.\]"…]+$/g, '').trim()
  // Does the sheet already hold this line in full?
  const fullerIn = (cur, sg) =>
    cur.some((x) =>
      x.unit.some((r) =>
        segments(text[r.ch][r.p]).some((o) => o.key === sg.key && bareVal(o.val).startsWith(bareVal(sg.val)) && bareVal(o.val).length > bareVal(sg.val).length + 3)
      )
    )
  const sheets = {}
  const carried = []
  // Every name an item goes by, lower case (descriptions are keyed by their subject's name).
  const namesOf = (id) =>
    new Set(tl.events.flatMap((e) => (e.gain === id ? [e.name, e.label] : e.become === id || e.to === id ? [e.name] : e.name === id ? [e.value] : [])).filter(Boolean).map((n) => n.toLowerCase()))
  for (const e of events.filter((e) => e.runes || e.become).sort((a, b) => cmp(a.at, b.at))) {
    // An evolution keeps what the book said about the item: an Echo turned Shadow its
    // Attribute descriptions; a Shadow or Memory evolving its description, Attributes,
    // Abilities and Enchantments — but not its Rank / Class / Tier / fragments, which
    // the evolution changes (until the book shows them again). The item-name line goes.
    // An Attribute evolving keeps its Traits and what they are (Marble Shell → Onyx Shell),
    // not its own description (Master → Lord of Shadows says something new).
    if (e.become) {
      const from = tl.entries[e.become]?.kind
      const to = tl.entries[e.to]?.kind
      const subject = (k) => k.match(/^(?:attribute|enchantment|ability)\|(.+?)(#\d+)?$/)?.[1]
      // A new name for the same creature (Ravenous Fiend → Shadow Fiend, "rename") keeps
      // everything but the name line: nothing about it changed.
      const keep = e.rename ? (x) => ![...x.keys].some((k) => /^(memory|shadow|echo)$/.test(k))
        : from === 'echo' && to === 'shadow' ? (x) => /attribute description/.test(x.key) || x.key.startsWith('attribute|')
        : from === to && (to === 'shadow' || to === 'memory') ? (x) => ![...x.keys].some((k) => /^(memory|shadow|echo)$|rank$|class$|tier$|fragments$/.test(k))
        : from === to && to === 'attribute' ? (x) => /traits$/.test(x.key) || (subject(x.key) && !namesOf(e.become).has(subject(x.key)))
        : () => false
      // Lines the evolved item already had (anchored earlier) stay; the carried ones join them.
      const kept = (sheets[e.become] ?? []).filter(keep)
      sheets[e.to] = [...(sheets[e.to] ?? []).filter((x) => !kept.some((k) => k.key === x.key)), ...kept]
      // So the evolved item shows it even if the book never prints its runes again.
      if (sheets[e.to].length) carried.push({ runes: e.to, at: e.at, ref: e.ref, paras: sheets[e.to].flatMap((x) => x.unit), carried: true })
      continue
    }
    // Lines the book stops printing ("drop": Nightmare's counters, 1367 — its Ability
    // tallies the nightmares instead) leave the sheet instead of staying from older ones.
    const gone = new Set((e.drop ?? []).map((l) => l.toLowerCase()))
    const cur = (sheets[e.runes] ?? []).filter((x) => ![...x.keys].some((k) => gone.has(k.replace(/^shadow /, ''))))
    e.own = e.paras // the lines this sheet prints itself, before the earlier ones join
    const seen = {}
    let last = -1
    // A line and its continuation paragraphs move together.
    const units = []
    for (const r of e.paras) if (r.cont && units.length) units.at(-1).push(r)
    else units.push([r])
    for (const unit of units) {
      const r = unit[0]
      const t = text[r.ch][r.p]
      // A bare name line has done its job once the description after it knows its subject.
      if (nameLine(t)) continue
      let key = (label(t) ?? t).toLowerCase().replace(/^\[|\]$/g, '')
      // Descriptions are keyed by what they describe, however the book phrased the line.
      if (r.s) key = (/attribute/.test(key) ? 'attribute' : /ability/.test(key) ? 'ability' : /enchant/.test(key) ? 'enchantment' : key) + '|' + r.s.toLowerCase()
      seen[key] = (seen[key] ?? 0) + 1
      if (seen[key] > 1) key += '#' + seen[key]
      // Several "Label:" lines in one paragraph → keyed by all of them; otherwise by its own key.
      const labels = labelsOf(t)
      const keys = r.s || labels.length < 2 ? new Set([key]) : new Set([key, ...labels])
      // Lines this paragraph cuts short ("[A pitiful little creature...]") where an
      // earlier sheet has them in full: those earlier lines stay.
      const cutKeys = new Set(segments(t).filter((sg) => cutShort(sg.val) && fullerIn(cur, sg)).map((sg) => sg.key))
      if (keys.size === 1 && cutKeys.size) continue
      if (keys.size > 1) {
        // A paragraph holding several lines replaces what it fully covers; anything it
        // only partly overlaps stays, and the newer paragraph goes after it.
        const covered = cur.filter((x) => [...x.keys].every((k) => keys.has(k)) && ![...x.keys].some((k) => cutKeys.has(k)))
        const overlaps = cutKeys.size > 0 || cur.some((x) => !covered.includes(x) && [...x.keys].some((k) => keys.has(k)))
        const at = covered.length ? cur.indexOf(covered[0]) : -1
        for (const x of covered) cur.splice(cur.indexOf(x), 1)
        const pos = overlaps ? cur.length : at >= 0 ? at : last + 1
        cur.splice(pos, 0, { key, keys, unit })
        last = pos
        continue
      }
      const i = cur.findIndex((x) => x.key === key && x.keys.size === 1)
      if (i < 0) {
        const overlaps = cur.some((x) => x.keys.has(key))
        const pos = overlaps ? cur.length : last + 1
        cur.splice(pos, 0, { key, keys, unit })
        last = pos
        continue
      }
      const old = text[cur[i].unit[0].ch][cur[i].unit[0].p]
      const cut = value(t).replace(/(…|\.\.\.)$/, '').trim()
      const keepOld = unit.length === 1 && cutShort(t) && value(old).startsWith(cut) && value(old).length > cut.length + 3
      cur[i] = { key, keys, unit: keepOld ? cur[i].unit : unit }
      last = i
    }
    sheets[e.runes] = cur
    e.paras = cur.flatMap((x) => x.unit)
  }
  events.push(...carried)
}

// ---- Sunny's Shadow Fragments, derived from the runes ---------------------------
// A "Shadow Fragments: [x/y]" line is Sunny's when it sits in his own sheet, or
// stands alone with the same denominator as his last count — or a higher thousand,
// his next core's (444/7000 after the seventh); his Shadows count in hundreds. A line
// the book cuts short ("Shadow Fragments: …") says nothing: the count it reprints does.
{
  let denom = null
  const his = (d) => d && (d === denom || (denom && +d % 1000 === 0 && +d > +denom))
  const found = []
  for (const b of runes.blocks.filter((b) => b.ch <= RANGE[1] && b.ch >= RANGE[0])) {
    const own = b.kind === 'status' && b.fields.some((f) => f.label === 'Name' && /^Sun(ny|less)\b/.test(f.value))
    // Someone else's sheet, read through Sunny's eyes (Nephis's "True Name: Changing Star", 693).
    const other = !own && b.fields.some((f) => (f.label === 'Name' && !/^Sun(ny|less)\b/.test(f.value)) || (f.label === 'True Name' && !/Lost from Light|^[—-]/.test(f.value)))
    for (const f of b.fields.filter((f) => f.label === 'Shadow Fragments')) {
      const d = f.value.match(/\/\s*(\d+)/)?.[1]
      if (!d || other) continue
      if (!own && (b.kind !== 'status' || !his(d))) continue
      found.push({ value: f.value.replace(/^\[|[\].\s]+$/g, ''), at: [b.ch, f.p], d })
      denom = d
    }
  }
  for (const m of runes.messages.filter((m) => m.ch <= RANGE[1] && m.ch >= RANGE[0])) {
    const v = m.text.match(/^\[Shadow Fragments: \[?(\d+\/(\d+))\]?\.?\]\.?$/)
    if (v) found.push({ value: v[1], at: [m.ch, m.p], d: v[2], message: true })
  }
  // Spell messages are checked in reading order against the counts around them.
  denom = null
  for (const f of found.sort((a, b) => cmp(a.at, b.at))) {
    if (f.message && denom && !his(f.d)) continue
    denom = f.d
    events.push({ set: 'fragments', value: f.value, at: f.at, ref: ref(f.at), auto: true })
  }
  tl.entries.fragments = { kind: 'stat', label: 'Shadow Fragments' }
}

for (const e of events.filter((e) => e.auto))
  if (!has(para(e.at), e.value)) errors.push(`${e.at.join(':')}: derived "${e.value}" is not in the paragraph`)
// A part checked on its own starts from its seed.
if (part)
  for (const s of part.seed ?? [])
    events.push({ gain: s.id, name: s.name, label: s.label, at: [RANGE[0], -1], ref: { ch: RANGE[0], p: -1 }, seed: true })
events.sort((a, b) => cmp(a.at, b.at))

// ---- replay ----------------------------------------------------------------------
/** Inventory state just after position `upto` ([ch, p]). */
export function stateAt(upto) {
  const s = {}
  const get = (id) => (s[id] ??= { id, kind: tl.entries[id]?.kind, runes: [], history: [] })
  for (const e of events) {
    if (cmp(e.at, upto) > 0) break
    if (e.gain) Object.assign(get(e.gain), { held: true, name: e.name, label: e.label, since: e.ref })
    if (e.lose) Object.assign(get(e.lose), { held: false, lost: e.ref, how: e.how })
    if (e.become) {
      Object.assign(get(e.become), { held: false, lost: e.ref, how: 'became', into: e.to })
      Object.assign(get(e.to), { held: true, name: e.name, since: e.ref, from: e.become })
    }
    if (e.name && !e.gain && !e.become) get(e.name).name = e.value
    if (e.set) Object.assign(get(e.set), { held: true, value: e.value, since: e.ref })
    if (e.runes) get(e.runes).runes.unshift(e.paras)
    if (e.history) get(e.history).history.push({ paras: e.paras, flashback: !!e.flashback })
  }
  return s
}

// Losing (or evolving) something must follow holding it; gaining twice is suspicious.
{
  const held = new Set()
  const where = (e) => `${e.ref.ch}:${e.ref.p}`
  for (const e of events) {
    if (e.gain && held.has(e.gain)) errors.push(`${where(e)}: gains "${e.gain}" again while holding it`)
    if (e.gain) held.add(e.gain)
    for (const id of [e.lose, e.become].filter(Boolean)) {
      if (!held.has(id)) errors.push(`${where(e)}: ${e.lose ? 'loses' : 'evolves'} "${id}", which isn't held`)
      held.delete(id)
    }
    if (e.become) held.add(e.to)
  }
}

// ---- checkpoints: the rune lists Sunny reads ---------------------------------------
const LISTS = { Memories: 'memory', Echoes: 'echo', Shadows: 'shadow', Attributes: 'attribute' }
const key = (n) => norm(n).toLowerCase().replace(/[^a-z…]/g, '')
// The book sometimes garbles a name with gaps ("M… …old" for "M… Un…old"): a gap matches anything.
const same = (a, b) => {
  const [x, y] = [key(a), key(b)]
  if (x === y) return true
  const re = (k) => new RegExp('^' + k.split('…').map((s) => s.replace(/[^a-z]/g, '')).join('.*') + '$')
  return (x.includes('…') && re(x).test(y)) || (y.includes('…') && re(y).test(x))
}
const checkpoints = []
for (const b of runes.blocks) {
  if (b.ch > RANGE[1] || b.ch < RANGE[0] || b.kind !== 'status') continue
  const who = b.fields.find((f) => f.label === 'Name')?.value
  if (who && !/^Sun(ny|less)\b/.test(who)) continue
  if ((tl.notSunny ?? []).includes(`${b.ch}:${b.paras[0]}`)) continue
  for (const f of b.fields.filter((f) => LISTS[f.label])) {
    const { names: listed, truncated } = listOf(f.value)
    // "[—]": one the Spell leaves unnamed (Slayer, 2980) — nothing to match.
    const names = listed.filter((n) => key(n))
    const st = stateAt([b.ch, f.p])
    const held = Object.values(st).filter((x) => x.held && x.kind === LISTS[f.label]).map((x) => x.name ?? x.label ?? x.id)
    const missing = names.filter((n) => !held.some((h) => same(h, n)))
    const note = tl.checkpointNotes?.[`${b.ch}:${f.p}`]
    const extra = truncated ? [] : held.filter((h) => !names.some((n) => same(h, n)) && !note?.extra?.includes(h))
    checkpoints.push({ at: `${b.ch}:${f.p}`, list: f.label, names, truncated, missing, extra, note: note?.why })
  }
}

// Does each part's seed match what the parts before it lead to?
const seedNotes = []
if (!part)
  for (const p of parts.filter((p) => p.seed)) {
    const st = Object.values(stateAt([p.range[0], -1]))
    for (const kind of ['memory', 'echo', 'shadow', 'attribute']) {
      const held = st.filter((x) => x.held && x.kind === kind).map((x) => x.id)
      const seed = p.seed.filter((s) => s.kind === kind).map((s) => s.id)
      const miss = seed.filter((id) => !held.includes(id))
      const extra = held.filter((id) => !seed.includes(id))
      if (miss.length || extra.length)
        seedNotes.push(`${path.basename(p.file)} ${kind}: ${miss.length ? 'seed has ' + miss.join(', ') + ' (not held)' : ''}${miss.length && extra.length ? '; ' : ''}${extra.length ? 'held but not in seed: ' + extra.join(', ') : ''}`)
    }
  }

if (!part) await writeFile(path.join(WORK, 'resolved.json'), JSON.stringify({ ...tl, events, checkpoints }, null, 1))

for (const c of checkpoints) {
  const ok = !c.missing.length && !c.extra.length
  console.log(`${ok ? '✓' : '✗'} ${c.at.padEnd(7)} ${c.list.padEnd(10)} ${c.names.length} listed${c.truncated ? ' (cut off)' : ''}` +
    (c.missing.length ? `\n     in the book, not in the timeline: ${c.missing.join(', ')}` : '') +
    (c.extra.length ? `\n     in the timeline, not in the book: ${c.extra.join(', ')}` : '') +
    (c.note ? `\n     note: ${c.note}` : ''))
}
if (seedNotes.length) console.log('\nSeeds that disagree with the parts before them:\n  ' + seedNotes.join('\n  '))
if (errors.length) {
  console.error(`\n${errors.length} error(s):\n  ` + errors.join('\n  '))
  process.exit(1)
}
console.log(`\n${events.length} events, all anchors and strings verified against the text.`)
if (part) process.exit(0)

// ---- the app's copy: references only, no book text -------------------------------
// The reader resolves every [chapter, paragraph, fingerprint] against the user's own
// epub and shows a paragraph only when its fingerprint matches.
// Each sheet is read here, once (src/lib/rune-sheet.js): its facts, lists and the
// description of every listed name, with the book's typos paired up. The app gets
// the result — names and short values, and for every description only the
// paragraphs to rebuild it from — so what it shows is exactly what the audit checks.
const sheetErrors = []
{
  const all = Object.values(text).flat().map(norm).join('\n')
  const count = (n) => all.match(new RegExp(`(?<![\\w'])${norm(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w'])`, 'g'))?.length ?? 0
  // Of two spellings of one name, the book's usual one ("Chiffonnier", not "Chifonnier").
  const prefer = (a, b) => (count(a) > count(b) ? a : b)
  const names = {}
  for (const e of events) {
    if (e.gain) names[e.gain] = e.name ?? e.label
    if (e.become) names[e.to] = e.name
    if (e.name && !e.gain && !e.become) names[e.name] = e.value
    if (!e.runes) continue
    const x = { name: names[e.runes] ?? e.runes, kind: tl.entries[e.runes]?.kind }
    const paras = e.paras.map((r) => ({ t: text[r.ch][r.p], cont: !!r.cont, s: r.s }))
    const sh = readSheet(paras, x, { prefer })
    const where = `${e.ref.ch}:${e.ref.p} ${x.name}`
    // A description, as references the app rebuilds it from — checked here.
    const refs = (d) => {
      const rs = d.src.map(({ i, ...how }) => ({ ...e.paras[i], ...how }))
      const back = descText(rs.map((r) => ({ ...r, t: text[r.ch][r.p] })))
      if (back !== d.text) sheetErrors.push(`${where}: a description doesn't rebuild from its paragraphs`)
      return rs.map((r) => {
        const o = { p: r.p, fp: r.fp, g: textSig(text[r.ch][r.p]) }
        if (r.ch !== e.at[0]) o.ch = r.ch
        for (const k of ['seg', 'raw', 'cut']) if (r[k] != null) o[k] = r[k]
        return o
      })
    }
    // (or in the name line just before a description, which the sheet drops)
    const inSheet = (v) => e.paras.some((r) => text[r.ch].slice(Math.max(0, r.p - 8), r.p + 1).some((t) => has(t, v)))
    for (const f of sh.facts) if (!inSheet(f.value) && f.label !== 'Tier') sheetErrors.push(`${where}: "${f.value}" is not in the sheet`)
    for (const l of sh.lists) for (const n of l.names) if (!inSheet(n.name)) sheetErrors.push(`${where}: "${n.name}" is not in the sheet`)
    e.sheet = {
      f: sh.facts.map((f) => [f.label, f.value]),
      ...(sh.epigraph ? { d: refs(sh.epigraph) } : {}),
      l: sh.lists.map((l) => ({ k: l.label, n: l.names.map((n) => ({ n: n.name, ...(n.src ? { d: refs(n) } : {}), ...(n.unlisted ? { u: 1 } : {}) })) })),
      ...(sh.notes.length ? { o: sh.notes.map((n) => ({ n: n.title, k: n.kind, d: refs(n) })) } : {}),
    }
    // Facts only carried over from earlier sheets don't override what the story has said
    // since ("Saint remained a Transcendent Devil"): `s` = the ones this sheet prints itself.
    const own = e.own && e.own !== e.paras ? readSheet(e.own.map((r) => ({ t: text[r.ch][r.p], cont: !!r.cont, s: r.s })), x, { prefer }).facts.map((f) => f.label) : null
    if (own && e.sheet.f.some(([k]) => !own.includes(k))) e.sheet.s = own
    if (e.carried) e.sheet.s = []
  }
}
if (sheetErrors.length) {
  console.error(`\n${sheetErrors.length} sheet error(s):\n  ` + sheetErrors.join('\n  '))
  process.exit(1)
}

const TYPES = ['gain', 'lose', 'become', 'name', 'set', 'runes', 'told', 'spell', 'source', 'fact']
const app = {
  format: 'ream-soul-sea',
  series: tl.series,
  character: tl.character,
  reviewedThrough: tl.reviewedThrough,
  entries: tl.entries,
  // History passages are for the review page only.
  events: events.filter((e) => !e.history).map((e) => {
    const type = TYPES.find((t) => e[t] != null)
    const o = { type, id: e[type], at: e.at, fp: e.ref.fp }
    for (const k of ['label', 'value', 'how', 'item']) if (e[k] != null) o[k] = e[k]
    if ((type === 'gain' || type === 'become') && e.name) o.name = e.name
    if (type === 'become') o.to = e.to
    if (e.sheet) o.sheet = e.sheet
    // A told passage or the Spell's words: whole paragraphs { p, fp, g, ch (when not the event's chapter) }.
    if (e.told || e.spell) {
      if (e.names) o.names = e.names
      if (e.for) o.for = e.for
      if (e.list) o.list = e.list
      o.paras = e.paras.map((r) => ({ p: r.p, fp: r.fp, g: textSig(text[r.ch][r.p]), ...(r.ch !== e.at[0] ? { ch: r.ch } : {}) }))
    }
    if (e.flashback) o.flashback = true
    if (e.auto) o.auto = true
    return o
  }),
}
// An item the book hands over at the end of a chapter but only describes in the next
// one (a Spell message, then its runes after the chapter break) appears there, whole,
// instead of a chapter early as a bare name. The checkpoints above keep the real moment.
{
  const telling = new Set(['runes', 'told', 'fact', 'name'])
  const bare = (e) => e.type === 'runes' && !e.sheet.f.length && !e.sheet.d && !e.sheet.l.length
  const moved = []
  for (const g of app.events.filter((e) => e.type === 'gain' || e.type === 'become')) {
    const id = g.type === 'gain' ? g.id : g.to
    const own = app.events.filter((e) => e.id === id && e !== g && telling.has(e.type) && !bare(e))
    const first = own.find((e) => cmp(e.at, g.at) >= 0)
    if (!first || first.at[0] !== g.at[0] + 1) continue
    // Its own chapter already says what it is (Evening Star, 2395:21): nothing to wait for.
    if (own.some((e) => e.at[0] === g.at[0])) continue
    // …unless it is gone by the end of that chapter (Dire Fang's Echo, the Curse): moved,
    // it would never be seen held at all.
    if (app.events.some((e) => e.id === id && (e.type === 'lose' || e.type === 'become') && e !== g && e.at[0] <= first.at[0])) continue
    moved.push(`${id} ${g.at.join(':')} → ${first.at.join(':')}`)
    Object.assign(g, { at: first.at, fp: first.fp })
  }
  app.events.sort((a, b) => cmp(a.at, b.at)) // stable: a moved gain stays before the runes it waits for
  if (process.argv.includes('--moved')) console.log(`Shown a chapter later, with their description (${moved.length}):\n  ` + moved.join('\n  '))
}
await writeFile(APP_DATA, JSON.stringify(app) + '\n')
console.log(`App data → ${path.relative(process.cwd(), APP_DATA)}`)
