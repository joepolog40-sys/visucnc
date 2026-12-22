// Dessine icon.png (512 x 512) sans dépendance ; lancé avant la fabrication de l'installateur.
const zlib = require('zlib'),
  fs = require('fs'),
  path = require('path'),
  N = 512,
  S = 3;
const poly = p => (x, y) => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0])
      c = !c;
  return c;
};
const ell = (a, b, r) => (x, y) => ((x - a) / r) ** 2 + ((y - b) / r / 0.55) ** 2 < 1;
const box = (a, b, c, d, r) => (x, y) => {
  const u = Math.max(a + r - x, x - c + r, 0),
    v = Math.max(b + r - y, y - d + r, 0);
  return u * u + v * v < r * r;
};
const L = [
  [box(15, 15, 497, 497, 95), [20, 24, 27]],
  [
    poly([
      [82, 225],
      [256, 320],
      [256, 370],
      [82, 275]
    ]),
    [150, 104, 62]
  ],
  [
    poly([
      [430, 225],
      [256, 320],
      [256, 370],
      [430, 275]
    ]),
    [116, 78, 45]
  ],
  [
    poly([
      [256, 130],
      [430, 225],
      [256, 320],
      [82, 225]
    ]),
    [224, 186, 138]
  ],
  [ell(256, 222, 58), [8, 52, 150]],
  [ell(256, 234, 49), [11, 92, 255]],
  [ell(140, 225, 13), [92, 60, 34]],
  [ell(372, 225, 13), [92, 60, 34]],
  [box(238, 75, 274, 232, 6), [213, 219, 224]],
  [box(225, 47, 287, 105, 10), [238, 241, 243]]
];
const raw = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const s = [0, 0, 0, 0];
    for (let k = 0; k < S * S; k++) {
      const u = x + ((k % S) + 0.5) / S,
        v = y + (((k / S) | 0) + 0.5) / S;
      let c = null;
      for (const [f, q] of L) if (f(u, v)) c = q;
      if (c) {
        s[0] += c[0];
        s[1] += c[1];
        s[2] += c[2];
        s[3]++;
      }
    }
    const o = y * (N * 4 + 1) + 1 + x * 4;
    if (s[3]) {
      for (let i = 0; i < 3; i++) raw[o + i] = s[i] / s[3];
      raw[o + 3] = (255 * s[3]) / S / S;
    }
  }
const crc = b => {
  let c = -1;
  for (const v of b) {
    c ^= v;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ -1) >>> 0;
};
const chunk = (t, d) => {
  const b = Buffer.concat([Buffer.from(t), d]),
    h = Buffer.alloc(4),
    e = Buffer.alloc(4);
  h.writeUInt32BE(d.length);
  e.writeUInt32BE(crc(b));
  return Buffer.concat([h, b, e]);
};
const H = Buffer.alloc(13);
H.writeUInt32BE(N, 0);
H.writeUInt32BE(N, 4);
H[8] = 8;
H[9] = 6;
fs.writeFileSync(
  path.join(__dirname, 'icon.png'),
  Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', H),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
);
