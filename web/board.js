const SHAPE = {
  p: [
    'M22.5 9a5.5 5.5 0 0 1 3.6 9.6c3 1.6 4.2 4 3.2 6.4h-3c.5 4 3.2 6.2 6.2 8.5V39h-20v-5.500c3-2.300 5.700-4.500 6.200-8.500h-3c-1-2.400.2-4.800 3.200-6.400A5.500 5.500 0 0 1 22.500 9z',
    'M15 34.500h15',
  ],
  r: [
    'M11 39v-4.500l3.500-3V18l-3-3V8h5v3H20V8h5v3h3.500V8h5v7l-3 3v13.500l3.500 3V39z',
    'M15.500 18h14M15.500 31.500h14',
  ],
  n: [
    'M14 39c0-9 8-11 8-17l-7 4.500-4-1.500-1-4 7-9.500 1-6 4.500 4c8.500 1 12.500 9 12 29.500z',
    'M20.500 15.500h.1M28 17c2 4 2.800 9 2.800 16',
  ],
  b: [
    'M22.500 5a3 3 0 0 1 2 5.200c5 4 7.500 8.500 7.500 12.300 0 3-1.600 5-4 6.500l1.500 5.500H34V39H11v-4.500h4.500L17 29c-2.400-1.500-4-3.500-4-6.500 0-3.800 2.500-8.300 7.500-12.300a3 3 0 0 1 2-5.200z',
    'M22.500 16v8M18.500 20h8M17.500 29.500h10',
  ],
  q: [
    'M9 12l6 10 1.500-14 6 12 6-12L30 22l6-10-3.500 19 1.500 4v4H11v-4l1.500-4z',
    'M13.500 31h18M12.500 35h20',
  ],
  k: [
    'M21 4h3v3.500h3.500v3H24v4c8-3 12 0 12 5.500 0 4.500-3 7.500-5 11l3 4v4H11v-4l3-4c-2-3.500-5-6.500-5-11 0-5.500 4-8.500 12-5.500v-4h-3.500v-3H21z',
    'M22.500 18v11M14.500 31h16',
  ],
};
export const START = 'RNBQKBNRPPPPPPPP' + '.'.repeat(32) + 'pppppppprnbqkbnr';
const at = (s) => 'abcdefgh'.indexOf(s[0]) + 8 * (Number(s[1]) - 1);
export const xy = (s) => [(s % 8) * 45, (7 - Math.floor(s / 8)) * 45];
export function unpack(moves) {
  const b = START.split(''),
    list = [{ b: START, san: '', from: 4, to: 4 }];
  for (const item of moves) {
    const [m, san, pick, legal] = item.split(':'),
      s = at(m),
      t = at(m.slice(2)),
      p = b[s],
      low = p.toLowerCase();
    if (low === 'p' && s % 8 !== t % 8 && b[t] === '.') b[t + (p === 'P' ? -8 : 8)] = '.';
    if (low === 'k' && Math.abs(s - t) === 2) {
      const a = t > s ? t + 1 : t - 2,
        z = t > s ? t - 1 : t + 1;
      b[z] = b[a];
      b[a] = '.';
    }
    b[s] = '.';
    b[t] = m[4] ? (p === 'P' ? m[4] : m[4].toLowerCase()) : p;
    list.push({ b: b.join(''), san, from: s, to: t, pick, legal });
  }
  return list;
}
export function svg(tag, attrs, parent) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  if (parent) parent.append(el);
  return el;
}
export function drawMen(g, b, details) {
  g.replaceChildren();
  for (let s = 0; s < 64; s++)
    if (b[s] !== '.') {
      const white = b[s] !== b[s].toLowerCase(),
        [d, detail] = SHAPE[b[s].toLowerCase()],
        [x, y] = xy(s);
      const man = svg('g', { transform: `translate(${x} ${y})` }, g);
      svg('path', { class: white ? 'pc pc-w' : 'pc pc-b', d }, man);
      if (details) svg('path', { class: white ? 'ln ln-w' : 'ln ln-b', d: detail }, man);
    }
}
export const DARK = Array.from({ length: 64 }, (_, i) => i)
  .filter((i) => (Math.floor(i / 8) + i) % 2 === 1)
  .map((i) => `M${(i % 8) * 45} ${Math.floor(i / 8) * 45}h45v45h-45z`)
  .join('');
export function boardPicture(pos) {
  const c = document.createElement('canvas'),
    g = c.getContext('2d'),
    k = 3;
  c.width = c.height = 360 * k;
  g.scale(k, k);
  g.fillStyle = '#7d8fa0';
  g.fillRect(0, 0, 360, 360);
  g.fillStyle = '#3c4b59';
  g.fill(new Path2D(DARK));
  if (pos.san) {
    g.strokeStyle = '#ff9d3d';
    g.lineWidth = 3;
    for (const s of [pos.from, pos.to]) {
      const [x, y] = xy(s);
      g.strokeRect(x + 1.5, y + 1.5, 42, 42);
    }
  }
  g.lineJoin = g.lineCap = 'round';
  g.lineWidth = 1.4;
  for (let s = 0; s < 64; s++)
    if (pos.b[s] !== '.') {
      const white = pos.b[s] !== pos.b[s].toLowerCase(),
        [d, detail] = SHAPE[pos.b[s].toLowerCase()],
        [x, y] = xy(s);
      g.save();
      g.translate(x, y);
      g.fillStyle = white ? '#f7f9fa' : '#0c1319';
      g.strokeStyle = white ? '#0c1319' : '#f7f9fa';
      g.fill(new Path2D(d));
      g.stroke(new Path2D(d));
      g.stroke(new Path2D(detail));
      g.restore();
    }
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
