/* Artistic QR code: a picture shows through the code.
   Every module keeps a solid dot at its centre (that is where scanners sample), the picture
   fills the space around the dots and is nudged lighter or darker toward each module's value,
   and the finder and alignment squares stay crisp. Error correction is H (30%), so the picture
   can disturb a few modules and the code still reads.
   Needs window.qrcode (vendor/qrcode-generator). */

const DARK = '#0a2724';
const LIGHT = '#fffaf0';

// Centres of the alignment patterns for versions 1..40 (ISO/IEC 18004, Annex E).
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82],
  [6, 30, 58, 86], [6, 34, 62, 90], [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106],
  [6, 32, 58, 84, 110], [6, 30, 58, 86, 114], [6, 34, 62, 90, 118], [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126],
  [6, 26, 52, 78, 104, 130], [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142],
  [6, 34, 62, 90, 118, 146], [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154], [6, 28, 54, 80, 106, 132, 158],
  [6, 32, 58, 84, 110, 136, 162], [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170]];

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

/**
 * Draw `text` as an artistic QR code on `canvas`.
 * @param {HTMLCanvasElement} canvas
 * @param {string} text
 * @param {CanvasImageSource|null} art  picture to blend in (square works best); null draws a plain dot QR
 * @param {{px?:number, quiet?:number, dot?:number, darken?:number, lighten?:number}} o
 *   px: drawn size in device pixels, quiet: margin in modules, dot: dot diameter as a share of a module,
 *   darken / lighten: how far the picture is pushed toward each module's value (0..1)
 */
export function drawArtQr(canvas, text, art, o = {}) {
  const qr = window.qrcode(0, 'H');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = o.quiet ?? 2;
  const dot = o.dot ?? 0.5;
  const darken = o.darken ?? 0.55; // dark modules keep at most 45% of the picture's brightness
  const halo = o.halo ?? 1; // size of the tinted disc around each dot, as a share of a module
  const lighten = o.lighten ?? 0.5; // light modules are lifted at least half way to white
  const total = n + quiet * 2;
  const s = Math.max(4, Math.floor((o.px || 600) / total)); // whole pixels per module keeps dots sharp
  canvas.width = canvas.height = s * total;
  const g = canvas.getContext('2d');
  const at = (v) => (v + quiet) * s;

  // Function patterns: three finders (with separators) and the alignment squares.
  const fn = new Set();
  const mark = (r, c) => { if (r >= 0 && c >= 0 && r < n && c < n) fn.add(r * n + c); };
  [[0, 0], [0, n - 7], [n - 7, 0]].forEach(([r0, c0]) => { for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) mark(r0 + r, c0 + c); });
  const ver = (n - 17) / 4;
  const al = ALIGN[ver] || [];
  const aligns = [];
  al.forEach((ar) => al.forEach((ac) => {
    if ((ar < 9 && ac < 9) || (ar < 9 && ac > n - 10) || (ar > n - 10 && ac < 9)) return; // overlaps a finder
    aligns.push([ar, ac]);
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) mark(ar + r, ac + c);
  }));

  // 1. Quiet zone and picture.
  g.fillStyle = LIGHT;
  g.fillRect(0, 0, canvas.width, canvas.height);
  if (art) {
    g.imageSmoothingQuality = 'high';
    g.drawImage(art, at(0), at(0), n * s, n * s);
  }

  // 2. Nudge the picture toward each module's value, then the centre dot.
  const r = (s * dot) / 2;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      if (fn.has(row * n + col)) continue;
      const dark = qr.isDark(row, col);
      const x = at(col), y = at(row);
      if (art) {
        // Multiply darkens and screen lightens without washing out the picture's colours.
        g.globalCompositeOperation = dark ? 'multiply' : 'screen';
        const v = Math.round(255 * (dark ? 1 - darken : lighten));
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.beginPath();
        g.arc(x + s / 2, y + s / 2, (s * halo) / 2, 0, Math.PI * 2);
        g.fill();
        g.globalCompositeOperation = 'source-over';
      }
      // Timing rows read more cleanly with slightly bigger dots.
      const rr = row === 6 || col === 6 ? r * 1.15 : r;
      g.fillStyle = dark ? DARK : LIGHT;
      g.beginPath();
      g.arc(x + s / 2, y + s / 2, rr, 0, Math.PI * 2);
      g.fill();
    }
  }

  // 3. Crisp finder squares on a light separator.
  [[0, 0], [0, n - 7], [n - 7, 0]].forEach(([r0, c0]) => {
    const x = at(c0), y = at(r0);
    g.fillStyle = LIGHT;
    g.fillRect(at(c0 - 1), at(r0 - 1), s * 9, s * 9);
    g.fillStyle = DARK; roundRect(g, x, y, s * 7, s * 7, s * 1.4); g.fill();
    g.fillStyle = LIGHT; roundRect(g, x + s, y + s, s * 5, s * 5, s * 0.9); g.fill();
    g.fillStyle = DARK; roundRect(g, x + s * 2, y + s * 2, s * 3, s * 3, s * 0.6); g.fill();
  });
  aligns.forEach(([ar, ac]) => {
    const x = at(ac - 2), y = at(ar - 2);
    g.fillStyle = DARK; roundRect(g, x, y, s * 5, s * 5, s * 1.1); g.fill();
    g.fillStyle = LIGHT; roundRect(g, x + s, y + s, s * 3, s * 3, s * 0.6); g.fill();
    g.fillStyle = DARK; g.fillRect(x + s * 2, y + s * 2, s, s);
  });
  return { modules: n, version: ver };
}
