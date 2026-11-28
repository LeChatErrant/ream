// The Soul Sea top-bar badge (see soulsea.js soulSeaBadge): Sunny's Shadow Cores,
// the black suns of his Soul Sea (ch 16), on a tilted orbit. Pure drawing — the
// core count comes in, an SVG string goes out.
//
// Kept light at icon size: a thin, faint orbit, and suns drawn in depth — those
// on the far side of the orbit smaller and fainter than the near ones, so seven
// suns read as a ring seen at an angle rather than a blot of ink.

const r2 = (v) => Math.round(v * 100) / 100;

// Sun radius by core count (on the 24-unit grid): one big sun in the middle, or
// equal suns around the orbit, smaller as there are more of them.
const SUN_R = { 1: 3, 2: 2.1, 3: 2, 4: 1.9, 5: 1.8, 6: 1.7, 7: 1.65 };

/** The badge for `n` Shadow Cores (clamped to 1–7), `size` px square. */
export function soulSeaBadgeSvg(n, size = 22) {
  n = Math.max(1, Math.min(7, Math.round(n) || 1));
  const [cx, cy, rx, ry, deg] = [12, 12, 10, 5, -20];
  const tilt = (deg * Math.PI) / 180;
  // A point on the orbit and how near it is: 0 at the far side, 1 at the near side.
  const onOrbit = (t) => {
    const [x, y] = [rx * Math.cos(t), ry * Math.sin(t)];
    return {
      x: r2(cx + x * Math.cos(tilt) - y * Math.sin(tilt)),
      y: r2(cy + x * Math.sin(tilt) + y * Math.cos(tilt)),
      near: (Math.sin(t) + 1) / 2,
    };
  };
  const r = SUN_R[n];
  // One sun in the middle with a Memory on its orbit, or equal suns around the
  // orbit (the middle left empty: one colour, a Memory there blurred into them).
  const suns =
    n === 1
      ? [{ x: cx, y: cy, near: 1 }]
      : Array.from({ length: n }, (_, i) => onOrbit(Math.PI / 2 + (i * 2 * Math.PI) / n));
  const memory = n === 1 ? onOrbit(-0.35) : null;
  const memoryR = 1.15;
  const sunR = (s) => r2(n === 1 ? r : r * (0.72 + 0.28 * s.near));
  const sunOpacity = (s) => r2(n === 1 ? 1 : 0.45 + 0.55 * s.near);
  // The orbit breaks around each sun and the Memory so the shapes stay apart.
  const gaps = [
    ...suns.map((s) => [s.x, s.y, sunR(s) + 0.8]),
    ...(memory ? [[memory.x, memory.y, memoryR + 0.9]] : []),
  ]
    .map(([x, y, g]) => `<circle cx="${x}" cy="${y}" r="${r2(g)}"/>`)
    .join("");
  const sun = (s) => {
    const op = sunOpacity(s);
    return `<circle cx="${s.x}" cy="${s.y}" r="${sunR(s)}" fill="currentColor"${op < 1 ? ` fill-opacity="${op}"` : ""}/>`;
  };
  return (
    `<svg class="soulsea-badge" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">` +
    `<defs><mask id="soulsea-badge-gaps" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">` +
    `<rect width="24" height="24" fill="#fff"/><g fill="#000">${gaps}</g></mask></defs>` +
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" transform="rotate(${deg} ${cx} ${cy})" fill="none" stroke="currentColor" stroke-width=".9" stroke-opacity=".5" mask="url(#soulsea-badge-gaps)"/>` +
    suns.map(sun).join("") +
    (memory ? `<circle cx="${memory.x}" cy="${memory.y}" r="${memoryR}" fill="currentColor"/>` : "") +
    `</svg>`
  );
}
