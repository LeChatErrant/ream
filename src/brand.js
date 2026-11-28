// =========================================================================
// Brand — the live Ream mark, in two places:
//
// - Library header: wired to the shelf's scroll. As the books scroll up, lines
//   scroll up through the mark (one line per LIB_LINE_PX).
// - Reader menu button (in place of a burger): wired to the chapter's scroll by
//   reader.js — at READER_RATIO of the text's own pace (one line of the mark
//   per two lines of text), so the stack ticks along calmly as you read.
//
// The current line is always lit at the bottom, and at the top of the shelf /
// chapter the mark rests on exactly the logo. Reduced motion keeps both still.
//
// Moments play over the scroll-locked mark (geometry in lib/ream-mark.js):
// - launch: the logo stacks in when the app opens (Library header);
// - importing: the Library mark draws in with the import's progress, and
//   lights its bottom line when the books are in;
// - chapter done: a wave of light runs up the reader's mark;
// - next chapter: the reader's mark rolls forward onto the new chapter.
// While one plays the svg carries data-moment="<name>" (the e2e tests read it).
// =========================================================================
import { el } from "./dom.js";
import {
  markBars, BAR, LAUNCH_MS, DONE_MS, launchBars, doneBars, progressBars, rollTarget, easeOut, easeInOut,
} from "./lib/ream-mark.js";

const LIB_LINE_PX = 48; // shelf scroll per line of the mark
const TEXT_LINE_PX = 33; // ≈ one line of body text (18.5px × 1.78, reader-theme.css)
const READER_RATIO = 0.5; // the reader's mark moves at half the text's pace
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

// Fills an empty mark <svg> with its bars and returns its controls:
// - scroll(shift): the scroll-locked pose (drawn unless something overrides it);
// - play(name, ms, frame, done): a moment — frame(t, shift) gives the bars;
// - hold(name, bars): keep a pose up (import progress) until hold(null).
function liveMark(svg) {
  const rects = markBars(0).map(() => {
    const r = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    r.setAttribute("height", BAR);
    r.setAttribute("rx", BAR / 2);
    return svg.appendChild(r);
  });
  const draw = (bars) =>
    bars.forEach((b, i) => {
      const r = rects[i];
      r.setAttribute("x", b.x);
      r.setAttribute("y", b.y.toFixed(2));
      r.setAttribute("width", Math.max(0, b.w).toFixed(2));
      r.setAttribute("fill", b.fill);
      r.setAttribute("opacity", b.opacity.toFixed(3));
    });

  let shift = 0;
  let frameId = 0; // the playing moment's animation frame (0 = none)
  let held = null; // { name, bars } kept up between moments

  const idle = () => {
    svg.dataset.moment = held?.name || "";
    if (!svg.dataset.moment) delete svg.dataset.moment;
    draw(held ? held.bars : markBars(reduceMotion.matches ? 0 : shift));
  };
  const stop = () => {
    cancelAnimationFrame(frameId);
    frameId = 0;
  };

  const mark = {
    get shift() {
      return shift;
    },
    scroll(s) {
      shift = s;
      if (!frameId && !held) idle();
    },
    play(name, ms, frame, done) {
      stop();
      if (reduceMotion.matches) {
        done?.();
        return idle();
      }
      const t0 = performance.now();
      svg.dataset.moment = name;
      // Its first pose now, not a frame later (no flash of what it replaces).
      draw(frame(0, shift));
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        draw(frame(t, reduceMotion.matches ? 0 : shift));
        if (t < 1) frameId = requestAnimationFrame(step);
        else {
          frameId = 0;
          done?.();
          if (!frameId) idle();
        }
      };
      frameId = requestAnimationFrame(step);
    },
    hold(name, bars) {
      held = name ? { name, bars } : null;
      if (!frameId) idle();
    },
  };
  idle();
  return mark;
}

let lib = null;
let reader = null;

export function mountBrandMarks() {
  lib = liveMark(el.libMark);
  // Scroll events already arrive at most once per frame — paint directly.
  // A negative scrollTop (iOS rubber-band) just runs the stack backwards.
  el.libBody.addEventListener("scroll", () => lib.scroll(el.libBody.scrollTop / LIB_LINE_PX), { passive: true });
  reader = liveMark(el.readerMark);
}

// ---- Launch ------------------------------------------------------------------
/** The app just opened: the logo stacks in on the Library header. */
export function playLaunch() {
  lib?.play("launch", LAUNCH_MS, (t) => launchBars(t));
}

// ---- Importing ---------------------------------------------------------------
let shownProgress = 0; // the progress the Library mark is drawing now

/** An import is running and has got `p` (0–1) of the way: the Library mark
 *  draws in to match, easing from where it was. */
export function importProgress(p) {
  if (!lib) return;
  const from = shownProgress;
  shownProgress = p;
  lib.hold("import", progressBars(p));
  lib.play("import", 280, (t) => progressBars(from + (p - from) * easeOut(t)));
}

/** The import is over: finish the drawing, light the bottom line, and hand the
 *  mark back to the shelf's scroll (after one wave of light up the stack). */
export function importDone() {
  if (!lib) return;
  const from = shownProgress;
  shownProgress = 0;
  lib.hold(null);
  lib.play(
    "import",
    360,
    (t) => progressBars(from + (1 - from) * easeOut(t)),
    () => lib.play("import", DONE_MS, (t, now) => doneBars(now, t))
  );
}

// ---- Reading -----------------------------------------------------------------
let readerAt = { book: null, href: null }; // the chapter the reader's mark is on

// The reader's chapter scroller moved (or a new chapter loaded): `px` is its
// scrollTop. Called by reader.js alongside the chapter-progress line. A new
// chapter of the same book rolls the stack forward onto it.
export function scrollReaderMark(px, book = null, href = null) {
  if (!reader) return;
  const to = (px * READER_RATIO) / TEXT_LINE_PX;
  const turned = href && readerAt.href && href !== readerAt.href && book === readerAt.book;
  if (href) readerAt = { book, href };
  if (!turned) return reader.scroll(to);
  const from = reader.shift;
  const ahead = rollTarget(from, to) - to; // whole cycles: lands on `to`'s pose
  reader.scroll(to);
  const ms = Math.min(1000, 450 + 60 * (ahead + to - from));
  reader.play("chapter", ms, (t, now) => markBars(from + (now + ahead - from) * easeInOut(t)));
}

/** The chapter on screen just counted as read: a wave of light up the stack. */
export function readerChapterDone() {
  reader?.play("done", DONE_MS, (t, now) => doneBars(now, t));
}
