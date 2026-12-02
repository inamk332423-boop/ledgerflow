// Generates PNG app icons with no dependencies (uses Node's zlib).
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function chunk(t, d) { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); }
function png(size, draw) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; for (let x = 0; x < size; x++) { const [r, g, b, a] = draw(x / size, y / size); const o = y * (size * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a; } }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(size, 0); ih.writeUInt32BE(size, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const GREEN = [5, 150, 105, 255], WHITE = [255, 255, 255, 255];
// white "L" with a flow arrow, on emerald. `inset` shrinks the glyph for maskable safe-zone.
function glyph(inset) {
  return (u, v) => {
    const s = 1 - inset * 2, x = (u - inset) / s, y = (v - inset) / s;
    const inL = (x > 0.28 && x < 0.42 && y > 0.2 && y < 0.8) || (x > 0.28 && x < 0.72 && y > 0.66 && y < 0.8);
    const inArrow = (y > 0.34 && y < 0.44 && x > 0.5 && x < 0.74) || (x > 0.66 && x < 0.80 && Math.abs(y - 0.39) < (0.80 - x) * 0.9 + 0.001 && x > 0.66);
    return inL || inArrow ? WHITE : GREEN;
  };
}
function rounded(inner) { return (u, v) => { const r = 0.2, cx = Math.min(Math.max(u, r), 1 - r), cy = Math.min(Math.max(v, r), 1 - r); return (u - cx) ** 2 + (v - cy) ** 2 > r * r ? [0, 0, 0, 0] : inner(u, v); }; }
const out = path.join(__dirname, '..', 'www', 'icons'); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon-192.png'), png(192, rounded(glyph(0.08))));
fs.writeFileSync(path.join(out, 'icon-512.png'), png(512, rounded(glyph(0.08))));
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), png(512, glyph(0.2)));
fs.writeFileSync(path.join(out, 'icon-foreground-432.png'), png(432, (u, v) => { const [r, g, b] = glyph(0.3)(u, v); return r === 255 ? WHITE : [0, 0, 0, 0]; }));
console.log('icons written to', out);

// Android launcher icons (only if the android project exists)
const res = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res');
if (fs.existsSync(res)) {
  const dens = { mdpi: [48, 108], hdpi: [72, 162], xhdpi: [96, 216], xxhdpi: [144, 324], xxxhdpi: [192, 432] };
  for (const [d, [legacy, fg]] of Object.entries(dens)) {
    const dir = path.join(res, 'mipmap-' + d);
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), png(legacy, rounded(glyph(0.08))));
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), png(legacy, (u, v) => ((u - .5) ** 2 + (v - .5) ** 2 > .25 ? [0, 0, 0, 0] : glyph(0.1)(u, v))));
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), png(fg, (u, v) => { const c = glyph(0.3)(u, v); return c[0] === 255 ? WHITE : [0, 0, 0, 0]; }));
  }
  fs.writeFileSync(path.join(res, 'values', 'ic_launcher_background.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#059669</color>\n</resources>\n');
  console.log('android icons written');
}
